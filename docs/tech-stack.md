# SparkBom 技术选型

MVP 目标：多个本机编码 Agent 接入同一讨论室，读取本地项目，围绕功能迭代方案做独立发言和交叉验证。讨论期默认只读，不改代码。

## 选型结论

| 层 | 选择 | 原因 |
| --- | --- | --- |
| 语言 | TypeScript | 前后端同构，方便后续加 CLI 适配器 |
| 运行时 | Node.js 22 | 本机已有，足够跑本地守护进程 |
| 包管理 | pnpm | 安装快，适合单仓 |
| 本地服务 | Hono + WebSocket | 轻量，适合本机 Hub |
| 前端 | React + Vite | 做讨论室页面足够 |
| 存储 | SQLite | 讨论记录、Agent 配置都在本机 |
| Agent 接入 | 子进程调用各家 CLI | 不重写模型推理，复用本机已登录工具 |
| 项目读取 | 各 CLI 在项目目录自行读文件 | Hub 不上传整个仓库 |

## 首批适配器

- Codex：`codex exec --sandbox read-only -C <项目>`
- Grok Build：`grok --cwd <项目> -p <议题>`，讨论期限制为只读工具
- DeepSeek Harness：在项目目录运行 `dsh --profile headless`

Grok Bot 不进第一版。它默认在云端电脑工作，不是本机编码 CLI。

## 明确不做

- 跨机器同事 Agent
- 飞书写入
- 改代码、拉分支、合并
- 自研大模型推理
