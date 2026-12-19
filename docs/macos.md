# macOS 适配：只读连接检查

当前可在 Apple Silicon 上验证 Codex 桌面应用、内置 CLI 和官方只读接口。**尚无 Mac 安装包，也未启用原会话自动恢复。** Windows 发布包保持不变。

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
