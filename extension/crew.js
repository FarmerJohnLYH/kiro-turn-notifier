'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { clean, time, isSubsession } = require('./events');
const pattern = /^(?:dashboard_)?(chat-\d{1,16}-\d{1,20})\.jsonl$/;
const max = 512 * 1024;
function crewLink(id, port) {
  if (!/^chat-\d{1,16}-\d{1,20}$/.test(id) || !Number.isInteger(port) || port < 1 || port > 65535)
    return;
  return 'http://localhost:' + port + '/chat?sid=' + encodeURIComponent(id);
}
function digest(row) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([row.meta?.mid || row.mid || null, row.ts, row.content]))
    .digest('hex');
}
async function part(file, start, length) {
  const b = Buffer.alloc(length);
  const n = await file.read(b, 0, length, start);
  return b.toString('utf8', 0, n.bytesRead);
}
// Crew keeps session metadata on the first line of the transcript itself.
// Probe a bounded prefix before loading the reply tail.
async function headerAt(file, size) {
  const limit = Math.min(size, max);
  for (let n = Math.min(512, limit); n; n = Math.min(n * 4, limit)) {
    const prefix = await part(file, 0, n);
    const end = prefix.indexOf('\n');
    if (end >= 0 || n === limit) {
      try {
        return JSON.parse(end < 0 ? prefix : prefix.slice(0, end));
      } catch {
        return;
      }
    }
  }
}
// Crew can atomically rewrite the transcript on every save. Compare reply
// identities, not file offsets. Only user-requested dashboard chats qualify.
class CrewListener {
  constructor(root, send, options = {}) {
    this.root = root;
    this.send = send;
    this.options = options;
    this.seen = new Map();
    this.info = 'Crew · 初始化中';
    this.metrics = { events: 0, errors: 0 };
    this.ready = false;
  }
  start() {
    void this.scan();
    this.poll = setInterval(() => void this.scan(), 3000);
  }
  dispose() {
    this.stopped = true;
    clearInterval(this.poll);
    this.seen.clear();
  }
  async scan() {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      const dirents = await fs.promises.readdir(this.root, { withFileTypes: true });
      for (const f of dirents) {
        if (this.stopped) return;
        const match = pattern.exec(f.name);
        if (!match || !f.isFile()) continue;
        try {
          await this.read(f.name, match[1]);
        } catch (err) {
          if (err.code !== 'ENOENT') this.metrics.errors++;
        }
      }
      this.ready = true;
      this.info = 'Crew · ' + this.seen.size + ' 个本机聊天';
    } catch (e) {
      if (e.code === 'ENOENT') {
        this.ready = true;
        this.info = 'Crew · 等待本机会话目录';
      } else {
        this.metrics.errors++;
        this.info = 'Crew · 目录无法读取';
      }
    } finally {
      this.busy = false;
    }
  }
  async read(name, id) {
    const p = path.join(this.root, name);
    const st = await fs.promises.lstat(p);
    if (!st.isFile() || this.stopped) return;
    const key = [st.size, st.mtimeMs, st.ino].join('/');
    const rec = this.seen.get(name) || { ids: new Set() };
    if (rec.key === key) return;
    if (rec.subsession && !this.options.notifyWorkflowSubsessions?.()) {
      rec.key = key;
      return;
    }
    const h = await fs.promises.open(p, 'r');
    let tail,
      title = '';
    try {
      const meta = await headerAt(h, st.size);
      rec.subsession = isSubsession(meta) || (meta?._type === 'metadata' &&
        typeof meta.created_by === 'string' && !!meta.created_by.trim());
      if (rec.subsession && !this.options.notifyWorkflowSubsessions?.()) {
        rec.key = key;
        this.seen.set(name, rec);
        return;
      }
      if (this.options.titles?.() !== false) title = clean(meta?.title, 100);
      const offset = Math.max(st.size - max, 0);
      tail = await part(h, offset, st.size - offset);
      if (offset) tail = tail.slice(tail.indexOf('\n') + 1);
    } finally {
      await h.close();
    }
    if (this.stopped) return;
    let latest;
    for (const line of tail.split('\n')) {
      if (!line.trim()) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (
        row?.role !== 'assistant' ||
        typeof row.content !== 'string' ||
        !row.content.trim() ||
        row.meta?.streaming ||
        row.streaming ||
        row.meta?.cls === 'system_notice'
      )
        continue;
      latest = row;
    }
    if (latest) {
      const stamp = digest(latest);
      latest = rec.ids.has(stamp) ? undefined : latest;
      rec.ids.add(stamp);
      if (rec.ids.size > 256) rec.ids.delete(rec.ids.values().next().value);
    }
    rec.key = key;
    this.seen.set(name, rec);
    if (!latest) return;
    const at = time(latest.ts) || Date.now();
    if (rec.lastAt && at < rec.lastAt) return;
    rec.lastAt = at;
    if (!this.ready) return;
    this.metrics.events++;
    this.send({
      id,
      title,
      project: 'Kiro Crew',
      kind: 'ended',
      crew: true,
      subsession: rec.subsession,
      at,
      detail: this.options.details?.() ? clean(latest.content.slice(-125), 125) : '',
    });
  }
}
module.exports = { CrewListener, crewLink };
