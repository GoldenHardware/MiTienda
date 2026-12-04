# 🛒 MiTienda

Práctica de **Desarrollo Web en Entorno Cliente** (2.º DAW, IES Juan García Valdemora): una tienda hecha con HTML, Bootstrap y JavaScript, conectada con `fetch` a la API de **Supabase**.

Esta versión añade lo que pidió Carmen, la dueña de la tienda, en la reunión del 2 de diciembre de 2026:

- **Mis pedidos**: cada pedido con su fecha y hora, lo que llevaba y cuánto costó. El más reciente sale arriba. Si el cliente no ha comprado nunca, ve «Todavía no has hecho ningún pedido».
- **Repetir pedido**: con un clic, el pedido vuelve al carrito. Si falta stock, se añade lo que se puede y se avisa de lo que falta.
- **Valoraciones** de 1 a 5 estrellas: solo de lo comprado, una por producto y se pueden cambiar. En el catálogo se ve «★ 4,5 (2)» o «Sin valoraciones».

## Entrega

| Pieza | Dónde |
|---|---|
| La tienda | [`cliente/`](cliente/) |
| El nuevo modelo E-R (lo nuevo, en verde) | [`er.pdf`](er.pdf) |
| Caso de uso «Repetir pedido» | [`caso-de-uso.pdf`](caso-de-uso.pdf) |
| Cambios de la base de datos | [`bd/cambios.sql`](bd/cambios.sql) |

## Estructura

```
mitienda/
├── index.html          portada con los enlaces a las cuatro piezas
├── cliente/
│   ├── index.html      la página
│   ├── estilos.css     estilos propios (sobre Bootstrap 5)
│   ├── teclado3d.js    el teclado 3D de la portada (Three.js; si falla, teclas planas)
│   └── app.js          todo el código: API de Supabase, estado, pintado y eventos
├── bd/
│   ├── tienda.sql      la base de datos de la práctica (tablas, permisos y RLS)
│   └── cambios.sql     SOLO los cambios de la reunión con Carmen
├── er.pdf
└── caso-de-uso.pdf
```

## Base de datos

Sobre la base de datos de la práctica (`bd/tienda.sql` y los datos de prueba), se ejecuta **una vez** `bd/cambios.sql` en *Supabase › SQL Editor*. No borra nada, solo añade, y va dentro de una transacción.

- `carritos.fecha_compra`: día y hora de la compra. Un pedido es un carrito con estado `comprado`.
- `carrito_productos.precio_unitario`: el precio pagado, para que el total de un pedido no cambie si cambia el precio.
- `comprar_carrito()`: ahora también guarda la fecha y los precios.
- Tabla `valoraciones` (cliente, producto, estrellas, fecha), con una sola valoración por cliente y producto.
- Vista `valoraciones_productos`: la media y el número de valoraciones de cada producto.
- Permisos (`grant`) y políticas de RLS: cualquiera puede leer las valoraciones, pero solo se puede valorar, o cambiar la nota de, un producto que el cliente ha comprado.

## Probarla en local

1. Abre la carpeta en VS Code.
2. Abre `cliente/index.html` con **Live Server**.

La URL del proyecto y la clave están al principio de `cliente/app.js`. Es la clave **publishable** (`sb_publishable_…`), pensada para ir en el navegador: lo que se puede hacer con ella lo limitan los permisos y las políticas de RLS. La clave secreta no está en el código.

## Errores controlados

Todas las peticiones pasan por una sola función que convierte cualquier fallo en un aviso en pantalla: sin conexión, clave mala (401), sin permiso o un error de la base de datos. La página no se rompe y en la consola (F12) no aparece ningún «Uncaught».
