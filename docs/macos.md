# Apple Silicon 内部开发版

仅供本地验证，尚未达到预览版的发布条件。Mac 端可以查看额度和重置时间、最近会话、Token 用量、API 等价费用、性能及诊断。界面和后台均禁用自动恢复及手动续跑。最近会话只显示本地目录中的元数据，不代表任务正在执行或等待额度。

## 使用方式

1. 打开已登录的 Codex 桌面应用，再启动控制中心。开发版采用临时签名，未公证。解压 ZIP 或从 DMG 将应用复制到本地再启动。不要在同步文件夹中直接签名；文件提供程序可能在签名后追加 Finder 元数据。
2. 首次启动默认开启隐私遮挡、关闭通知。通过设置管理中英文、悬浮窗和通知。登录启动需要用户选择；测试不会主动开启。只报告周额度的账户，5 小时窗口会标为不可用。
3. 点击红色关闭按钮隐藏主窗口，后台和菜单栏继续运行。选择「退出界面（保留后台服务）」会停止通知并留下后台。重新打开应用会连接同一个后台。按 ⌘Q 或选择完整退出，会等待自有后台释放锁，不关闭 Codex 桌面应用。

应用状态位于当前用户的 `~/.codex-control-center`。分析结果仅在本地保存。若已有实例无法确认，应用拒绝启动第二个后台。不要删除锁文件或直接修改数据库来排除故障。

## 构建与验证

使用独立的 arm64 Node.js 24.21.0、Rust 1.99.0 和 Xcode。构建配置最低版本为 macOS 13.5，实际验收环境为 macOS 27.4，不能据此推断所有旧版系统都受支持。准备脚本会核对官方 Node 归档及 SHA-256 清单；离线时可同时指定 `CCC_NODE_ARCHIVE` 和 `CCC_NODE_SHASUMS`。

```sh
npm ci
npm test
npm run desktop:build -- --bundles app
app="$PWD/src-tauri/target/release/bundle/macos/Codex Control Center.app"
out="$PWD/src-tauri/target/internal-arm64"
cargo test --manifest-path src-tauri/Cargo.toml --locked --release
CODEX_CONTROL_CENTER_NATIVE_TEST_HELPER="$app/Contents/MacOS/codex-control-center" node --test test/mac-native-broker.test.mjs
npm run package:mac:internal -- "$app" "$out"
npm run verify:mac:internal -- "$out"
(cd "$out" && shasum -a 256 -c SHASUMS256.txt)
```

原生测试需要先完全退出控制中心，测试不会覆盖现有服务。输出目录必须尚不存在。手动工作流 `.github/workflows/macos.yml` 只验证，不上传产物或创建 Release。

## 2026-12-19 · 内部构建验收

| 范围 | 实测结果 |
| --- | --- |
| ARM64 应用 | 嵌入 Node 24.21.0 和许可文件；在无需开发工具路径的环境中启动。 |
| 核心测试 | 固定版本 Node 配合候选包原生助手共 223 项，218 通过，5 项 Windows 专用测试跳过，0 失败。Rust 测试 10/10。 |
| 安装包 | 临时签名校验和磁盘映像验证通过。只读挂载 DMG，复制应用，与 ZIP 解压后的目录逐文件比对一致。分别从两份副本启动。 |
| 运行状态 | 真实账户额度、历史、只读会话目录、汇总、性能、版本化定价和诊断接口可读取。观察到中文主窗口、悬浮窗、隐私遮挡、Token 页及已禁用的恢复开关。 |
| 生命周期 | 关闭窗口后仍可查询后台；仅退界面后从另一份副本重开，后台进程身份不变。修复系统默认退出绕过后台清理的问题后，验证 ⌘Q 停止界面、后台和通信助手，并释放两个锁及套接字。 |
| 未验证项 | 系统通知真实弹出、登录后自启、跨多种系统版本和睡眠后恢复未按实机通过处理。没有变更系统通知或登录策略。 |

**发布限制。** 当前只读检查不是恢复验收。普通主会话和 Goal 均须在真实桌面端原地续跑并确认不重复发送，不能另建会话或抢占已有进程。额度变化可以在隔离测试中模拟，完整自然周期后补。当前未向既有任务发消息，也未启动真实续跑测试。

**路径扫描。** 通用公开发布扫描在 Node 文件内发现上游构建路径，仍报告阻塞。独立内部检查将校验过的官方二进制重新临时签名后按字节比较，确认与包内 Node 一致，其余文件没有命中。内部检查不改变公开发布标准。正式分发前仍需解决此项，并单独核对签名、公证配置与双平台构建。

## 本机检查

需要 Node.js 24 或更新版本。先打开已登录的 Codex 桌面应用，在仓库根目录执行：

```sh
npm run --silent doctor:mac
```

命令不接受会话 ID 或其他参数。它从当前用户的运行进程识别应用，检查包标识、签名和内置 CLI 的父进程链。它只检查当前 Codex 主目录下两个已知的本地连接地址，不向套接字发送数据。另用应用内置 CLI 启动独立的 stdio 客户端，读取额度和模型目录，然后关闭该客户端。

- `status: read-only-connected` 表示只读检查成功。退出码 0 只代表这一点。
- `desktopIpc: refused` 表示有套接字文件，但连接被拒绝。`appServerControl: missing` 表示对应的共享控制地址不存在。`listening-unverified` 也不代表可以接续会话。
- `continuation: blocked` 表示不能向原会话发送继续指令。检查不会读取聊天内容、创建会话、修改 Goal、重启桌面端或启用后台服务。
- 命令只显示版本、连接状态、模型数量等固定字段，不输出账户信息、具体额度、路径或会话标识。

## Evidence and release gate · 2026-12-19

The first check used macOS 27.4 arm64, Desktop 26.1215.41732 and its own CLI 0.179.0-alpha.5.1. This is one observed configuration, not a supported-version range.

| Check | Result |
| --- | --- |
| Signed desktop and embedded app-server | Same user, verified bundle and process ancestry. The running backend used `--listen stdio://`. |
| Independent app-server read | Initialization and quota parsing passed. Model catalog returned nine entries. |
| Existing-owner connection | The legacy IPC socket refused the connection. The shared app-server control socket was absent. No compatible Desktop protocol was verified. |
| Live normal Thread and Goal | **Not run.** No live test threads created, no turns sent and no goals changed. |
| Local Node 25.8.1 | `npm ci` and `npm run ui:build` passed. `npm test`: 205 passed, 5 skipped, 0 failed. Skips cover Windows-specific and native helper tests. |
| Additional Node 24.24.0 check | 49 targeted tests passed, 2 skipped. This app-bundled Node could not load the unrelated Rolldown native binding for the full UI test due to differing signing teams. No signing policy was changed. This is not the pinned packaging runtime. |

An independent [app-server](https://learn.chatgpt.com/docs/app-server) process can query account data. Its presence does **not** establish a connection to the server currently owning a Desktop conversation. Do not substitute a new session, claim a lease with a second server, or register a release as compatible based on version strings alone.

Before enabling writes, verify an owner-preserving transport, version and permissions. Then validate a dedicated ordinary thread and a dedicated Goal: observe a new turn in the original conversation, preserve Goal identity and budget, and never replay an uncertain send. Separate simulated quota transitions from a natural quota cycle. Installation, native helper and Windows regression evidence must be recorded separately.
