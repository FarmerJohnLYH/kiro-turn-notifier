const test = require('node:test'),
  a = require('node:assert/strict'),
  crypto = require('node:crypto');
const { rootKey, Events, outcome, clean, isSubsession } = require('../extension/events');
const { rows } = require('../extension/listener');
const { players } = require('../extension/sound');
const { decision } = require('../extension/extension').test;
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const start = { type: 'turn_start' },
  end = { type: 'turn_end', stopReason: 'end_turn' },
  ask = {
    type: 'pending_interaction',
    interactionType: 'user_input',
    toolCallId: 't',
    question: '选哪一个？',
  };
function run(seq, detail = true, children = false) {
  const state = new Events(() => children),
    items = [];
  for (const [i, payload] of seq.entries())
    state.ingest({ id: 'e' + i, payload }, i, 2000 + i * 500, detail, (e) => items.push(e));
  state.flush((e) => items.push(e));
  return items;
}
test('Windows paths normalized', () =>
  a.equal(rootKey(['D:\\Kiro\\Test\\'], true), hash('d:/kiro/test')));
test('Windows UNC and drive root', () => {
  a.equal(rootKey(['\\\\Host\\Code\\X'], true), hash('//host/code/x'));
  a.equal(rootKey(['C:\\'], true), hash('c:/'));
});
test('POSIX case sensitive', () => a.notEqual(rootKey(['/Audio'], false), rootKey(['/audio'], false)));
test('workspace roots sorted, separated by NUL', () =>
  a.equal(rootKey(['/B/', '/A'], false), hash('/A\0/B')));
test('approval and user input', () =>
  a.deepEqual(
    run([ask, { ...ask, toolCallId: 'b', interactionType: 'tool_approval' }]).map((x) => x.kind),
    ['question', 'approval'],
  ));
test('already resolved pending is suppressed', () =>
  a.equal(run([ask, { type: 'interaction_resolved', toolCallId: 't' }]).length, 0));
test('already finished pending is suppressed', () =>
  a.deepEqual(
    run([ask, end]).map((x) => x.kind),
    ['completed'],
  ));
test('pending duplicate ticket coalesced', () => a.equal(run([ask, ask]).length, 1));
test('new consent round repeats correctly', () => {
  const ev = new Events(),
    hits = [];
  for (const i of [1, 1, 2]) {
    ev.ingest({ id: 'n' + i, payload: { ...ask, consentRound: i } }, 0, 1, true, () => {});
    ev.flush((e) => hits.push(e));
  }
  a.equal(hits.length, 2);
});
test('does not guess unknown interactions', () =>
  a.equal(run([{ ...ask, interactionType: 'other' }]).length, 0));
test('normal stop, unknown, timeout, cancellation and refusal', () => {
  for (const [stopReason, kind] of [
    ['end_turn', 'completed'],
    ['cancelled', 'cancelled'],
    ['error', 'failed'],
    ['max_tokens', 'failed'],
    ['timeout', 'failed'],
    ['refusal', 'failed'],
    ['other', 'ended'],
    [undefined, 'ended'],
  ])
    a.equal(outcome({ stopReason }), kind);
});
test('event timestamps used for threshold', () =>
  a.equal(run([start, { type: 'assistant' }, end])[0].duration, 1000));
test('recovered marker ignored', () =>
  a.equal(run([{ ...end, boundarySource: 'recovered' }]).length, 0));
test('subexecution and parent do not produce two completions', () =>
  a.deepEqual(
    run([{ ...end, subExecutionId: 's' }, end]).map((x) => x.kind),
    ['completed'],
  ));
test('inline subagent summaries are opt-in and never replace the main turn', () => {
  const sub = { type: 'sub_agent_complete', subSessionId: 's' };
  a.deepEqual(run([sub, end]).map((x) => x.kind), ['completed']);
  a.deepEqual(run([sub, sub, end], true, true).map((x) => x.kind), ['subagent', 'completed']);
});
test('user branches and workflow progress in a parent are not workflow steps', () => {
  for (const createdReason of ['human', 'rewind', 'tangent', undefined])
    a.equal(isSubsession({
      title: 'Run workflow step 1', parentSessionId: 'previous', workflowsEnabled: true, createdReason,
      _meta: { kiro: { notification: { kind: 'workflow-progress', workflowId: 'wf' } } },
    }), false);
  a.ok(isSubsession({ _meta: { kiro: { workflow: { type: 'step' } } } }));
  a.equal(isSubsession({ _meta: { kiro: { workflow: { role: 'parent', workflowId: 'wf' } } } }), false);
  a.equal(isSubsession({ _meta: { kiro: { workflow: { workflowId: ' ' } } } }), false);
});
test('an auto-woken parent can finish without another user prompt', () => {
  const progress = { type: 'user', source: 'steer', _meta: {
    kiro: { notification: { kind: 'workflow-progress', workflowId: 'wf' } },
  } };
  a.deepEqual(run([progress, start, end]).map((x) => x.kind), ['completed']);
  const step = { ...start, _meta: { kiro: { workflow: { workflowId: 'wf', type: 'step' } } } };
  a.deepEqual(run([step, end]), []);
  a.deepEqual(run([step, end], true, true).map((x) => x.kind), ['completed']);
});
test('duplicate turn identifier with different event IDs', () =>
  a.equal(
    run([
      { ...end, turnId: 't' },
      { ...end, turnId: 't' },
    ]).length,
    1,
  ));
test('only visible assistant answer used', () => {
  const msg = { type: 'assistant', content: '这一轮完成了。测试通过！', operationType: 'Say' };
  a.equal(
    run([msg, { ...msg, operationType: 'Reasoning', content: 'private' }, end])[0].detail,
    '测试通过！',
  );
  a.equal(run([msg, end], false)[0].detail, '');
  a.equal(run([ask], false)[0].detail, '');
});
test('no previous turn detail carryover', () =>
  a.equal(run([{ type: 'assistant', content: 'old' }, end, start, end])[1].detail, ''));
test('invalid markdown removed and emoji retained', () => {
  a.equal(clean('⚙️[执行](command:abc)\n'), '⚙️执行(command:abc)');
  a.equal(clean('✅✅', 1), '✅');
});
test('packaged WAV and fixed local platform commands only', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const file = path.join(__dirname, '../extension/bell.wav');
  const wav = fs.readFileSync(file);
  a.equal(wav.toString('ascii', 0, 4), 'RIFF');
  a.equal(wav.toString('ascii', 8, 12), 'WAVE');
  a.equal(wav.readUInt16LE(20), 1);
  a.equal(wav.readUInt16LE(34), 16);
  a.ok(wav.length > 44);
  a.ok(require('../extension/package.json').files.includes('bell.wav'));
  const cmd = players('win32', 'C:\\Windows')[0];
  a.match(cmd[0], /System32/);
  a.match(cmd[1].at(-1), /SoundPlayer/);
  a.match(cmd[1].at(-1), /PlaySync/);
  a.match(cmd[1].at(-1), /\$env:KIRO_TURN_SOUND_WAV/);
  a.deepEqual(players('linux').map(([bin]) => bin),
    ['/usr/bin/paplay', '/usr/bin/pw-play', '/usr/bin/aplay', '/usr/bin/ffplay']);
  for (const [, args] of players('linux')) a.equal(args.at(-1), file);
  a.deepEqual(players('darwin'), [['/usr/bin/afplay', [file]]]);
  a.deepEqual(players('freebsd'), []);
});
test('completion timing applies to both definitive and unknown outcomes and Crew replies', () => {
  for (const kind of ['completed', 'ended'])
    for (const crew of [false, true])
      for (const completion of ['always', 'background', 'history', 'silent'])
        for (const focused of [true, false]) {
          const cfg = { get: (k, d) => ({ completion })[k] ?? d };
          const expected = completion === 'always' || (completion === 'background' && !focused);
          a.deepEqual(decision({ kind, crew }, cfg, focused), {
            popup: expected,
            sound: expected,
          });
        }
});
test('urgent events ignore completion filters but respect silent mode', () => {
  const cfg = { get: (k, d) => ({ completion: 'history' })[k] ?? d };
  for (const kind of ['approval', 'question', 'failed', 'completed', 'ended', 'cancelled', 'subagent']) {
    const popup = ['approval', 'question', 'failed'].includes(kind);
    a.deepEqual(decision({ kind }, cfg, true), { popup, sound: popup });
    const silent = { get: (k, d) => k === 'completion' ? 'silent' : d };
    a.deepEqual(decision({ kind }, silent, false), { popup: false, sound: false });
  }
});
test('factory defaults are popups with sound for normal and actionable events', () => {
  const cfg = { get: (k, d) => d };
  for (const kind of ['completed', 'ended', 'approval', 'question', 'failed', 'cancelled', 'subagent']) {
    a.deepEqual(decision({ kind }, cfg, true), {
      popup: !['cancelled', 'subagent'].includes(kind),
      sound: !['cancelled', 'subagent'].includes(kind),
    });
  }
});
test('all byte split points CRLF + Unicode + valid unterminated tail', () => {
  const bytes = Buffer.from(
    JSON.stringify({ text: '消息🎧' }) + '\r\n' + JSON.stringify({ text: '最后' }),
  );
  for (let n = 1; n < bytes.length; n++) {
    const rec = { tail: Buffer.alloc(0) },
      out = [];
    rows(rec, bytes.subarray(0, n), 0, (x) => out.push(x.text));
    rows(rec, bytes.subarray(n), n, (x) => out.push(x.text));
    a.deepEqual(out, ['消息🎧', '最后']);
  }
});
test('invalid records do not poison next record', () => {
  const rec = { tail: Buffer.alloc(0) },
    out = [];
  rows(rec, Buffer.from('bad\n\n{"ok":true}\n'), 0, (x) => out.push(x));
  a.deepEqual(out, [{ ok: true }]);
});
test('audio spawn is throttled, retries failed Linux players, and uses no shell or message arguments', () => {
  const { makeSound } = require('../extension/sound');
  const calls = [], logs = [];
  const play = makeSound(
    (x) => logs.push(x),
    (file, args, opts, cb) => {
      calls.push({ file, args, opts });
      cb(calls.length === 1 ? { code: 'ENOENT' } : calls.length === 2 ? { code: 1 } : null);
    },
    'linux',
  );
  play('x;Invoke-Expression');
  play('warning');
  a.deepEqual(calls.map((c) => c.file), ['/usr/bin/paplay', '/usr/bin/pw-play', '/usr/bin/aplay']);
  for (const c of calls) {
    a.equal(c.opts.shell, false);
    a.ok(!c.args.some((x) => x.includes('Invoke-Expression')));
  }
  a.match(logs[0], /ENOENT/);
  a.match(logs[1], /pw-play/);
  a.match(logs[2], /aplay/);
});
test('audio failure is logged when all players fail or the local OS is unsupported', () => {
  const { makeSound } = require('../extension/sound');
  const logs = [];
  makeSound((x) => logs.push(x), (_file, _args, _opts, cb) => cb({ code: 'ENOENT' }), 'linux')();
  a.equal(logs.length, 5);
  a.match(logs.at(-1), /所有播放器/);
  makeSound((x) => logs.push(x), () => a.fail('unexpected command'), 'unsupported')();
  a.equal(logs.length, 6);
});
test('audio does not overlap an in-flight player and stops after first success', () => {
  const { makeSound } = require('../extension/sound');
  const callbacks = [];
  const play = makeSound(() => {}, (_file, _args, _opts, cb) => callbacks.push(cb), 'linux');
  play();
  play();
  a.equal(callbacks.length, 1);
  callbacks[0](null);
  play();
  a.equal(callbacks.length, 1);
});

test('volume defaults to 60, clamps to range, and scales only PCM samples', () => {
  const { normalizeVolume, scaleWav } = require('../extension/sound');
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../extension/bell.wav'));
  a.equal(normalizeVolume(undefined), 60);
  a.equal(normalizeVolume(-1), 0);
  a.equal(normalizeVolume(101), 100);
  a.equal(normalizeVolume(12.6), 13);
  const setting = require('../extension/package.json').contributes.configuration[0].properties['kiroTurn.volume'];
  a.deepEqual([setting.minimum, setting.default, setting.maximum, setting.scope], [0, 60, 100, 'application']);
  for (const volume of [0, 1, 60, 100]) {
    const out = scaleWav(src, volume);
    a.deepEqual(out.subarray(0, 44), src.subarray(0, 44));
    for (let i = 44; i < out.length; i += 2)
      a.equal(out.readInt16LE(i), Math.round(src.readInt16LE(i) * (volume / 100)) || 0);
  }
  a.throws(() => scaleWav(Buffer.alloc(44), 60), /Invalid/);
});
test('0% skips playback; default PCM is 60% and temporary sound is removed', () => {
  const { makeSound, scaleWav } = require('../extension/sound');
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../extension/bell.wav'));
  let file, callback, calls = 0;
  const play = makeSound(() => {}, (_file, args, _opts, cb) => {
    calls++;
    file = args.at(-1);
    callback = cb;
  }, 'linux');
  play('bell', 0);
  a.equal(calls, 0);
  play('bell');
  a.equal(calls, 1);
  a.deepEqual(fs.readFileSync(file), scaleWav(src, 60));
  callback(null);
  a.equal(fs.existsSync(file), false);
});
test('Windows player receives the scaled WAV path, never the executable path', () => {
  const { makeSound, scaleWav } = require('../extension/sound');
  const fs = require('node:fs'), path = require('node:path');
  const old = process.env.SystemRoot;
  process.env.SystemRoot = old || 'C:\\Windows';
  let call;
  try {
    makeSound(() => {}, (exe, _args, opts, cb) => { call = { exe, opts, cb }; }, 'win32')('bell', 25);
    a.ok(call);
    const file = call.opts.env.KIRO_TURN_SOUND_WAV;
    a.notEqual(file, call.exe);
    const src = fs.readFileSync(path.join(__dirname, '../extension/bell.wav'));
    a.deepEqual(fs.readFileSync(file), scaleWav(src, 25));
    call.cb(null);
    a.equal(fs.existsSync(file), false);
  } finally {
    if (old === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = old;
  }
});
test('zero volume leaves notification popups enabled', () => {
  const cfg = { get: (k, d) => k === 'volume' ? 0 : d };
  a.deepEqual(decision({ kind: 'completed' }, cfg, true), {popup: true, sound: false});
});

test('exactly four packaged original sounds, with safe style fallback', () => {
  const { normalizeStyle, scaleWav } = require('../extension/sound');
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const pkg = require('../extension/package.json');
  const style = pkg.contributes.configuration[0].properties['kiroTurn.soundStyle'];
  a.deepEqual(style.enum, ['bell', 'soft', 'digital', 'chime']);
  a.equal(style.default, 'bell');
  a.equal(style.scope, 'application');
  a.equal(style.enumItemLabels.length, 4);
  const hashes = new Set();
  for (const name of style.enum) {
    a.equal(normalizeStyle(name), name);
    a.ok(pkg.files.includes(name + '.wav'));
    const wav = fs.readFileSync(path.join(__dirname, '../extension', name + '.wav'));
    a.equal(wav.readUInt32LE(24), 24000);
    a.equal(wav.readUInt16LE(22), 1);
    a.deepEqual(scaleWav(wav, 100), wav);
    hashes.add(crypto.createHash('sha256').update(wav).digest('hex'));
  }
  a.equal(hashes.size, 4);
  for (const input of [undefined, null, '../other', '__proto__', 'constructor', 'x;echo', 3])
    a.equal(normalizeStyle(input), 'bell');
});
test('every style uses its own PCM and same volume across Linux player fallback', () => {
  const { makeSound, scaleWav } = require('../extension/sound');
  const fs = require('node:fs'), path = require('node:path');
  for (const style of ['bell', 'soft', 'digital', 'chime']) {
    const input = fs.readFileSync(path.join(__dirname, '../extension', style + '.wav'));
    let paths = [];
    makeSound(() => {}, (_exe, args, _opts, cb) => {
      const file = args.at(-1);
      paths.push(file);
      a.equal(path.basename(file), style + '.wav');
      a.deepEqual(fs.readFileSync(file), scaleWav(input, 60));
      cb(paths.length === 1 ? { code: 'ENOENT' } : null);
    }, 'linux')(style, 60);
    a.equal(paths.length, 2);
    a.equal(paths[0], paths[1]);
    a.equal(fs.existsSync(paths[0]), false);
  }
});
test('full volume uses the selected packaged resource and unsafe style resolves to bell', () => {
  const { makeSound } = require('../extension/sound');
  const path = require('node:path');
  for (const [style, expected] of [['chime','chime'],['../soft','bell']]) {
    let played;
    makeSound(() => {}, (_exe, args, _opts, cb) => { played = args[0]; cb(null); }, 'darwin')(style, 100);
    a.equal(played, path.join(__dirname,'../extension', expected + '.wav'));
  }
});
