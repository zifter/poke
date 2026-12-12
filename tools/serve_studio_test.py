"""The labeling studio locally without Cloudflare: web/ and the real worker/labels.js over a fake R2 kept in a folder.

  python3 tools/serve_studio_test.py --data /tmp/studio-r2 [--port 8768] [--catalog catalog.json]

Open http://127.0.0.1:<port>/studio.html. The server stands in for the signed-in owner: every /api/labels request gets the
test token (the cookie sign-in itself is covered by tools/test_labels.py). --catalog — a saved /api/catalog answer for
candidate images and search; without it a tiny synthetic catalog. Used by tools/test_labels.py; nothing leaves the machine.
"""
from pathlib import Path
import argparse, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
TOKEN = 'studio-test-token-0123456789abcdef0123456789'

SERVER = r'''
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const [root, data, port, catalogFile, token, labelsUrl, extra] = process.argv.slice(2);
const { labelsRoute } = await import(labelsUrl);

// A fake R2 bucket in a folder: <key> — the body, <key>.meta.json — etag and metadata.
const file = key => path.join(data, ...key.split('/'));
const meta = key => { try { return JSON.parse(fs.readFileSync(file(key) + '.meta.json', 'utf8')); } catch { return null; } };
const object = (key, m, body) => ({ key, etag: m.etag, httpEtag: '"' + m.etag + '"', size: m.size, customMetadata: m.customMetadata || {},
  httpMetadata: m.httpMetadata || {}, ...(body ? { body: new Blob([body]).stream(), json: async () => JSON.parse(body.toString()),
  text: async () => body.toString(), arrayBuffer: async () => body } : {}) });
const LABELS = {
  async head(key) { const m = meta(key); return m ? object(key, m) : null; },
  async get(key) { const m = meta(key); return m ? object(key, m, fs.readFileSync(file(key))) : null; },
  async put(key, value, opts = {}) {
    const cur = meta(key);
    if (opts.onlyIf?.etagMatches && cur?.etag !== opts.onlyIf.etagMatches) return null;
    const body = Buffer.from(typeof value === 'string' ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : value);
    const m = { etag: crypto.createHash('md5').update(body).digest('hex'), size: body.length,
      customMetadata: opts.customMetadata || {}, httpMetadata: opts.httpMetadata || {} };
    fs.mkdirSync(path.dirname(file(key)), { recursive: true });
    fs.writeFileSync(file(key), body);
    fs.writeFileSync(file(key) + '.meta.json', JSON.stringify(m));
    return object(key, m);
  },
  async list({ prefix = '', cursor, limit = 1000 } = {}) {
    const keys = [];
    const walk = dir => { for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p); else if (!e.name.endsWith('.meta.json')) keys.push(path.relative(data, p).split(path.sep).join('/'));
    } };
    walk(data);
    const all = keys.filter(k => k.startsWith(prefix)).sort();
    const from = cursor ? Number(cursor) : 0, page = all.slice(from, from + limit);
    return { objects: page.map(k => object(k, meta(k))), truncated: from + limit < all.length, cursor: String(from + limit) };
  },
};
const env = { LABELS, LABELS_TOKEN: token };
const catalog = catalogFile ? fs.readFileSync(catalogFile) : Buffer.from(JSON.stringify({ ok: true,
  catalogCols: ['card_id', 'name', 'set_id', 'number', 'image'], sets: [['tst', 'Test Set', 'Test', 'TST', 3, 3, '2026/01/01']],
  catalog: [['tst-1', 'Testmon', 'tst', '1', ''], ['tst-2', 'Samplemon', 'tst', '2', ''], ['tst-3', 'Mockachu', 'tst', '3', '']] }));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1:' + port);
    if (url.pathname.startsWith('/api/labels/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const headers = new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === 'string'));
      headers.set('authorization', 'Bearer ' + token);   // the harness stands in for the signed-in owner
      const body = chunks.length ? Buffer.concat(chunks) : null;
      if (body) headers.set('content-length', String(body.length));
      const r = await labelsRoute(new Request(url, { method: req.method, headers, body }), env, url);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    // Test pages (/__test/<file> from the extra folder) and their result (POST /__result → <extra>/result.txt).
    if (extra && url.pathname === '/__result' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      fs.writeFileSync(path.join(extra, 'result.txt'), Buffer.concat(chunks));
      res.writeHead(200); res.end(); return;
    }
    if (extra && url.pathname.startsWith('/__test/')) {
      const f = path.join(extra, path.basename(url.pathname));
      res.writeHead(fs.existsSync(f) ? 200 : 404, { 'content-type': 'text/html' }); res.end(fs.existsSync(f) ? fs.readFileSync(f) : ''); return;
    }
    if (url.pathname === '/api/catalog') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(catalog); return; }
    if (url.pathname === '/api/drive/session') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"enabled":false}'); return; }
    const rel = decodeURIComponent(url.pathname === '/' ? '/studio.html' : url.pathname);
    const f = path.join(root, rel);
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(f));
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end(String(e));
  }
}).listen(Number(port), '127.0.0.1', () => console.log('ready ' + port));
'''


def start(data, port=0, catalog=None, extra=None):
    """Start the server in the background; returns (process, port). port 0 — a free one."""
    import socket
    if not port:
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            port = s.getsockname()[1]
    js = Path(tempfile.mkdtemp()) / 'studio-server.mjs'
    js.write_text(SERVER)
    Path(data).mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen(['node', str(js), str(ROOT / 'web'), str(data), str(port), str(catalog or ''), TOKEN,
                             (ROOT / 'worker/labels.js').as_uri(), str(extra or '')], stdout=subprocess.PIPE, text=True)
    line = proc.stdout.readline()
    if not line.startswith('ready'):
        proc.kill()
        raise SystemExit('the studio test server did not start')
    return proc, port


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', required=True, help='the fake R2 folder')
    ap.add_argument('--port', type=int, default=8768)
    ap.add_argument('--catalog')
    a = ap.parse_args()
    proc, port = start(a.data, a.port, a.catalog)
    print(f'http://127.0.0.1:{port}/studio.html  (token for tools/labels.py --url http://127.0.0.1:{port}: {TOKEN})', flush=True)
    try:
        proc.wait()
    except KeyboardInterrupt:
        proc.terminate()
    sys.exit(0)
