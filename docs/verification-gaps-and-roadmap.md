# Migration Factory 验证闭环缺口与补齐路线（Verification Gaps & Roadmap）

> **文档目的**：记录当前仓库在落实“**信任倒金字塔（确定性代码约束 + 自动化验证证据，去除人工读 Diff 瓶颈）**”过程中，**已经落地**与**尚未补齐**的工程基建缺口，作为首个试点应用（Wave 0）与后续 78 应用规模化的跟踪清单。
> 配套可视化视图见 [factory-visual-guide.html](factory-visual-guide.html)（第 4 页 `Verification Loop`），架构主干见 [design-discussion-openwiki-agent-kit.md](design-discussion-openwiki-agent-kit.md)。

---

## 一、核心原则校准

- **根本目标**：把质量保障从“事后人工逐行读 Diff”前移到**前三层确定性约束与自动化运行时验证证据**，把独立人工 Review 压缩为“30 秒核验客观证据包后点 Approve”，而不是堆砌更多 Agent 互审或重型审批流。
- **投入优先级（信任倒金字塔）**：
  1. **Layer 1（最大投入）**：代码库有机架构约束、干净标杆样板、确定性 Codemod / 模板；
  2. **Layer 2（次大投入）**：本地与云端共享的静态检查、依赖图硬门禁与必过 CI；
  3. **Layer 3（破局核心）**：真实业务 Fixture 回放与自动化运行时双跑等价性证明；
  4. **Layer 4（最小投入）**：自然语言 Prompt / Playbooks / Skills（`@factory/agent-kit` v3.0.0 已基本齐备，不再继续堆文字，优先将重复人工意见下沉至 Layer 1–2）。

---

## 二、四大核心工程基建缺口（`pstack` 之外的 30%–40%）

| 编号       | 基建模块                                                                          | 当前状态                                | 已有真实资产                                                                                                                                                                                                                                                                                                                    | 待补齐缺口                                                                                                                                                                                                                                                                          | 试点完成条件（DoD）                                                                                                                                                                |
| :--------- | :-------------------------------------------------------------------------------- | :-------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GAP-01** | **代码库“有机架构”约束**<br>（目录隔离、禁用危险 API、单一黄金路径、AST Codemod） | `SKELETON`（骨架已建）                  | • `packages/agent-kit/architecture/boundaries.json`（As-Is 只读边界、禁用 Solaris/Sybase API、标杆槽位）<br>• `packages/agent-kit/codemods/registry.json` + `factory batch-pr`（4 个确定性模板/路径改写配方）                                                                                                                   | 1. 尚无真实 NetCOBOL / Java 标杆应用绑定进 `goldenSampleApps`；<br>2. 尚无跨目录依赖禁止器（在 CI 中物理阻止 As-Is 触碰核心业务模块）；<br>3. 尚缺语言级 AST Codemod（如高频 Sybase → Oracle SQL 语法自动改写）。                                                                   | 每类主力技术栈（NetCOBOL+Sybase、Java+ECS）绑定 1 个干净标杆仓；`boundaries.json` 的只读目录锁接入 Stage 1 硬拦截；至少沉淀 2 个跨应用复用的确定性 Codemod。                       |
| **GAP-02** | **硬性 CI 与自定义 Lint 规则**<br>（确定性规则、依赖图检查、必过 CI）             | `PARTIAL-STRONG`（核心已建）            | • 共享确定性引擎 `packages/agent-kit/engine/deterministicCheck.ts`（本地 `factory verify` 与云端 `prReviewer.ts` Stage 1 同码执行）<br>• `rules/work-packages.json`、`rules/guardrails.json`<br>• 仓库级 `oxlint --deny-warnings` + `tsc --noEmit`                                                                              | 1. 尚无 `.github/workflows/` 或 Harness 必过状态检查绑定到 GHE 分支保护；<br>2. Stage 1 尚未直接调用 `packages/scanner` 对比 `baseSha..headSha` 的增量表读写，拦截未登记共享 Sybase 表或跨 Wave 依赖；<br>3. `GUARD-TRAILER` 当前为 `warn`，正式接入后需在受控仓升级为 `error`。    | GHE 分支保护强制要求 Stage 1 绿灯；As-Is PR 新增未在 `WP-04` 账本登记的 Sybase 表读写时，Stage 1 零 LLM 成本直接 `BLOCKER` 短路。                                                  |
| **GAP-03** | **外循环事件触发与跨系统编排**<br>（Webhook 触发、跨项目调度、Cloud Workers）     | `CORE IMPLEMENTED`（主干已建）          | • `packages/server/src/index.ts` 已实现 GHE HMAC 验签 Webhook（`POST /webhooks/ghe`、`/api/agentcore/webhook`）、去重调度（`POST /api/agentcore/dispatch`）及 Review 噪声遥测与处置接口（`/api/agentcore/reviews/metrics`、`/findings/:fingerprint/disposition`）<br>• 两个隔离 AgentCore Workers：`prReviewer.ts`（Stage 1 确定性短路 + 3 轮收敛熔断 + 增量重审 + Quick/Standard/Deep 风险分档 + Deep 误报复核 + `.factory/REVIEW.md`）与 `kbBuilder.ts`（facts + OpenWiki 刷新） | 1. 尚未接入 Slack / Jira / Sentry 告警事件监听器；<br>2. 尚未实现跨 78 应用的波次队列调度器；<br>3. 尚无定时维护任务（定期运行 `verify-map.md` 与 `claims.json` SHA-256 漂移检测，自动提 PR 保鲜验证基建）；<br>4. 尚需随 Wave 0 试点沉淀 `packages/agent-kit/evals/reviewer/`（历史缺陷 PR + 干净 PR 回归评测集）。 | 试点仓跑通 GHE Webhook → AgentCore 自动触发全闭环；建立按周/按合并触发的 `verify-map.md` 与 OpenWiki Claims 过期检测任务；Pilot 跑 2 周后建立 Reviewer 误报率与收敛轮数 Eval 基线。 |
| **GAP-04** | **业务领域真实 Fixture 与可验证性设计**<br>（脱敏回放、双跑比对基准、回滚机制）   | `CONTRACT ONLY`（契约已建，执行器待接） | • `schemas/wp00-baseline.schema.json`（强制 `golden_master_verified` 必须含 `parityPassed: true`）<br>• `schemas/evidence-manifest.schema.json`<br>• `verifyRuntimeEvidenceContent`（校验 `.factory/runtime-verify.json` 的 `PASS / FAIL / BLOCKED` 与 `unexplainedDiffClusters === 0`）<br>• `skills/create-app-verify-map.md` | **最高杠杆缺口**：<br>1. 尚无真实运行的脱敏业务采样器（批处理前后表快照、MQ/联机报文、Sybase 存储过程）；<br>2. 尚无 S3 Object Lock 黄金样本库连接器；<br>3. 尚无 NetCOBOL / Sybase / AutoSys 自动化双跑比对执行器与确定性降噪规则；<br>4. 尚无针对单向门迁移的自动化回滚演练脚本。 | 选 1 个含 NetCOBOL + Sybase + AutoSys 的试点应用，端到端跑通“脱敏采样 → S3 封存 → PR Ready 自动触发双跑比对 → 产出 `.factory/runtime-verify.json` → 差异簇为 0 或显式 `BLOCKED`”。 |

---

## 三、端到端机制补充工程缺口（来自独立代码审查）

除上述 4 大核心基建外，在规模化推广到 78 个应用前，还需收口以下 4 项具体工程细节：

1. **GAP-05 · `WP-00` 冻结基线与日常迁云改码的职责拆分**
   - **现状**：`verify.ts` 全量检查会校验当前工作区文件哈希是否仍等于 `.factory/wp00-baseline.json`，正常迁云修改业务源码时会触发冲突。
   - **补齐方案**：将 `WP-00` 拆分为两部分——① 不可变的**迁移前 Legacy 基线**（锚定 `legacyCommitSha` + 黄金输入样本摘要，只读冻结）；② 针对当前 PR `headSha` 的**目标提交双跑验证回执**（`.factory/runtime-verify.json`），允许源码演进但强制双跑等价。
2. **GAP-06 · `WP-05 ~ WP-07` 显式覆盖清单**
   - **现状**：`rules/work-packages.json` 目前覆盖 `WP-00 ~ WP-04` 共 9 条规则，`WP-05 ~ WP-07` 规则数为 0。
   - **补齐方案**：为 `WP-05 ~ WP-07` 显式登记每项检查的验收方式（`AUTOMATED` / `MANUAL_SIGNOFF` / `NOT_YET_IMPLEMENTED`），避免全量检查静默跳过未实现工作包。
3. **GAP-07 · Factory Server 写入令牌按职责分权**
   - **现状**：`packages/server/src/index.ts` 中普通 `/api/*` POST 路由共用 write scope；Worker 2 若持通用写令牌，会连带拥有 `dispatch` 与 `batch-prs` 写入权限。
   - **补齐方案**：按职责拆分为最小权限 scope（`ingest:facts`、`ingest:wiki`、`dispatch:write`、`batch:write`），Worker 2 仅持 `ingest:*` 权限。
4. **GAP-08 · `factory kit` 策略摘要与鉴权透传**
   - **现状**：`kitSync.ts` 的 `.factory/agent-kit.lock.json` 仅锁定投影出的 Copilot 提示词文件，未纳入 `rules/`、`schemas/` 与 `deterministicCheck.ts` 摘要；远程 `kit playbook / principle` 请求未透传 `FACTORY_API_TOKEN`。
   - **补齐方案**：在 lock 文件增加 `policyDigest` 字段覆盖规则与校验引擎版本，并为 CLI 远程 GET 透传可选 Bearer Token。

---

## 四、推荐补齐顺序（高杠杆优先，避免过度设计）

1. **Wave 0 试点前（必做）**：优先补齐 **GAP-04**（首个试点应用的真实双跑比对器与 `.factory/runtime-verify.json` 产出）、**GAP-02**（GHE 分支保护接通 Stage 1 必过检查 + `scanner` 增量 Sybase 表拦截）与 **GAP-05**（`WP-00` 基线与目标双跑拆分）。
2. **Wave 0 试点中（顺手收口）**：将首个试点应用沉淀为 **GAP-01** 的黄金标杆仓与首批 AST Codemod，补齐 **GAP-06 / GAP-07 / GAP-08**。
3. **Wave 1+ 规模化（按需扩展）**：按需补齐 **GAP-03** 的 Slack / Jira / Sentry 外循环事件触发与 `verify-map.md` 定时保鲜。
4. **明确暂不做**：通用规则 DSL、多 Agent 辩论投票、自建重型人工审批状态机（直接复用 GHE 原生独立审批）。
