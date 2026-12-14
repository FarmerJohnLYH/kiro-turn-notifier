const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { setTimeout: sleep } = require('node:timers/promises');
const test = require('node:test'),
  a = require('node:assert/strict');
const { Listener } = require('../extension/listener');
const { attach, openChat } = require('../extension/extension').test;
const { rootKey } = require('../extension/events');
const line = (id, extra = {}, type = 'turn_end') =>
  JSON.stringify({ id, payload: { type, stopReason: 'end_turn', ...extra } }) + '\n';
function tmp(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kiro-t-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}
function session(root, id = 'sess_x', data = '') {
  const d = path.join(root, id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'session.json'), JSON.stringify({ title: '音频 ' + id }));
  const f = path.join(d, 'messages.jsonl');
  fs.writeFileSync(f, data);
  return f;
}
async function fixture(t, initial = '', opts = {}) {
  const root = tmp(t),
    file = session(root, 'sess_x', initial),
    received = [];
  const listener = new Listener(root, (e) => received.push(e), opts);
  t.after(() => listener.dispose());
  await listener.scan();
  return { root, file, received, listener };
}
async function until(fn) {
  for (let i = 0; i < 150 && !fn(); i++) await sleep(30);
  a.ok(fn(), 'timed out');
}
test('activation ignores history, new session observed once', async (t) => {
  const { root, received, listener } = await fixture(t, line('old'));
  session(root, 'sess_new', line('fresh'));
  await listener.scan();
  await listener.scan();
  a.deepEqual(
    received.map((e) => e.id),
    ['sess_new'],
  );
});
test('file replaced atomically with one new event', async (t) => {
  const { file, received, listener } = await fixture(t, line('old'));
  fs.writeFileSync(file + '.new', line('old') + line('fresh'));
  fs.renameSync(file + '.new', file);
  await listener.scan();
  a.equal(received.length, 1);
});
test('truncate and rewrite', async (t) => {
  const { file, received, listener } = await fixture(t, line('long-previous-event-identifier'));
  fs.writeFileSync(file, line('x'));
  await listener.scan();
  a.equal(received.length, 1);
});
test('large burst 1.2 MiB between two completions', async (t) => {
  const { file, received, listener } = await fixture(t);
  fs.appendFileSync(
    file,
    line('x') + line('msg', { content: 'a'.repeat(1200000) }, 'assistant') + line('y'),
  );
  await listener.scan();
  a.equal(received.length, 2);
});
test('skip oversized single line and resume', async (t) => {
  const { file, received, listener } = await fixture(t);
  fs.appendFileSync(file, line('x') + 'Z'.repeat(3000000) + '\n' + line('y'));
  await listener.scan();
  a.equal(received.length, 2);
});
test('unreadable metadata falls back to ID', async (t) => {
  const { file, received, listener } = await fixture(t);
  fs.writeFileSync(path.join(path.dirname(file), 'session.json'), '{');
  fs.appendFileSync(file, line('z'));
  await listener.scan();
  a.equal(received[0].title, '');
});
test('duplicate end coalesced across rescans', async (t) => {
  const { file, received, listener } = await fixture(t);
  for (let i = 0; i < 4; i++) {
    fs.appendFileSync(file, line('same'));
    await listener.scan();
  }
  a.equal(received.length, 1);
});
test('resolved and repeated pending on different scans', async (t) => {
  const { file, received, listener } = await fixture(t);
  const data = { interactionType: 'user_input', question: 'choice?', toolCallId: 't' };
  for (const row of [
    line('a', data, 'pending_interaction'),
    line('b', data, 'pending_interaction'),
    line('c', data, 'interaction_resolved'),
    line('d'),
  ]) {
    fs.appendFileSync(file, row);
    await listener.scan();
  }
  a.deepEqual(
    received.map((x) => x.kind),
    ['question', 'completed'],
  );
});
test('fallback scan covers missing root at startup', async (t) => {
  const root = path.join(tmp(t), 'empty'),
    received = [],
    l = new Listener(root, (x) => received.push(x), { interval: 150 });
  t.after(() => l.dispose());
  l.start();
  await until(() => l.ready);
  session(root, 'sess_fresh', line('new'));
  await until(() => received.length === 1);
});
test('actual filesystem monitor without scheduled polling', async (t) => {
  const root = tmp(t),
    f = session(root),
    seen = [],
    l = new Listener(root, (e) => seen.push(e), { interval: 60000 });
  t.after(() => l.dispose());
  l.start();
  await until(() => l.ready);
  fs.appendFileSync(f, line('live'));
  await until(() => seen.length === 1);
  l.dispose();
  fs.appendFileSync(f, line('late'));
  await sleep(240);
  a.equal(seen.length, 1);
});
test('same event ID across 120 concurrent sessions, only in main logs', async (t) => {
  const { root, received, listener } = await fixture(t);
  for (let i = 0; i < 120; i++) session(root, 'sess_' + i, line('same') + line('same'));
  session(path.join(root, 'sess_x', 'sub-executions'), 'sess_nested', line('not-main'));
  await listener.scan();
  a.equal(received.length, 120);
  a.equal(new Set(received.map((e) => e.id)).size, 120);
});
test('unchanged files cause no transcript rereads', async (t) => {
  const { listener } = await fixture(t, line('one'));
  const bytes = listener.metrics.bytes;
  for (let i = 0; i < 10; i++) await listener.scan();
  a.equal(bytes, listener.metrics.bytes);
});
test('ignore symlinks to other sessions', async (t) => {
  const { root, file, listener, received } = await fixture(t);
  fs.mkdirSync(path.join(root, 'bad'));
  try {
    fs.symlinkSync(path.dirname(file), path.join(root, 'alias'), 'dir');
    fs.symlinkSync(file, path.join(root, 'bad', 'messages.jsonl'), 'file');
  } catch (e) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(e.code))
      return t.skip('Windows denied symlink creation');
    throw e;
  }
  fs.appendFileSync(file, line('one'));
  await listener.scan();
  a.equal(received.length, 1);
});
function host(t, settings = {}, remote = false) {
  const base = tmp(t),
    ctx = { subscriptions: [] },
    logs = [],
    calls = [],
    cmd = {},
    popup = [],
    sounds = [],
    noop = { dispose() {} };
  const notify = (message, button) =>
    new Promise((resolve) => popup.push({ message, click: () => resolve(button) }));
  let changed;
  const v = {
    env: { remoteName: remote ? 'ssh-remote' : undefined },
    StatusBarAlignment: { Right: 2 },
    workspace: {
      workspaceFolders: [{ name: 'Audio', uri: { scheme: 'file', fsPath: '/tmp/Audio' } }],
      getConfiguration: () => ({ get: (k, d) => settings[k] ?? d }),
      onDidChangeConfiguration: () => noop,
      onDidChangeWorkspaceFolders: (f) => {
        changed = f;
        return noop;
      },
    },
    commands: {
      registerCommand: (k, f) => {
        cmd[k] = f;
        return noop;
      },
      executeCommand: async (...args) => calls.push(args),
      getCommands: async () => ['kiroAgent.viewSession'],
    },
    window: {
      state: { focused: true },
      showQuickPick: async (arr) => (typeof arr[0] === 'string' ? arr[0] : arr.at(-1)),
      setStatusBarMessage() {},
      showInformationMessage: notify,
      showWarningMessage: notify,
      createOutputChannel: () => ({ ...noop, appendLine: (x) => logs.push(x), show() {} }),
      createStatusBarItem: () => ({ ...noop, show() {}, hide() {} }),
    },
  };
  const api = attach(v, ctx, base, { play: (k) => sounds.push(k) });
  const dispose = () => ctx.subscriptions.forEach((x) => x.dispose());
  t.after(dispose);
  return { api, v, calls, cmd, popup, sounds, logs, base, changed, dispose };
}
const item = (i) => ({
  project: 'Audio',
  title: '标题' + i,
  id: 'sess_' + i,
  at: Date.now(),
  kind: 'completed',
  detail: '机密内容',
});
test('real files through host mock, reverse click, keep full IDs when suffix identical', async (t) => {
  const { api, base, calls, popup } = host(t);
  await until(() => api.active[0].ready);
  for (const id of ['sess_X123456', 'sess_Y123456'])
    session(path.join(base, rootKey(['/tmp/Audio'])), id, line(id));
  await api.active[0].scan();
  a.equal(popup.length, 2);
  for (const p of popup.reverse()) {
    p.click();
    await sleep(0);
    a.equal(calls.at(-1)[0], 'kiroAgent.viewSession');
    a.ok(p.message.includes(calls.at(-1)[1]));
  }
  a.notEqual(calls[0][1], calls[1][1]);
});
test('history limited to 50 entries; dismissed popup can open via picker', async (t) => {
  const { api, cmd, calls } = host(t);
  for (let i = 0; i < 62; i++) api.show(item(i));
  a.equal(api.history.length, 50);
  await cmd['kiroTurn.recent']();
  a.equal(calls[0][1], 'sess_12');
});
test('settings, sound routing, muted history and metadata-only logs', async (t) => {
  const s = { 'completed.level': 'both', showTitle: false };
  const { api, cmd, popup, sounds, logs } = host(t, s);
  api.show(item(1));
  a.ok(!popup[0].message.includes('标题'));
  a.ok(!popup[0].message.includes('机密'));
  s.showDetail = true;
  api.show(item(2));
  a.ok(popup[1].message.includes('机密'));
  cmd['kiroTurn.toggle']();
  api.show(item(3));
  a.equal(sounds.length, 2);
  a.equal(popup.length, 2);
  a.equal(api.history.length, 3);
  a.ok(!JSON.stringify(api.history).includes('机密'));
  a.ok(!logs.join().includes('标题') && !logs.join().includes('机密'));
});
test('do not open stale notifications after folder change or disposal', async (t) => {
  const { api, changed, dispose, popup, calls } = host(t);
  api.show(item(1));
  changed();
  popup[0].click();
  await sleep(0);
  api.show(item(2));
  dispose();
  popup.at(-1).click();
  await sleep(0);
  a.equal(calls.length, 0);
});
test('mismatched remote name with local URI and no-folder windows stay quiet', (t) => {
  const { v, changed, api } = host(t, {}, true);
  a.equal(api.active.length, 0);
  v.env.remoteName = undefined;
  v.workspace.workspaceFolders = [];
  changed();
  a.equal(api.active.length, 0);
});
test('unsupported main command falls back to sessions.switch', async () => {
  const calls = [];
  a.ok(
    await openChat(
      {
        commands: {
          executeCommand: async (...args) => {
            calls.push(args);
            if (calls.length === 1) throw Error();
          },
        },
      },
      item(3),
    ),
  );
  a.deepEqual(calls[1], ['kiroAgent.sessions.switch', 'sess_3', undefined, 'local']);
});
test('both commands decline and warning is shown', async () => {
  let count = 0;
  a.equal(
    await openChat(
      {
        commands: { executeCommand: async () => ({ accepted: false }) },
        window: { showWarningMessage: () => count++ },
      },
      item(4),
    ),
    false,
  );
  a.equal(count, 1);
});
test('preview offers recent event, without adding to history', async (t) => {
  const { api, popup, cmd, calls } = host(t);
  void cmd['kiroTurn.preview']();
  a.ok(popup[0].message.includes('尚无新事件'));
  api.show(item(7));
  const testClick = cmd['kiroTurn.preview']();
  popup.at(-1).click();
  await testClick;
  a.equal(calls[0][1], 'sess_7');
  a.equal(api.history.length, 1);
});
test('suppress stale imported logs, allow new events', async (t) => {
  const { root, listener, received } = await fixture(t);
  const old =
    JSON.stringify({ id: 'old', timestamp: '2022-01-01T00:00:00Z', payload: { type: 'turn_end' } }) +
    '\n';
  session(root, 'sess_import', old + line('new'));
  await listener.scan();
  a.equal(received.length, 1);
});
test('title collection can be disabled', async (t) => {
  const { file, listener, received } = await fixture(t, '', { titles: () => false });
  fs.appendFileSync(file, line('end'));
  await listener.scan();
  a.equal(received[0].title, '');
});
test('8 MiB read budget yields without losing later turns', async (t) => {
  const { file, listener, received } = await fixture(t);
  const msg = line('m', { content: 'x'.repeat(1024 * 64) }, 'assistant');
  fs.appendFileSync(file, line('first') + msg.repeat(140) + line('final'));
  await listener.scan();
  await until(() => received.length === 2);
  a.equal(received.length, 2);
});
test('cross-turn duplicates, invalid rows and arbitrary write boundaries, 500 turns', async (t) => {
  const { file, listener, received } = await fixture(t);
  let seed = 181;
  const data = Buffer.from(
    Array.from({ length: 500 }, (_, i) => {
      const row = line('k' + i, { turnId: 't' + i });
      return (
        'x\n' +
        line('s' + i, { turnId: 't' + i }, 'turn_start') +
        line('m' + i, { content: '测试🎧' }, 'assistant') +
        row +
        row
      );
    }).join(''),
  );
  let pos = 0;
  while (pos < data.length) {
    seed = (seed * 16807) % 2147483647;
    const next = pos + 1 + (seed % 4096);
    fs.appendFileSync(file, data.subarray(pos, next));
    await listener.scan();
    pos = next;
  }
  a.equal(received.length, 500);
});
test('config manifest and runtime command names agree', (t) => {
  const { cmd } = host(t);
  const pkg = require('../extension/package.json');
  a.deepEqual(Object.keys(cmd).sort(), pkg.contributes.commands.map((c) => c.command).sort());
  a.equal(pkg.publisher + '.' + pkg.name, 'local-preview.kiro-turn-notifier');
  a.equal(pkg.contributes.configuration.properties['kiroTurn.showDetail'].default, false);
});
test('busy scan coalesces changes, no overlapping duplicate reads', async (t) => {
  const { file, listener, received } = await fixture(t);
  fs.appendFileSync(file, line('a'));
  await Promise.all(Array.from({ length: 15 }, () => listener.scan()));
  fs.appendFileSync(file, line('b'));
  await until(() => received.length === 2);
  a.equal(received.length, 2);
});
test('full path through active host with turn metadata and pending question', async (t) => {
  const { base, api, popup } = host(t, { showDetail: true });
  await until(() => api.active[0].ready);
  const f = session(
    path.join(base, rootKey(['/tmp/Audio'])),
    'sess_Q',
    line(
      'p',
      { toolCallId: 'q', interactionType: 'user_input', question: '下一步？' },
      'pending_interaction',
    ),
  );
  await api.active[0].scan();
  a.match(popup[0].message, /等你回答.*下一步/);
  fs.appendFileSync(
    f,
    line('r', { toolCallId: 'q' }, 'interaction_resolved') +
      line('m', { content: '分析完成。全部通过。', operationType: 'Say' }, 'assistant') +
      line('e'),
  );
  await api.active[0].scan();
  a.match(popup[1].message, /已完成.*全部通过/);
  a.ok(!popup[1].message.includes('分析完成'));
});
test('status menu opens extension settings and previews configured sound', async (t) => {
  const { cmd, v, sounds, calls } = host(t, { 'completed.sound': 'prompt' });
  await cmd['kiroTurn.menu']();
  a.deepEqual(calls[0], ['workbench.action.openSettings', '@ext:local-preview.kiro-turn-notifier']);
  v.window.showQuickPick = async (opts) => opts.find((x) => x.label.includes('试听'));
  await cmd['kiroTurn.menu']();
  a.deepEqual(sounds, ['prompt']);
});
test('diagnostics reflect installed commands, no conversation text', async (t) => {
  const { cmd, api, popup, logs } = host(t);
  await until(() => api.active[0].ready);
  const done = cmd['kiroTurn.check']();
  await until(() => popup.length === 1);
  a.match(popup[0].message, /kiroAgent.viewSession/);
  popup[0].click();
  await done;
  a.ok(logs.some((x) => x.includes('scans')));
});
test('deleted sessions release watches', async (t) => {
  const root = tmp(t),
    f = session(root),
    l = new Listener(root, () => {});
  t.after(() => l.dispose());
  l.start();
  await until(() => l.ready);
  fs.rmSync(path.dirname(f), { recursive: true, force: true });
  await l.scan();
  a.equal(l.files.size, 0);
  a.ok(!l.watches.has('sess_x'));
});
test('window without remote support offers diagnostic instead of a fake session', async (t) => {
  const { cmd, popup } = host(t, {}, true);
  const done = cmd['kiroTurn.preview']();
  popup[0].click();
  await until(() => popup.length === 2);
  a.match(popup[1].message, /远程/);
  popup[1].click();
  await done;
});
test('bad workspace path isolated to error metric', async (t) => {
  const base = tmp(t),
    file = path.join(base, 'plain');
  fs.writeFileSync(file, 'x');
  const l = new Listener(file, () => {});
  await l.scan();
  a.equal(l.metrics.errors, 1);
  l.dispose();
});
test('session watch limit for 160 folders and recovery when cold session changes', async (t) => {
  const root = tmp(t),
    seen = [];
  for (let i = 0; i < 160; i++) session(root, 'sess_' + i);
  const l = new Listener(root, (x) => seen.push(x));
  t.after(() => l.dispose());
  l.start();
  await until(() => l.ready);
  a.ok(l.watches.size <= 97);
  const cold = [...l.files.keys()].find((id) => !l.watches.has(id));
  const file = path.join(root, cold, 'messages.jsonl');
  fs.appendFileSync(file, line('x'));
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(file, future, future);
  await l.scan();
  a.equal(seen[0].id, cold);
  a.ok(l.watches.has(cold));
});
