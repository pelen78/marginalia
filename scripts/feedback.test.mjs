import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker, { enviarAviso } from '../cloudflare/worker.mjs';

const endpoint = 'https://comentarios.mymarginalia.net/enviar';
const origin = 'https://mymarginalia.net';
const schema = await readFile(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const tasks = [], emails = [];
  const env = {
    EMAIL: { send: async mail => { emails.push(mail); return { messageId: 'test' }; } },
    DESTINO_AVISOS: 'destino@example.com',
    LIMITE: { limit: async () => ({ success: true }) },
    DB: { prepare: sql => ({ bind: (...values) => ({
      first: () => sqlite.prepare(sql).get(...values),
      run: () => { const r = sqlite.prepare(sql).run(...values); return {success: r.changes === 1, meta: {last_row_id: r.lastInsertRowid}}; }
    }) }) }
  };
  const send = (body, options = {}) => worker.fetch(new Request(endpoint, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), ...options
  }), env, { waitUntil: task => tasks.push(task) });
  return { sqlite, env, send, tasks, emails };
}
const samples = [
  { tipo: 'sugerencia', mensaje: 'Pedro Páramo', titulo: 'Pedro Páramo', autor: 'Juan Rulfo', pagina: '/' },
  { tipo: 'sugerencia', mensaje: 'Una sugerencia desde el celular', libro: '', pagina: '/movil.html' },
  { tipo: 'comentario', mensaje: 'Un comentario', libro: 'Hábitos atómicos', pagina: '/habitos-atomicos.html' }
];
test('guarda los tres formularios y confirma cada alta', async () => {
  const { send, sqlite } = fixture();
  for (const sample of samples) {
    const r = await send(sample);
    assert.equal(r.status, 201);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), origin);
  }
  const rows = sqlite.prepare('SELECT * FROM mensajes ORDER BY id').all();
  assert.equal(rows.length, samples.length);
  samples.forEach((row, i) => { for (const [key, value] of Object.entries(row)) assert.equal(rows[i][key], value); });
});
test('permite la solicitud previa del navegador y bloquea lectura y orígenes ajenos', async () => {
  const { send } = fixture();
  assert.equal((await send(undefined, { method: 'OPTIONS' })).status, 204);
  assert.equal((await send(undefined, { method: 'GET' })).status, 405);
  assert.equal((await send(samples[0], { headers: { Origin: 'https://example.org' } })).status, 403);
});
test('rechaza datos inválidos y envíos excesivos y evita confirmar fallos de escritura', async () => {
  const { send, env, sqlite } = fixture();
  for (const change of [{mensaje:'  '}, {mensaje:'x'.repeat(1001)}, {libro:4}, {pagina:'//example.org'}, {tipo:'otro'}])
    assert.equal((await send({...samples[0], ...change})).status, 400);
  assert.equal((await send({...samples[0], mensaje:'x'.repeat(8300)})).status, 413);
  env.LIMITE.limit = async () => ({ success: false });
  assert.equal((await send(samples[0])).status, 429);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM mensajes').get().n, 0);
  env.LIMITE.limit = async () => ({ success: true });
  sqlite.close();
  assert.equal((await send(samples[0])).status, 503);
});

test('avisa al destino configurado y conserva el aviso si falla el correo', async () => {
  const { send, env, sqlite, tasks, emails } = fixture();
  await send(samples[0]);
  await Promise.all(tasks);
  assert.equal(emails[0].to, env.DESTINO_AVISOS);
  assert.match(emails[0].text, /Juan Rulfo/);
  assert.equal(sqlite.prepare('SELECT referencia FROM avisos').get().referencia, 'test');
  await enviarAviso(env, 1);
  assert.equal(emails.length, 1);
  const sendOk = env.EMAIL.send;
  env.EMAIL.send = async () => { throw Object.assign(new Error(), {code:'E_TEMP'}); };
  assert.equal((await send(samples[2])).status, 201);
  await Promise.all(tasks);
  assert.equal(sqlite.prepare('SELECT ultimo_error FROM avisos WHERE mensaje_id=2').get().ultimo_error,'E_TEMP');
  env.EMAIL.send = sendOk;
  sqlite.exec('UPDATE avisos SET disponible=0 WHERE mensaje_id=2');
  await enviarAviso(env, 2);
  assert.equal(emails.length, 2);
  assert.equal(sqlite.prepare('SELECT referencia FROM avisos WHERE mensaje_id=2').get().referencia,'test');
});

test('las tres variantes muestran MyMarginalia y el asunto de feedback en el correo', async () => {
  const { send, tasks, emails } = fixture();
  for (const sample of samples) await send(sample);
  await Promise.all(tasks);
  assert.equal(emails.length, samples.length);
  for (const [i, mail] of emails.entries()) {
    assert.deepEqual(mail.from, { name: 'MyMarginalia', email: 'biblioteca@avisos.mymarginalia.net' });
    assert.equal(mail.subject, '[MyMarginalia] Feedback');
    assert.ok(mail.text.startsWith('Project: MyMarginalia\nSite: https://mymarginalia.net\n\n' + samples[i].mensaje));
  }
});
