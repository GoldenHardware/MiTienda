/* =============================================================================
   MiTienda · La tienda conectada a Supabase con fetch
   -----------------------------------------------------------------------------
   Todo sale de la API REST de Supabase (PostgREST):
     · catálogo, clientes y el carrito de cada cliente (se guarda en la BD);
     · «Mis pedidos»: los carritos comprados, con fecha, líneas y total;
     · «Repetir pedido»: vuelve a meter un pedido en el carrito, hasta donde
       llegue el stock;
     · valoraciones de 1 a 5 estrellas de lo comprado, con la media en el
       catálogo.

   Ningún error se escapa a la consola: cada fallo se convierte en un aviso
   y el resto de la página sigue funcionando.
   ========================================================================== */
'use strict';

/* -----------------------------------------------------------------------------
   1. Configuración  →  Supabase › Project Settings › API Keys
      Solo la clave publishable (es pública por diseño). La secret, nunca.
   -------------------------------------------------------------------------- */
const SUPABASE_URL = 'https://knzezsxbzzhronmokdeq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_zr2x5Vt3HqOPvnNi2p-SsA_XwAAsytm';

/* -----------------------------------------------------------------------------
   2. Utilidades
   -------------------------------------------------------------------------- */
const formatoEuros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const euros = (n) => formatoEuros.format(n);
const formatoMedia = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const formatoFecha = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeStyle: 'short' });

/** Escapa texto para meterlo en HTML sin riesgo. */
function html(texto) {
  return String(texto ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const sinPunto = (texto) => String(texto).replace(/\.+$/, '');
const unidades = (n) => (n === 1 ? 'Solo queda 1 unidad' : `Solo quedan ${n} unidades`);
const estrellasTexto = (n) => (n === 1 ? '1 estrella' : `${n} estrellas`);
const sumaLineas = (lineas) => lineas.reduce((suma, l) => suma + l.precio * l.cantidad, 0);

/** Error "controlado" de la tienda: lleva el código HTTP o el tipo de fallo. */
class ErrorTienda extends Error {
  constructor(mensaje, { status = null, tipo = 'http', detalle = null } = {}) {
    super(mensaje);
    this.name = 'ErrorTienda';
    this.status = status;   // 401, 403, 404…  (null si no hubo respuesta)
    this.tipo = tipo;       // 'red' | 'http' | 'datos' | 'config'
    this.detalle = detalle; // cuerpo del error de PostgREST, si lo hay
  }

  /** Texto corto para los avisos: "(401)" o "" */
  get codigo() {
    return this.status ? ` (${this.status})` : '';
  }

  /** La base de datos ha rechazado la fila por una política de RLS. */
  get esRLS() {
    return /row-level security/i.test(this.detalle?.message ?? '');
  }
}

/* -----------------------------------------------------------------------------
   3. Acceso a datos: la API REST de Supabase
   -------------------------------------------------------------------------- */
const api = {
  configurada() {
    return !SUPABASE_URL.includes('TU-PROYECTO') && !SUPABASE_KEY.includes('TU-CLAVE');
  },

  cabeceras(extra = {}) {
    const h = {
      apikey: SUPABASE_KEY,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...extra,
    };
    // Las claves antiguas (anon, JWT) también van en Authorization.
    // Las nuevas (sb_publishable_…) solo en apikey.
    if (!SUPABASE_KEY.startsWith('sb_')) h.Authorization = `Bearer ${SUPABASE_KEY}`;
    return h;
  },

  /**
   * Hace una petición a /rest/v1/<ruta>. Devuelve el JSON de la respuesta
   * o lanza un ErrorTienda (nunca otro tipo de error).
   */
  async peticion(ruta, { method = 'GET', body, prefer } = {}) {
    if (!this.configurada()) {
      throw new ErrorTienda('Falta configurar SUPABASE_URL y SUPABASE_KEY en app.js.', { tipo: 'config' });
    }

    let respuesta;
    try {
      respuesta = await fetch(`${SUPABASE_URL}/rest/v1/${ruta}`, {
        method,
        headers: this.cabeceras(prefer ? { Prefer: prefer } : {}),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      // fetch solo falla así si no llega al servidor: sin red, URL mal escrita, CORS…
      throw new ErrorTienda('No hay conexión con la tienda.', { tipo: 'red' });
    }

    let datos = null;
    try {
      const texto = await respuesta.text();
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      if (respuesta.ok) {
        throw new ErrorTienda('La tienda ha enviado una respuesta no válida.', { status: respuesta.status, tipo: 'datos' });
      }
    }

    if (!respuesta.ok) {
      throw new ErrorTienda(datos?.message || respuesta.statusText || 'Error de la API', {
        status: respuesta.status,
        detalle: datos,
      });
    }
    return datos;
  },

  /** Comprueba que una respuesta es una lista. */
  lista(datos, que) {
    if (!Array.isArray(datos)) throw new ErrorTienda(`${que}: formato inesperado.`, { tipo: 'datos' });
    return datos;
  },

  /** Catálogo: categorías y productos. */
  async cargarCatalogo() {
    const [categorias, productos] = await Promise.all([
      this.peticion('categorias?select=id,nombre&order=id'),
      this.peticion('productos?select=id,nombre,descripcion,precio,stock,categoria_id&order=id'),
    ]);
    return {
      categorias: this.lista(categorias, 'Categorías'),
      productos: this.lista(productos, 'Productos')
        .map((p) => ({ ...p, precio: Number(p.precio), stock: Number(p.stock) })),
    };
  },

  /** Clientes: solo id y nombre (el email no se expone en la API). */
  async cargarClientes() {
    return this.lista(await this.peticion('clientes?select=id,nombre&order=id'), 'Clientes');
  },

  /** Líneas de un carrito tal y como las devuelve la API → objetos de la página. */
  lineas(filas) {
    // Si la API no deja ver el producto (RLS), la línea queda "no disponible".
    return (filas ?? []).map((l) => ({
      id: l.id,
      producto_id: l.producto_id,
      cantidad: l.cantidad,
      disponible: Boolean(l.productos),
      nombre: l.productos?.nombre ?? 'Producto no disponible',
      // Pedidos: el precio pagado. Carrito abierto: el precio actual.
      precio: Number(l.precio_unitario ?? l.productos?.precio ?? 0),
      stock: Number(l.productos?.stock ?? 0),
    }));
  },

  /** Carrito abierto del cliente (o un carrito vacío sin id si aún no tiene). */
  async cargarCarrito(clienteId) {
    const filas = this.lista(await this.peticion(
      'carritos?select=id,carrito_productos(id,producto_id,cantidad,productos(nombre,precio,stock))' +
      `&cliente_id=eq.${encodeURIComponent(clienteId)}&estado=eq.abierto` +
      '&carrito_productos.order=id.asc&limit=1',
    ), 'Carrito');
    const carrito = filas[0];
    return carrito ? { id: carrito.id, lineas: this.lineas(carrito.carrito_productos) } : { id: null, lineas: [] };
  },

  /** Pedidos del cliente (carritos comprados), el más reciente primero. */
  async cargarPedidos(clienteId) {
    const filas = this.lista(await this.peticion(
      'carritos?select=id,fecha_compra,' +
      'carrito_productos(id,producto_id,cantidad,precio_unitario,productos(nombre,precio,stock))' +
      `&cliente_id=eq.${encodeURIComponent(clienteId)}&estado=eq.comprado` +
      '&order=fecha_compra.desc.nullslast,id.desc&carrito_productos.order=id.asc',
    ), 'Pedidos');
    return filas.map((c) => {
      const lineas = this.lineas(c.carrito_productos);
      return { id: c.id, fecha: c.fecha_compra ? new Date(c.fecha_compra) : null, lineas, total: sumaLineas(lineas) };
    });
  },

  /** Crea el carrito abierto del cliente y devuelve su id. */
  async crearCarrito(clienteId) {
    try {
      const [nuevo] = await this.peticion('carritos?select=id', {
        method: 'POST',
        body: { cliente_id: clienteId, estado: 'abierto' },
        prefer: 'return=representation',
      });
      return nuevo.id;
    } catch (error) {
      // 409: ya tenía uno abierto (por ejemplo, creado desde otra pestaña).
      if (error.status === 409) {
        const existente = await this.cargarCarrito(clienteId);
        if (existente.id) return existente.id;
      }
      throw error;
    }
  },

  /** Añade una línea al carrito y devuelve su id. */
  async anadirLinea(carritoId, productoId, cantidad) {
    const [linea] = await this.peticion('carrito_productos?select=id', {
      method: 'POST',
      body: { carrito_id: carritoId, producto_id: productoId, cantidad },
      prefer: 'return=representation',
    });
    return linea.id;
  },

  /** Cambia la cantidad de una línea. */
  async cambiarLinea(lineaId, cantidad) {
    const filas = await this.peticion(`carrito_productos?id=eq.${encodeURIComponent(lineaId)}&select=id`, {
      method: 'PATCH',
      body: { cantidad },
      prefer: 'return=representation',
    });
    if (!filas?.length) {
      throw new ErrorTienda('El carrito ha cambiado; se ha vuelto a cargar.', { tipo: 'datos' });
    }
  },

  /** Quita una línea del carrito. */
  async quitarLinea(lineaId) {
    await this.peticion(`carrito_productos?id=eq.${encodeURIComponent(lineaId)}`, { method: 'DELETE' });
  },

  /** Compra el carrito: la base de datos comprueba y descuenta el stock y guarda fecha y precios. */
  async comprar(carritoId) {
    await this.peticion('rpc/comprar_carrito', { method: 'POST', body: { p_carrito_id: carritoId } });
  },

  /** Media y número de valoraciones de cada producto → Map(productoId → {media, total}). */
  async cargarResumenValoraciones() {
    const filas = this.lista(
      await this.peticion('valoraciones_productos?select=producto_id,media,total'), 'Valoraciones');
    return new Map(filas.map((v) => [v.producto_id, { media: Number(v.media), total: Number(v.total) }]));
  },

  /** Notas que ha puesto un cliente → Map(productoId → estrellas). */
  async cargarMisValoraciones(clienteId) {
    const filas = this.lista(await this.peticion(
      `valoraciones?select=producto_id,estrellas&cliente_id=eq.${encodeURIComponent(clienteId)}`,
    ), 'Valoraciones');
    return new Map(filas.map((v) => [v.producto_id, v.estrellas]));
  },

  /**
   * Guarda la nota de un cliente a un producto. Si ya lo había valorado, la
   * cambia (upsert sobre la clave única cliente_id + producto_id).
   */
  async valorar(clienteId, productoId, estrellas) {
    await this.peticion('valoraciones?on_conflict=cliente_id,producto_id', {
      method: 'POST',
      body: { cliente_id: clienteId, producto_id: productoId, estrellas },
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  },
};

/* -----------------------------------------------------------------------------
   4. Estado de la página
   -------------------------------------------------------------------------- */
const estado = {
  categorias: [],
  productos: [],
  catalogoCargado: false,
  clientes: [],
  clienteId: null,
  filtro: null,                     // id de categoría o null = Todos
  carrito: { id: null, lineas: [] },
  cargandoCarrito: false,
  pedidos: [],
  pedidosEstado: 'vacio',           // 'cargando' | 'listo' | 'error' | 'vacio'
  resumenValoraciones: null,        // Map o null si no se han podido cargar
  misValoraciones: new Map(),
  ocupado: false,                   // hay un cambio guardándose
  animarCarrito: false,             // el próximo aumento del carrito lo ha pedido el cliente
  peticionCarrito: 0,              // para descartar respuestas antiguas
  peticionPedidos: 0,
};

const $ = (id) => document.getElementById(id);
const CLAVE_CLIENTE = 'mitienda.cliente';

/* -----------------------------------------------------------------------------
   5. Avisos
   -------------------------------------------------------------------------- */
/**
 * Muestra un aviso de Bootstrap.
 * @param {string} texto
 * @param {'danger'|'warning'|'success'|'info'} tipo
 * @param {{clave?: string, segundos?: number}} opciones
 *   clave: si ya hay un aviso con la misma clave, se sustituye.
 *   segundos: si se indica, el aviso desaparece solo.
 */
function avisar(texto, tipo = 'danger', { clave, segundos } = {}) {
  const contenedor = $('avisos');
  if (clave) contenedor.querySelector(`[data-clave="${clave}"]`)?.remove();

  const aviso = document.createElement('div');
  aviso.className = `alert alert-${tipo} alert-dismissible fade show`;
  aviso.setAttribute('role', tipo === 'danger' ? 'alert' : 'status');
  if (clave) aviso.dataset.clave = clave;
  aviso.innerHTML = `${html(texto)}
    <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Cerrar"></button>`;
  contenedor.append(aviso);

  if (segundos) setTimeout(() => aviso.remove(), segundos * 1000);
}

function quitarAviso(clave) {
  $('avisos').querySelector(`[data-clave="${clave}"]`)?.remove();
}

/** Mensaje de un error de carga: "No hay conexión" o "<texto> (código)". */
function mensajeCarga(error, texto) {
  if (error.tipo === 'red' || error.tipo === 'config') return error.message;
  return `${texto}${error.codigo}.`;
}

/* -----------------------------------------------------------------------------
   6. Pintar
   -------------------------------------------------------------------------- */
function pintarFiltros() {
  const filtros = $('filtros');
  if (!estado.catalogoCargado || !estado.categorias.length) {
    filtros.innerHTML = '';
    return;
  }
  const boton = (id, nombre) => {
    const activo = estado.filtro === id;
    return `<button type="button" class="filtro"
              data-filtro="${id ?? ''}" aria-pressed="${activo}">${html(nombre)}</button>`;
  };
  filtros.innerHTML = [boton(null, 'Todos'), ...estado.categorias.map((c) => boton(c.id, c.nombre))].join('');
}

/** «★ 4,5 (2)» o «Sin valoraciones» (nada si no se han podido cargar). */
function valoracionDe(productoId) {
  if (!estado.resumenValoraciones) return '';
  const v = estado.resumenValoraciones.get(productoId);
  if (!v) return '<p class="valoracion sin">Sin valoraciones</p>';
  const texto = `${formatoMedia.format(v.media)} de 5, ${v.total === 1 ? '1 valoración' : `${v.total} valoraciones`}`;
  return `<p class="valoracion" title="${texto}" aria-label="${texto}">
            <span class="estrella" aria-hidden="true">★</span> ${formatoMedia.format(v.media)}
            <span class="total-valoraciones">(${v.total})</span></p>`;
}

/* Dibujos de línea de cada producto (por su nombre; si no, por su categoría). */
const DIBUJOS = {
  raton: '<rect x="20" y="8" width="24" height="40" rx="12"/><path d="M32 8v13"/><path class="acento" d="M32 13v4"/><path d="M32 48c0 6-6 8-12 8"/>',
  teclado: '<rect x="6" y="18" width="52" height="28" rx="5"/><path d="M12 25h4M20 25h4M28 25h4M36 25h4M44 25h8M12 32h4M20 32h4M28 32h4M36 32h4M44 32h8"/><path class="acento" d="M20 39h24"/><path class="acento" d="M12 25h4"/>',
  monitor: '<rect x="6" y="9" width="52" height="34" rx="4"/><path d="M26 43l-2 9M38 43l2 9M20 53h24"/><path class="acento" d="M13 36h12"/>',
  webcam: '<circle cx="32" cy="26" r="15"/><circle cx="32" cy="26" r="7"/><circle class="acento" cx="32" cy="26" r="2.5"/><path d="M24 41l-6 11h28l-6-11"/>',
  ssd: '<rect x="6" y="22" width="52" height="20" rx="3"/><rect x="12" y="27" width="10" height="10" rx="1.5"/><rect x="26" y="27" width="10" height="10" rx="1.5"/><path d="M52 26v12"/><path class="acento" d="M42 28h4"/>',
  usb: '<rect x="18" y="20" width="28" height="34" rx="6"/><path d="M24 20V9h16v11M28 13h2M34 13h2"/><path class="acento" d="M26 44h12"/>',
  externo: '<rect x="14" y="6" width="36" height="52" rx="6"/><circle cx="32" cy="27" r="10"/><circle cx="32" cy="27" r="2"/><path class="acento" d="M22 49h8"/>',
  auriculares: '<path d="M12 40v-8a20 20 0 0 1 40 0v8"/><rect x="8" y="38" width="10" height="16" rx="4"/><rect x="46" y="38" width="10" height="16" rx="4"/><path class="acento" d="M18 50c4 6 12 7 16 7"/>',
  altavoces: '<rect x="8" y="10" width="20" height="44" rx="4"/><rect x="36" y="10" width="20" height="44" rx="4"/><circle cx="18" cy="38" r="7"/><circle cx="46" cy="38" r="7"/><circle class="acento" cx="18" cy="20" r="2.5"/><circle class="acento" cx="46" cy="20" r="2.5"/>',
  microfono: '<rect x="23" y="6" width="18" height="30" rx="9"/><path d="M16 30a16 16 0 0 0 32 0M32 46v8M22 56h20"/><path class="acento" d="M28 16h8M28 22h8"/>',
  alfombrilla: '<rect x="4" y="18" width="56" height="30" rx="6"/><rect x="38" y="24" width="12" height="18" rx="6"/><path class="acento" d="M10 42h18"/>',
  soporte: '<path d="M10 46l36-14 8 3-36 14z"/><path d="M14 49l2 6M48 37l2 10M22 52h30"/><path class="acento" d="M18 44l22-8"/>',
  caja: '<path d="M8 20l24-10 24 10v26L32 56 8 46z"/><path d="M8 20l24 10 24-10M32 30v26"/>',
};

function dibujoDe(producto) {
  const nombre = producto.nombre.toLowerCase();
  const reglas = [
    ['ratón', 'raton'], ['teclado', 'teclado'], ['monitor', 'monitor'], ['webcam', 'webcam'],
    ['ssd', 'ssd'], ['usb', 'usb'], ['externo', 'externo'], ['auricular', 'auriculares'],
    ['altavo', 'altavoces'], ['micrófono', 'microfono'], ['alfombrilla', 'alfombrilla'], ['soporte', 'soporte'],
  ];
  const clave = reglas.find(([palabra]) => nombre.includes(palabra))?.[1] ?? 'caja';
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DIBUJOS[clave]}</svg>`;
}

/** El catálogo entra en cascada solo la primera vez que se pinta. */
let catalogoPintado = false;

function pintarProductos() {
  const contenedor = $('productos');

  if (!estado.catalogoCargado) {
    // Solo se llega aquí si la carga ha fallado (el aviso ya explica por qué).
    contenedor.innerHTML = `
      <div class="catalogo-caido">
        <div class="icono-vacio" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M7 7l10 10M9 3v4M15 3v4M6 7h12v4a6 6 0 0 1-12 0zM12 17v4"/></svg>
        </div>
        <strong>El catálogo no está disponible ahora mismo.</strong>
        <span>Comprueba la conexión y vuelve a intentarlo.</span>
        <button type="button" class="boton-reintentar" data-reintentar>Reintentar</button>
      </div>`;
    return;
  }

  const visibles = estado.productos.filter(
    (p) => estado.filtro === null || p.categoria_id === estado.filtro,
  );

  if (!visibles.length) {
    contenedor.innerHTML = `
      <p class="sin-productos">
        ${estado.productos.length ? 'No hay productos en esta categoría.' : 'No hay productos.'}
      </p>`;
    return;
  }

  const sinCliente = estado.clienteId === null;
  const categoria = (id) => estado.categorias.find((c) => c.id === id)?.nombre ?? '';

  contenedor.classList.toggle('entrando', !catalogoPintado);
  catalogoPintado = true;

  contenedor.innerHTML = visibles.map((p, i) => {
    const agotado = p.stock <= 0;
    const desactivado = agotado || sinCliente;
    const titulo = sinCliente && !agotado ? ' title="Elige un cliente para comprar"' : '';
    const pocas = !agotado && p.stock <= 3 ? `<span class="etiqueta-stock">${p.stock === 1 ? 'Queda 1' : `Quedan ${p.stock}`}</span>` : '';
    return `
      <article class="producto" style="--i:${i}">
        <div class="producto-placa">
          ${categoria(p.categoria_id) ? `<span class="categoria-chip">${html(categoria(p.categoria_id))}</span>` : ''}
          ${agotado ? '<span class="etiqueta-stock agotado agotado-texto">Agotado</span>' : pocas}
          ${dibujoDe(p)}
        </div>
        <div class="producto-cuerpo">
          <h3>${html(p.nombre)}</h3>
          <p class="descripcion">${html(p.descripcion)}</p>
          ${valoracionDe(p.id)}
          <div class="producto-pie">
            <p class="precio">${euros(p.precio)}</p>
            <button type="button" class="boton-anadir"
                    data-anadir="${p.id}" ${desactivado ? 'disabled' : ''}${titulo}
                    aria-label="${agotado ? `${html(p.nombre)}: agotado` : `Añadir ${html(p.nombre)} al carrito`}">
              ${agotado ? 'Agotado' : 'Añadir'}
            </button>
          </div>
        </div>
      </article>`;
  }).join('');
}

function pintarClientes() {
  const boton = $('boton-cliente');
  const lista = $('lista-clientes');

  if (!estado.clientes.length) {
    boton.textContent = 'Sin clientes';
    boton.disabled = true;
    lista.innerHTML = '';
    return;
  }

  const actual = estado.clientes.find((c) => c.id === estado.clienteId);
  boton.textContent = actual ? actual.nombre : 'Elige cliente';
  boton.disabled = false;
  lista.innerHTML = estado.clientes.map((c) => `
    <li>
      <button type="button" class="dropdown-item ${c.id === estado.clienteId ? 'active' : ''}"
              data-cliente="${c.id}" ${c.id === estado.clienteId ? 'aria-current="true"' : ''}>
        ${html(c.nombre)}
      </button>
    </li>`).join('');
}

function pintarCarrito() {
  const { lineas } = estado.carrito;
  const lista = $('lineas-carrito');

  $('lateral').classList.toggle('ocupado', estado.ocupado);

  if (estado.cargandoCarrito) {
    lista.innerHTML = '<li class="carrito-vacio">Cargando carrito…</li>';
  } else if (!lineas.length) {
    lista.innerHTML = '<li class="carrito-vacio">Tu carrito está vacío</li>';
  } else {
    lista.innerHTML = lineas.map((l) => `
      <li class="linea-carrito ${l.disponible ? '' : 'no-disponible'}">
        <span class="nombre">${html(l.nombre)}</span>
        <span class="cantidad" role="group" aria-label="Cantidad de ${html(l.nombre)}">
          <button type="button" data-menos="${l.producto_id}" aria-label="Quitar uno">−</button>
          <output>${l.cantidad}</output>
          <button type="button" data-mas="${l.producto_id}" aria-label="Añadir uno"
                  ${l.disponible ? '' : 'disabled'}>+</button>
        </span>
        <span class="subtotal">${l.disponible ? euros(l.precio * l.cantidad) : '—'}</span>
        <button type="button" class="quitar" data-quitar="${l.producto_id}"
                aria-label="Quitar ${html(l.nombre)} del carrito">×</button>
      </li>`).join('');
  }

  const piezas = lineas.reduce((suma, l) => suma + l.cantidad, 0);
  const contador = $('contador-carrito');
  // Si hay más piezas que antes, el botón del carrito «se pulsa» como una tecla.
  if (estado.animarCarrito && !estado.cargandoCarrito && piezas > Number(contador.textContent || 0)) {
    estado.animarCarrito = false;
    const boton = $('boton-carrito');
    boton.classList.remove('pulsado');
    void boton.offsetWidth;
    boton.classList.add('pulsado');
  }
  $('total-carrito').textContent = euros(sumaLineas(lineas));
  contador.textContent = piezas;
  $('boton-comprar').disabled = !lineas.length || lineas.some((l) => !l.disponible) ||
    estado.ocupado || estado.cargandoCarrito;
}

/** Cinco estrellas pulsables con la nota actual del cliente. */
function estrellasPara(linea) {
  if (!linea.disponible) return '';
  const nota = estado.misValoraciones.get(linea.producto_id) ?? 0;
  const botones = [1, 2, 3, 4, 5].map((n) => `
    <button type="button" class="estrella-btn ${n <= nota ? 'llena' : ''}"
            data-valorar="${linea.producto_id}" data-estrellas="${n}"
            aria-label="Valorar ${html(linea.nombre)} con ${estrellasTexto(n)}"
            aria-pressed="${n === nota}">${n <= nota ? '★' : '☆'}</button>`).join('');
  const titulo = nota ? `Tu nota: ${estrellasTexto(nota)}` : 'Valora este producto';
  return `<span class="estrellas" role="group" title="${titulo}" aria-label="${titulo}">${botones}</span>`;
}

function pintarPedidos() {
  const contenedor = $('lista-pedidos');

  if (estado.clienteId === null) {
    contenedor.innerHTML = '<p class="pedidos-vacio">Elige un cliente para ver sus pedidos.</p>';
    return;
  }
  if (estado.pedidosEstado === 'cargando') {
    contenedor.innerHTML = '<p class="pedidos-vacio">Cargando pedidos…</p>';
    return;
  }
  if (estado.pedidosEstado === 'error') {
    contenedor.innerHTML = '<p class="pedidos-vacio">No se han podido cargar tus pedidos.</p>';
    return;
  }
  if (!estado.pedidos.length) {
    contenedor.innerHTML = `
      <div class="pedidos-vacio vacio-amable">
        <div class="icono-vacio" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M6 7h12l-1 13H7z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>
        </div>
        <strong>Todavía no has hecho ningún pedido.</strong>
        <span>Cuando compres algo, lo verás aquí.</span>
      </div>`;
    return;
  }

  contenedor.innerHTML = estado.pedidos.map((p) => `
    <article class="pedido" aria-labelledby="pedido-${p.id}">
      <header class="pedido-cabecera">
        <div>
          <h3 id="pedido-${p.id}">Pedido n.º ${p.id}</h3>
          <time class="fecha" ${p.fecha ? `datetime="${p.fecha.toISOString()}"` : ''}>
            ${p.fecha ? html(formatoFecha.format(p.fecha)) : 'Pedido anterior · fecha no registrada'}
          </time>
        </div>
        <strong class="total-pedido">${euros(p.total)}</strong>
      </header>
      <ul class="lineas-pedido">
        ${p.lineas.map((l) => `
          <li>
            <span class="nombre">${l.cantidad} × ${html(l.nombre)}</span>
            ${estrellasPara(l)}
            <span class="subtotal">${euros(l.precio * l.cantidad)}</span>
          </li>`).join('')}
      </ul>
      <button type="button" class="boton-repetir" data-repetir="${p.id}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/></svg>
        Repetir pedido
      </button>
    </article>`).join('');
}

function pintarTodo() {
  pintarClientes();
  pintarFiltros();
  pintarProductos();
  pintarCarrito();
  pintarPedidos();
}

/* -----------------------------------------------------------------------------
   7. Cargar datos
   -------------------------------------------------------------------------- */
async function cargarCatalogo() {
  try {
    const { categorias, productos } = await api.cargarCatalogo();
    estado.categorias = categorias;
    estado.productos = productos;
    estado.catalogoCargado = true;
    if (estado.filtro !== null && !categorias.some((c) => c.id === estado.filtro)) estado.filtro = null;
  } catch (error) {
    estado.catalogoCargado = false;
    throw error;
  }
}

async function cargarClientes() {
  estado.clientes = await api.cargarClientes();
}

async function cargarResumenValoraciones() {
  try {
    estado.resumenValoraciones = await api.cargarResumenValoraciones();
  } catch (error) {
    estado.resumenValoraciones = null;
    throw error;
  }
}

/** Lee el carrito abierto del cliente elegido desde la base de datos. */
async function cargarCarrito() {
  const peticion = ++estado.peticionCarrito;
  const clienteId = estado.clienteId;

  if (clienteId === null) {
    estado.carrito = { id: null, lineas: [] };
    pintarCarrito();
    return;
  }

  estado.cargandoCarrito = true;
  pintarCarrito();
  try {
    const carrito = await api.cargarCarrito(clienteId);
    if (peticion !== estado.peticionCarrito) return;   // hay una lectura más reciente
    estado.carrito = carrito;
    quitarAviso('carrito');
  } catch (error) {
    if (peticion !== estado.peticionCarrito) return;
    // Se conserva lo último que se sabía: el carrito no está vacío, es que no se ha podido leer.
    avisar(mensajeCarga(error, 'No se ha podido cargar el carrito'), 'danger', { clave: 'carrito' });
  } finally {
    if (peticion === estado.peticionCarrito) {
      estado.cargandoCarrito = false;
      pintarCarrito();
    }
  }
}

/** Lee los pedidos y las notas del cliente elegido. */
async function cargarPedidos() {
  const peticion = ++estado.peticionPedidos;
  const clienteId = estado.clienteId;
  if (clienteId === null) {
    estado.pedidos = [];
    estado.misValoraciones = new Map();
    pintarPedidos();
    return;
  }

  estado.pedidosEstado = 'cargando';
  pintarPedidos();
  const [pedidos, notas] = await Promise.allSettled([
    api.cargarPedidos(clienteId),
    api.cargarMisValoraciones(clienteId),
  ]);
  if (peticion !== estado.peticionPedidos) return;   // hay una lectura más reciente

  if (pedidos.status === 'fulfilled') {
    estado.pedidos = pedidos.value;
    estado.pedidosEstado = 'listo';
    quitarAviso('pedidos');
  } else {
    estado.pedidos = [];
    estado.pedidosEstado = 'error';
    avisar(mensajeCarga(pedidos.reason, 'No se han podido cargar tus pedidos'), 'danger', { clave: 'pedidos' });
  }

  if (notas.status === 'fulfilled') {
    estado.misValoraciones = notas.value;
  } else {
    estado.misValoraciones = new Map();
    // Si fallan también los pedidos, ya hay un aviso: no se repite.
    if (pedidos.status === 'fulfilled') {
      avisar(mensajeCarga(notas.reason, 'No se han podido cargar tus valoraciones'), 'danger', { clave: 'mis-valoraciones' });
    }
  }
  pintarPedidos();
}

/** Recarga el catálogo (stock) y la media de valoraciones, avisando si fallan. */
async function refrescarCatalogo() {
  const [catalogo, valoraciones] = await Promise.allSettled([cargarCatalogo(), cargarResumenValoraciones()]);
  if (catalogo.status === 'rejected') {
    avisar(mensajeCarga(catalogo.reason, 'No se ha podido cargar el catálogo'), 'danger', { clave: 'catalogo' });
  } else {
    quitarAviso('catalogo');
  }
  if (valoraciones.status === 'rejected') {
    avisar(mensajeCarga(valoraciones.reason, 'No se han podido cargar las valoraciones'), 'danger', { clave: 'valoraciones' });
  } else {
    quitarAviso('valoraciones');
  }
  pintarFiltros();
  pintarProductos();
}

function elegirCliente(id) {
  if (!estado.clientes.some((c) => c.id === id)) return;
  estado.clienteId = id;
  // Lo del cliente anterior desaparece hasta que se lea lo del nuevo.
  estado.carrito = { id: null, lineas: [] };
  estado.pedidos = [];
  estado.misValoraciones = new Map();
  try { localStorage.setItem(CLAVE_CLIENTE, String(id)); } catch { /* sin localStorage: no pasa nada */ }
  pintarClientes();
  pintarProductos();
  cargarCarrito();
  cargarPedidos();
}

function clienteGuardado() {
  try {
    const id = Number(localStorage.getItem(CLAVE_CLIENTE));
    return estado.clientes.some((c) => c.id === id) ? id : null;
  } catch {
    return null;
  }
}

/* -----------------------------------------------------------------------------
   8. Acciones: carrito, compra, repetir pedido y valorar
   -------------------------------------------------------------------------- */
/** Stock conocido de un producto (catálogo si está, si no el de la línea). */
function stockDe(productoId) {
  const producto = estado.productos.find((p) => p.id === productoId);
  if (producto) return producto.stock;
  return estado.carrito.lineas.find((l) => l.producto_id === productoId)?.stock ?? 0;
}

/**
 * Pone la cantidad de un producto en el carrito y la guarda en la base de
 * datos: 0 quita la línea; si no existe, la crea (y el carrito si hace falta).
 */
async function ponerCantidad(productoId, cantidad) {
  if (estado.ocupado || estado.cargandoCarrito || estado.clienteId === null) return;

  const stock = stockDe(productoId);
  const linea = estado.carrito.lineas.find((l) => l.producto_id === productoId);
  const actual = linea?.cantidad ?? 0;

  if (cantidad > actual && cantidad > stock) {
    const nombre = linea?.nombre ?? estado.productos.find((p) => p.id === productoId)?.nombre ?? '';
    avisar(stock <= 0 ? `${nombre}: agotado.` : `${unidades(stock)} de ${nombre}.`, 'warning',
      { clave: 'stock', segundos: 4 });
    return;
  }

  const clienteId = estado.clienteId;
  estado.ocupado = true;
  estado.animarCarrito = cantidad > actual;
  pintarCarrito();
  try {
    if (cantidad <= 0) {
      if (linea) await api.quitarLinea(linea.id);
    } else if (linea) {
      await api.cambiarLinea(linea.id, cantidad);
    } else {
      if (estado.carrito.id === null) estado.carrito.id = await api.crearCarrito(clienteId);
      await api.anadirLinea(estado.carrito.id, productoId, cantidad);
    }
    quitarAviso('guardar');
  } catch (error) {
    avisar(`No se ha podido guardar el carrito${error.codigo}: ${sinPunto(error.message)}.`, 'danger', { clave: 'guardar' });
  } finally {
    estado.ocupado = false;
  }
  // La base de datos manda: se vuelve a leer el carrito tal y como ha quedado.
  if (estado.clienteId === clienteId) await cargarCarrito();
}

async function comprar() {
  const { id, lineas } = estado.carrito;
  if (estado.ocupado || id === null || !lineas.length) return;

  const total = sumaLineas(lineas);
  estado.ocupado = true;
  pintarCarrito();
  let comprado = false;
  try {
    await api.comprar(id);
    comprado = true;
    avisar(`¡Compra realizada! Total: ${euros(total)}. La tienes en «Mis pedidos».`, 'success',
      { clave: 'compra', segundos: 6 });
  } catch (error) {
    avisar(`No se ha podido completar la compra${error.codigo}: ${sinPunto(error.message)}.`, 'danger', { clave: 'compra' });
  } finally {
    estado.ocupado = false;
  }
  // El stock ha cambiado y hay un pedido nuevo: se recarga todo lo del cliente.
  await Promise.all([refrescarCatalogo(), cargarCarrito(), comprado ? cargarPedidos() : null]);
}

/**
 * «Repetir pedido»: mete en el carrito los productos de un pedido con sus
 * cantidades, sumándolas a lo que ya hubiera. Si no hay stock para todo,
 * mete lo que se pueda y avisa de lo que falta.
 */
async function repetirPedido(pedidoId) {
  const pedido = estado.pedidos.find((p) => p.id === pedidoId);
  if (!pedido || estado.ocupado || estado.cargandoCarrito || estado.clienteId === null) return;

  const clienteId = estado.clienteId;
  const anadidos = [];
  const faltan = [];
  let sinConexion = false;
  estado.ocupado = true;
  estado.animarCarrito = true;
  pintarCarrito();
  try {
    // Stock y carrito al día, leídos de la base de datos justo ahora.
    const { productos } = await api.cargarCatalogo();
    estado.productos = productos;
    const carrito = await api.cargarCarrito(clienteId);

    for (const l of pedido.lineas) {
      const producto = estado.productos.find((p) => p.id === l.producto_id);
      if (!producto) {
        faltan.push(`${l.nombre} (ya no está a la venta)`);
        continue;
      }
      const linea = carrito.lineas.find((x) => x.producto_id === l.producto_id);
      const enCarrito = linea?.cantidad ?? 0;
      const caben = Math.max(0, Math.min(l.cantidad, producto.stock - enCarrito));

      if (caben < l.cantidad) {
        if (producto.stock <= 0) faltan.push(`${producto.nombre} (agotado)`);
        else if (caben === 0) faltan.push(`${producto.nombre} (ya tienes en el carrito las ${producto.stock} unidades que quedan)`);
        else faltan.push(`${producto.nombre} (solo se han podido añadir ${caben} de ${l.cantidad})`);
      }
      if (caben === 0) continue;

      if (linea) {
        await api.cambiarLinea(linea.id, enCarrito + caben);
      } else {
        if (carrito.id === null) carrito.id = await api.crearCarrito(clienteId);
        await api.anadirLinea(carrito.id, l.producto_id, caben);
      }
      anadidos.push(`${caben} × ${producto.nombre}`);
    }

    if (!faltan.length) {
      avisar(`Pedido n.º ${pedido.id} añadido al carrito.`, 'success', { clave: 'repetir', segundos: 5 });
    } else if (anadidos.length) {
      avisar(`Se ha añadido al carrito lo que había en stock (${anadidos.join(', ')}). ` +
        `No hay suficiente de: ${faltan.join('; ')}.`, 'warning', { clave: 'repetir' });
    } else {
      avisar(`No se ha podido añadir nada del pedido n.º ${pedido.id}: ${faltan.join('; ')}.`, 'warning',
        { clave: 'repetir' });
    }
  } catch (error) {
    sinConexion = error.tipo === 'red';
    const hecho = anadidos.length ? ` Se llegó a añadir: ${anadidos.join(', ')}.` : '';
    avisar(`No se ha podido repetir el pedido${error.codigo}: ${sinPunto(error.message)}.${hecho}`, 'danger',
      { clave: 'repetir' });
  } finally {
    estado.ocupado = false;
  }
  pintarFiltros();
  pintarProductos();
  // Sin conexión no tiene sentido volver a leer el carrito (ya hay aviso);
  // se queda como estaba y se pinta de nuevo para reactivar los botones.
  if (sinConexion) pintarCarrito();
  else if (estado.clienteId === clienteId) await cargarCarrito();
}

/** Guarda (o cambia) la nota del cliente a un producto que ha comprado. */
async function valorar(productoId, estrellas) {
  if (estado.ocupado || estado.clienteId === null) return;
  const nombre = estado.pedidos.flatMap((p) => p.lineas).find((l) => l.producto_id === productoId)?.nombre ?? '';
  const clienteId = estado.clienteId;

  estado.ocupado = true;
  pintarCarrito();
  try {
    await api.valorar(clienteId, productoId, estrellas);
    estado.misValoraciones.set(productoId, estrellas);
    avisar(`Has valorado ${nombre} con ${estrellasTexto(estrellas)}. ¡Gracias!`, 'success',
      { clave: 'valorar', segundos: 4 });
  } catch (error) {
    const motivo = error.esRLS ? 'solo puedes valorar productos que hayas comprado' : sinPunto(error.message);
    avisar(`No se ha podido guardar tu valoración${error.codigo}: ${motivo}.`, 'danger', { clave: 'valorar' });
  } finally {
    estado.ocupado = false;
    pintarCarrito();
  }
  pintarPedidos();
  // La media del catálogo la calcula la base de datos.
  try {
    await cargarResumenValoraciones();
    quitarAviso('valoraciones');
  } catch (error) {
    avisar(mensajeCarga(error, 'No se han podido cargar las valoraciones'), 'danger', { clave: 'valoraciones' });
  }
  pintarProductos();
}

/* -----------------------------------------------------------------------------
   9. Eventos (delegación: un oyente por zona)
   -------------------------------------------------------------------------- */
$('filtros').addEventListener('click', (e) => {
  const boton = e.target.closest('[data-filtro]');
  if (!boton) return;
  estado.filtro = boton.dataset.filtro === '' ? null : Number(boton.dataset.filtro);
  pintarFiltros();
  pintarProductos();
});

/** Esqueleto de tarjetas mientras se carga el catálogo. */
function esqueletoCatalogo(n = 6) {
  return Array.from({ length: n }, () => `
    <div class="producto esqueleto" aria-hidden="true">
      <div class="producto-placa"></div>
      <div class="producto-cuerpo"><span></span><span></span><span></span></div>
    </div>`).join('') + '<p class="visually-hidden" role="status">Cargando catálogo…</p>';
}

/**
 * El dibujo del producto «vuela» hasta el botón del carrito. Solo es un
 * gesto visual: el carrito de verdad lo cambia ponerCantidad().
 */
function volarAlCarrito(origen) {
  const destino = $('boton-carrito');
  if (!origen || !destino || !origen.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const desde = origen.getBoundingClientRect();
  const hasta = destino.getBoundingClientRect();
  if (!desde.width || !hasta.width) return;

  const ficha = document.createElement('div');
  ficha.className = 'ficha-voladora';
  ficha.setAttribute('aria-hidden', 'true');
  ficha.innerHTML = origen.outerHTML;
  const lado = Math.min(desde.width, desde.height, 96);
  Object.assign(ficha.style, {
    left: `${desde.left + desde.width / 2 - lado / 2}px`,
    top: `${desde.top + desde.height / 2 - lado / 2}px`,
    width: `${lado}px`,
    height: `${lado}px`,
  });
  document.body.append(ficha);

  const dx = hasta.left + hasta.width / 2 - (desde.left + desde.width / 2);
  const dy = hasta.top + hasta.height / 2 - (desde.top + desde.height / 2);
  const vuelo = ficha.animate([
    { transform: 'translate(0, 0) scale(1)', opacity: 1 },
    { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 70}px) scale(.7)`, opacity: 1, offset: 0.55 },
    { transform: `translate(${dx}px, ${dy}px) scale(.18)`, opacity: 0.2 },
  ], { duration: 650, easing: 'cubic-bezier(.45, 0, .2, 1)' });
  vuelo.onfinish = () => ficha.remove();
  vuelo.oncancel = () => ficha.remove();
}

$('productos').addEventListener('click', (e) => {
  if (e.target.closest('[data-reintentar]')) {
    $('productos').innerHTML = esqueletoCatalogo();
    if (estado.clientes.length) {
      refrescarCatalogo();
    } else {
      // Si al abrir no se pudo conectar, se vuelve a cargar todo (también los clientes).
      quitarAviso('conexion');
      iniciar();
    }
    return;
  }
  const boton = e.target.closest('[data-anadir]');
  if (!boton) return;
  const id = Number(boton.dataset.anadir);
  const actual = estado.carrito.lineas.find((l) => l.producto_id === id)?.cantidad ?? 0;
  // Solo vuela si de verdad se va a poder añadir (si no, sale el aviso de stock)
  if (!estado.ocupado && !estado.cargandoCarrito && actual + 1 <= stockDe(id)) {
    volarAlCarrito(boton.closest('.producto')?.querySelector('.producto-placa svg'));
  }
  ponerCantidad(id, actual + 1);
});

$('lista-clientes').addEventListener('click', (e) => {
  const boton = e.target.closest('[data-cliente]');
  if (boton) elegirCliente(Number(boton.dataset.cliente));
});

$('lineas-carrito').addEventListener('click', (e) => {
  const boton = e.target.closest('[data-mas],[data-menos],[data-quitar]');
  if (!boton) return;
  const { mas, menos, quitar } = boton.dataset;
  const id = Number(mas ?? menos ?? quitar);
  const actual = estado.carrito.lineas.find((l) => l.producto_id === id)?.cantidad ?? 0;
  if (mas) ponerCantidad(id, actual + 1);
  else if (menos) ponerCantidad(id, actual - 1);
  else ponerCantidad(id, 0);
});

$('boton-comprar').addEventListener('click', comprar);

$('lista-pedidos').addEventListener('click', (e) => {
  const repetir = e.target.closest('[data-repetir]');
  if (repetir) {
    repetirPedido(Number(repetir.dataset.repetir));
    return;
  }
  const estrella = e.target.closest('[data-valorar]');
  if (estrella) valorar(Number(estrella.dataset.valorar), Number(estrella.dataset.estrellas));
});

/* -----------------------------------------------------------------------------
   10. Inicio
   -------------------------------------------------------------------------- */
async function iniciar() {
  // Catálogo, clientes y valoraciones se cargan a la vez y por separado:
  // si falla uno, los demás siguen.
  const cargas = [
    { clave: 'catalogo', texto: 'No se ha podido cargar el catálogo', promesa: cargarCatalogo() },
    { clave: 'clientes', texto: 'No se han podido cargar los clientes', promesa: cargarClientes() },
    { clave: 'valoraciones', texto: 'No se han podido cargar las valoraciones', promesa: cargarResumenValoraciones() },
  ];
  const resultados = await Promise.allSettled(cargas.map((c) => c.promesa));
  const fallos = cargas
    .map((c, i) => ({ ...c, error: resultados[i].reason }))
    .filter((_, i) => resultados[i].status === 'rejected');

  const todoIgual = fallos.length === cargas.length &&
    fallos.every((f) => f.error?.tipo === fallos[0].error?.tipo && f.error?.status === fallos[0].error?.status);

  if (todoIgual) {
    // Falla todo por la misma causa (clave mal, sin servidor…): un solo aviso.
    avisar(mensajeCarga(fallos[0].error, 'No se ha podido conectar con la tienda'), 'danger', { clave: 'conexion' });
  } else {
    for (const f of fallos) avisar(mensajeCarga(f.error, f.texto), 'danger', { clave: f.clave });
  }

  if (estado.clientes.length) {
    estado.clienteId = clienteGuardado() ?? estado.clientes[0].id;
  }
  pintarTodo();
  await Promise.all([cargarCarrito(), cargarPedidos()]);
}

// Red de seguridad: si algo inesperado falla, se avisa en vez de dejar un
// «Uncaught» en la consola.
window.addEventListener('unhandledrejection', (e) => {
  e.preventDefault();
  avisar('Ha ocurrido un error inesperado. Recarga la página.', 'danger', { clave: 'inesperado' });
});
window.addEventListener('error', (e) => {
  e.preventDefault();
  avisar('Ha ocurrido un error inesperado. Recarga la página.', 'danger', { clave: 'inesperado' });
});

iniciar();
