# Migration Engineering System：核心架构与工程搭建详细设计

> **实施状态（重要）**：本文档定义的是**目标架构与搭建基准**，正式取代旧版“迁云交付平台 / 五工作台 Web 控制台 / AgentCore 控制中枢”方案（旧版 [high-level-design.md](high-level-design.md) 仅作历史归档）。**当前仓库代码仍保留旧版实现**——默认 Dry-Run、Jira 同步、凭据隔离、原生提交回执捕获、方式 A 目标态探针与可信 CI 接管尚未完成迁移与验收。运行现有 CLI 前必须核对实际命令行为，任何涉及外部执行的操作必须人工确认。
>
> **核心理念**：不建设重型中心化迁云平台，而是围绕 **Knowledge、Patterns、Execution、Assurance、Learning** 五大可复用工程能力，搭建一套**多系统联邦（Federated Toolchain）**——让现有企业权威系统各司其职，中间以**强类型契约 + Jira 业务真相源 + 薄 CLI + Playwright CDP（Bookmarklet 兜底）+ 方式 A 目标态诊断容器 + 可信 CI 门禁**咬合，持续压低边际人工投入，使后续应用比第一个应用更容易迁移。

---

## 一、背景、目标重定义与现实硬约束

### 1.1 目标重定义

迁云项目中，DevOps & Infra 的本质不是“搭建一套平台或增加自动化脚本数量”，而是：

> **以尽可能低的人工成本，将一个已有应用转换为能够在目标云环境中安全、稳定、可重复交付和独立运维的应用；并确保当并行迁移规模扩大时，核心团队的工作量不随之线性增长。**

一切设计服从以下原则：

1. **优化顺位**：`Eliminate（消除）> Standardize（标准化）> Parallelize（并行化）> Automate（确定性自动化）> Augment with AI（AI 辅助）> Track（仅跟踪无法消除的等待）`。优先打穿关键路径，不优先自动化“最容易自动化但不在关键路径上的环节”。
2. **AI 边界（`AI-assisted, deterministically executed, continuously verified`）**：
   - AI 负责处理非结构化差异：理解遗留代码与脚本、归因失败日志、起草差异分析与配置建议（产出永远标记为 `HYPOTHESIS`）；
   - 确定性代码与原生企业系统负责执行、策略裁决与状态验证；
   - **模型与代理绝不持有写凭据，绝不自批自身产出**。
3. **抽象准入铁律**：任何新抽象、新独立包或新规则必须由真实迁移中反复出现的实测痛点触发；拒绝提前为未知应用预造大而全的框架。
4. **证据诚实原则**：一次占坑、一张回执、一次探针通过或一个 SHA-256 摘要，各自只证明有限的事实。设计必须明确每项证据的边界、可信前提以及不可信时的阻断与恢复路径。

### 1.2 现实硬约束总表

以下为已确认的企业环境与治理硬边界，所有架构决策必须在其内部成立：

| 编号 | 现实硬约束 | 对架构的强制要求 |
| :--- | :--- | :--- |
| **C1** | **无 Wave 级批量审批**（ATO、ServiceNow、SailPoint、Appian、AWS Account、Vault/CyberArk、网络等必须按应用单提并经独立人工审批） | 放弃押宝“组织级批量消单”；改为**依赖驱动的提前拉取 + 单源预填降错 + 互斥占坑防重单 + 目标侧真实履约核验**。 |
| **C2** | **58 个 As-Is / 78 个总应用的技术栈分布尚未知** | 禁止在盘点前预造通用 Terraform/Pattern 全家桶；禁止把 ECS/Docker/Sybase 写死为全域强制规则；支持 `unclassified` 显式盲区与渐进盘点。 |
| **C3** | **终端禁用 Chrome Extension，但允许本地 Chrome `--remote-debugging-port`（Playwright CDP 可用）** | **Playwright CDP Attach 作为浏览器自动化主力引擎**，**Bookmarklet 降级为 Zero-CDP 兜底**；严格校验 CDP 凭据处理边界，禁止主动提取/持久化/转发凭据与原始网络报文。 |
| **C4** | **Jira 是唯一业务与进度真相源（Source of Truth）** | 不另建并行任务/工单主库；应用台账、波次、负责人、阻塞与 Day-2 签收归 Jira，审批效力与状态归各原生企业系统。 |
| **C5** | **Harness 与门户集成约束**（Harness 禁止 PAT、SAT 审批周期长；Git Experience 拥有静态 Pipeline/Input Set YAML；Day-0 实体走平台 Self-Service Pipeline；所有外部写操作需独立人工确认） | Harness 静态定义全走 GitHub PR；仅对 GitOps 覆盖不到的离散动作走浏览器内确认或受批 API；所有写动作默认 Dry-Run，按单逐条人工确认。 |

### 1.3 现有仓库代码审计结论与资产处置边界

对当前仓库源码逐项核查后，以下已确认的 P0 隐患与结构偏差必须在迁移中直接清理，禁止原样带入新体系：

| 现有资产 / 位置 | 已核实的实际问题 | 明确处置动作 |
| :--- | :--- | :--- |
| [index.ts](../packages/cli/src/index.ts#L169-L204)、[onboard.ts](../packages/cli/src/commands/onboard.ts)、[harness.ts](../packages/cli/src/commands/harness.ts#L425)、[batchPr.ts](../packages/cli/src/commands/batchPr.ts#L787-L808) | `onboard` 默认 `--dry-run` 为 `false` 且 `--channel all`；`harness` 未显式传 `--dry-run` 可直接执行；`batchPr` 即使在 `--dry-run` 下也会同步写入运行记录 | **P0 修复**：全面审计 CLI 命令路径，建立统一默认只读/预览契约（见 §3.3 行为表）。 |
| [harness.ts](../packages/cli/src/commands/harness.ts#L118-L140) | 支持通过 CLI 参数/文件/环境变量传入导出的浏览器 Cookie | **P0 移除**：废除导出 Cookie 通道，认证交互收归受控浏览器边界。 |
| [cdp.ts](../packages/cli/src/lib/cdp.ts#L617-L626)、[onboard.ts](../packages/cli/src/commands/onboard.ts#L362-L370) | CDP 预填完成即返回 `ok: true, mode: 'live'` 并同步回执（未等提交也未抓真单号）；`clientOperationId` 在外部动作之后生成，仅防同步重复，不防重复建单 | **P0 重构**：拆为 `prefill`（落 `PREFILLED`）+ `awaitNativeSubmitAndCapture`（关联核验真单号才落 `SUBMITTED`，不明状态落 `SUBMISSION_UNKNOWN`）；提交前先完成互斥占坑。 |
| [onboardingParams.ts](../packages/shared/onboardingParams.ts#L19-L62)、[harness.ts](../packages/cli/src/commands/harness.ts#L72-L109)、[batchPr.ts](../packages/cli/src/commands/batchPr.ts#L281) | 硬编码 4 个示例应用与 Harness 映射、默认 ECS/环境列表、固定 GHE 组织名，未知应用自动合成看似合法的 `CC-4400`、ECS Role、Namespace 与 Vault Safe | **P0 清除**：全面清除业务字段隐式推导与默认值兜底，缺失权威字段一律置 `UNRESOLVED` 并阻断下游。 |
| [state.ts](../packages/server/src/state.ts#L49)、[mcp.ts](../packages/server/src/mcp.ts#L1-L12)、`mockPortals.ts`、`mockHarness.ts` | JSON 状态库硬上限 `MAX_HISTORY_ITEMS = 500`（78 × 6 = 468 逼近上限，78 × 7 = 546 即超限，叠加多环境/驳回重提必然静默截断），且与 Jira 存在并行双真相源风险；同时 `mcp.ts` 当前直接导入 `state.ts` 暴露运营证据 | **先解耦再淘汰**：先剥离 `mcp.ts` 对 `state.ts` 的依赖，再淘汰 JSON 任务主库；从生产分发中移除 Mock 路由，仅保留脱敏测试夹具（Fixtures）用于竞态与异常回归测试。 |
| [work-packages.json](../packages/agent-kit/rules/work-packages.json#L43-L89) | 全域强制要求 Dockerfile、ECS、固定 Harness 模板、Vault 与 Sybase 对齐 | **拆分重构**：拆为 `common`（全域安全/基线）+ `profile-bound`（按实际 Archetype 动态挂载）。 |
| [gate.ts](../packages/scanner/gate.ts#L40) | 缺失或不可读对齐数据时可静默返回 `ok: true, checked: false`；未区分完整覆盖与局部覆盖 | **加固**：缺失或不完整对齐证据一律返回 `UNKNOWN` 并阻断，不静默放行。 |
| [verify.ts](../packages/cli/src/commands/verify.ts#L583)、[prReviewer.ts](../cloud/agentcore/src/workers/prReviewer.ts#L1257-L1265) | WP-00 基线校验与日常改码冲突；CLI 已有确定性规则检查，但未在常规路径强制调用运行时证据校验，且 AgentCore 在缺证据时可返回 `NOT_PROVIDED` | **先迁门禁再退役**：拆分 WP-00 为“不可变 Legacy 基线 + 目标 PR 验证”；将必过校验迁入可信 CI 并通过正反验收测试后，再退役 AgentCore。 |
| `src/`（React 五工作台 UI）、`cloud/agentcore/` | 维护成本高且偏离当前交付关键路径 | **冻结功能开发**：立即停止新功能投入，保留必要控制维护直至替代门禁验收通过后退役。 |
| [ledger.ts](../packages/server/src/ledger.ts) + [mcp.ts](../packages/server/src/mcp.ts) | SQLite 技术事实索引（含 MDA 运行观测聚合）与只读 MCP | **条件保留**：若跨团队跨仓查询确有必要，仅作为可重建的**只读技术事实索引**保留，绝不承载工单/审批写状态。 |

---

## 二、总体架构图与多系统联邦分层模型

### 2.1 多系统联邦拓扑图

```text
   ┌─────────────────────────────────┐      ┌────────────────────────────────────────┐
   │    Jira（唯一业务与进度真相源）    │      │     Protected Git（代码/规则/模板真源）  │
   │ App台账 · 波次 · 归属人 · Day-2  │      │ facts/<app>.json · ownership-matrix    │
   │ 工单占坑/观测摘要 · 阻塞 · 签收   │      │ request-catalog · profiles · rules     │
   └──────────────▲──────────────────┘      │ TFE Modules · Harness Git Experience   │
                  │ 受控回写（带校验）        └───────────────────┬────────────────────┘
                  │ 只读拉取待办                                  │ 读取契约/规则/模板
                  ▼                                              ▼
   ┌─────────────────────────────────────────────────────────────────────────────────┐
   │                Factory TypeScript CLI（纯参数，默认只读/预览）                     │
   │  discover · onboard · sync · batch-pr · preflight · verify · metrics · audit    │
   └──────────┬─────────────────────────────┬────────────────────────────┬───────────┘
              │                             │                            │
     Playwright CDP 挂接             构建/查询只读技术索引            触发/拉取独立验证
     已登录企业 SSO Chrome            (可按保留输入源重建)                 │
              ▼                             ▼                            ▼
   ┌───────────────────────┐   ┌──────────────────────────┐   ┌───────────────────────┐
   │ 浏览器执行面（CDP主力） │   │ 技术事实索引 + 只读 MCP   │   │  独立验证与权威执行面   │
   │ • 跨门户受控批量回读   │   │ (条件保留: ledger + mcp) │   │ • 方式A: ECS诊断容器   │
   │ • 队列预填→人点Submit │   │ • 跨仓共享DB依赖图        │   │   (1B 目标运行时探针)  │
   │   →关联核验抓真单号    │   │ • 78应用盘点覆盖率视图    │   │ • TFE / Harness 原生   │
   │ • Bookmarklet兜底通道 │   │ • IDE AI 只读检索入口     │   │ • GitHub/Harness 可信CI│
   └───────────────────────┘   └──────────────────────────┘   └───────────────────────┘
```

### 2.2 权威真相源与数据边界（严禁模糊双重归属）

| 数据域 | 唯一权威归属 | 关键边界约束 |
| :--- | :--- | :--- |
| **应用归属、波次进度、阻塞与 Day-2 交接** | **Jira** | 单一业务管理入口，绝不在本地另建并行任务库。 |
| **审批效力、拒绝/撤销与有效期** | **各原生企业系统**（ServiceNow / SailPoint / Appian / ATO） | Jira 中保存的外部状态仅为**带时间戳与来源的观测副本**；过期或陈旧的 Jira 状态绝不能覆盖原生系统的拒绝、撤销或超期。 |
| **环境绑定与基础设施配置** | **逐字段显式指定唯一真源**（例如 Account/VPC/CMDB CI 归企业资产系统导出并固定至 Git 绑定表，TFE/Harness ID 归各自原生系统） | 禁止模糊标为“Jira + Git 共管”；每个字段只能有一个权威写入方。 |
| **盘点事实（Discovery Facts）** | **Git `facts/<APP-ID>.json`** | 按应用独立落盘防合并冲突；每条事实强制带来源、版本、日期、确认人与置信状态（`CONFIRMED \| HYPOTHESIS \| UNKNOWN`）。 |
| **验证与发布证据** | **可信 CI 产出 + 原生审批记录引用** | 独立于 PR 作者与本机 CLI，按企业留存策略归档，Jira 仅存脱敏摘要与不可变引用。 |

### 2.3 两块公共底座的设计与搭建

#### 底座 A：共享强类型契约（`packages/contracts`，TypeScript + 严格 Zod 运行时校验）

所有模块共用同一份运行时 Schema，强制满足四条校验规则：① **拒绝未知字段（`.strict()`）**；② **状态判别联合（Discriminated Union）防止非法证据组合**；③ **白名单脱敏输出（禁止任意自由文本/未脱敏 URL/原始报文）**；④ **跨字段不变量校验**。

```ts
// 1. 强显式解析结果：缺失业务关键字段必须显式为 UNRESOLVED，严禁默认值兜底
export type Resolvable<T> =
  | { status: 'RESOLVED'; value: T; source: string; verifiedAt: string }
  | { status: 'UNRESOLVED'; reason: string };

// 2. 盘点事实：CONFIRMED 禁止 null 值；UNKNOWN 必须显式说明盲区原因
export type DiscoveryFact<T = unknown> =
  | {
      key: string;
      confidence: 'CONFIRMED';
      value: NonNullable<T>;
      source: string;       // 例: "repo:pom.xml" | "dba:mda-export" | "owner:intake"
      revision: string;     // commit SHA 或导出批次号
      observedAt: string;   // ISO-8601
      confirmedBy: string;  // 必填：确认人或权威系统
    }
  | {
      key: string;
      confidence: 'HYPOTHESIS';
      value: NonNullable<T>;
      source: string;
      revision: string;
      observedAt: string;
    }
  | {
      key: string;
      confidence: 'UNKNOWN';
      value: null;
      reason: string;
      observedAt: string;
    };

// 3. 业务请求标识与执行尝试标识彻底分离
export interface BusinessRequestKey {
  appId: string;
  env: string;
  requestType: string;      // 例: "sailpoint_group_membership" | "sn_firewall_rule"
  targetResource: string;   // 必填：防止同一应用同类型多个独立请求冲突
  scope: string;
}

// 4. 严格状态判别联合：在类型与运行时层面杜绝“无单号 SUBMITTED”或“无履约证据 VERIFIED”
export type RequestRecord =
  | {
      requestKey: BusinessRequestKey;
      intentId: string;
      claimant: string;
      claimedAt: string;
      status: 'INTENT_CLAIMED' | 'PREFILLED';
    }
  | {
      requestKey: BusinessRequestKey;
      intentId: string;
      status: 'SUBMISSION_UNKNOWN';
      ambiguousAt: string;
      reconciliationRequired: true; // 强制阻断重试，直至原生查单核对
    }
  | {
      requestKey: BusinessRequestKey;
      intentId: string;
      status: 'SUBMITTED' | 'APPROVED' | 'FULFILLED';
      nativeRecordType: string;     // 例: "RITM" | "CHG" | "AccessRequest"
      nativeRecordId: string;       // 必填
      observedAt: string;
      expiresAt?: string;
    }
  | {
      requestKey: BusinessRequestKey;
      intentId: string;
      status: 'VERIFIED';
      nativeRecordType: string;
      nativeRecordId: string;
      fulfillmentEvidenceRef: string; // 必填：目标侧实测生效证据引用
      verifiedAt: string;
      verifiedBy: string;
      expiresAt?: string;
    }
  | {
      requestKey: BusinessRequestKey;
      intentId: string;
      status: 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'REVOKED' | 'SUPERSEDED';
      nativeRecordId?: string;
      terminatedAt: string;
      reasonCode: string;
    };

// 5. 浏览器执行面脱敏交换契约（CDP 主力与 Bookmarklet 兜底共用，白名单字段，严禁凭据/任意备注）
export interface BrowserTaskBatch {
  schemaVersion: '1.0';
  portal: 'harness' | 'servicenow' | 'sailpoint' | 'appian';
  mode: 'batch-read' | 'guided-write';
  generatedAt: string;
  tasks: Array<{
    requestKey: BusinessRequestKey;
    intentId: string;
    action: string;
    expectedOrigin: string;
    expectedTenant: string;
    params: Record<string, string>;
  }>;
}

export interface BrowserReceiptBundle {
  schemaVersion: '1.0';
  portal: 'harness' | 'servicenow' | 'sailpoint' | 'appian';
  channel: 'cdp' | 'bookmarklet-fallback';
  capturedAt: string;
  results: Array<{
    requestKey: BusinessRequestKey;
    intentId: string;
    outcome: 'PREFILLED' | 'SUBMITTED' | 'OBSERVED' | 'CANCELLED' | 'VALIDATION_FAILED' | 'SUBMISSION_UNKNOWN';
    nativeRecordType?: string;
    nativeRecordId?: string;
    normalizedStatus?: string; // 仅允许白名单枚举，不透传未脱敏原始页面文本或敏感 URL
    evidenceDigest?: string;
    errorCode?: string;
  }>;
}

// 6. 二维门禁检查契约：强制携带执行主体、时间戳、配置版本与策略版本；必选 NOT_APPLICABLE 必须附授权决策
export interface ReadinessCheckResult {
  checkRunId: string;
  checkId: string;
  stage: '1A_ADMIN' | '1B_PROBE_STARTUP' | '1B_RUNTIME' | '2_EQUIVALENCE' | '3_HANDOVER';
  mandatory: boolean;
  executedBy: string;
  executedAt: string;
  configRevision: string;
  policyVersion: string;
  outcome: 'PASS' | 'FAIL' | 'UNKNOWN' | 'NOT_APPLICABLE';
  applicabilityDecisionRef?: string; // mandatory && NOT_APPLICABLE 时必填
  reasonCode:
    | 'OK'
    | 'PENDING_TICKET'
    | 'EXPIRED_OR_REVOKED_APPROVAL'
    | 'PROBE_STARTUP_FAILED'
    | 'PROBE_UNAVAILABLE'
    | 'DNS_FAILED'
    | 'NETWORK_DENIED'
    | 'AUTH_OR_POLICY_DENIED'
    | 'SECRET_ACCESS_DENIED'
    | 'DB_CONNECTIVITY_FAILED'
    | 'DB_AUTH_FAILED'
    | 'CONFIG_DEFECT'
    | 'STALE_EVIDENCE'
    | 'OWNER_ACTION_REQUIRED';
  elapsedMs: number;
  sanitizedSummary: string; // 白名单结构化摘要，严禁 Secret/Token/连接串/原始日志
}
```

#### 底座 B：Jira 企业级集成边界与互斥占坑协议（`cli` 内部 `jira` 模块）

Jira 集成不能视为普通 CRUD，接入前必须明确并落实以下企业边界：

1. **部署与合规基线**：
   - 明确目标实例类型（**Jira Cloud vs Data Center**）与受支持 REST API 版本；
   - 严格区分**人工操作身份**（本地 CLI 预览/受控更新）与**可信 CI 机器身份**（仅允许向受限证据字段/区域写验证结果）；
   - 按最小权限控制项目、Issue 类型、状态流转（Transition）与字段级权限，限制基础设施元数据与证据的可见范围；
   - 保持极简自定义字段清单；显式实现分页、退避重试与限流处理（Jira Cloud 必须处理 HTTP `429` 并遵守 `Retry-After`）；
   - **严禁向 Jira 写入任何凭据、内部敏感 URL、原始日志或可能含密文的报错堆栈**。
2. **互斥占坑（Claim）协议（禁止把写一条 Comment 当锁）**：
   - **唯一业务项**：优先针对每笔 `BusinessRequestKey` 预先建好唯一的规范 Jira 请求项（不靠并发临时建单）；
   - **服务端互斥**：占坑必须依赖目标 Jira 实例实测支持的服务端排他机制（如排他状态流转或带版本条件更新）；冲突（409/流转失败）一律视为占坑失败，强制先读取最新状态做人工/只读核对，**不能靠“先读后写”假装互斥**；
   - **降级兜底**：若企业 Jira 配置无法提供实测可用的原子占坑能力，则在流程上明确**该请求范围的单一指定提交人（Single Designated Submitter）**，不在文档里虚构锁语义；
   - **禁止自动抢占**：一旦某笔 `intentId` 可能已进入原生提交阶段，绝不允许超时自动释放重领。
3. **关键故障场景（原生提交已成功，但 Jira 不可用导致回执未写入）**：
   - 已有占坑保持阻断状态直至对账完成；
   - 通过受批的本地脱敏恢复记录保留最小对账信息（`requestKey / intentId / nativeRecordId`），**只重试回执同步，严禁自动重提原生工单**；
   - 所有回写均声明为**基于实测写入语义、幂等键去重与事后对账的条件一致性**，不作脱离服务端能力的无条件承诺。

---

## 三、五大核心能力详细设计与搭建方案

### 3.1 Knowledge（认知与渐进盘点能力）

#### 设计
- **D0 / D1 / D2 三层渐进盘点模型**：

| 深度 | 覆盖范围 | 采集内容与产出 | 原则 |
| :--- | :--- | :--- | :--- |
| **D0 · 登记** | 全部 78 应用 | 身份、应用/运维 Owner、迁移范围（As-Is/Modernize/Retire）、代码仓映射、访问权限缺口 | 首个核心产出是**暴露未知与权限盲区的覆盖率报告**。 |
| **D1 · 分类** | 58 个 As-Is 候选 | 构建工具、运行时/OS、部署单元形态（一应用多仓/多应用同仓）、数据库家族、调度器、外部集成、显式 `UNKNOWN` 项 | 采用廉价确定性探测 + 结构化 Intake 补齐仓外事实，**禁止靠文件名硬猜**。 |
| **D2 · 深挖** | 试点应用与高风险共享依赖 | 构建产物证据、运行态观测、共享表读写矩阵（区分 `read/read`、`read/write`、`write/write`、存储过程/触发器）、切流约束、恢复要求 | 严格拆分**“观测到的依赖事实”**与**“经应用+DBA 签认的切流约束”**。 |

- **知识载体分层**：优先沉淀为 **Zod Schema、可执行规则、探针检查**；无法代码化的组织决策写入 **Playbook（仅含角色、阈值、升级路径，严禁写命令）**；剩余排障步骤写入 **Runbook / AI Skill（单症状、`<1 页`、唯一 Owner、`lastVerifiedAt`）**。

#### 如何搭建
1. **在 `packages/cli` 内实现轻量 D0/D1 盘点模块（`discover`）**：
   - 在获批的仓库检出或现有 CI 环境中运行廉价文件特征探测（构建文件、容器/部署配置、基础依赖）+ 提供结构化 Intake 表格回收仓外运维事实（AutoSys JIL、MFX、DBA 清单、ATO 边界）；
   - 按应用独立落盘 `facts/<APP-ID>.json`（符合 `DiscoveryFact[]`），聚合分布与覆盖率报表通过 `factory discover report` 实时生成，不手改全量 JSON。
2. **保留并加固 [packages/scanner](../packages/scanner/index.ts) 作为 D2 专用仪器**：
   - 保持 NetCOBOL、SQL/DDL、JIL/JCL 专项静态解析定位，不改造成通用多语言分析平台；
   - 明确边界：DBA 运行时 MDA 观测的入库与汇聚归属技术索引层（[ledger.ts](../packages/server/src/ledger.ts)），与静态扫描输出分开标注来源；
   - 修复 [gate.ts](../packages/scanner/gate.ts#L40)：缺失或覆盖不完整的对齐证据一律返回 `outcome: 'UNKNOWN'` 并阻断，消除裸表名宽松误判。
3. **条件保留技术事实索引（[ledger.ts](../packages/server/src/ledger.ts) + 只读 [mcp.ts](../packages/server/src/mcp.ts)）**：
   - 仅当跨团队跨仓查询确实需要共享服务时部署；
   - **明确索引重建输入源**：可重建性不仅依赖 Git `facts/*.json`，还必须归档保留原始输入包、Schema 版本、DBA MDA 观测导出批次、归属映射与转换版本；
   - 先解耦 `mcp.ts` 对 `state.ts` 的依赖，确保 MCP 严格只读技术事实，不暴露/操作工单写状态。

---

### 3.2 Patterns（标准方案与例外通道能力）

#### 设计
- **粗粒度垂直 Archetype + 一等公民 Escape Hatch（例外通道）**：不做五维正交组合矩阵，不自造替代 Terraform/Harness YAML 的自定义基础设施 DSL。
- **唯一资源控制器原则**：先锁死资源所有权矩阵，杜绝双控制器（例如 Harness Self-Service 与 Terraform 同时纳管同一资源）。

#### 如何搭建
1. **建立资源所有权矩阵 `config/ownership-matrix.json`**：

| 资源类型 | 唯一控制器 | 冲突防线 |
| :--- | :--- | :--- |
| AWS Account 与组织边界 | 企业账号发放流程 | 应用 TFE 模块只读引用，绝不修改账号级边界 |
| VPC / 子网 / 基础共享网络 | 企业网络 / Landing Zone 团队 | 应用模块仅通过绑定 ID / Data Source 引用 |
| Harness Service / Environment / Infrastructure | 企业平台 Self-Service Pipeline | TFE 不重复纳管该类 Harness 实体 |
| Harness Pipeline / Input Set 静态定义 | GitHub（Git Experience） | 禁止通过 UI 或脚本绕过 PR 覆盖 |
| 应用专属 AWS 基础设施（ECS/ALB/SG/IAM 等） | 获批的 TFE Workspace & 版本化 Module | 与 Self-Service 管辖资源物理切开 |
| Secret 空间与访问策略 | 企业 Vault / CyberArk 流程 | 严禁明文凭据进入 Git、CLI 参数或日志 |

2. **搭建轻量垂直 Profile 索引 `config/profiles/<archetype>/profile.json`**：
   - 按盘点真实簇与工程收益按需抽取（不设僵硬的数量门槛）；
   - Profile 仅指向各权威系统的版本化原生资产：`terraformModuleRef`、`harnessTemplateRef`、`buildTemplateRef`、`ruleSetIds`、`probeProfile`、`referenceAppId`、`defaultRecoveryStrategy`。
3. **解耦改造 [work-packages.json](../packages/agent-kit/rules/work-packages.json)**：
   - 拆分为 `rules/common.json`（全域强制：零明文凭据、旧机房危险路径、分支保护、基线锚定）与 `rules/profiles/<archetype>.json`（ECS/Docker/Sybase 等按实际分类动态挂载，支持 `unclassified` 显式提示而不误杀 Windows/EC2）。
4. **搭建显式例外通道 `config/exceptions/<APP-ID>.json`**：
   - 强制登记：`owner`（唯一工程负责人）、`approver`（例外批准人）、`scope`、`waivedChecks`、`compensatingControls`（补偿控制）、`mandatoryGates`、`expiresAt`（到期复核日）。
5. **保留 `factory batch-pr` 负责 Day-2 批量模板演进**：
   - 仅用于确定性机械升级；修复 [batchPr.ts](../packages/cli/src/commands/batchPr.ts#L787-L808) 在 Dry-Run 下写外部同步记录的问题，并清除固定 GHE 组织名硬编码（[batchPr.ts](../packages/cli/src/commands/batchPr.ts#L281)）。

---

### 3.3 Execution（执行能力：Playwright CDP 主力 + Bookmarklet 兜底）

#### 设计
- **严分三类执行语义（绝不造跨企业系统的统一 `inspect/plan/apply` Reconciler）**：

| 执行类别 | 涉及系统 | 正确执行语义 | 关键原因 |
| :--- | :--- | :--- | :--- |
| **① 人工审批型工单**<br>（Edge-Triggered） | ATO、ServiceNow (REQ/RITM/CHG)、SailPoint、Appian、AWS Account、Vault/CyberArk、网络单 | `Jira占坑 → CDP预填 → 人按单点击原生Submit → 关联核验抓真单号 → 受控批读状态 → 目标侧履约核验` | 审批与应急权限调整是人为控制而非“配置漂移”；自动重试会制造重复工单、触发租户限流或覆盖应急控制。 |
| **② 声明式托管配置**<br>（Level-Triggered） | AWS 基础设施（TFE）、Harness 静态定义（Git Experience）、Dockerfile / Vault 静态声明 | 生成受审 Git PR，交由原生 TFE / GitHub / Harness 收敛 | 原生引擎已具备状态锁、Diff 与受控漂移处理。 |
| **③ 离散不可逆动作**<br>（Discrete Execution） | Harness Day-0 Self-Service、`Import From Git`、DEV 部署、回滚、数据库切换 | `逐项预览确认 → 捕获对应证据 → 观测终态 → 异常人工核对` | `Import From Git` 并非 Pipeline 执行（参见 [harnessAdapter.ts](../packages/shared/harnessAdapter.ts#L410-L425)），其证据为**已验证的导入资源与 Git 绑定（仓/分支/YAML 路径）**而非 `planExecutionId`；且 `409 Conflict` 不能静默跳过（需校验现有绑定是否匹配预期，修正 [harnessWorkflow.ts](../packages/shared/harnessWorkflow.ts#L279)）。 |

- **统一默认执行行为契约（消除 Dry-Run 与自动写 Jira 的冲突）**：

| 操作类型 | 默认行为 | 写入 / 执行前置条件 |
| :--- | :--- | :--- |
| 盘点与状态观测（`discover` / `sync` 观测） | **纯只读** | 无需写权限，输出变更预览 |
| Jira 状态与证据回写（`sync` 回写） | **预览拟写入 Diff** | 显式确认参数（如 `--write-jira`）且按人身份授权 |
| Jira 占坑（`claim`） | **预览** | 显式授权写入，校验互斥占坑成功 |
| CDP 门户预填（`onboard` 预填） | **预览参数** | 显式触发浏览器交互，仅落 `PREFILLED` |
| 原生工单提交 | **人工按单逐条执行** | 波次选择器仅用于生成队列，**绝不能批量授权多笔提交** |
| Harness 离散写执行 | **预览 Diff** | 每笔具体操作均需当场人工确认 |
| 可信 CI 证据发布 | **仅限受限范围机器写** | 独立获批的 CI 机器身份 + 仅写验证证据区域 |

- **应对“无 Wave 批量审批”的依赖队列**：用 `config/request-catalog.json` 建模每类工单的 `prerequisites`、最早可提条件、有效期与目标侧履约核验规则，CLI 每天按 Jira 状态产出合规待提清单与超期预警。

#### 如何搭建（Playwright CDP 主力 + 安全与可靠边界）

1. **先修 4 处现有 CLI P0 漏洞**：默认只读/预览（含 `onboard`、`harness`、`batchPr`）、移除 `harness.ts` Cookie 透传、清除 `onboardingParams.ts` / `harness.ts` / `batchPr.ts` 的硬编码与猜测兜底、重写 `cdp.ts` 预填与提交分离逻辑。
2. **搭建 `cli` 内部 CDP 执行模块（主力通道，基于 Playwright `connectOverCDP`）**：
   - **诚实界定 CDP 凭据处理边界**：Playwright 底层 Chromium 网络通道技术上可接触安全敏感请求头，因此**不得宣称“凭据 100% 物理隔离在 Chrome 进程内”**。设计强制要求：
     - 严禁代码主动读取、持久化、转发 Cookie/Token/Authorization 头；
     - 严禁开启无限制 Playwright Trace、HAR 录制、浏览器 Storage 导出与原始 Header/Body 日志；
     - 若企业安全策略禁止凭据哪怕瞬时经过 Chrome 进程外的本地客户端，则受影响的 CDP 路径在获安全批准前不得启用。
   - **6 项必须落实的 CDP 运行硬控制**：
     1. **Chrome 136+ 兼容校验**：标准 Chrome 136+ 启用远程调试要求非默认 `--user-data-dir`，须先实测企业合规 Profile 与 SSO 组合；
     2. **调试端口收敛**：仅绑定 `127.0.0.1` 回环地址，控制存活时间并受限本机访问；
     3. **多窗口/多身份绑定**：显式绑定目标 `BrowserContext`、目标 Origin、租户与当前已登录操作人，出现歧义直接中止；
     4. **操作前作用域核验**：每步执行前校验 Account / Org / Project / App 是否匹配意图；
     5. **安全脱离**：CLI 结束或异常时仅安全断开连接，绝不关闭员工无关会话 Tab；
     6. **逐租户接口核验**：不默认同源 `fetch` 自动具备 API 权限——ServiceNow 须实测会话 `X-UserToken`（CSRF）与 REST ACL、Appian 须确认已授权 Web API、SailPoint 须确认具体产品线与页面行为（沿用 [enterprise-portal-automation-research.md](enterprise-portal-automation-research.md#L48-L54) 的实测基线）；在各连接器通过租户验收前，不承诺“全自动零人工取证”。
   - **`awaitNativeSubmitAndCapture` 可靠性契约**（应对 SPA 无跳转、SSO 重定向、iframe/新窗口、HTTP 200 业务驳回、ServiceNow 1 REQ 对应多 RITM 等现实情况）：
     1. 在提示人工点击原生 Submit **之前**就挂载观测监听；
     2. 将观测强绑定到本次 `requestKey + intentId + portal`；
     3. 显式区分四种终态：**表单校验失败（`VALIDATION_FAILED`）、人工取消（`CANCELLED`）、状态不明（`SUBMISSION_UNKNOWN`）、已确认提交（`SUBMITTED`）**；
     4. 抓到候选单号后，**必须重新打开或独立回读该原生记录以核验相关性**，并精确捕获目标子记录类型（如 ServiceNow 对应子项 RITM）；
     5. 遇到 `SUBMISSION_UNKNOWN` 立即锁死自动重试，走受控人工对账入口（先查原生系统确认是否已建单再更新 Jira）。
3. **精简保留 Bookmarklet 作为 Zero-CDP 兜底通道**：与 CDP 共用 [zeroCdpFormRuntime.ts](../packages/shared/zeroCdpFormRuntime.ts) 与 `BrowserTaskBatch / BrowserReceiptBundle` 契约，仅用于未开 CDP 时的单页预填/防呆核验/脱敏回执导出，不叠加复杂多步编排。
4. **预留 `PortalReader` 抽象接口**：当前主力为 `CdpPortalReader`（预览 Diff → 显式确认后回写 Jira），兜底为 `BookmarkletBundleReader`，未来任一系统获批最小权限只读 SAT/OAuth 后直接切 `OfficialApiReader`。

---

### 3.4 Assurance（质量保障、方式 A 诊断容器与可信 CI 边界）

#### 设计
- **二维判定规则（彻底取消百分比打分）**：每项检查输出 `outcome (PASS / FAIL / UNKNOWN / NOT_APPLICABLE)` × `reasonCode`；任何必选检查出现 `FAIL`、`UNKNOWN`、缺失证据或证据过期一律阻断放行；必选检查标 `NOT_APPLICABLE` 必须引用已批准的适用性决策（`applicabilityDecisionRef`）。
- **审批失效联动**：当任一依赖工单变为 `REJECTED / REVOKED / EXPIRED / SUPERSEDED` 时，自动使依赖它的下游就绪状态失效。

#### 如何搭建（四道独立门禁）

##### Gate 1A：管理面与真实履约核验（`factory preflight --stage admin --app <ID>`）
- 校验该应用所需工单均处于 **`FULFILLED` 或已 `VERIFIED`** 状态且处于有效期内（`expiresAt` 未过期、无撤销/驳回）；
- 对关键资源执行目标侧存在性核验（AWS Account 活跃、IAM Role 存在、Harness/TFE 绑定正确、SailPoint 组与成员关系在目标目录已实际生效）。

##### Gate 1B：方式 A —— 通用轻量 ECS 诊断容器（`packages/probe`）
- **严格拆分“探针启动结果（`1B_PROBE_STARTUP`）”与“内部诊断结果（`1B_RUNTIME`）”**：
  - 探针必须先成功拉起才能产生内部结论；明确纳入并诊断**镜像仓库鉴权、私有 Registry/ECR 可达性、Task Execution Role 权限、VPC Endpoint/合规出口、CloudWatch 日志写入权限、Task 调度放置失败与结果采集缺失**。镜像拉取失败绝不能被误判为数据库或网络结论。
- **诚实界定 5 个探测模块各自到底证明了什么**：

| 探测模块 | 实际证明的边界 | 严禁夸大的点 |
| :--- | :--- | :--- |
| **`dns`** | 所测网络位置下的域名解析能力 | 不证明端口放行 |
| **`tcp-tls`** | 目标端点可达性与所测 TLS 握手 | 不证明应用层鉴权与权限 |
| **`vault`** | 所测身份能否通过配置方式登录 Vault，及能否读**该特定测试路径** | 无害测试路径可读 $\neq$ 能读应用真实的 DB 凭据路径 |
| **`db-auth`** | 拆为两项独立结论：① **Connectivity verified**（传输与协议握手）；② **Authentication verified**（经批准在容器运行时获取目标凭据并完成真实登录） | 若未获批读取目标 DB 凭据，鉴权项必须报 `UNKNOWN`；通过 Vault 管理的静态密码本质仍属静态凭据；**严禁凭据出现在参数、配置、结果、遥测与任何日志中** |
| **`aws-api`** | `sts:GetCallerIdentity` **仅确认当前运行主体身份**（该接口无权限要求，显式 Deny 也放行，**绝不能用于验证 IAM/SCP**）；其他只读/DryRun 调用**仅证明该特定 Action 与 Resource 被放行** | 绝不宣称一次探针验证了应用的全部 IAM 策略与组织 SCP 边界 |

- **运行配置、安全与合规约束**：
  - **禁止宣称“100% 复用”**：ECS `RunTask` 的 Cluster、子网与安全组由运行参数与 Task Definition 共同决定，单次 Task 成功不证明所有子网/可用区均正常；报告必须强制记录**实测的 Cluster、子网/AZ、Task Role、Task Execution Role、不可变镜像 Digest 与配置版本**；
  - **特权工作负载限制**：带应用权限运行的诊断容器本身即属特权负载，必须限定为**获批的不可变镜像摘要 + 预定义只读检查清单**，禁止任意命令执行；
  - **日志留存控制**：显式配置 CloudWatch Log Group 的访问策略与短期 Retention（CloudWatch 默认永久留存），禁止明文落盘；
  - **构建期与运行期隔离**：Artifactory 拉取权限在构建器（Harness CI Step）中单独验证；
  - **EC2 / Windows 同构延伸**：通过 AWS SSM Run Command 运行同源只读二进制时，**显式区分 SSM Agent 的默认提权身份与目标应用的真实服务运行身份**，避免用高权限身份得出虚假绿灯。

##### Gate 2：业务等价性、真实恢复与可信 CI 信任边界
- **拆分 WP-00**：`legacy-baseline.json`（冻结只读，锚定 `legacyCommitSha` 与脱敏黄金样本摘要）vs `target-verify.json`（绑定当前 PR `headSha`、制品 Digest 与真实比对结果）。
- **等价性比对必须真实执行**：在 CI 中仅校验应用仓库提交的一份 JSON 文件远远不够，业务等价性比对器必须由受控环境实际运行产出结果（批处理严禁仅看总额忽略逐笔偏移，集成类严控下游重复事件）。
- **可信 CI 与职责分离（SoD）7 条硬要求**：
  1. 验证规则与流水线定义受独立保护，应用 PR 作者无权在自身 PR 中削弱策略；
  2. 可信 CI 产出的证据强绑定精确 Commit SHA 与制品 Digest；
  3. 验证阶段校验**证据产出者身份**与**生效策略版本**；
  4. 请求、审批与生产发布权限分离，强制独立人工审批；
  5. 晋级部署时复验审批仍在有效期内且部署制品 Digest 与已验制品一致；
  6. 证据按企业合规留存周期与访问权限归档；
  7. 例外豁免必须记录批准人、范围、到期时间与补偿控制。
- **AgentCore 安全退役前提**：现有 [prReviewer.ts](../cloud/agentcore/src/workers/prReviewer.ts#L1257-L1265) 在缺失运行时证据时可返回 `NOT_PROVIDED`，迁入可信 CI 时**必须封堵该漏洞（缺失即阻断）**，并完成正例（合法证据放行）与反例（缺证据/篡改规则/伪造摘要拦截）验收测试后，方可退役 AgentCore。
- **真实恢复策略**：容器镜像回滚无法撤销数据库 Schema 变更、切流后写入数据、已发送文件与日终批处理；应用必须声明真实恢复策略（回滚 / 数据时间点恢复 / 向前修复 / 对账重放）、决策点、数据完整性校验与实测恢复耗时。

##### Gate 3：Day-2 运维前置交接与旧环境退服
- **交接前置（首次部署前核验）**：确认指定 Day-2 运维人具备目标环境支持权限、监控告警视图、恢复操作授权、升级路径与演练工时；
- **生产验收硬条件**：独立 Day-2 运维人无核心团队带教完成 1 次部署与恢复演练；
- **旧环境退服闭环**：在 Jira 独立追踪依赖清零、合规保留期、回滚窗口关闭直至旧资源实际销毁证据，防止后期波次因运维积压导致团队精力被抽干而失速。

---

### 3.5 Learning（结构化进化与防腐烂闭环）

#### 设计与诚实度量边界
- **不数工具数、PR 数或文档数**，聚焦核心交付指标：单应用耗时（**明确区分机器执行耗时与人工触碰估算耗时**，CLI 完成事件无法准确等同于真实人工工时，推算值一律标注为估计值）、外部等待日历天数、缺前置阻塞人天、首次提单通过率、`SUBMISSION_UNKNOWN`/重复提交数、第二位工程师无核心团队介入独立完成率、恢复演练成功率与耗时、独立 Day-2 运维人签收数与旧环境实际退服数。
- **摩擦分流不搞机械自动加规则**：重复失败（例如同类环境报错反复出现）首先触发**根因复盘**，确认具有普遍性且误报可控后，再按最小载体阶梯固化：`Zod Schema / 前置依赖` > `1B 诊断探针` > `可信 CI 规则` > `Profile 模板与 batch-pr` > `<1 页单 Owner Runbook`。

#### 如何搭建
1. **在 `cli` 内部集成脱敏遥测采集（`telemetry` 模块）**：在命令结束、回执同步、探针结束与 CI 门禁完成时追加脱敏 JSONL 事件，零手工打卡。
2. **`factory metrics` 诊断报表**：联合 Jira 工单时间戳与遥测事件生成 Markdown/CSV 报表，暴露真实等待分布、高频驳回原因与高频环境根因。
3. **`factory kit audit` 防腐烂自检**：检查所有 Runbook/Skill 的 `owner` 与 `lastVerifiedAt`；凡已被确定性规则或探针接管的散文条款直接提示删减，防止过期指令误导人与 AI。

---

### 3.6 逻辑职责拆分与仓库收敛结构（克制包膨胀）

严格遵守 §1.1 抽象准入铁律，**不把每个能力都拆成独立维护的 npm 包**。以下采用 **5 个核心单元 + 1 个条件服务** 的精简逻辑职责映射（仅当出现独立部署、安全隔离、重依赖或跨仓库复用需求时，才做物理拆包）：

```text
factory/
├── packages/
│   ├── contracts/        # [核心单元 1] 强类型 Zod 契约、证据模型、浏览器脱敏交换校验
│   ├── cli/              # [核心单元 2] 统一纯参数 CLI，内聚子模块：
│   │                     #   • jira/         Jira 企业适配与互斥占坑协议
│   │                     #   • discover/     D0/D1 轻量盘点 → facts/<APP-ID>.json
│   │                     #   • cdp/          Playwright CDP 主力执行面（含 6 项运行控制）
│   │                     #   • bookmarklets/ Zero-CDP 兜底书签（共用表单运行时）
│   │                     #   • telemetry/    脱敏事件采集与 metrics 报表
│   ├── probe/            # [核心单元 3] 方式A 独立构建的轻量诊断容器（ECS 镜像 + EC2 SSM 同构包）
│   ├── scanner/          # [核心单元 4] D2 专用 NetCOBOL / SQL / JIL 仪器（修复 gate.ts 静默放行）
│   ├── agent-kit/        # [核心单元 5] 版本化策略、拆分后的 common/profile 规则、模板与精简运维指南
│   └── server/           # [条件服务]   仅在跨团队跨仓查询确有必要时保留：可重建 SQLite 技术索引 + 只读 MCP
│                         #             （先剥离 mcp.ts 对 state.ts 的依赖；生产分发移除 mock*，测试夹具移至 tests/）
├── config/
│   ├── ownership-matrix.json   # 资源唯一控制器声明
│   ├── request-catalog.json    # 各门户工单依赖链、有效期与履约核验规则
│   ├── profiles/               # 垂直 Archetype 原生资产指针（指向 TFE/Harness 锁定版本）
│   └── exceptions/             # 显式例外通道（Owner + 批准人 + 补偿控制 + 到期复核日）
├── facts/                      # 按应用独立落盘的 D1/D2 盘点事实（facts/<APP-ID>.json）
└── [冻结/待退役] src/ (React 五工作台 UI)、cloud/agentcore/ (可信 CI 正反验收通过后退役)
```

---

## 四、明确不做的内容（Non-Goals & Kill List）

### 明确砍掉（Kill List）
1. **不做跨企业系统的统一 `inspect / plan / apply` Reconciler**：ServiceNow、SailPoint、Appian、ATO、CyberArk 绝不套用自动漂移修复循环。
2. **不做五维正交 Pattern 组合矩阵与自定义 `app.yaml` 基础设施 DSL**：原生配置归原生 TFE 与 Harness Git Experience，不造中间翻译层。
3. **不做独立于 Jira 的并行任务/工单状态主库**：解耦依赖后淘汰 `state.ts` JSON 主库与 500 条历史截断机制。
4. **不做脱离浏览器的 Cookie 导出通道与“预填即完成”的假回执**：严禁主动导出凭据，未核验原生单号绝不记 `SUBMITTED`。
5. **不做业务字段隐式兜底猜测**：严禁脚本为未知应用自动生成 Cost Center、IAM Role、Namespace、Vault Safe 或硬编码组织/项目映射。
6. **不做 `6/9` 百分比就绪打分**：任何必选 `FAIL`、`UNKNOWN`、缺失或过期证据必须显式阻断。
7. **不做为了能力名义的盲目多包拆分与散文堆砌**：凡可下沉为 Schema/探针/CI 的规则，禁止留存为散文。

### 暂缓直至真实迁移数据倒逼（Defer）
1. **Web 管理门户、审批大盘与视觉重设计**（`src/` 冻结新功能，进度看 Jira 与 CLI 导出报告）。
2. **云端 Bedrock AgentCore 与自主多 Agent 迁移编排**（`cloud/agentcore/` 冻结新功能，必要门禁迁入可信 CI 并完成正反验收后退役）。
3. **依赖 Chrome Extension 的自动化方案**（受终端策略限制，主力采用 Playwright CDP，Bookmarklet 兜底）。
4. **通用多语言全量静态分析平台、自动波次排程优化器与自动 SLA 预测模型**。
5. **需新申请高权限长期服务账号的后台无人值守写入轮询**（优先争取最小权限只读 API，写操作保留逐笔人工原生确认）。
