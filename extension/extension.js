'use strict';
const path = require('node:path');
const os = require('node:os');
const { rootKey, clean } = require('./events');
const { RemoteListener, sshWindow, remoteUri, validatePath } = require('./remote');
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
function decision(x, config, focused, muted) {
  const completion = x.kind === 'completed' || x.kind === 'ended' || x.crew;
  const mode = config.get('completion', 'always');
  const popup =
    !muted &&
    !['cancelled', 'subagent'].includes(x.kind) &&
    (!completion || mode === 'always' || (mode === 'background' && !focused));
  return { popup, sound: popup && config.get('sound', true) && normalizeVolume(config.get('volume', 60)) > 0 };
}
// Read only explicit user values once. Never copy untrusted workspace settings or edit old keys.
async function importPreferences(v, context) {
  const state = context.globalState;
  if (state.get('kiroTurn.importedA')) return;
  const cfg = v.workspace.getConfiguration('kiroTurn');
  const old = (key) => cfg.inspect(key)?.globalValue;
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
  let muted = false,
    gen = 0,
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
  function toggleCrew() {
    if (crew) {
      crew.dispose();
      crew = undefined;
      for (let i = history.length - 1; i >= 0; i--) if (history[i].crew) history.splice(i, 1);
    } else {
      const custom = (crewOptions().home || '').trim();
      if (custom && !path.isAbsolute(custom)) {
        void v.window.showWarningMessage('Crew 数据目录需要本机绝对路径。');
        return;
      }
      const home = process.env.KIROCREW_HOME;
      const dir =
        custom || (home && path.isAbsolute(home) ? home : path.join(path.dirname(base), 'crew'));
      const c = new CrewListener(
        path.join(dir, 'sessions'),
        (x) => {
          if (c === crew) show(x);
        },
        {
          titles,
          notifyWorkflowSubsessions,
        },
      );
      crew = c;
      c.start();
    }
    render();
    v.window.setStatusBarMessage(
      crew ? '已在本窗口开启本机 Crew 聊天提醒' : '已关闭本机 Crew 聊天提醒',
      3500,
    );
  }
  async function crewMenu() {
    const old = crewOptions();
    const choice = await v.window.showQuickPick(
      [
        {
          label: crew ? '关闭本机 Crew 提醒' : '开启本机 Crew 提醒',
          description: '仅当前窗口',
          key: 'toggle',
        },
        { label: '本机数据目录', description: old.home || '自动识别', key: 'home' },
        { label: '本机端口', description: String(old.port ?? 5476), key: 'port' },
      ],
      { title: 'Kiro Crew' },
    );
    if (!choice || disposed) return;
    if (choice.key === 'toggle') return toggleCrew();
    const dir = choice.key === 'home';
    const validateInput = (input) => {
      const val = input.trim();
      if (!val) return;
      if (dir) return !path.isAbsolute(val) ? '请输入本机绝对路径。' : undefined;
      if (!/^\d+$/.test(val) || Number(val) < 1 || Number(val) > 65535) return '端口范围为 1–65535。';
    };
    const answer = await v.window.showInputBox({
      title: dir ? 'Crew 数据目录' : 'Crew 端口',
      value: dir ? old.home || '' : String(old.port ?? 5476),
      prompt: dir ? '包含 sessions 的目录，留空恢复自动识别。' : '留空恢复为 5476。',
      validateInput,
    });
    if (answer === undefined || disposed || validateInput(answer)) return;
    const val = answer.trim();
    await context.globalState.update('kiroTurn.crew', {
      ...old,
      [choice.key]: dir ? val : Number(val) || 5476,
    });
    if (crew && dir && !disposed) {
      toggleCrew();
      toggleCrew();
    }
  }
  const bar = v.window.createStatusBarItem(v.StatusBarAlignment.Right, 60);
  bar.command = 'kiroTurn.menu';
  function render() {
    bar.text = muted
      ? '$(bell-slash) Kiro'
      : target && !active.length
        ? '$(warning) Kiro SSH'
        : '$(bell) Kiro';
    bar.tooltip =
      (muted ? '已暂停 · ' : '') +
      (target
        ? 'SSH · ' + target.alias + ' · ' + (active[0]?.info || '请设置远程会话目录')
        : 'Kiro 通知 · 打开菜单');
    bar.accessibilityInformation = {
      label:
        'Kiro 通知' +
        (muted ? '已暂停' : '') +
        '，最近 ' +
        history.length +
        ' 条事件' +
        (target ? '，SSH ' + target.alias : ''),
    };
    if (active.length || target || crew) bar.show();
    else bar.hide();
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
    render();
    const cfg = config();
    const d = decision(entry, cfg, v.window.state.focused, muted);
    log(entry.kind + ' popup=' + d.popup + ' sound=' + d.sound);
    if (d.sound) play(normalizeStyle(cfg.get('soundStyle', 'bell')), normalizeVolume(cfg.get('volume', 60)));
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
      render();
      return;
    }
    const project = folders.length === 1 ? folders[0].name : v.workspace.name || folders[0].name;
    const options = {
      titles,
      notifyWorkflowSubsessions,
      refresh: render,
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
      const dir = remoteUri(target, context.globalState?.get(target.store) || target.auto);
      if (!dir) {
        render();
        void Promise.resolve(
          v.window.showInformationMessage(
            'Kiro SSH 无法从项目路径确定远端主目录。请指定远程会话目录。',
            '设置目录',
          ),
        ).then((a) => {
          if (a === '设置目录' && ticket === gen && !disposed) return remotePath();
        });
        return;
      }
      listener = new RemoteListener(v, dir, feed, options);
    } else {
      const key = rootKey(folders.map((f) => f.uri.fsPath));
      listener = new Listener(path.join(base, key), feed, options);
    }
    active.push(listener);
    listener.start();
    render();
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
  async function remotePath() {
    if (!target) return v.window.showInformationMessage('请在 Remote SSH 窗口打开远程项目后再设置。');
    const ticket = gen;
    const value = await v.window.showInputBox({
      title: 'Kiro SSH · ' + target.alias,
      prompt:
        '输入远程主机上的会话根目录绝对路径，留空恢复自动识别。可在远端终端执行 echo "$HOME/.kiro/sessions" 查看。',
      placeHolder: '/home/dev/.kiro/sessions',
      value: context.globalState.get(target.store) || target.auto || '',
      validateInput: validatePath,
      ignoreFocusOut: true,
    });
    if (value === undefined || ticket !== gen || disposed || validatePath(value.trim())) return;
    await context.globalState.update(target.store, value.trim() || undefined);
    if (ticket === gen && !disposed) init();
  }
  function toggle() {
    muted = !muted;
    render();
    v.window.setStatusBarMessage(muted ? 'Kiro 通知已暂停，记录继续保留' : 'Kiro 通知已恢复', 2500);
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
    render();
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
      msg + ' · Hook 信号 ' + signals.reduce((n, h) => n + h.count, 0),
      '查看日志',
      ...(target ? ['设置远程会话目录'] : []),
    );
    if (action === '查看日志') output.show(true);
    if (action === '设置远程会话目录') await remotePath();
  }
  async function preview() {
    if (remoteHost)
      return v.window.showWarningMessage('提示音需要本机 UI 扩展。请在本机安装 Kiro Turn Notifier 并重载窗口。');
    const cfg = config();
    const volume = normalizeVolume(cfg.get('volume', 60));
    if (cfg.get('sound', true) && !muted && volume > 0) play(normalizeStyle(cfg.get('soundStyle', 'bell')), volume);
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
  async function tools() {
    const ticket = gen;
    const pick = await v.window.showQuickPick(
      [
        { label: '$(pulse) 监听状态', run: check },
        { label: '$(bell) 测试通知', run: preview },
        ...(target
          ? [{ label: '$(remote) SSH 会话目录', description: target.alias, run: remotePath }]
          : []),
        { label: '$(plug) 项目 Stop Hook', run: hooks },
        { label: '$(comment) 本机 Crew', description: crew ? '已开启' : '已关闭', run: crewMenu },
      ],
      { title: '连接与诊断' },
    );
    if (!disposed && gen === ticket) return pick?.run();
  }
  async function menu() {
    const ticket = gen;
    const pick = await v.window.showQuickPick(
      [
        { label: '$(history) 最近会话', run: recent },
        {
          label: muted ? '$(bell) 恢复提醒' : '$(bell-slash) 暂停提醒',
          description: '仅当前窗口',
          run: toggle,
        },
        { label: '$(tools) 连接与诊断', run: tools },
      ],
      { title: 'Kiro 通知' },
    );
    if (!disposed && gen === ticket) return pick?.run();
  }
  context.subscriptions.push(
    output,
    bar,
    ...Object.entries({
      recent,
      menu,
      tools,
      check,
      toggle,
      preview,
      remotePath,
      toggleCrew,
      hooks,
    }).map(([key, fn]) => v.commands.registerCommand('kiroTurn.' + key, fn)),
    ...(v.window.onDidChangeActiveColorTheme ? [v.window.onDidChangeActiveColorTheme(render)] : []),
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
      if (e.affectsConfiguration('kiroTurn')) render();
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
  return { active, show, history };
}
exports.activate = async (context) => {
  const v = require('vscode');
  let protectTitle = false;
  try {
    await importPreferences(v, context);
  } catch {
    protectTitle = true;
    void v.window.showWarningMessage('未能读取旧设置。本次已隐藏会话标题，请检查用户设置并重载窗口。');
  }
  attach(v, context, path.join(os.homedir(), '.kiro', 'sessions'), { protectTitle });
};
exports.test = { attach, openChat, decision, icons, eventIcon, importPreferences };
