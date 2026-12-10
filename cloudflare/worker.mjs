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

export default {
  async fetch(request, env) {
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
      return result.success ? reply(201, true) : reply(503);
    } catch { return reply(503); }
  }
};
