'use strict';
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { Events, time, isSubsession } = require('./events');
const CHUNK = 128 * 1024,
  MAX_LINE = 2 * 1024 * 1024,
  MAX_BATCH = 8 * 1024 * 1024;
async function metadataAt(dir) {
  try {
    const file = path.join(dir, 'session.json');
    const st = await fsp.lstat(file);
    if (st.isFile() && st.size <= 1024 * 1024)
      return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {}
}
function rows(rec, bytes, start, decode) {
  let i = 0;
  while (i < bytes.length) {
    const j = bytes.indexOf(10, i),
      end = j === -1 ? bytes.length : j;
    const part = bytes.subarray(i, end);
    const offset = start + i - rec.tail.length;
    if (rec.tail.length + part.length > MAX_LINE) {
      rec.skip = true;
      rec.tail = Buffer.alloc(0);
    }
    if (!rec.skip) {
      const full = rec.tail.length ? Buffer.concat([rec.tail, part]) : part;
      rec.tail = Buffer.alloc(0);
      if (full.length) {
        let event;
        try {
          event = JSON.parse(full.toString('utf8'));
        } catch {
          if (j === -1) rec.tail = Buffer.from(full);
        }
        if (event) decode(event, offset);
      }
    }
    if (j === -1) break;
    rec.skip = false;
    i = j + 1;
  }
}
class Listener {
  constructor(root, send, options = {}) {
    this.root = root;
    this.send = send;
    this.options = options;
    this.files = new Map();
    this.watches = new Map();
    this.dirty = new Set();
    this.created = Date.now();
    this.ready = false;
    this.info = '初始化中';
    this.metrics = { scans: 0, stats: 0, bytes: 0, events: 0, errors: 0 };
  }
  start() {
    this.live = true;
    void this.scan();
    this.poll = setInterval(() => void this.scan(), this.options.interval || 5000);
  }
  dispose() {
    this.stopped = true;
    clearInterval(this.poll);
    clearTimeout(this.timer);
    for (const w of this.watches.values()) w.close();
    this.watches.clear();
    this.files.clear();
  }
  request(id) {
    if (this.stopped) return;
    if (id) this.dirty.add(id);
    else this.full = true;
    if (!this.timer)
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.scan(false);
      }, 120);
  }
  watch(id) {
    // No recursive watch of Kiro's snapshots or source trees.
    if (!this.live || this.stopped || this.watches.has(id) || this.watches.size >= 97) return;
    try {
      const w = fs.watch(path.join(this.root, id), (_, file) => {
        if (!id || !file || file === 'messages.jsonl' || file === 'session.json') this.request(id);
      });
      this.watches.set(id, w);
      w.on('error', () => {
        w.close();
        this.watches.delete(id);
      });
    } catch {
      /* scheduled scans also cover unwatched folders */
    }
  }
  async scan(full = true) {
    if (this.stopped) return;
    if (this.busy) {
      if (full) this.full = true;
      this.again = true;
      return this.busy;
    }
    this.busy = this.run(full || this.full || !this.ready).catch((e) => this.error(e));
    await this.busy;
    this.busy = null;
    if (this.again) {
      this.again = false;
      this.request('');
    }
  }
  error(e) {
    this.metrics.errors++;
    this.info = '读取异常 ' + (e.code || 'unknown');
    this.options.log?.(this.info);
  }
  async run(full) {
    this.metrics.scans++;
    let ids = Array.from(this.dirty);
    this.dirty.clear();
    this.full = false;
    if (full) {
      let dirs;
      try {
        dirs = await fsp.readdir(this.root, { withFileTypes: true });
        this.watch('');
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        this.ready = true;
        this.info = '等待项目会话目录';
        for (const w of this.watches.values()) w.close();
        this.watches.clear();
        return;
      }
      ids = dirs.filter((d) => d.isDirectory() && /^[\w-]+$/.test(d.name)).map((d) => d.name);
      const found = new Set(ids);
      for (const id of this.files.keys())
        if (!found.has(id)) {
          this.files.delete(id);
          this.watches.get(id)?.close();
          this.watches.delete(id);
        }
    }
    const before = this.metrics.errors;
    for (let i = 0; i < ids.length && !this.stopped; i += 6) {
      await Promise.all(
        ids.slice(i, i + 6).map((id) =>
          this.read(id).catch((e) => {
            if (e.code !== 'ENOENT') this.error(e);
          }),
        ),
      );
    }
    if (full && !this.stopped) {
      this.ready = true;
      const hot = Array.from(this.files)
        .filter(([, rec]) => !rec.events.suppressed)
        .sort((a, b) => b[1].mtime - a[1].mtime)
        .slice(0, 96);
      const want = new Set(hot.map((x) => x[0]));
      for (const [id, w] of this.watches)
        if (id && !want.has(id)) {
          w.close();
          this.watches.delete(id);
        }
      for (const id of want) this.watch(id);
      this.info = this.files.size + ' 个会话日志，最近扫描异常 ' + (this.metrics.errors - before);
    }
  }
  async isChild(id) {
    if (this.files.get(id)?.events.subsession) return true;
    const dir = path.join(this.root, id);
    try {
      if (!(await fsp.lstat(dir)).isDirectory()) return;
    } catch {
      return;
    }
    const meta = await metadataAt(dir);
    if (meta) return isSubsession(meta);
  }
  async read(id) {
    const dir = path.join(this.root, id),
      file = path.join(dir, 'messages.jsonl');
    this.metrics.stats++;
    // Directory events may race a rename. Do not follow a newly substituted link.
    if (!(await fsp.lstat(dir)).isDirectory()) return;
    const st = await fsp.lstat(file);
    if (!st.isFile() || this.stopped) return;
    let rec = this.files.get(id);
    const first = !rec;
    if (first) {
      rec = {
        offset: 0,
        ino: st.ino,
        mtime: st.mtimeMs,
        tail: Buffer.alloc(0),
        skip: false,
        events: new Events(() => this.options.notifyWorkflowSubsessions?.() === true),
      };
      this.files.set(id, rec);
    }
    const rewrite =
      st.ino !== rec.ino || st.size < rec.offset || (st.size === rec.offset && st.mtimeMs !== rec.mtime);
    if (rewrite) {
      rec.offset = 0;
      rec.tail = Buffer.alloc(0);
      rec.skip = false;
      rec.events.begin();
      rec.ino = st.ino;
    }
    rec.mtime = st.mtimeMs;
    const baseline = first && !this.ready;
    if (baseline || rewrite) {
      // Only the recent tail matters for existing or replaced transcripts.
      rec.offset = Math.max(0, st.size - 4096);
      rec.skip = rec.offset > 0;
    }
    if (st.size === rec.offset) return;
    // Advance the cursor even while muted, without opening a child transcript.
    const meta = rec.events.suppressed ? undefined : await metadataAt(dir);
    if (this.stopped) return;
    rec.events.subsession ||= isSubsession(meta);
    if (rec.events.suppressed) {
      rec.events.begin();
      rec.offset = st.size;
      rec.tail = Buffer.alloc(0);
      rec.skip = false;
      return;
    }
    const details = !!this.options.details?.();
    const handle = await fsp.open(file, 'r');
    const events = [];
    const emit = (x) => events.push(x);
    const end = Math.min(st.size, rec.offset + MAX_BATCH);
    try {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, end - rec.offset));
      while (rec.offset < end && !this.stopped) {
        const n = (await handle.read(buf, 0, Math.min(end - rec.offset, buf.length), rec.offset))
          .bytesRead;
        if (!n) break;
        this.metrics.bytes += n;
        rows(rec, buf.subarray(0, n), rec.offset, (event, pos) => {
          if (!event || typeof event !== 'object') return;
          const stamp = time(event.timestamp);
          const old = baseline || (stamp && stamp < this.created - 1500);
          rec.events.ingest(event, pos, Date.now(), details && !old, old ? () => {} : emit);
          if (old && event.payload?.type === 'pending_interaction')
            rec.events.waiting.delete(event.payload.toolCallId);
        });
        rec.offset += n;
      }
    } finally {
      await handle.close();
    }
    if (this.stopped) return;
    if (rec.offset < st.size) {
      this.request(id);
    } else rec.events.flush(emit);
    if (!events.length || this.stopped || rec.events.suppressed) return;
    const title = this.options.titles?.() !== false && typeof meta?.title === 'string'
      ? meta.title.slice(0, 512) : '';
    for (const item of events) {
      this.metrics.events++;
      this.send({ ...item, id, title, subsession: rec.events.subsession });
    }
  }
}
module.exports = { Listener, rows };
