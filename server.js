// Small local server for Ustaz. No dependencies.
// Usage: node server.js   ->  http://localhost:5173
//
// If a .env file next to this script holds GEMINI_API_KEY, the key stays here.
// The page asks for a short-lived token instead and never sees the key.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TOKEN_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.md': 'text/markdown; charset=utf-8',
};

export function readKey(root = ROOT) {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  try {
    const txt = fs.readFileSync(path.join(root, '.env'), 'utf8');
    const m = txt.match(/^\s*GEMINI_API_KEY\s*=\s*["']?([^"'\r\n]+)["']?/m);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

/** Trades the long-lived key for a token that can open one session and dies on its own. */
export async function mintToken(key, fetchImpl = fetch) {
  const now = Date.now();
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 2 * 3600e3).toISOString(),
      newSessionExpireTime: new Date(now + 2 * 60e3).toISOString(),
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.name) throw new Error(body?.error?.message || `Token request failed (${res.status})`);
  return body.name;
}

/** Turns a URL path into a file inside root, or null when it must not be served. */
export function resolveFile(urlPath, root = ROOT) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(root, '.' + path.sep + rel);
  const inside = path.relative(root, file);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return null;
  // Dotfiles and dot folders (.env, .git) are never served.
  if (inside.split(/[\\/]/).some((part) => part.startsWith('.') || part === 'node_modules')) return null;
  return file;
}

export function createServer({ root = ROOT, getKey = () => readKey(root), mint = mintToken } = {}) {
  return http.createServer(async (req, res) => {
    const json = (code, body) => {
      res.writeHead(code, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    // Only answer to our own name, so another site cannot reach this server by
    // pointing its domain at 127.0.0.1.
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (host !== 'localhost' && host !== '127.0.0.1') return json(403, { error: 'Forbidden host' });

    const urlPath = String(req.url || '/').split(/[?#]/)[0];

    if (urlPath === '/api/status') return json(200, { hasKey: !!getKey() });

    if (urlPath === '/api/token') {
      // A custom header cannot be sent from another site without a preflight.
      if (req.method !== 'POST' || req.headers['x-ustaz'] !== '1') return json(403, { error: 'Forbidden' });
      const key = getKey();
      if (!key) return json(404, { error: 'No key in .env' });
      try {
        return json(200, { token: await mint(key) });
      } catch (e) {
        return json(502, { error: String(e.message || e) });
      }
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'Method not allowed' });
    const file = resolveFile(urlPath, root);
    if (!file) return json(403, { error: 'Forbidden' });
    fs.readFile(file, (err, data) => {
      if (err) return json(404, { error: 'Not found' });
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 5173;
  createServer().listen(port, '127.0.0.1', () => {
    console.log(`Ustaz is running:  http://localhost:${port}`);
    console.log(readKey() ? 'Gemini key found. It stays on this machine.' : 'No key in .env. Paste one in the settings, or watch the demo lesson.');
  });
}
