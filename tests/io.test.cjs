const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { setTimeout: sleep } = require('node:timers/promises');
const test = require('node:test'),
  a = require('node:assert/strict');
const { Listener } = require('../extension/listener');
const { attach, openChat, importPreferences } = require('../extension/extension').test;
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
function workflowStep(root, id, data) {
  const file = session(root, id, data);
  fs.writeFileSync(path.join(root, id, 'session.json'), JSON.stringify({
    title: '内部任务',
    _meta: { kiro: {
      serverSession: { role: 'workflow-step', ownerSessionId: 'sess_main' },
      workflow: { workflowId: 'wf', nodeId: id, type: 'step' },
    } },
  }));
  return file;
}
test('local workflow transcripts are skipped at startup and on changes until explicitly enabled', async (t) => {
  const root = tmp(t), got = [];
  const file = workflowStep(root, 'sess_child', line('history'));
  let enabled = false;
  const l = new Listener(root, (x) => got.push(x), {
    notifyWorkflowSubsessions: () => enabled, titles: () => false,
  });
  t.after(() => l.dispose());
  await l.scan();
  fs.appendFileSync(file, line('skip') + line('fail', { stopReason: 'error' }));
  await l.scan();
  a.equal(l.metrics.bytes, 0);
  a.ok(await l.isChild('sess_child'));
  enabled = true;
  await l.scan();
  a.equal(got.length, 0);
  const data = line('new', { turnId: 'new' });
  fs.appendFileSync(file, data);
  await l.scan();
  enabled = false;
  fs.appendFileSync(file, line('late'));
  await l.scan();
  a.equal(l.metrics.bytes, Buffer.byteLength(data));
  a.deepEqual(got.map((x) => [x.id, x.turnId, x.title]), [['sess_child', 'new', '']]);
});
test('a workflow stamp in the log protects a session with damaged metadata', async (t) => {
  const { root, listener, received } = await fixture(t);
  const stamp = { _meta: { kiro: { workflow: { workflowId: 'wf' } } }, payload: { type: 'turn_start' } };
  const f = session(root, 'sess_step', JSON.stringify(stamp) + '\n' + line('end'));
  fs.writeFileSync(path.join(root, 'sess_step', 'session.json'), '{');
  await listener.scan();
  const bytes = listener.metrics.bytes;
  fs.appendFileSync(f, line('another'));
  await listener.scan();
  a.equal(listener.metrics.bytes, bytes);
  a.equal(received.length, 0);
});
test('parallel workflow steps leave only the main result and follow-up in the UI', async (t) => {
  const { api, popup, sounds, calls } = host(t);
  const l = api.active[0];
  await until(() => l.ready);
  const root = l.root;
  for (let i = 0; i < 40; i++)
    workflowStep(root, 'sess_step_' + i, line('approval', {
      toolCallId: 'q', interactionType: 'tool_approval',
    }, 'pending_interaction') + line('done', { stopReason: i % 2 ? 'error' : 'end_turn' }));
  const first = line('summary', { subSessionId: 'sess_step_0' }, 'sub_agent_complete') +
    line('main', { turnId: 'main' });
  const file = session(root, 'sess_main', first);
  fs.writeFileSync(path.join(root, 'sess_main', 'session.json'), JSON.stringify({
    title: 'Review workflow steps', workflowsEnabled: true, parentSessionId: 'src', createdReason: 'tangent',
  }));
  await l.scan();
  a.equal(l.metrics.bytes, Buffer.byteLength(first));
  a.equal(popup.length, 1);
  popup[0].click();
  await sleep(0);
  a.equal(calls[0][1], 'sess_main');
  fs.appendFileSync(file, line('followup', { turnId: 'followup' }));
  await l.scan();
  a.deepEqual(api.history.map((x) => x.turnId), ['followup', 'main']);
  a.equal(sounds.length, 2);
  a.equal(popup.length, 2);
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
function host(t, settings = {}, remote = false, state = {}) {
  const base = tmp(t),
    ctx = {
      subscriptions: [],
      globalState: {
        get: (k) => state[k],
        update: async (k, x) => {
          state[k] = x;
        },
      },
    },
    logs = [],
    calls = [],
    cmd = {},
    popup = [],
    sounds = [],
    noop = { dispose() {} };
  const notify = (message, ...buttons) =>
    new Promise((resolve) => popup.push({ message, buttons, click: () => resolve(buttons[0]) }));
  let changed, onConfig;
  const set = (key, value) => {
    settings[key] = value;
    onConfig({ affectsConfiguration: (section) =>
      section === 'kiroTurn' || section === 'kiroTurn.' + key });
  };
  const v = {
    env: { remoteName: remote ? 'ssh-remote' : undefined },
    workspace: {
      workspaceFolders: [{ name: 'Audio', uri: { scheme: 'file', fsPath: '/tmp/Audio' } }],
      getConfiguration: () => ({ get: (k, d) => settings[k] ?? d }),
      onDidChangeConfiguration: (fn) => {
        onConfig = fn;
        return noop;
      },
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
      setStatusBarMessage: () => a.fail('Unexpected transient status bar message'),
      showInformationMessage: notify,
      showWarningMessage: notify,
      createOutputChannel: () => ({ ...noop, appendLine: (x) => logs.push(x), show() {} }),
      createStatusBarItem: () => a.fail('Unexpected status bar item'),
    },
  };
  const volumes = [];
  const api = attach(v, ctx, base, { play: (k, volume) => { sounds.push(k); volumes.push(volume); } });
  const dispose = () => ctx.subscriptions.forEach((x) => x.dispose());
  t.after(dispose);
  return { api, v, calls, cmd, popup, sounds, volumes, logs, base, changed, dispose, set };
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
  const s = { hideTitle: true };
  const { api, set, popup, sounds, logs } = host(t, s);
  api.show(item(1));
  a.ok(!popup[0].message.includes('标题'));
  a.ok(!popup[0].message.includes('机密'));
  s.showDetail = true;
  api.show(item(2));
  a.ok(!popup[1].message.includes('机密'));
  a.equal(popup[1].message, '✅ #sess_2 · Audio');
  a.ok(!JSON.stringify(api.history).includes('标题'));
  set('completion', 'silent');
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
  const exposed = pkg.contributes.commands.map((c) => c.command).sort();
  a.deepEqual(exposed, ['kiroTurn.check', 'kiroTurn.hooks', 'kiroTurn.preview', 'kiroTurn.recent']);
  a.deepEqual(Object.keys(cmd).sort(), exposed);
  a.ok(exposed.every((k) => typeof cmd[k] === 'function'));
  a.equal(pkg.publisher + '.' + pkg.name, 'YuanhaoLiu.kiro-turn-notifier');
  const groups = pkg.contributes.configuration;
  a.deepEqual(groups.map((g) => Object.keys(g.properties).length), [5, 2]);
  const props = Object.assign({}, ...groups.map((g) => g.properties));
  a.deepEqual(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, v.default])), {
    'kiroTurn.completion': 'always',
    'kiroTurn.soundStyle': 'bell',
    'kiroTurn.volume': 60,
    'kiroTurn.hideTitle': false,
    'kiroTurn.notifyWorkflowSubsessions': false,
    'kiroTurn.sshSessionDirectories': {},
    'kiroTurn.crewEnabled': false,
  });
  a.equal(props['kiroTurn.notifyWorkflowSubsessions'].scope, 'application');
  a.equal(props['kiroTurn.notifyWorkflowSubsessions'].type, 'boolean');
  a.equal(props['kiroTurn.sshSessionDirectories'].type, 'object');
  a.equal(props['kiroTurn.sshSessionDirectories'].scope, 'machine');
  a.equal(props['kiroTurn.crewEnabled'].type, 'boolean');
  a.equal(props['kiroTurn.crewEnabled'].scope, 'machine');
  a.deepEqual(props['kiroTurn.completion'].enum, ['always', 'background', 'history', 'silent']);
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
  a.equal(popup[0].message, '❓ 音频 sess_Q · Audio');
  a.deepEqual(popup[0].buttons, ['去回答']);
  fs.appendFileSync(
    f,
    line('r', { toolCallId: 'q' }, 'interaction_resolved') +
      line('m', { content: '分析完成。全部通过。', operationType: 'Say' }, 'assistant') +
      line('e'),
  );
  await api.active[0].scan();
  a.equal(popup[1].message, '✅ 音频 sess_Q · Audio');
  a.ok(!popup[1].message.includes('分析完成'));
});
test('live silent mode keeps recent sessions actionable without automatic alerts or a status bar', async (t) => {
  const { api, cmd, calls, popup, sounds, set } = host(t);
  set('completion', 'silent');
  const kinds = ['completed', 'ended', 'approval', 'question', 'failed'];
  kinds.forEach((kind, i) => api.show({ ...item(i), kind }));
  a.equal(api.history.length, kinds.length);
  a.deepEqual(popup, []);
  a.deepEqual(sounds, []);
  await cmd['kiroTurn.recent']();
  a.deepEqual(calls, [['kiroAgent.viewSession', 'sess_0', '标题0']]);
  set('completion', 'history');
  api.show(item(6));
  api.show({ ...item(7), kind: 'question' });
  a.deepEqual(popup.map((x) => x.buttons), [['去回答']]);
  set('completion', 'always');
  api.show(item(8));
  a.deepEqual(sounds, ['bell', 'bell']);
  a.equal(popup.length, 2);
});
test('hide title removes existing history titles immediately and never restores them', (t) => {
  const { api, set } = host(t);
  api.show(item(1));
  a.equal(api.history[0].title, '标题1');
  set('hideTitle', true);
  api.show(item(2));
  set('hideTitle', false);
  api.show(item(3));
  a.deepEqual(api.history.map((x) => x.title), ['标题3', '', '']);
});
test('distinct icons, no redundant event text, one explicit action per popup', async (t) => {
  const { api, popup, cmd, v } = host(t, { notifyWorkflowSubsessions: true });
  for (const [kind, icon, button, extra] of [
    ['completed', '✅', '打开会话'],
    ['approval', '🔐', '查看请求'],
    ['question', '❓', '去回答'],
    ['failed', '⚠️', '查看会话'],
    ['ended', '⏹️', '打开会话'],
    ['ended', '💬', '打开 Crew', { crew: true }],
    ['approval', '⏳', '查看会话', { generic: true }],
  ]) {
    api.show({ ...item(1), kind, ...extra });
    const p = popup.at(-1);
    a.equal(p.message, icon + ' 标题1 · Audio');
    a.deepEqual(p.buttons, [button]);
  }
  for (const kind of ['cancelled', 'subagent']) api.show({ ...item(1), kind });
  a.equal(popup.length, 7);
  let entries;
  v.window.showQuickPick = async (a) => {
    entries = a;
  };
  await cmd['kiroTurn.recent']();
  a.equal(entries.length, 9);
  a.equal(entries[0].label, '🔀 标题1');
  a.equal(entries[1].label, '🚫 标题1');
  for (const x of entries)
    a.doesNotMatch(
      x.description,
      /已完成|待批准|等你回答|本轮结束|已取消|子任务结束|有新回复|等待操作|异常或中止/,
    );
});
test('local VS Code with Kiro and Kiro IDE keep one-click chat, standalone CLI still works', async (t) => {
  for (const app of ['Visual Studio Code', 'Kiro', 'CLI only']) {
    const { v, api, popup, calls } = host(t, { volume: 0 });
    const cli = app === 'CLI only';
    v.env.appName = cli ? 'Visual Studio Code' : app;
    v.extensions = { getExtension: (id) =>
      app === 'Visual Studio Code' && id === 'kiro.kiro-for-vscode' ? {} : undefined };
    v.window.createTerminal = (opts) => ({ show: () => calls.push(opts.shellArgs) });
    api.show(item(42));
    a.deepEqual(popup[0].buttons, [cli ? '用 CLI 恢复' : '打开会话']);
    popup[0].click();
    await new Promise(setImmediate);
    a.deepEqual(calls, [cli ? ['chat', '--resume-id', 'sess_42'] :
      ['kiroAgent.viewSession', 'sess_42', '标题42']]);
  }
});

test('history-only still allows a user to open the selected session or use CLI', async (t) => {
  const { api, popup, v, cmd } = host(t, { completion: 'history' });
  api.show(item(21));
  a.equal(popup.length, 0);
  let args;
  v.window.createTerminal = (options) => ({
    show() {
      args = options.shellArgs;
    },
  });
  v.window.showQuickPick = async (items) => (typeof items[0] === 'string' ? items.at(-1) : items[0]);
  await cmd['kiroTurn.recent']();
  a.deepEqual(args, ['chat', '--resume-id', 'sess_21']);
});
test('volume zero keeps popups and preview silent without a separate sound setting', (t) => {
  const { api, cmd, sounds, popup, set } = host(t, { volume: 0 });
  api.show(item(1));
  void cmd['kiroTurn.preview']();
  a.equal(popup.length, 2);
  a.deepEqual(sounds, []);
  set('volume', 60);
  api.show(item(2));
  a.deepEqual(sounds, ['bell']);
});
test('test notification rings by default and does not add history', async (t) => {
  const { api, cmd, sounds } = host(t);
  void cmd['kiroTurn.preview']();
  a.deepEqual(sounds, ['bell']);
  a.equal(api.history.length, 0);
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

function migrationHost() {
  const data = new Map(),
    state = { get: (k) => data.get(k), update: async (k, v) => data.set(k, v) };
  const make = (values) => ({
    ConfigurationTarget: { Global: 1 },
    workspace: {
      getConfiguration: () => ({
        inspect: (k) => ({ globalValue: values[k] }),
        update: async (k, v, target) => {
          a.equal(target, 1);
          values[k] = v;
        },
      }),
    },
  });
  return { data, migrate: (values) => importPreferences(make(values), { globalState: state }) };
}
test('import only explicit previous preferences, preserve newer choices and allow reset', async () => {
  const { data, migrate } = migrationHost();
  const values = {
    showTitle: false,
    backgroundOnly: true,
    crewPort: 7777,
    crewHome: '../bad',
    completion: 'always',
  };
  await migrate(values);
  a.equal(values.hideTitle, true);
  a.equal(values.completion, 'always');
  a.deepEqual(data.get('kiroTurn.crew'), { port: 7777 });
  delete values.hideTitle;
  await migrate(values);
  a.equal(values.hideTitle, undefined);
  data.clear();
  const fresh = {};
  await migrate(fresh);
  a.deepEqual(fresh, {});
  data.clear();
  const quiet = { 'completed.level': 'off', hideTitle: false, showTitle: false };
  await migrate(quiet);
  a.equal(quiet.completion, 'history');
  a.equal(quiet.hideTitle, false);
});
test('legacy sound=false maps to zero even after earlier imports, then respects later volume changes', async (t) => {
  for (const prefs of [{ sound: false }, { sound: false, volume: 72 }]) {
    const { data, migrate } = migrationHost();
    data.set('kiroTurn.importedA', true);
    await migrate(prefs);
    a.equal(prefs.volume, 0);
    const { api, sounds, volumes } = host(t, prefs);
    api.show(item(1));
    a.deepEqual(sounds, []);
    prefs.volume = 32;
    await migrate(prefs);
    api.show(item(2));
    a.deepEqual(volumes, [32]);
    delete prefs.volume;
    await migrate(prefs);
    a.equal(prefs.volume, undefined);
  }
});
test('upgrading with sound enabled or unset keeps the chosen volume', async () => {
  for (const prefs of [{ volume: 40 }, { sound: true, volume: 23 }, { sound: true, volume: 0 }]) {
    const original = prefs.volume;
    await migrationHost().migrate(prefs);
    a.equal(prefs.volume, original);
  }
});
test('native Crew toggle reuses saved directory and port and stops listening when disabled', async (t) => {
  const { CrewListener } = require('../extension/crew');
  const listeners = [];
  t.mock.method(CrewListener.prototype, 'start', function () { listeners.push(this); });
  const saved = { port: 5222, home: tmp(t) };
  const { v, api, popup, set } = host(t, {}, false, { 'kiroTurn.crew': saved });
  a.equal(listeners.length, 0);
  const opened = [];
  v.Uri = { parse: (url) => url };
  v.env.openExternal = async (url) => { opened.push(url); return true; };
  set('crewEnabled', true);
  a.equal(listeners.length, 1);
  const [crew] = listeners;
  a.equal(crew.root, path.join(saved.home, 'sessions'));
  api.show(item(1));
  const reply = { ...item(2), id: 'chat-1-234', crew: true, kind: 'ended' };
  v.window.state.active = false;
  crew.send(reply);
  a.equal(popup.length, 1);
  v.window.state.active = true;
  crew.send(reply);
  popup.at(-1).click();
  await new Promise(setImmediate);
  a.deepEqual(opened, ['http://localhost:5222/chat?sid=chat-1-234']);
  set('crewEnabled', false);
  a.equal(crew.stopped, true);
  crew.send(reply);
  a.equal(popup.length, 2);
  a.deepEqual(api.history.map((x) => x.id), ['sess_1']);
});

test('live volume changes apply to notifications and preview without reload', async (t) => {
  const prefs = {};
  const { api, cmd, popup, volumes } = host(t, prefs);
  api.show(item(1));
  prefs.volume = 25;
  api.show(item(2));
  prefs.volume = 0;
  api.show(item(3));
  void cmd['kiroTurn.preview']();
  a.deepEqual(volumes, [60, 25]);
  a.equal(popup.length, 4);
  prefs.volume = 100;
  void cmd['kiroTurn.preview']();
  a.deepEqual(volumes, [60, 25, 100]);
});

test('style changes affect notifications and diagnostic preview immediately', async (t) => {
  const settings = {};
  const { api, cmd, sounds, volumes } = host(t, settings);
  api.show(item(1));
  settings.soundStyle = 'soft';
  api.show(item(2));
  settings.soundStyle = 'digital';
  settings.volume = 25;
  void cmd['kiroTurn.preview']();
  settings.soundStyle = 'chime';
  api.show(item(3));
  settings.soundStyle = '../not-a-sound';
  void cmd['kiroTurn.preview']();
  a.deepEqual(sounds, ['bell', 'soft', 'digital', 'chime', 'bell']);
  a.deepEqual(volumes, [60, 60, 25, 25, 25]);
});
