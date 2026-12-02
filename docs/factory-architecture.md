# `factory` 产品形态与技术架构定稿

> **文档定位**：基于最新一轮产品收敛形成的 `factory` 最终产品形态、模块边界、MCP 角色说明与全栈技术选型。<br>
> **核心原则**：`factory` 不是一个“用来看报表、点签字的治理大盘”，也不是一套重型中央平台，而是一套**以 CLI 为核心、以 Git 为中央知识与审计总线、以极薄 Web/SQLite 为可重建读索引的迁云执行与验证体系**。`agent-kit` 作为标准化能力资产包（Skills、Work Packages、模板与硬门禁规则）随 `factory` 统一版本管理与分发。

## 零、核心产品定位原则（Wave 0 定稿）

1. **轻底座，绝不做重型服务端**：重能力全部下沉到 `factory` CLI（本地开发机与云端无状态 AgentCore MicroVM 跑同一份 CLI）；跨 78 应用的事实、LLM 增强分析与 SME 签字均落盘至企业内部 Git 仓 `migration-knowledge`；ECS 服务端与本地 SQLite 仅作为**可随时删库重建的聚合读索引**、Webhook 调度器与极薄操作台。
2. **认知基建双轨协同，知识状态与风险处置严格隔离**：
   - **确定性取证（`factory scan`）**：优先复用编译产物/运行观测与最小必需静态扫描，产出零幻觉跨应用依赖骨架与显式 `UNKNOWN` 盲区；
   - **LLM 增强分析（`factory analyze` / OpenWiki）**：盲区驱动，消化 `UNKNOWN`、提炼业务规则与迁移语义陷阱，结果以 `HYPOTHESIS` 落盘，**严禁自动解除 Stage 1 硬门禁**；
   - **Code Graph 推进边界**：不造通用全量图谱平台，当前只死磕 **跨应用共享表汇聚（含 DBA MDA 日志）** 与 **PR 增量共享表拦截** 两刀，C 与 Java 1.4→17/Spring 3.5+ 适配器按试点应用按需补齐。
3. **不增加工程师理解成本：PR 级极简、Wave 级兜底**：
   - **一线工程师**：全程只面对 `factory verify`（红/黄/绿结果 + 修复建议）与自动生成的 1 页双跑证据单；
   - **波次级风险（回滚演练、批处理死线、清单外下游、脱敏基线、SME 排期、旧库退役）**：收拢为每波 1 张 `wave-gate` 准入卡，由波次负责人/DBA/运维按波次填写一次，不摊给每个 PR。
4. **当前聚焦「3 死磕」**：① 硬骨头试点与逐笔/耗时双跑证据链；② 78 应用全景共享表测绘（含 MDA）与无死锁波次；③ Stage 1 硬门禁（共享表写入拦截 + 高确定性静默杀手规则）与反例验证。其余非关键美化、双 COBOL 解析器并行与过度自动化一律暂缓。

---

## 一、产品定位与模块全景

整个系统统一命名为 **`factory`**，采用单一 Monorepo 管理。下图描述目标模块布局。当前前端源码位于仓库根目录的 `src/`，构建后由 `factory-server` 托管 `dist/`。CLI、服务端和 AgentCore 共用根目录的 `package.json`，Agent Kit 有自己的包清单。

```text
factory/
├── packages/
│   ├── agent-kit/        # 标准化迁移资产包（Artifactory SemVer 发版）
│   │                     #   • Skills（供 IDE Copilot / Claude Code 加载）
│   │                     #   • WP-00 ~ WP-07 工作包规范与验证规则
│   │                     #   • 机械改造模板（Harness YAML / Dockerfile / Vault / 固定路径替换）
│   │                     #   • Portal 填表配方（SailPoint / ServiceNow / CyberArk 表单映射）
│   │
│   ├── cli/              # 本机执行引擎（`factory` CLI）
│   │                     #   • `factory onboard`   : 参数推导 + 本机浏览器自动填表 + GHE/Harness API
│   │                     #   • `factory batch-pr`  : 模板/脚本批量生成机械改造 PR（带 Dry-Run Diff）
│   │                     #   • `factory verify`    : 本地确定性检查（WP-00 基线 / Lint / Schema）
│   │                     #   • `factory ui`        : 打开/连入共享 Web 界面
│   │
│   ├── server/           # 轻量共享服务端（`factory-server`，部署于内部 ECS DEV）
│   │                     #   • CodeGraph + OpenWiki 增量索引引擎（统一维护 78 仓知识真相）
│   │                     #   • MCP Server（把图谱/Wiki/共享库锁/规则按需喂给 IDE AI 与云端 Reviewer）
│   │                     #   • 轻量状态账本（Roadmap 进度、Onboarding 回执、Batch PR 追踪、DB 锁）
│   │                     #   • 静态托管 `packages/ui` 前端页面
│   │
│   └── ui/               # 可视化操作台（100% 英文界面，Phosphor Icons）
│                         #   • Roadmap      : M7–M23 Wave 路线图、真实进度与共享库阻塞
│                         #   • CodeGraph    : 跨应用调用图、Sybase 共享表影响半径、OpenWiki 浏览
│                         #   • Onboarding   : 跨项目 Onboarding 执行清单、一键触发本机填表与 API
│                         #   • Batch PRs    : 选择机械改造模板 + 目标仓、预览 Diff、批量提 PR 与追踪
│                         #   • Sign-Off     : 轻量 SME 业务规则确认与 WP-00 基线签核
│
└── cloud/
    └── agentcore/        # AWS Bedrock AgentCore Runtime（全 TypeScript · ARM64 MicroVM + VPC Mode + Cedar）
                          #   • 唯一调度入口：由 factory-server 验签去重后异步 InvokeAgentRuntime
                          #   • [Phase 1] factory-pr-reviewer      : Stage 1 确定性检查 + Stage 2 Strands TS 调只读 MCP 预审
                          #   • [Phase 1] factory-knowledge-builder: 复用 packages/scanner 推 /api/ingest/facts + 增量 OpenWiki
                          #   • [Phase 2] wp00-dualrun-triage / red-green-crystallizer（详见 agentcore-runtime-design.md）
```

> 详细设计与接口契约参见 **[AWS Bedrock AgentCore Runtime 设计文档](agentcore-runtime-design.md)**。

---

## 二、核心执行能力设计（解决真实痛点）

### 2.1 Onboarding Factory（跨项目自动化开环境）

- **核心思路**：不做重型云端浏览器代理，也不做低价值的邮件模板生成（废弃原 Channel C 邮件包）；聚焦真实高频阻塞点，拆成两条务实通道：
  1. **直连 API 通道（GHE + Harness）**：通过官方 API 自动创建/配置分支保护、Webhook、Harness Service/Environment/Pipeline 骨架，并记录返回资源 ID。
  2. **本机浏览器自动填表通道（Portal Autofill）**：针对 SailPoint、ServiceNow、CyberArk 等无 API 或需企业 SSO/MFA 的内网门户，由本地 `factory onboard` 通过 **Playwright CDP** 挂接工程师已登录 SSO 的本机浏览器，按参数推导结果 1 秒自动填满表单；**工程师人工核对后点击 Submit**，CLI 自动抓取回执单号并回写 `factory-server`。
- **前置检查而非重型 DAG**：明确**不引入重型 DAG 引擎**；每一步仅维护简单的前置依赖清单（例如“Harness Pipeline 依赖 GHE Repo 与 IAM Role 已就绪”），满足即可执行。

### 2.2 Batch PRs（模板/脚本批量改造机械活）

- **适用边界**：仅用于几十个应用高度一致、确定性的机械修改，例如：
  - 新增标准 Harness Pipeline YAML
  - 新增/统一标准 Dockerfile
  - 注入标准 HashiCorp Vault 配置与变量引用
  - 替换固定的旧机房路径、旧 Artifactory 域名或标准配置文件片段
- **不适用边界**：涉及业务逻辑、SQL 方言重写、复杂依赖升级的改动，**不走 Batch PR**，继续由工程师在 IDE 中结合 Copilot + `agent-kit` Skills 完成。
- **执行流程**：选定模板与目标仓库列表 $\rightarrow$ 本地/服务端执行 Dry-Run 并生成统一 Diff 预览 $\rightarrow$ 确认后通过 Octokit 批量开分支、提交 Commit、创建标准 PR（永不直推默认分支）$\rightarrow$ 在 UI 中统一跟踪合并状态。

### 2.3 CodeGraph + OpenWiki（轻量共享服务端的核心价值）

- **为什么必须有 `factory-server`？**
  78 个应用仓分布在不同团队，工程师不可能在本机同时 Clone 全部 78 个仓去跑 AST 解析和 Wiki 索引；且如果各自在本地算，结果会迅速过期且口径不一。
- **共享依赖账本**：Node 22 / TypeScript 索引任务优先导入 WP-00 的 NetCOBOL 与 SAP ESQL 构建证据。对 PR 变更用 tree-sitter WASM 和配置驱动的静态规则补齐。把 ASE 过程、视图、触发器和 DBA 的运行观测纳入 SQLite 事实表，查询返回真实依赖路径及证据。工程师先看变更影响，DBA 和应用负责人核验观测差异。
- **可选导出与 Wiki**：Graphify 导出聚合图，OpenWiki 生成带源码证据的语义说明。两者可在独立任务运行，Factory API、CLI、MCP 与控制台直接从依赖账本查询。
- **触发机制**：PR Ready / Merge 触发刷新，WP-00 和 DBA 导出提供新证据。发布按源 commit、构建配置、DDL 快照和观测窗口绑定的索引版本。参见 [NetCOBOL 取证与实施](netcobol-parser-research.md)。

---

## 三、MCP 是干嘛的？（为什么 `factory-server` 要提供 MCP）

### 3.1 一句话解释

**MCP（Model Context Protocol）就是 AI 工具界的“USB-C 标准接口”。**<br>
没有 MCP 之前，你的 IDE 里的 Copilot / Claude / Cursor 或者云端审查 Agent 只看得见“当前打开的这一个仓库的几个文件”，它不知道：

- 这个应用改的这张 Sybase 表，还有另外哪 4 个应用也在读写？
- 团队最新的迁移规范（`agent-kit`）要求 Vault 配置怎么写？
- 这个老模块的历史业务逻辑（OpenWiki）到底是什么意思？

以前想让 AI 知道这些，只能靠人**手动复制粘贴一大段文档塞进聊天框**，既麻烦又容易超出上下文长度，文档改了还得重贴。

### 3.2 接入 MCP 后的实际工作流对比

| 场景                        | 没有 MCP（传统做法）                                                                       | 有了 `factory-server` 的 MCP 后                                                                                       |
| :-------------------------- | :----------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **工程师在 IDE 改代码**     | Copilot 只看当前文件，不知道 `NAV_VALUATION_DTL` 表被另外 3 个应用共享，直接改表结构埋雷。 | Copilot 自动调用 `factory_db_dependencies` 和 `knowledge_graph_impact`，立刻提醒你“改这里会影响 APP-014 和 APP-022”。 |
| **写 Harness / Vault 配置** | 工程师翻 Confluence 找模板，复制给 AI，可能抄到上个月的旧规范。                            | IDE AI 直接调 `agentkit_rules` 拉取最新 `WP-03` 规范和模板，按最新标准生成。                                          |
| **理解十年前的老代码**      | 让 AI 逐个文件瞎猜，烧大量 Token 还容易胡说八道。                                          | AI 先调 `knowledge_index_read` 看 OpenWiki 索引目录，再精准下钻带源码行号和哈希校验的结论。                           |
| **云端 PR 自动审查**        | 云端 Reviewer 只能看 Git Diff，看不见跨仓影响和 WP-00 基线状态。                           | AgentCore Reviewer 调同一套 MCP 接口，用与本地完全一致的知识和规则做只读 PR 审查。                                    |

### 3.3 `factory-server` 暴露的 5 个只读 MCP Tools

`factory-server` 通过 `@modelcontextprotocol/sdk`（Streamable HTTP / SSE）统一暴露 5 个只读工具，**IDE 本地 AI 与云端 AgentCore 共用同一套接口**：

1. `knowledge_index_read`：读取目标应用的 OpenWiki `index.md` 目录，按需下钻具体主题页及 `.claims` 源码锚点（渐进式加载，不把整仓塞进 Prompt）。
2. `knowledge_graph_impact`：输入文件路径或符号名，返回 CodeGraph 计算出的上下游调用链与跨应用爆炸半径子图。
3. `factory_db_dependencies`：查询静态扫描 + Sybase 运行时日志核验后的共享表依赖与 Wave 锁状态。
4. `agentkit_rules`：按工作包（`WP-00` ~ `WP-07`）返回最新版规范、Checklist、模板与禁止项。
5. `pr_evidence_context`：查询目标应用的 Onboarding 进度、`WP-00` 黄金基线状态与当前 PR 关联上下文。

> **安全边界**：这 5 个 MCP Tool **全部为只读（Read-Only）**，AI 只能“查资料、看影响、拿规范”，绝不通过 MCP 直接写数据库、改生产配置或直接 Push 代码。

---

## 四、技术栈选型（全 TypeScript 一体化）

下表记录目标技术选型。当前版本使用 Node.js 22、Hono、Vite 和 MCP SDK，图谱账本使用内置 SQLite，扫描由仓库内的 TypeScript 解析器完成。AgentCore 通过 AWS CLI v2 调用云端接口。

| 模块                       | 推荐技术栈                                                                                                      | 选型理由                                                                                            |
| :------------------------- | :-------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **Monorepo & 包管理**      | `pnpm` Workspaces + `tsup` / `tsx`                                                                              | 依赖复用好，支持 `packages/agent-kit`、`cli`、`server`、`ui` 共享类型定义                           |
| **轻量服务端 (`server`)**  | **Node.js 22 + Hono + Drizzle ORM**                                                                             | Hono 极轻、原生支持标准 Web Fetch API，方便同时挂 REST API、静态前端与 MCP Endpoint                 |
| **持久化存储**             | **SQLite（起步）→ PostgreSQL（扩容）**                                                                          | 通过 Drizzle ORM 抽象，MVP 阶段单文件零运维部署，后续平滑切企业 RDS PostgreSQL                      |
| **知识引擎**               | **TypeScript + tree-sitter WASM + SQLite**                                                                      | 构建、静态与运行证据进入同一账本。Graphify 导出和 OpenWiki 生成按需运行。                           |
| **MCP 协议层**             | **`@modelcontextprotocol/sdk`**                                                                                 | 官方 TypeScript SDK，支持 Streamable HTTP，直连 VS Code Copilot / Cursor / AgentCore                |
| **云端 AgentCore Runtime** | **`bedrock-agentcore` + `@strands-agents/sdk` (TS, ARM64)**                                                     | 复用 `packages/scanner` 与 `agent-kit`，MicroVM 硬隔离 + Cedar 策略，承载 PR Reviewer 与 KB Builder |
| **本机 CLI (`cli`)**       | **Commander / Citty + Playwright (CDP) + Octokit**                                                              | Playwright 通过 CDP 接管已登录 SSO 的本机浏览器做表单自动填充；Octokit 批量提 PR                    |
| **前端界面 (`ui`)**        | **React 19 + Vite 8 + Tailwind CSS v4 + TanStack Router/Table + React Flow (`@xyflow/react`) + Phosphor Icons** | React Flow 承载交互式 CodeGraph；TanStack Table 承载高密度清单与 Batch PR 追踪；全英文 UI           |

---

## 五、明确不做什么（Anti-Scope）

为防止系统再次膨胀成没人爱用的重型后台，明确以下红线：

1. **不做重型 DAG 工作流引擎**：Onboarding 与迁移步骤用轻量前置检查即可，不维护复杂的状态机编排器。
2. **不做邮件包生成通道（Channel C）**：聚焦真正省时的 Portal 浏览器自动填表与 GHE/Harness API。
3. **不做云端无人值守业务改码**：Batch PRs 只做确定性机械模板改造；复杂业务逻辑改造留在工程师本机 IDE + Copilot。
4. **不做手工填表式进度大盘**：Roadmap 与应用进度由 GHE PR、Harness 构建、Onboarding 回执与 Jira 事件自动派生，绝不要求 PM/工程师在网页里手工打卡更新进度。
