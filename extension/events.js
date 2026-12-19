'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
function rootKey(paths, win = process.platform === 'win32') {
  const normalized = paths.map((input) => {
    const s = input.replace(/\\/g, '/');
    let p = path.posix.normalize(s);
    if (win && s.startsWith('//') && !p.startsWith('//')) p = '/' + p;
    if (p !== '/' && !/^[a-z]:\/$/i.test(p)) p = p.replace(/\/+$/, '');
    return win ? p.toLowerCase() : p;
  });
  return crypto.createHash('sha256').update(normalized.sort().join('\0')).digest('hex').slice(0, 16);
}
function clean(x, max = 90) {
  if (typeof x !== 'string') return '';
  // Keep untrusted text out of markdown command links and codicon syntax.
  return Array.from(
    x
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
      .replace(/[\[\]$<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, max)
    .join('');
}
function time(x) {
  const n = typeof x === 'number' ? x : typeof x === 'string' ? Date.parse(x) : NaN;
  return Number.isFinite(n) && n > 0 ? (n < 1e11 ? n * 1000 : n) : 0;
}
function lastSentence(x) {
  if (typeof x !== 'string') return '';
  const lines = x.slice(-1500).trim().split(/\r?\n/);
  const parts = lines
    .at(-1)
    .split(/(?<=[。！？])|(?<=[.?!])\s+/u)
    .filter((t) => t.trim());
  return clean(parts.at(-1), 125);
}
function outcome(p) {
  if (p.stopDetails?.refusal) return 'failed';
  switch (p.stopReason) {
    case 'end_turn':
      return 'completed';
    case 'canceled':
    case 'cancelled':
    case 'aborted':
      return 'cancelled';
    case 'error':
    case 'failed':
    case 'timeout':
    case 'limit':
    case 'refusal':
    case 'max_tokens':
    case 'max_turn_requests':
      return 'failed';
    default:
      return 'ended';
  }
}
// Kiro stores workflow steps beside user sessions. A manual fork or rewind can
// also have a parentSessionId, and the launching chat may have workflows enabled.
function isSubsession(data) {
  const kiro = data?._meta?.kiro;
  const role = kiro?.serverSession?.role;
  const step = kiro?.workflow;
  if (role === 'workflow-step' || role === 'subagent') return true;
  if (data?.createdReason === 'subagent' || kiro?.createdReason === 'subagent') return true;
  if (step?.role === 'parent' || step?.type === 'parent') return false;
  return step?.type === 'step' || step?.role === 'step' ||
    (typeof step?.workflowId === 'string' && !!step.workflowId.trim());
}
class Events {
  constructor(notifyWorkflowSubsessions = () => false) {
    this.notifyWorkflowSubsessions = notifyWorkflowSubsessions;
    this.subsession = false;
    this.seen = new Set();
    this.waiting = new Map();
    this.sent = new Set();
    this.begin();
  }
  get suppressed() {
    return this.subsession && !this.notifyWorkflowSubsessions();
  }
  begin(at, turn) {
    this.at = at;
    this.turn = turn;
    this.detail = '';
    this.waiting.clear();
    this.sent.clear();
  }
  remember(key) {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value);
    return true;
  }
  ingest(event, offset, now, details, emit) {
    const p = event?.payload;
    if (!p || p.subExecutionId) return;
    // Older or partially written session.json files may only have a row stamp.
    this.subsession ||= isSubsession(event) || isSubsession(p);
    if (this.suppressed) return;
    const at = time(event.timestamp) || now;
    if (!details) this.detail = '';
    const key =
      event.id || (event.timestamp ? String(event.timestamp) + '/' + (p.toolCallId || '') : offset);
    switch (p.type) {
      case 'turn_start':
        if (this.remember('begin:' + key)) this.begin(at, p.turnId);
        return;
      case 'assistant':
        if (
          details &&
          (!p.operationType || p.operationType === 'Say') &&
          !p.reasoningRedactedContent &&
          (!this.turn || !p.turnId || this.turn === p.turnId)
        )
          this.detail = lastSentence(p.content);
        return;
      case 'sub_agent_complete':
        if (this.notifyWorkflowSubsessions() && this.remember('sub:' + (p.subSessionId || key)))
          emit({ kind: 'subagent', at, detail: details ? clean(p.status) : '' });
        return;
      case 'pending_interaction': {
        if (!p.toolCallId || !['tool_approval', 'user_input'].includes(p.interactionType)) return;
        if (!this.remember('wait:' + key)) return;
        const ticket = p.toolCallId + '/' + (p.consentRound ?? 0);
        if (this.sent.has(ticket)) return;
        this.waiting.set(p.toolCallId, {
          kind: p.interactionType === 'tool_approval' ? 'approval' : 'question',
          ticket,
          at,
          detail: details ? clean(p.question, 125) : '',
        });
        return;
      }
      case 'interaction_resolved':
        this.waiting.delete(p.toolCallId);
        return;
      case 'turn_end': {
        if (p.boundarySource === 'recovered') {
          this.begin();
          return;
        }
        if (!this.remember('end:' + (p.turnId || key))) return;
        const valid = !this.turn || !p.turnId || this.turn === p.turnId;
        const duration = valid && this.at && at >= this.at ? at - this.at : undefined;
        const kind = outcome(p);
        emit({
          kind,
          at,
          duration,
          turnId: p.turnId || this.turn,
          detail: details ? (kind === 'failed' ? clean(p.stopReason) : valid ? this.detail : '') : '',
        });
        if (valid) this.begin();
      }
    }
  }
  flush(emit) {
    for (const item of this.waiting.values()) {
      this.sent.add(item.ticket);
      const { ticket, ...rest } = item;
      emit(rest);
    }
    this.waiting.clear();
  }
}
module.exports = { Events, rootKey, time, clean, outcome, isSubsession };
