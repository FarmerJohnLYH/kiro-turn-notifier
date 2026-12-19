'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const missing = (e) => e?.code === 'FileNotFound' || e?.code === 'ENOENT';
const definition =
  JSON.stringify(
    {
      version: 'v1',
      hooks: [
        {
          name: 'Kiro Turn Notifier',
          trigger: 'Stop',
          timeout: 5,
          action: { type: 'command', command: 'node .kiro/turn-notifier/stop.cjs' },
        },
      ],
    },
    null,
    2,
  ) + '\n';
const marker = /^(\d{13})-[a-f0-9]{12}-(x|[a-f0-9]{16})-([\w-]{1,128})\.done$/;
const digest = (id) =>
  id ? crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 16) : 'x';

// Only user-invoked commands change a project. Never overwrite an existing file.
async function configure(v, folder, remove = false) {
  if (!v.workspace.isTrusted) throw Error('请先信任当前工作区');
  const api = v.workspace.fs;
  const at = (...parts) => v.Uri.joinPath(folder, '.kiro', ...parts);
  const files = [
    [at('turn-notifier', '.gitignore'), 'signals/\n*.tmp\n'],
    [at('turn-notifier', 'stop.cjs'), fs.readFileSync(path.join(__dirname, 'stop.cjs'), 'utf8')],
    [at('hooks', 'kiro-turn-notifier.json'), definition],
  ];
  async function stat(uri) {
    try {
      return await api.stat(uri);
    } catch (e) {
      if (!missing(e)) throw e;
    }
  }
  for (const dir of [at(), at('hooks'), at('turn-notifier')]) {
    const s = await stat(dir);
    if (s && s.type !== v.FileType.Directory) throw Error('目录类型异常');
  }
  const todo = [];
  for (const [uri, text] of files) {
    const s = await stat(uri);
    if (
      s &&
      (s.type !== v.FileType.File ||
        s.size > 65536 ||
        Buffer.from(await api.readFile(uri)).toString() !== text)
    )
      throw Error('已有同名文件且内容不同，未修改');
    if (remove ? s : !s) todo.push([uri, text]);
  }
  if (remove) {
    // Keep the local ignore rule so leftover private signal names never enter git.
    for (const [uri] of todo.reverse())
      if (!uri.path.endsWith('/.gitignore')) await api.delete(uri, { recursive: false });
    return;
  }
  await api.createDirectory(at('turn-notifier'));
  await api.createDirectory(at('hooks'));
  for (const [uri, text] of todo) {
    const tmp = uri.with({ path: uri.path + '.' + crypto.randomBytes(10).toString('hex') + '.tmp' });
    await api.writeFile(tmp, Buffer.from(text));
    try {
      await api.rename(tmp, uri, { overwrite: false });
    } catch (e) {
      await api.delete(tmp).catch(() => {});
      throw e;
    }
  }
}

// Pair a Stop marker with one log event only. Prefer a definitive turn_end over
// a generic Stop. Never collapse successive log turns just because they are close.
class Merge {
  constructor(send, delay = 1600) {
    this.send = send;
    this.delay = delay;
    this.rows = [];
    this.keys = new Set();
  }
  dispose() {
    this.stopped = true;
    for (const r of this.rows) clearTimeout(r.timer);
    this.rows = [];
  }
  forgetChildren() {
    this.rows = this.rows.filter((row) => {
      if (row.subsession) clearTimeout(row.timer);
      return !row.subsession;
    });
  }
  add(item) {
    if (this.stopped) return;
    if (!['completed', 'ended', 'failed', 'cancelled'].includes(item.kind)) return this.send(item);
    const key = item.hook ? item.key : digest(item.turnId);
    const unique = [item.id, !!item.hook, key].join(':');
    if (key !== 'x') {
      if (this.keys.has(unique)) return;
      this.keys.add(unique);
      if (this.keys.size > 2048) this.keys.delete(this.keys.values().next().value);
    }
    const now = Date.now();
    this.rows = this.rows.filter((r) => now - r.arrived < 120000 || r.timer);
    const canPair = (r) => r.id === item.id && !!r.hook !== !!item.hook;
    let match = key !== 'x' && this.rows.find((r) => canPair(r) && r.key === key);
    if (!match) {
      const delta = (r) => Math.abs(r.at - item.at);
      match = this.rows
        .filter((r) => canPair(r) && (key === 'x' || r.key === 'x') && delta(r) <= 12000)
        .sort((a, b) => delta(a) - delta(b))[0];
    }
    if (match) {
      this.rows.splice(this.rows.indexOf(match), 1);
      clearTimeout(match.timer);
      if (match.timer) this.send(item);
      return;
    }
    const row = { id: item.id, hook: item.hook, key, at: item.at, arrived: now, subsession: item.subsession };
    this.rows.push(row);
    if (this.rows.length > 2048 && !this.rows[0].timer) this.rows.shift();
    if (!item.hook) return this.send(item);
    row.timer = setTimeout(() => {
      row.timer = null;
      if (!this.stopped) this.send(item);
    }, this.delay);
  }
}

class Signals {
  constructor(v, folder, send) {
    this.v = v;
    this.dir = v.Uri.joinPath(folder, '.kiro', 'turn-notifier', 'signals');
    this.send = send;
    this.count = 0;
    this.subs = [];
  }
  start() {
    try {
      const w = this.v.workspace.createFileSystemWatcher(new this.v.RelativePattern(this.dir, '*.done'));
      this.subs.push(
        w,
        w.onDidCreate(() => void this.scan()),
      );
    } catch {}
    void this.scan();
    this.poll = setInterval(() => void this.scan(), 4000);
  }
  async scan() {
    if (this.dead) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      let timeout;
      let entries;
      try {
        entries = await Promise.race([
          this.v.workspace.fs.readDirectory(this.dir),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Error('timeout')), 12000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      if (this.dead) return;
      const names = entries
        .filter(([n, t]) => t === this.v.FileType.File && marker.test(n))
        .map((e) => e[0])
        .sort()
        .slice(-128);
      if (this.known)
        for (const n of names) {
          if (this.known.has(n)) continue;
          const [, stamp, key, id] = marker.exec(n);
          this.count++;
          this.send({ at: Number(stamp), id, key, hook: true, kind: 'ended', title: '' });
        }
      this.known = new Set(names);
    } catch (e) {
      if (missing(e)) this.known ??= new Set();
    } finally {
      this.busy = false;
      if (this.again) {
        this.again = false;
        void this.scan();
      }
    }
  }
  dispose() {
    this.dead = true;
    clearInterval(this.poll);
    for (const s of this.subs) s.dispose();
  }
}
module.exports = { configure, Signals, Merge, definition, digest };
