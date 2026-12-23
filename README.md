# Kiro Turn Notifier

## How to use

1. Install from [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-turn-notifier) / [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-turn-notifier) or the [VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.1.3.vsix) **locally**, even for Remote SSH.
2. Open a trusted Kiro project and start chatting. Click a notification to return to its session.
3. Open the editor’s **Settings** and search for `@ext:YuanhaoLiu.kiro-turn-notifier`. Changes take effect immediately. Version 1.1.3 removes the status bar bell and its menus.

## Native settings

| Setting | Default | What it does |
| --- | --- | --- |
| Completion | Always | Choose all alerts, background completions, approvals/questions/failures only, or silent. Silent keeps recent sessions without automatic popups or sound. |
| Notify Workflow Subsessions | Off | Include workflow and agent-created child sessions. By default only main sessions are read. |
| Hide Title | Off | Replace titles with short IDs in notifications and recent sessions. |
| Sound Style | Bell | Choose bell, soft, digital or chime. |
| Volume | 60% | Set 0–100%. Zero keeps popups and mutes audio. Existing muted users migrate to zero. |
| SSH Session Directories | Auto | Override the remote sessions directory per host on this machine. |
| Crew Enabled | Off | Enable local Crew replies. Existing custom directories and ports are retained. Otherwise use `KIROCREW_HOME` or `~/.kiro/crew` and port 5476. |

Open the **Command Palette** (F1) and type **Kiro Turn Notifier** for **最近会话** (recent sessions), **测试通知** (test notification), **查看监听状态** (listener diagnostics) or **安装或移除 Stop Hook** (install or remove a Stop Hook).

## VS Code Remote SSH

Keep **Kiro Turn Notifier** installed locally for desktop notifications and sound. In the SSH window, install and sign in to **[Kiro for VS Code](https://marketplace.visualstudio.com/items?itemName=kiro.kiro-for-vscode)** on the SSH host. See [Kiro’s remote setup](https://kiro.dev/changelog/extensions/1-7-43/).

- Click **打开会话** on a completion notification or select a row under **最近会话** to return directly to that chat in the same SSH window. The notifier uses the full session ID, even with titles hidden.
- If the Kiro sidebar is unavailable, open it and retry from **最近会话**. A terminal opens only if you explicitly choose **用 CLI 恢复** after a failed SSH jump.
- If notifications are missing, run **查看监听状态**. For projects outside the remote home directory, select **设置远程会话目录**. In **SSH Session Directories**, enter the host key shown by diagnostics and the absolute remote path, for example `{"dev": "/home/dev/.kiro/sessions"}`. Set that host’s value to an empty string to restore automatic detection, including after an upgrade.

## License

Open source under the [MIT License](https://github.com/FarmerJohnLYH/kiro-turn-notifier/blob/main/LICENSE).
