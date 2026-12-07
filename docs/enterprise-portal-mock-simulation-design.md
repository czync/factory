# ServiceNow、SailPoint 与 Appian 的模拟界面、模拟认证与后端仿真设计

本文档以仓库内已落地的 **Harness Mock 闭环**为标杆，盘点现有 mock 能力差距，并为 **ServiceNow、SailPoint（IdentityIQ / ISC）与 Appian** 设计高保真的**模拟认证（Credentials/Session/CSRF/RBAC）**、**模拟界面（UI & 路由）**、**模拟后端 API** 与 **统一 Adapter 层**，用于本地端到端开发、CLI/Bookmarklet 验证与自动化回归测试。

---

## 一、现状盘点：Harness 标杆 vs 现有 Mock Portals

仓库内 Harness 已形成完整的「仿真门户 + 仿真鉴权 + 仿真 API + 统一 Adapter + 自动化测试」闭环，而 ServiceNow / SailPoint 目前停留在**无鉴权的纯表单沙箱**，Appian 尚未建设。

| 维度 | Harness（已实现标杆） | ServiceNow（现状） | SailPoint（现状） | Appian（现状） |
| :--- | :--- | :--- | :--- | :--- |
| **路由形态** | 真实路径 `/ng/account/$accountId/.../pipelines`（[router.tsx](../src/router.tsx)） | 自定义 `/mock-portals/servicenow` | 自定义 `/mock-portals/sailpoint` | 无 |
| **API 前缀** | 真实网关 `/gateway/pipeline/api/*`、`/gateway/ng/api/*` 等（[mockHarness.ts](../packages/server/src/mockHarness.ts)） | 自定义 `/api/mock-portals/servicenow/*`（[mockPortals.ts](../packages/server/src/mockPortals.ts)） | 自定义 `/api/mock-portals/sailpoint/*` | 无 |
| **模拟认证** | 自动下发 HttpOnly `harness_session` Cookie + 可选 `x-api-key`，所有 `/gateway/*` 强校验 `401` | **无鉴权**，无 Cookie、无 `X-UserToken`、无角色隔离 | **无鉴权**，无 Cookie/XSRF、无 OAuth/SCIM 区分 | 无 |
| **前端仿真特征** | 复现 `window.monaco.editor.getModels() === []`、Visual/YAML 切换、L1/L2/L3 懒加载 | 已有 `sysparm_variable_values`、Select2、32 位 `sys_id`；缺少 `window.g_ck`、REQ/RITM/CHG 分离 | 已有 Shadow DOM (`sp-approver-field`)、购物车；缺少异步 Provisioning 状态机与目录核验 | 无 |
| **Adapter / 凭据层** | [harnessAdapter.ts](../packages/shared/harnessAdapter.ts)（同源 / Cookie / REST Token 三传输）+ [harnessCookieAuth.ts](../packages/shared/harnessCookieAuth.ts) | 无 | 无 | 无 |
| **测试基座** | `GET /gateway/mock-admin/state`、`POST /gateway/mock-admin/reset`（[mock-harness.test.ts](../packages/cli/tests/mock-harness.test.ts)） | 仅 `GET/DELETE /api/mock-portals/submissions` | 同左 | 无 |

---

## 二、核心设计：三套系统的「模拟认证（Auth & Credentials）」

Harness 的同源 Cookie 机制相对简单（单一 `harness_session` Cookie、无额外 CSRF 头）。但 ServiceNow、SailPoint、Appian 在真实企业环境中存在 **CSRF Token、浏览器会话与 API 域隔离、角色/职责分离（SoD）、mTLS** 等关键差异，模拟后端**必须显式复现这些认证约束**，才能确保 Factory 的 Adapter 和取证逻辑在本地就能暴露真实问题。

### 1. 认证矩阵总览

| 平台 | 浏览器 SSO 会话模拟 | CSRF / 防跨站机制 | 后台 / 机器凭据模拟 | 必须模拟的拒绝边界（Negative Cases） |
| :--- | :--- | :--- | :--- | :--- |
| **ServiceNow** | `POST /sn/auth/login` 下发 `JSESSIONID` (HttpOnly) + `glide_user_route` Cookie | 页面注入 `window.g_ck`（并由 `GET /sn/auth/session` 返回）；写请求（及可开关的严格 REST 模式）必须带 `X-UserToken: <g_ck>` | `POST /oauth_token.do` (`grant_type=client_credentials`) 签发 `Authorization: Bearer <token>` | 1. 无 Cookie/Bearer → `401`<br>2. Cookie 写请求缺 `X-UserToken` → `403 CSRF_TOKEN_MISSING`<br>3. 请求人无 `approver_user` 角色审批 → `403 ACL_DENIED`<br>4. 严格模式下无 `rest_api_explorer`/表 ACL → `403` |
| **SailPoint IdentityIQ** | `POST /identityiq/auth/login` 下发 `JSESSIONID` (HttpOnly) + `XSRF-TOKEN`（JS 可读） | 原生 UI / `/identityiq/ui/rest/*` 写请求必须带 `X-XSRF-TOKEN` 且与 `XSRF-TOKEN` Cookie 匹配 | `POST /identityiq/oauth2/token` (`grant_type=client_credentials`) 签发 `Bearer` JWT（绑定 Proxy User 权限），另支持 Basic Auth | 1. **用浏览器 Cookie 调 `/identityiq/scim/v2/*` → 强制 `401`**（验证 Cookie 不通 SCIM）<br>2. UI 写请求缺 `X-XSRF-TOKEN` → `403`<br>3. 非指定审批人/工作组操作 WorkItem → `403` |
| **SailPoint ISC（可选模式）** | 仅原生 Request Center UI 使用 `isc_session` Cookie | UI 内部 BFF 使用 CSRF 头 | `POST /oauth/token` 签发 `Bearer`（区分用户态 Authorization Code 与机器态 Client Credentials） | 1. **用 UI Cookie 调 `/v3/*` 公开 API → 强制 `401`**<br>2. 普通用户查他人 Access Request → `403` |
| **Appian** | `POST /suite/auth/login` 下发 `JSESSIONID` (HttpOnly) + `__appianCsrfToken`（JS 可读） | 浏览器会话调用 `/suite/webapi/*` 或 UI 写操作必须带 `X-APPIAN-CSRF-TOKEN` | `Appian-API-Key: <key>`（绑定 Service Account）或 `POST /suite/oauth/token` 签发 `Bearer` | 1. **浏览器 Cookie 调 `POST /suite/deployment-management/v2/deployments` → `401`**（发布写操作仅限 API Key / OAuth 或原生 UI）<br>2. `GET .../deployments/{uuid}` 允许已登录且有部署权限的浏览器 Cookie<br>3. 开启 mTLS 开关时缺客户端证书头 → `403 MTLS_REQUIRED`<br>4. `Require review` 开启时发起人自审 → `403 SOD_VIOLATION` |

### 2. 多角色（Persona）切换机制（三套系统共用）

Harness 的模拟认证目前固定为单一用户 `alex.chen@corp.internal`。但 ServiceNow、SailPoint 和 Appian 的核心关卡都涉及**职责分离（Requester ≠ Approver / Reviewer）**与 **ACL 差异**。

建议在三个 Mock 门户的顶部栏统一提供一个 **Mock SSO Persona Switcher**（并配套 `POST /<prefix>/auth/login` 接收 `{ persona }` 参数）：

- **`requester`**（`alex.chen@corp.internal`）：普通迁移工程师。可提交申请、查看自己的单据；**无权**审批他人的 Change / WorkItem / Deployment。
- **`approver`**（`elena.vance@corp.internal`）：应用 Owner / CAB 审批人 / Appian Reviewer。可审批待办任务，查看分配给自己的记录。
- **`admin` / `service-account`**：仅用于后台 OAuth / API Key 模式或目标目录核验（如 AD/Entra 组查询）。
- **`expired`（会话过期模拟）**：一键清除或使当前 Session 失效，返回 `401` 或 `302 /sso/login`（用于测试 Factory 遇到 SSO 过期重定向时是否正确标记为「未知待核验」而非误判为无单据）。

---

## 三、模拟界面（Mock UI）与路由设计

遵循 Harness 的做法：在 `/mock-portals/<portal>` 保留入口 Tab（方便在 Sandbox 导航切换），同时支持**真实企业 URL 路径**并做重定向或直接渲染，让 URL 解析器与 Bookmarklet 在本地和生产使用同一套规则。

### 1. ServiceNow（升级现有 Mock）

- **真实路由仿真**：
  - `/sp?id=sc_cat_item&sys_id=<catalogSysId>&sysparm_variable_values=<json>` → 渲染 Catalog Item 表单（兼容现有 `/mock-portals/servicenow`）。
  - `/sp?id=ticket&table=sc_req_item&sys_id=<ritmSysId>` → 渲染 RITM 履约详情页（显示父 REQ、子 RITM、Fulfillment Task 状态）。
  - `/now/nav/ui/classic/params/target/change_request.do?sys_id=<chgSysId>` → 渲染独立 Change Request 详情页（显示 Change Model: `Standard` vs `Normal`、状态机 `New → Assess → Authorize → Scheduled → Implement → Review → Closed`、Approvers 列表与 Approval History）。
  - `/sp?id=approvals` → My Approvals 审批工作台（兼容 `/mock-portals/servicenow-approve`）。
- **页面级真实特征**：
  - 登录后自动在 `window.g_ck` 注入当前会话的 CSRF Token，供 Bookmarklet / 同源探测脚本按真实 ServiceNow 方式读取。
  - **拆分 Catalog（REQ/RITM）与 Change（CHG）**：
    - 提交 Onboarding Catalog Item → 生成 `REQ001xxxx` + 关联 `RITM001xxxx`（状态 `Pending Approval` / `Work in Progress` → 审批后进入 `Closed Complete`）。
    - 提交 Production Change → 生成 `CHG003xxxx`，区分 `Standard`（默认跳过 Assess/Authorize，直接进入 Scheduled）与 `Normal`（必须经 `approver` 角色审批）。
  - 顶部栏提供 **SSO Persona 切换** + **「严格 REST CSRF / ACL」开关**（一键测试缺 `X-UserToken` 或普通用户无表权限时的降级行为）。

### 2. SailPoint IdentityIQ（升级现有 Mock，预留 ISC 视图）

- **真实路由仿真**：
  - `/identityiq/accessRequest/accessRequest.jsf`（或 `/identityiq/request`）→ Manage User Access 表单（保留现有 Shadow DOM `sp-approver-field` 与购物车，兼容 `/mock-portals/sailpoint`）。
  - `/identityiq/manage/access/trackRequests.jsf` → **Track My Access Requests** 列表与详情（展示 `Access Request ID`、`Current Step`、`Completion Status`、`Execution Status`）。
  - `/identityiq/workitem/workItems.jsf` → Approvals / Work Items（兼容 `/mock-portals/sailpoint-approve`）。
  - `/identityiq/define/groups/accountGroups.jsf` → **Account Group 创建 / 目标目录视图**（区分「创建新组」与「给已有组加成员」，并可实时查看模拟 AD/Entra 目录里的组与成员关系是否真正生效）。
- **核心状态机仿真（解决「审批通过 ≠ 权限生效」）**：
  - 审批通过后，请求**不会立刻变成 Completed**，而是按真实 IIQ 语义流转：
    `Pending Approval` → `Approved` → `Completed Pending Verification` / `Verifying`（可配置轮询次数或手动点「Simulate Connector Sync」）→ `Committed`（此时模拟 AD/Entra 目录中真正写入组或成员关系）。
  - 支持模拟「审批通过但 Provisioning 失败（`Failed`）」场景，验证 Factory 不会仅凭 `Approved` 就放行下一步。

### 3. Appian（全新建设）

Appian 在仓库中尚无模拟页面，建议按研究文档的两条主路径，在一个统一的 `AppianMockPortal` 中提供 **Sites（业务审批）** 与 **Designer（应用部署）** 两个工作区：

- **真实路由仿真**：
  - `/mock-portals/appian` → 重定向至 `/suite/sites/migration-factory/page/requests`。
  - **路径 A — 业务请求与审批（Sites & Record Actions）**：
    - `/suite/sites/migration-factory/page/requests`：发起 Record Action 启动表单（模拟 SAIL 表单结构与验证规则）、查看业务记录列表与 Record Events 时间线。
    - `/suite/sites/migration-factory/page/tasks`：User Input Task 审批队列（支持 Accept / Approve / Reject，校验当前 Persona 是否为指定 Assignee/Group）。
  - **路径 B — 应用部署（Designer Compare & Deploy，最接近 Harness）**：
    - `/suite/design/deployments`：Compare and Deploy 视图。选择 Package 版本、制品摘要、目标环境（DEV / UAT / PROD），执行 Inspect（展示缺失依赖/测试结果），发起部署生成 `deploymentUuid`。
    - 当目标环境开启 `Require review`（如 PROD）时，状态停在 `PENDING_REVIEW`，必须切换为 `approver`（Reviewer）完成审核，若 `requester` 尝试自审则 UI 与 API 均返回职责分离拦截（`403 SOD_VIOLATION`）。
    - 支持模拟 **Record Sync Status**（部署完成后异步同步 Record Type）。
- **安全与凭据仿真开关**：
  - 顶部栏提供 Persona 切换、`Require review` 开关、`Web API mTLS` 开关（模拟证书缺失时的 `403`）。

---

## 四、模拟后端 API 架构（对标 `mockHarness.ts`）

在 `packages/server/src/` 下按平台拆分独立路由模块，并在 `packages/server/src/index.ts` 与 `vite.config.ts` 挂载真实路径前缀（同时保留 `/api/mock-portals/*` 兼容现有测试，内部可逐步复用同一份内存状态）：

| 模块文件 | 挂载路径（Server & Vite Proxy） | 核心仿真端点 |
| :--- | :--- | :--- |
| `packages/server/src/mockServiceNow.ts` | `/sn/auth/*`, `/oauth_token.do`, `/api/now/*`, `/api/sn_sc/*`, `/api/sn_chg_rest/*` | • `POST /sn/auth/login`、`GET /sn/auth/session`（下发 Cookie + `g_ck`）<br>• `POST /oauth_token.do`（OAuth2 Client Credentials）<br>• `GET /api/now/table/cmdb_ci`（CI 解析）<br>• `POST /api/sn_sc/servicecatalog/items/:sysId/order_now`（生成 REQ + RITM）<br>• `GET /api/now/table/sc_request` / `sc_req_item` / `sysapproval_approver`<br>• `POST /api/sn_chg_rest/change/standard/:templateId` & `GET /api/sn_chg_rest/change/:sysId`<br>• `PATCH /api/now/table/sysapproval_approver/:sysId`（审批决策）<br>• `GET /sn/mock-admin/state`、`POST /sn/mock-admin/reset`、`POST /sn/mock-admin/config` |
| `packages/server/src/mockSailPoint.ts` | `/identityiq/*`（可选 `/isc/*`） | • `POST /identityiq/auth/login`、`GET /identityiq/auth/session`（Cookie + `XSRF-TOKEN`）<br>• `POST /identityiq/oauth2/token`（OAuth2 Bearer，绑定 Proxy User）<br>• `GET/POST /identityiq/ui/rest/requestAccess/*`（原生 UI 内部接口，走 Cookie + XSRF）<br>• `GET /identityiq/ui/rest/accessRequests`（Track My Access Requests，含异步 Verifying 状态推进）<br>• `POST /identityiq/ui/rest/workItems/:id/decide`<br>• `GET/POST /identityiq/scim/v2/Users` & `/Entitlements` & `/LaunchedWorkflows`（**强制 Bearer/Basic，拒绝 Cookie**）<br>• `GET /identityiq/mock-admin/directory`（模拟 AD/Entra 目标目录真值）、`state`、`reset` |
| `packages/server/src/mockAppian.ts` | `/suite/*` | • `POST /suite/auth/login`、`GET /suite/auth/session`（`JSESSIONID` + `__appianCsrfToken`）<br>• `POST /suite/oauth/token`（OAuth2 Bearer）<br>• `GET/POST /suite/webapi/:endpoint`（支持浏览器 Cookie+CSRF、API Key、Bearer，以及可选 mTLS 校验）<br>• `POST /suite/deployment-management/v2/deployments`（**仅 API Key / Bearer**）<br>• `GET /suite/deployment-management/v2/deployments/:uuid`（支持浏览器 Cookie 或 API Key / Bearer）<br>• `POST /suite/design/api/deployments/:uuid/review`（原生 Designer 审核，强制 SoD）<br>• `GET /suite/mock-admin/state`、`POST /suite/mock-admin/reset`、`POST /suite/mock-admin/config` |

---

## 五、统一 Adapter 与凭据提取层（对标 `harnessAdapter.ts`）

沿用 Harness 的安全铁律（**绝不持久化、打印或回传 Cookie/Token 给 Factory 后端**），为三套系统分别抽象与 `HarnessGateway` 同构的传输层：

1. **ServiceNow (`packages/shared/serviceNowAdapter.ts` + `serviceNowAuth.ts`)**
   - `BrowserSameOriginServiceNowAdapter`：`credentials: 'include'` + 自动读取 `window.g_ck` 写入 `X-UserToken` + 写操作强制 Preview Confirm。
   - `CookieSessionServiceNowAdapter`（CLI 一次性回放）：解析 `JSESSIONID` + `glide_user_route` 与 `X-UserToken`。
   - `OAuthServiceNowAdapter`（后台只读/集成）：通过 `/oauth_token.do` 获取短期 Bearer Token。
2. **SailPoint (`packages/shared/sailPointAdapter.ts` + `sailPointAuth.ts`)**
   - `BrowserSameOriginIdentityIQAdapter`：`credentials: 'include'` + 自动读取 `XSRF-TOKEN` Cookie 写入 `X-XSRF-TOKEN`（仅面向 `/identityiq/ui/rest/*`）。
   - `OAuthScimSailPointAdapter`：走 `/identityiq/oauth2/token` 访问 `/identityiq/scim/v2/*`（或在 ISC 模式下走 `/oauth/token` + `/v3/*`）。
3. **Appian (`packages/shared/appianAdapter.ts` + `appianAuth.ts`)**
   - `BrowserSameOriginAppianAdapter`：`credentials: 'include'` + 读取 `__appianCsrfToken` 写入 `X-APPIAN-CSRF-TOKEN`（面向 `/suite/webapi/*` 及部署结果 `GET`）。
   - `ServiceAccountAppianAdapter`：通过 `Appian-API-Key` 或 OAuth Bearer 调用 Deployment API / Web API。

---

## 六、建议实施顺序与验证闭环

建议按风险收益从高到低分 3 个阶段实现，每个阶段都配套 `node:test` 自动化测试（对标 [mock-harness.test.ts](../packages/cli/tests/mock-harness.test.ts)）：

1. **阶段 1：ServiceNow 认证与真实 API 升级（最高优先级）**
   - 实现 `mockServiceNow.ts`（`JSESSIONID` + `g_ck`/`X-UserToken` + OAuth2 + REQ/RITM 与 CHG 分离 + Requester/Approver ACL）。
   - 升级 `ServiceNowMockForm` / `ServiceNowApproveForm` 支持 Persona 切换、自动 Cookie Bootstrap、注入 `window.g_ck`，并接入 `/sp` 与 `/now/nav/...` 路由。
   - 实现 `serviceNowAdapter.ts` 与 `mock-servicenow.test.ts`（覆盖 401、缺 `X-UserToken` 403、越权审批 403、REQ→RITM 履约回读）。
2. **阶段 2：SailPoint IdentityIQ 认证、SCIM 隔离与 Provisioning 状态机**
   - 实现 `mockSailPoint.ts`（区分 UI `JSESSIONID`+`X-XSRF-TOKEN` 与 SCIM OAuth2 Bearer，明确拒绝 Cookie 访问 SCIM；加入异步 `Verifying → Committed` 状态推进与模拟 AD/Entra 目录）。
   - 升级 `SailPointMockForm` / `SailPointApproveForm` 增加 Track My Access Requests 与目录生效视图。
   - 实现 `sailPointAdapter.ts` 与 `mock-sailpoint.test.ts`。
3. **阶段 3：Appian 全新模拟门户（Sites + Designer Compare & Deploy）**
   - 实现 `mockAppian.ts`（`JSESSIONID`+`__appianCsrfToken`、`Appian-API-Key`、OAuth2、mTLS 开关、Deploy `Require review` SoD 校验）。
   - 新建 `AppianMockPortal.tsx` 并接入 `MockPortalsPage` Tab 与 `/suite/*` 路由。
   - 实现 `appianAdapter.ts` 与 `mock-appian.test.ts`。
