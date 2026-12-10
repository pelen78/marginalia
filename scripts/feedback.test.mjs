import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../cloudflare/worker.mjs';

const endpoint = 'https://comentarios.mymarginalia.net/enviar';
const origin = 'https://mymarginalia.net';
const schema = await readFile(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const env = {
    LIMITE: { limit: async () => ({ success: true }) },
    DB: { prepare: sql => ({ bind: (...values) => ({ run: () => ({
      success: sqlite.prepare(sql).run(...values).changes === 1
    }) }) }) }
  };
  const send = (body, options = {}) => worker.fetch(new Request(endpoint, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), ...options
  }), env);
  return { sqlite, env, send };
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
