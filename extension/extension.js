'use strict';
const path = require('node:path');
const os = require('node:os');
const { rootKey, clean } = require('./events');
const { RemoteListener, sshWindow, remoteUri, validatePath } = require('./remote');
const { CrewListener, crewLink } = require('./crew');
const { Listener } = require('./listener');
const { makeSound } = require('./sound');
const { configure, Signals, Merge } = require('./hooks');
const labels = {
  completed: '✅ 已完成',
  ended: '本轮结束',
  approval: '🔔 待批准',
  question: '❓ 等你回答',
  cancelled: '已取消',
  failed: '⚠️ 异常或中止',
  subagent: '子任务结束',
};
const VIEW = 'kiroAgent.viewSession',
  SWITCH = 'kiroAgent.sessions.switch';
async function openChat(v, item, log = () => {}) {
  for (const [command, args] of [
    [VIEW, item.title ? [item.id, item.title] : [item.id]],
    [SWITCH, item.ssh ? [item.id] : [item.id, undefined, 'local']],
  ]) {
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
  const group = x.kind === 'ended' ? 'completed' : x.kind;
  const mode = config.get(group + '.level', ['cancelled', 'subagent'].includes(group) ? 'off' : 'popup');
  const tooFast =
    group === 'completed' && x.duration != null && x.duration < config.get('minSeconds', 0) * 1000;
  const quiet = muted || tooFast || (focused && config.get('backgroundOnly', false));
  return {
    popup: !quiet && ['popup', 'both'].includes(mode),
    sound: !quiet && ['sound', 'both'].includes(mode),
    preset: config.get(
      group + '.sound',
      group === 'failed' ? 'warning' : ['approval', 'question'].includes(group) ? 'prompt' : 'bell',
    ),
  };
}
function attach(v, context, base, opts = {}) {
  const history = [],
    active = [];
  const output = v.window.createOutputChannel('Kiro Turn Notifier');
  const log = (msg) => {
    if (!disposed) output.appendLine(new Date().toISOString() + ' ' + msg);
  };
  const play = opts.play || makeSound(log);
  const config = () => v.workspace.getConfiguration('kiroTurn');
  let muted = false,
    gen = 0,
    disposed = false;
  let target, crew, merge;
  const signals = [];
  const cliId = (item) =>
    /^(?:sess_[a-zA-Z0-9_-]{1,120}|[a-f0-9]{8}-[a-f0-9-]{27})$/i.test(item.id) && !item.crew;
  const hasEditor = () =>
    !v.extensions ||
    /kiro/i.test(v.env.appName || '') ||
    v.extensions.getExtension('kiro.kiro-for-vscode') ||
    v.extensions.getExtension('kiro.kiroAgent');
  const buttons = (x) =>
    x.crew
      ? ['打开 Crew']
      : cliId(x)
        ? hasEditor()
          ? ['打开会话', '用 CLI 恢复']
          : ['用 CLI 恢复', '打开会话']
        : ['打开会话'];
  async function navigate(item, action = buttons(item)[0]) {
    if (disposed) return;
    if (item.crew) {
      if (!crew) return;
      const url = crewLink(item.id, config().get('crewPort', 5476));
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
    return openChat(v, item, log);
  }
  function toggleCrew() {
    if (crew) {
      crew.dispose();
      crew = undefined;
      for (let i = history.length - 1; i >= 0; i--) if (history[i].crew) history.splice(i, 1);
    } else {
      const custom = config().get('crewHome', '').trim();
      if (custom && !path.isAbsolute(custom)) {
        void v.window.showWarningMessage('crewHome 需要本机绝对路径。');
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
          titles: () => config().get('showTitle', true),
          details: () => config().get('showDetail', false),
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
  const bar = v.window.createStatusBarItem(v.StatusBarAlignment.Right, 60);
  bar.command = 'kiroTurn.menu';
  function render() {
    bar.text =
      (muted ? '$(bell-slash)' : '$(bell)') + ' Kiro' + (history.length ? ' · ' + history.length : '');
    bar.tooltip = target
      ? 'SSH · ' + target.alias + ' · ' + (active[0]?.info || '请设置远程会话目录')
      : 'Kiro 通知 · 最近记录数 / 打开控制菜单';
    if (target && !active.length) bar.text = '$(warning) Kiro SSH';
    bar.accessibilityInformation = {
      label:
        'Kiro 通知' +
        (muted ? '已暂停' : '') +
        '，最近 ' +
        history.length +
        ' 条事件' +
        (target ? '，SSH ' + target.alias : ''),
    };
    if ((active.length || target || crew) && config().get('statusBar', true)) bar.show();
    else bar.hide();
  }
  function label(item) {
    const title = config().get('showTitle', true) ? clean(item.title, 65) : '';
    return (title ? '「' + title + '」 ' : '') + '#' + item.id.slice(-6);
  }
  function heading(x) {
    let tag = x.crew
      ? '有新回复'
      : x.generic
        ? '等待操作'
        : clean(config().get(x.kind + '.label', labels[x.kind]), 24);
    if ([3, 4].includes(v.window.activeColorTheme?.kind) && tag === labels[x.kind])
      tag = tag.replace(/^[^一-龥]+/u, '');
    return (x.host ? 'SSH ' + x.host + ' · ' : '') + clean(x.project, 40) + (tag ? ' | ' + tag : '');
  }
  function show(item) {
    if (disposed) return;
    const ticket = gen;
    // Only keep a title, ID and event metadata. Do not retain question or reply previews.
    const { detail, ...entry } = item;
    history.unshift(entry);
    if (history.length > 50) history.pop();
    render();
    const cfg = config();
    const d = decision(entry, cfg, v.window.state.focused, muted);
    log(entry.kind + ' popup=' + d.popup + ' sound=' + d.sound);
    if (d.sound) play(d.preset);
    if (!d.popup) return;
    const detailText = cfg.get('showDetail', false) && detail ? ' · ' + clean(detail, 125) : '';
    const message = heading(entry) + ' · ' + label(entry) + detailText;
    const actions = buttons(entry);
    const notify = entry.kind === 'failed' ? 'showWarningMessage' : 'showInformationMessage';
    void Promise.resolve(v.window[notify](message, ...actions))
      .then((answer) => {
        if (!actions.includes(answer) || disposed) return;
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
      details: () => config().get('showDetail', false),
      titles: () => config().get('showTitle', true),
      refresh: render,
      maxMiB: () => config().get('remoteMaxMiB', 8),
      log,
    };
    const ticket = gen;
    const host = target?.alias;
    const notify = (x) => {
      if (ticket === gen) show({ ...x, project, host });
    };
    let listener;
    merge = new Merge(notify, target ? 5500 : 1600);
    const feed = (x) => {
      if (ticket === gen) merge.add(x);
    };
    if (v.workspace.fs && v.Uri?.joinPath)
      for (const f of folders) {
        const h = new Signals(v, f.uri, (x) => {
          if (ticket !== gen || disposed) return;
          feed({ ...x, ssh: !!target, folder: f.uri });
          if (target && listener) {
            listener.dirty.add(x.id);
            void listener.scan(false);
          } else if (listener) listener.request();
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
    if (!history.length) return v.window.showInformationMessage('本窗口暂无新的 Kiro 事件。');
    const ticket = gen;
    const pick = await v.window.showQuickPick(
      history.map((x) => ({
        label: label(x),
        description: heading(x) + ' · ' + new Date(x.at).toLocaleTimeString(),
        item: x,
      })),
      { placeHolder: '选择一条记录，打开原会话' },
    );
    if (pick && ticket === gen && !disposed) {
      let action = buttons(pick.item)[0];
      if (cliId(pick.item))
        action = await v.window.showQuickPick(buttons(pick.item), { placeHolder: '选择打开方式' });
      if (action && ticket === gen) await navigate(pick.item, action);
    }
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
    const pick = await v.window.showInformationMessage(
      '测试通知 · ' + heading(last) + ' · ' + label(last),
      ...buttons(last),
    );
    if (pick && ticket === gen && !disposed) await navigate(last, pick);
  }
  async function menu() {
    const pick = await v.window.showQuickPick(
      [
        { label: '最近的会话事件', run: recent },
        { label: muted ? '恢复本窗口提醒' : '暂停本窗口提醒', run: toggle },
        { label: '检查监听和跳转命令', run: check },
        { label: '配置项目 Stop Hook', run: hooks },
        { label: '测试通知与跳转', run: preview },
        { label: crew ? '关闭本机 Crew 提醒' : '开启本机 Crew 提醒', run: toggleCrew },
        ...(target ? [{ label: '设置远程会话目录', run: remotePath }] : []),
        {
          label: '试听完成提示音',
          run: () => {
            play(config().get('completed.sound', 'bell'));
            output.show(true);
          },
        },
        {
          label: '打开通知设置',
          run: () =>
            v.commands.executeCommand(
              'workbench.action.openSettings',
              '@ext:local-preview.kiro-turn-notifier',
            ),
        },
      ],
      { placeHolder: 'Kiro Turn Notifier' },
    );
    return pick?.run();
  }
  context.subscriptions.push(
    output,
    bar,
    ...Object.entries({ recent, check, menu, toggle, preview, remotePath, toggleCrew, hooks }).map(
      ([key, fn]) => v.commands.registerCommand('kiroTurn.' + key, fn),
    ),
    ...(v.window.onDidChangeActiveColorTheme ? [v.window.onDidChangeActiveColorTheme(render)] : []),
    v.workspace.onDidChangeWorkspaceFolders(init),
    v.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('kiroTurn.crewHome') && crew) {
        toggleCrew();
        toggleCrew();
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
exports.activate = (context) => {
  attach(require('vscode'), context, path.join(os.homedir(), '.kiro', 'sessions'));
};
exports.test = { attach, openChat, decision, labels };
