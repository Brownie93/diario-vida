/* Sugerencias de ánimo de Claude: la app contra el Code.gs real, con una planilla simulada en memoria.
 * El Code.gs no está en este repositorio, así que hay que indicar dónde está:
 *   CODE_GS=ruta/Code.gs node --test tests/sugerencias.test.js      (CODE_GS_VIEJO=ruta prueba también con el anterior) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), { randomUUID } = require('node:crypto');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'));
const NUEVO = process.env.CODE_GS, VIEJO = process.env.CODE_GS_VIEJO, skip = NUEVO ? false : 'falta CODE_GS';
let srv, base, browser;
before(async () => {
  if (skip) return;
  srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${srv.address().port}/`; browser = await require('playwright').chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (srv) srv.close(); });

/** Ejecuta un Code.gs con lo mínimo de Google simulado. */
function servidor(ruta) {
  const props = {}, hojas = []; let tomado = 0;
  const hoja = nombre => { const d = []; return { nombre, d,
    getLastRow: () => d.length, setFrozenRows() {}, getName: () => nombre,
    getRange(f, c, n = 1, m = 1) {
      const R = { setFontWeight: () => R, setNumberFormat: () => R,
        getValues: () => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => (d[f - 1 + i] || [])[c - 1 + j] ?? '')),
        setValues(v) { v.forEach((fila, i) => fila.forEach((x, j) => { (d[f - 1 + i] ||= [])[c - 1 + j] = x; })); return R; },
        setValue: x => R.setValues([[x]]) };
      return R;
    } }; };
  const ss = { getId: () => 'hoja', getSheets: () => hojas, getSheetByName: n => hojas.find(h => h.nombre === n) || null,
    insertSheet(n, i) { const h = hoja(n); hojas.splice(i, 0, h); return h; } };
  const ctx = vm.createContext({ console, Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); } }) },
    SpreadsheetApp: { create: () => ss, openById: () => ss }, DriveApp: { createFolder: () => ({ getId: () => 'carpeta' }) },
    Utilities: { getUuid: randomUUID, formatDate: d => d.toISOString().slice(0, 10) }, Session: { getScriptTimeZone: () => 'America/Santiago' },
    LockService: { getScriptLock: () => ({ waitLock() { assert.equal(tomado, 0); tomado = 1; }, releaseLock() { tomado = 0; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ t, setMimeType() { return this; } }) } });
  vm.runInContext(fs.readFileSync(ruta, 'utf8'), ctx); vm.runInContext('setup()', ctx);
  return { clave: props.CLAVE, hoja: n => ss.getSheetByName(n), post: cuerpo => ctx.doPost({ postData: { contents: cuerpo } }).t };
}
async function dispositivo(t, s) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'es-CL', timezoneId: 'America/Santiago', viewport: { width: 390, height: 844 } });
  t.after(() => ctx.close());
  const p = await ctx.newPage(), errores = []; p.on('pageerror', e => errores.push(e.message)); t.after(() => assert.deepEqual(errores, []));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: s.post(r.request().postData()) }));
  await p.goto(base); await p.waitForFunction(() => window.__dv);
  await p.evaluate(k => { Object.assign(__dv.S.cfg, { apiUrl: 'https://script.google.com/macros/s/x/exec', apiKey: k, autoSync: false }); }, s.clave);
  return p;
}
const sync = p => p.evaluate(() => __dv.syncNow(true));
const escribir = (p, texto) => p.evaluate(async x => { const e = await __dv.newEntry(__dv.S.today); await __dv.setText(e.id, x); return e.id; }, texto);
const animo = (p, id) => p.evaluate(i => __dv.S.entries.get(i).mood, id);
const card = (p, id) => p.locator(`.entry[data-id="${id}"]`);

test('Claude sugiere, tú decides, y vale en todos los dispositivos', { skip }, async t => {
  const s = servidor(NUEVO), pc = await dispositivo(t, s), tel = await dispositivo(t, s);
  assert.deepEqual([...s.hoja('claude').d[0]], ['id', 'animo', 'motivo', 'descartada']);
  const a = await escribir(pc, 'Paseo lindo con amigos'), b = await escribir(pc, 'Día raro en la pega'), c = await escribir(pc, 'Con ánimo mío');
  await pc.evaluate(i => __dv.setMood(i, 2), c);
  assert.ok(await sync(pc));
  const antes = JSON.stringify(s.hoja('registros').d);
  s.hoja('claude').d.push([a, 1, 'vieja'], [a, '4', 'Se te lee contento <img src=x onerror=alert(1)>'], [b, 2, 'Suena cansado'], [c, 5, 'no debe verse'], ['no-existe', 3, ''], [b, 9, 'número inválido'], [b, 2, 'Suena cansado']);
  for (const p of [pc, tel]) { assert.ok(await sync(p)); await p.evaluate(() => __dv.goView('diario')); }
  assert.equal(JSON.stringify(s.hoja('registros').d), antes);            // sugerir no toca las entradas
  assert.equal(await animo(pc, a), 0);                                   // ni cambia el ánimo solo
  assert.equal(await card(pc, a).locator('.en-sm').textContent(), '🤖');
  await card(pc, a).locator('.en-sum').click();
  assert.equal(await card(pc, a).locator('.en-sug span').textContent(), '🤖 Claude sugiere 🙂 · Se te lee contento <img src=x onerror=alert(1)>');
  assert.equal(await card(pc, a).locator('.en-sug img').count(), 0);
  assert.equal(await card(pc, c).locator('.en-sug').getAttribute('hidden'), '');
  if (process.env.CAPTURAS) await pc.screenshot({ path: path.join(process.env.CAPTURAS, 'sugerencia.png') });
  await card(pc, a).locator('.en-sug-si').click(); assert.equal(await animo(pc, a), 4); await card(pc, a).locator('.en-sug').waitFor({ state: 'hidden', timeout: 2000 });
  await card(pc, b).locator('.en-sum').click(); await card(pc, b).locator('.en-sug-no').click(); assert.equal(await animo(pc, b), 0);
  assert.ok(await sync(pc)); assert.ok(await sync(tel));
  assert.equal(await animo(tel, a), 4);
  assert.equal(await tel.locator('.en-sug:not([hidden])').count(), 0);    // descartada también en el teléfono
  assert.ok(s.hoja('claude').d.filter(f => f[0] === b).every(f => f[3] === 'sí'));
  await pc.reload(); await pc.waitForFunction(() => window.__dv); await pc.evaluate(() => __dv.goView('diario'));
  assert.equal(await pc.locator('.en-sug:not([hidden])').count(), 0);
});

test('descartar sin conexión se avisa después', { skip }, async t => {
  const s = servidor(NUEVO), p = await dispositivo(t, s), id = await escribir(p, 'algo');
  await sync(p); s.hoja('claude').d.push([id, 3, 'x']); await sync(p); await p.evaluate(() => __dv.goView('diario'));
  await p.context().setOffline(true); await p.click('.en-sug-no'); assert.equal(await sync(p), false);
  await p.context().setOffline(false); assert.ok(await sync(p));
  assert.equal(s.hoja('claude').d[1][3], 'sí');
});

test('sin la clave no se entregan ni se marcan sugerencias', { skip }, async () => {
  const s = servidor(NUEVO); s.hoja('claude').d.push(['z', 3, 'x']);
  assert.deepEqual(JSON.parse(s.post(JSON.stringify({ action: 'sugerencias', key: 'mala', descartadas: ['z'] }))), { ok: false, error: 'clave' });
  assert.equal(s.hoja('claude').d[1][3], undefined);
});

test('con el Code.gs anterior todo sincroniza igual', { skip: VIEJO ? false : 'falta CODE_GS_VIEJO' }, async t => {
  const s = servidor(VIEJO), p = await dispositivo(t, s); await escribir(p, 'hola');
  assert.ok(await sync(p)); assert.equal(await p.evaluate(() => __dv.S.sync.state), 'ok'); assert.equal(s.hoja('registros').d.length, 2);
});

test('Ajustes → Claude: dice qué falta, lista lo pendiente y lleva a la entrada', { skip: skip || (VIEJO ? false : 'falta CODE_GS_VIEJO') }, async t => {
  const v = await dispositivo(t, servidor(VIEJO)); await v.evaluate(() => __dv.goView('config'));
  await v.click('#clBuscar'); await v.waitForFunction(() => /Falta instalar/.test(document.querySelector('#clEstado').textContent));
  const s = servidor(NUEVO), p = await dispositivo(t, s), id = await escribir(p, 'Tarde de juegos');
  await p.evaluate(() => __dv.goView('config')); await p.click('#clBuscar');
  await p.waitForFunction(() => /No hay sugerencias/.test(document.querySelector('#clEstado').textContent));
  s.hoja('claude').d.push([id, 5, 'Se te nota feliz']); await p.click('#clBuscar'); await p.waitForSelector('.cl-it');
  assert.match(await p.textContent('#clEstado'), /1 sugerencia por revisar/); assert.match(await p.textContent('.cl-it'), /😄.*Tarde de juegos/);
  if (process.env.CAPTURAS) await p.locator('#cfgClaude').screenshot({ path: path.join(process.env.CAPTURAS, 'panel.png') });
  await p.click('.cl-it'); await card(p, id).locator('.en-sug-si').click(); await card(p, id).locator('.en-sug').waitFor({ state: 'hidden' });
  assert.equal(await animo(p, id), 5);
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write']); await p.evaluate(() => __dv.goView('config')); await p.click('#clCopiar');
  await p.waitForSelector('.toast'); assert.match(await p.evaluate(() => navigator.clipboard.readText()), /SOLO LEER/);
  assert.equal('diario-vida-' + await p.textContent('#cfgVersion'), fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8').match(/CACHE = '(.+?)'/)[1]);
});
