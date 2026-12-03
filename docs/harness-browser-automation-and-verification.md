# Harness CI/CD 浏览器自动化与取证验证指南

本文档记录基于企业真实 Harness NextGen 环境验证后的 **Harness CI/CD 自动化定型方案**，以及用于继续验证 **#5（制品 SHA256、失败日志 `logBaseKey`、安全扫描结果）** 的只读探测指南。

---

## 一、已实测确认的环境事实

以下 7 项已在企业真实 Harness 环境中验证通过，直接决定了自动化边界与实现路径：

| 维度 | 实测结论 | 对架构的直接影响 |
| :--- | :--- | :--- |
| **Git Experience** | 模板、Pipeline YAML、Input Set YAML 均在 GitHub | 静态定义维护全走 **GitHub PR**，无需点 UI |
| **首次接入** | 新建 Pipeline 需人工在 UI 点一次 `Import From Git` | 78 个应用的首次绑定可由浏览器同源 API 一键自动化 |
| **基础实体创建** | Service / Environment / Infrastructure 通过一条 **Self-Service Pipeline** 创建（不在 GitHub） | **极大简化 Day 0 Onboarding**：只需向该 Self-Service Pipeline 传参触发，无需分别建 3 类实体 |
| **项目与 URL 结构** | **一应用一 Project**，浏览器 URL 包含完整资源路径（account/org/project/pipeline/execution） | 打开任意 Harness 页面即可 100% 自动识别当前应用与执行上下文 |
| **鉴权与 API 前缀** | 路径前缀 `/gateway/pipeline/api/`，**Cookie 自动携带 token**，无额外必填自定义 Request Headers，`GET fetch` 直接返回 `200` | **浏览器内同源 `fetch(..., { credentials: 'include' })` 畅通无阻**，零 DOM 脆弱性 |
| **CSP 与编辑器** | 未观察到拦截性 CSP；UI 支持 `Visual / YAML` 切换；YAML 编辑器为 Monaco（`monacoDom: 2, cmDom: 0, iframes: 2`），且 `window.monaco.editor.getModels()` 为空数组 | 不依赖 `window.monaco` 内部对象；优先走**同源 API**，纯前端预填兜底走剪贴板粘贴 |
| **Token 约束** | PAT 不允许；SAT 审批周期长；现成 REST Token **可保留为可选短期适配器，不纳入长期计划** | 长期主线锁定为 **GitHub PR + 浏览器同源 Cookie API + 人工确认防呆护航** |

---

## 二、定型后的 Harness CI/CD 自动化全景（覆盖全生命周期，不止 Onboarding）

```text
[Migration Factory 参数推导引擎]
        │
        ├── 1. 静态定义（Pipeline / Input Set YAML）
        │      └─► GitHub PR（Git Experience 唯一真源）
        │
        ├── 2. Day 0 初始化（Service/Env/Infra + 首次 Import From Git）
        │      ├─► 触发平台 Self-Service Pipeline（浏览器同源 API + 人工 Preview 确认）
        │      └─► 调用 `/gateway/pipeline/api/pipelines/import` 绑定 GitHub YAML（人工确认）
        │
        ├── 3. Day 1-2 日常 CI/CD（触发 DEV Run / Retry / 失败日志与扫描取证）
        │      ├─► 触发执行：`POST /gateway/pipeline/api/pipeline/execute/{pipelineId}`（回传 `planExecutionId`）
        │      └─► 红灯取证：同源只读拉取 Execution Graph + 失败 Step `logBaseKey` + 扫描摘要 → 喂给 `Red → Green` 飞轮
        │
        └── 4. Release 晋级与 UAT / PROD 人工审批（Guardrail Overlay）
               └─► 浏览器防呆浮窗：同源读取待部署制品 SHA256 与 Factory 账本比对（绿灯放行/红框阻断）
                   → 自动预填 `release_evidence_id` 到 Approval Comment → 授权人亲手点原生 Approve/Run
                   → 自动抓取审批回执与 `planExecutionId` 回传 Factory
```

### 可选外挂接口约束（REST API Adapter）
- 统一抽象 `HarnessAdapter` 接口契约（`importPipeline` / `triggerSelfServiceOnboarding` / `executePipeline` / `fetchExecutionEvidence` / `verifyApprovalArtifact`）。
- 可选提供 `rest_token_api` 实现（用于短期利用现成 Token 验证接口 Payload），**但明确不写入长期演进路线图、不作为生产依赖**；长期主线仅依赖 **GitHub PR + 浏览器同源 Cookie 会话**（以及未来正式走完审批的最小权限只读 SAT）。

### 安全铁律
1. **绝不导出凭据**：浏览器脚本仅在当前 Harness Tab 内存发起同源请求，严禁读取、打印、缓存或回传任何 Cookie/Token 给 Factory 后端。
2. **写操作必经人工确认**：所有创建/导入/触发构建操作必须先展示页内 Preview Diff 弹窗并由人点击 Confirm；PROD 部署与审批保持人工点击 Harness 原生按钮。

---

## 三、#5 证据取证验证指南（为什么 `SUMMARY` 里看不到，以及怎么测）

### 为什么之前的 `SUMMARY` 接口里没有 Artifactory、`logBaseKey` 和安全扫描？

Harness NextGen 的执行数据分 **3 层懒加载**，你在列表或顶部看到的 `SUMMARY` 接口只返回第 1 层粗粒度状态：

| 层级 | Harness 同源 API 路径 | 包含的核心证据 |
| :--- | :--- | :--- |
| **L1 摘要层** | `POST /gateway/pipeline/api/pipelines/execution/summary` | 仅 Pipeline/Stage 总体状态、起止时间、触发人（**不含 Step 细节、不含 `logBaseKey`、不含详细制品和扫描输出**） |
| **L2 执行图与节点层** | `GET /gateway/pipeline/api/pipelines/execution/v2/{planExecutionId}?accountIdentifier=...&orgIdentifier=...&projectIdentifier=...&renderFullBottomGraph=true`<br>按 Stage 展开：`&stageNodeId={stageUuid}` | **核心宝藏**：`executionGraph.nodeMap` 内含每个 Step 的 `status`、`stepType`、`failureInfo`、`logBaseKey`、`outcomes`、`outputVariables`（Artifactory 制品路径/版本号/SHA256、安全扫描输出变量常在这里） |
| **L3 日志与专项模块层** | • 日志单步读取：`GET /gateway/log-service/blob?accountID=...&key={logBaseKey}`<br>• 日志打包下载：`POST /gateway/log-service/blob/download?accountID=...&prefix={logBaseKey}`<br>• 安全扫描模块（若启用 STO）：`GET /gateway/sto/api/v2/issues?...&pipelineExecutionId=...` | 失败 Step 的原始报错日志（NDJSON/文本）、Veracode / Black Duck 若走 STO 时的漏洞分级明细；若扫描走普通 Run/Plugin Step，则扫描报告摘要在 L2 `outcomes` 或 L3 日志里 |

---

### 四、一键只读验证步骤（直接粘贴运行）

配套的只读探测脚本已保存在：**[scripts/harness_evidence_probe.js](../scripts/harness_evidence_probe.js)**。

#### 步骤 1：打开任意一条已跑完（或失败）的 Harness Execution 详情页
确认浏览器地址栏包含类似路径：
`.../account/<ACCOUNT>/.../orgs/<ORG>/projects/<PROJECT>/pipelines/<PIPELINE>/executions/<EXECUTION_ID>/...`

#### 步骤 2：在 Chrome DevTools → Console 粘贴运行脚本
将 [scripts/harness_evidence_probe.js](../scripts/harness_evidence_probe.js) 的全部内容粘贴进 Console 回车。脚本会自动完成：
1. 从当前 URL 自动解析 `accountId / orgId / projectId / pipelineId / executionId`；
2. 同源只读请求 `execution/v2/{executionId}?renderFullBottomGraph=true`，并自动按发现的 `stageNodeId` 展开每个 Stage 子图；
3. 遍历全部节点，自动脱敏并汇总 5 张表：
   - **所有 Stage / Step 清单**（含 `stepType`、`status`、`outcomeKeys`、是否发现 `logKey`）；
   - **发现的所有 `logBaseKey` / `logKey`**；
   - **Artifactory / Artifact / SHA256 / Digest 命中项**（标明是否命中 64 位 SHA256）；
   - **Veracode / Black Duck / STO / 扫描相关命中项**（同时探测 `/gateway/sto/api/v2/issues` 是否可用）；
   - **Approval 审批节点与 Failure 失败节点**。

#### 步骤 3：单独验证日志拉取（可选，1 行命令）
如果步骤 2 发现了 `logBaseKey`，在 Console 里直接运行：
```js
await window.__probeHarnessLog()
```
它会用第一个 `logBaseKey` 分别测试：
- `GET /gateway/log-service/blob?accountID=...&key=...`
- `POST /gateway/log-service/blob/download?accountID=...&prefix=...`

并打印返回的状态码、Content-Type 与前 400 字符预览。

#### 步骤 4：额外补测一次写请求的 Header（用于确认 `Import From Git` / `Execute`）
当你后续在 DEV 环境顺手做一次 **Run Pipeline** 或 **Import From Git** 时，在 Network 面板记下该 `POST` 请求的：
1. 精确 URL 路径（确认是否为 `/gateway/pipeline/api/pipelines/import` 与 `/gateway/pipeline/api/pipeline/execute/{pipelineId}`）；
2. Request Headers 里是否仍无需额外 `X-XSRF-TOKEN` 头；
3. Self-Service Pipeline 的 `pipelineIdentifier` 及所需 Runtime Input 字段名（直接决定 Day 0 一键建 Service/Env/Infra 的参数映射）。

---

## 五、回传验证结果时，只需要告诉我这 4 项即可

运行完脚本后，把 `window.__harnessProbeReport.totals`（已自动脱敏）以及以下 4 个结论告诉我，即可直接开始编码实现正式的 `HarnessAdapter` 和浏览器扩展/Bookmarklet：

1. `totals` 里 `totalNodes`、`uniqueLogKeys`、`artifactHits`、`sha256Hits`、`securityHits`、`stoEndpointStatus` 分别是多少？
2. Artifactory 制品信息（或镜像 digest / SHA256）具体出现在哪个 Step 的 `outcomes` / `outputVariables` 里，还是只印在 Step 日志里？
3. Veracode / Black Duck 是走 Harness STO 模块（`stoEndpointStatus === 200`），还是作为独立 Run/Plugin Step 出现在 `steps` 表里？
4. `await window.__probeHarnessLog()` 中 `blob-get` 和 `blob-download-post` 哪个返回 `200`、预览内容是不是 Step 日志？
