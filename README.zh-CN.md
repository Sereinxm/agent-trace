<div align="center">

# AgentTrace

**本地优先的 AI 编码 Agent 轨迹查看器。**

把 `pi` 与 `opencode` 的会话日志变成可搜索的时间线：思考、工具调用、token、成本、耗时、子 Agent 与磁盘占用，全部留在本机。

[快速开始](#快速开始) · [功能](#功能) · [截图](#截图) · [English](README.md)

[![CI](https://github.com/Sereinxm/agent-trace/actions/workflows/ci.yml/badge.svg)](https://github.com/Sereinxm/agent-trace/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Sereinxm/agent-trace?color=bd93f9&label=release)](https://github.com/Sereinxm/agent-trace/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D24-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Vue 3](https://img.shields.io/badge/Vue-3-42b883?logo=vue.js&logoColor=white)](https://vuejs.org)

</div>

![AgentTrace 轨迹视图](docs/images/trajectory.png)

## 为什么需要 AgentTrace

编码 Agent 留下的不只是一段对话：还有分叉的轮次树、思考块、工具调用与重试、子 Agent、token 用量，以及越积越多的 JSONL / SQLite 文件。直接读原始日志很慢，终端截图也回答不了「token 到底花在哪了」。

AgentTrace 是这些数据的只读显微镜：

- **看清真实分支。** `pi` 会话是树结构，被放弃的分支会淡化，只展示当前叶子路径。
- **排查工具循环。** 每次调用与结果配对，展示入参、输出、错误状态与估算耗时。
- **下钻子 Agent。** 打开 `subagent` 子会话，不丢失父轨迹的位置。
- **理解成本。** 每轮 token、缓存读写、推理 token、耗时与成本。
- **安全清理。** 先预览任意会话的开头内容，按项目查看 pi 与 opencode 占用，两步确认后归档旧 pi 会话。
- **保持私密。** 只连本机，无遥测、无上传、无账号。

## 功能

| 功能 | 说明 |
|---|---|
| **双数据源** | `pi` JSONL + `opencode` SQLite，均只读；存储页跟随顶栏的全局数据源切换 |
| **时间线 + 记录表** | Overview 时间线、虚拟化轮次表、右侧检查器 |
| **深度检查** | 思考、工具 I/O、Markdown、代码高亮、用量、结束原因 |
| **子 Agent 下钻** | 跟随 `subagent` 工具调用生成的子会话 |
| **搜索与过滤** | 会话搜索、记录搜索、类型过滤、仅当前分支 |
| **大轨迹友好** | 虚拟滚动，1 万条以上记录仍可流畅浏览 |
| **存储面板** | pi 文件与 opencode SQLite 的项目/会话占用、Top 文件、内容预览、pi 归档审计 |
| **Dracula Colorful** | 参考 OpenIDEA 色板调校的暗色主题 |

## 快速开始

**要求：** Node.js **>= 24**（opencode 适配器使用内置 `node:sqlite`）。

```bash
git clone https://github.com/Sereinxm/agent-trace.git
cd agent-trace
npm install
npm run dev
```

打开 <http://localhost:5173>。API 默认监听 `8787`，Vite 会把 `/api` 代理过去。

还没有会话？直接加载合成演示数据：

```bash
npm run dev:demo
```

演示只读取 `demo/sessions/` 与 `demo/opencode.db`，归档写入 `demo/archive/`，不会碰你的真实 Agent 数据。

## 截图

### 轨迹表 + 检查器

![轨迹表](docs/images/trajectory.png)

### 会话时间线

![会话时间线](docs/images/timeline.png)

### 归档前内容预览

![存储预览](docs/images/storage-preview.png)

### 存储页（opencode 数据源）

![opencode 存储](docs/images/opencode-storage.png)

## 数据源

| 来源 | 默认路径 | 覆盖变量 | 说明 |
|---|---|---|---|
| **pi** | `~/.pi/agent/sessions` | `PI_SESSIONS_DIR` | JSONL 会话文件，支持活动分支 |
| **opencode** | `~/.local/share/opencode/opencode.db` | `OPENCODE_DB` | 只读打开 SQLite；存储按消息/片段 JSON 字节估算 |
| **归档区** | `~/.pi/agent/archive/sessions` | `PI_ARCHIVE_DIR` | 仅移动 + `archive-manifest.jsonl` 审计 |
| **API 端口** | `8787` | `PORT` | 开发时由 Vite 代理 `/api` |

## 工作原理

```mermaid
flowchart LR
  A["浏览器<br/>Vue 3 + Astryx"] -->|"/api · localhost"| B["Express<br/>薄 API"]
  B --> C["parse.ts<br/>pi JSONL → 记录"]
  B --> D["opencode.ts<br/>SQLite → 记录"]
  B --> E["storage.ts<br/>扫描 · 归档"]
  C --> F["会话列表 · 时间线 · 轨迹表 · 检查器"]
  D --> F
  E --> G["存储面板"]
```

后端刻意做薄：解析与统计全部在 `server/` 下的纯函数里，便于测试；HTTP 层只负责读文件、路径校验与 JSON 返回。前端拿到类型化记录后只做渲染。

## 安全与隐私

- **默认只读。** 浏览过程不修改会话文件；opencode 数据库以只读方式打开。
- **没有外部请求。** 只访问本机 API，无遥测、无云依赖。
- **Markdown 安全渲染。** 消息 Markdown 由 Astryx 的安全渲染器输出。
- **路径约束。** 文件读取与归档移动都限制在配置的 sessions 目录内。
- **归档 pi 文件而不是删除。** 归档会移动 `.jsonl`、保留相对目录、写入审计清单，并跳过最近 10 分钟仍在写入的文件。
- **opencode 保持只读。** opencode 存储页只读取 SQLite 与附属目录，不写数据库；归档目前只支持 pi JSONL 文件。
- **有界预览。** pi 预览最多读取文件开头 1 MB / 12 条；opencode 预览最多读取前 24 条消息 / 12 条内容。90 MB 的会话也能秒开；完整时间轴只在需要时加载。

## 开发

```bash
npm run typecheck   # Vue + 服务端类型检查
npm test            # 解析 / opencode 映射 / 存储 / 虚拟窗口测试
npm run build       # typecheck + 生产构建
```

CI 会在每次 push 与 PR 上跑这三项。

## 路线图

- Codex CLI 与 DeepSeek Harness 适配器
- 跨全部会话的全文搜索
- 跨会话成本与 token 仪表盘
- 导出轨迹为 Markdown / JSON
- 安全的 opencode 会话归档 / 清理（导出 + 校验后清理 SQLite）
- 浅色主题与英文界面

> 当前界面为中文；数据模型与语言无关，国际化主要是文案工作。

## 参与贡献

欢迎提 Issue 和 PR，适合新手的任务会打上标签。

提交 PR 前：

1. 跑通 `npm run typecheck`、`npm test`、`npm run build`。
2. 不要提交真实 Agent 会话、API Key 或个人路径；截图和复现请使用 `demo/` 里的合成数据。
3. 新的解析逻辑保持纯函数，并补一个基于 fixture 的测试。

如果 AgentTrace 帮你省了时间，点一个 Star 或转给同事，能让更多人发现它。

## 许可证

MIT © 2026 Serein，详见 [LICENSE](LICENSE)。

## 致谢

使用 [Vue 3](https://vuejs.org)、[Vite](https://vite.dev)、[Express](https://expressjs.com) 与 [Astryx](https://astryx-vue.pages.dev) 构建。轨迹视图参考了 `pi`、`opencode` 与 DeepSeek Harness 的交互，与它们均无隶属关系。