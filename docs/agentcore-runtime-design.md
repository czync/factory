# AWS Bedrock AgentCore Runtime 设计文档（Phase 1：PR Auto Reviewer & Knowledge Builder）

> **文档定位**：定义 `Migration Factory` 在云端受管执行层（`cloud/agentcore/`）的工程落地形态，明确 Phase 1 两个核心 Agent 的内部架构、调用链路、与 `factory-server` 的双向接口边界、权限隔离策略及本地联调方式。<br>
> **分期策略**：
>
> - **Phase 1（优先落地）**：`1. factory-pr-reviewer`（两阶段只读 PR 预审）、`2. factory-knowledge-builder`（78 仓 Scanner + 增量 OpenWiki 构建）
> - **Phase 2（后续扩展）**：`3. wp00-dualrun-triage`（双跑差异 AI 聚类分诊）、`4. red-green-crystallizer`（构建红变绿复盘与 `agent-kit` 升级 PR 提案）

---

## 一、总体实现形态（全 TypeScript + 双独立 Runtime）

### 1.1 当前技术栈与代码复用

AWS Bedrock AgentCore Runtime 对容器语言与框架无强制绑定，只需打包为 **ARM64（Graviton）容器**并实现 `0.0.0.0:8080` 的 `GET /ping` + `POST /invocations` HTTP 契约。

`cloud/agentcore/` 使用与 `factory` 一致的 **Node 22 + TypeScript**，依赖由仓库根目录的 `package.json` 管理：

- 复用 **`packages/scanner`**（`scanRepository`）：云端与本地跑 100% 同一套 COBOL / SQL / AutoSys 解析器。
- 复用 **`packages/agent-kit`**（规则、Checklist、Work Package Schema）：云端 PR 审查与本地 `factory verify` 永远跑在同一版本号上，彻底消除口径漂移。
- **Hono + Zod** 提供 `/ping`、`/invocations` 和输入校验。
- **AWS CLI v2** 调用 AgentCore 和 Bedrock Converse。PR Reviewer 通过 MCP SDK 读取上下文，Knowledge Builder 可调用 Converse 生成 OpenWiki 摘要。

### 1.2 目录结构与“一码双部署”权限隔离

代码放在同一个目录便于共享公共模块，但**必须部署为 2 个独立的 AgentCore Runtime**（各自独立的 IAM Execution Role + Cedar Policy），防止 PR Reviewer 意外获得写账本或写知识仓的权限：

```text
cloud/agentcore/
├── Dockerfile                    # linux/arm64, Node 22 + git + 确定性检查工具
├── src/
│   ├── index.ts                  # Hono HTTP 入口，按 WORKER_MODE 限制任务类型
│   ├── contract.ts               # Zod 请求契约
│   ├── worker.ts                 # 工作线程入口
│   ├── aws.ts                    # AWS CLI 调用适配
│   ├── checkout.ts               # 临时检出与 GHE 只读凭据
│   ├── shared/
│   │   └── mcpClient.ts          # 连接 factory-server 只读 /mcp 的 Streamable HTTP Client
│   └── workers/
│       ├── prReviewer.ts         # [Phase 1-1] 确定性检查 + 只读语义预审
│       └── kbBuilder.ts          # [Phase 1-2] packages/scanner 扫描 + /api/ingest/facts + 增量 OpenWiki
└── infra/
    ├── policies/
    │   ├── pr-reviewer.cedar     # READ_ONLY_PR_COMMENT（物理禁止 push / merge / ingest）
    │   └── kb-builder.cedar      # WRITE_FACTS_AND_WIKI_ONLY（仅允许写 facts 与知识仓）
    └── runtime-config.yaml       # 2 个 Runtime 的 VPC Mode、PrivateLink、Timeout 与 Session 配置
```

---

## 二、调用拓扑：这两个 Agent 如何被调用？

### 2.1 核心原则：`factory-server` 是唯一调度入口（Dispatcher）

**禁止 GitHub Enterprise（GHE）Webhook 直接裸调 AgentCore Runtime。** 所有外部事件与人工重跑请求必须先进入 `factory-server`（ECS DEV），由其统一校验、去重、鉴权后再异步派发至 AgentCore Runtime：

```text
                    ┌──────────────────────────────────────────┐
GHE Webhook ───────►│          factory-server (ECS DEV)        │
(PR Open/Sync/Merge)│  1. HMAC 验签 + X-GitHub-Delivery 去重    │
                    │  2. 过滤 Draft PR / Bot 提交（防死循环）  │
Web UI / CLI ──────►│  3. 生成确定性 runtimeSessionId           │
(手动重跑/全量补扫)  │  4. 立即返回 202 Accepted（不阻塞 GHE）   │
                    │  5. 异步调用 InvokeAgentRuntime (AWS SDK) │
                    └──────────────┬───────────────┬───────────┘
                                   │               │
         PR Opened / Synchronized  │               │  PR Merged / Scheduled
         session: pr-<app>-<n>-<sha>               │  session: kb-<app>-<sha>
                                   ▼               ▼
              ┌────────────────────────┐   ┌──────────────────────────┐
              │ AgentCore Runtime #1   │   │ AgentCore Runtime #2     │
              │ factory-pr-reviewer    │   │ factory-knowledge-builder│
              │ (MicroVM · VPC Mode)   │   │ (MicroVM · VPC Mode)     │
              └────────────────────────┘   └──────────────────────────┘
```

### 2.2 三种触发场景与 Session 命名规范

| 触发源                | 触发条件                                                                   | 目标 Runtime                | `runtimeSessionId` 规范（确保 MicroVM 隔离） |
| :-------------------- | :------------------------------------------------------------------------- | :-------------------------- | :------------------------------------------- |
| **GHE Webhook**       | `pull_request` (`opened`, `synchronize`, `reopened`, `ready_for_review`)   | `factory-pr-reviewer`       | `pr-<appId>-<prNumber>-<shortHeadSha>`       |
| **GHE Webhook**       | `push` 到默认分支 / `pull_request` (`closed` 且 `merged=true`)             | `factory-knowledge-builder` | `kb-<appId>-<shortCommitSha>`                |
| **Web Console / CLI** | 工程师点击“重跑审查”或平台侧触发全量扫描（`POST /api/agentcore/dispatch`） | 按需指定                    | `manual-<mode>-<appId>-<timestamp>`          |

### 2.3 为什么必须经过 `factory-server` 调度？

1. **避免 Webhook 超时**：GHE Webhook 要求 10 秒内响应；`factory-server` 验签入队后立即回 `202 Accepted`，后台异步等 `InvokeAgentRuntime` 完成。
2. **防并发覆盖与防死循环**：同一 PR 连续快速 Push 多次时，`factory-server` 可按 `headSha` 去重或丢弃过期结果；忽略由 Reviewer 自身评论触发的 Webhook。
3. **身份透传（OBO 审计）**：将 PR 作者 / 手动触发人的企业邮箱写入 Invocation Payload 的 `initiatorUser` 字段，贯通金融审计链。

---

## 三、双向边界：Agent 内部是否以及如何调用 `factory`？

**结论：会调用，但严格区分“只读查上下文”与“受控写事实”，绝不共享全能 Token，且永远不反向调用调度入口。**

| Agent                              | 调 `factory-server` 读什么？                                                                             | 调 `factory-server` 写什么？                                                                                                                                | 调外部系统做什么？                                                                                                                       |
| :--------------------------------- | :------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| **`1. factory-pr-reviewer`**       | **调 `/mcp`（只读）**：调用 5 个只读 MCP Tool 查跨仓爆炸半径、共享库锁、`agent-kit` 规则与 PR 证据上下文 | **不直接写库！** 审查结果作为 `POST /invocations` 的结构化 JSON 返回给 `factory-server`，由 `factory-server` 统一落库与记审计链                             | 仅调 **GHE API** 发只读 PR Review Comment / Commit Status（可选，也可统一交由 `factory-server` 代发，使 Reviewer 连 GHE 写权限都不需要） |
| **`2. factory-knowledge-builder`** | **不调 `/mcp`**（仅按需读 `expectedSnapshotId` 用于并发防覆盖）                                          | **调 `POST /api/ingest/facts`**（携带专用 `FACTORY_INGEST_TOKEN` + `sha256` + `expectedSnapshotId`）原子发布新版 CodeGraph 快照；以及回写增量 OpenWiki 摘要 | 只读 `git clone` 目标仓 + 调 **Amazon Bedrock** 生成增量 OpenWiki 摘要                                                                   |

> **极简安全推论**：如果把“发 GHE PR Comment”也收口到 `factory-server`（由 `factory-pr-reviewer` 纯粹返回结构化 JSON 审查报告），那么 **`factory-pr-reviewer` 对整个企业内网几乎是 100% 纯只读沙箱**——只需要 GHE 只读拉代码 + `factory-server` 只读 `/mcp` + Bedrock 推理权限，安全性最高、审计最简单。

---

## 四、Agent #1 详细设计：`factory-pr-reviewer`

### 4.1 输入与输出契约（`POST /invocations`）

**输入 Payload（由 `factory-server` 组装，Webhook 派发时自动回填轮次与历史 Finding 处置态）**：

```json
{
  "jobId": "rev_20261130_app012_418",
  "appId": "APP-012",
  "repo": "custody/app-012",
  "prNumber": 418,
  "baseSha": "a1b2c3d...",
  "headSha": "e4f5g6h...",
  "initiatorUser": "a.lin@bank.internal",
  "prTitle": "WP-01: migrate custody batch datasource to Vault",
  "prBody": "## Intent\n...\n## Testing\n...\n## Rollback\n...",
  "sourceTool": "copilot-squad",
  "reviewRound": 2,
  "previousReviewedHeadSha": "9988776...",
  "priorFindings": [
    {
      "fingerprint": "a1b2c3d4e5f60718",
      "severity": "HIGH",
      "category": "MIGRATION_SEMANTICS",
      "file": "sql/sp_post_nav.sql",
      "line": 142,
      "message": "...",
      "status": "dismissed_fp"
    }
  ]
}
```

**输出 Payload（结构化 JSON 返回给 `factory-server`）**：

```json
{
  "jobId": "rev_20261130_app012_418",
  "verdict": "CHANGES_REQUESTED",
  "reviewRound": 2,
  "riskTier": "deep",
  "escalatedToHuman": false,
  "stage1Deterministic": {
    "passed": true,
    "agentKitVersion": "3.0.0",
    "checks": [
      { "wp": "WP-01", "status": "PASS" },
      { "wp": "WP-02", "status": "PASS" },
      { "wp": "WP-03", "status": "PASS" }
    ]
  },
  "stage2Semantic": {
    "modelId": "anthropic.claude-sonnet-4-...",
    "riskTier": "deep",
    "diffScope": "incremental",
    "reviewRound": 2,
    "repoGuideLoaded": ".factory/REVIEW.md",
    "verifierInvoked": true,
    "verifierRejectedCount": 1,
    "explainer": [
      "Updates sql/sp_post_nav.sql column projection on shared table dbo.NAV_VALUATION_DTL.",
      "Affects downstream readers APP-014 and APP-022; revert via git revert before DB-Wave-3 cutover."
    ],
    "mcpToolsCalled": [
      "knowledge_graph_impact",
      "factory_db_dependencies",
      "agentkit_rules",
      "agentkit_playbook",
      "pr_evidence_context",
      "knowledge_index_read"
    ],
    "findings": [
      {
        "fingerprint": "8f31c0a9d2e7b401",
        "severity": "HIGH",
        "category": "SHARED_DB_RISK",
        "origin": "introduced",
        "actionability": "blocking",
        "file": "sql/sp_post_nav.sql",
        "line": 142,
        "message": "修改了共享表 dbo.NAV_VALUATION_DTL 的列序，影响 APP-014 与 APP-022（且 DB-Wave-3 尚未就绪）。",
        "evidence": ["sybase_mda_2026-11-28.csv", "APP-014/cobol/nav_report.cob:884"]
      }
    ]
  },
  "summaryMarkdown": "### AgentCore Read-Only Review ...",
  "durationMs": 14200
}
```

### 4.2 内部执行流程（确定性短路 + 3 轮收敛熔断 + 风险分档 + Deep 误报复核）

1. **Workspace 准备**：在系统临时目录下浅检出目标仓的 `baseSha`、`headSha`，若为第 2–3 轮增量重审则尽力补拉 `previousReviewedHeadSha`（force-push 丢失时优雅降级为全量 diff）。
2. **Stage 1：确定性硬拦截（零 LLM 成本）**
   - 直接调用 `@factory/agent-kit` 的校验规则：`GUARD-SECRET`（仅拦本次新增 diff 行，不因老文件历史行误杀 As-Is PR）、Dockerfile 非 root 与健康检查、Harness/Vault YAML Schema、Commit Trailer、`evidence-manifest.json` SHA-256 防篡改。
   - **短路机制**：若 Stage 1 存在 `BLOCKER` 级别错误，直接返回 `verdict: "CHANGES_REQUESTED"`，跳过 Stage 2，节省 Token。
3. **收敛保护（Convergence Guardrail）**：
   - `reviewRound > 3` 时触发硬熔断，直接跳过 Stage 2 LLM 并返回 `escalatedToHuman: true` 与 `CONVERGENCE_LIMIT_REACHED`，防止 Agent 作者与 Review Bot 陷入无限拉锯循环。
   - 第 2–3 轮自动切换为 **增量重审（`previousReviewedHeadSha..headSha`）**，仅验证上一轮未闭环问题与新改代码，并严格过滤历史已标记为 `dismissed_fp` / `intentional` / `pre_existing` 的 finding fingerprint。
4. **Stage 2：按风险分档的只读语义与安全预审**
   - 默认读取 REST 上下文（配置 `FACTORY_PREFER_MCP=1` 后改用只读 MCP 工具，包含全量 `agentkit_rules` 与 `agentkit_playbook`），同时读取目标仓可选 `.factory/REVIEW.md` 及 PR 意图（`prTitle` / `prBody`）。
   - 对 diff 做**优先级排序与降噪裁剪**（忽略 lockfile / minified 产物，优先保留 `.github/workflows`、`.harness`、`Dockerfile`、COBOL/SQL/JIL）。
   - 按变更特征自动分档：**`quick`**（小文档/低危配置）、**`standard`**（常规 As-Is）、**`deep`**（Blitzy PR、>1000 新增行、>25 文件、共享 Sybase 表或高危路径）；`deep` 档在主审产出 `HIGH`/`CRITICAL` 阻断项时自动触发独立 **False-Positive Verifier** 二次源码核验。
   - 严格区分 `origin: "introduced"` 与 `"pre_existing"`：仅新引入的阻断项（`HIGH`/`CRITICAL` 或 `MEDIUM+` `SECURITY_REVIEW`）覆盖 verdict 为 `CHANGES_REQUESTED`，`pre_existing` 作为非阻断技术债提示。
5. **噪声遥测与清理返回**：清理临时检出目录，返回结构化 JSON 与 30 秒 Change Explainer 摘要。`factory-server` 落库审查结果，并提供 `POST /api/agentcore/reviews/:reviewId/findings/:fingerprint/disposition` 与 `GET /api/agentcore/reviews/metrics` 跟踪误报率与平均收敛轮数（`averageRoundsPerPr`）。

---

## 五、Agent #2 详细设计：`factory-knowledge-builder`

### 5.1 输入与输出契约（`POST /invocations`）

**输入 Payload**：

```json
{
  "jobId": "kb_20261130_app012_e4f5g6",
  "appId": "APP-012",
  "repo": "custody/app-012",
  "commitSha": "e4f5g6h...",
  "previousCommitSha": "a1b2c3d...",
  "expectedSnapshotId": "snap_20261129_001",
  "mode": "incremental",
  "factoryServerUrl": "http://factory-server.ecs.internal:4310"
}
```

**输出 Payload**：

```json
{
  "jobId": "kb_20261130_app012_e4f5g6",
  "status": "PUBLISHED",
  "snapshotId": "snap_20261130_002",
  "factsStats": {
    "filesScanned": 184,
    "entities": 62,
    "edges": 149,
    "bundleSha256": "9f3a81..."
  },
  "wikiStats": {
    "changedFiles": 4,
    "updatedPages": ["overview.md", "dependencies.md"],
    "groundedClaims": 26
  },
  "durationMs": 28400
}
```

### 5.2 内部三步确定性为主的流水线（不套多余 Agent Loop）

1. **Step 1：确定性代码扫描（零 LLM）**
   - 在 MicroVM 内拉取目标仓 `commitSha`，直接调用 `packages/scanner` 的 `scanRepository({ root, appId })`。
   - 解析 `.cob/.cbl`、`.sql/.ddl`、AutoSys `.jil`/`.sh`/crontab，生成带精确源码行号（Span）和文件 `sha256` 的 `Facts Bundle`。
2. **Step 2：原子发布到 `factory-server` 依赖账本**
   - 计算 `Facts Bundle` 的 `sha256`，调用 `factory-server` 现成的 `POST /api/ingest/facts`（携带 `expectedSnapshotId` 做乐观锁校验，保证同批重放幂等、迟到旧 Commit 不覆盖新 Commit）。
3. **Step 3：按 `git diff` 增量刷新 OpenWiki（单次受控 Bedrock 调用）**
   - 仅当 `mode === 'full'` 或 `previousCommitSha..commitSha` 存在业务代码变更时，提取受影响模块源码片段与刚扫出的依赖事实，调用 Bedrock Converse API 生成/更新带源码行号锚点的 OpenWiki Markdown 与 Claims。
   - 若仅修改了注释或配置文件，直接跳过 LLM 调用，零成本完成刷新。

---

## 六、本地开发联调与云端部署形态

1. **本地零 AWS 依赖联调**：
   - 本地运行 `WORKER_MODE=pr-reviewer PORT=8080 node cloud/agentcore/src/index.ts`；
   - `factory-server` 配置 `AGENTCORE_LOCAL_URL=http://127.0.0.1:8080`（开发态直连本地 HTTP，生产态自动切 AWS SDK `InvokeAgentRuntime`），可直接用真实 GHE PR / 本地 Git 仓跑通完整闭环。
2. **云端构建与部署**：
   - 使用 `docker buildx build --platform linux/arm64` 构建单一镜像推至内部 ECR；
   - 通过 IaC 注册两个 AgentCore Runtime（`factory-pr-reviewer`、`factory-knowledge-builder`），均开启 **VPC Mode + AWS PrivateLink**（访问内网 GHE、内网 ECS `factory-server` 与 Amazon Bedrock 零公网流量），分别绑定独立 IAM Role 与 Cedar Policy。

---

## 七、Phase 2 演进预留（3 & 4）

当 Phase 1 跑稳后，扩展第 3、4 个 Worker 无需改动控制面协议，只需在 `cloud/agentcore/src/workers/` 新增 handler 并注册新 Runtime：

- **`3. wp00-dualrun-triage`**：接收 S3 脱敏差异摘要 URI + 调只读 `/mcp`，输出 Sign-Off 分诊报告。
- **`4. red-green-crystallizer`**：接收 CI/Harness 失败日志 + 修复 Diff，输出 Jira 复盘与 `@factory/agent-kit` 升级 PR 草稿（受 Cedar 策略限制仅能向规范仓提 PR）。

## Phase 1 本地运行与部署配置

在仓库根目录用 Node 22.22 或更高的 22.x 版本运行。将用于开发的 Git 仓放到 `AGENTCORE_REPO_ROOT/<owner>/<repo>`。每次 invocation 都会重新取指定的完整 commit SHA，未提交的改动不会进入审查或扫描。

```sh
# Terminal 1: factory-server and dispatcher
AGENTCORE_LOCAL_URL=http://127.0.0.1:8080 \
GHE_WEBHOOK_SECRET="$GHE_WEBHOOK_SECRET" pnpm server

# Terminal 2: shared local runtime
FACTORY_SERVER_URL=http://127.0.0.1:4310 \
AGENTCORE_REPO_ROOT=/path/to/mirrors pnpm agentcore
```

本地可以省略 `WORKER_MODE`，由 payload 的 `workerMode` 选择 worker。独立部署时必须分别固定为 `pr-reviewer` 和 `kb-builder`。HTTP 容器监听 `0.0.0.0:8080`，本地联调应放在受限网络。GHE 的 `pull_request` 和 `push` 事件发送到 factory-server 的 `POST /webhooks/ghe`。手工派发使用 factory-server 的写入令牌。

```sh
curl -sS http://127.0.0.1:8080/ping
curl -sS http://127.0.0.1:4310/api/agentcore/dispatch \
  -H "Authorization: Bearer $FACTORY_WRITE_TOKEN" -H 'Content-Type: application/json' \
  --data "{\"workerMode\":\"kb-builder\",\"mode\":\"full\",\"jobId\":\"kb-local-1\",\"appId\":\"APP-012\",\"repo\":\"custody/app-012\",\"commitSha\":\"$COMMIT_SHA\",\"initiatorUser\":\"engineer\"}"
```

`COMMIT_SHA` 为完整的 40 位 Git SHA。202 表示已接收任务。使用 `GET /api/agentcore/dispatches` 查询执行状态，使用 `GET /api/agentcore/reviews?appId=APP-012&prNumber=418` 读取审查摘要。PR 评论由调用方按需发布。Reviewer 的 MCP 和 builder 的账本地址均取自受信任的 `FACTORY_SERVER_URL`。

云端使用 `GHE_ORIGIN` 指定 GHE 的 HTTPS 根地址。可配置只读 `GHE_READ_TOKEN`，或提供 `GHE_APP_ID`、`GHE_INSTALLATION_ID` 和 PEM 格式的 `GHE_APP_PRIVATE_KEY`，让 worker 按仓换取只读安装令牌。服务器和对应 worker 分别配置相同的 `FACTORY_MCP_TOKEN` 和 `FACTORY_INGEST_TOKEN`。factory-server 另设独立的 `FACTORY_WRITE_TOKEN` 和 `FACTORY_API_TOKEN`。在 ECS 中使用内网 DNS 名访问服务时，将该名称加入 `FACTORY_ALLOWED_HOSTS`。

当前 AWS 适配器通过 AWS CLI v2 调用 `bedrock-agentcore invoke-agent-runtime` 和 `bedrock-runtime converse`。镜像内带 CLI，生产 dispatcher 主机也需要在 PATH 中提供带 AgentCore 的 AWS CLI v2。取消 `AGENTCORE_LOCAL_URL` 并配置 `AGENTCORE_PR_RUNTIME_ARN`、`AGENTCORE_KB_RUNTIME_ARN` 及 AWS Region，即可使用执行角色的凭证。云端模型由 `BEDROCK_MODEL_ID` 指定，本地可省略。

```sh
docker buildx build --platform linux/arm64 -f cloud/agentcore/Dockerfile -t factory-agentcore:phase1 .
pnpm tsc
pnpm lint
pnpm test
```

[部署配置模板](../cloud/agentcore/infra/runtime-config.yaml) 中的 ARN、镜像摘要、子网、安全组和密钥需要由部署环境提供。两个 Runtime 分别绑定自己的 IAM 角色，仅 dispatcher 获得 InvokeAgentRuntime 权限。Cedar 模板用于配置 AgentCore Gateway，并须与 Gateway 注册的目标名及工具名一致。worker 直连 factory-server 的 HTTP 请求由服务端路由及令牌鉴权。AWS 对 Gateway 策略的约束见[官方说明](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-schema-constraints.html)。
