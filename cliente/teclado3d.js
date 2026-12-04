/* =============================================================================
   MiTienda · teclado y ratón 3D de la portada (Three.js)

   Un trozo de teclado de aluminio con teclas que escriben «Mi Tienda», la
   «Esc» en naranja y una barra espaciadora que dice «Comprar», con su ratón al
   lado. Las teclas caen al cargar, se hunden al pasar el ratón o al hacer
   clic, y también al escribir con tu propio teclado (prueba a teclear
   «mitienda»). El conjunto se inclina un poco hacia el puntero.

   Es decoración: si no hay WebGL o no carga Three.js se quedan las teclas de
   CSS y la tienda funciona igual. Todo va dentro de try/catch: nunca deja un
   error sin capturar en la consola.
   ========================================================================== */

const contenedor = document.getElementById('escena');
const sinMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function hayWebGL() {
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

async function iniciar() {
  if (!contenedor || !hayWebGL()) return;

  // «three» y «three/addons/» salen del importmap de index.html (CDN jsDelivr)
  const THREE = await import('three');
  const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
  try { await document.fonts?.load('800 64px Archivo'); } catch { /* se usa la fuente del sistema */ }

  const COLOR = {
    naranja: 0xff5a1f,
    blanco: 0xf4f6f8,
    grafito: 0x272c34,
    aluminio: 0xc3c9d0,
    placa: 0x2b3038,
  };

  /* ---------------------------------------------------------------------
     Escena, cámara, luces y reflejos
     ------------------------------------------------------------------ */
  const escena = new THREE.Scene();
  const camara = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  const render = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  render.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  render.shadowMap.enabled = true;
  render.shadowMap.type = THREE.PCFSoftShadowMap;
  render.outputColorSpace = THREE.SRGBColorSpace;
  // «Neutral» respeta los colores de marca (el naranja sigue siendo naranja)
  render.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
  render.toneMappingExposure = 0.95;

  // Reflejos de una habitación neutra: el aluminio y el plástico se ven reales
  const pmrem = new THREE.PMREMGenerator(render);
  escena.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  escena.environmentIntensity = 0.55;
  pmrem.dispose();

  escena.add(new THREE.HemisphereLight(0xffffff, 0xaab3bd, 0.55));
  const sol = new THREE.DirectionalLight(0xffffff, 2.0);
  sol.position.set(-5, 11, 6);
  sol.castShadow = true;
  sol.shadow.mapSize.set(2048, 2048);
  Object.assign(sol.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 1, far: 40 });
  sol.shadow.radius = 5;
  sol.shadow.bias = -0.0004;
  sol.shadow.normalBias = 0.02;
  escena.add(sol);
  const contra = new THREE.DirectionalLight(0xffd9c7, 0.9);   // contraluz cálido, de la tecla naranja
  contra.position.set(6, 4, -6);
  escena.add(contra);

  const suelo = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.14 }));
  suelo.rotation.x = -Math.PI / 2;
  suelo.receiveShadow = true;
  escena.add(suelo);

  /* ---------------------------------------------------------------------
     Piezas
     ------------------------------------------------------------------ */
  // Rectángulo redondeado (para la carcasa y para las teclas)
  function rectanguloRedondeado(ancho, fondo, r) {
    const x = -ancho / 2, y = -fondo / 2;
    const forma = new THREE.Shape();
    forma.moveTo(x + r, y);
    forma.lineTo(x + ancho - r, y);
    forma.quadraticCurveTo(x + ancho, y, x + ancho, y + r);
    forma.lineTo(x + ancho, y + fondo - r);
    forma.quadraticCurveTo(x + ancho, y + fondo, x + ancho - r, y + fondo);
    forma.lineTo(x + r, y + fondo);
    forma.quadraticCurveTo(x, y + fondo, x, y + fondo - r);
    forma.lineTo(x, y + r);
    forma.quadraticCurveTo(x, y, x + r, y);
    return forma;
  }

  function bloque(ancho, fondo, alto, r, bisel) {
    const g = new THREE.ExtrudeGeometry(rectanguloRedondeado(ancho, fondo, r), {
      depth: alto, bevelEnabled: true, bevelThickness: bisel, bevelSize: bisel, bevelSegments: 5, curveSegments: 10,
    });
    g.rotateX(-Math.PI / 2);          // la extrusión pasa a ir hacia arriba
    g.translate(0, bisel, 0);         // la base queda en y = 0
    return g;
  }

  // Tecla «esculpida»: más estrecha arriba que abajo, como una tecla de verdad
  const ALTO_TECLA = 0.44;
  function geometriaTecla(ancho, fondo) {
    const g = bloque(ancho, fondo, ALTO_TECLA - 0.16, 0.14, 0.08);
    g.computeBoundingBox();
    const { min, max } = g.boundingBox;
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) - min.y) / (max.y - min.y);
      const s = 1 - 0.12 * t;
      pos.setX(i, pos.getX(i) * s);
      pos.setZ(i, pos.getZ(i) * (1 - 0.14 * t) - 0.04 * t);   // un poco inclinada hacia atrás
    }
    g.computeVertexNormals();
    return g;
  }

  function etiqueta(texto, colorTexto, ancho) {
    const lienzo = document.createElement('canvas');
    const alto = 256;
    lienzo.width = Math.round(alto * ancho);
    lienzo.height = alto;
    const ctx = lienzo.getContext('2d');
    const largo = [...texto].length;
    const tam = largo > 3 ? 66 : largo > 1 ? 90 : 124;
    ctx.font = `800 ${tam}px Archivo, "Segoe UI", "Segoe UI Symbol", Arial, sans-serif`;
    ctx.fillStyle = colorTexto;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(texto, lienzo.width / 2, alto / 2 + 6);
    const textura = new THREE.CanvasTexture(lienzo);
    textura.colorSpace = THREE.SRGBColorSpace;
    textura.anisotropy = render.capabilities.getMaxAnisotropy();
    return textura;
  }

  const conjunto = new THREE.Group();   // teclado + ratón (lo que se inclina)
  escena.add(conjunto);

  /* ---- Teclado ---- */
  const U = 1;            // ancho de una tecla
  const HUECO = 0.14;
  const PASO = U + HUECO;
  const COLUMNAS = 6;
  const ANCHO = COLUMNAS * PASO - HUECO;           // 6,7
  const filas = [
    // [texto, ancho en teclas (o 'resto'), tipo, teclas físicas que la pulsan]
    { z: -PASO, teclas: [['Esc', 1, 'naranja', ['escape']], ['M', 1, null, ['m']], ['i', 1, null, ['i']],
                         ['★', 1, null, ['*']], ['€', 1, null, ['€']], ['⌫', 1, null, ['backspace']]] },
    { z: 0, teclas: [['T', 1, null, ['t']], ['i', 1, null, ['i']], ['e', 1, null, ['e']], ['n', 1, null, ['n']],
                     ['d', 1, null, ['d']], ['a', 1, null, ['a']]] },
    { z: PASO, teclas: [['−', 1, null, ['-']], ['Comprar', 'resto', 'grafito', [' ', 'enter']], ['+', 1, null, ['+']]] },
  ];

  const teclado = new THREE.Group();
  conjunto.add(teclado);

  // Carcasa de aluminio con la placa oscura donde van las teclas
  const ancho = ANCHO + 0.7, fondo = 3 * PASO - HUECO + 0.7;
  const carcasa = new THREE.Mesh(
    bloque(ancho, fondo, 0.3, 0.42, 0.1),
    new THREE.MeshStandardMaterial({ color: COLOR.aluminio, metalness: 0.85, roughness: 0.32 }),
  );
  carcasa.castShadow = true;
  carcasa.receiveShadow = true;
  teclado.add(carcasa);
  const placa = new THREE.Mesh(
    bloque(ANCHO + 0.16, 3 * PASO - HUECO + 0.16, 0.02, 0.2, 0.01),
    new THREE.MeshStandardMaterial({ color: COLOR.placa, metalness: 0.3, roughness: 0.7 }),
  );
  placa.position.y = 0.48;
  placa.receiveShadow = true;
  teclado.add(placa);
  const BASE_TECLAS = 0.52;

  const teclas = [];
  const geometrias = new Map();
  const materiales = {
    blanco: new THREE.MeshPhysicalMaterial({ color: COLOR.blanco, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.5 }),
    naranja: new THREE.MeshPhysicalMaterial({ color: COLOR.naranja, roughness: 0.38, clearcoat: 0.4, clearcoatRoughness: 0.35 }),
    grafito: new THREE.MeshPhysicalMaterial({ color: COLOR.grafito, roughness: 0.42, clearcoat: 0.4, clearcoatRoughness: 0.35 }),
  };

  filas.forEach((fila) => {
    const fijas = fila.teclas.filter(([, w]) => w !== 'resto').length;
    let x = -ANCHO / 2;
    fila.teclas.forEach(([texto, unidades, tipo, fisicas]) => {
      const w = unidades === 'resto' ? ANCHO - fijas * PASO : unidades * U + (unidades - 1) * HUECO;
      const clave = w.toFixed(3);
      if (!geometrias.has(clave)) geometrias.set(clave, geometriaTecla(w, U));
      // Cada tecla con su material (para poder iluminarla sin tocar las demás)
      const material = materiales[tipo ?? 'blanco'].clone();
      const tecla = new THREE.Mesh(geometrias.get(clave), material);
      tecla.castShadow = true;
      tecla.receiveShadow = true;

      const etiquetaTecla = new THREE.Mesh(
        new THREE.PlaneGeometry(w * 0.8, U * 0.8),
        new THREE.MeshBasicMaterial({
          map: etiqueta(texto, tipo ? '#ffffff' : '#1d2127', w), transparent: true, toneMapped: false, depthWrite: false,
        }),
      );
      etiquetaTecla.rotation.x = -Math.PI / 2;
      etiquetaTecla.position.set(0, ALTO_TECLA + 0.005, -0.03);
      tecla.add(etiquetaTecla);

      const grupo = new THREE.Group();
      grupo.add(tecla);
      grupo.position.set(x + w / 2, BASE_TECLAS, fila.z);
      teclado.add(grupo);
      teclas.push({
        grupo, tecla, material, fisicas,
        colorBase: material.color.clone(),
        hundir: 0,                           // 0 arriba, 1 abajo del todo
        pulsada: 0,                          // segundos que le quedan pulsada (teclado físico / clic)
        caida: sinMovimiento ? 1 : 0,        // entrada: 0 arriba, 1 en su sitio
        retraso: 0.25 + teclas.length * 0.055,
      });
      x += w + HUECO;
    });
  });

  /* ---- Ratón ---- */
  const raton = new THREE.Group();
  const cuerpoGeo = new THREE.SphereGeometry(1, 64, 40);
  {
    const p = cuerpoGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let y = p.getY(i);
      const z = p.getZ(i);
      if (y < 0) y *= 0.08;                                  // base plana
      const ancho = 0.6 * (1 - 0.12 * Math.max(0, -z));     // más estrecho por delante
      p.setXYZ(i, p.getX(i) * ancho, y * (0.42 + 0.06 * z), z * 1.02);
    }
    cuerpoGeo.translate(0, 0.08 * 0.42, 0);
    cuerpoGeo.computeVertexNormals();
  }
  const cuerpo = new THREE.Mesh(cuerpoGeo, materiales.grafito.clone());
  cuerpo.castShadow = true;
  cuerpo.receiveShadow = true;
  raton.add(cuerpo);
  const rueda = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 32), materiales.naranja);
  rueda.rotation.z = Math.PI / 2;
  rueda.position.set(0, 0.4, -0.46);
  rueda.castShadow = true;
  raton.add(rueda);
  raton.position.set(ANCHO / 2 + 1.75, 0, 0.35);
  raton.rotation.y = -0.18;
  conjunto.add(raton);
  const estadoRaton = { entrada: sinMovimiento ? 1 : 0, levantar: 0, clic: 0 };

  conjunto.position.x = -0.85;
  const GIRO = -0.3;
  conjunto.rotation.y = GIRO;

  render.domElement.setAttribute('aria-hidden', 'true');
  contenedor.append(render.domElement);
  contenedor.classList.add('lista');

  /* ---------------------------------------------------------------------
     Encuadre: la cámara se aleja si el hueco es estrecho
     ------------------------------------------------------------------ */
  function ajustar() {
    const { width, height } = contenedor.getBoundingClientRect();
    if (!width || !height) return;
    render.setSize(width, height, false);
    camara.aspect = width / height;
    const lejos = Math.max(1, 1.9 / camara.aspect);
    camara.position.set(0.4, 8.2 * lejos, 8.6 * lejos);
    camara.lookAt(0.2, 0.1, 0.15);
    camara.updateProjectionMatrix();
    pedirCuadro();
  }

  /* ---------------------------------------------------------------------
     Puntero y teclado físico
     ------------------------------------------------------------------ */
  const rayo = new THREE.Raycaster();
  const puntero = new THREE.Vector2(10, 10);
  const inclinacion = { x: 0, y: 0 };
  let encima = null;        // tecla bajo el puntero
  let sobreRaton = false;

  contenedor.addEventListener('pointermove', (e) => {
    const r = contenedor.getBoundingClientRect();
    puntero.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    puntero.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    inclinacion.x = puntero.y * 0.06;
    inclinacion.y = puntero.x * 0.14;
    pedirCuadro();
  });
  contenedor.addEventListener('pointerleave', () => {
    puntero.set(10, 10);
    inclinacion.x = 0;
    inclinacion.y = 0;
    pedirCuadro();
  });
  contenedor.addEventListener('pointerdown', () => {
    if (encima) encima.pulsada = 0.18;
    if (sobreRaton) estadoRaton.clic = 1;
    pedirCuadro();
  });

  // Escribir con tu teclado pulsa la tecla 3D (y «mitienda» hace la ola)
  let escrito = '';
  window.addEventListener('keydown', (e) => {
    if (!visible || e.ctrlKey || e.metaKey || e.altKey) return;
    const objetivo = e.target;
    if (objetivo instanceof HTMLElement && (objetivo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(objetivo.tagName))) return;
    const k = e.key.toLowerCase();
    const candidatas = teclas.filter((t) => t.fisicas.includes(k));
    if (!candidatas.length) return;
    // Si hay dos iguales (las dos «i»), se alternan
    const t = candidatas.find((c) => c.pulsada <= 0) ?? candidatas[0];
    t.pulsada = 0.16;
    if (/^[a-z]$/.test(k)) {
      escrito = (escrito + k).slice(-8);
      if (escrito === 'mitienda') ola();
    }
    pedirCuadro();
  });

  function ola() {
    if (sinMovimiento) return;
    teclas.forEach((t) => {
      const orden = t.grupo.position.x + (t.grupo.position.z + PASO) * 0.4;
      t.ola = -0.05 * (orden + ANCHO / 2) * 2.2;   // se dispara de izquierda a derecha
    });
    escrito = '';
  }

  /* ---------------------------------------------------------------------
     Bucle: solo dibuja cuando algo se mueve y la portada se ve
     ------------------------------------------------------------------ */
  let visible = true;
  let pedido = false;
  const reloj = new THREE.Clock();
  new IntersectionObserver(([entrada]) => {
    visible = entrada.isIntersecting;
    pedirCuadro();
  }).observe(contenedor);
  document.addEventListener('visibilitychange', pedirCuadro);
  new ResizeObserver(ajustar).observe(contenedor);

  function pedirCuadro() {
    if (pedido || !visible || document.hidden) return;
    pedido = true;
    reloj.getDelta();
    requestAnimationFrame(cuadro);
  }

  const caer = (t) => {                     // llega con un rebote corto
    if (t >= 1) return 1;
    const c = 1.9;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  };
  const acercar = (actual, meta, velocidad, dt) => actual + (meta - actual) * Math.min(1, dt * velocidad);
  let tiempo = 0;
  const brillo = new THREE.Color();
  const BLANCO = new THREE.Color(0xffffff);

  // Si algo falla dibujando, el teclado se queda quieto sin molestar a la tienda
  let roto = false;
  function cuadro() {
    pedido = false;
    if (roto) return;
    try {
      pasoCuadro();
    } catch (error) {
      roto = true;
      console.info('Teclado 3D detenido.', error?.message ?? error);
    }
  }

  function pasoCuadro() {
    if (!visible || document.hidden) return;
    const dt = Math.min(reloj.getDelta(), 0.05);
    tiempo += dt;
    let moviendo = false;

    // ¿Qué hay bajo el puntero?
    rayo.setFromCamera(puntero, camara);
    const tocado = rayo.intersectObjects([...teclas.map((t) => t.tecla), cuerpo], false)[0];
    encima = tocado ? teclas.find((t) => t.tecla === tocado.object) ?? null : null;
    sobreRaton = tocado?.object === cuerpo;
    contenedor.style.cursor = encima || sobreRaton ? 'pointer' : 'default';

    teclas.forEach((t) => {
      if (t.caida < 1) {
        if (tiempo > t.retraso) t.caida = Math.min(1, t.caida + dt / 0.55);
        moviendo = true;
      }
      if (t.ola !== undefined) {
        t.ola += dt;
        if (t.ola > 0 && t.ola < 0.3) t.pulsada = Math.max(t.pulsada, 0.01);
        if (t.ola >= 0.3) delete t.ola;
        moviendo = true;
      }
      if (t.pulsada > 0) { t.pulsada -= dt; moviendo = true; }
      const meta = t === encima || t.pulsada > 0 ? 1 : 0;
      const antes = t.hundir;
      t.hundir = acercar(t.hundir, meta, meta ? 30 : 14, dt);
      if (Math.abs(t.hundir - antes) > 0.0005) moviendo = true;

      t.grupo.position.y = BASE_TECLAS + (1 - caer(t.caida)) * 3 - t.hundir * 0.15;
      // Al pulsarla, la tecla se aclara un poco
      brillo.copy(t.colorBase).lerp(BLANCO, t.hundir * 0.12);
      t.material.color.copy(brillo);
    });

    // Ratón: entra deslizándose, se levanta al pasar por encima y «hace clic»
    if (estadoRaton.entrada < 1) {
      if (tiempo > 0.9) estadoRaton.entrada = Math.min(1, estadoRaton.entrada + dt / 0.7);
      moviendo = true;
    }
    const metaLevantar = sobreRaton ? 1 : 0;
    const antesLevantar = estadoRaton.levantar;
    estadoRaton.levantar = acercar(estadoRaton.levantar, metaLevantar, 10, dt);
    if (Math.abs(estadoRaton.levantar - antesLevantar) > 0.0005) moviendo = true;
    if (estadoRaton.clic > 0) { estadoRaton.clic = Math.max(0, estadoRaton.clic - dt * 4); moviendo = true; }
    const llegada = 1 - Math.pow(1 - estadoRaton.entrada, 3);
    raton.position.x = ANCHO / 2 + 1.75 + (1 - llegada) * 4;
    raton.position.y = estadoRaton.levantar * 0.12;
    raton.rotation.x = -estadoRaton.levantar * 0.06 + Math.sin(estadoRaton.clic * Math.PI) * 0.05;
    rueda.rotation.x += dt * (sobreRaton ? 6 : 0);

    // Inclinación hacia el puntero
    const rx = acercar(conjunto.rotation.x, inclinacion.x, 5, dt);
    const ry = acercar(conjunto.rotation.y, GIRO + inclinacion.y, 5, dt);
    if (Math.abs(rx - conjunto.rotation.x) + Math.abs(ry - conjunto.rotation.y) > 0.00005) moviendo = true;
    conjunto.rotation.x = rx;
    conjunto.rotation.y = ry;

    render.render(escena, camara);
    if (moviendo || sobreRaton) pedirCuadro();
  }

  ajustar();
  pedirCuadro();
  window.__teclado3d = true;   // para comprobarlo desde la consola
}

// Cualquier fallo (sin red, sin WebGL…) deja las teclas de CSS y no rompe nada.
iniciar().catch((error) => {
  console.info('Teclado 3D no disponible; se muestran las teclas planas.', error?.message ?? error);
});
