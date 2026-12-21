// Writes data/offline.json: the files the app needs with no signal, and their sizes (#46, D33).
// Usage: npm run offline-list (after adding or removing a file in src/, or rebuilding data).
// The 3D view is left out: three.js alone would double the download.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (url) => fs.readFileSync(path.join(root, url), 'utf8');
const DATA = ['places', 'paths', 'map3d', 'venue-aliases', 'rooms', 'course-venues', 'courses'].map((n) => `/data/${n}.json`);
// Pinned by version and hash in index.html, so these sizes don't change.
const LEAFLET = [['https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', 147552], ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 14806]];

// Every module index.html starts, and what those import, except the 3D view's own.
export function offlineUrls() {
  const html = read('index.html');
  const seen = new Set();
  const visit = (url) => {
    if (seen.has(url) || url.startsWith('/src/map3d/')) return;
    seen.add(url);
    for (const [, spec] of read(url).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)'(\.[^']+\.js)'/g)) visit(path.posix.join(path.posix.dirname(url), spec));
  };
  for (const [, url] of html.matchAll(/<script[^>]*src="(\/src\/[^"]+)"/g)) visit(url);
  return ['/', ...[...seen].sort(), '/src/ui.css', '/manifest.webmanifest', '/icons/icon-192.png', ...DATA];
}

// Text sizes ignore Windows line endings, so every machine writes the same list.
function bytes(url) {
  const buf = fs.readFileSync(path.join(root, url === '/' ? 'index.html' : url));
  return url.endsWith('.png') ? buf.length : Buffer.byteLength(buf.toString('utf8').replace(/\r\n/g, '\n'));
}

export const offlineList = () => ({
  _about: 'Written by npm run offline-list: what "Use it with no signal" saves, as [url, bytes].',
  files: [...offlineUrls().map((u) => [u, bytes(u)]), ...LEAFLET],
});

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const list = offlineList();
  fs.writeFileSync(path.join(root, 'data/offline.json'), `${JSON.stringify(list, null, 1)}\n`);
  console.log(`${list.files.length} files, ${(list.files.reduce((n, [, b]) => n + b, 0) / 1e6).toFixed(2)} MB`);
}
