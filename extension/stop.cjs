'use strict';
// Copied into the project only on request. A Stop hook must never block the agent.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
let input = '',
  done = false;
const timeout = setTimeout(finish, 1500).unref();
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  if (input.length < 4 * 1024 * 1024) input += chunk;
});
process.stdin.on('end', finish).on('error', finish);
function finish() {
  if (done) return;
  done = true;
  clearTimeout(timeout);
  process.stdin.pause();
  try {
    let p = {};
    try {
      p = JSON.parse(input) || {};
    } catch {}
    if (p.agent_id || p.subExecutionId || /subagent/i.test(p.hook_event_name || '')) return;
    const id = p.session_id || p.sessionId || p.conversation_id || process.env.KIRO_SESSION_ID;
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) return;
    const turn = p.turn_id || p.turnId;
    const key = turn ? crypto.createHash('sha256').update(String(turn)).digest('hex').slice(0, 16) : 'x';
    const dir = path.join(__dirname, 'signals');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory()) return;
    const name = [Date.now(), crypto.randomBytes(6).toString('hex'), key, id].join('-') + '.done';
    fs.writeFileSync(path.join(dir, name), '', { flag: 'wx', mode: 0o600 });
    for (const old of fs
      .readdirSync(dir)
      .filter((n) => /^\d{13}-[a-f0-9]{12}-(?:x|[a-f0-9]{16})-[\w-]{1,128}\.done$/.test(n))
      .sort()
      .slice(0, -128)) {
      try {
        fs.unlinkSync(path.join(dir, old));
      } catch {}
    }
  } catch {}
}
