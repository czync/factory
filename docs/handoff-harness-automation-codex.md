# Handoff: 仅限 `#5`（真实企业 Harness 执行证据取证与字段适配）

> **重要边界**：除 `#5` 的真实公司 Harness 字段验证与映射调优外，其余全部模块（Mock Harness UI/Gateway、URL 解析、Cookie 同源适配器、可选短期 REST 适配器、Overlay Bookmarklet、`factory harness` CLI 子命令及全套测试）**已全部实现并通过验证**，**不要重复实现或重构它们**。
> 本 Handoff 仅用于你在公司本地环境对着真实 Harness 验证 `#5`（Artifactory 制品/SHA256、失败日志 `logBaseKey`、Veracode/Black Duck 扫描、Approval 审批字段），并将真实字段路径回填到已预留的配置对象中。

---

## 1. 已完成模块索引（无需重写，直接复用）

| 模块 | 文件路径 | 状态 |
| :--- | :--- | :--- |
| Mock Harness Gateway & UI | `packages/server/src/mockHarness.ts`、`src/components/mock-portals/HarnessMockPortal.tsx` | 已完成并通过测试 |
| URL 解析与路由守卫 | `packages/shared/harnessUrl.ts` | 已完成并通过测试 |
| Harness 适配器（同源 Cookie 主线 + 可选短期 REST） | `packages/shared/harnessAdapter.ts` | 已完成并通过测试 |
| **#5 证据提取器（本次唯一待适配点）** | `packages/shared/harnessEvidence.ts` | 框架已完成，默认配置基于 Mock 字段 |
| 浏览器 Overlay / Bookmarklet（含 PROD 审批防呆） | `packages/shared/harnessBookmarklet.ts` | 已完成并通过测试 |
| CLI 子命令 (`factory harness ...`) | `packages/cli/src/commands/harness.ts` | 已完成并通过测试 |
| 浏览器只读探针脚本（用于本次实测） | `scripts/harness_evidence_probe.js` | 已完成 |
| 自动化测试套件 | `packages/cli/tests/mock-harness.test.ts`、`packages/cli/tests/harness-automation.test.ts` | 83/83 全部通过 |

---

## 2. 本次 Handoff 唯一目标：`#5` 真实环境验证与字段适配

此前已实测发现公司 Harness 的 `SUMMARY` 接口不包含 Artifactory、`logBaseKey` 和安全扫描结果（因为 Harness NextGen 的 Step 级数据在 L2 Execution Graph 和 L3 Log/STO 层懒加载）。

接手 Agent 需协助用户在本地完成以下 **4 项只读核实**，并把结果配置回代码：

### 第 1 步：在公司真实 Harness 执行页运行只读探针
在浏览器打开 **2 条真实执行详情页**（① 一条已跑完的 Release/UAT 构建；② 一条失败的 DEV 构建），在 DevTools Console 粘贴运行 [scripts/harness_evidence_probe.js](../scripts/harness_evidence_probe.js)：
1. 查看控制台输出的 `window.__harnessProbeReport.totals` 与 5 张表；
2. 若发现了 `logBaseKey` / `logKey`，继续在 Console 执行：
   ```js
   await window.__probeHarnessLog()
   ```
   确认 `blob-get`（`GET /gateway/log-service/blob`）还是 `blob-download-post`（`POST /gateway/log-service/blob/download`）返回 `200` 及响应格式（NDJSON / 纯文本 / zip link）。

### 第 2 步：对照真实返回结果，更新 `DEFAULT_HARNESS_EXTRACTION_CONFIG`
打开 [packages/shared/harnessEvidence.ts](../packages/shared/harnessEvidence.ts)，仅按真实探针结果调整 `DEFAULT_HARNESS_EXTRACTION_CONFIG` 中的路径列表（均为按优先级依次兜底的 dot-path）：

| 配置项 | 默认值（Mock） | 需要根据真实 `#5` 实测确认的内容 |
| :--- | :--- | :--- |
| `sha256Paths` | `outcomes.output.outputVariables.ARTIFACT_SHA256` 等 4 项 | 公司真实流水线导出制品 SHA256 / 镜像 digest 的实际变量路径 |
| `artifactUrlPaths` | `outcomes.output.outputVariables.ARTIFACT_URL` 等 3 项 | Artifactory 仓库路径 / 镜像 URL 所在的真实路径 |
| `versionPaths` | `outcomes.output.outputVariables.ARTIFACT_VERSION` 等 2 项 | 构建版本号 / Tag 所在的真实路径 |
| `approvalSha256Paths` | `stepParameters.candidateArtifactSha256`、`outcomes.approval.candidateArtifactSha256` | 公司 PROD Approval 节点里携带待审批制品 SHA256 的字段路径（若审批节点不带，则看是否从前置构建/UAT 节点取） |
| `failureMessagePaths` | `failureInfo.message` | 失败 Step 报错摘要的真实路径 |
| `logKeyPaths` | `logBaseKey`、`logKey` | 节点上日志 Key 的真实字段名 |
| `scannerPaths` | `Veracode` / `BlackDuck` 的 `outputVariables` 路径 | 若扫描不走 STO 而走 Run/Plugin Step，填真实的扫描状态/结果输出变量路径 |
| `logSha256Pattern` | `\\bsha256:[a-f0-9]{64}\\b` | 如果 Artifactory SHA256 只打印在日志里、未导出为 `outputVariables`，核对日志中的正则格式 |

### 第 3 步：仅在接口路径或结构有差异时，微调 `harnessAdapter.ts`
检查 [packages/shared/harnessAdapter.ts](../packages/shared/harnessAdapter.ts) 中与 `#5` 直接相关的 4 个方法是否和公司真实 Harness 实例完全一致：
1. `getExecutionGraph(id)`：确认真实环境使用 `/gateway/pipeline/api/pipelines/execution/v2/{id}`（含 `renderFullBottomGraph=true` 与 `stageNodeId` 子图懒加载）是否直接 `200`，以及是否需要兼容 v1 路径或额外查询参数。
2. `getStepLog(key)`：确认真实环境拉单步日志的精确参数名（`accountID` vs `accountIdentifier`、`key` vs `prefix`）以及是否返回压缩包（若为 zip，补充对应解压或提示逻辑）。
3. `getStoIssues(id)`：确认公司是否启用了 Harness STO 模块（`stoEndpointStatus === 200`）；若未启用（`403`/`404`），现有代码已静默降级返回 `[]`，此时扫描结果完全由 `scannerPaths` 或日志解析承载。
4. `listApprovals()` & DOM 选择器：核对真实 Harness Approval 页的待审批列表接口路径，以及 [packages/shared/harnessBookmarklet.ts](../packages/shared/harnessBookmarklet.ts) 中预填审批意见与高亮原生按钮的选择器（`input[name="releaseEvidenceId"]`、`textarea[name="approvalComments"]`、`[data-testid="harness-approve-btn"]`）是否需改为真实页面语义选择器。

### 第 4 步：端到端回归与安全红线检查
完成字段映射调整后，执行以下验证：
1. 生成针对真实目标应用的 Bookmarklet，在真实 Harness Execution 页面点击 **`Inspect #5 evidence`** 和 **`Verify PROD approval`**，确认能准确提取 SHA256、失败日志摘要与扫描状态，且**绝不自动点击 Approve**；
2. 补一条匿名化 Fixture 单测到 [packages/cli/tests/harness-automation.test.ts](../packages/cli/tests/harness-automation.test.ts)（**严禁把真实公司域名、Account ID、真实日志原文、CVE 内部路径或任何 Token 写入仓库**）；
3. 运行全仓验证确保零回归：
   ```bash
   pnpm tsc && pnpm lint && pnpm test && pnpm build
   ```
