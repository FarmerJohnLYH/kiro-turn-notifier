'use strict';
const path = require('node:path').posix;
const crypto = require('node:crypto');
const { rootKey, Events, clean, isSubsession } = require('./events');
const { rows } = require('./listener');
const missing = (e) => ['FileNotFound', 'ENOENT'].includes(e?.code);
const validId = (s) => /^[\w-]{1,256}$/.test(s);
const MAX_META = 1024 * 1024;

function sshWindow(v, folders) {
  const uri = folders[0]?.uri;
  if (!uri || uri.scheme !== 'vscode-remote' || !uri.authority) return;
  if (!folders.every((f) => f.uri.scheme === uri.scheme && f.uri.authority === uri.authority)) return;
  const kind = uri.authority.split('+')[0];
  if (![kind, v.env.remoteName].some((k) => /ssh|^zygos$/i.test(k || ''))) return;
  // Remote URI paths must not be converted to local fsPath on a Windows client.
  const paths = folders.map((f) => f.uri.path);
  const windows = paths.every((p) => /^\/[a-z]:\//i.test(p));
  const key = rootKey(windows ? paths.map((p) => p.slice(1)) : paths, windows);
  const hostKey = crypto.createHash('sha256').update(uri.authority).digest('hex').slice(0, 16);
  const raw = uri.authority.slice(kind.length + 1);
  let alias = raw.replace(/^.*@/, '');
  if (!/^[a-z0-9_.-]{1,32}$/i.test(alias) || /^[a-f0-9]{16,}$/i.test(alias)) alias = hostKey.slice(0, 6);
  const homes = new Set(
    paths
      .map(
        (p) =>
          p.match(
            windows ? /^\/[a-z]:\/Users\/[^/]+(?=\/|$)/i : /^\/(?:(?:home|Users)\/[^/]+|root)(?=\/|$)/,
          )?.[0],
      )
      .filter(Boolean),
  );
  const home = homes.size === 1 ? [...homes][0] : undefined;
  return {
    uri,
    key,
    alias: clean(alias, 32),
    // A masked display alias can collide across usernames or authorities.
    settingKey: raw && raw === alias ? raw : '#' + hostKey,
    store: 'kiroTurn.ssh.' + hostKey,
    auto: home ? path.join(home, '.kiro', 'sessions') : undefined,
  };
}
function validatePath(s) {
  if (!s.trim()) return;
  if (
    !s.startsWith('/') ||
    /[\0\r\n]/.test(s) ||
    s.split('/').includes('..') ||
    path.normalize(s).replace(/\/+$/, '') === ''
  )
    return '请输入远端绝对路径，例如 /home/dev/.kiro/sessions，或留空恢复自动识别。';
}
function remoteUri(target, folder) {
  if (typeof folder !== 'string' || !folder.trim() || validatePath(folder)) return;
  return target.uri.with({ path: path.join(folder, target.key), query: '', fragment: '' });
}

// The UI extension uses the already connected Kiro filesystem provider.
// Never open a second SSH connection or execute a command on the host.
class RemoteListener {
  constructor(v, uri, send, options = {}) {
    this.v = v;
    this.uri = uri;
    this.root = uri.path;
    this.send = send;
    this.options = options;
    this.info = 'SSH · 初始化中';
    this.metrics = { scans: 0, stats: 0, bytes: 0, events: 0, errors: 0 };
    this.files = new Map();
    this.dirty = new Set();
    this.cursor = 0;
    this.ready = false;
    this.offline = false;
    this.stopped = false;
    this.generation = 0;
    this.watchers = [];
  }
  start() {
    this.watch();
    void this.scan();
    this.poll = setInterval(() => void this.scan(), this.options.interval || 5000);
  }
  clearWatch() {
    for (const w of this.watchers.splice(0)) w.dispose();
  }
  dispose() {
    this.stopped = true;
    this.generation++;
    clearInterval(this.poll);
    clearTimeout(this.timer);
    this.clearWatch();
    this.files.clear();
    this.dirty.clear();
  }
  watch() {
    if (this.stopped || !this.v.workspace.createFileSystemWatcher || this.watchers.length) return;
    try {
      const w = this.v.workspace.createFileSystemWatcher(
        new this.v.RelativePattern(this.uri, '*/{messages.jsonl,session.json}'),
      );
      this.watchers.push(w);
      const signal = (u) => {
        if (this.stopped || u.scheme !== this.uri.scheme || u.authority !== this.uri.authority) return;
        const dir = path.dirname(u.path),
          id = path.basename(dir);
        if (
          path.dirname(dir) !== this.root ||
          !validId(id) ||
          !['messages.jsonl', 'session.json'].includes(path.basename(u.path))
        )
          return;
        // Re-list before trusting new IDs. Only ordinary directories qualify.
        this.dirty.add(id);
        if (!this.timer)
          this.timer = setTimeout(() => {
            this.timer = null;
            void this.scan(false);
          }, this.options.settle || 350);
      };
      this.watchers.push(w.onDidCreate(signal), w.onDidChange(signal), w.onDidDelete(signal));
    } catch {
      this.clearWatch();
    }
  }
  async io(fn) {
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(fn),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Object.assign(new Error('timeout'), { code: 'Timeout' })),
            this.options.timeout || 12000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async scan(full = true) {
    if (this.stopped) return;
    if (this.busy) {
      this.again = true;
      return this.busy;
    }
    const epoch = ++this.generation;
    this.busy = this.run(full, epoch).catch((e) => {
      if (this.stopped) return;
      this.generation++;
      this.metrics.errors++;
      const denied = ['NoPermissions', 'EACCES', 'EPERM'].includes(e?.code);
      this.info = denied ? 'SSH · 无权读取，请检查远程会话目录' : 'SSH · 连接或读取异常，正在自动重试';
      if (!this.offline) this.options.log?.(this.info);
      this.offline = true;
      this.clearWatch();
    });
    await this.busy;
    this.busy = undefined;
    if (this.again && !this.stopped) {
      this.again = false;
      void this.scan();
    }
  }
  async run(full, epoch) {
    this.metrics.scans++;
    const fs = this.v.workspace.fs;
    const dirty = this.dirty;
    this.dirty = new Set();
    const scanAll = full || !this.ready || this.offline || [...dirty].some((id) => !this.files.has(id));
    let ids = [...dirty];
    if (scanAll) {
      let entries;
      try {
        entries = await this.io(() => fs.readDirectory(this.uri));
      } catch (e) {
        if (!missing(e)) throw e;
        if (this.stopped) return;
        this.info = 'SSH · 等待项目会话目录，请确认远程路径';
        this.ready = true;
        return;
      }
      if (this.stopped) return;
      const found = new Set(
        entries.filter(([id, t]) => validId(id) && t === this.v.FileType.Directory).map(([id]) => id),
      );
      for (const id of this.files.keys()) if (!found.has(id)) this.files.delete(id);
      const todo = new Set(ids.filter((id) => found.has(id)));
      const cold = [];
      for (const id of found) {
        const rec = this.files.get(id);
        if (!rec || !this.ready || this.offline || Date.now() - rec.active < 30000) todo.add(id);
        else cold.push(id);
      }
      // Bound background traffic for very large projects.
      const count = Math.min(cold.length, 32);
      for (let i = 0; i < count; i++) todo.add(cold[(this.cursor + i) % cold.length]);
      this.cursor = (this.cursor + count) % Math.max(1, cold.length);
      ids = [...todo];
    }
    let denied = 0;
    for (let i = 0; i < ids.length && !this.stopped; i += 6) {
      await Promise.all(
        ids.slice(i, i + 6).map(async (id) => {
          try {
            await this.read(id, epoch);
          } catch (e) {
            if (missing(e)) return;
            if (!['NoPermissions', 'EACCES', 'EPERM'].includes(e?.code)) throw e;
            denied++;
            this.metrics.errors++;
          }
        }),
      );
    }
    if (this.stopped || this.generation !== epoch) return;
    if (this.offline) this.options.log?.('SSH 已恢复，继续监听');
    this.offline = false;
    this.ready = true;
    if (this.poll) this.watch();
    const large = [...this.files.values()].filter((r) => r.large).length;
    this.info =
      'SSH · 已连接，' +
      this.files.size +
      ' 个会话' +
      (large ? '，' + large + ' 个大日志仅跟踪状态' : '') +
      (denied ? '，' + denied + ' 个会话无权读取' : '');
  }
  async metadata(dir) {
    const uri = this.v.Uri.joinPath(dir, 'session.json');
    try {
      const st = await this.io(() => this.v.workspace.fs.stat(uri));
      if (st.type !== this.v.FileType.File || st.size > MAX_META) return;
      const data = await this.io(() => this.v.workspace.fs.readFile(uri));
      this.metrics.bytes += data.byteLength;
      if (data.byteLength > MAX_META) return;
      return JSON.parse(Buffer.from(data).toString('utf8'));
    } catch (e) {
      if (!missing(e) && !(e instanceof SyntaxError)) throw e;
    }
  }
  async isChild(id) {
    if (this.files.get(id)?.events.subsession) return true;
    const dir = this.v.Uri.joinPath(this.uri, id);
    try {
      const st = await this.io(() => this.v.workspace.fs.stat(dir));
      if (st.type !== this.v.FileType.Directory) return;
      const meta = await this.metadata(dir);
      if (meta) return isSubsession(meta);
    } catch (e) {
      if (missing(e)) return;
      throw e;
    }
  }
  async read(id, epoch) {
    const {
      workspace: { fs },
      Uri,
      FileType,
    } = this.v;
    const dir = Uri.joinPath(this.uri, id),
      file = Uri.joinPath(dir, 'messages.jsonl');
    const old = this.files.get(id);
    const current = () => !this.stopped && this.generation === epoch;
    this.metrics.stats++;
    let st;
    try {
      st = await this.io(() => fs.stat(file));
    } catch (e) {
      if (missing(e)) return;
      throw e;
    }
    if (!current() || st.type !== FileType.File) return;
    const limit = (this.options.maxMiB?.() || 8) * 1024 * 1024;
    const large = st.size > limit;
    if (old && old.size === st.size && old.mtime === st.mtime && !large && !old.large) return;
    const rec = old || {
      events: new Events(() => this.options.notifyWorkflowSubsessions?.() === true),
      tail: Buffer.alloc(0), size: 0, active: 0,
    };
    const baseline = !old && !this.ready;
    const events = [];
    let meta;
    // Inspect metadata before any whole-file transfer, even with titles hidden.
    // Normal SSH baselines only need the file size and modification time.
    if (!rec.events.suppressed && (large || (!baseline && st.size))) {
      meta = await this.metadata(dir);
      if (!current()) return;
      rec.events.subsession ||= isSubsession(meta);
    }
    if (rec.events.suppressed) {
      rec.events.begin();
      rec.tail = Buffer.alloc(0);
      rec.skip = false;
      rec.marker = undefined;
      rec.status = undefined;
    } else if (large) {
      if (!meta?.status) return;
      const status = meta.status;
      const kind = {
        completed: 'completed',
        failed: 'failed',
        waiting_on_user: 'approval',
        idle: 'ended',
      }[status];
      if (
        old &&
        kind &&
        status !== old.status &&
        (old.status === 'in_progress' || old.status === 'waiting_on_user')
      ) {
        events.push({ kind, at: Date.now(), generic: status === 'waiting_on_user' });
      }
      rec.status = status;
    } else if (!baseline && st.size > 0) {
      // workspace.fs only exposes whole-file reads. Parse just the new bytes,
      // ignore historical rewrites and never persist remote transcript data.
      const data = await this.io(() => fs.readFile(file));
      if (!current()) return;
      this.metrics.bytes += data.byteLength;
      if (data.byteLength > limit) return;
      if (data.byteLength < st.size) return;
      let start = rec.size;
      const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      const replaced =
        old &&
        (old.large || buf.length <= start || (old.marker && fingerprint(buf, start) !== old.marker));
      if (replaced) {
        rec.events.begin();
        rec.tail = Buffer.alloc(0);
        rec.skip = false;
        start = 0;
      }
      const details = this.options.details?.() === true;
      const emit = (e) => events.push(e);
      if (!replaced) {
        rows(rec, buf.subarray(start), start, (event, pos) => {
          if (event?.payload) rec.events.ingest(event, pos, Date.now(), details, emit);
        });
        rec.events.flush(emit);
      }
      st = { ...st, size: buf.length };
      rec.marker = fingerprint(buf, st.size);
    } else if (!st.size) {
      rec.events.begin();
      rec.tail = Buffer.alloc(0);
      rec.skip = false;
      rec.marker = undefined;
    }
    if (!current()) return;
    if (!baseline && (st.size !== rec.size || st.mtime !== rec.mtime)) rec.active = Date.now();
    Object.assign(rec, { size: st.size, mtime: st.mtime, large });
    this.files.set(id, rec);
    if (rec.events.suppressed) return;
    const title =
      this.options.titles?.() !== false && typeof meta?.title === 'string'
        ? meta.title.slice(0, 512)
        : '';
    for (const e of events) {
      if (!current()) return;
      this.metrics.events++;
      this.send({ ...e, id, title, ssh: true, subsession: rec.events.subsession });
    }
  }
}
function fingerprint(buf, pos) {
  return crypto
    .createHash('sha256')
    .update(buf.subarray(Math.max(0, pos - 96), pos))
    .digest('hex');
}
module.exports = { RemoteListener, sshWindow, remoteUri, validatePath };
