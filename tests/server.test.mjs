import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer, resolveFile, mintToken } from '../server.js';

const KEY = 'test-secret-key';
let server;
let port;

test.before(async () => {
  server = createServer({ getKey: () => KEY, mint: async () => 'auth_tokens/short' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
test.after(() => server.close());

function call(path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('the page is served', async () => {
  assert.equal((await call('/')).status, 200);
});

test('the key never reaches the page', async () => {
  const status = await call('/api/status');
  assert.deepEqual(JSON.parse(status.body), { hasKey: true });
  const token = await call('/api/token', { method: 'POST', headers: { 'x-ustaz': '1' } });
  assert.deepEqual(JSON.parse(token.body), { token: 'auth_tokens/short' });
  assert.ok(!(status.body + token.body).includes(KEY));
});

test('another site cannot ask for a token', async () => {
  assert.equal((await call('/api/token', { method: 'POST' })).status, 403);
  assert.equal((await call('/api/token')).status, 403);
  assert.equal((await call('/api/status', { headers: { host: 'evil.example' } })).status, 403);
});

test('hidden files and paths outside the folder are refused', async () => {
  for (const p of ['/.env', '/.git/config', '/.claude/launch.json', '/%2e%2e/secret', '/..%5c..%5csecret', '/js/%2e%2e/.env']) {
    assert.equal((await call(p)).status, 403, p);
  }
  assert.equal(resolveFile('/js/app.js', '/srv/app') !== null, true);
});

test('a broken escape does not take the server down', async () => {
  assert.equal((await call('/%zz')).status, 403);
  assert.equal((await call('/')).status, 200);
});

test('a refused token request explains itself', async () => {
  const reply = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'API key not valid' } }) });
  await assert.rejects(mintToken('x', reply), /API key not valid/);
});
