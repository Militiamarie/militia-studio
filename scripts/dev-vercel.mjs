// Local test server for the *Vercel* backend path: static files + /api/* through server/core.mjs with the Vercel Blob adapter,
// talking to an in-memory fake of @vercel/blob (same put/get/list/del contract) that counts operations the way Vercel bills them.
//   node scripts/dev-vercel.mjs [port]      GET /__ops -> {advanced, simple, ...}
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { createHandler } from '../server/core.mjs';
import { vercelDb, vercelIp, stats } from '../server/vercel-store.mjs';
const PORT = +process.argv[2] || 8890, files = new Map(), ops = { advanced: 0, simple: 0 }, sleep = ms => new Promise(r => setTimeout(r, ms));
const fake = {
  async put(path, body, o) { ops.advanced++; await sleep(15); if (!o.allowOverwrite && files.has(path)) throw new Error('Vercel Blob: This blob already exists, use `allowOverwrite: true` to overwrite it.'); files.set(path, { buf: Buffer.from(typeof body === 'string' ? body : body), at: new Date() }); return { pathname: path }; },
  async get(path, o) { ops.simple++; await sleep(10); const f = files.get(path); if (!f) return null; return { statusCode: 200, stream: new Response(f.buf).body, headers: new Headers(), blob: { pathname: path, size: f.buf.length } }; },
  async del(path) { await sleep(5); files.delete(path); },
  async list({ prefix = '', limit = 1000, cursor }) { ops.advanced++; await sleep(15); const all = [...files.keys()].filter(k => k.startsWith(prefix)).sort(), start = cursor ? +cursor : 0, page = all.slice(start, start + limit); return { blobs: page.map(pathname => ({ pathname })), hasMore: start + limit < all.length, cursor: String(start + limit) }; },
};
const handler = createHandler({ db: r => vercelDb(r, fake), backend: 'vercel-functions+blob (fake)', clientIp: vercelIp });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname === '/__ops') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ...ops, cacheHits: stats.hit, files: files.size })); return; }
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
      const out = await handler(r, {}); const h = {}; out.headers.forEach((v, k) => { h[k] = v; }); res.writeHead(out.status, h); res.end(Buffer.from(await out.arrayBuffer())); return;
    }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ''); if (p.endsWith('/')) p += 'index.html';
    const f = join(process.cwd(), p); await stat(f); res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(await readFile(f));
  } catch (e) { res.writeHead(404); res.end('not found'); }
}).listen(PORT, () => console.log(`dev (vercel path, fake blob) http://localhost:${PORT}`));
