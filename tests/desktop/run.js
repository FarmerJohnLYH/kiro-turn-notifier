'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const v = require('vscode');

const SWITCH = 'kiroAgent.sessions.switch';
const ssh = process.env.KIRO_TEST_SSH === '1';
const sessionId = 'sess_0123456789abcdef0123456789abcdef';

// Use the installed code and the real editor command bus. Intercept only the
// notification choice and any terminal request. The session is synthetic.
async function exercise(ext) {
  const load = (name) => require(path.join(ext.extensionPath, name));
  const { attach } = load('extension.js').test;
  const ctx = { subscriptions: [], globalState: new Map(), extension: ext };
  const folder = v.workspace.workspaceFolders[0].uri;
  const base = v.Uri.joinPath(folder, 'test-sessions');
  if (ssh) {
    const target = load('remote.js').sshWindow(v, v.workspace.workspaceFolders);
    assert.ok(target, 'No connected SSH workspace');
    ctx.globalState.set(target.store, base.path);
  }
  const clicks = [], calls = [], warnings = [];
  let terminals = 0;
  const api = {
    env: v.env, extensions: v.extensions, workspace: v.workspace, Uri: v.Uri,
    RelativePattern: v.RelativePattern, FileType: v.FileType,
    ExtensionKind: v.ExtensionKind, StatusBarAlignment: v.StatusBarAlignment,
    commands: {
      registerCommand: () => ({ dispose() {} }), // already registered by activate()
      getCommands: v.commands.getCommands,
      executeCommand: async (...args) => {
        const result = await v.commands.executeCommand(...args);
        calls.push({ command: args[0], id: args[1], accepted: result?.accepted,
          sessionId: result?.sessionId, reason: result?.reason });
        return result;
      },
    },
    window: {
      state: v.window.state,
      createStatusBarItem: v.window.createStatusBarItem,
      createOutputChannel: v.window.createOutputChannel,
      createTerminal: () => { terminals++; throw Error('Unexpected CLI'); },
      showInformationMessage: async (_, ...actions) => {
        clicks.push(actions);
        return actions[0];
      },
      showWarningMessage: async (msg) => { warnings.push(msg); },
    },
  };
  const instance = attach(api, ctx, base.fsPath, { play() {} });
  try {
    const listener = instance.active[0];
    await listener.busy;
    const root = ssh ? listener.uri : v.Uri.file(listener.root);
    const dir = v.Uri.joinPath(root, sessionId);
    const write = (name, obj) => v.workspace.fs.writeFile(v.Uri.joinPath(dir, name),
      Buffer.from(JSON.stringify(obj) + '\n'));
    await v.workspace.fs.createDirectory(dir);
    await write('session.json', { id: sessionId, title: 'Test session' });
    await write('messages.jsonl', { id: 'msg_1', timestamp: Date.now(),
      payload: { type: 'turn_end', turnId: 'turn_1', stopReason: 'end_turn' } });
    await listener.scan();
    for (let i = 0; i < 100 && !calls.length && !warnings.length; i++) await wait(100);
    // In local editor jobs, separately exercise the SSH route with the actual
    // installed Kiro handler. The dedicated SSH job uses remote files throughout.
    if (!ssh) instance.show({ id: sessionId, ssh: true, kind: 'completed', at: Date.now() });
    for (let i = 0; i < 100 && !calls.some(c => c.accepted) && !warnings.length; i++) await wait(100);
    console.log('Kiro route', JSON.stringify({ ssh, clicks, calls, terminals, warnings }));
    assert.equal(terminals, 0);
    assert.deepEqual(clicks, Array(ssh ? 1 : 2).fill(['打开会话']));
    if (!ssh) assert.ok(calls.some(c => c.command === 'kiroAgent.viewSession' && c.id === sessionId));
    const switches = calls.filter(c => c.command === SWITCH);
    assert.ok(switches.length > 0 && switches.every(c => c.id === sessionId));
    const last = switches.at(-1);
    if (last.accepted === true) {
      assert.equal(last.sessionId, sessionId);
      assert.equal(warnings.length, 0);
      return { outcome: 'accepted', clicks, calls, terminals };
    }
    // A fresh SSH profile or stock VS Code can have no signed-in chat view.
    // Require a precise refusal, never count it as successful navigation.
    assert.ok(ssh || !/kiro/i.test(v.env.appName), 'Local Kiro IDE must accept the session ID');
    assert.deepEqual(switches.map(c => c.reason), Array(6).fill('noSurface'));
    assert.deepEqual(calls.slice(ssh ? 0 : 1).map(c => c.command),
      [SWITCH, 'kiroAgent.chatView.focus', ...Array(5).fill(SWITCH)]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /无法打开 SSH 会话/);
    return { outcome: 'noSurface (signed-out fallback)', clicks, calls, terminals };
  } finally {
    for (const sub of ctx.subscriptions) sub.dispose();
  }
}

async function main() {
  const ext = v.extensions.getExtension('YuanhaoLiu.kiro-turn-notifier');
  assert.ok(ext, 'Notifier was not loaded');
  assert.equal(fs.realpathSync.native(ext.extensionPath),
    fs.realpathSync.native(process.env.KIRO_TEST_EXTENSION));
  assert.equal(v.workspace.isTrusted, true);
  await ext.activate();
  assert.ok(ext.isActive);
  const agent = v.extensions.getExtension('kiro.kiro-for-vscode') ||
    v.extensions.getExtension('kiro.kiroAgent');
  if (ssh) {
    assert.equal(v.env.remoteName, process.env.KIRO_TEST_RESOLVER);
    assert.equal(v.workspace.workspaceFolders[0].uri.scheme, 'vscode-remote');
    assert.equal(ext.extensionKind, v.ExtensionKind.UI);
  } else {
    assert.ok(agent, 'Kiro is missing from this editor');
    await agent.activate();
  }
  let commands = await v.commands.getCommands(true);
  // A freshly booted guest can finish connecting well before its workspace
  // extensions finish activating. This is setup time, not a notification retry.
  const deadline = Date.now() + (ssh ? 180000 : 30000);
  while (!commands.includes(SWITCH) && Date.now() < deadline) {
    await wait(ssh ? 1000 : 250);
    commands = await v.commands.getCommands(true);
  }
  for (const name of ['menu', 'recent', 'tools', 'toggle']) {
    assert.ok(commands.includes('kiroTurn.' + name), 'Missing command ' + name);
  }
  await v.commands.executeCommand('kiroTurn.toggle');
  await v.commands.executeCommand('kiroTurn.toggle');
  assert.ok(commands.includes(SWITCH), 'Kiro switch command unavailable');
  const route = await exercise(ext);
  fs.writeFileSync(process.env.KIRO_TEST_RESULT, JSON.stringify({
    app: v.env.appName, vscode: v.version, node: process.version,
    notifier: ext.packageJSON.version, active: ext.isActive, toggles: 2,
    agent: agent?.id, agentVersion: agent?.packageJSON.version,
    remoteName: v.env.remoteName, ...route,
  }));
}

exports.run = async () => {
  try {
    await main();
  } catch (error) {
    fs.writeFileSync(process.env.KIRO_TEST_RESULT, JSON.stringify({ error: String(error) }));
    throw error;
  }
};
