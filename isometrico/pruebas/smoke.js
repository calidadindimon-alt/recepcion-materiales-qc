// Pruebas de humo de la app de isométricos (INDIMON CAD).
// Uso: node isometrico/pruebas/smoke.js   (con el sitio servido, por defecto http://localhost:8792)
//   APP_URL=http://localhost:8000/isometrico/index.html node isometrico/pruebas/smoke.js
// Datos de ejemplo sintéticos: no contiene información de obras reales.
const { chromium } = require('playwright');

const URL = process.env.APP_URL || 'http://localhost:8792/isometrico/index.html';
const SCH = 'SCH 10S ASTM A312 TP304L';

const plano = {
  formato: 'INDIMON-DP-F-009', version: 1, escala: 0.25, unidad: 'mm', descontar: true, uniTubo: 'ML',
  cabecera: { proyecto: 'PRUEBA', linea: 'LINEA DE PRUEBA', nps: '6"', spec: SCH, fecha: '2026-12-01', consecutivo: '' },
  components: [
    { id: 'tub1', type: 'pipe', nps: '6"', schedule: SCH, coords: [[0, 0], [4, 0]], rotation: 30, length: 1, lengthManual: true, category: 'TUBERÍA' },
    { id: 'tub2', type: 'pipe', nps: '6"', schedule: SCH, coords: [[4, 0], [4, 3]], rotation: 150, length: 0.75, lengthManual: true, category: 'TUBERÍA' },
    { id: 'w1', type: 'weld', nps: '6"', schedule: SCH, coords: [[2, 0]], rotation: 30, junta: 'BW', category: 'JUNTA', fecha: '2026-12-01' },
    { id: 'w2', type: 'weld', nps: '6"', schedule: SCH, coords: [[4, 1]], rotation: 150, junta: 'BW', category: 'JUNTA' },
  ],
};

let fallos = 0;
const ok = (nombre, cumple, detalle = '') => {
  if (!cumple) fallos++;
  console.log(`${cumple ? 'OK   ' : 'FALLO'} ${nombre}${detalle ? ' · ' + detalle : ''}`);
};

(async () => {
  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errores = [];
  pg.on('pageerror', e => errores.push(e.message));
  await pg.goto(URL);
  await pg.waitForTimeout(1500);
  await pg.evaluate(() => { const pi = document.getElementById('pantalla-ingreso'); if (pi) pi.style.display = 'none'; });

  // 1. Carga sin errores y herramienta inicial «Tocar»
  const inicio = await pg.evaluate(() => ({ herramienta, version: APP_VERSION }));
  ok('la app carga sin errores de JavaScript', errores.length === 0, errores.join(' | '));
  ok('al abrir, la herramienta activa es «Tocar»', inicio.herramienta === 'select', `herramienta=${inicio.herramienta}`);

  // 2. Versión de la app igual a la del service worker
  const sw = require('fs').readFileSync(require('path').join(__dirname, '..', 'sw.js'), 'utf8');
  const vSw = (sw.match(/PREFIJO \+ '(v\d+)'/) || [])[1];
  ok('APP_VERSION coincide con sw.js', vSw && inicio.version === vSw, `app=${inicio.version} sw=${vSw}`);
  const fecha = await pg.evaluate(() => APP_FECHA);
  ok('la fecha de la versión no está en el futuro', new Date(fecha + 'Z') <= new Date(Date.now() + 36e5), `APP_FECHA=${fecha}`);

  // 3. Numeración de juntas: única y fija
  await pg.evaluate(p => { aplicarProyecto(JSON.parse(JSON.stringify(p))); prepararLineaAbierta(); actualizarTodo(); }, plano);
  const nums = await pg.evaluate(() => { const n = numeracionSoldaduras(); return estado.components.filter(c => c.type === 'weld').map(c => n.get(c.id)); });
  ok('las juntas tienen números únicos', new Set(nums).size === nums.length && nums.every(x => x > 0), `números=${nums}`);

  // 4. «Que esta sea W1» deja números únicos y la junta elegida como W1
  const r4 = await pg.evaluate(() => {
    const n = numeracionSoldaduras(); const id = estado.components.filter(c => c.type === 'weld')[1].id;
    numerarDesde(id); const m = numeracionSoldaduras();
    const v = [...m.values()];
    return { w1: m.get(id), unicos: new Set(v).size === v.length, total: v.length };
  });
  ok('«Que esta sea W1» deja la junta elegida como W1 y números únicos', r4.w1 === 1 && r4.unicos && r4.total === 2, JSON.stringify(r4));

  // 5. Con la nube simulada: una copia vieja nunca sube por encima de una versión más nueva
  const r5 = await pg.evaluate(async (p) => {
    window.__sets = []; const remoto = {};
    nube.activa = true; nube.listo = true; nube.perfil = { nombre: 'PRUEBA', rol: 'admin', activo: true, obras: [] };
    nube.db = { collection: () => ({ get: async () => ({ docs: Object.entries(remoto).map(([k, v]) => ({ id: k, data: () => v })) }), where() { return this; },
      doc: k => ({ get: async () => ({ exists: !!remoto[k], data: () => remoto[k] }), set: async v => { __sets.push(JSON.parse(v.datos).components.filter(c => c.type === 'weld').length); remoto[k] = v; } }) }) };
    window.respaldoSupabase = () => {};
    const id = 'linea-prueba-1';
    aplicarProyecto(JSON.parse(JSON.stringify(p))); estado.lineaId = id; prepararLineaAbierta();
    await ponerLinea({ id, obra: 'PRUEBA', linea: 'LINEA DE PRUEBA', datos: JSON.parse(JSON.stringify(estado)), actualizado: '2026-12-01T10:00:00.000Z' });
    // la nube tiene una versión más completa (4 juntas) hecha en otro equipo
    const completo = JSON.parse(JSON.stringify(p));
    for (let i = 0; i < 2; i++) completo.components.push({ id: 'extra' + i, type: 'weld', nps: '6"', schedule: p.components[0].schedule, coords: [[i, 3]], rotation: 30, junta: 'BW', category: 'JUNTA' });
    remoto[id] = { obraId: 'PRUEBA', obra: 'PRUEBA', linea: 'LINEA DE PRUEBA', datos: JSON.stringify(completo), actualizado: '2026-12-02T10:00:00.000Z', porNombre: 'OTRO' };
    // este equipo, con la copia de la mañana, guarda algo nuevo
    estado.cabecera.notas = 'cambio local';
    await guardarLineaBD();
    await new Promise(r => setTimeout(r, 3000));
    const juntasNube = remoto[id] ? JSON.parse(remoto[id].datos).components.filter(c => c.type === 'weld').length : null;
    return { subidas: __sets, juntasNube, juntasPantalla: estado.components.filter(c => c.type === 'weld').length };
  }, plano);
  ok('una copia vieja no deja la nube con menos juntas', r5.juntasNube === 4 && r5.subidas.every(n => n >= 4), JSON.stringify(r5));

  // 5b. Un técnico sube una línea NUEVA aunque las reglas no le dejen leerla antes (Firestore responde «sin permiso»)
  const r5b = await pg.evaluate(async (p) => {
    const remoto = {}, sets = [];
    const sinPermiso = () => Promise.reject(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
    nube.activa = true; nube.listo = true;
    nube.perfil = { uid: 'tec1', email: 'tecnico@prueba.local', nombre: 'TÉCNICO', rol: 'tecnico', activo: true, obras: [idObra('PRUEBA')] };
    nube.db = { collection: () => ({ get: async () => ({ docs: Object.entries(remoto).map(([k, v]) => ({ id: k, data: () => v })) }), where() { return this; },
      doc: k => ({ get: () => remoto[k] ? Promise.resolve({ exists: true, data: () => remoto[k] }) : sinPermiso(), set: async v => { sets.push(k); remoto[k] = v; } }) }) };
    window.respaldoSupabase = () => {};
    // a) línea nueva guardada mientras se dibuja
    aplicarProyecto(JSON.parse(JSON.stringify(p))); estado.lineaId = 'nueva-tecnico-1'; estado.cabecera.linea = 'LINEA NUEVA TECNICO'; prepararLineaAbierta();
    await guardarLineaBD(); await new Promise(r => setTimeout(r, 2500));
    // b) línea que quedó solo en el equipo: se sube al sincronizar
    await ponerLinea({ id: 'nueva-tecnico-2', obra: 'PRUEBA', linea: 'SOLO EN ESTE EQUIPO', datos: JSON.parse(JSON.stringify(p)), actualizado: new Date().toISOString() });
    await bajarLineasNube(); await new Promise(r => setTimeout(r, 500));
    return { subidas: sets, enNube: Object.keys(remoto) };
  }, plano);
  ok('un técnico sube sus líneas nuevas aunque la nube no le deje leerlas antes',
    r5b.enNube.includes('nueva-tecnico-1') && r5b.enNube.includes('nueva-tecnico-2'), JSON.stringify(r5b));

  // 5c. Un técnico no puede quitar de su equipo una línea que NO está en la nube (se perdería para siempre)
  const r5c = await pg.evaluate(async (p) => {
    const remoto = {};
    const sinPermiso = () => Promise.reject(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
    nube.db = { collection: () => ({ get: async () => ({ docs: [] }), where() { return this; },
      // la nube también rechaza guardarla (p. ej. obra no asignada): la línea queda solo en el equipo
      doc: k => ({ get: () => remoto[k] ? Promise.resolve({ exists: true, data: () => remoto[k] }) : sinPermiso(), set: () => sinPermiso() }) }) };
    await ponerLinea({ id: 'solo-local-1', obra: 'PRUEBA', linea: 'SOLO LOCAL', datos: JSON.parse(JSON.stringify(p)), actualizado: new Date().toISOString() });
    await abrirObras(); await new Promise(r => setTimeout(r, 400));
    const btn = document.querySelector('[data-ob="borrar"][data-id="solo-local-1"]');
    if (!btn) return { error: 'no encontré el botón de quitar' };
    btn.click(); await new Promise(r => setTimeout(r, 600));
    const titulo = document.getElementById('conf-titulo')?.textContent || '';
    document.getElementById('conf-no')?.click(); await new Promise(r => setTimeout(r, 300));
    const sigue = !!(await todasLineas()).find(L => L.id === 'solo-local-1');
    return { titulo, sigueEnElEquipo: sigue };
  }, plano);
  ok('un técnico no puede quitar una línea que no está en la nube', r5c.sigueEnElEquipo === true && /NO está en la nube/.test(r5c.titulo || ''), JSON.stringify(r5c));
  await pg.evaluate(() => { const m = document.getElementById('modal'); if (m) m.hidden = true; });

  // 6. «Nuevo plano» no reutiliza el identificador de la línea abierta
  const r6 = await pg.evaluate(async () => {
    const anterior = estado.lineaId;
    nuevoPlano(); await new Promise(r => setTimeout(r, 200));
    document.getElementById('modal-ok').click(); await new Promise(r => setTimeout(r, 800));
    // el identificador cambia (o queda vacío hasta que se dibuje algo) y la línea anterior sigue guardada con sus piezas
    const guardada = (await todasLineas()).find(L => L.id === anterior);
    return { cambio: estado.lineaId !== anterior, anteriorSigueConPiezas: !!guardada && guardada.datos.components.length > 0 };
  });
  ok('«Nuevo plano» no reutiliza el identificador ni borra la línea anterior', r6.cambio && r6.anteriorSigueConPiezas, JSON.stringify(r6));

  // 7. Tubería en pies: el listado cambia y el tablero sigue en metros
  await pg.evaluate(p => { aplicarProyecto(JSON.parse(JSON.stringify(p))); prepararLineaAbierta(); actualizarTodo(); }, plano);
  const r7 = await pg.evaluate(() => {
    const ml = ultimoBOM.filter(f => f.key.startsWith('pipe|')).map(f => f.uni);
    estado.uniTubo = 'PIE'; actualizarTodo();
    const pie = ultimoBOM.filter(f => f.key.startsWith('pipe|')).map(f => f.uni);
    const resumen = bomResumen().filter(f => f.tipo === 'pipe').map(f => f.uni);
    estado.uniTubo = 'ML'; actualizarTodo();
    return { ml, pie, resumen };
  });
  ok('la tubería sale en pies cuando se elige PIE, y el resumen de obra sigue en metros',
    r7.pie.every(u => u === 'PIE') && r7.ml.every(u => u === 'ML') && r7.resumen.every(u => u === 'ML'), JSON.stringify(r7));

  ok('sin errores de JavaScript durante toda la prueba', errores.length === 0, errores.join(' | '));
  await b.close();
  console.log(fallos ? `\n${fallos} prueba(s) fallaron.` : '\nTodas las pruebas pasaron.');
  process.exit(fallos ? 1 : 0);
})().catch(e => { console.error('Error al correr las pruebas:', e.message); process.exit(2); });
