'use strict';
// Opt-in Linux integration: real OpenSSH transport + PulseAudio monitor capture.
// The editor API is adapted, but the listener, notification routing and local player are production code.
const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: sleep } = require('node:timers/promises');
const path = require('node:path').posix;
const fs = require('node:fs');
const { scaleWav } = require('../extension/sound');
const { attach } = require('../extension/extension').test;
const { sshWindow, remoteUri } = require('../extension/remote');
const exec = promisify(execFile);

const dir = process.env.KIRO_TEST_DIR;
const port = process.env.KIRO_TEST_SSH_PORT;
assert.ok(dir && port && process.env.PULSE_SERVER, 'Use tests/ssh-audio.integration.sh');
const sshArgs = ['-F', '/dev/null', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=3',
  '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=' + path.join(dir, 'known_hosts'),
  '-o', 'IdentitiesOnly=yes', '-i', path.join(dir, 'client'), '-p', port,
  require('node:os').userInfo().username + '@127.0.0.1'];
const remoteCode = `import sys,os,json,base64
from pathlib import Path
op, name, value = json.loads(base64.b64decode(sys.argv[1]))
p = Path(name)
try:
    if op == "list":
        print(json.dumps([[f.name, 2 if f.is_dir() else 1] for f in p.iterdir()]))
    elif op == "stat":
        s = p.stat()
        print(json.dumps({"type":2 if p.is_dir() else 1,"size":s.st_size,"mtime":s.st_mtime_ns//1000000}))
    elif op == "read":
        sys.stdout.buffer.write(p.read_bytes())
    elif op == "mkdir":
        p.mkdir(parents=True,exist_ok=True)
    elif op == "write":
        p.write_text(value)
    elif op == "append":
        with p.open("a") as f: f.write(value)
except FileNotFoundError:
    sys.exit(44)
`;
const quoted = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
let sshRequests = 0;
let childReads = 0;
async function remote(op, uri, value = '') {
  const name = typeof uri === 'string' ? uri : uri.path;
  if (op === 'read' && name.endsWith('/sess_STEP/messages.jsonl')) childReads++;
  const payload = Buffer.from(JSON.stringify([op, name, value])).toString('base64');
  sshRequests++;
  try {
    const { stdout } = await exec('/usr/bin/ssh', [...sshArgs, 'python3 -c ' + quoted(remoteCode) + ' ' + quoted(payload)], {
      encoding: 'buffer', timeout: 8000, maxBuffer: 1024 * 1024,
    });
    return ['list', 'stat'].includes(op) ? JSON.parse(stdout.toString()) : stdout;
  } catch (e) {
    if (e.code === 44) throw Object.assign(Error('not found'), { code: 'FileNotFound' });
    throw e;
  }
}
function uri(p) {
  return { scheme: 'vscode-remote', authority: 'ssh-remote+loopback-linux', path: p,
    with(opts) { return uri(opts.path || this.path); } };
}
async function capture(trigger, style, volume, log) {
  const proc = spawn('/usr/bin/parec', ['--device=kiro_test.monitor', '--raw', '--format=s16le',
    '--rate=24000', '--channels=1', '--latency-msec=20'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let chunks = [], stderr = '';
  proc.stdout.on('data', (b) => chunks.push(b));
  proc.stderr.on('data', (b) => stderr += b);
  const closed = new Promise((resolve, reject) => { proc.on('error', reject); proc.on('close', resolve); });
  try {
    // Wait until the monitor has actually streamed silence; a fixed delay can
    // be shorter than PulseAudio startup on slower hosts and miss the chime.
    for (let i = 0; i < 80 && chunks.reduce((n,b) => n+b.length, 0) < 4800; i++) await sleep(50);
    assert.ok(chunks.reduce((n,b) => n+b.length, 0) >= 4800, 'monitor was not ready');
    await trigger();
    // paplay really drains its stream; keep the monitor alive for the tail.
    if (volume !== 0) {
      for (let i = 0; i < 70 && !log(); i++) await sleep(50);
      assert.ok(log(), 'native player did not complete');
    }
    await sleep(700);
  } finally {
    proc.kill('SIGTERM');
    await closed;
  }
  const data = Buffer.concat(chunks);
  assert.ok(data.length >= 4800, 'monitor returned no samples: ' + stderr);
  let peak = 0, sumSq = 0, nonzero = 0;
  for (let i = 0; i + 1 < data.length; i += 2) {
    const x = data.readInt16LE(i);
    peak = Math.max(peak, Math.abs(x));
    if (x) { sumSq += x*x; nonzero++; }
  }
  // Align the recorded monitor PCM with the selected source using high-peak
  // anchors, then compare its normalized waveform to prove the chosen sound played.
  let correlation = 0;
  if (volume !== 0) {
    const expected = scaleWav(fs.readFileSync(path.join(__dirname, '../extension', style + '.wav')), volume);
    const reference = new Int16Array((expected.length - 44) / 2);
    const actual = new Int16Array(Math.floor(data.length / 2));
    for (let i = 0; i < reference.length; i++) reference[i] = expected.readInt16LE(44 + 2*i);
    for (let i = 0; i < actual.length; i++) actual[i] = data.readInt16LE(2*i);
    let anchor = 0;
    for (let i = 1; i < reference.length; i++) if (Math.abs(reference[i]) > Math.abs(reference[anchor])) anchor = i;
    let refEnergy = 0;
    for (const x of reference) refEnergy += x*x;
    for (let i = 0; i < actual.length; i++) {
      if (Math.sign(actual[i]) !== Math.sign(reference[anchor]) || Math.abs(actual[i]) < peak*.93) continue;
      const start = i - anchor;
      const lo = Math.max(0, -start), hi = Math.min(reference.length, actual.length-start);
      if (hi-lo < reference.length*.8) continue;
      let dot = 0, energy = 0, overlapRefEnergy = 0;
      for (let j = lo; j < hi; j++) {
        const x = actual[start+j];
        dot += reference[j]*x;
        energy += x*x;
        overlapRefEnergy += reference[j]*reference[j];
      }
      if (energy && overlapRefEnergy > refEnergy*.8)
        correlation = Math.max(correlation, dot/Math.sqrt(energy*overlapRefEnergy));
    }
    assert.ok(correlation > .90, style + ' waveform mismatch: ' + correlation + ', peak=' + peak + ', samples=' + actual.length);
  }
  return { peak, rms: nonzero ? Math.sqrt(sumSq/nonzero) : 0, nonzero, samples: Math.floor(data.length / 2), correlation };
}
async function main() {
  const prefs = {};
  const logs = [], messages = [], commands = new Map();
  const noop = { dispose() {} };
  const folder = { name: 'SSH integration', uri: uri(path.join(dir, 'project')) };
  const v = {
    env: { remoteName: 'ssh-remote', appName: 'Kiro' },
    ExtensionKind: { UI: 1, Workspace: 2 }, FileType: { File: 1, Directory: 2 },
    Uri: { joinPath: (u, ...parts) => u.with({ path: path.join(u.path, ...parts) }) },
    StatusBarAlignment: { Right: 2 },
    workspace: {
      workspaceFolders: [folder],
      fs: {
        readDirectory: (u) => remote('list', u),
        stat: (u) => remote('stat', u),
        readFile: (u) => remote('read', u),
      },
      getConfiguration: () => ({ get: (k, d) => prefs[k] ?? d }),
      onDidChangeWorkspaceFolders: () => noop, onDidChangeConfiguration: () => noop,
    },
    window: {
      state: { focused: true },
      createOutputChannel: () => ({ ...noop, appendLine: (value) => logs.push(value) }),
      createStatusBarItem: () => ({ ...noop, show() {}, hide() {} }),
      showInformationMessage: async (msg) => { messages.push(msg); },
      showWarningMessage: async (msg) => { messages.push(msg); },
    },
    commands: { registerCommand: (k, f) => { commands.set(k, f); return noop; } },
  };
  const target = sshWindow(v, [folder]);
  const sessions = path.join(dir, 'sessions');
  const root = remoteUri(target, sessions);
  const session = path.join(root.path, 'sess_AUDIO');
  const logfile = path.join(session, 'messages.jsonl');
  await remote('mkdir', folder.uri);
  await remote('mkdir', session);
  await remote('write', logfile, '');
  await remote('write', path.join(session, 'session.json'), '{"title":"Audio integration"}');
  const context = { extension: { extensionKind: v.ExtensionKind.UI }, subscriptions: [],
    globalState: new Map([[target.store, sessions]]) };
  const instance = attach(v, context, '/unused'); // no injected player
  try {
    const listener = instance.active[0];
    await listener.busy;
    assert.ok(listener.ready);
    const step = path.join(root.path, 'sess_STEP');
    const stepLog = path.join(step, 'messages.jsonl');
    const turn = (id) => JSON.stringify({ id, payload: { type: 'turn_end', turnId: id, stopReason: 'end_turn' } }) + '\n';
    await remote('mkdir', step);
    await remote('write', path.join(step, 'session.json'), JSON.stringify({
      title: 'Workflow task',
      _meta: { kiro: { serverSession: { role: 'workflow-step', ownerSessionId: 'sess_AUDIO' } } },
    }));
    await remote('write', stepLog, turn('child'));
    await listener.scan();
    assert.equal(childReads, 0);
    assert.equal(messages.length, 0);
    assert.equal(instance.history.length, 0);
    const results = [];
    for (const [style, value] of [[undefined,undefined],['bell',100],['bell',25],['soft',60],['digital',60],['chime',60],['chime',0]]) {
      if (style === undefined) delete prefs.soundStyle; else prefs.soundStyle = style;
      if (value === undefined) delete prefs.volume; else prefs.volume = value;
      const volume = value ?? 60;
      const before = logs.length, beforePopup = messages.length;
      const out = await capture(async () => {
        const id = 'turn' + results.length;
        await remote('append', logfile, JSON.stringify({ id, payload: { type: 'turn_end', turnId: id, stopReason: 'end_turn' } }) + '\n');
        await listener.scan();
        assert.equal(messages.length, beforePopup + 1);
        assert.match(messages.at(-1), /SSH loopback-linux/);
      }, style ?? 'bell', volume, () => logs.slice(before).some((x) => x.includes('本机提示音已调用 paplay · ' + (style ?? 'bell'))));
      results.push({ style: style ?? 'bell', volume, ...out });
      console.log(JSON.stringify(results.at(-1)));
      await sleep(850);
    }
    const [p60, p100, p25, soft, digital, chime, p0] = results;
    for (const result of [soft, digital, chime]) assert.ok(Math.abs(result.peak / p100.peak - .60) < .025);
    assert.ok(p100.peak > 5000, '100% output not detected');
    assert.ok(Math.abs(p60.peak / p100.peak - .60) < .025, '60% gain mismatch');
    assert.ok(Math.abs(p25.peak / p100.peak - .25) < .025, '25% gain mismatch');
    assert.equal(p0.peak, 0, '0% is not silent');
    assert.equal(p0.nonzero, 0);
    assert.equal(instance.history.length, 7);
    assert.equal(logs.filter((s) => s.includes('本机提示音已调用 paplay')).length, 6);
    assert.equal(childReads, 0);
    assert.ok(sshRequests >= 15);
    console.log('PASS: real SSH requests=' + sshRequests + ', notifications=7, real paplay outputs=6, all four sounds matched, 0% silent');
  } finally {
    context.subscriptions.forEach((x) => x.dispose());
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
