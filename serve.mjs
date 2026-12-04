import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const STATS_FILE = path.join(__dirname, 'tokencat-mcp-stats.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream'
};

function defaultStats() {
  return {
    calls: 0,
    cacheHits: 0,
    totalRawTokens: 0,
    totalPrunedTokens: 0,
    totalSavedTokens: 0,
    breakdown: { w1: 0, w2: 0, w3: 0, w4: 0, comp: 0 },
    history: []
  };
}

function readStats() {
  try {
    if (!fs.existsSync(STATS_FILE)) return defaultStats();
    const raw = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
    return { ...defaultStats(), ...raw, breakdown: { ...defaultStats().breakdown, ...(raw.breakdown || {}) } };
  } catch {
    return defaultStats();
  }
}

const sseClients = new Set();
let lastMtime = 0;

setInterval(() => {
  try {
    const mtime = fs.existsSync(STATS_FILE) ? fs.statSync(STATS_FILE).mtimeMs : 0;
    if (mtime !== lastMtime) {
      lastMtime = mtime;
      const payload = `data: ${JSON.stringify(readStats())}\n\n`;
      for (const res of sseClients) {
        res.write(payload);
      }
    }
  } catch {}
}, 800);

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');

  if (pathname === '/api/mcp-stats') {
    if (req.method === 'DELETE') {
      const empty = defaultStats();
      fs.writeFileSync(STATS_FILE, JSON.stringify(empty, null, 2), 'utf8');
      lastMtime = fs.statSync(STATS_FILE).mtimeMs;
      const payload = `data: ${JSON.stringify(empty)}\n\n`;
      for (const client of sseClients) client.write(payload);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(empty));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(readStats()));
    return;
  }

  if (pathname === '/api/mcp-stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    res.write(`data: ${JSON.stringify(readStats())}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  let filePath = path.join(__dirname, pathname === '/' ? 'index.html' : pathname);
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`TokenCat server running at http://localhost:${PORT}/`);
});
