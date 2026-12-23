# Kiro Turn Notifier 1.1.3 · 原生设置与 SSH 跳转

[源码与测试](https://github.com/FarmerJohnLYH/kiro-turn-notifier/commit/f30f3b2662a22751f9a9a7aa010fca6b670fd937) · [VSIX](https://raw.githubusercontent.com/FarmerJohnLYH/kiro-turn-notifier/f30f3b2662a22751f9a9a7aa010fca6b670fd937/YuanhaoLiu.kiro-turn-notifier-1.1.3.vsix) · [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-turn-notifier) · [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-turn-notifier)

本次删除了状态栏图标、临时状态栏消息和设置菜单。在编辑器的设置页搜索 `@ext:YuanhaoLiu.kiro-turn-notifier` 可见 5 项常用和 2 项高级设置。按 F1 搜索 Kiro Turn Notifier 可使用「最近会话」「测试通知」「查看监听状态」「安装或移除 Stop Hook」。

## 设置与升级

| 操作 | 实测结果 |
| --- | --- |
| 在真实桌面编辑器中写入「全部静默」 | 完成和提问都记入最近会话，无弹窗和声音请求 |
| 将音量设为 0 并恢复正常提醒 | 有「打开会话」按钮，无声音请求。清除音量覆盖后收到 60% 播放请求 |
| 旧版关闭提示音后升级 | 模拟旧设置验证首次将音量迁移至 0，后续调整不会被覆盖 |
| 切换 SSH 会话目录 | 仅重建对应主机的监听，保留旧版自定义路径。值留空可恢复自动识别 |
| 主会话和工作流 | 默认过滤子会话，关闭开关后清除子会话记录，主会话可继续提醒 |
| 本机 Crew | 默认关闭。用临时目录和两个模拟窗口运行真实文件轮询，启用后仅最近活动的窗口发出通知。切换窗口、隐藏标题、静音、保留旧端口、关闭后清除 Crew 记录均通过 |

Linux x64 上，VS Code 1.151.1 和 Kiro IDE 1.7.76 分别在独立配置中从 1.1.2 升级至 1.1.3。两者均从安装目录运行 124 项回归，零失败、零跳过。独立 Node 测试行覆盖率为 94.22%，分支覆盖率为 87.73%。

## 桌面与 SSH 验证范围

使用临时密钥、隔离配置和合成会话。测试安装 VSIX、核对 16 个扩展文件并激活扩展，确认只注册上述 4 条命令。桌面测试使用真实的编辑器配置 API 读写设置。SSH 测试从本机 UI 扩展通过编辑器的远端文件系统访问会话。测试代码拦截通知并自动选取首个按钮，统计终端请求，使用真实的 Kiro 命令处理程序。

| 测试环境 | VS Code 1.151.1 + Kiro 1.7.76 | Kiro IDE 1.7.76 |
| --- | --- | --- |
| Windows x64 本地 | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475657978) | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475657978) |
| Windows x64 → Ubuntu 24.04（WSL2 运行 SSH 服务） | [打开会话，终端 0 次](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295734006/job/158457864156) | [打开会话，终端 0 次](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295734006/job/158457863516) |
| macOS arm64 本地 | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475655035) | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475655035) |
| macOS Intel 本地 | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733866/job/158474025482) | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733866/job/158474022137) |
| macOS Intel → Ubuntu 24.04（Lima 虚拟机） | [打开会话，终端 0 次](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733866/job/158474025482) | [打开会话，终端 0 次](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733866/job/158474022137) |
| Linux x64 本地 | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475723631) | [124 项通过，设置生效](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475723631) |
| Linux x64 → Linux 回环 SSH | [打开会话，终端 0 次](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475712320) | [打开会话，终端 0 次](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733926/job/158475658664) |

Mac 上的 Kiro IDE 首次连接时，远端服务在 120 秒内未完成初始化，[首次测试失败](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51295733866/job/158457862661)。使用相同 VSIX 在新的测试机上重跑，成功连接并完成检查。Apple 芯片 Mac 只测试了本地窗口。

在设置和跳转测试中，完成通知只有「打开会话」按钮，自动启动终端的次数为 0。Kiro IDE 本地测试收到 `accepted: true`，返回的会话 ID 与输入完全一致。测试用的 VS Code 本地窗口和 SSH 窗口未登录 Kiro，切换请求返回 `noSurface`。已确认聚焦侧栏、有限重试及失败提示。未验证登录后真实聊天内容的最终渲染。

另用 OpenSSH 回环运行两个官方安装包中的切换处理函数，模拟已就绪的侧栏。在同一套用例中，1.1.0 显示「用 CLI 恢复」并请求 1 次终端。1.1.3 显示「打开会话」，首次切换成功时仅发送 1 次完整会话 ID，返回相同 ID 并触发侧栏聚焦。侧栏首次未就绪时重试成功，持续未就绪时按上限结束。

Linux 的 `bash tests/ssh-audio.integration.sh` 通过真实 OpenSSH 请求读写远程文件，使用 PulseAudio 虚拟设备录音。90 次 SSH 请求产生 7 次通知，4 种音色均匹配。音量为 0 时，采样峰值为 0。

## 双商店发布与安装

2026 年 12 月 23 日同步提交 1.1.3。GitHub、VS Code Marketplace 和 Open VSX 下载的 VSIX 均为 158,602 字节，SHA-256 均为 `8b21a7d09f2f03081258968418f90f2ee3ccf2af0cab8b818fb7c2aed43d3c94`。

使用 Linux x64 隔离配置分别安装两份商店包，每次核对 16 个文件，再从实际安装目录运行回归测试。

| 版本下载 | VS Code 1.151.1 | Kiro IDE 1.7.76 |
| --- | --- | --- |
| [VS Code Marketplace](https://marketplace.visualstudio.com/_apis/public/gallery/publishers/YuanhaoLiu/vsextensions/kiro-turn-notifier/1.1.3/vspackage) | 124 通过，0 跳过 | 124 通过，0 跳过 |
| [Open VSX](https://open-vsx.org/api/YuanhaoLiu/kiro-turn-notifier/1.1.3/file/YuanhaoLiu.kiro-turn-notifier-1.1.3.vsix) | 124 通过，0 跳过 | 124 通过，0 跳过 |

两家公开商店的最新版均为 1.1.3。另用全新配置，按扩展 ID `YuanhaoLiu.kiro-turn-notifier` 从各自默认商店安装，未指定版本。索引更新期间，Kiro IDE 最初两次获取到 1.1.2。更新后，VS Code 与 Kiro IDE 均安装了 1.1.3，16 个文件全数匹配，Kiro IDE 的 Open VSX 签名检查通过。

复测可在仓库根目录执行 `node --test tests/*.test.cjs`。桌面与真实 SSH 测试见 [桌面验证](tests/desktop)、[SSH 客户端](.github/ci) 和 [CI 配置](.github/workflows)。

---

# Kiro Turn Notifier 1.1.2 · SSH 会话跳转

[下载 VSIX](https://raw.githubusercontent.com/FarmerJohnLYH/kiro-turn-notifier/f6530d111a6fa1e202067978d0f62bf9e8d2aaf3/YuanhaoLiu.kiro-turn-notifier-1.1.2.vsix) · [远端跳转修复](https://github.com/FarmerJohnLYH/kiro-turn-notifier/commit/94a710a6c1cc0f721c630040c385becc7bdca89a) · [侧栏就绪与点击顺序修复](https://github.com/FarmerJohnLYH/kiro-turn-notifier/commit/f6530d111a6fa1e202067978d0f62bf9e8d2aaf3)

安装包 SHA-256 为 `9d28a50818113208715e24ea11d53ff8fe1ecb0c2a28ec5c89d78579c05452b6`。已从 GitHub 重新下载并与测试包逐字节比对。2026 年 12 月 23 日已同步发布到 [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=YuanhaoLiu.kiro-turn-notifier) 和 [Open VSX](https://open-vsx.org/extension/YuanhaoLiu/kiro-turn-notifier)。

## 商店发布后复测

两个公开目录均返回 1.1.2。分别从两家商店下载的 VSIX 与上方测试包逐字节一致。下表为 Linux x64 隔离配置中的安装和回归结果，测试从实际安装目录读取扩展代码。

| 下载来源 | VS Code 1.151.1 | Kiro IDE 1.7.76 |
| --- | --- | --- |
| [Marketplace 1.1.2](https://marketplace.visualstudio.com/_apis/public/gallery/publishers/YuanhaoLiu/vsextensions/kiro-turn-notifier/1.1.2/vspackage) | 117 通过，0 跳过 | 117 通过，0 跳过 |
| [Open VSX 1.1.2](https://open-vsx.org/api/YuanhaoLiu/kiro-turn-notifier/1.1.2/file/YuanhaoLiu.kiro-turn-notifier-1.1.2.vsix) | 117 通过，0 跳过 | 117 通过，0 跳过 |

另在两款编辑器中通过各自默认商店按扩展 ID `YuanhaoLiu.kiro-turn-notifier` 安装，未指定版本。VS Code 与 Kiro IDE 均安装了 1.1.2，核对全部 16 个扩展文件通过。

## 现象和修复

在 VS Code Remote SSH 中，通知扩展驻留本机 UI，Kiro for VS Code 在远端工作区运行。本机的 `getExtension()` 可能看不到远端 Kiro。1.1.0 取得了正确的会话标题和 ID，却把这种情况当成仅安装了 CLI。

1.1.2 的 SSH 完成通知只有「打开会话」一个按钮。点选「最近会话」中的记录也会直接尝试打开相应聊天。扩展通过当前窗口的 `kiroAgent.sessions.switch(id)` 发送完整会话 ID，并核对返回的 ID。Kiro 的 `remote` 来源代表云端会话，不能用来标识 SSH 主机。仅传 ID 还可以避免跨宿主传入的空窗口参数被序列化成 `null`。

收到 `noSurface` 时只聚焦侧栏一次，立即重试，并在界面仍未就绪时分次等待，额外等待总计最多 3.8 秒。收到成功响应就停止。新点击或切换工作区会取消旧重试。缺少切换命令的旧版 Kiro 仍可通过 `kiroAgent.viewSession` 打开。SSH 跳转失败时需用户明确选择「用 CLI 恢复」才会启动终端。

## 同一套测试对照

Linux x64 上分别用 VS Code 1.151.1 和 Kiro IDE 1.7.76 从 1.1.0 升级到 1.1.2，再由各自内置的 Node 运行测试。两款编辑器的结果一致。

| 项目 | 1.1.0 | 1.1.2 |
| --- | --- | --- |
| 117 项回归测试 | 106 通过，11 项 SSH 跳转用例失败 | 117 通过，零跳过 |
| 本机查询不到远端 Kiro 时的完成按钮 | 用 CLI 恢复 | 打开会话 |
| 点击一次，聊天已就绪 | 启动终端 1 次，切换 0 次 | 启动终端 0 次，切换 1 次 |

上表点击对照使用模拟的编辑器回调。另在真实 OpenSSH 回环中，用独立进程执行从两个官方安装包中提取的切换命令处理函数，模拟已就绪的聊天界面。两边均收到 `accepted: true`，返回的 ID 与输入完全相同，且触发了侧栏聚焦。此项未验证聊天内容渲染。

## 桌面和 SSH 兼容性

测试使用隔离的编辑器配置、合成会话和临时密钥，没有向测试机提供个人账号或真实聊天记录。目标版本为 VS Code 1.151.1、Kiro for VS Code 1.7.76、Kiro IDE 1.7.76。点击表格中的链接可查看对应测试日志。

桌面测试安装 VSIX 并核对 16 个文件，载入真实扩展和命令，写入合成会话文件。测试程序记录通知按钮并自动选择第一个按钮，同时拦截并统计终端请求。本地窗口还会向已安装的处理器发送一条标记为 SSH 的测试事件。真实 SSH 测试单独启动远端窗口，通过编辑器的远端文件系统读取会话。

| 客户端及环境 | VS Code | Kiro IDE |
| --- | --- | --- |
| Windows x64 本地 | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472450/job/158285274457) | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472450/job/158285274457) |
| Windows x64 → Ubuntu 24.04 SSH | [已发送 ID，返回 noSurface](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472455/job/158285274709) | [已发送 ID，返回 noSurface](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472455/job/158285275045) |
| macOS arm64 本地 | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51236386210/job/158261892204) | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51236386210/job/158261892204) |
| macOS Intel 本地 | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472631/job/158285274744) | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472631/job/158285274350) |
| macOS Intel → Ubuntu 24.04 SSH | [已发送 ID，返回 noSurface](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472631/job/158285274744) | [已发送 ID，返回 noSurface](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472631/job/158285274350) |
| Linux x64 本地 | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472450/job/158285274547) | [117 项通过，已激活](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472450/job/158285274547) |
| Linux x64 → Linux 回环 SSH | [已发送 ID，返回 noSurface](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472450/job/158285273999) | [已发送 ID，返回 noSurface](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/51243472450/job/158285274532) |

**如何理解结果**

- 本地完成事件交给 `kiroAgent.viewSession`。桌面测试中单独注入的 SSH 事件在本地 Kiro IDE 得到了 `accepted: true` 和相同 ID，在未登录的 VS Code 得到 `noSurface`。
- 在上述连通的 SSH 窗口中，完成通知均为「打开会话」，调用的切换命令只携带原会话 ID，终端请求始终为 0。未登录配置返回 `noSurface` 时，测试要求每次都使用相同 ID、只聚焦一次并最终明确提示失败。通过这项检查只证明通知、命令传递和失败处理符合预期，无法据此判断登录后聊天记录是否显示。
- Windows 的 Ubuntu 测试机运行在临时 WSL2 实例中，编辑器通过 OpenSSH 接入。此处测试的是 Remote SSH。另用模拟 URI 检查了 WSL 直连、Dev Containers、附加容器、Tunnel 和 Codespaces，1.1.2 会停止会话监听，防止读取无关的本地记录。这些模式尚不支持会话跳转。

macOS 的真实远端测试在 Intel Mac 上进行，Linux 来宾运行于独立虚拟机。Apple Silicon Mac 验证了本地安装和真实扩展命令，未在该架构建立跨机 SSH 窗口。

首轮 Mac 远端环境准备超时，后续使用校验过的 Intel 版 Lima，并精简了 Ubuntu 启动时加载的组件。测试也遇到过远端扩展进程启动时无响应。现有流程会在发送测试事件之前等待 Kiro 注册命令，SSH 最长 180 秒，仍要求收到真实命令返回值。这个等待只用于测试机的启动阶段。

## 其他验证

- Linux 源码的 Node 测试行覆盖率 91.24%，分支覆盖率 86.62%。测试包括隐藏标题、同名且 ID 末六位相同、反序点击、快速连点、工作区变化、断线恢复、工作流子会话过滤和 Stop Hook 去重。
- Windows x64、macOS arm64 与 x64、Linux x64 的官方 Kiro for VS Code 1.7.76 安装包均核对过目标平台。四者的 `dist/extension.js` SHA-256 一致，为 `091f7f8e65897bbb4a76db22a2e6b78d52a53452ac9ae52583299bb7a63a226c`。macOS arm64 与 Linux x64 的 Kiro IDE 1.7.76 内置 Agent 1.1.1565 的相应脚本也逐字节一致。
- Linux 另跑 `bash tests/ssh-audio.integration.sh`，本次 94 次真实 SSH 请求产生 7 次预期通知。4 种音色均匹配，音量为零时录得静音。此项通过适配器访问远端文件。

## 复测方式

在仓库根目录执行 `node --test tests/events.test.cjs tests/io.test.cjs tests/remote.test.cjs`。桌面激活和远端连接脚本在 [tests/desktop](tests/desktop) 及 [.github/ci](.github/ci)，环境准备见 [GitHub Actions](.github/workflows)。

登录态最终验收需要在已登录的 SSH 窗口开启两段不同对话，等待第一段完成后切到第二段，再点第一段的「打开会话」。应回到第一段并显示其原有消息，终端数量保持不变。现有自动化未使用登录凭证，无法确认这一步的实际画面。

---

# Kiro Turn Notifier 1.0.1 · 商店版

[使用说明](README.md) · [下载商店版 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.0.1.vsix)

提交包 SHA-256 为 `3a8832ac28111aa78e542d014e99aead43140ce41ec4f25d29ab8368ea946dba`。

- 从发布包清单核对三项标准用户设置和三项命令面板入口。运行时保留原有快捷键可用的命令 ID。
- Linux x64 隔离环境中，Kiro IDE 1.4.154、1.7.2 和 VS Code 1.147.0 均已从商店版 1.0.0 升级至发布包 1.0.1。比对已安装的脚本、图标与配置，三个编辑器内置 Node 运行时各通过 84 项测试。
- 通过模拟编辑器 API 验证默认响铃、手动静音、单按钮通知、无重复状态文字、图标、后台模式、标题隐藏、旧偏好迁移、SSH、CLI、Crew 和 Hook。未在实际图形会话中检查所有平台的字体及跳转落点。

---

# Kiro Turn Notifier 1.0.0 · 商店版

[使用说明](README.md) · [下载商店版 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.0.0.vsix)

扩展 ID 为 `YuanhaoLiu.kiro-turn-notifier`。商店提交包 SHA-256 为 `8d2a94d0f00180983cfcbb3d6927c92af6159118a2909ca569fd6c6f533b28ce`。

已从商店提交包解出代码，运行 77 项测试，全部通过。在 Linux x64 的 Kiro 1.7.2 和 VS Code 1.147.0 中分别安装，确认扩展 ID 和版本，逐字节核对脚本与图标。旧版 `local-preview.kiro-turn-notifier` 使用不同的扩展 ID，请先禁用或卸载，防止重复提醒。

---

## 历史版本 · Kiro Turn Notifier 1.0.0 · 本地预览版

[安装与使用](README.md) · [下载 1.0.0 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/kiro-turn-notifier-1.0.0.vsix)

安装包 SHA-256 为 `7f676b3e226e8e32128401c857ddf5ed6413305ffc2d6712e101c56e3f4ee616`。

- 新旧 VSIX 解包对比，仅版本清单和使用说明有变化。扩展 ID、图标和所有运行脚本保持不变。
- 在 Linux x64 上，Kiro IDE 1.4.154、1.7.2 和 VS Code 1.147.0 均已从 0.3.0 升级至 1.0.0。安装后的脚本和图标与源码逐字节一致。
- 直接对 1.0.0 安装包解出的扩展运行测试，77 项通过，0 项失败，0 项跳过。

---

## 历史版本 · Kiro Turn Notifier 0.3.0 · 验证记录

[安装与使用](README.md) · [下载 VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/kiro-turn-notifier-0.3.0.vsix)

安装包 SHA-256 为 `fd7b7d6ff3ec16e752280273657652391ffdd2ce20243c53e8a959f38e174736`。

[GitHub Actions 首次跨平台运行](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/runs/49248843021)中，Ubuntu 与 macOS 各通过 77 项，Windows 通过 76 项，跳过 1 项。后续版本测试会先尝试创建符号链接。可在 [Desktop compatibility](https://github.com/FarmerJohnLYH/kiro-turn-notifier/actions/workflows/desktop.yml) 查看最近一次结果。

## 实测范围

| 环境 | 结果 |
| --- | --- |
| Debian 13 x64，Node 24.24.0 | 77 项通过。Node 测试覆盖率报告中扩展代码行覆盖 90.66%，分支覆盖 85.12%。单独进程执行的 Stop 脚本不计入这两个比例。 |
| Kiro IDE 1.4.154 和 1.7.2，VS Code 1.147.0，Linux x64 | 分别用编辑器 CLI 从 0.2.1 升级至 0.3.0 并列出版本。逐字节比较运行脚本和图标，忽略安装器添加的 `__metadata` 后清单一致。三套 Electron 内置 Node 运行时各通过 77 项测试。 |
| Kiro for VS Code 1.7.25 | 在 VS Code 的隔离配置中与通知扩展同时安装成功。 |
| Kiro CLI 3.10.2 | 从官方发行包校验 SHA-256 并运行帮助，确认支持 chat --resume-id。未登录账号，未恢复真实对话。 |
| OpenSSH / SFTP | Linux 本机回环，独立临时服务只读。用 SFTP 实现测试用的 workspace.fs 适配器。启动跳过旧消息，新增一条后模拟连接失败，恢复时在两个会话中各补到一条，重复的 Hook 被合并，共计 3 条。未启动真实编辑器 SSH 图形窗口。 |
| Stop Hook | 真实 Node 子进程读取合成输入，检查空标记、隐私过滤和无标准输出。配置、触发顺序和跨来源合并使用模拟的编辑器 API。 |
| Crew 和主题 | 测试合成 Dashboard 日志 300 条历史回复、重写、流式过滤和链接校验。模拟切换亮色、暗色、两种高对比度，检查文字与默认颜色。 |

1,000 个本机合成会话共 134,239,000 字节，启动读取 4,096,000 字节，历史提醒 0 条。连续五次空闲扫描没有读取日志内容。热会话十次检测延迟 120–122 毫秒，32 个并发会话均收到事件，耗时约 125 毫秒。这是单次本机记录，不代表网络或桌面弹窗延迟。

## 复跑

在仓库根目录使用 Node 24 执行以下命令。测试使用临时数据，Windows 仅在系统拒绝创建符号链接时跳过对应测试。

```sh
node --test --experimental-test-coverage tests/events.test.cjs tests/io.test.cjs tests/remote.test.cjs
node tests/bench.cjs
```

## 仍需实机验收

- Windows、macOS、Ubuntu 的桌面弹窗、提示音、主题呈现，以及实际登录后的 IDE、CLI 和 Crew 跳转落点。
- 在实际 SSH 窗口并行运行两个项目，断开再恢复连接，检查主机标签及单次提醒。编辑器重载会重建基线，不追补关闭期间的消息。
- 没有轮次 ID 时按同一会话 12 秒内一对一匹配 Hook 与日志。延迟过大或写入顺序异常时仍可能重复或漏报。只有 Hook 时不能判断成败。远端超限日志仅靠状态变化可能漏掉短轮次。

---

## 历史版本 · Kiro Turn Notifier 0.2.1 · 测试报告

**结论**　适合在本地 Kiro 1.x 试用。已验证 Linux 版命令行安装与升级、磁盘事件处理、跳转参数及提醒设置。真实聊天、桌面弹窗、Windows 音效与跳转落点仍需实机确认。安装及设置详见 [使用说明](extension/README.md)。

## 0.2.1 图标更新

Kiro IDE 1.4.154 Linux x64 已从 0.2.0 升级至 0.2.1。安装目录的图标与仓库中的 PNG 逐字节一致，VSIX 已声明图标及 MIT 许可。运行时 JavaScript 与 0.2.0 完全一致，复跑 59 项测试全部通过。新版 VSIX 的 SHA-256 为 `833f0cff0e205f12858915663bbd8db5f57b7c68c722defe1fe3f8c325a2feb2`。

## 0.2.0 测试基线

- 版本标识为 local-preview.kiro-turn-notifier@0.2.0。沿用原版 ID。安装包由 @vscode/vsce 4.1.1 生成，未签名，未发布。
- 初次测试包的 SHA-256 为 `18b103eccf8a27c449f4e1d4799837482d72f1bb6565b7cdff28dea7fde6e8e7`。
- 仓库根目录的 MIT 版 VSIX 已更新文档和许可元数据，四个运行时 JS 文件与初次测试包逐字节一致。已重新安装并复跑 59 项测试。该包的 SHA-256 为 `205223d6c79a66d24e1b530f21c9d510d0e478bb3f9fa5beeb89a40d358f0f69`。
- Linux x64，Kiro IDE 1.4.154，内置 kiroAgent 1.1.873。测试期间使用隔离的临时目录、合成会话数据，没有连接生产账户。原版回归结果在 tests/old.txt。

## 已复现并修复的问题

| 场景 | 0.1.0 | 0.2.0 |
| --- | --- | --- |
| 在两次结束标记间一次追加超过 1 MiB | 收到 1 条 | 收到 2 条 |
| 日志原子替换后只有新结束事件 | 收到 0 条 | 收到 1 条 |
| 回放历史恢复标记 | 多提醒 1 次 | 忽略恢复标记 |
| Linux 两个工作区仅大小写不同 | 对应相同目录 | 分开定位 |
| 多根工作区 | 分别计算目录 | 排序后合并路径计算目录 |

## 验证范围

- 官方 Kiro IDE 命令行完成 0.1.0 升级到 0.2.0、干净安装、列举版本、卸载后确认消失。安装后的四个 JS 文件与源码逐字节相同。安装时 CLI 输出了 Node 弃用警告 DEP0169，未影响结果。见 tests/install.txt。
- Node 24.24.0 和 Kiro 自带的 Node 24.22.1 各通过同一套 59 项测试，零跳过。另对安装出来的代码用内置 Node 连续复跑 3 轮，每轮 59/59。Node 统计四个运行时文件行覆盖率 98.96%、分支覆盖率 90.41%。详见 tests/results-node.txt、tests/results-kiro.txt 和 tests/installed-runs.txt。
- 真实文件系统测试包括新增与删除目录、文件替换、监听与轮询、跨块 UTF-8、120 会话共用事件 ID、500 轮随机切块与重复写入、大于 8 MiB 的分批读取。
- IDE API 和声音进程在自动化中模拟，验证回调、同后缀 ID、反向点击、失效通知、备用命令、错误处理和静音策略。未登录 Kiro 或自动点击实际 GUI。当前环境无法创建图形会话所需的 Unix 套接字。安装通过不能证明 Kiro 前端一定显示或跳转成功。

## 性能实测

在临时目录生成 1,000 个会话，共 134,239,000 字节。基准脚本 tests/bench.cjs 直接向日志追加事件，以监听器回调为终点。每列是一次运行，硬件、磁盘缓存和项目大小都会影响结果。

| 指标 | 调优前的开发版 | 最终源码 | 安装后用 Kiro 内置 Node |
| --- | ---: | ---: | ---: |
| 首次扫描 | 517.6 ms | 148.3 ms | 126.3 ms |
| 首次读取日志正文 | 125 MiB | 3.91 MiB | 3.91 MiB |
| 5 次空闲核对累计读取正文 | 0 B | 0 B | 0 B |
| 10 次活跃会话单次写入检测范围 | 121–123 ms | 120–122 ms | 120–124 ms |
| 32 个活跃会话并行触发至全部检测 | 135.1 ms | 129.2 ms | 131.8 ms |
| 历史误报 / 并行漏报 | 0 / 0 | 0 / 0 | 0 / 0 |

原始记录见 tests/before.json、after.json、installed-bench.json。调优前一列为本轮开发中间版本，供比较启动读取量。空闲扫描仍会查目录与文件元数据。未设单独监听的会话按默认 5 秒周期复查。基准未测量界面渲染或模型执行时间。

## 复跑

在源码根目录使用 Node.js 24，无需安装运行时依赖。

```sh
node --test --experimental-test-coverage tests/events.test.cjs tests/io.test.cjs
node tests/bench.cjs
```

Windows 无符号链接权限时会跳过一项符号链接测试。打包时进入 extension 目录，并执行下列命令。

```sh
npx --yes @vscode/vsce@4.1.1 package --no-dependencies
```

## 实机验收建议

1. 在本地受信任的工作区打开「检查监听状态」，核对会话数和已注册的跳转命令。第一次聊天完成后，选择「测试通知与跳转」。
2. 启动两个不同标题的聊天，在另一个编辑器标签等待两次通知，倒序点击。确认两次均到原聊天，且没有向聊天发送新消息。
3. 在需要批准或需要回答的场景，检查提醒只引导前往原界面。启用「仅后台」后切换窗口测试静音。Windows 工位若禁止 PowerShell，使用默认 popup。
4. 若未收到提示，检查 IDE 勿扰模式、Kiro Turn Notifier 输出和最近列表。Kiro 自身的操作系统通知可以独立出现。

## 1.0.2 — Local audio in Remote SSH

Run `node --test tests/events.test.cjs tests/io.test.cjs tests/remote.test.cjs`.
The regression suite covers the packaged PCM WAV, fixed local player arguments, Linux fallback after missing or failing players, throttling, and a Linux SSH session whose notification plays on a simulated macOS UI host. The UI extension does not run audio commands on the SSH server. Actual speakers and the user's live Kiro SSH window still require a manual test via 连接与诊断 → 测试通知.

## 1.0.3 — Volume and real SSH/audio integration

`kiroTurn.volume`: integer 0–100, default 60. PCM scaling is per notification, leaves the system mixer unchanged, and applies to every platform/player including fallback. Zero suppresses audio, not notifications.

Unit/regression: `node --test tests/events.test.cjs tests/io.test.cjs tests/remote.test.cjs` — 92 passed.

Real transport/audio test (Linux, OpenSSH and PulseAudio installed, non-root account):
```sh
bash tests/ssh-audio.integration.sh
```

The runner creates isolated loopback OpenSSH and PulseAudio services, uses real SSH commands to read/append fixture session logs, then runs the production listener, notification routing and native `paplay` with no injected audio player. A real PulseAudio monitor captures signed 16-bit samples from a 24 kHz mono null sink. On 2026-12-16: 38 SSH requests, four notifications, three successful native playbacks. Recorded peaks:

| Volume | Peak | Relative to full scale of the notification |
|---|---:|---:|
| 100% | 12520 | 100% |
| Default 60% | 7512 | 60.0% |
| 25% | 3130 | 25.0% |
| 0% | 0 | 0% |

The editor API is an integration adapter, not a real running Kiro/VS Code GUI. The sink verifies PCM delivered to a local audio server, not a physical speaker. Windows/macOS command routing and PCM gain are covered by automated tests, not physical playback.

## 1.0.4 — Four local notification sound styles

`kiroTurn.soundStyle`: `bell` (unchanged default), `soft`, `digital`, `chime`. All four are original mono 24 kHz, signed 16-bit PCM assets. The alternatives can be regenerated via `python scripts/generate-sounds.py`. All use the same volume scaling and local player fallback.

- 96/96 automated tests pass both in the source tree and against the unpacked, officially `vsce`-packaged VSIX.
- Real loopback OpenSSH + PulseAudio integration passes in both source and unpacked VSIX. Each run makes 66 SSH requests, receives seven notifications and captures six native `paplay` outputs. Waveform correlation is checked against the selected PCM, in addition to actual recorded peak and zero-volume silence.

Unpacked VSIX monitor results (60% volume):

| Style | PCM peak | Normalized waveform correlation |
|---|---:|---:|
| bell (default) | 7512 | 0.957 |
| soft | 7512 | 1.000 |
| digital | 7512 | 0.978 |
| chime | 7512 | 0.991 |

Bell at 100%/25% recorded peaks of 12520/3130, respectively. Chime at 0% produced entirely zero PCM. No real editor GUI or physical speaker was used.

## 1.1.0 — Workflow notifications

[VSIX](https://github.com/FarmerJohnLYH/kiro-turn-notifier/raw/refs/heads/main/YuanhaoLiu.kiro-turn-notifier-1.1.0.vsix) · SHA-256 `b4e25de5fb1f1bdde017eee2a8f78247c27305389bd307deb496b87fbfe79584`

- `kiroTurn.notifyWorkflowSubsessions` defaults to `false`. The local and SSH readers inspect `session.json` before opening changed transcripts. Tests cover `_meta.kiro.workflow`, server roles `workflow-step` and `subagent`, and `createdReason: subagent`. Workflow progress in the parent, user-created branches, and final turns with no new user prompt stay visible. Crew checks the dashboard header for a creator.
- With 40 synthetic workflow children, the local listener read only the main transcript. The main result and follow-up each produced one popup and one sound. SSH tests cover hidden titles, large logs, opt-in during a session, and existing Stop markers with no transcript. If a bare Stop marker cannot be classified, the default mode waits for the session log. Legacy logs without any child markers retain normal turn detection.
- On Linux x64, `node --test tests/*.test.cjs` passed 107/107 against source and unpacked VSIX. The Kiro 1.7.54 command line upgraded a separate profile from 1.0.4 to 1.1.0. The installed scripts, settings, icon and audio matched the build. Its bundled Node 24.22.3 passed the same tests with `--preserve-symlinks` for the installed extension directory.
- `bash tests/ssh-audio.integration.sh` passed against source and unpacked VSIX. Each run used 89 real loopback SSH requests and read zero bytes from the workflow step transcript. Seven main notifications produced six local PulseAudio playbacks across the four styles and silence at 0% volume.
- Tests used synthetic conversations and an editor API adapter. Live signed-in workflows, GUI clicks and physical speakers were outside this run.
