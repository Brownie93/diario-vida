/* Pruebas de «no perder datos» del Diario. Usan un navegador real con datos inventados y un servidor falso:
 * nunca tocan tu diario, tu Google Sheets ni el hub.
 *   Requisitos:  npm i -D playwright && npx playwright install chromium
 *   Ejecutar:    node --test tests/datos.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'));
let srv, base, browser;

before(async () => {
  srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${srv.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser.close(); srv.close(); });

/** Diario recién instalado. `hub`: datos previos guardados en el dispositivo. */
async function abrir(t, { hub } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'es-CL', viewport: { width: 390, height: 844 } });
  t.after(() => ctx.close());
  const p = await ctx.newPage(), errores = [];
  p.on('pageerror', e => errores.push(e.message)); p.on('dialog', d => d.accept());
  t.after(() => assert.deepEqual(errores, [], 'errores de JavaScript en la página'));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route('**/falso/exec', async r => {
    const q = JSON.parse(r.request().postData()), o = { ok: true };
    if (q.action === 'push') Object.assign(o, { entries: q.entries, rejected: [] });
    if (q.action === 'pull') Object.assign(o, { entries: [], cursor: 0, more: false });
    if (q.action === 'mediaInit') o.uploadId = 'u';
    if (q.action === 'mediaChunk') Object.assign(o, { done: true, fileId: 'F' + Math.random() });
    await r.fulfill({ json: o });
  });
  const listo = () => p.waitForFunction(() => window.__dv);
  await p.goto(base); await listo();
  await p.addScriptTag({ content: `
    window.hace = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    window.espera = ms => new Promise(r => setTimeout(r, ms));
    window.metaHub = v => new Promise((ok, mal) => { const q = indexedDB.open('diario_vida_db'); q.onsuccess = () => { const t = q.result.transaction('meta', v ? 'readwrite' : 'readonly'), s = t.objectStore('meta'), g = v ? s.put(v, 'hub') : s.get('hub'); t.oncomplete = () => { q.result.close(); ok(g.result); }; t.onerror = mal; }; });
    window.fotos = async n => { const c = document.createElement('canvas'); c.width = 3000; c.height = 2000; c.getContext('2d').fillRect(0, 0, 99, 99); const b = await new Promise(r => c.toBlob(r, 'image/png')); return Array.from({ length: n }, (_, i) => new File([b], i + '.png', { type: 'image/png' })); };
    window.conectar = () => { __dv.S.cfg.autoSync = false; __dv.S.cfg.apiUrl = location.origin + '/falso/exec'; __dv.S.cfg.apiKey = 'k'; };` });
  if (hub) {
    await p.evaluate(`(async () => { await metaHub(await (${hub})()); })()`);
    const init = await p.evaluate(() => [hace, espera, metaHub].map(String));
    await p.reload(); await listo();
    await p.evaluate(([h, e, m]) => { window.hace = eval('(' + h + ')'); window.espera = eval('(' + e + ')'); window.metaHub = eval('(' + m + ')'); }, init);
  }
  return p;
}

test('escribir mientras cargan fotos y se sincroniza no pierde texto', async t => {
  const p = await abrir(t);
  await p.evaluate(async () => { conectar(); __dv.goView('diario'); });
  const ta = p.locator('.en-text').first();
  await ta.fill('hola'); await p.waitForTimeout(800);
  const r = await p.evaluate(async () => {
    const { S, addFiles, syncNow, dayEntries } = __dv, e = dayEntries(S.today)[0], fs = await fotos(6);
    const carga = addFiles(e.id, fs);
    await syncNow();
    const reemplazada = S.entries.get(e.id) !== e;     // confirma que la prueba sí provoca la carrera
    const ta = document.querySelector('.en-text'); ta.value = 'hola, texto escrito mientras cargaban'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    window.dispatchEvent(new Event('pagehide'));       // fuerza el guardado del borrador
    await carga;
    const f = S.entries.get(e.id);
    return { reemplazada, text: f.text, fotos: f.media.length, vistas: document.querySelectorAll('.en-gallery .tile').length };
  });
  assert.deepEqual(r, { reemplazada: true, text: 'hola, texto escrito mientras cargaban', fotos: 6, vistas: 6 });
});

test('eliminar la entrada mientras cargan sus fotos no la revive', async t => {
  const p = await abrir(t);
  const r = await p.evaluate(async () => {
    const { S, newEntry, setText, addFiles, deleteEntry } = __dv, e = await newEntry(S.today);
    await setText(e.id, 'x'); const carga = addFiles(e.id, await fotos(3));
    await deleteEntry(e.id); await carga;
    return { viva: __dv.dayEntries(S.today).some(q => q.id === e.id), fotos: S.entries.get(e.id).media.length };
  });
  assert.deepEqual(r, { viva: false, fotos: 0 });
});

test('quitar una foto y eliminar una entrada también borra sus archivos', async t => {
  const p = await abrir(t);
  const r = await p.evaluate(async () => {
    const { S, newEntry, addFiles, removeMedia, deleteEntry, getBlob } = __dv, e = await newEntry(S.today);
    await addFiles(e.id, await fotos(2)); const [a, b] = e.media.map(m => m.id), habia = !!(await getBlob(a)) && !!(await getBlob(b));
    await removeMedia(e.id, a); const a2 = await getBlob(a), b2 = !!(await getBlob(b));
    await deleteEntry(e.id); return { habia, a2: !!a2, b2, b3: !!(await getBlob(b)) };
  });
  assert.deepEqual(r, { habia: true, a2: false, b2: true, b3: false });
});

test('marcar una misión o quitarla no baja el XP ya ganado', async t => {
  const p = await abrir(t);
  const r = await p.evaluate(async () => {
    const { S, refreshDerived, addComida, delComida, comidasDia, hubMarcarTodo } = __dv;
    for (let i = 50; i < 80; i++) {
      const f = hace(i);
      S.hub.dias[f] = { ejercicio: { sesion: true, series: 12, detalle: 'x'.repeat(200) } };
      S.hub.mis.hechas[f] = { arena: { on: true, t: 1, dirty: false } }; S.hub.bonus[f] = 13;
    }
    await hubMarcarTodo(); refreshDerived();           // guardar resume los días viejos
    const out = { inicio: S.stats.xp, resumido: !S.hub.dias[hace(60)].ejercicio.detalle };
    __dv.goView('yo');
    const mision = () => document.querySelector('#yoQuests [data-a=mis]');
    mision().click(); out.marcar = S.stats.xp; mision().click(); out.desmarcar = S.stats.xp;
    await addComida(hace(60), '13:00', 'x'); out.comida = S.stats.xp; delComida(hace(60), comidasDia(hace(60))[0].id); out.sinComida = S.stats.xp;
    document.querySelector('.mis-del').click(); document.querySelector('.mis-del').click();
    out.quitar = S.stats.xp; out.enLista = !!mision(); return out;
  });
  assert.deepEqual(r, { inicio: 390, resumido: true, marcar: 393, desmarcar: 390, comida: 393, sinComida: 390, quitar: 390, enLista: false });
});

test('XP de días cuyo detalle ya borró la v8 se conserva al actualizar', async t => {
  const p = await abrir(t, { hub: `async () => ({ cursor: 0, curMis: 0, lastOk: 0, sucias: [], dias: {}, comidas: {}, bonus: { [hace(60)]: 13 },
    mis: { sembrado: true, defs: [{ id: 'arena', i: '🐱', n: 'Arena', x: 3, tm: 1, del: false, dirty: false }], hechas: { [hace(60)]: { arena: { on: true, t: 1, dirty: false } } } } })` });
  const xp = () => p.evaluate(async () => { __dv.goView('yo'); document.querySelector('#yoQuests [data-a=mis]').click(); await espera(200); return __dv.S.stats.xp; });
  assert.equal(await xp(), 16);                                           // 13 + 3 de hoy
  await p.reload(); await p.waitForFunction(() => window.__dv);
  assert.equal(await p.evaluate(() => __dv.S.stats.xp), 16);              // y no se suma de nuevo al reabrir
});

test('las comidas no caducan', async t => {
  const p = await abrir(t);
  await p.evaluate(async () => { await __dv.addComida(hace(400), '13:00', 'lasaña'); await __dv.addComida(__dv.S.today, '13:00', 'sushi'); await espera(200); });
  await p.reload(); await p.waitForFunction(() => window.__dv);
  assert.deepEqual(await p.evaluate(() => Object.values(__dv.S.hub.comidas).flat().map(c => c.texto).sort()), ['lasaña', 'sushi']);
});

test('exportar e importar en un dispositivo nuevo devuelve todo, sin duplicar', async t => {
  const a = await abrir(t), b = await abrir(t);
  const foto = p => p.evaluate(() => { const { S } = __dv; return { xp: S.stats.xp, textos: __dv.dayEntries(S.today).map(e => e.text).filter(Boolean),
    comidas: Object.entries(S.hub.comidas).flatMap(([f, l]) => l.filter(c => !c.del).map(c => f + ' ' + c.hora + ' ' + c.texto)).sort(),
    misiones: S.hub.mis.defs.filter(d => !d.del).map(d => d.i + d.n + d.x).sort() }; });
  const zip = await a.evaluate(async () => {
    const { S, newEntry, setText, addComida, delComida, comidasDia, exportAll, hubMarcarTodo } = __dv;
    const e = await newEntry(S.today); await setText(e.id, 'entrada'); await __dv.setPill(S.today, true);
    await addComida(hace(200), '13:00', 'lasaña'); await addComida(S.today, '20:00', 'sushi'); await addComida(S.today, '21:00', 'borrada');
    delComida(S.today, comidasDia(S.today).find(c => c.texto === 'borrada').id);
    document.querySelector('#misIcon').value = '🌱'; document.querySelector('#misName').value = 'Regar'; document.querySelector('#misXp').value = '5';
    document.querySelector('#misForm').requestSubmit();
    document.querySelectorAll('#yoQuests [data-a=mis]').forEach((_, i) => document.querySelectorAll('#yoQuests [data-a=mis]')[i].click());
    S.hub.dias[hace(60)] = { ejercicio: { sesion: true } }; S.hub.bonus[hace(60)] = 10;
    S.hub.previo[hace(90)] = 7; S.hub.bonus[hace(90)] = 7;
    await hubMarcarTodo(); __dv.refreshDerived();
    return [...new Uint8Array(await (await exportAll()).zip.arrayBuffer())];
  });
  const importar = p => p.evaluate(async z => { const r = await __dv.importFile(new File([new Uint8Array(z)], 'r.zip')); await espera(200); return r.nC; }, zip);
  const original = await foto(a);
  assert.equal(original.comidas.length, 2); assert.equal(original.misiones.length, 2);
  assert.equal(await importar(b), 2); assert.deepEqual(await foto(b), original);
  assert.equal(await importar(b), 0); assert.deepEqual(await foto(b), original);      // repetir no duplica
  await b.reload(); await b.waitForFunction(() => window.__dv); assert.deepEqual(await foto(b), original);
  assert.equal(await importar(a), 0); assert.deepEqual(await foto(a), original);      // lo borrado no revive
});

test('un respaldo antiguo (sin comidas ni misiones) se sigue pudiendo importar', async t => {
  const p = await abrir(t);
  const r = await p.evaluate(async () => __dv.importFile(new File([JSON.stringify({ entries: { '2025-01-02': { text: 'antigua', pill: true } } })], 'v1.json')));
  assert.deepEqual(r, { nE: 1, nM: 0, nC: 0, missing: 0 });
});
