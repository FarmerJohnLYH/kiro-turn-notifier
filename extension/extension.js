'use strict';
const path = require('node:path');
const os = require('node:os');
const { rootKey, clean } = require('./events');
const { Listener } = require('./listener');
const { makeSound } = require('./sound');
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
    [SWITCH, [item.id, undefined, 'local']],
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
  const bar = v.window.createStatusBarItem(v.StatusBarAlignment.Right, 60);
  bar.command = 'kiroTurn.menu';
  function render() {
    bar.text =
      (muted ? '$(bell-slash)' : '$(bell)') + ' Kiro' + (history.length ? ' · ' + history.length : '');
    bar.tooltip = 'Kiro 通知 · 最近记录数 / 打开控制菜单';
    if (active.length && config().get('statusBar', true)) bar.show();
    else bar.hide();
  }
  function label(item) {
    const title = config().get('showTitle', true) ? clean(item.title, 65) : '';
    return (title ? '「' + title + '」 ' : '') + '#' + item.id.slice(-6);
  }
  function heading(x) {
    const tag = clean(config().get(x.kind + '.label', labels[x.kind]), 24);
    return clean(x.project, 40) + (tag ? ' | ' + tag : '');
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
    const button = '打开会话';
    const notify = entry.kind === 'failed' ? 'showWarningMessage' : 'showInformationMessage';
    void Promise.resolve(v.window[notify](message, button))
      .then((answer) => {
        if (answer !== button || disposed) return;
        if (ticket !== gen) {
          void v.window.showWarningMessage('工作区已改变，请从原项目访问该会话。');
          return;
        }
        return openChat(v, entry, log);
      })
      .catch(() => log('通知调用失败'));
  }
  function init() {
    gen++;
    for (const listener of active.splice(0)) listener.dispose();
    history.length = 0;
    const folders = v.workspace.workspaceFolders || [];
    if (v.env.remoteName || !folders.length || folders.some((f) => f.uri.scheme !== 'file')) {
      render();
      return;
    }
    const roots = folders.map((f) => f.uri.fsPath);
    const project = folders.length === 1 ? folders[0].name : v.workspace.name || folders[0].name;
    const key = rootKey(roots);
    const l = new Listener(path.join(base, key), (x) => show({ ...x, project }), {
      details: () => config().get('showDetail', false),
      titles: () => config().get('showTitle', true),
      log,
    });
    active.push(l);
    l.start();
    render();
    log('已启动本地工作区监听');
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
    if (pick && ticket === gen && !disposed) await openChat(v, pick.item, log);
  }
  async function check() {
    const commands = await v.commands.getCommands(true);
    const ok = [VIEW, SWITCH].filter((k) => commands.includes(k));
    const desc = active
      .map((l) => path.basename(l.root) + ' · ' + l.info + ' · 已检测 ' + l.metrics.events + ' 个事件')
      .join(' / ');
    for (const l of active) log(JSON.stringify(l.metrics));
    const msg = desc
      ? desc + '。跳转命令 ' + (ok.join(', ') || '暂未注册')
      : '请在本地受信任的 Kiro 1.x 项目文件夹中运行，暂不支持远程窗口。';
    if ((await v.window.showInformationMessage(msg, '查看日志')) === '查看日志') output.show(true);
  }
  async function preview() {
    const last = history[0];
    const ticket = gen;
    if (!last) {
      const answer = await v.window.showInformationMessage(
        'Kiro Turn Notifier | 测试通知 · 尚无新事件。完成一轮本地聊天后可以测试跳转。',
        '检查监听状态',
      );
      if (answer === '检查监听状态' && !disposed) await check();
      return;
    }
    const pick = await v.window.showInformationMessage(
      '测试通知 · ' + heading(last) + ' · ' + label(last),
      '打开会话',
    );
    if (pick === '打开会话' && ticket === gen && !disposed) await openChat(v, last, log);
  }
  async function menu() {
    const pick = await v.window.showQuickPick(
      [
        { label: '最近的会话事件', run: recent },
        { label: muted ? '恢复本窗口提醒' : '暂停本窗口提醒', run: toggle },
        { label: '检查监听和跳转命令', run: check },
        { label: '测试通知与跳转', run: preview },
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
    ...Object.entries({ recent, check, menu, toggle, preview }).map(([key, fn]) =>
      v.commands.registerCommand('kiroTurn.' + key, fn),
    ),
    v.workspace.onDidChangeWorkspaceFolders(init),
    v.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('kiroTurn')) render();
    }),
    {
      dispose() {
        disposed = true;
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
