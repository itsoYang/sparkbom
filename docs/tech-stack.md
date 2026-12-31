# SparkBom 技术选型

MVP 目标：多个本机编码 Agent 接入同一讨论室，读取本地项目，围绕功能迭代方案做独立发言和交叉验证。讨论期默认只读，不改代码。

产品形态：桌面应用，不是网站。

## 选型结论

| 层 | 选择 | 原因 |
| --- | --- | --- |
| 桌面壳 | Tauri 2 | 本机工具更轻，能直接拉起 CLI、读本地目录 |
| 界面 | React + Vite | 讨论室界面用前端写 |
| 本机后端 | Rust（Tauri commands） | 拉起 CLI、编排讨论、读写本地数据，不再另起 Node 服务 |
| 存储 | SQLite | 讨论记录、Agent 配置都在本机 |
| Agent 接入 | Rust 子进程调用各家 CLI | 不重写模型推理，复用本机已登录工具 |
| 项目读取 | 各 CLI 在项目目录自行读文件 | 应用不上传整个仓库 |

## 首批适配器

- Codex：`codex exec --sandbox read-only -C <项目>`
- Grok Build：`grok --cwd <项目> -p <议题>`，讨论期限制为只读工具
- DeepSeek Harness：在项目目录运行 `dsh --profile headless`

没有真实 CLI 时，可用 Mock Agent 跑通讨论室。Grok Bot 不进第一版。

## 明确不做

- 先做网站或只提供 localhost 页面
- 跨机器同事 Agent
- 飞书写入
- 改代码、拉分支、合并
- 自研大模型推理
