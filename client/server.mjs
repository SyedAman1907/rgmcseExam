import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, 'dist');
const indexFile = path.join(distDir, 'index.html');
const port = Number(process.env.PORT) || 4173;
const backendUrl = (process.env.BACKEND_URL || 'https://rgmcseexam-production.up.railway.app').replace(/\/+$/, '');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const STATIC_EXTS = new Set(Object.keys(MIME_TYPES).filter((ext) => ext !== '.html'));

function sendFile(res, filePath, isAsset) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': isAsset
      ? 'public, max-age=31536000, immutable'
      : 'no-cache, must-revalidate',
  });
  fs.createReadStream(filePath).pipe(res);
}

function proxyToBackend(req, res) {
  const target = new URL(req.url || '/', backendUrl);
  const client = target.protocol === 'https:' ? https : http;
  const headers = { ...req.headers, host: target.host };
  delete headers.connection;

  const proxyReq = client.request(
    target,
    {
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );
  if (req.url && req.url.includes('/events/')) {
    proxyReq.setTimeout(0);
  }

  proxyReq.on('error', (err) => {
    console.error('Backend proxy error:', err.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(
      JSON.stringify({
        success: false,
        error: { code: 'BAD_GATEWAY', message: 'Unable to reach backend service.' },
      })
    );
  });

  req.pipe(proxyReq);
}

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];

  if (reqPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'examseat-ai-client' }));
    return;
  }

  // Same-origin reverse proxy for API & SSE requests (avoids cross-site cookie blocking)
  if (reqPath.startsWith('/api/') || reqPath === '/api') {
    proxyToBackend(req, res);
    return;
  }

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const candidate = path.join(distDir, safePath === '/' ? 'index.html' : safePath);

  if (candidate.startsWith(distDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const isAsset = safePath.startsWith(`${path.sep}assets${path.sep}`) || safePath.startsWith('/assets/');
    sendFile(res, candidate, isAsset);
    return;
  }

  // Never serve index.html for missing JS/CSS/static assets (prevents text/html MIME errors)
  const ext = path.extname(reqPath).toLowerCase();
  if (reqPath.startsWith('/assets/') || STATIC_EXTS.has(ext)) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end('Asset not found');
    return;
  }

  // SPA fallback ONLY for frontend navigation routes
  if (fs.existsSync(indexFile)) {
    sendFile(res, indexFile, false);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Frontend build (dist/index.html) not found.');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`ExamSeat AI frontend listening on http://0.0.0.0:${port} (API proxy -> ${backendUrl})`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
