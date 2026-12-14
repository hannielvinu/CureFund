// The model relay asks again when a provider closes an answer before the model finished (no finish_reason).
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { AddressInfo } from 'node:net';

const root = path.resolve(__dirname, '..', '..');
const chunk = (delta: object, finish: string | null) =>
  `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

async function withRelay(cutFirst: number, run: (url: string, calls: () => number) => Promise<void>) {
  let calls = 0;
  const fake = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(chunk({ role: 'assistant', content: 'Hello' }, null));
      if (calls <= cutFirst) { res.end(); return; } // the provider hangs up early
      res.write(chunk({}, 'stop'));
      res.end('data: [DONE]\n\n');
    });
  }).listen(0, '127.0.0.1');
  await new Promise(r => fake.once('listening', r));
  const port = 18000 + Math.floor(Math.random() * 2000);
  const relay = spawn(process.execPath, [path.join(root, 'scripts', 'model-relay.mjs')], {
    env: { ...process.env, CUREFUND_RELAY_PORT: String(port), CUREFUND_RELAY_TEST_UPSTREAM: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    relay.stdout!.on('data', d => { if (String(d).includes('model relay on')) resolve(); });
    relay.once('exit', c => reject(new Error(`relay exited ${c}`)));
  });
  try { await run(`http://127.0.0.1:${port}/test/v1/chat/completions`, () => calls); }
  finally { relay.kill(); fake.close(); }
}

const ask = (url: string) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'm', stream: true, messages: [{ role: 'user', content: 'hi' }] }) });

test('relay asks again when the answer ends without a finish_reason', async () => {
  await withRelay(1, async (url, calls) => {
    const r = await ask(url);
    const text = await r.text();
    assert.equal(r.status, 200);
    assert.match(text, /"finish_reason":"stop"/);
    assert.equal(calls(), 2);
  });
});

test('relay gives up after its retry cap and passes the last answer on', async () => {
  await withRelay(99, async (url, calls) => {
    const r = await ask(url);
    assert.equal(r.status, 200);
    assert.doesNotMatch(await r.text(), /"finish_reason":"stop"/);
    assert.equal(calls(), 3); // first try + 2 retries, never a loop
  });
});
