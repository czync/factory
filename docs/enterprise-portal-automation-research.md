# ServiceNow、SailPoint 与 Appian 的凭据、浏览器自动化与取证

本次沿用 [Harness 已实现的方式](harness-browser-automation-and-verification.md)：Factory 准备参数，已登录的本机浏览器完成页面定位、预填和核对，操作者使用原生按钮提交，有权限的审批人在原系统决策，Factory 回读真实单据和下游结果。三套系统的厂商能力取自官方文档，企业租户的页面、会话鉴权、字段、流程以及访问权限待实测。

## Credentials 决策

以 Harness 的实测基线为比较对象：人先走公司 SSO，目标页面的同源请求由浏览器自动携带会话 Cookie，Factory 只接收最小化的业务结果。对以下每个 API，分别确认浏览器会话支持、原用户的记录权限、以及后台调用时的机器身份要求。

| 平台 | 已登录浏览器能否直接用 | Factory 后台调用 |
| --- | --- | --- |
| **ServiceNow** | 官方 REST 支持绑定现有 Cookie 会话，是最适合先复测 Harness 同源路径的一家。官方开发示例还使用会话级 `X-UserToken`，实际接口是否需要该头、普通用户有无 REST ACL 均须实测。原生页面操作可沿用当前用户会话。 | 申请企业允用的 REST 集成身份，例如 OAuth 客户端及相应 API、表和字段权限。[REST 鉴权与 ACL](https://www.servicenow.com/docs/r/api-reference/rest-api-explorer/c_RESTAPI.html) · [会话 token 示例](https://developer.servicenow.com/blog.do?p=%2Fpost%2Fdebugging-inbound-rest-calls-and-the-business-rules%2Facls-that-impact-them%2F) |
| **SailPoint IdentityIQ** | 原生 Lifecycle Manager 可以使用已登录会话。官方资料尚未确认同一 Cookie 可直接鉴权所需的 API。当前仓库的 `/identityiq/request` 只作为核实产品线的线索。 | 官方支持 OAuth 2.0 Client Credentials，通过有指定 capabilities 的 proxy user 授权。确认目标版本和具体 API 覆盖后再申请。[IdentityIQ API Authentication](https://documentation.sailpoint.com/identityiq/9.0/help/system_configuration/identityiq_global_settings/api_authentication.html) |
| **SailPoint Identity Security Cloud** | 原生 Request Center 可以使用已登录会话。公开 API 在独立 API 域，官方接口鉴权使用 OAuth bearer。需要以用户身份做正式 API 集成时，可走已注册客户端的 Authorization Code 流程。 | 无人值守可使用已批准的 OAuth Client Credentials，按端点权限配置。验证是否能看其他人提交的记录。[ISC 鉴权与 grant 类型](https://developer.sailpoint.com/docs/api/authentication/) |
| **Appian 业务 Web API** | 官方明确支持浏览器发起的会话鉴权，可由 Appian 登录或 SAML SSO 建立会话。应用团队须已有或配置相应的 Web API 对象，并向当前用户授权。若环境启用了 Web API mTLS，浏览器还需相应客户端证书。 | 服务间调用可申请与 service account 绑定的 API key 或 OAuth Client Credentials，并配置 Web API 对象权限。[Appian Web API Authentication](https://docs.appian.com/suite/help/26.10/Web_API_Authentication.html#session-based-authentication) |
| **Appian Deployment API** | 官方明确允许有应用部署详情权限的用户，在已登录浏览器直接打开 GET 结果 URL。同源脚本 `fetch` 仍需验证。部署操作可以走原生 Designer 会话和审核。 | 程序调用使用服务账号 API key 或 OAuth token，按环境分别配置。[Deployment API Authentication](https://docs.appian.com/suite/help/26.10/Deployment_Rest_API.html#authentication) |

首轮凭据验证由普通业务用户在已登录的非生产实例内完成。选一个自己有权查看的已知记录，先确认原生页能读，再验证官方 GET 返回的是目标业务数据。仅记录 endpoint、鉴权方式、HTTP 状态、响应类型和记录匹配结论。遇到登录页或跳转时复核会话，遇到拒绝访问时由实例管理员核对 API 策略和 ACL。优先验证 ServiceNow 的会话 REST，再验证 Appian 已配置的 Web API 或部署 GET。SailPoint 默认走原生页面，有后台 API 需求再按产品线申请身份。Cookie、会话 token 和客户端密钥不进入 Factory、日志或仓库。

## 落地路径

| 系统 | 从哪里开始 | 取什么证据 | 用什么条件推进 |
| --- | --- | --- | --- |
| ServiceNow | 先选一个真实 onboarding Catalog Item，生产 Change 单独验证 | REQ 和子项 RITM，或 CHG，分别记录稳定 ID、状态与链接 | 目录项按履约结果推进，生产切换按企业 Change 授权和对应 Harness 发布证据推进 |
| SailPoint | 按 IdentityIQ 作为首选验证假设，先辨认是创建新组还是为现有组授予成员权限 | Access Request ID、审批步骤、provisioning 状态、目标组或成员关系 | 依据目标组或成员关系实际生效 |
| Appian | 业务请求选 Sites 或 Record Action 与原生 Task，应用发布选 Compare and Deploy | 业务记录、流程实例和任务，或 deployment UUID、包版本及环境 | 业务按终态和结果字段推进，应用发布按部署结果及目标环境验证推进 |

## ServiceNow

### 目录项与生产变更

- **Onboarding 目录项**。现有 [ServiceNow 深链生成器](../packages/shared/serviceNow.ts) 使用官方 Zurich 文档描述的 `/sp?id=sc_cat_item&sys_id=...` 和 `sysparm_variable_values`。该能力可在实例或 widget 层关闭。引用型变量要求真实 `sys_id`，所以若 `cmdb_ci` 是引用字段，现有的 Factory `appId` 需要先解析成 CI 记录 ID。提交后按父级 REQ 找到目标 RITM，读取子项状态和适用的履约任务。官方 `order_now` 示例返回 REQ 编号及 ID。若实际入口是 Record Producer，则以它生成的目标记录作为回执。试点以原生提交为写入路径，API 用于有授权的回读验证。[目录变量预填](https://www.servicenow.com/docs/r/zurich/servicenow-platform/service-catalog/prefill-variable-values-catalog-item-form.html) · [请求履约](https://www.servicenow.com/docs/r/servicenow-platform/service-catalog/request-fulfillment.html) · [Service Catalog API](https://www.servicenow.com/docs/r/api-reference/rest-apis/c_ServiceCatalogAPI.html)
- **生产 Change**。现有 [bookmarklet](../src/lib/zeroCdpBookmarklets.ts) 把 ServiceNow 入口标为 Standard Change，但生成的是上述 Catalog Item URL。先确认它实际生成 REQ/RITM 还是 CHG，以及生产流程使用的 change model。厂商提供单独的 Change Management API，可按标准模板创建或用 normal 路径创建，并按 `sys_id` 查询。原厂 Standard Change 预授权，默认跳过 Assess 与 Authorize。实际需要独立授权的生产变更，应读取企业所用模型和对应的审批记录。Factory 关联 CHG、CI、环境、批准窗口、审批状态及 Harness 的 `release_evidence_id`，按切换关卡需要校验授权与实际发布结果。[Change Management API](https://www.servicenow.com/docs/r/api-reference/rest-apis/change-management-api.html) · [Change 状态模型](https://www.servicenow.com/docs/r/zurich/it-service-management/change-management/c_ChangeStateModel.html)
- **会话与审批回读**。官方 REST 文档明确支持绑定已有会话，并按 REST ACL 和记录权限校验。ServiceNow 的官方开发示例使用 `X-UserToken`。在同源页面测试正式只读 API 时，用普通请求人和审批人分别验证 Cookie、会话请求头和读权限。也可以从原生记录、Approvers 和 Approval history 回读当前身份可见字段。若切换关卡要求独立人工决策，使用实际决策人和时间核验。[REST API 会话与 ACL](https://www.servicenow.com/docs/r/api-reference/rest-api-explorer/c_RESTAPI.html) · [ServiceNow 开发者示例](https://developer.servicenow.com/blog.do?p=%2Fpost%2Fdebugging-inbound-rest-calls-and-the-business-rules%2Facls-that-impact-them%2F) · [处理 Change Request](https://www.servicenow.com/docs/r/it-service-management/change-management/t_ProcessAChangeRequest.html)

## SailPoint

- **先确定产品和操作类型**。现有 [SailPoint bookmarklet](../src/lib/zeroCdpBookmarklets.ts) 指向 `/identityiq/request`，[迁云设计](high-level-design.md) 里还涉及批量建权限组。IdentityIQ 是优先核实对象，真实版本和 QuickLink 仍待确认。申请已有 role 或 entitlement、创建目录中的实际组、将组发布为可申请项是不同操作。IdentityIQ 的账号组 provisioning 取决于 Lifecycle Manager 配置和 connector。试点先记录目标目录、组标识、预期操作及实际表单入口。[IdentityIQ Lifecycle Manager](https://documentation.sailpoint.com/identityiq/9.0/help/lifecycle_manager/lifecyc_manager_compo.html) · [IdentityIQ Entitlement Catalog](https://documentation.sailpoint.com/identityiq/9.0/help/application_management/entitlement_catalog.html) · [Entra connector 权限](https://documentation.sailpoint.com/connectors/identityiq/microsoft/entra_id/help/integrating_entra_id/administrator_permission.html)
- **IdentityIQ 浏览器闭环**。按真实 QuickLink 预填并由请求人提交，由分配到的用户或工作组处理原生审批。回读 Track My Access Requests 中的 Access Request ID、Current Step、Completion Status 和 Execution Status。对 `Approved`、`Completed Pending Verification` 或 `Verifying` 保持等待。需要解锁依赖的请求，按具体操作核对目标目录中组已创建或账号成员关系已生效。IdentityIQ SCIM 是另有鉴权与实体范围的接口，企业是否开放以及能否覆盖该流程须单独确认。[IdentityIQ 请求追踪](https://documentation.sailpoint.com/identityiq/9.0/help/lifecycle_manager/lifecyc_manager_compo.html) · [IdentityIQ 审批入口](https://documentation.sailpoint.com/identityiq_84/help/gettingstarted/quicklink_menu_.html) · [IdentityIQ SCIM API](https://developer.sailpoint.com/docs/api/iiq/identityiq-scim-rest-api)
- **若企业用 Identity Security Cloud（ISC）**。优先走 Request Center → My Requests → 独立 Approvals，并核对租户的实际审批配置。官方 API 的提交是异步受理，状态读取受请求身份和角色约束。可用请求 ID 关联审批与账户 provisioning 结果，并在目标侧验证生效。ISC 的公开 API 使用 OAuth bearer，浏览器登录会话能否访问所需接口仍是独立的验证项。[Request Center](https://documentation.sailpoint.com/saas/user-help/requests/request_center.html) · [My Requests](https://documentation.sailpoint.com/saas/user-help/requests/tracking_access.html) · [Approvals](https://documentation.sailpoint.com/saas/user-help/approvals/reviewing_access.html) · [Access Requests API](https://developer.sailpoint.com/docs/tools/sdk/go/accessrequests/methods/access-requests/) · [API 鉴权](https://developer.sailpoint.com/docs/api/authentication/)

## Appian

仓库暂无 Appian 表单或产品流程映射。按待接入的业务对象选以下一条，分别验证。

- **业务请求和审批**。在 Appian Site 或 Record Action 的启动表单中预填，发起人使用原生操作提交 Process Model，由指定人或群组在 User Input Task 中完成审批。Factory 从记录详情、任务报告和配置后的 Record Events 回读业务记录 ID、可见的流程实例 ID、任务 ID、决策和业务最终状态。应用团队可以配置 `/suite/webapi/<endpoint>` 开放最小只读状态，或通过 `a!startProcess()` 提供正式发起接口。Appian 文档支持浏览器会话调用这些 Web API 对象。实际 API 权限和写请求条件仍须验证。[Appian Sites](https://docs.appian.com/suite/help/26.10/Sites.html) · [任务报告与链接](https://docs.appian.com/suite/help/26.10/recipe-display-a-users-tasks-in-a-grid-with-task-links.html) · [Record Events](https://docs.appian.com/suite/help/26.10/record-events.html) · [Start Process](https://docs.appian.com/suite/help/26.10/Start_Process_Smart_Service.html) · [Web API 鉴权](https://docs.appian.com/suite/help/26.10/Web_API_Authentication.html#session-based-authentication)
- **应用部署**。使用 Appian Designer 的 Compare and Deploy 检查 package、目标环境、测试及缺失依赖。目标环境可配置 `Require review`，并要求请求人与审核人分离。授权用户可以在 Deploy 视图回读详情，也可在已登录的浏览器直接打开官方部署 API 的 GET 结果 URL。同源脚本 fetch 须实测。程序化集成使用服务账号 API key 或 OAuth 凭证。Factory 关联包版本或批准的制品摘要、目标环境、deployment UUID 和部署结果。若发布涉及 Record Type 同步，另查 Record Sync Status。[部署检查](https://docs.appian.com/suite/help/26.10/inspect-deployment.html) · [Deploy 视图](https://docs.appian.com/suite/help/26.10/deployments-view.html) · [Deployment REST API](https://docs.appian.com/suite/help/26.10/Deployment_Rest_API.html#authentication) · [Get Deployment Results](https://docs.appian.com/suite/help/26.10/Get_Deployment_Results_API.html)

## 第一轮验证与 Factory 接缝

1. **先从真实历史记录做只读验证**。每条选一条已完成和一条待审批或失败记录，确认详情深链、系统 ID、请求人和审批人各自可见的字段，以及能证明履约的结果。只采集字段映射、状态和脱敏样例。
2. **再验证一次非生产原生提交**。复用现有 [预填运行时](../packages/shared/zeroCdpFormRuntime.ts)，核对显示值与实际选中的参考对象。人工提交后，从确认页或原生列表取得正式 ID，重新打开详情验证请求内容。审批由分配到的人在原系统完成，随后再次回读。
3. **分开记录提交、审批与履约**。Factory 持久化来源系统与实例、对象类型、原生 ID、可回访链接、原始状态、读取时间及可见的决策和履约证据。读取受限、会话过期与查询无结果保留为未知待核验。现有 CLI 的 `cdp-autofill:...` 表示表单预填并回读成功，只能记录为准备完成。[现有 CDP 行为](../packages/cli/src/lib/cdp.ts)
4. **按真实单据去重**。先在 Factory 记录操作意图，并使用企业表单允许的关联字段。提交超时或页面跳转异常时，先按关联标识核对本次意图是否已创建单据，结果不明确时暂停重提。后续如需后台轮询，使用单独获批的只读集成。浏览器会话凭据留在原页面上下文。[Factory 操作意图设计](high-level-design.md)
5. **实施顺序**。先用一张 ServiceNow onboarding RITM 补齐通用的回执和证据回写，再用 SailPoint 的真实组或成员关系验证履约条件。Appian 等企业确认要接的是业务动作还是应用发布，再选相应的原生流程做同样的闭环。
