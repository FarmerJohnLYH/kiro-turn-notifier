# Kiro Turn Notifier

## How to use

1. Install from [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-turn-notifier) / [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-turn-notifier) or the [VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.1.1.vsix) **locally**, even for Remote SSH.
2. Open a trusted Kiro project and start chatting. Click a notification to return to its session.
3. Choose a sound style and volume (0–100%, default 60%) in Settings → Kiro Turn Notifier. Test the sound via Kiro bell → 连接与诊断 → 测试通知.
4. Only main chats notify by default. To include workflow steps and agent-created sessions, enable **Notify Workflow Subsessions** (`kiroTurn.notifyWorkflowSubsessions`). Changes take effect immediately.

## VS Code Remote SSH

Keep **Kiro Turn Notifier** installed locally for desktop notifications and sound. In the SSH window, install and sign in to **[Kiro for VS Code](https://marketplace.visualstudio.com/items?itemName=kiro.kiro-for-vscode)** on the SSH host. See [Kiro’s remote setup](https://kiro.dev/changelog/extensions/1-7-43/).

- Click **打开会话** on a completion notification or select a row under **最近会话** to return directly to that chat in the same SSH window. The notifier uses the full session ID, even with titles hidden.
- If the Kiro sidebar is unavailable, open it and retry from **最近会话**. A terminal opens only if you explicitly choose **用 CLI 恢复** after a failed SSH jump.
- If notifications are missing, check **连接与诊断 → 监听状态**. For projects outside the remote home directory, set **SSH 会话目录** to the absolute path of `$HOME/.kiro/sessions` on that host.

## License

Open source under the [MIT License](https://github.com/FarmerJohnLYH/kiro-turn-notifier/blob/main/LICENSE).
