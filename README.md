# Uzawa Reisa Studio

基于「UI + LLM 会话」核心框架，通过可拔插的独立功能模块扩展能力的本地优先 AI 桌面应用。

## 设计理念

- **UI + LLM 会话的基础框架**：主应用只承担基础外壳职责——提供统一的桌面界面、本地配置与会话管理，以及连接大语言模型（LLM）的基础对话能力，自身不绑定具体业务功能。
- **可灵活拔插的扩展模块**：业务功能以独立模块的形式接入，模块基于统一的契约与宿主生命周期接入主应用，可在不改动宿主核心代码的前提下灵活启停、增删与扩展。
- **独立可用，亦可赋能会话**：每个扩展模块既是完整独立的功能单元，拥有各自的界面工作区、配置与私有存储，可以脱离会话单独使用；同时也能将自身能力注册暴露给 LLM 会话，让模型在对话中直接调用模块功能完成任务。
- **清晰边界与本地优先**：宿主与模块、模块与模块之间的数据相互隔离，跨边界协作只通过显式注册的能力接口与受限通信通道完成；会话、凭据、索引与业务数据均保留在本地。

## 提供的功能

### 1. 主应用（Agent 会话与桌面宿主）

- **流式会话与工具调用**：支持配置 OpenAI 兼容模型端点（Base URL、Model ID、加密存储的 API Key 及连接测试）；对话支持实时流式输出、Markdown（含 GFM）渲染、工具调用过程与结果展示、Token 用量统计以及随时取消生成。
- **会话与附件管理**：本地 SQLite 持久化会话与消息历史，支持侧栏搜索、重命名、分页加载与删除；支持在会话中添加附件（文本类附件内联随历史保留，其余文件保存至主应用本地附件目录）。
- **会话角色（Role）**：支持在设置中新建、编辑、停用和删除会话角色（内置默认角色“运维排查专家”）；新建会话时选定角色并支持叠加全局默认 System Prompt。
- **模块管理与桌面集成**：支持在模块管理页启停内置模块、查看已注册能力并进入各模块独立设置；提供主题切换（跟随系统 / 浅色 / 深色）、快速切换器、窗口位置大小记忆、数据目录迁移、系统托盘、开机自启以及桌面悬浮入口（Desktop Pet / 快捷弹窗）。

### 2. 内置功能模块

| 模块 | 说明 | 提供能力 / 工作区 |
| --- | --- | --- |
| **知识库** (`knowledge`) | 管理本地文档来源，监听变更并后台增量索引，基于向量与全文实现混合检索。 | 提供来源/文档/检索测试工作区与模块设置；向 Agent 注册 `search`、`list_documents`、`read_document`、`upload_document` 4 个能力。 |
| **卡片笔记** (`card-note`) | 本地优先的阅读笔记卡片管理，支持书籍、摘录、正文、页码与全局标签。 | 提供列表/网格双视图工作区与同步设置面板，支持 Markdown 与 KaTeX 数学公式、附件、JSON 导出导入及 Git 同步。 |
| **待办事项** (`todo`) | 本地任务、分类与进度记录管理，支持状态流转（未开始/执行中/已完成/已超时）、截止时间及多条件过滤。 | 提供待办工作区与桌面悬浮小组件；向 Agent 注册 `list_todos`、`get_todo`、`update_todo_status`、`list_categories`、`list_progress` 5 个能力。 |
| **代码仓库** (`repo-explorer`) | 注册本地代码仓库并为其分配标签与描述，在虚拟路径沙箱内提供只读检索。 | 提供仓库注册表设置面板；向 Agent 注册 `list_repos`、`ls`、`read_file`、`glob`、`grep` 5 个只读能力（统一使用 `/repos/<仓库名>/` 虚拟路径，防止宿主机路径泄露）。 |

## 运行方式

### 环境要求

- **Node.js**：22.12+
- **pnpm**：11（仓库固定 `pnpm@11.22.0`）

### 安装依赖

```sh
pnpm install
```

### 开发与预览

```sh
pnpm dev             # 启动 Vite 前端预览（http://127.0.0.1:5173，无 Electron IPC 时以本地演示模式运行）
pnpm dev:desktop     # 编译主进程与 Preload 并启动 Electron 桌面开发窗口
```

### 构建与打包

```sh
pnpm build           # 执行类型检查、依赖边界检查及前端与 Electron 编译
pnpm start           # 启动已构建的 Electron 桌面应用
pnpm dist            # 构建并通过 electron-builder 生成安装包（Windows NSIS / macOS DMG / Linux AppImage）
```

### 测试与代码检查

```sh
pnpm test            # 运行基础包、模块与桌面端的单元及集成测试
pnpm test:desktop    # 在隐藏窗口下运行 Electron 冒烟测试
pnpm typecheck       # 全仓库 TypeScript 类型检查
pnpm check:boundaries # 校验主应用、基础包与模块间的依赖边界
pnpm format:check    # Prettier 代码格式检查
```

## 基础技术框架

- **工程架构**：基于 `pnpm` Workspace 的 Monorepo 结构，划分为桌面宿主（`apps/desktop`）、基础共享包（`packages/*`）与独立功能模块（`modules/*`），使用 TypeScript 5.9 开发并通过边界检查脚本约束依赖方向。
- **桌面与前端层**：
  - **Electron 41**：桌面应用外壳、主进程运行环境、受限 Preload IPC 桥、系统托盘与 `safeStorage` 凭据加密。
  - **React 19 + Vite 7 + esbuild**：渲染层 UI 与主进程/Preload 构建。
  - **共享组件库（`@reisa/ui`）**：统一的设计 Token、基础交互组件与 `lucide-react` 图标，配合 `react-markdown`、`remark-gfm` 与 `katex` 完成内容渲染。
- **Agent 与模块层**：
  - **Vercel AI SDK v7（`ai` + `@ai-sdk/openai-compatible`）**：在 `@reisa/agent-adapter` 中负责对接模型服务、转换全量工具定义与统一流式事件。
  - **TypeBox（`@sinclair/typebox`）**：定义并校验模块能力契约的输入/输出 JSON Schema。
  - **模块化基础包**：`@reisa/module-sdk`（纯契约与类型）、`@reisa/module-host`（模块生命周期与能力注册/调用入口）、`@reisa/foundation`（应用数据布局、配置、凭据与基础服务）。
- **本地存储与检索**：
  - **`node:sqlite`**：Node.js 内置 SQLite，用于持久化主应用会话与角色，以及知识库元数据、卡片笔记、待办事项等模块私有数据。
  - **LanceDB（`@lancedb/lancedb` + `apache-arrow`）**：为知识库模块提供本地向量与全文混合检索。
  - **`chokidar` / `ignore` / `picomatch`**：分别用于本地文档目录变更监听、`.gitignore` 规则解析及虚拟路径 Glob 匹配。
- **测试与分发**：Node.js 原生测试运行器（`node --test`）与 `electron-builder`。
