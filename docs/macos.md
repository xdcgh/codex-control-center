# Apple Silicon 预览版 1

[下载 DMG、ZIP 与校验文件](https://github.com/xdcgh/codex-control-center/releases/tag/v0.1.0-macos.1) · 仅适用于 Apple Silicon。Mac 端可以查看额度和重置时间、最近会话、Token 用量、API 等价费用、性能及诊断。在已验证的桌面版本上，可在「设置 → macOS 自动恢复」手动启用队列续跑。手动强制续跑仍禁用。最近会话只显示本地目录中的元数据，不代表任务正在执行或等待额度。

## 使用方式

1. 打开已登录的 Codex 桌面应用，再启动控制中心。本预览版采用临时签名，未公证。解压 ZIP 或从 DMG 将应用复制到本地再启动。不要在同步文件夹中直接签名；文件提供程序可能在签名后追加 Finder 元数据。
2. 首次启动默认开启隐私遮挡、关闭通知。通过设置管理中英文、悬浮窗和通知。登录启动需要用户选择；测试不会主动开启。只报告周额度的账户，5 小时窗口会标为不可用。
3. 点击红色关闭按钮隐藏主窗口，后台和菜单栏继续运行。选择「退出界面（保留后台服务）」会停止通知并留下后台。重新打开应用会连接同一个后台。按 ⌘Q 或选择完整退出，会等待自有后台释放锁，不关闭 Codex 桌面应用。

应用状态位于当前用户的 `~/.codex-control-center`。分析结果仅在本地保存。若已有实例无法确认，应用拒绝启动第二个后台。不要删除锁文件或直接修改数据库来排除故障。

### 首次启动与活动显示

- 跨设备传输请直接使用原始 DMG 或 ZIP，在目标 Mac 上安装。直接同步解压后的应用目录可能丢失主程序和 Node 的执行权限，也可能附加影响签名检查的 Finder 元数据。
- 下载后先对比发布页的 SHA-256。仅在确认来源、校验值和风险后，如系统提示无法验证开发者，可参照 [Apple 官方说明](https://support.apple.com/zh-cn/102445)在「隐私与安全性」中选择针对该应用的「仍要打开」。不要关闭 Gatekeeper；如果系统报告恶意软件或文件损坏，请停止并核对来源。
- 「项目活动」与自动恢复相互独立。只读工作线程核对桌面主服务、写锁与轮次开始/结束事件，每 10 秒尝试刷新；只查看本地用户主会话。它不使用另一个 app-server 的 `notLoaded` 推测状态，不写入 Codex，也不向自动恢复提供触发信号。
- 最多检查 512 个锁条目中的 24 个近期主会话，每个文件倒读至多 16 MiB。开始记录缺失、归属不明或证据不全时提示覆盖不足；超过 3 分钟没有新事件的开放轮次显示「状态未知」，超过 45 秒未刷新时不沿用活动计数。它不是精确的全局运行清单。
- 隐私模式默认用编号替代名称。点「关闭隐私模式并显示名称」可在本机显示目录名和会话标题。若没有绑定项目，则使用会话标题。关闭隐私模式也会影响应用其他页面。
- 异常退出后，只有在持有独占锁、确认套接字拒绝连接且二次核对属主、类型、权限及文件身份一致时，后台才重新建立自己的本地连接。不会抢占运行中的服务。

## 原会话自动恢复

支持实测组合：Apple Silicon、macOS 27.4、Desktop 26.1215.41732 和内置 CLI 0.179.0-alpha.5.1。应用与 CLI 摘要、进程归属或文件锁不匹配时不写入。系统版本下限不是覆盖承诺。

- **每次启动后台时默认关闭。** 显式开启后，只考虑最近 50 个目录条目中由原桌面持有的本地用户主会话。自动化、语音、子会话、派生会话、既有停顿及未能核实的会话不纳入。仅退出界面不会结束后台。关闭开关阻止新提交，不撤回已提交的消息。
- **额度条件。** 普通任务须有结构化额度错误；两轮之间的 Goal 须出现新的 `usageLimited` 状态。单凭重置倒计时、日志静默或目标标签均不触发。发送前再次核对额度窗口、预留量、当前轮次、模型和权限配置、待处理输入、用户暂停、并发与重试上限。
- **同一写入者。** 识别签名应用下真正处理桌面任务的主服务，排除辅助进程。对指定会话用 `F_GETLK` 只读检查全文件排他锁，并通过文件设备号、inode、打开文件的进程和启动身份核对归属。不会尝试加锁、抢占租约或启动共享守护进程。检查与官方入队不是原子事务；不确定时停止自动重发。
- **普通会话。** 通过实验性 `thread/queue/add` 提交一次，由原桌面进程消费。写入前持久化意图；队列 ACK 不计作续跑。必须在同一会话的不同轮次中匹配到 `userMessage.clientId`。未能确认时保留待复核状态，重启也不重发。
- **Goal。** 只恢复已有目标的状态，标明自动操作，不改目标、预算或已用量。至少等下一个检查周期再读；若原桌面已自行开始、目标被修改、用户加入消息或预算耗尽，不额外续发。其他条件均满足才走同一条队列路径。
- **两种能力分开。** 原 Windows IPC 的兼容性判断仍独立；Mac 队列既不伪造实时线程状态，也不调用 `thread/resume`、`turn/start` 或 `thread/queue/start`。可参考上游[队列服务](https://github.com/openai/codex/blob/main/codex-rs/ext/queue/src/service.rs)和[队列请求处理](https://github.com/openai/codex/blob/main/codex-rs/app-server/src/request_processors/thread_queue_processor.rs)；实际准入基于本机版本和专用实测。

## 构建与验证

使用独立的 arm64 Node.js 24.21.0、Rust 1.99.0 和 Xcode。构建配置最低版本为 macOS 13.5，实际验收环境为 macOS 27.4，不能据此推断所有旧版系统都受支持。准备脚本会核对官方 Node 归档及 SHA-256 清单；离线时可同时指定 `CCC_NODE_ARCHIVE` 和 `CCC_NODE_SHASUMS`。

```sh
npm ci
npm test
npm run desktop:build -- --bundles app
app="$PWD/src-tauri/target/release/bundle/macos/Codex Control Center.app"
out="$PWD/src-tauri/target/mac-queue-internal"
cargo test --manifest-path src-tauri/Cargo.toml --locked --release
CODEX_CONTROL_CENTER_NATIVE_TEST_HELPER="$app/Contents/MacOS/codex-control-center" node --test test/mac-native-broker.test.mjs
npm run package:mac:internal -- "$app" "$out"
npm run verify:mac:internal -- "$out"
(cd "$out" && shasum -a 256 -c SHASUMS256.txt)
```

原生测试需要先完全退出控制中心，测试不会覆盖现有服务。输出目录必须尚不存在。手动工作流 `.github/workflows/macos.yml` 只验证，不上传产物或创建 Release。

## 2026-12-27 · macOS 预览版验收

本次保留原有队列写入限制，仅修复控制中心自身连接和只读活动显示。应用版本为 0.1.0，Mac 发布标签为 `v0.1.0-macos.1`。下方 12 月 19 日的测试是基线，不能当成本次又发出了续跑指令。

- Node 24.21.0：262 项，256 项通过、6 项跳过、0 失败。本次未占用正在验收的全局服务地址运行独立原生进程夹具。Rust：13/13 通过，含拒绝活跃端点、链接和权限异常端点的测试。
- 实机：在 macOS 27.4、Desktop 26.1218.51550 下，本地安装版从已退出进程遗留的通信端点恢复，真实额度、最近会话与活动主任务读取通过。此版本只读，不放开队列续跑。
- 新的 DMG 只读挂载、ZIP 解压、签名、内嵌 Node、目录内容一致性与来源审查通过。公开资产只重命名同一批候选包并重新生成校验清单，不重新签名。构建脚本的 INTERNAL 标识表示产物本身不会触发公开发布，发布审批与复核单独执行。

## 2026-12-19 · 早期构建验收

| 范围 | 实测结果 |
| --- | --- |
| ARM64 应用 | 嵌入 Node 24.21.0 和许可文件；在无需开发工具路径的环境中启动。 |
| 核心测试 | 固定版本 Node 配合候选包原生助手共 257 项，252 通过，5 项 Windows 专用测试跳过，0 失败。Rust 测试 12/12。 |
| 安装包 | 临时签名校验和磁盘映像验证通过。只读挂载 DMG，复制应用，与 ZIP 解压后的目录逐文件比对一致。分别从两份副本启动。 |
| 运行状态 | 真实账户额度、历史、只读会话目录、汇总、性能、版本化定价和诊断接口可读取。观察到中文主窗口、悬浮窗、隐私遮挡、Token 页及已禁用的恢复开关。 |
| 生命周期 | 关闭窗口后仍可查询后台；仅退界面后从另一份副本重开，后台进程身份不变。修复系统默认退出绕过后台清理的问题后，验证 ⌘Q 停止界面、后台和通信助手，并释放两个锁及套接字。 |
| 未验证项 | 系统通知真实弹出、登录后自启、跨多种系统版本和睡眠后恢复未按实机通过处理。没有变更系统通知或登录策略。 |

### 续跑证据与边界

两条专门创建的本地测试会话各经历一次连接验证和一次调度验证，共四次队列提交。原会话均产生了各自的新轮次。通过消息标识、原桌面端回读和完成标记交叉验证，未观察到重复请求。两个测试会话已归档；没有操作日常工作会话。

- 普通任务：调度测试在隔离驱动中注入结构化限额错误和额度转变；实际额度在写前仍由官方接口检查。
- Goal：仅对专用测试目标模拟 `usageLimited`，验证激活时身份、原预算及已用量不变。新轮次完成后核对了目标自身的 `complete` 结果；目标在完成后被清理不能单独作为证据。
- 调度测试使用候选包中的后台代码和原生助手。测试会话由应用创建，生产规则不自动纳入该类会话，隔离驱动只把这两条已获准的会话作为输入，并使用无副作用的固定回复。测试驱动和模拟触发器没有打进应用。
- 第二次 Goal 实测发现，独立读取者在原窗口仍运行时可能暂报 `interrupted`。终态判定已增加结束时间要求，另以新包只读复核原消息和完成轮次，并加回归测试。没有为重验额外发送消息。
- 以上不等于自然耗尽到重置的全周期，也不等于通过正式的用户主会话筛选在自然故障中完成无人值守验收。该证据用于预览版，不代表稳定版、全自动自然周期或 Apple 公证已通过。

### Node 构建路径

通用原始扫描仍如实报告 Node 内的上游构建路径。[来源专项审查](dependency-licenses.md#macos-node-vendor-path-review)针对本次候选通过：校验官方归档及原始 Node 的固定摘要，独立重签参考副本与包内运行时逐字节相同。篡改运行时、其他文件出现路径和本机构建根命中均不能豁免。发布检查和整体发布批准仍分开。

## 本机检查

需要 Node.js 24 或更新版本。先打开已登录的 Codex 桌面应用，在仓库根目录执行：

```sh
npm run --silent doctor:mac
```

命令不接受会话 ID 或其他参数。它从当前用户的运行进程识别应用，检查包标识、签名和内置 CLI 的父进程链。它只检查当前 Codex 主目录下两个已知的本地连接地址，不向套接字发送数据。另用应用内置 CLI 启动独立的 stdio 客户端，读取额度和模型目录，然后关闭该客户端。

- `status: read-only-connected` 表示只读检查成功。退出码 0 只代表这一点。
- `desktopIpc: refused` 表示有套接字文件，但连接被拒绝。`appServerControl: missing` 表示对应的共享控制地址不存在。`listening-unverified` 也不代表可以接续会话。
- `queueVersion: matched` 表示命中测试版本，不代表已启用或已验证每个会话。旧版 IPC 的 `compatibility` 可能仍为 `not-verified`。检查不会读取聊天内容、创建会话、修改 Goal、重启桌面端或启用后台服务。
- 命令只显示版本、连接状态、模型数量等固定字段，不输出账户信息、具体额度、路径或会话标识。

## Evidence summary

The Apple Silicon preview uses an opt-in queue transport on the pinned Desktop/CLI pair. Two dedicated chats each received two correlated continuations through their original owner. The Goal evidence includes completed status and unchanged identity and budget at activation. The trigger and the selection of the dedicated fixtures were controlled by an isolated driver, not a natural quota outage. The original queue candidate was checked with a read-only replay and a launch from the DMG. The public preview adds independent, read-only activity observations and stale broker recovery. It is ad-hoc signed, not notarized, and does not enable automatic recovery by default.
