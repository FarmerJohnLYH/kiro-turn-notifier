// Synthetic benchmark. No Kiro profile or real conversations are accessed.
const { Listener } = require('../extension/listener');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kiro-bench-'));
const file = (i) => path.join(root, 'sess_' + i, 'messages.jsonl');
const end = (id) => JSON.stringify({ id, payload: { type: 'turn_end', stopReason: 'end_turn' } }) + '\n';
const log =
  JSON.stringify({ id: 'prev', payload: { type: 'assistant', content: 'x'.repeat(1024) } }) + '\n';
const content = log.repeat(124) + end('history');
const items = [];
const l = new Listener(root, (e) => items.push({ ...e, when: performance.now() }), { interval: 60000 });
const elapsed = (t) => Math.round((performance.now() - t) * 10) / 10;
async function wait(fn) {
  const t = performance.now();
  while (!fn()) {
    if (elapsed(t) > 12000) throw Error('timeout');
    await sleep(5);
  }
}
async function main() {
  for (let i = 0; i < 1000; i++) {
    fs.mkdirSync(path.dirname(file(i)));
    fs.writeFileSync(file(i), content);
  }
  let t = performance.now();
  l.start();
  await wait(() => l.ready);
  const result = {
    node: process.version,
    files: 1000,
    totalBytes: 1000 * Buffer.byteLength(content),
    startupMs: elapsed(t),
    startupBytes: l.metrics.bytes,
    replayed: items.length,
    watches: l.watches.size,
  };
  let bytes = l.metrics.bytes;
  t = performance.now();
  for (let i = 0; i < 5; i++) await l.scan();
  result.idle5ScanMs = elapsed(t);
  result.idle5Bytes = l.metrics.bytes - bytes;
  const hot = [...l.watches.keys()].filter(Boolean).slice(0, 32);
  const deltas = [];
  for (let i = 0; i < 10; i++) {
    t = performance.now();
    const before = l.metrics.stats;
    fs.appendFileSync(path.join(root, hot[0], 'messages.jsonl'), end('turn' + i));
    await wait(() => items.length >= i + 1);
    deltas.push(Math.round(items[i].when - t));
    result.statsSingle = l.metrics.stats - before;
  }
  result.detectMs = deltas;
  t = performance.now();
  for (const id of hot) fs.appendFileSync(path.join(root, id, 'messages.jsonl'), end('parallel'));
  await wait(() => items.length >= 10 + hot.length);
  result.parallel32Ms = elapsed(t);
  result.parallelSessions = new Set(items.slice(10).map((x) => x.id)).size;
  result.errors = l.metrics.errors;
  result.total = items.length;
  if (result.replayed || result.total !== 42 || result.parallelSessions !== 32 || result.errors)
    throw Error('unexpected event count');
  console.log(JSON.stringify(result, null, 2));
}
main().finally(() => {
  l.dispose();
  fs.rmSync(root, { recursive: true, force: true });
});
