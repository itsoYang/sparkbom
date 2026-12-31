# SparkBom

多个 AI 接入同一讨论室，读取本地项目，围绕后续功能迭代方案做讨论和交叉验证。

## MVP

- 接入本机编码 Agent，例如 Codex、Grok Build、DeepSeek Harness
- 以本地项目目录为工作区，只读代码、目录和 Git 历史
- 先独立给出方案，再互相挑漏洞
- 由人收口，决定采纳哪条方案

跨机器协作、飞书写入和改代码放到后续阶段。

技术选型见 [docs/tech-stack.md](docs/tech-stack.md)。

## 本地运行

需要 Node.js 22、pnpm，以及至少两个已安装并登录的本机 CLI：`codex`、`grok`、`dsh`。

```bash
pnpm install
pnpm dev
```

- Hub：http://127.0.0.1:8787
- 讨论室：http://127.0.0.1:5173

讨论记录写在 `~/.sparkbom/sparkbom.db`。Hub 只读取项目目录的一层文件名和 Git 摘要，具体读代码由各 CLI 在该目录中自行完成。

## 讨论流程

1. 填写本地项目路径和议题，打开讨论室
2. 可用的 Agent 各自给出方案
3. 各 Agent 阅读全部方案并挑漏洞
4. 由人选择采纳哪一份方案

讨论期适配器按只读方式调用：

- Codex：`codex exec --sandbox read-only -C <项目>`
- Grok Build：`grok --cwd <项目> --sandbox read-only --tools read_file,grep,list_dir -p <议题>`
- DeepSeek Harness：在项目目录运行 `dsh --profile headless --approval-policy never`
