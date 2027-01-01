# SparkBom

SparkBom 是桌面应用。多个本机编码 Agent 进入同一个群聊。群聊绑定一个工作空间。工作空间本质是本地目录，里面可以有多个项目。Agent 读取这个工作空间里的项目，围绕功能迭代方案讨论，并根据彼此的输出交叉验证。讨论对齐后，指定一个 Agent，直接开 Worktree 干活。

界面按社交软件的群聊来做，支持跟随系统、浅色和深色主题。

## 第一版

- 接入本机编码 Agent：Codex、Grok Build、DeepSeek Harness
- 自动检测这些 CLI。检测失败时，显示安装说明，并允许手动指定已安装的 CLI 路径
- 群聊绑定工作空间。工作空间是本地目录，里面可以有多个项目
- 支持多 Worktree 切换。切换后，讨论读取当前选中的 Worktree，并显示相对主分支和未提交差异
- 多个 Agent 讨论方案，并互相交叉验证
- 讨论阶段只读。讨论对齐后，指定一个 Agent，直接开 Worktree 干活
- 开工后可以继续给指定 Agent 发消息，让它在同一个 Worktree 里接着干

跨机器同事 Agent、飞书写入和 Grok Bot 接入放到后续阶段。

产品形态是桌面应用。技术选型见 [docs/tech-stack.md](docs/tech-stack.md)。

## 运行

需要 Node.js、pnpm、Rust，以及 [Tauri 2 系统依赖](https://v2.tauri.app/start/prerequisites/)。

```bash
pnpm install
pnpm tauri dev
```

本机没有 Codex / Grok Build / DeepSeek Harness 时，可以先选两个 Mock Agent 跑通讨论流程。

讨论期适配器会限制为只读：

- Codex：`codex exec --sandbox read-only -C <项目>`
- Grok Build：`grok --cwd <项目> --sandbox read-only --tools read_file,grep,list_dir -p <议题>`
- DeepSeek Harness：在项目目录运行 `dsh --profile headless --approval-policy never`
