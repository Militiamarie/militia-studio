// Local dev/test server: static files + /api/* through the real Netlify Function, backed by a local Blobs emulator.
//   node scripts/dev.mjs [port]      (data lives in .netlify/blobs-dev, git-ignored)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';
import { setEnvironmentContext } from '@netlify/blobs';
const PORT = +process.argv[2] || 8888, BPORT = PORT + 1, token = 'dev-token';
const bs = new BlobsServer({ directory: '.netlify/blobs-dev', port: BPORT, token }); await bs.start();
setEnvironmentContext({ siteID: 'local-site', token, edgeURL: `http://localhost:${BPORT}`, uncachedEdgeURL: `http://localhost:${BPORT}`, apiURL: `http://localhost:${BPORT}` });
const api = (await import('../netlify/functions/api.mjs')).default;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
      const out = await api(r, { ip: req.socket.remoteAddress });
      const h = {}; out.headers.forEach((v, k) => { h[k] = v; }); res.writeHead(out.status, h); res.end(Buffer.from(await out.arrayBuffer())); return;
    }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ''); if (p.endsWith('/')) p += 'index.html';
    const f = join(process.cwd(), p); await stat(f); res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(await readFile(f));
  } catch (e) { res.writeHead(404); res.end('not found'); }
}).listen(PORT, () => console.log(`dev server http://localhost:${PORT}`));
