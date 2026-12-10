const origins = new Set(['https://mymarginalia.net', 'https://www.mymarginalia.net']);
const maxBytes = 8192;

async function readJson(request) {
  if (Number(request.headers.get('Content-Length')) > maxBytes) throw new RangeError();
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const decoder = new TextDecoder();
  let size = 0, text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new RangeError(); }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

// El registro se reserva antes de enviar para que el cron y el formulario no lo envíen a la vez.
export async function enviarAviso(env, id) {
  const reservado = await env.DB.prepare(
    "UPDATE avisos SET disponible=unixepoch()+600, intentos=intentos+1 WHERE mensaje_id=? AND aceptado_utc IS NULL AND disponible<=unixepoch() RETURNING intentos"
  ).bind(id).first();
  if (!reservado) return;
  try {
    const m = await env.DB.prepare('SELECT * FROM mensajes WHERE id=?').bind(id).first();
    const tipo = m.tipo === 'sugerencia' ? 'Sugerencia de libro' : 'Comentario sobre una guía';
    const text = ['Project: MyMarginalia\nSite: https://mymarginalia.net', m.mensaje,
      'Tipo: ' + tipo, m.autor && 'Autor: ' + m.autor, m.libro && 'Guía: ' + m.libro,
      'Página: https://mymarginalia.net' + m.pagina].filter(Boolean).join('\n\n');
    const result = await env.EMAIL.send({ to: env.DESTINO_AVISOS, from: { name: 'MyMarginalia', email: 'biblioteca@avisos.mymarginalia.net' },
      subject: '[MyMarginalia] Feedback', text });
    await env.DB.prepare('UPDATE avisos SET aceptado_utc=CURRENT_TIMESTAMP, referencia=?, ultimo_error=NULL WHERE mensaje_id=?')
      .bind(result?.messageId || null, id).run();
  } catch (error) {
    const delay = Math.min(86400, 600 * 2 ** Math.min(8, reservado.intentos - 1));
    const code = typeof error?.code === 'string' ? error.code.slice(0, 80) : 'envio_fallido';
    await env.DB.prepare('UPDATE avisos SET disponible=unixepoch()+?, ultimo_error=? WHERE mensaje_id=?')
      .bind(delay, code, id).run();
  }
}

export default {
  async scheduled(_event, env) {
    const { results } = await env.DB.prepare('SELECT mensaje_id FROM avisos WHERE aceptado_utc IS NULL AND disponible<=unixepoch() ORDER BY disponible, mensaje_id LIMIT 20').all();
    for (const { mensaje_id } of results) await enviarAviso(env, mensaje_id);
  },
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin');
    const headers = { 'Cache-Control': 'no-store', 'Vary': 'Origin' };
    const reply = (status, ok = false) => Response.json({ ok }, { status, headers });
    if (new URL(request.url).pathname !== '/enviar') return reply(404);
    if (!origins.has(origin)) return reply(403);
    headers['Access-Control-Allow-Origin'] = origin;
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...headers,
        'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600' } });
    }
    if (request.method !== 'POST') return reply(405);
    if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return reply(415);
    let data;
    try { data = await readJson(request); }
    catch (error) { return reply(error instanceof RangeError ? 413 : 400); }
    if (!data || !['sugerencia', 'comentario'].includes(data.tipo)) return reply(400);
    const fields = {};
    for (const [name, max] of Object.entries({ mensaje: 1000, titulo: 200, autor: 200, libro: 250, pagina: 512 })) {
      const value = data[name] === undefined ? '' : data[name];
      if (typeof value !== 'string' || value.length > max) return reply(400);
      fields[name] = value.trim();
    }
    const { mensaje, titulo, autor, libro, pagina } = fields;
    if (!mensaje || !/^\/(?!\/)[\w./%-]*$/.test(pagina) || (data.tipo === 'comentario' && !libro)) return reply(400);
    try {
      const limit = await env.LIMITE.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
      if (!limit.success) return reply(429);
      const result = await env.DB.prepare(
        'INSERT INTO mensajes (tipo, mensaje, titulo, autor, libro, pagina) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(data.tipo, mensaje, titulo, autor, libro, pagina).run();
      if (!result.success) return reply(503);
      ctx.waitUntil(enviarAviso(env, result.meta.last_row_id));
      return reply(201, true);
    } catch { return reply(503); }
  }
};
