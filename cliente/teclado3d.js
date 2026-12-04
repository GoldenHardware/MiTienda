/* =============================================================================
   MiTienda · teclado 3D de la portada (Three.js)

   Unas teclas que escriben «MiTienda», con la «Esc» en naranja. Caen al
   cargar, se hunden al pasar el ratón y el teclado se inclina hacia el
   puntero. Es solo decoración: si no hay WebGL o no carga Three.js, se quedan
   las teclas de CSS y la tienda funciona igual. Nunca lanza un error sin
   capturar.
   ========================================================================== */

const URL_THREE = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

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
  const THREE = await import(URL_THREE);
  try { await document.fonts?.ready; } catch { /* sin fuentes: se usa la del sistema */ }

  const NARANJA = 0xff5a1f;
  const BLANCO = 0xf7f8fa;
  const GRAFITO = 0x2a2f37;

  /* ---- Escena, cámara y luces ---- */
  const escena = new THREE.Scene();
  const camara = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camara.position.set(0, 7.4, 7.8);
  camara.lookAt(0, -0.2, 0.2);

  const render = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  render.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  render.shadowMap.enabled = true;
  render.shadowMap.type = THREE.PCFSoftShadowMap;
  render.outputColorSpace = THREE.SRGBColorSpace;
  render.toneMapping = THREE.ACESFilmicToneMapping;
  render.toneMappingExposure = 1.05;

  escena.add(new THREE.HemisphereLight(0xffffff, 0xb9c2cc, 1.5));
  const sol = new THREE.DirectionalLight(0xffffff, 2.3);
  sol.position.set(-4, 10, 6);
  sol.castShadow = true;
  sol.shadow.mapSize.set(1024, 1024);
  sol.shadow.camera.left = -8; sol.shadow.camera.right = 8;
  sol.shadow.camera.top = 6; sol.shadow.camera.bottom = -6;
  sol.shadow.radius = 6;
  sol.shadow.bias = -0.0005;
  escena.add(sol);
  const relleno = new THREE.DirectionalLight(0xffe2d4, 0.6);
  relleno.position.set(6, 3, -4);
  escena.add(relleno);

  const suelo = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.16 }));
  suelo.rotation.x = -Math.PI / 2;
  suelo.position.y = -0.02;
  suelo.receiveShadow = true;
  escena.add(suelo);

  /* ---- Una tecla: perfil redondeado extruido y biselado ---- */
  function geometriaTecla(ancho, fondo) {
    const r = 0.16;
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
    const g = new THREE.ExtrudeGeometry(forma, {
      depth: 0.42, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.07, bevelSegments: 4, curveSegments: 8,
    });
    g.rotateX(-Math.PI / 2);   // la extrusión, hacia arriba
    return g;
  }

  function etiqueta(texto, colorTexto, ancho) {
    const lienzo = document.createElement('canvas');
    const escala = 256;
    lienzo.width = Math.round(escala * ancho);
    lienzo.height = escala;
    const ctx = lienzo.getContext('2d');
    const largo = [...texto].length;
    const tam = largo > 3 ? 64 : largo > 1 ? 92 : 128;
    ctx.font = `800 ${tam}px Archivo, "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = colorTexto;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(texto, lienzo.width / 2, escala / 2 + 4);
    const textura = new THREE.CanvasTexture(lienzo);
    textura.colorSpace = THREE.SRGBColorSpace;
    textura.anisotropy = 4;
    return textura;
  }

  const teclado = new THREE.Group();
  escena.add(teclado);

  const U = 1.0;         // una tecla
  const PASO = 1.14;     // tecla + hueco
  const filas = [
    { z: -1.2, x0: -2.85, teclas: [['Esc', 1, 'naranja'], ['M', 1], ['i', 1], ['', 1], ['', 1]] },
    { z: 0, x0: -3.15, teclas: [['T', 1], ['i', 1], ['e', 1], ['n', 1], ['d', 1], ['a', 1]] },
    { z: 1.2, x0: -2.25, teclas: [['Comprar', 4.3, 'grafito']] },
  ];

  const teclas = [];
  const geometrias = new Map();
  filas.forEach((fila) => {
    let x = fila.x0;
    fila.teclas.forEach(([texto, ancho, tipo]) => {
      const w = ancho * U + (ancho - 1) * (PASO - U);
      const clave = w.toFixed(2);
      if (!geometrias.has(clave)) geometrias.set(clave, geometriaTecla(w, U));
      const color = tipo === 'naranja' ? NARANJA : tipo === 'grafito' ? GRAFITO : BLANCO;
      const material = new THREE.MeshPhysicalMaterial({
        color, roughness: tipo ? 0.42 : 0.55, clearcoat: 0.35, clearcoatRoughness: 0.4,
      });
      const tecla = new THREE.Mesh(geometrias.get(clave), material);
      tecla.castShadow = true;
      tecla.receiveShadow = true;

      if (texto) {
        const colorTexto = tipo ? '#ffffff' : '#1d2127';
        const plano = new THREE.Mesh(
          new THREE.PlaneGeometry(w * 0.86, U * 0.86),
          new THREE.MeshBasicMaterial({ map: etiqueta(texto, colorTexto, w), transparent: true, toneMapped: false }),
        );
        plano.rotation.x = -Math.PI / 2;
        plano.position.y = 0.42 + 0.09 + 0.002;
        tecla.add(plano);
      }

      const grupo = new THREE.Group();
      grupo.add(tecla);
      grupo.position.set(x + w / 2, 0, fila.z);
      teclado.add(grupo);
      teclas.push({
        grupo, tecla,
        hundir: 0, objetivo: 0,               // pulsación (0 arriba, 1 abajo)
        caida: sinMovimiento ? 1 : 0,          // entrada (0 arriba del todo, 1 en su sitio)
        retraso: teclas.length * 0.07,
        rebote: 0,
      });
      x += w + (PASO - U);
    });
  });

  teclado.rotation.set(0, -0.32, 0);
  teclado.position.set(0.2, 0, 0.1);

  render.domElement.setAttribute('aria-hidden', 'true');
  contenedor.append(render.domElement);
  contenedor.classList.add('lista');

  /* ---- Tamaño ---- */
  function ajustar() {
    const { width, height } = contenedor.getBoundingClientRect();
    if (!width || !height) return;
    render.setSize(width, height, false);
    camara.aspect = width / height;
    // En pantallas estrechas, la cámara se aleja para que quepa entero
    const lejos = Math.max(1, 1.75 / (width / height));
    camara.position.set(0, 7.4 * lejos, 7.8 * lejos);
    camara.lookAt(0, -0.2, 0.2);
    camara.updateProjectionMatrix();
  }
  new ResizeObserver(ajustar).observe(contenedor);
  ajustar();

  /* ---- Puntero: inclinación y tecla bajo el ratón ---- */
  const rayo = new THREE.Raycaster();
  const puntero = new THREE.Vector2(10, 10);
  const inclinacion = { x: 0, y: 0 };
  let encima = null;

  contenedor.addEventListener('pointermove', (e) => {
    const r = contenedor.getBoundingClientRect();
    puntero.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    puntero.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    inclinacion.x = puntero.y * 0.08;
    inclinacion.y = puntero.x * 0.16;
  });
  contenedor.addEventListener('pointerleave', () => {
    puntero.set(10, 10);
    inclinacion.x = 0; inclinacion.y = 0;
  });
  contenedor.addEventListener('pointerdown', () => {
    if (encima) encima.rebote = 1;
  });

  /* ---- Bucle: solo mientras la portada se ve ---- */
  let visible = true;
  let activo = false;
  const reloj = new THREE.Clock();
  new IntersectionObserver(([entrada]) => {
    visible = entrada.isIntersecting;
    arrancar();
  }).observe(contenedor);
  document.addEventListener('visibilitychange', arrancar);

  function arrancar() {
    if (activo || !visible || document.hidden) return;
    activo = true;
    reloj.getDelta();
    requestAnimationFrame(cuadro);
  }

  const rebotar = (t) => {   // caída con un pequeño rebote al final
    if (t >= 1) return 1;
    const c = 1.70158 * 1.2;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  };
  let tiempo = 0;

  function cuadro() {
    if (!visible || document.hidden) { activo = false; return; }
    const dt = Math.min(reloj.getDelta(), 0.05);
    tiempo += dt;

    // Tecla bajo el puntero
    rayo.setFromCamera(puntero, camara);
    const tocado = rayo.intersectObjects(teclas.map((t) => t.tecla), false)[0];
    encima = tocado ? teclas.find((t) => t.tecla === tocado.object) : null;
    contenedor.style.cursor = encima ? 'pointer' : 'grab';

    teclas.forEach((t) => {
      if (t.caida < 1) t.caida = Math.min(1, t.caida + Math.max(0, tiempo - t.retraso > 0 ? dt / 0.6 : 0));
      t.objetivo = t === encima ? 1 : 0;
      t.hundir += (t.objetivo - t.hundir) * Math.min(1, dt * 18);
      t.rebote = Math.max(0, t.rebote - dt * 3.2);
      const golpe = Math.sin(t.rebote * Math.PI) * 0.12;
      const y = (1 - rebotar(t.caida)) * 2.6 - t.hundir * 0.22 - golpe;
      t.grupo.position.y = y;
    });

    // El teclado se inclina despacio hacia el puntero (y respira un poco)
    const respira = sinMovimiento ? 0 : Math.sin(tiempo * 0.8) * 0.02;
    teclado.rotation.x += (inclinacion.x + respira - teclado.rotation.x) * Math.min(1, dt * 4);
    teclado.rotation.y += (-0.32 + inclinacion.y - teclado.rotation.y) * Math.min(1, dt * 4);

    render.render(escena, camara);
    requestAnimationFrame(cuadro);
  }

  arrancar();
  // Para comprobarlo desde la consola: window.__teclado3d === true
  window.__teclado3d = true;
}

// Cualquier fallo (sin red, sin WebGL…) deja las teclas de CSS y no rompe nada.
iniciar().catch((error) => {
  console.info('Teclado 3D no disponible; se muestran las teclas planas.', error?.message ?? error);
});
