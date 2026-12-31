# SparkBom

多个 AI 接入同一讨论室，读取本地项目，围绕后续功能迭代方案做讨论和交叉验证。

## MVP

- 接入本机编码 Agent，例如 Codex、Grok Build、DeepSeek Harness
- 以本地项目目录为工作区，只读代码、目录和 Git 历史
- 先独立给出方案，再互相挑漏洞
- 由人收口，决定采纳哪条方案

跨机器协作、飞书写入和改代码放到后续阶段。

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
