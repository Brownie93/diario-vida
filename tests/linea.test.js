/* Pruebas de la línea de tiempo, los diarios y el editor a pantalla completa (v13).
 *   Ejecutar:    node --test tests/linea.test.js */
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
const textos = p => p.evaluate(() => [...__dv.S.entries.values()].filter(e => !e.del && e.text).map(e => e.text).sort());
const cerrado = p => p.waitForFunction(() => !__dv.S.ed && !document.querySelector('.entry.full'));
const listo = async p => { await p.click('.entry.full .ef-ok'); await cerrado(p); };
const PLANTA = '[Plantas]\n\nLa monstera  sacó hoja. ';
const DATOS = [['2026-12-28', 'Título corto\nY el resto del texto', 3, 4], ['2026-12-26', PLANTA, 1], ['2026-12-26', 'Otra del mismo día'], ['2026-11-02', '[ ] comprar pan\n[x]\nno es un diario'], ['2024-02-29', 'Bisiesto #viaje']];

test('lista: meses, orden, título en negrita, fotos y diario de cada entrada', async t => {
  const p = await abrir(t, DATOS);
  assert.deepEqual(await p.locator('.dl-mes').allTextContents(), ['Diciembre de 2026', 'Noviembre de 2026', 'Febrero de 2024']);
  assert.deepEqual(await p.locator('.di-f b').allTextContents(), ['28', '26', '26', '2', '29']);
  assert.equal(await p.textContent('.di >> nth=0 >> p b'), 'Título corto');
  assert.equal(await p.locator('.di >> nth=0').locator('.colg .tile').count(), 3);
  const planta = p.locator('.di', { hasText: 'monstera' }); assert.match(await planta.locator('.di-m').textContent(), /^Plantas/); assert.doesNotMatch(await planta.textContent(), /\[Plantas\]/);
  assert.match(await p.locator('.di', { hasText: 'comprar pan' }).locator('.di-m').textContent(), /^Diario/);     // «[ ]» y «[x]» no son diarios
  await p.click('#histLupa'); await p.fill('#histQ', 'viaje'); await p.waitForFunction(() => document.querySelectorAll('.di').length === 1);
  await p.fill('#histQ', 'plantas'); await p.waitForFunction(() => document.querySelectorAll('.di').length === 0);
  await p.click('#histLupa'); assert.equal(await p.locator('.di').count(), 5);
});

test('abrir y cerrar no cambia el texto ni marca cambios; editar conserva el diario', async t => {
  const p = await abrir(t, DATOS), antes = await textos(p);
  const rev = () => p.evaluate(() => [...__dv.S.entries.values()].map(e => e.rev).join());
  const r0 = await rev();
  for (let i = 0; i < 5; i++) { await p.click(`.di >> nth=${i}`); await p.waitForSelector('.entry.full'); await p.focus('.entry.full .en-text'); await listo(p); }
  assert.deepEqual(await textos(p), antes); assert.equal(await rev(), r0);
  await p.locator('.di', { hasText: 'monstera' }).click();
  assert.equal(await p.inputValue('.entry.full .en-text'), '\nLa monstera  sacó hoja. ');
  await p.focus('.entry.full .en-text'); await p.keyboard.press('Control+End'); await p.keyboard.type('Regada.');
  await p.goBack(); await cerrado(p);                                                                              // «atrás» también guarda
  assert.ok((await textos(p)).includes(PLANTA + 'Regada.'));
  assert.equal(await p.evaluate(() => __dv.S.view + location.hash), 'historial#historial');
});

test('nueva entrada en un diario, moverla, y descartar una vacía', async t => {
  const p = await abrir(t, DATOS), n = (await textos(p)).length;
  await p.click('#fab'); await p.waitForSelector('.entry.full'); assert.ok(await p.evaluate(() => document.activeElement.matches('.en-text')));
  await listo(p); assert.equal(await p.locator('.di').count(), 5);                                                 // vacía: no queda en la lista
  await p.click('#histDiarios'); await p.click('.hj:has-text("Plantas")'); assert.equal(await p.locator('.di').count(), 1); assert.equal(await p.textContent('#topTitle'), 'Plantas');
  await p.click('#fab'); await p.keyboard.type('Cactus nuevo'); await listo(p);
  assert.ok((await textos(p)).includes('[Plantas]\nCactus nuevo')); assert.equal(await p.locator('.di').count(), 2);
  await p.locator('.di', { hasText: 'Cactus' }).click(); await p.click('.entry.full .ef-dia'); await p.fill('#hoja input', 'Balcón'); await p.click('#hoja .btn');
  await p.waitForFunction(() => [...__dv.S.entries.values()].some(e => e.text === '[Balcón]\nCactus nuevo'));
  await p.click('.entry.full .ef-dia'); await p.click('.hj:has-text("Diario") >> nth=0'); await listo(p);
  assert.ok((await textos(p)).includes('Cactus nuevo')); assert.equal((await textos(p)).length, n + 1);
});

test('una entrada solo con fotos también recuerda su diario', async t => {
  const p = await abrir(t, DATOS);
  await p.click('#histDiarios'); await p.click('.hj:has-text("Plantas")'); await p.click('#fab');
  await p.setInputFiles('.entry.full .en-file', path.join(__dirname, '..', 'icon-192.png')); await p.waitForSelector('.entry.full .tile img');
  await p.waitForFunction(() => [...__dv.S.entries.values()].some(e => e.text === '[Plantas]\n')); await listo(p);
  assert.equal(await p.locator('.di').count(), 2); assert.match(await p.locator('.di >> nth=0').textContent(), /Una foto/);
});

test('barra del editor: plantilla, deshacer, tema, ánimo, fecha y eliminar', async t => {
  const p = await abrir(t, [['2026-12-27', 'base']]); p.on('dialog', d => d.accept());
  await p.click('.di'); const v = () => p.inputValue('.entry.full .en-text');
  await p.click('[data-ef=plantillas]:visible'); await p.click('.hj:has-text("Tres cosas")'); assert.match(await v(), /^base\n\nHoy me gustó:/);
  await p.click('.entry.full [data-ef=undo]'); assert.equal(await v(), 'base'); await p.click('.entry.full [data-ef=redo]'); assert.match(await v(), /gustó/); await p.click('.entry.full [data-ef=undo]');
  await p.click('.ef-bar [data-ef=mas]:visible'); await p.click('.hj:has-text("Tema")'); await p.fill('#hoja input', 'mi tema'); await p.click('#hoja .btn'); assert.equal(await v(), 'base #mi-tema ');
  await p.click('[data-ef=animo]:visible'); await p.click('#hoja [aria-label="Muy bien"]'); await p.waitForFunction(() => document.querySelector('.entry.full .ef-emo').textContent === '😄');
  await p.fill('.entry.full .en-date', '2026-12-20'); await p.waitForFunction(() => __dv.S.sel === '2026-12-20' && document.querySelector('.entry.full')); assert.equal(await v(), 'base #mi-tema ');
  await listo(p); assert.equal(await p.textContent('.di-f b'), '20');
  await p.click('.di'); await p.click('.ef-top [data-ef=mas]:visible'); await p.click('.hj.malo'); await cerrado(p); assert.equal(await p.locator('.di').count(), 0);
});

test('calendario y fotos', async t => {
  const p = await abrir(t, DATOS);
  await p.click('[data-t=cal]'); assert.equal(await p.locator('.cm').count(), 35); assert.equal(await p.locator('.cm-g button.w').count(), 4);
  assert.ok(await p.evaluate(() => { const b = document.querySelector('.cm-g .hoy').getBoundingClientRect(); return b.top > 0 && b.bottom < innerHeight; }));   // abre en el mes actual
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('[data-d="2024-02-01"]')).gridColumnStart), '4');                              // jueves
  await p.click('.cm-g .hoy'); await p.waitForSelector('.entry.full'); await listo(p);
  await p.click('.cm-g [data-d="2026-12-26"]'); assert.equal(await p.evaluate(() => __dv.S.view + __dv.S.sel), 'diario2026-12-26');                                // varias entradas: el día completo
  await p.click('.navbtn[data-view=historial]'); await p.click('[data-t=fotos]'); assert.equal(await p.locator('.fgrid .tile').count(), 4);
  await p.locator('.fgrid .tile').nth(3).click(); assert.match(await p.inputValue('.entry.full .en-text'), /monstera/);
  await p.waitForSelector('.entry.full .tile img'); await p.locator('.entry.full .tile').click(); await p.waitForSelector('#lightbox.open'); await p.goBack();
  assert.ok(await p.isVisible('.entry.full')); await p.goBack(); await cerrado(p);                                                                           // atrás: primero la foto, después la entrada
});

test('el tema nuevo se estrena una vez y respeta lo que elijas después', async t => {
  const p = await abrir(t, []); const tema = () => p.evaluate(() => document.documentElement.dataset.accent);
  assert.equal(await tema(), 'noche'); await p.click('.navbtn[data-view=config]'); await p.click('[data-v=dorado]'); await p.waitForTimeout(150);
  await p.reload(); await p.waitForFunction(() => window.__dv); assert.equal(await tema(), 'dorado');
});
