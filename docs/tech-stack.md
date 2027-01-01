# SparkBom 技术选型

第一版目标：多个本机编码 Agent 进入同一个群聊。群聊绑定一个工作空间。工作空间本质是本地目录，里面可以有多个项目。Agent 读取这个工作空间里的项目，围绕功能迭代方案讨论，并根据彼此的输出交叉验证。讨论阶段只读。讨论对齐后，指定一个 Agent，直接开 Worktree 干活。

产品形态：桌面应用。界面按社交软件的群聊来做。

## 选型结论

| 层 | 选择 | 原因 |
| --- | --- | --- |
| 桌面壳 | Tauri 2 | 本机工具更轻，能直接拉起 CLI、读本地目录 |
| 界面 | React + Vite | 群聊界面用前端写 |
| 本机后端 | Rust（Tauri commands） | 拉起 CLI、编排讨论、读写本地数据，不再另起 Node 服务 |
| 存储 | SQLite | 讨论记录、Agent 配置都在本机 |
| Agent 接入 | Rust 子进程调用各家 CLI | 不重写模型推理，复用本机已登录工具 |
| 工作空间读取 | 各 CLI 在工作空间目录自行读文件 | 应用不上传整个目录 |

## 首批适配器

- Codex：`codex exec --sandbox read-only -C <项目>`
- Grok Build：`grok --cwd <项目> -p <议题>`，讨论期限制为只读工具
- DeepSeek Harness：在项目目录运行 `dsh --profile headless`

CLI 先自动检测。检测失败时，显示安装说明，并允许手动指定已安装的 CLI 路径。

没有真实 CLI 时，可用 Mock Agent 跑通群聊。Grok Bot 不进第一版。

## 明确不做

- 先做网站或只提供 localhost 页面
- 跨机器同事 Agent
- 飞书写入
- 自研大模型推理
