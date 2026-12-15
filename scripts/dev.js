// Local dev server: static site + api/*.js as Vercel-style handlers.
// Owner: orchestrator (contract/decisions.md D8). Usage: npm run dev [-- --port 3000]
// Reads ANTHROPIC_API_KEY from the environment or from .env.local (never printed).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portArg = process.argv.indexOf('--port');
const port = Number(portArg > -1 ? process.argv[portArg + 1] : process.env.PORT || 3000);

const envFile = path.join(root, '.env.local');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
};
const MAX_BODY = 4.5 * 1024 * 1024; // Vercel's request body limit

function decorate(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); return res; };
  return res;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) return { tooLarge: true };
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return { body: undefined };
  if ((req.headers['content-type'] || '').includes('application/json')) {
    try { return { body: JSON.parse(raw) }; } catch { return { body: raw }; }
  }
  return { body: raw };
}

async function handleApi(req, res, name) {
  const file = path.join(root, 'api', `${name}.js`);
  if (!/^[a-z0-9_-]+$/i.test(name) || !fs.existsSync(file)) {
    return res.status(404).json({ error: { code: 'not_found', message: `No function /api/${name}` } });
  }
  const { body, tooLarge } = await readBody(req);
  if (tooLarge) return res.status(413).json({ error: { code: 'too_large', message: 'Body over 4.5 MB' } });
  req.body = body;
  // Cache-bust so edits to api/*.js are picked up without a restart.
  const mod = await import(`${pathToFileURL(file).href}?t=${fs.statSync(file).mtimeMs}`);
  const handler = mod.default;
  if (typeof handler !== 'function') {
    return res.status(500).json({ error: { code: 'no_handler', message: `api/${name}.js has no default export` } });
  }
  await handler(req, res);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(root, '.' + rel);
  if (!file.startsWith(root + path.sep) || /[\\/](node_modules|\.git|\.env)/.test(file)) {
    return res.status(403).end('Forbidden');
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return res.status(404).end('Not found');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  decorate(res);
  const { pathname } = new URL(req.url, `http://${req.headers.host}`);
  const t0 = Date.now();
  if (pathname.startsWith('/api/')) {
    res.on('finish', () => console.log(`[dev] ${req.method} ${pathname} ${res.statusCode} ${Date.now() - t0}ms`));
  }
  try {
    const m = pathname.match(/^\/api\/([^/]+)\/?$/);
    if (m) await handleApi(req, res, m[1]);
    else serveStatic(req, res, pathname);
  } catch (err) {
    console.error(`[dev] ${req.method} ${pathname} crashed:`, err);
    if (!res.headersSent) res.status(500).json({ error: { code: 'server_error', message: 'Handler crashed' } });
  }
});

server.listen(port, () => {
  console.log(`[dev] Campus Wayfinder on http://localhost:${port}`);
  console.log(`[dev] ANTHROPIC_API_KEY ${process.env.ANTHROPIC_API_KEY ? 'is set' : 'is NOT set (locate/confirm will fail or fall back)'}`);
});
