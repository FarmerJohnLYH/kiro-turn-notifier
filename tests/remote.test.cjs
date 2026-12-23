'use strict';
const test = require('node:test'),
  a = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  cp = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { RemoteListener, sshWindow, remoteUri, validatePath } = require('../extension/remote');
const { configure, Signals, Merge, definition, digest } = require('../extension/hooks');
const { CrewListener, crewLink } = require('../extension/crew');
const { rootKey } = require('../extension/events');
const { attach, openChat } = require('../extension/extension').test;
const uri = (p, authority = 'ssh-remote+dev') => ({
  path: p,
  authority,
  scheme: 'vscode-remote',
  with(opt) {
    return { ...this, ...opt };
  },
});
const joinPath = (u, ...parts) => u.with({ path: path.posix.join(u.path, ...parts) });
const err = (code = 'FileNotFound') => Object.assign(new Error(code), { code });
function mock() {
  const data = new Map(),
    watchers = [];
  const file = (u) => {
    if (!data.has(u.path)) throw err();
    return data.get(u.path);
  };
  let clock = 0;
  function put(u, s) {
    data.set(u.path, {
      type: s == null ? 2 : 1,
      mtime: ++clock,
      size: s == null ? 0 : Buffer.byteLength(s),
      s,
    });
  }
  const api = {
    stat: async (u) => file(u),
    readFile: async (u) => Buffer.from(file(u).s),
    readDirectory: async (u) => {
      file(u);
      return [...data]
        .filter(([p]) => path.posix.dirname(p) === u.path)
        .map(([p, x]) => [path.posix.basename(p), x.type]);
    },
    writeFile: async (u, b) => put(u, b.toString()),
    createDirectory: async (u) => put(u),
    rename: async (x, y) => {
      a.ok(!data.has(y.path));
      put(y, file(x).s);
      data.delete(x.path);
    },
    delete: async (u) => data.delete(u.path),
  };
  const noop = { dispose() {} };
  const v = {
    env: { remoteName: 'ssh-remote' },
    Uri: { joinPath },
    FileType: { File: 1, Directory: 2 },
    RelativePattern: class {},
    workspace: {
      isTrusted: true,
      fs: api,
      createFileSystemWatcher() {
        const w = {
          dispose() {
            w.dead = true;
          },
          onDidCreate(f) {
            w.create = f;
            return noop;
          },
          onDidChange(f) {
            w.change = f;
            return noop;
          },
          onDidDelete() {
            return noop;
          },
        };
        watchers.push(w);
        return w;
      },
    },
  };
  const folder = uri('/home/dev/Work');
  const target = sshWindow(v, [{ uri: folder }]);
  const root = remoteUri(target, target.auto),
    dir = joinPath(root, 'sess_A'),
    log = joinPath(dir, 'messages.jsonl'),
    meta = joinPath(dir, 'session.json');
  put(root);
  put(dir);
  put(log, '');
  put(meta, '{"title":"会话"}');
  const got = [];
  const r = new RemoteListener(v, root, (e) => got.push(e), { timeout: 40, settle: 5 });
  return { v, api, put, data, watchers, folder, target, root, dir, log, meta, got, r };
}
function end(id) {
  return (
    JSON.stringify({ id, payload: { type: 'turn_end', turnId: id, stopReason: 'end_turn' } }) + '\n'
  );
}
test('remote URI keeps Unix case and scopes paths by SSH authority', () => {
  const { v, folder, target, root } = mock();
  a.equal(target.key, rootKey(['/home/dev/Work'], false));
  a.notEqual(target.key, rootKey(['/home/dev/work'], false));
  a.equal(root.path, '/home/dev/.kiro/sessions/' + target.key);
  for (const host of ['kiro-ssh+dev', 'ssh-remote+other', 'ssh+ubuntu', 'zygos+local']) {
    const other = uri('/opt/Work', host);
    const x = sshWindow(v, [{ uri: other }]);
    a.ok(x);
    a.notEqual(x.store, target.store);
    a.equal(x.auto, undefined);
    a.equal(remoteUri(x, '/srv/kiro').authority, host);
    a.equal(sshWindow(v, [{ uri: folder }, { uri: other }]), undefined);
  }
  for (const bad of ['/', '../x', '~/test', '/root/../etc', '/tmp\nx']) a.ok(validatePath(bad));
  a.equal(sshWindow({ env: { remoteName: 'wsl' } }, [{ uri: uri('/opt', 'wsl+ubuntu') }]), undefined);
});
test('polling recovers split UTF-8, ignores history and replays no duplicates', async () => {
  const { r, put, log, got } = mock();
  const old = end('old'),
    bytes = Buffer.from(old + end('测试a'));
  put(log, old);
  await r.scan();
  a.equal(r.metrics.bytes, 0);
  put(log, bytes.subarray(0, Buffer.byteLength(old) + 9));
  await r.scan();
  a.equal(got.length, 0);
  put(log, bytes);
  await r.scan();
  await r.scan();
  a.equal(got.length, 1);
  a.equal(got[0].title, '会话');
  a.ok(got[0].ssh);
  put(log, end('old'));
  await r.scan();
  a.equal(got.length, 1);
});
test('SSH survives permission loss and hanging provider, preserving offsets', async () => {
  const { r, api, put, log, got } = mock();
  await r.scan();
  const read = api.readDirectory;
  api.readDirectory = async () => {
    throw err('NoPermissions');
  };
  await r.scan();
  a.match(r.info, /无权/);
  api.readDirectory = () => new Promise(() => {});
  await r.scan();
  a.ok(r.offline);
  put(log, end('new'));
  api.readDirectory = read;
  await r.scan();
  a.ok(!r.offline);
  a.equal(got.length, 1);
});
test('events from other hosts ignored and watcher disposed', async () => {
  const { r, put, watchers, log, got } = mock();
  await r.scan();
  r.watch();
  put(log, end('1'));
  watchers[0].change(log.with({ authority: 'ssh-remote+other' }));
  await sleep(15);
  a.equal(got.length, 0);
  watchers[0].change(log);
  watchers[0].change(log);
  await sleep(30);
  a.equal(got.length, 1);
  r.dispose();
  a.ok(watchers[0].dead);
});
test('stop during remote read prevents stale notification', async () => {
  const { r, put, api, log, got } = mock();
  await r.scan();
  put(log, end('a'));
  api.readFile = async () => {
    r.dispose();
    return Buffer.from(end('a'));
  };
  await r.scan();
  a.equal(got.length, 0);
});
test('big logs follow status only and skip raw transcript', async () => {
  const { r, put, meta, api, log, got } = mock();
  r.options.maxMiB = () => 0.25;
  put(log, 'X'.repeat(300000));
  const read = api.readFile;
  api.readFile = async (u) => {
    a.notEqual(u.path, log.path);
    return read(u);
  };
  for (const status of ['in_progress', 'waiting_on_user', 'in_progress', 'completed', 'completed']) {
    put(meta, JSON.stringify({ status }));
    await r.scan();
  }
  a.deepEqual(
    got.map((x) => x.kind),
    ['approval', 'completed'],
  );
  a.ok(got[0].generic);
  a.ok(r.metrics.bytes < 1000);
});
test('SSH skips workflow transcripts even with titles hidden, preserving user branches', async () => {
  const { r, root, api, put, meta, log, got } = mock();
  r.options.titles = () => false;
  const reads = [];
  const read = api.readFile;
  api.readFile = async (u) => {
    if (u.path.endsWith('/messages.jsonl')) reads.push(u.path);
    return read(u);
  };
  put(meta, JSON.stringify({
    parentSessionId: 'origin', createdReason: 'rewind', workflowsEnabled: true,
  }));
  await r.scan();
  const children = [
    { _meta: { kiro: { workflow: { workflowId: 'wf', type: 'step' } } } },
    { _meta: { kiro: { serverSession: { role: 'workflow-step' } } } },
    { _meta: { kiro: { serverSession: { role: 'subagent' } } } },
    { createdReason: 'subagent' },
  ];
  for (const [i, child] of children.entries()) {
    const dir = joinPath(root, 'sess_child' + i);
    put(dir);
    put(joinPath(dir, 'session.json'), JSON.stringify(child));
    put(joinPath(dir, 'messages.jsonl'), end('child' + i));
  }
  put(log, end('main'));
  await r.scan();
  await r.scan();
  a.deepEqual(reads, [log.path]);
  a.deepEqual(got.map((x) => [x.id, x.title]), [['sess_A', '']]);
});
test('SSH large-log status changes respect the workflow opt-in', async () => {
  const { r, put, meta, log, got } = mock();
  r.options.maxMiB = () => 0.25;
  put(log, 'X'.repeat(300000));
  const change = async (status) => {
    put(meta, JSON.stringify({ status, _meta: { kiro: { workflow: { workflowId: 'wf' } } } }));
    await r.scan();
  };
  await change('in_progress');
  await change('waiting_on_user');
  await change('failed');
  a.equal(got.length, 0);
  r.options.notifyWorkflowSubsessions = () => true;
  await change('in_progress');
  await change('completed');
  a.deepEqual(got.map((x) => x.kind), ['completed']);
});
test('missing dir later appears, polling with no watcher still delivers', async () => {
  const { r, root, data, put, log, got, v } = mock();
  data.delete(root.path);
  delete v.workspace.createFileSystemWatcher;
  await r.scan();
  a.ok(r.ready);
  put(root);
  put(log, end('b'));
  await r.scan();
  a.equal(got.length, 1);
});
const SWITCH = 'kiroAgent.sessions.switch', VIEW = 'kiroAgent.viewSession',
  FOCUS = 'kiroAgent.chatView.focus';

test('SSH sends only a full ID across hosts, never a null window ID or a cloud source', async () => {
  const calls = [];
  const v = { commands: { executeCommand: async (...args) => {
    calls.push(JSON.parse(JSON.stringify(args)));
    return { accepted: true, sessionId: args[1] };
  } } };
  a.equal(await openChat(v, { ssh: true, id: 'sess_X' }), true);
  a.deepEqual(calls, [[SWITCH, 'sess_X']]);
});

test('SSH focuses a cold chat surface once and retries with the same ID', async () => {
  const calls = [];
  const v = { commands: { executeCommand: async (...args) => {
    calls.push(args);
    if (calls.length === 1) return { accepted: false, reason: 'noSurface' };
    if (args[0] === SWITCH) return { accepted: true, sessionId: args[1] };
  } } };
  a.ok(await openChat(v, { ssh: true, id: 'sess_X' }));
  a.deepEqual(calls, [[SWITCH, 'sess_X'], [FOCUS], [SWITCH, 'sess_X']]);
});

test('SSH does not hide refusals or a different returned ID behind a void viewSession', async () => {
  for (const result of [false, { accepted: false, reason: 'noSurface' },
    { accepted: false, reason: 'activationFailed' }, { accepted: true, sessionId: 'sess_Y' }]) {
    const calls = [];
    const v = { commands: { executeCommand: async (name) => {
      calls.push(name);
      return result;
    } } };
    a.equal(await openChat(v, { ssh: true, id: 'sess_X' }), false);
    a.ok(!calls.includes(VIEW));
    if (result?.reason === 'noSurface')
      a.deepEqual(calls, [SWITCH, FOCUS, ...Array(5).fill(SWITCH)]);
    else a.deepEqual(calls, [SWITCH]);
  }
});

test('SSH allows asynchronous webview initialization, stops on the first acceptance', async () => {
  let ready = false;
  const calls = [];
  const v = { commands: { executeCommand: async (...args) => {
    calls.push(args);
    if (args[0] === FOCUS) {
      setImmediate(() => { ready = true; });
      return;
    }
    return ready ? { accepted: true, sessionId: args[1] } : { accepted: false, reason: 'noSurface' };
  } } };
  a.ok(await openChat(v, { ssh: true, id: 'sess_X' }));
  a.deepEqual(calls, [[SWITCH, 'sess_X'], [FOCUS], [SWITCH, 'sess_X'], [SWITCH, 'sess_X']]);
});

test('SSH legacy Kiro has only viewSession and accepts the original ID and title', async () => {
  const calls = [];
  const v = { commands: { getCommands: async () => [FOCUS, VIEW],
    executeCommand: async (...args) => {
      calls.push(args);
      if (args[0] === SWITCH) throw Error('not found');
    } } };
  a.ok(await openChat(v, { ssh: true, id: 'sess_X', title: '标题' }));
  a.deepEqual(calls, [[SWITCH, 'sess_X'], [VIEW, 'sess_X', '标题']]);
});

test('SSH command registration during startup and stale workspace guard', async () => {
  for (const changed of [false, true]) {
    let ready = false;
    const calls = [];
    const v = { commands: { getCommands: async () => [FOCUS], executeCommand: async (name) => {
      calls.push(name);
      if (name === FOCUS) ready = true;
      else if (!ready) throw Error('still loading');
      else return { accepted: true, sessionId: 'sess_X' };
    } } };
    a.equal(await openChat(v, { ssh: true, id: 'sess_X' }, undefined,
      () => !(changed && ready)), !changed);
    a.deepEqual(calls, changed ? [SWITCH, FOCUS] : [SWITCH, FOCUS, SWITCH]);
  }
});

test('hook install is idempotent, removable and refuses untrusted roots and conflicting files', async () => {
  const { folder, v, data, put } = mock(),
    f = joinPath(folder, '.kiro/hooks/kiro-turn-notifier.json');
  v.workspace.isTrusted = false;
  await a.rejects(configure(v, folder));
  v.workspace.isTrusted = true;
  await configure(v, folder);
  await configure(v, folder);
  a.equal(data.get(f.path).s, definition);
  await configure(v, folder, true);
  a.ok(!data.has(f.path));
  put(f, 'user setting');
  await a.rejects(configure(v, folder));
  a.equal(data.get(f.path).s, 'user setting');
});
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiro tests '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('real Stop command is silent and stores neither answer nor user prompt', async (t) => {
  const cwd = temp(t),
    dir = path.join(cwd, '.kiro', 'turn-notifier');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../extension/stop.cjs'), path.join(dir, 'stop.cjs'));
  const hook = JSON.parse(definition).hooks[0];
  a.equal(hook.trigger, 'Stop');
  const run = (x, env = {}) =>
    cp.execFileSync('node', [hook.action.command.split(' ')[1]], {
      cwd,
      input: JSON.stringify(x),
      encoding: 'utf8',
      env: { ...process.env, KIRO_SESSION_ID: '', ...env },
    });
  a.equal(
    run({ session_id: 'sess_1', turn_id: 'T', last_assistant_message: 'secret', prompt: 'private' }),
    '',
  );
  run({ sessionId: '../bad' });
  run({ session_id: 'sess_2', agent_id: 'worker' });
  run({}, { KIRO_SESSION_ID: 'sess_3' });
  const names = fs.readdirSync(path.join(dir, 'signals'));
  a.equal(names.length, 2);
  a.ok(names.some((n) => n.endsWith(digest('T') + '-sess_1.done')));
  for (const n of names) {
    a.doesNotMatch(n, /secret|private/);
    a.equal(fs.statSync(path.join(dir, 'signals', n)).size, 0);
  }
});
test('Stop signal baseline, retries, duplicate events and hostile marker names', async () => {
  const { v, folder, put, api } = mock(),
    got = [],
    h = new Signals(v, folder, (e) => got.push(e));
  put(h.dir);
  const mark = (i) => joinPath(h.dir, '173234567890' + i + '-abcdef123456-x-sess_A.done');
  put(mark(1), '');
  await h.scan();
  const old = api.readDirectory;
  api.readDirectory = () => {
    throw err('Unavailable');
  };
  await h.scan();
  api.readDirectory = old;
  put(mark(2), '');
  put(joinPath(h.dir, 'spoof.done'), '');
  await h.scan();
  await h.scan();
  a.equal(got.length, 1);
  a.equal(got[0].id, 'sess_A');
  h.dispose();
});
test('Stop paired with logs in either order, including late SSH delivery and rapid turns', async () => {
  const got = [],
    m = new Merge((x) => got.push(x), 10),
    log = (turnId) => ({ turnId, id: 'abc', at: 10000, kind: 'completed' });
  const stop = (k) => ({ ...log(k), kind: 'ended', hook: true, key: digest(k) });
  m.add(stop('A'));
  m.add(log('A'));
  m.add(log('B'));
  m.add(stop('B'));
  m.add(stop('C'));
  m.add(stop('C'));
  await sleep(20);
  m.add(log('C'));
  m.add(log('D'));
  m.add(stop());
  m.add(log('E'));
  a.deepEqual(
    got.map((e) => e.turnId),
    ['A', 'B', 'C', 'D', 'E'],
  );
  a.ok(got[2].hook);
  a.ok(!got[0].hook);
  m.add(stop('F'));
  m.dispose();
  await sleep(20);
  a.equal(got.length, 5);
});
test('Crew ignores agent-created dashboard chats but keeps the result in the user chat', async (t) => {
  const dir = temp(t), got = [];
  let enabled = false;
  const l = new CrewListener(dir, (x) => got.push(x), {
    notifyWorkflowSubsessions: () => enabled, titles: () => false,
  });
  t.after(() => l.dispose());
  const write = (id, meta, reply) => fs.writeFileSync(
    path.join(dir, 'dashboard_' + id + '.jsonl'),
    [{ _type: 'metadata', ...meta }, { role: 'assistant', ts: Date.now(), content: reply,
      meta: { kind: 'workflow_result' } }].map((x) => JSON.stringify(x)).join('\n'),
  );
  await l.scan();
  write('chat-2-100', { created_by: 'chat-1' }, 'internal');
  write('chat-1-200', { forked_from: 'older', nest_parent: 'folder' }, 'final');
  await l.scan();
  a.deepEqual(got.map((x) => x.id), ['chat-1-200']);
  enabled = true;
  await l.scan();
  a.equal(got.length, 1);
  write('chat-2-100', { created_by: 'chat-1' }, 'next result');
  await l.scan();
  a.deepEqual(got.map((x) => x.id), ['chat-1-200', 'chat-2-100']);
});
test('Crew handles 300 old replies, rewritten files, streaming and privacy', async (t) => {
  const dir = temp(t),
    file = path.join(dir, 'dashboard_chat-2-12345.jsonl'),
    got = [];
  const l = new CrewListener(dir, (x) => got.push(x));
  const write = () => fs.writeFileSync(file, lines.map((x) => JSON.stringify(x)).join('\n'));
  const lines = [
    { _type: 'metadata', title: 'hello' },
    ...Array.from({ length: 300 }, (_, i) => ({
      role: 'assistant',
      content: 'old' + i,
      ts: 1700000000 + i,
    })),
  ];
  write();
  await l.scan();
  lines.push({ role: 'assistant', content: 'private', streaming: true });
  write();
  await l.scan();
  a.equal(got.length, 0);
  lines.at(-1).streaming = false;
  write();
  await l.scan();
  lines.push({ role: 'user', content: 'more' });
  write();
  await l.scan();
  a.equal(got.length, 1);
  a.equal(got[0].title, 'hello');
  a.equal(got[0].detail, '');
  a.equal(crewLink(got[0].id, 5476), 'http://localhost:5476/chat?sid=chat-2-12345');
  a.equal(crewLink('chat-1-2&next=evil', 5476), undefined);
  a.equal(crewLink('chat-1-2', 65536), undefined);
  l.dispose();
});
function attached(t, opts = {}, { directories, legacy, authority, project = '/home/dev/Work' } = {}) {
  const { v, root, log, put, watchers } = mock(),
    folder = uri(project, authority),
    ctx = { subscriptions: [], globalState: new Map() },
    cmd = {},
    calls = [],
    messages = [],
    noop = { dispose() {} };
  let changed, reset;
  if (legacy) ctx.globalState.set(sshWindow(v, [{ uri: folder }]).store, legacy);
  const settings = { sshSessionDirectories: directories };
  const set = (key, value) => {
    settings[key] = value;
    changed({ affectsConfiguration: (k) => k === 'kiroTurn' || k === 'kiroTurn.' + key });
  };
  Object.assign(v.workspace, {
    workspaceFolders: [{ uri: folder, name: 'Work' }],
    getConfiguration: () => ({ get: (k, d) => settings[k] ?? d }),
    onDidChangeConfiguration: (fn) => {
      changed = fn;
      return noop;
    },
    onDidChangeWorkspaceFolders: (fn) => { reset = fn; return noop; },
  });
  v.extensions = { getExtension: () => undefined };
  v.env.appName = 'Visual Studio Code';
  v.commands = {
    registerCommand: (k, f) => {
      cmd[k] = f;
      return noop;
    },
    executeCommand: (...args) => calls.push(args),
  };
  v.window = {
    state: { focused: true },
    createOutputChannel: () => ({ ...noop, appendLine() {} }),
    createStatusBarItem: () => a.fail('unexpected status bar item'),
    setStatusBarMessage: () => a.fail('unexpected status bar message'),
    onDidChangeActiveColorTheme: () => a.fail('unexpected status bar theme listener'),
    showWarningMessage: async () => undefined,
    showInformationMessage: async (msg, ...opts) => {
      messages.push([msg, ...opts]);
      return opts[0];
    },
    createTerminal: (opts) => ({ show: () => calls.push(opts) }),
  };
  const instance = attach(v, ctx, '/unused', opts);
  t.after(() => ctx.subscriptions.forEach((s) => s.dispose()));
  return { instance, v, folder, root, log, put, watchers, calls, messages, set, cmd, reset };
}

test('SSH native overrides use the exact authority before a host name, then legacy and auto', (t) => {
  const { instance, set, root } = attached(t, {}, {
    legacy: '/old/sessions',
    directories: { dev: '/by-host', 'ssh-remote+dev': '/by-authority' },
  });
  const key = path.posix.basename(root.path);
  const verify = (base) => {
    a.equal(instance.active.length, 1);
    a.equal(instance.active[0].uri.authority, 'ssh-remote+dev');
    a.equal(instance.active[0].uri.path, base + '/' + key);
  };
  verify('/by-authority');
  set('sshSessionDirectories', { dev: '/by-host' });
  verify('/by-host');
  set('sshSessionDirectories', { other: '/not-this-machine' });
  verify('/old/sessions');
  set('sshSessionDirectories', { dev: '/by-host', 'ssh-remote+dev': '' });
  verify('/home/dev/.kiro/sessions');
});

test('SSH live settings preserve active scans and history until the effective directory changes', async (t) => {
  const { instance, set, log, put } = attached(t);
  const first = instance.active[0];
  await first.busy;
  put(log, end('original'));
  await first.scan();
  a.equal(instance.history.length, 1);
  set('sshSessionDirectories', { other: '/srv/sessions' });
  set('sshSessionDirectories', { dev: '/home/dev/.kiro/sessions/' });
  a.equal(instance.active[0], first);
  a.equal(instance.history.length, 1);
  set('sshSessionDirectories', { dev: '/srv/sessions' });
  a.ok(first.stopped);
  a.equal(instance.active.length, 1);
  a.notEqual(instance.active[0], first);
  a.equal(instance.active[0].uri.path, '/srv/sessions/' + path.posix.basename(first.uri.path));
});

test('SSH settings reject invalid paths and recover outside the home directory without reloading', (t) => {
  const { instance, set } = attached(t, {}, { project: '/srv/Work' });
  a.equal(instance.active.length, 0);
  for (const dev of ['relative', '/', '/a/../other', '/bad\nname', 42, {}]) {
    set('sshSessionDirectories', { dev });
    a.equal(instance.active.length, 0);
  }
  set('sshSessionDirectories', { dev: '/srv/kiro/sessions' });
  a.equal(instance.active[0].uri.path, '/srv/kiro/sessions/' + rootKey(['/srv/Work'], false));
});

test('SSH display aliases for login-qualified or opaque authorities are not configuration keys', (t) => {
  for (const authority of ['ssh-remote+user@dev', 'ssh-remote+0123456789abcdef0123456789abcdef']) {
    const { v, folder, instance, root, set } = attached(t, {}, { authority });
    const { alias } = sshWindow(v, [{ uri: folder }]);
    a.notEqual(alias, authority.split('+')[1]);
    set('sshSessionDirectories', { [alias]: '/another-login' });
    a.equal(instance.active[0].uri.path, root.path);
    set('sshSessionDirectories', { [authority]: '/this-login' });
    a.equal(instance.active[0].uri.path, '/this-login/' + path.posix.basename(root.path));
  }
});
test('VS Code UI cannot see remote Kiro via getExtension, completion goes straight to the sidebar', async (t) => {
  const { v, instance, calls, log, put, messages, cmd } = attached(t);
  const listener = instance.active[0];
  await listener.busy;
  a.equal(v.extensions.getExtension('kiro.kiro-for-vscode'), undefined);
  v.commands.getCommands = async () => [SWITCH, VIEW];
  v.commands.executeCommand = async (...args) => {
    calls.push(args);
    return { accepted: true, sessionId: args[1] };
  };
  put(log, end('a'));
  await listener.scan();
  await new Promise(setImmediate);
  a.deepEqual(messages, [['✅ 会话 · Work · SSH dev', '打开会话']]);
  a.deepEqual(calls, [[SWITCH, 'sess_A']]);
  // Preview and history go straight to the original session as well.
  let picks = 0;
  v.window.showQuickPick = async (rows) => { picks++; return rows[0]; };
  await cmd['kiroTurn.recent']();
  a.equal(picks, 1);
  await cmd['kiroTurn.preview']();
  v.env.appName = 'Kiro';
  put(log, end('a') + end('b'));
  await listener.scan();
  await new Promise(setImmediate);
  a.deepEqual(calls, Array(4).fill([SWITCH, 'sess_A']));
  a.deepEqual(messages.map((m) => m.slice(1)), Array(3).fill(['打开会话']));
});

test('a new SSH click cancels the older pending sidebar retry', async (t) => {
  const { instance, calls, v } = attached(t);
  v.commands.executeCommand = async (...args) => {
    calls.push(args);
    if (args[1] === 'sess_A' && calls.length <= 3) return { accepted: false, reason: 'noSurface' };
    return { accepted: true, sessionId: args[1] };
  };
  const show = (id) => instance.show({ ssh: true, kind: 'completed', id, at: Date.now() });
  show('sess_A');
  await new Promise(setImmediate);
  show('sess_B');
  await new Promise((resolve) => setTimeout(resolve, 350));
  a.deepEqual(calls, [[SWITCH, 'sess_A'], [FOCUS], [SWITCH, 'sess_A'], [SWITCH, 'sess_B']]);
});

test('SSH rejects stale clicks and late fallback choices after a workspace change', async (t) => {
  const { instance, calls, v, reset } = attached(t);
  const pending = [];
  const prompt = (text, action) => new Promise((resolve) => pending.push(() => resolve(action)));
  v.window.showInformationMessage = v.window.showWarningMessage = prompt;
  const show = () => instance.show({ id: 'sess_A', kind: 'completed', ssh: true, at: Date.now() });
  show();
  reset();
  pending.shift()();
  await new Promise(setImmediate);
  a.deepEqual(calls, []);
  pending.length = 0;
  v.commands.executeCommand = async () => false;
  show();
  pending.shift()();
  await new Promise(setImmediate);
  reset();
  pending.shift()();
  await new Promise(setImmediate);
  a.deepEqual(calls, []);
});

test('SSH CLI is an explicit fallback only and preserves fixed argv and remote cwd', async (t) => {
  const { v, instance, folder, calls, log, put, messages } = attached(t);
  const l = instance.active[0];
  await l.busy;
  let answer;
  const warnings = [];
  v.commands.getCommands = async () => [];
  v.commands.executeCommand = async () => { throw Error('not installed'); };
  v.window.showWarningMessage = async (text, ...actions) => {
    warnings.push(actions);
    return answer;
  };
  put(log, end('a'));
  await l.scan();
  await new Promise(setImmediate);
  a.deepEqual(calls, []);
  a.deepEqual(warnings, [['用 CLI 恢复']]);
  answer = '用 CLI 恢复';
  put(log, end('a') + end('b'));
  await l.scan();
  await new Promise(setImmediate);
  a.equal(calls.length, 1);
  a.equal(calls[0].shellPath, 'kiro-cli');
  a.deepEqual(calls[0].shellArgs, ['chat', '--resume-id', 'sess_A']);
  a.equal(calls[0].cwd, folder);
  a.deepEqual(messages.map((m) => m.slice(1)), [['打开会话'], ['打开会话']]);
});

test('SSH same-title notifications clicked out of order select distinct full IDs, even with privacy on', async (t) => {
  const { v, instance, calls, set } = attached(t);
  const clicks = [];
  set('hideTitle', true);
  v.window.showInformationMessage = (message, action) => new Promise((resolve) => {
    a.ok(!message.includes('same title'));
    a.equal(action, '打开会话');
    clicks.push(() => resolve(action));
  });
  for (const id of ['sess_first123456', 'sess_second123456'])
    instance.show({ ssh: true, kind: 'completed', id, title: 'same title', at: Date.now() });
  for (const click of clicks.reverse()) { click(); await new Promise(setImmediate); }
  a.deepEqual(calls, [[SWITCH, 'sess_second123456'], [SWITCH, 'sess_first123456']]);
});

test('SSH keeps single-action notifications without a status bar and unsafe IDs never reach CLI', async (t) => {
  const { v, instance, messages, calls, cmd } = attached(t);
  a.deepEqual(Object.keys(cmd).sort(), ['kiroTurn.check', 'kiroTurn.hooks', 'kiroTurn.preview', 'kiroTurn.recent']);
  const warnings = [];
  v.window.showWarningMessage = async (message, ...actions) => { warnings.push(actions); };
  v.commands.executeCommand = async (...args) => { calls.push(args); return false; };
  instance.show({ id: 'sess_;echo', ssh: true, kind: 'completed', at: Date.now(), project: 'A' });
  await new Promise(setImmediate);
  a.equal(messages.length, 1);
  a.equal(messages[0][0], '✅ #_;echo · A');
  a.deepEqual(messages[0].slice(1), ['打开会话']);
  a.deepEqual(warnings, [[]]);
  a.ok(calls.every((c) => !c.shellPath));
});
test('SSH Windows drive and macOS home paths use server conventions', () => {
  const { v } = mock();
  const target = sshWindow(v, [{ uri: uri('/C:/Users/Dev/App') }]);
  a.equal(target.key, rootKey(['C:/Users/Dev/App'], true));
  a.equal(target.auto, '/C:/Users/Dev/.kiro/sessions');
  a.equal(sshWindow(v, [{ uri: uri('/Users/dev/Code') }]).auto, '/Users/dev/.kiro/sessions');
});
test('an unreadable session does not block another session', async () => {
  const { r, root, put, api, log, got } = mock();
  put(joinPath(root, 'sess_other'));
  const stat = api.stat;
  api.stat = async (u) => {
    if (u.path.includes('sess_other')) throw err('NoPermissions');
    return stat(u);
  };
  await r.scan();
  put(log, end('ok'));
  await r.scan();
  a.equal(got.length, 1);
  a.match(r.info, /无权读取/);
});
test('SSH host receives one click target from Stop, watcher and polling', async (t) => {
  const { v, instance, log, folder, put, watchers, calls, messages } = attached(t);
  await instance.active[0].busy;
  await sleep(1);
  const signal = joinPath(folder, '.kiro/turn-notifier/signals');
  put(signal);
  put(joinPath(signal, Date.now() + '-123456abcdef-x-sess_A.done'), '');
  put(log, end('round1'));
  watchers[0].create();
  watchers[1].change(log);
  await sleep(50);
  await instance.active[0].scan();
  await sleep(10);
  a.equal(messages.length, 1);
  a.equal(calls.length, 1);
  a.equal(instance.history.length, 1);
  a.equal(instance.history[0].kind, 'completed');
});

test('SSH workflow setting toggles live without replaying skipped turns', async (t) => {
  const sounds = [];
  const { instance, set, root, put, messages } = attached(t, { play: (style) => sounds.push(style) });
  await instance.active[0].busy;
  const dir = joinPath(root, 'sess_step'), file = joinPath(dir, 'messages.jsonl');
  put(dir);
  const step = { _meta: { kiro: { workflow: { workflowId: 'wf' } } } };
  put(joinPath(dir, 'session.json'), JSON.stringify(step));
  put(file, end('skip'));
  await instance.active[0].scan();
  a.equal(instance.history.length, 0);
  set('notifyWorkflowSubsessions', true);
  await instance.active[0].scan();
  put(file, end('skip') + end('new'));
  await instance.active[0].scan();
  a.deepEqual(instance.history.map((x) => x.turnId), ['new']);
  set('notifyWorkflowSubsessions', false);
  put(file, end('skip') + end('new') + end('silent'));
  await instance.active[0].scan();
  a.ok(!instance.history.some((x) => x.turnId === 'silent'));
  a.equal(messages.length, 1);
  a.equal(sounds.length, 1);
});
test('SSH Stop fallback cannot reintroduce a filtered workflow session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sounds = [];
  const { instance, root, folder, put, watchers, messages } =
    attached(t, { play: (style) => sounds.push(style) });
  await instance.active[0].busy;
  const dir = joinPath(root, 'sess_step');
  put(dir);
  put(joinPath(dir, 'session.json'), JSON.stringify({
    _meta: { kiro: { serverSession: { role: 'workflow-step', ownerSessionId: 'sess_A' } } },
  }));
  const signals = joinPath(folder, '.kiro/turn-notifier/signals');
  put(signals);
  for (const id of ['sess_step', 'sess_A'])
    put(joinPath(signals, Date.now() + '-123456abcdef-x-' + id + '.done'), '');
  watchers[0].create();
  await new Promise(setImmediate);
  t.mock.timers.tick(5600);
  await new Promise(setImmediate);
  a.deepEqual(instance.history.map((x) => x.id), ['sess_A']);
  a.equal(messages.length, 1);
  a.equal(sounds.length, 1);
});

test('enabling child sessions skips queued old steps and never loses the next turn to a muted Stop', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { instance, root, folder, put, watchers, set, messages } = attached(t);
  const listener = instance.active[0];
  await listener.busy;
  const dir = joinPath(root, 'sess_step');
  put(dir);
  put(joinPath(dir, 'session.json'), JSON.stringify({ createdReason: 'subagent' }));
  const signals = joinPath(folder, '.kiro/turn-notifier/signals');
  put(signals);
  put(joinPath(signals, Date.now() + '-123456abcdef-x-sess_step.done'), '');
  watchers[0].create();
  await new Promise(setImmediate);
  t.mock.timers.tick(5600);
  await new Promise(setImmediate);
  const file = joinPath(dir, 'messages.jsonl');
  const before = JSON.stringify({ timestamp: Date.now() - 1000, ...JSON.parse(end('old')) }) + '\n';
  put(file, before);
  set('notifyWorkflowSubsessions', true);
  await listener.busy;
  put(file, before + end('new'));
  await listener.scan();
  a.deepEqual(instance.history.map((x) => x.turnId), ['new']);
  a.equal(messages.length, 1);
});

test('Linux SSH session notifications play through the local UI host', async (t) => {
  const { makeSound } = require('../extension/sound');
  const plays = [];
  // Simulate a macOS UI client connected to the Linux SSH fixture.
  const play = makeSound(() => {}, (file, args, opts, cb) => {
    plays.push({ file, args, opts, audio: fs.readFileSync(args[0]) });
    cb(null);
  }, 'darwin');
  const { instance, log, put, messages } = attached(t, { play });
  const listener = instance.active[0];
  await listener.busy;
  put(log, end('audio'));
  await listener.scan();
  await sleep(1);
  a.equal(messages.length, 1);
  a.match(messages[0][0], /SSH dev/);
  a.equal(plays.length, 1);
  a.equal(plays[0].file, '/usr/bin/afplay');
  a.deepEqual(plays[0].audio, require('../extension/sound').scaleWav(fs.readFileSync(path.join(__dirname, '../extension/bell.wav')), 60));
  a.equal(fs.existsSync(plays[0].args[0]), false);
  a.equal(plays[0].opts.shell, false);
});
