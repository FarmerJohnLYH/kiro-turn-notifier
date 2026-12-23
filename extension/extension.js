'use strict';
const path = require('node:path');
const os = require('node:os');
const { rootKey, clean } = require('./events');
const { RemoteListener, sshWindow, remoteUri } = require('./remote');
const { CrewListener, crewLink } = require('./crew');
const { Listener } = require('./listener');
const { makeSound, normalizeVolume, normalizeStyle } = require('./sound');
const { configure, Signals, Merge } = require('./hooks');
const icons = {
  completed: '✅',
  ended: '⏹️',
  approval: '🔐',
  question: '❓',
  failed: '⚠️',
  cancelled: '🚫',
  subagent: '🔀',
  crew: '💬',
  waiting: '⏳',
};
const eventIcon = (x) => icons[x.crew ? 'crew' : x.generic ? 'waiting' : x.kind] || '🔔';
const VIEW = 'kiroAgent.viewSession',
  SWITCH = 'kiroAgent.sessions.switch',
  FOCUS = 'kiroAgent.chatView.focus';

// A UI extension cannot discover a workspace extension with getExtension().
// Commands, however, are routed to the owning extension host in this window.
async function openRemoteChat(v, item, log, current) {
  const select = async () => {
    const result = await v.commands.executeCommand(SWITCH, item.id);
    if (result === false || result?.accepted === false) {
      return result?.reason === 'noSurface' ? 'noSurface' : 'declined';
    }
    if (result?.sessionId !== undefined && result.sessionId !== item.id) return 'mismatch';
    // Older builds return void. Don't issue a second switch on success.
    return 'sent';
  };
  // Kiro's "remote" source means cloud, not SSH. Passing undefined for
  // ownerWindowId inside a command argument array can become null over RPC.
  let state = await select().catch(() => 'unavailable');
  if (!current()) return false;
  if (state === 'noSurface' || state === 'unavailable') {
    // The webview can still be starting, especially on SSH reconnect.
    let commands = [];
    if (state === 'unavailable' && v.commands.getCommands) {
      try {
        commands = await v.commands.getCommands(true);
      } catch {
        // Command discovery can fail while the remote host is reconnecting.
      }
    }
    if (!current()) return false;
    if (state === 'noSurface' || (commands.includes(FOCUS) && !commands.includes(VIEW))) {
      try {
        await v.commands.executeCommand(FOCUS);
        // Focusing the view doesn't mean its session manager has been created.
        // Retry only a confirmed noSurface, never a successful or ambiguous dispatch.
        for (const delay of [0, 200, 600, 1200, 1800]) {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          if (!current()) return false;
          state = await select();
          if (state !== 'noSurface') break;
        }
      } catch {
        // Keep an explicit refusal distinct from an unavailable legacy command.
      }
    }
  }
  log(SWITCH + ' · ' + state);
  // viewSession returns void even when no UI exists. Never mask a refusal.
  if (state !== 'unavailable') return state === 'sent';
  if (!current()) return false;
  try {
    const result = await v.commands.executeCommand(VIEW, item.id, ...(item.title ? [item.title] : []));
    if (result === false || result?.accepted === false) return false;
    log('已调用 ' + VIEW);
    return true;
  } catch {
    log(VIEW + ' 不可用');
    return false;
  }
}

async function openChat(v, item, log = () => {}, current = () => true) {
  if (item.ssh) return openRemoteChat(v, item, log, current);
  for (const [command, args] of [
    [VIEW, item.title ? [item.id, item.title] : [item.id]],
    [SWITCH, [item.id, undefined, 'local']],
  ]) {
    if (!current()) return false;
    try {
      const result = await v.commands.executeCommand(command, ...args);
      if (result === false || result?.accepted === false) throw Error('declined');
      log('已调用 ' + command);
      return true;
    } catch {
      log(command + ' 不可用或未接受请求');
    }
  }
  void v.window.showWarningMessage(
    '未能打开原会话。请在 Kiro 历史记录查找 #' +
      item.id.slice(-6) +
      '，或查看 Kiro Turn Notifier 输出。',
  );
  return false;
}
function decision(x, config, focused) {
  const completion = x.kind === 'completed' || x.kind === 'ended' || x.crew;
  const mode = config.get('completion', 'always');
  const popup =
    mode !== 'silent' &&
    !['cancelled', 'subagent'].includes(x.kind) &&
    (!completion || mode === 'always' || (mode === 'background' && !focused));
  return { popup, sound: popup && normalizeVolume(config.get('volume', 60)) > 0 };
}
// Read only explicit user values once. Never copy untrusted workspace settings or edit old keys.
async function importPreferences(v, context) {
  const state = context.globalState;
  const cfg = v.workspace.getConfiguration('kiroTurn');
  const old = (key) => cfg.inspect(key)?.globalValue;
  // Existing 1.1.2 users already ran the original migration. Preserve their
  // mute preference once, even when an earlier nonzero volume was stored.
  if (!state.get('kiroTurn.volumeImported')) {
    if (old('sound') === false && old('volume') !== 0)
      await cfg.update('volume', 0, v.ConfigurationTarget.Global);
    await state.update('kiroTurn.volumeImported', true);
  }
  if (state.get('kiroTurn.importedA')) return;
  const set = async (key, value) => {
    if (old(key) === undefined) await cfg.update(key, value, v.ConfigurationTarget.Global);
  };
  if (old('showTitle') === false) await set('hideTitle', true);
  if (old('completed.level') === 'off') await set('completion', 'history');
  else if (old('backgroundOnly') === true) await set('completion', 'background');
  if (!state.get('kiroTurn.crew')) {
    const home = old('crewHome'),
      port = old('crewPort');
    const options = {};
    if (typeof home === 'string' && path.isAbsolute(home)) options.home = home;
    if (Number.isInteger(port) && port >= 1 && port <= 65535) options.port = port;
    if (Object.keys(options).length) await state.update('kiroTurn.crew', options);
  }
  await state.update('kiroTurn.importedA', true);
}
function attach(v, context, base, opts = {}) {
  const history = [],
    active = [];
  const output = v.window.createOutputChannel('Kiro Turn Notifier');
  const log = (msg) => {
    if (!disposed) output.appendLine(new Date().toISOString() + ' ' + msg);
  };
  const config = () => v.workspace.getConfiguration('kiroTurn');
  const titles = () => !opts.protectTitle && !config().get('hideTitle', false);
  const notifyWorkflowSubsessions = () => config().get('notifyWorkflowSubsessions', false) === true;
  let childrenSince = 0;
  function allow(item) {
    if (!item.subsession && item.kind !== 'subagent') return true;
    return notifyWorkflowSubsessions() && (item.at ?? Date.now()) >= childrenSince;
  }
  const crewOptions = () => context.globalState?.get('kiroTurn.crew') || {};
  let gen = 0,
    navigation = 0,
    disposed = false;
  // remoteName describes the window, not where this extension is running.
  const remoteHost =
    !!v.env.remoteName && !!v.ExtensionKind &&
    context.extension?.extensionKind === v.ExtensionKind.Workspace;
  const play = opts.play || (remoteHost
    ? () => log('提示音未播放：请将扩展安装在本机，而非 SSH 主机。')
    : makeSound(log));
  log('提示音运行端: ' + (remoteHost ? 'remote workspace' : 'local UI') + ' · ' + process.platform);
  let target, crew, merge;
  const signals = [];
  const cliId = (item) =>
    /^(?:sess_[a-zA-Z0-9_-]{1,120}|[a-f0-9]{8}-[a-f0-9-]{27})$/i.test(item.id) && !item.crew;
  const hasEditor = () =>
    !v.extensions ||
    /kiro/i.test(v.env.appName || '') ||
    v.extensions.getExtension('kiro.kiro-for-vscode') ||
    v.extensions.getExtension('kiro.kiroAgent');
  function primary(x) {
    if (x.crew) return '打开 Crew';
    // The window can receive an event before remote command registration finishes.
    if (!x.ssh && !hasEditor() && cliId(x)) return '用 CLI 恢复';
    if (x.generic || x.kind === 'failed') return '查看会话';
    if (x.kind === 'approval') return '查看请求';
    if (x.kind === 'question') return '去回答';
    if (x.kind === 'subagent') return '打开主会话';
    return '打开会话';
  }
  async function navigate(item, action = primary(item)) {
    if (disposed) return;
    const request = ++navigation;
    if (item.crew) {
      if (!crew) return;
      const url = crewLink(item.id, crewOptions().port ?? 5476);
      if (url && (await v.env.openExternal(v.Uri.parse(url)))) return;
      void v.window.showWarningMessage('无法打开本机 Crew，请确认 Gateway 正在运行并检查端口。');
      return;
    }
    if (action === '用 CLI 恢复' && cliId(item)) {
      // Separate process, explicit arguments, no shell injection into a user's terminal.
      try {
        const terminal = v.window.createTerminal({
          name: 'Kiro CLI · ' + item.id.slice(-6),
          cwd: item.folder || v.workspace.workspaceFolders?.[0]?.uri,
          shellPath: 'kiro-cli',
          shellArgs: ['chat', '--resume-id', item.id],
        });
        terminal.show();
      } catch {
        void v.window.showWarningMessage(
          '无法启动 Kiro CLI，请确认项目所在机器的终端可以运行 kiro-cli。',
        );
      }
      return;
    }
    const ticket = gen;
    const current = () => !disposed && gen === ticket && request === navigation;
    const opened = await openChat(v, item, log, current);
    if (opened || !item.ssh || !current()) return;
    const fallback = await v.window.showWarningMessage(
      '无法打开 SSH 会话 #' + item.id.slice(-6) +
        '。请确认远端已启用 Kiro 并已登录，打开 Kiro 侧栏后从最近会话重试。',
      ...(cliId(item) ? ['用 CLI 恢复'] : []),
    );
    if (fallback === '用 CLI 恢复' && cliId(item) && current()) return navigate(item, fallback);
  }
  function syncCrew() {
    const enabled = !remoteHost && config().get('crewEnabled', false) === true;
    if (enabled === Boolean(crew)) return;
    if (!enabled) {
      crew.dispose();
      crew = undefined;
      for (let i = history.length - 1; i >= 0; i--) if (history[i].crew) history.splice(i, 1);
      return;
    }
    const custom = crewOptions().home;
    const home = process.env.KIROCREW_HOME;
    const dir = [custom, home].find((s) => typeof s === 'string' && path.isAbsolute(s))
      || path.join(path.dirname(base), 'crew');
    const listener = new CrewListener(
      path.join(dir, 'sessions'),
      (x) => {
        // The machine setting applies to multiple windows. Only the last
        // active window delivers the same local Crew reply.
        if (listener === crew && v.window.state.active !== false) show(x);
      },
      { titles, notifyWorkflowSubsessions },
    );
    crew = listener;
    crew.start();
  }

  function label(x) {
    const title = titles() ? clean(x.title, 65) : '';
    return eventIcon(x) + ' ' + (title || '#' + x.id.slice(-6));
  }
  function source(x) {
    return [clean(x.project, 40), x.host ? 'SSH ' + clean(x.host, 32) : ''].filter(Boolean).join(' · ');
  }
  function messageFor(x) {
    return [label(x), source(x)].filter(Boolean).join(' · ');
  }
  function show(item) {
    if (disposed || !allow(item)) return;
    const ticket = gen;
    // Only keep a title, ID and event metadata. Do not retain question or reply previews.
    const { detail, ...entry } = item;
    if (!titles()) entry.title = '';
    history.unshift(entry);
    if (history.length > 50) history.pop();
    const cfg = config();
    const d = decision(entry, cfg, v.window.state.focused);
    log(entry.kind + ' popup=' + d.popup + ' sound=' + d.sound);
    if (d.sound && !opts.protectSound) play(normalizeStyle(cfg.get('soundStyle', 'bell')), normalizeVolume(cfg.get('volume', 60)));
    if (!d.popup) return;
    const message = messageFor(entry);
    const action = primary(entry);
    const notify = entry.kind === 'failed' ? 'showWarningMessage' : 'showInformationMessage';
    void Promise.resolve(v.window[notify](message, action))
      .then((answer) => {
        if (answer !== action || disposed) return;
        if (ticket !== gen) {
          void v.window.showWarningMessage('工作区已改变，请从原项目访问该会话。');
          return;
        }
        return navigate(entry, answer);
      })
      .catch(() => log('通知调用失败'));
  }
  function sessionUri() {
    const paths = config().get('sshSessionDirectories', {});
    if (paths && typeof paths === 'object' && !Array.isArray(paths)) {
      for (const key of [target.uri.authority, target.settingKey]) {
        if (!Object.hasOwn(paths, key)) continue;
        const value = paths[key];
        // An explicit blank resets to automatic detection, even for upgrades.
        return remoteUri(target, value === '' ? target.auto : value);
      }
    }
    return remoteUri(target, context.globalState?.get(target.store) || target.auto);
  }
  function openDirectorySettings() {
    return v.commands.executeCommand('workbench.action.openSettings', '@id:kiroTurn.sshSessionDirectories');
  }
  function init() {
    gen++;
    merge?.dispose();
    for (const h of signals.splice(0)) h.dispose();
    for (const listener of active.splice(0)) listener.dispose();
    history.length = 0;
    const folders = v.workspace.workspaceFolders || [];
    target = sshWindow(v, folders);
    if (
      !folders.length ||
      (!target && (v.env.remoteName || folders.some((f) => f.uri.scheme !== 'file')))
    ) {
      return;
    }
    const project = folders.length === 1 ? folders[0].name : v.workspace.name || folders[0].name;
    const options = {
      titles,
      notifyWorkflowSubsessions,
      log,
    };
    const ticket = gen;
    const host = target?.alias;
    let listener;
    const notify = (x) => {
      if (ticket === gen && !disposed) show({ ...x, project, host });
    };
    merge = new Merge(notify, target ? 5500 : 1600);
    const feed = (x) => {
      if (ticket === gen && !disposed && allow(x)) merge.add(x);
    };
    if (v.workspace.fs && v.Uri?.joinPath)
      for (const f of folders) {
        const h = new Signals(v, f.uri, async (x) => {
          if (ticket !== gen || disposed) return;
          const enabled = notifyWorkflowSubsessions();
          if (target && listener) {
            listener.dirty.add(x.id);
            void listener.scan(false);
          } else if (listener) listener.request();
          // Legacy hooks only carry an ID. Exclude unclassified/child markers
          // before pairing so a rejected marker cannot consume a later turn.
          try {
            const child = await listener?.isChild(x.id);
            if (child !== false && !enabled) return;
            feed({ ...x, ssh: !!target, folder: f.uri, subsession: child !== false });
          } catch {
            log('无法确认 Stop Hook 的会话类型，等待会话日志');
          }
        });
        signals.push(h);
        h.start();
      }
    if (target) {
      const dir = sessionUri();
      if (!dir) {
        if (config().get('completion', 'always') !== 'silent') {
          void Promise.resolve(v.window.showInformationMessage(
            '请为 SSH 主机 ' + target.settingKey + ' 设置有效的会话目录。',
            '打开设置',
          )).then((answer) => {
            if (answer === '打开设置' && ticket === gen && !disposed) return openDirectorySettings();
          }).catch(() => log('无法打开 SSH 会话目录设置'));
        }
        return;
      }
      listener = new RemoteListener(v, dir, feed, options);
    } else {
      const key = rootKey(folders.map((f) => f.uri.fsPath));
      listener = new Listener(path.join(base, key), feed, options);
    }
    active.push(listener);
    listener.start();
    log(target ? '已启动 SSH 工作区监听' : '已启动本地工作区监听');
  }
  async function hooks() {
    const folders = v.workspace.workspaceFolders || [];
    if (
      !v.workspace.isTrusted ||
      !folders.length ||
      (!target && (v.env.remoteName || folders.some((f) => f.uri.scheme !== 'file')))
    )
      return v.window.showWarningMessage('请打开受信任的本地或 SSH 项目。');
    const ticket = gen;
    const f = folders.length === 1 ? folders[0] : await v.window.showWorkspaceFolderPick();
    if (!f || ticket !== gen) return;
    const choice = await v.window.showQuickPick(['安装 Stop Hook', '移除 Stop Hook'], {
      placeHolder: f.name + ' · 在 .kiro 中配置本项目 Hook，需要项目所在机器的 Node.js',
    });
    if (!choice || ticket !== gen || disposed) return;
    const remove = choice === '移除 Stop Hook';
    try {
      await configure(v, f.uri, remove);
      void v.window.showInformationMessage(
        remove
          ? '已移除通知 Hook。请新开会话。'
          : '已写入项目 .kiro 目录。请在 Kiro 中检查并按需信任 Hook，再新开会话。',
      );
    } catch (e) {
      void v.window.showWarningMessage(
        'Hook 配置未完成，请检查目录权限、同名文件和符号链接。已有文件不会被覆盖。',
      );
    }
  }
  async function recent() {
    if (!history.length) {
      const a = await v.window.showInformationMessage('暂无会话动态。', '测试通知');
      if (a === '测试通知' && !disposed) await preview();
      return;
    }
    const ticket = gen;
    const choices = history.map((x) => ({
      label: label(x),
      description: source(x) + ' · ' + new Date(x.at).toLocaleTimeString(),
      item: x,
    }));
    const pick = await v.window.showQuickPick(choices, { placeHolder: '选择会话' });
    if (!pick || ticket !== gen || disposed) return;
    const x = pick.item;
    let action = primary(x);
    // In SSH history, selecting the row goes straight to its Kiro session.
    if (!x.ssh && cliId(x) && hasEditor())
      action = await v.window.showQuickPick([action, '用 CLI 恢复'], { placeHolder: '选择打开方式' });
    if (action && ticket === gen && !disposed) await navigate(x, action);
  }
  async function check() {
    const commands = await v.commands.getCommands(true);
    const ok = [VIEW, SWITCH].filter((k) => commands.includes(k));
    const desc = (crew ? [...active, crew] : active)
      .map((l) => path.basename(l.root) + ' · ' + l.info + ' · 已检测 ' + l.metrics.events + ' 个事件')
      .join(' / ');
    for (const l of crew ? [...active, crew] : active) log(JSON.stringify(l.metrics));
    const msg = desc
      ? desc + '。跳转命令 ' + (ok.join(', ') || '暂未注册')
      : target
        ? 'SSH · 请先设置远程会话目录。'
        : '请打开受信任的本地项目或 Remote SSH 远程项目。';
    const action = await v.window.showInformationMessage(
      msg + (target ? ' · SSH 主机标识 ' + target.settingKey : '') + ' · Hook 信号 ' + signals.reduce((n, h) => n + h.count, 0),
      '查看日志',
      ...(target ? ['设置远程会话目录'] : []),
    );
    if (action === '查看日志') output.show(true);
    if (action === '设置远程会话目录') await openDirectorySettings();
  }
  async function preview() {
    if (remoteHost)
      return v.window.showWarningMessage('提示音需要本机 UI 扩展。请在本机安装 Kiro Turn Notifier 并重载窗口。');
    const cfg = config();
    const volume = normalizeVolume(cfg.get('volume', 60));
    if (!opts.protectSound && cfg.get('completion', 'always') !== 'silent' && volume > 0)
      play(normalizeStyle(cfg.get('soundStyle', 'bell')), volume);
    const last = history[0];
    const ticket = gen;
    if (!last) {
      const answer = await v.window.showInformationMessage(
        'Kiro Turn Notifier | 测试通知 · 尚无新事件。完成一轮聊天后可以测试跳转。',
        '检查监听状态',
      );
      if (answer === '检查监听状态' && !disposed) await check();
      return;
    }
    const pick = await v.window.showInformationMessage('测试通知 · ' + messageFor(last), primary(last));
    if (pick && ticket === gen && !disposed) await navigate(last, pick);
  }
  context.subscriptions.push(
    output,
    ...Object.entries({ recent, preview, check, hooks }).map(([key, fn]) =>
      v.commands.registerCommand('kiroTurn.' + key, fn)),
    v.workspace.onDidChangeWorkspaceFolders(init),
    v.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('kiroTurn.hideTitle') && !titles()) {
        for (const entry of history) entry.title = '';
      }
      if (e.affectsConfiguration('kiroTurn.notifyWorkflowSubsessions')) {
        if (notifyWorkflowSubsessions()) childrenSince = Date.now();
        else {
          merge?.forgetChildren();
          for (let i = history.length - 1; i >= 0; i--)
            if (!allow(history[i])) history.splice(i, 1);
        }
        for (const listener of active) void listener.scan();
        void crew?.scan();
      }
      if (e.affectsConfiguration('kiroTurn.crewEnabled')) syncCrew();
      if (target && e.affectsConfiguration('kiroTurn.sshSessionDirectories') &&
          sessionUri()?.path !== active[0]?.uri?.path) init();
    }),
    {
      dispose() {
        disposed = true;
        crew?.dispose();
        merge?.dispose();
        for (const h of signals) h.dispose();
        for (const l of active) l.dispose();
        history.length = 0;
      },
    },
  );
  init();
  syncCrew();
  return { active, show, history };
}
exports.activate = async (context) => {
  const v = require('vscode');
  let protectTitle = false;
  try {
    await importPreferences(v, context);
  } catch {
    protectTitle = true;
    void v.window.showWarningMessage('未能读取旧设置。本次已隐藏标题并静音，请检查用户设置并重载窗口。');
  }
  attach(v, context, path.join(os.homedir(), '.kiro', 'sessions'), { protectTitle, protectSound: protectTitle });
};
exports.test = { attach, openChat, decision, icons, eventIcon, importPreferences };
