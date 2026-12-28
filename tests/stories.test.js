/* Pruebas de las Stories («estas fechas en años anteriores»). Ver requisitos en datos.test.js.
 *   Ejecutar:    node --test tests/stories.test.js        (CAPTURAS=carpeta guarda imágenes) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'));
let srv, base, browser;
before(async () => {
  srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${srv.address().port}/`; browser = await chromium.launch();
});
after(async () => { await browser.close(); srv.close(); });

/** Abre el diario como si hoy fuera `hoy`, con entradas [fecha, texto, nº de fotos, ánimo]. */
async function abrir(t, entradas, { hoy = '2026-12-28', ctx: c = {} } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'es-CL', timezoneId: 'America/Santiago', viewport: { width: 390, height: 844 }, hasTouch: true, ...c });
  t.after(() => ctx.close());
  const p = await ctx.newPage(), errores = [];
  p.on('pageerror', e => errores.push(e.message)); t.after(() => assert.deepEqual(errores, []));
  await p.clock.setFixedTime(new Date(hoy + 'T15:00:00-03:00'));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.goto(base); await p.waitForFunction(() => window.__dv);
  await p.evaluate(async l => {
    const { newEntry, setText, setMood, addFiles } = __dv; let k = 0;
    for (const [f, texto, fotos = 0, animo = 0] of l) {
      const e = await newEntry(f); if (texto) await setText(e.id, texto); if (animo) await setMood(e.id, animo);
      const fs = [];
      for (let i = 0; i < fotos; i++) { const c = document.createElement('canvas'); c.width = 900; c.height = 1200; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 900, 1200); k++; g.addColorStop(0, `hsl(${k * 70} 60% 60%)`); g.addColorStop(1, `hsl(${k * 70 + 60} 60% 30%)`); x.fillStyle = g; x.fillRect(0, 0, 900, 1200); fs.push(new File([await new Promise(r => c.toBlob(r, 'image/png'))], i + '.png', { type: 'image/png' })); }
      if (fs.length) await addFiles(e.id, fs);
    }
    document.querySelector('#toasts').textContent = '';
  }, entradas);
  return p;
}
const anillos = p => p.locator('.st-ring b').allTextContents();
const texto = p => p.evaluate(() => { const q = document.querySelector('#stStage p'); return q ? q.textContent : null; });
const abierto = p => p.evaluate(() => document.querySelector('#stories').classList.contains('open'));
const foto = async (p, n) => { if (process.env.CAPTURAS) { await p.waitForTimeout(350); await p.screenshot({ path: path.join(process.env.CAPTURAS, n + '.png') }); } };
const tocar = (p, x, y = 450) => p.touchscreen.tap(x, y);

const LARGO = 'Hoy fue de esos días que parecen tres. '.repeat(40);
const DATOS = [
  ['2025-12-20', 'lejos: 8 días antes'], ['2025-12-24', 'Nochebuena en casa, cocinamos demasiado. #familia', 2, 5], ['2025-12-28', 'Un año justo.', 0, 4], ['2026-01-02', 'Primer paseo del año nuevo.', 0, 4],
  ['2024-12-28', LARGO, 0, 3], ['2022-12-31', '', 1], ['2026-12-27', 'de este año: no va'], ['2023-06-10', 'otra época: no va']
];

test('un hexágono por año, solo con fechas cercanas (cruzando el Año Nuevo)', async t => {
  const p = await abrir(t, DATOS);
  assert.deepEqual(await anillos(p), ['2025', '2024', '2022']);
  await p.waitForSelector('.st-ring[data-y="2025"] img'); await foto(p, 'fila');
  await p.click('.st-ring[data-y="2025"]');
  assert.equal(await p.locator('#stBars i').count(), 4);                  // 2 fotos + 2 textos
  assert.match(await texto(p), /Nochebuena/); await p.waitForSelector('.st-media'); await foto(p, 'foto');
  await tocar(p, 300); assert.equal(await texto(p), null);                // segunda foto, sin repetir el texto
  await tocar(p, 300); assert.equal(await texto(p), 'Un año justo.'); assert.ok(await p.isVisible('#stMismo')); await foto(p, 'texto');
  await tocar(p, 40); assert.equal(await texto(p), null);                 // izquierda = atrás
  await tocar(p, 300); await tocar(p, 300); assert.match(await texto(p), /Primer paseo/); assert.ok(!(await p.isVisible('#stMismo')));
  await tocar(p, 300); assert.equal(await p.textContent('#stWhen'), 'Hace 2 años'); // sigue con el otro año
  assert.equal(await p.textContent('#stOpen'), 'Leer completa'); await foto(p, 'largo');
  await tocar(p, 300); await p.waitForSelector('.st-media');
  await tocar(p, 300); assert.equal(await abierto(p), false);             // al terminar se cierra
  assert.equal(await p.locator('.st-ring.vista').count(), 3);
  await p.reload(); await p.waitForFunction(() => window.__dv); assert.equal(await p.locator('.st-ring.vista').count(), 3);
});

test('avanza solo, y se detiene con el botón o al mantener el dedo', async t => {
  const p = await abrir(t, [['2025-12-27', 'uno'], ['2025-12-28', 'dos'], ['2025-12-29', 'tres']]);
  await p.click('.st-ring');
  const tiempo = () => p.evaluate(() => document.querySelector('#stBars').getAnimations({ subtree: true })[0].currentTime);
  await p.waitForTimeout(150); await p.click('#stPause'); const a = await tiempo(); await p.waitForTimeout(300); assert.ok(await tiempo() - a < 40);
  await p.click('#stPause'); await p.waitForTimeout(150); assert.ok(await tiempo() > a + 40);
  await p.mouse.move(300, 450); await p.mouse.down(); const b = await tiempo(); await p.clock.setFixedTime(new Date('2026-12-28T15:00:02-03:00')); await p.waitForTimeout(200);
  assert.ok(Math.abs(await tiempo() - b) < 40); await p.mouse.up(); assert.equal(await texto(p), 'uno');   // soltar no avanza
  await p.waitForFunction(() => document.querySelector('#stStage p').textContent === 'dos', null, { timeout: 9000 });
});

test('abrir en el diario lleva a esa entrada; «atrás», Escape y deslizar cierran', async t => {
  const p = await abrir(t, DATOS);
  await p.click('.st-ring[data-y="2024"]'); await p.goBack(); assert.equal(await abierto(p), false);
  await p.click('.st-ring[data-y="2024"]'); await p.keyboard.press('Escape'); await p.waitForFunction(() => !history.state); assert.equal(await abierto(p), false);
  await p.click('.st-ring[data-y="2024"]');
  const arrastrar = async (x, y, x2, y2) => { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x2, y2, { steps: 4 }); await p.mouse.up(); };
  await arrastrar(80, 400, 300, 410); assert.equal(await p.textContent('#stWhen'), 'Hace 1 año');
  await arrastrar(300, 400, 80, 410); assert.equal(await p.textContent('#stWhen'), 'Hace 2 años');
  await arrastrar(200, 300, 205, 500); await p.waitForFunction(() => !history.state); assert.equal(await abierto(p), false);
  await p.click('.st-ring[data-y="2024"]'); await p.click('#stOpen');
  await p.waitForFunction(() => __dv.S.view === 'diario' && location.hash === '#diario');
  assert.equal(await p.evaluate(() => __dv.S.sel), '2024-12-28'); assert.equal(await p.inputValue('.en-text'), LARGO);
  assert.equal(await p.evaluate(() => document.querySelector('.shell').inert), false);
});

test('sin recuerdos no aparece; 29 de febrero funciona; máximo 8 entradas por año', async t => {
  let p = await abrir(t, [['2026-12-28', 'hoy']]); assert.equal(await p.isVisible('#stRow'), false);
  p = await abrir(t, [['2023-02-28', 'x'], ['2024-02-29', 'y']], { hoy: '2028-02-29' }); assert.deepEqual(await anillos(p), ['2024', '2023']);
  p = await abrir(t, Array.from({ length: 15 }, (_, i) => ['2025-12-' + (15 + i), 'n' + (15 + i)])); await p.click('.st-ring');
  assert.equal(await p.locator('#stBars i').count(), 8); assert.equal(await texto(p), 'n22');
});

test('con «reducir movimiento» no avanza solo, pero sí a mano', async t => {
  const p = await abrir(t, [['2025-12-27', 'uno'], ['2025-12-28', 'dos']], { ctx: { reducedMotion: 'reduce' } });
  await p.click('.st-ring'); assert.equal(await p.evaluate(() => document.querySelector('#stBars').getAnimations({ subtree: true }).length), 0);
  await tocar(p, 300); assert.equal(await texto(p), 'dos');
});

test('en el computador: flechas y tarjeta centrada', async t => {
  const p = await abrir(t, DATOS, { ctx: { viewport: { width: 1280, height: 800 }, hasTouch: false } });
  await p.click('.st-ring[data-y="2025"]'); await p.waitForSelector('.st-media'); await foto(p, 'pc');
  await p.click('#stNext'); await p.keyboard.press('ArrowRight'); assert.equal(await texto(p), 'Un año justo.');
  await p.click('#stPrev'); assert.equal(await texto(p), null);
});

test('un video se reproduce sin sonido, se pausa con el botón y se puede activar el audio', async t => {
  const p = await abrir(t, []);
  await p.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 90; c.height = 160; const x = c.getContext('2d'), r = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' }), l = [];
    r.ondataavailable = e => l.push(e.data); r.start();
    for (let i = 0; i < 15; i++) { x.fillStyle = `hsl(${i * 20} 70% 50%)`; x.fillRect(0, 0, 90, 160); await new Promise(q => setTimeout(q, 40)); }
    await new Promise(q => { r.onstop = q; r.stop(); });
    const e = await __dv.newEntry('2025-12-28'); await __dv.addFiles(e.id, [new File(l, 'v.webm', { type: 'video/webm' })]);
  });
  await p.click('.st-ring');
  const v = () => p.evaluate(() => { const q = document.querySelector('#stStage video'); return { pausa: q.paused, mudo: q.muted }; });
  await p.waitForFunction(() => { const q = document.querySelector('#stStage video'); return q && !q.paused && document.querySelector('#stBars i.on'); });
  assert.deepEqual(await v(), { pausa: false, mudo: true });
  await p.click('#stSound'); await p.click('#stPause'); assert.deepEqual(await v(), { pausa: true, mudo: false });
});
