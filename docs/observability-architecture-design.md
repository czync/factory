# AWS 多账号标准化可观测性与 AI 调查架构设计文档（v2.2 · AgentCore 深度集成版）

> **适用范围**：与 **Factory**（Onboarding & IaC 自动化平台）集成的多 AWS 账号迁云项目（共约 66 个应用，其中 **58 个不改造业务代码**，**8 个会进行应用改造**）。  
> **技术栈约束**：计算以 **AWS ECS** 为主；应用混跑 **Java / .NET / C++ 老旧应用**（平台侧掌控至 **Docker Base Image & Sidecar** 层）；数据库由 **Sybase 迁往 AWS RDS for Oracle**；日志对接企业现有 **Splunk**；告警终态仅进 **ServiceNow & Microsoft Teams**；**所有写操作 100% 由人执行**，AI Agent 严格纯只读。

---

## 1. 总体架构：Hub-and-Spoke（1 个中心观测账号 + N 个业务应用账号）

```mermaid
flowchart TB
    subgraph Factory["Factory (Onboarding & IaC 编排层)"]
        REG["设计态元数据<br/>业务域 / Git Repo / Owner<br/>Account ID / Teams / ServiceNow 组"]
        IAC["Golden TF Modules &<br/>Golden Base Docker Images<br/>(Java / .NET / C++)"]
    end

    subgraph Spoke["Spoke: 业务应用 AWS 账号 (每个应用独立账号，极薄)"]
        subgraph ECS["ECS Task (awsvpc)"]
            APP["业务容器 (Java / .NET / C++)<br/>OTel 自动插桩 + Pyroscope 剖析<br/>+ JFR / CoreDump 落盘共享卷"]
            OTEL["ADOT / OTel Collector Sidecar<br/>(指标/链路/日志分流 + Phase1 宽事件提取)"]
            DIAG["零特权现场保全 Sidecar<br/>(共享卷捕获 OOM/JFR/CoreDump → 提纯摘要)"]
        end
        RDS["RDS for Oracle (Database Insights Advanced)<br/>+ 迁移期 Sybase Exporter"]
        BIZ["业务运行态资源<br/>SQS/MQ & DLQ / StepFunctions / Batch<br/>S3 业务文件到达 / AppConfig / 状态聚合视图"]
        ROLE["基础只读跨账号 AssumeRole<br/>(Infra 元数据 + 业务态只读探针，零写/零敏感数据)"]
        OAM_L["CloudWatch OAM Link &<br/>EventBridge 告警转发"]
    end

    subgraph Hub["Hub: 中心观测与 AI 调查账号 (团队全权掌控)"]
        AMP["Amazon Managed Prometheus (AMP)<br/>指标 + Sloth SLO 燃烧率计算"]
        AMG["Amazon Managed Grafana (AMG)<br/>极简全局总览 & 视觉复核"]
        PYRO["Grafana Pyroscope (S3)<br/>多语言持续性能火焰图"]
        OAM_S["CloudWatch OAM Sink & X-Ray<br/>跨账号实时服务拓扑 & 运行态真相"]
        STORE["账号内只读诊断缓存<br/>S3 Error 日志旁路 (7天) / 现场摘要<br/>DynamoDB 变更账本"]
        KEEP["KeepHQ (ECS)<br/>跨账号多源告警去重与关联"]
        HOLMES["自研福尔摩斯只读调查 Agent<br/>(借鉴 HolmesGPT/IncidentFox 证伪剧本)"]
        MEM["Domain Memory (三层记忆)<br/>业务契约与术语 / 只读代码与 Diff / 复盘案例库"]
    end

    subgraph Corp["企业现有平台"]
        SPLUNK["现有 Splunk (HEC)<br/>100% 全量日志与合规审计"]
        GIT["企业只读 Git 代码仓"]
        TEAMS["Microsoft Teams<br/>(Workflows 卡片：结论 + 证据 + 人工决策)"]
        SNOW["ServiceNow<br/>(P1/P2 自动建单 + 根因证据回填)"]
    end

    IAC -.->|"Day 1 自动注入"| Spoke
    OTEL -->|"全量日志"| SPLUNK
    OTEL -->|"SigV4 RemoteWrite (内网)"| AMP
    OTEL -->|"Error 旁路 (7天)"| STORE
    APP -.->|"持续剖析 (内网)"| PYRO
    DIAG -->|"OOM/CoreDump 文本摘要"| STORE
    OAM_L -->|"跨账号 OAM / EventBridge"| OAM_S
    OAM_L -->|"CloudWatch Alarms"| KEEP
    AMP -->|"Sloth SLO 告警"| KEEP

    KEEP -->|"触发 60s 调查"| HOLMES
    REG -->|"设计态身份"| HOLMES
    HOLMES -->|"通路 B: 临时 AssumeRole<br/>Infra + 业务双轨深查"| ROLE
    ROLE -.-> ECS
    ROLE -.-> RDS
    ROLE -.-> BIZ
    HOLMES -->|"只读查指标/拓扑/火焰图/旁路日志"| AMP
    HOLMES --> OAM_S
    HOLMES --> PYRO
    HOLMES --> STORE
    HOLMES -->|"只读读代码与 Diff"| GIT
    HOLMES <--> MEM

    HOLMES -->|"证据报告 + 建议预案"| TEAMS
    HOLMES -->|"P1/P2 根因建单"| SNOW
```

---

## 2. Day 1 落地核心：多账号配合 + Terraform IaC + Docker Image 标准

这部分直接对接 **Factory Onboarding 流水线**，确保每一个新迁入的应用从 **Day 1** 起就自带完整可观测性与调查“手和眼”，无需事后补洞。

### 2.1 Hub ↔ Spoke 跨账号配合机制（“推”与“拉”两条通路）

| 通路方向 | 触发时机 | 承载内容 | 网络与安全机制 |
| :--- | :--- | :--- | :--- |
| **通路 A：数据上报（Spoke → Hub，“推”）** | 24×7 持续自动运行 | ① OTel Sidecar 推指标到中心 **AMP**、剖析数据到中心 **Pyroscope**；<br>② **CloudWatch OAM** 跨账号链接，中心直接汇总各账号 X-Ray 拓扑、ECS/ALB/RDS 指标与 Database Insights；<br>③ Error 级别日志旁路 & 崩溃现场摘要写入中心 S3；<br>④ 业务账号 CloudWatch Alarms 通过 EventBridge 转发至中心 KeepHQ；<br>⑤ 全量日志由业务账号直发公司现有 **Splunk HEC**。 | 全程走 AWS 内网（PrivateLink / Transit Gateway，不经公网）；中心 S3 与 AMP 按 AWS Organization ID / 业务账号白名单授权；全量日志不绕中心，避免重复带宽成本。 |
| **通路 B：按需深查（Hub → Spoke，“拉”）** | 告警触发调查 Agent 或人工排障时 | **两条内网只读通道并行**：<br>① **通路 B1（AWS 控制面）**：`sts:AssumeRole` 获取 15 分钟短期只读凭证，查 ECS/RDS/SQS/DLQ/StepFunctions/S3 元数据/CloudTrail；<br>② **通路 B2（应用运行面内省）**：经 **AWS VPC Lattice / PrivateLink（只读白名单）** 直接叩问活着的 ECS 进程内省端点（Java Actuator/JMX、8 个改造应用的 `/internal/diag/*`）。 | B1 仅信任中心调查 Agent Role + 强校验 `ExternalId`/OrgID；B2 仅放行 `GET` 白名单路径 + IAM SigV4/mTLS 鉴权；**物理零写权限、零业务明细表/敏感 S3 读取权限**。 |

### 2.2 Factory Onboarding 自动注入的 Terraform IaC 清单

将 Terraform 标准化模块拆为 **3 个积木**，由 Factory 在不同阶段自动编排：

1. **Hub 底座模块（`observability-hub`，中心账号部署一次）**
   - 供应：AMP Workspace、AMG Workspace、Pyroscope（S3 后端）、CloudWatch OAM Sink、中心 EventBridge Bus、KeepHQ（ECS + RDS PG + Secrets Manager）、Error 日志/现场摘要 S3（7 天生命周期自动过期）、DynamoDB 变更账本、福尔摩斯调查 Agent 服务与 Domain Memory 存储。
2. **Spoke 账号基线模块（`observability-spoke-baseline`，Factory Onboarding 新业务账号时自动执行一次）**
   - 供应：
     - **CloudWatch OAM Link**（挂载到中心账号 Sink）；
     - **EventBridge 跨账号转发规则**（将该账号 CloudWatch Alarm 状态变更推向中心账号）；
     - **基础只读跨账号 AssumeRole**（精确绑定通路 B 的 Infra + 业务态只读权限策略）；
     - **标准 OTel Collector 配置**（写入该账号 SSM Parameter Store，供本账号所有 ECS Sidecar 统一引用）；
     - **DB Exporter ECS Service**（针对该账号的 Sybase 或 RDS for Oracle 采集内部指标写入中心 AMP）。
3. **ECS 服务黄金模块（`ecs-service-observability`，Factory 生成每个服务 IaC 时强制嵌入）**
   - **标签 Schema 强校验**：强制校验 `service_name`、`domain`、`env`、`tier (p0/p1/p2)`、`owner_team`、`runtime_lang (java/dotnet/cpp)`、`db_engine (sybase/oracle/none)`，不合规直接阻断 CI/Plan。
   - **Task Definition 自动拼装**：自动挂载 **ADOT/OTel Sidecar**、**零特权现场保全 Sidecar** 及共享临时卷（`/var/diag`），并注入标准化环境变量（`OTEL_SERVICE_NAME`、`OTEL_RESOURCE_ATTRIBUTES`、跨账号 AMP/Pyroscope 端点）。
   - **Sloth SLO 规则自动注册**：CI 阶段将服务的 `slo.yaml` 编译为多窗口燃烧率告警，直接下发至中心账号 AMP。
   - **RDS for Oracle 强约束**：若关联 RDS，默认开启 **CloudWatch Database Insights (Advanced Mode)** 与基础兜底告警。
   - **变更账本钩子**：在 Harness/CI 部署末尾自动向中心账号 DynamoDB 写入结构化变更记录（服务名、版本/Commit、时间、发布人）。

### 2.3 三档黄金基础镜像规范（Golden Base Docker Images）

因为平台侧掌控至 **Docker Image** 层且业务代码暂不改动，Factory 按应用语言自动匹配 **3 套黄金基础镜像**，做到 Day 1 零代码接入：

| 镜像档位 | 内置核心组件（均在镜像与启动脚本层预置） | Day 1 零代码可获得的能力 | 现场保全 Sidecar 职责（零特权，共享 `/var/diag`） |
| :--- | :--- | :--- | :--- |
| **Tier 1：Java 基础镜像** | `opentelemetry-javaagent.jar` + `pyroscope-java.jar`（持续剖析）+ JFR 环形缓冲参数（`<1%` 开销）+ OOM 自动落盘钩子 + SQLcommenter 开关 | 全链路 Trace + 日志自动注入 `trace_id` + JDBC 慢 SQL 反向归属 + 代码行级 CPU/锁火焰图 + OOM/卡顿黑匣子 | 捕获共享卷中的 `.jfr` / OOM 快照，离线提炼纯文本摘要（Top 阻塞线程、锁链、Full GC 停顿）后上传中心 S3 |
| **Tier 2：.NET 基础镜像（Linux .NET 6/8+）** | OpenTelemetry .NET Auto-Instrumentation（CLR Profiler 环境变量注入）+ Pyroscope .NET / `dotnet-trace` & `dotnet-dump` 工具 | 自动 HTTP/ASP.NET/Oracle 驱动 Trace 与指标 + 托管运行时性能剖析 + 异常堆栈捕获 | 捕获托管 Dump / Trace，提纯线程栈与 GC 摘要上传中心 S3 *（注：Windows 老 .NET Framework 需单独走 EC2/Windows 容器分支）* |
| **Tier 3：C++ 老旧应用镜像** | 同 Task 轻量边界代理 Sidecar（如 Envoy / OTel 网络观测）+ Core Dump 重定向至共享临时卷 + 符号表/构建 Commit 标签 | 无侵入拿到进出流量 RED 黄金指标、TCP/HTTP 错误与拓扑；通过 DB 侧 `Program Name`/IP 映射锁定慢 SQL | 捕获共享卷 Core Dump（如 `SIGSEGV`），用 `gdb` 离线提取纯文本 **Backtrace 崩溃栈摘要**上传中心 S3，供 Agent 对照 C++ 只读代码定位崩溃行 |

### 2.4 Wide Events（业务宽事件）两阶段落地策略
- **Phase 1（Day 1，纯镜像 + OTel Collector 层实现，不改业务代码）**：
  - 自动从 **HTTP Header / URL 路径 / MQ 消息头** 提取既有业务标识（如 `X-Correlation-Id`、`X-Client-Id`、`X-Region`、队列名、路由类型），在 Collector 出口完成脱敏/哈希后提升为标准宽事件字段；
  - 对既有应用日志做轻量管道解析，提取 `batch_id`、`job_name`、`error_code` 并与 `trace_id` 合并。
- **Phase 2（后续应用内部演进计划）**：
  - 提供极简 1–2 行代码的内部规范，由业务线按优先级将协议层不可见的深层业务键（如 `product_type`、`book_id`、`upstream_feed`）注入当前 Span，补齐最后 30% 切片精度。

---

## 3. 核心升级：应用层与业务穿透（58 个零改造 + 8 个改造分级策略）与福尔摩斯 Agent

> **设计出发点**：66 个迁移应用中 **58 个（88%）不改业务代码，仅 8 个（12%）会做应用改造**；且生产事故中超过一半表现为 **“ECS 全绿、RDS 正常、基建无变更，但业务结果错了 / 卡住了 / 局部失败了”**。因此方案绝不依赖业务代码配合，必须先把 **80% 的业务破案能力全部做在应用代码以外**，再为 8 个改造应用叠加深度内省契约。

### 3.1 针对 58 个零改造应用：不改一行代码，从外部穿透“业务层”的 5 大面

即使完全不碰应用代码，任何业务行为必然穿过以下 **5 个平台可控的外部边界面**：

1. **流量边界面（Sidecar 协议级业务观测）——专破“HTTP 200 但业务失败”**：
   - 同 Task 轻量代理 Sidecar（Envoy / OTel 流量层）按脱敏规则提取响应体中的**业务状态码 / 错误字段**（如 JSON `errorCode` / `status=REJECTED`、SOAP `<faultcode>`、MQ Reject），抓出“HTTP 200 但业务拒绝率暴涨”；
   - 从既有 HTTP Header、URL 路径、MQ 消息头自动抽取业务维度，实现 **Phase 1 零代码 Wide Events**；同时无侵入观测下游三方依赖超时与静默重试风暴。
2. **数据库上帝视角（Oracle / Sybase 侧反推业务真相）**：
   - **捕捉业务级 DB 报错**：直接从 Oracle/Sybase 侧抓取 `ORA-00001`（主键重复）、`ORA-01400`（上游空值写入非空列）、`ORA-02291`（缺失主数据外键）等 100% 属于业务数据/逻辑的问题；
   - **SQL 行为突变检测**：监测核心业务 SQL 的调用次数骤降（上游断流）或返回行数暴增（批处理范围失控）；
   - **DB 侧只读状态聚合视图（零改应用代码）**：由 DBA 在库内建极简只读汇总视图（仅暴露 `status`、`error_code`、`count(*)`、`oldest_stuck_time`，零明细暴露），让 Agent 一眼看出是否大批业务卡在 `PENDING/FAILED`。
3. **运行时“灰盒”无侵入探针（靠 Docker Base Image 往里看一层）**：
   - **Java**：通过 `opentelemetry-javaagent` 外部环境变量配置，不改源码即可对核心业务类/方法自动打 Span；同时经 JMX 捞出内部线程池队列积压、本地缓存命中率、连接池等待数；
   - **.NET**：通过 OTel .NET 自动插桩 + EventCounters 观测托管线程池饥饿与异常率；
   - **C++**：Core Dump 共享卷 + `gdb` 离线 Backtrace 摘要 + 进程打开句柄/Socket 状态，结合只读 C++ 代码仓直接指认崩溃行。
4. **日志“暗异常”聚类与文件/批处理边界**：
   - **新日志模板突增检测**：很多老系统把业务失败打成 `INFO` 而非 `ERROR`；在采集管道/中心旁路层对日志做轻量模板聚类，捕捉**“过去 7 天从未出现、突然冒出数百次的新日志模式”**作为业务异常信号；
   - **文件/批处理与队列状态（通路 B1）**：只读检查 SQS/MQ 堆积与脱敏 DLQ 头、Step Functions/Batch 失败节点、S3 业务 Landing Bucket 文件到达元数据（晚到/缺失/0 字节，绝不读敏感内容）、AppConfig/非敏感业务配置变更历史。
5. **业务节奏基线与静默停摆检测（Silent Failure）**：
   - 对核心入口、核心 SQL、核心队列建立**同周期业务吞吐基线**（如交易日同窗口正常 5,000 笔突降为 0），专门捕获“全绿零报错、但业务静默停摆”的隐蔽故障。

### 3.2 针对 8 个改造应用：叠加通路 B2「应用层只读诊断契约」

在 5 大外部穿透面之上，这 8 个核心改造应用通过跨账号 **AWS VPC Lattice / PrivateLink（只读白名单 + IAM SigV4/mTLS）** 暴露极薄、强脱敏的内网诊断面（`/internal/diag/*`）与 Phase 2 深度 Wide Events：
1. **业务运行时快照（`business-state`）**：内部业务队列积压量、本地缓存最后刷新时间与版本、下游熔断器（Circuit Breaker）开关状态、日切/批处理当前阶段。
2. **内存生效配置快照（`effective-config`）**：进程内存里真正生效的非敏感业务参数、特性开关、规则版本（秒查多实例配置漂移或热加载失败）。
3. **按业务键反查状态轨迹（`trace-by-key`）**：输入脱敏批次号/订单号，返回应用内状态机流转轨迹与最后失败原因。
4. **业务拒绝分布摘要（`rejection-summary`）**：区分正常业务风控拦截与异常系统拒绝。
*(注：部分自带 Spring Boot Actuator / JMX 的未改造 Java 应用，也可在 Phase 1 经由通路 B2 只读白名单享受类似内省能力。)*

### 3.3 部署形态：作为 AWS Bedrock AgentCore 第 3 个独立 Runtime（`factory-incident-investigator`）

不另起孤立 ECS 服务，直接复用仓库既有的 `cloud/agentcore/` 架构（见 [agentcore-runtime-design.md](./agentcore-runtime-design.md)），将福尔摩斯调查 Agent 作为 **AgentCore Runtime #3** 纳入统一受管执行层：

| AgentCore 组件 | 在调查体系中的职责 | 替代的自研复杂度 |
| :--- | :--- | :--- |
| **AgentCore Runtime**（ARM64 MicroVM · VPC Mode） | 每次事故按 `inc-<service>-<fingerprint>` 生成确定性 `runtimeSessionId`，独占一个隔离 MicroVM 沙箱（实现 `0.0.0.0:8080` `GET /ping` + `POST /invocations`）。MicroVM 本地临时盘天然承载**超大日志落盘（Spill-to-Disk）**与**只读 `git clone`**。 | 省去自建沙箱隔离与并发回收逻辑 |
| **Dispatcher（`factory-server` / 轻量网关）** | 禁止 KeepHQ Webhook 裸调 Runtime；Dispatcher 验签去重后立即返回 `202 Accepted`，后台异步 `InvokeAgentRuntime`，并将最终 JSON 报告回调 KeepHQ 发 Teams / ServiceNow。 | 防止 Webhook 超时与重复触发风暴 |
| **AgentCore Gateway + Cedar Policy** | 新增独立策略 **`incident-investigator.cedar`**（对标现有 `pr-reviewer.cedar`），在网关层物理封死所有非只读/写操作与越权跨账号访问；并复用 `factory-server` 现有只读 `/mcp`（查 CodeGraph 爆炸半径、OpenWiki 与共享 Sybase/Oracle 表锁）。 | 基础设施级硬护栏 + 凭证永不进沙箱 |
| **AgentCore Memory** | **Short-Term Memory**：保存当前事故 Session 的多轮 Tool-Calling 轨迹，支持工程师在 Teams 中追问续聊；<br>**Long-Term Memory**：按 `/obs/domain-memory/{domain}/{service}` 命名空间持久化**业务契约 + 人工确认的历史 Postmortem 复盘案例**，原生语义召回。 | 无需自建与运维独立向量数据库 |

### 3.4 开源源码深度拆解（HolmesGPT / IncidentFox / KeepHQ）与核心推理内核

在直接拉取并研读 **`robusta-dev/holmesgpt`**、**`incidentfox/incidentfox`**、**`keephq/keep`** 源码后，提炼出 6 项必须内置到 `factory-incident-investigator` 的生产级核心机制（彻底告别简单 `if/else` 规则引擎）：

1. **Progressive Skills + 纯参数 CLI 脚本优先于 MCP（取经自 IncidentFox `sre-agent`）**：
   - IncidentFox 在经历多套 SDK 演进后，放弃了重型 MCP 封装，改为 **“每场调查独占沙箱 + 渐进式 Skills（元数据仅 ~100 tokens，命中后再加载完整排查指令）+ 纯参数 CLI 脚本”**。
   - **落地方式**：在 AgentCore MicroVM 内置只读诊断 CLI 与 Skill 目录（覆盖通路 B1/B2、AMP、RDS Insights、S3 旁路日志、只读 Git），**即使企业外部系统不开放 MCP，Agent 依然拥有完整的手和眼**。
2. **动态 `ToolCallingLLM` 多轮 ReAct 循环 + `max_steps` 预算护栏（取经自 HolmesGPT `tool_calling_llm.py`）**：
   - 由 Bedrock Converse 驱动动态多轮工具调用（支持单轮并发调用多个独立只读工具），根据上一轮真实返回线索自主决定下一步（例如先在 Oracle 看到 `ORA-01400` → 再去 Git 读具体行号 → 再核对上游 S3 到达时间），同时设置硬性 `max_steps`（默认 20 步）防死循环烧 Token。
3. **只读重复调用熔断（取经自 HolmesGPT `safeguards.py`）**：
   - 因为调查 Agent 严格只读，引擎在运行期拦截同一 Session 内完全相同的 `(tool_name, params)` 重复调用，直接返回提示逼迫模型换工具或调整查询参数。
4. **超大工具输出「Spill-to-Disk 落盘 + 指针精读」+ 历史压缩（取经自 HolmesGPT `tool_context_window_limiter.py` & `input_context_window_limiter.py`）**：
   - 单次日志/SQL/JFR 摘要超 Token 阈值时，自动落盘到 MicroVM 本地 `tool_results_dir`，仅把轻量预览 + 文件路径返回给 LLM，让模型按需只读 `grep/slice` 关键行；
   - 多轮调查逼近上下文窗口时触发 `compact_if_necessary`，压缩早期已排除假设的冗长输出，保留核心定位符（`TraceID`、`SQL_ID`、`Commit SHA`）。
5. **多账号防串数护栏 + 4 桶影响面纪律（取经自 HolmesGPT `generic_ask.jinja2`）**：
   - **多账号核验**：任何外部查询结果必须核对自身的 `account_id` / `env` / `service_name` 标签，严禁把 A 账号的异常静默归因给 B 账号；
   - **4 桶爆炸半径**：报告中提及的每个实体必须显式归入 4 类——① **Affected**（必须引用该实体自身的报错/事件 Token）、② **Checked, healthy**（已查且健康，明确列出作为排除证据）、③ **Changed during window for another reason**（时间巧合≠因果，如例行发版/定时任务）、④ **Not checked**（严禁靠推理外推未检查的下游影响）。
6. **铁律红线**：
   - **反幻觉（Zod 强校验）**：高置信度结论必须至少绑定 1 条原始定位证据且至少 1 条假设被证伪/确认；否则强制降级为 `medium`/`low` 并列出待人工核实项。
   - **写操作 100% 由人执行**：Agent 输出经 Dispatcher 回调 KeepHQ，直达 **Microsoft Teams（Workflows 卡片）** 与 **ServiceNow（P1/P2 自动建单并回填证据）**，绝不触碰任何写接口。

---

## 4. 分阶段落地路线图（先跑通 Day-1 闭环，再叠高阶破案）

| 阶段 | 核心交付物 | 实证验收标准 |
| :--- | :--- | :--- |
| **M1：Hub 底座 + 单 Spoke 打通** | 部署 Hub（AMP/AMG/OAM Sink/KeepHQ/中心 S3/变更账本）+ 1 个试点业务账号 Spoke Baseline（OAM Link + 只读 AssumeRole + EventBridge） | 跨账号成功汇聚指标/拓扑/告警；模拟告警经 KeepHQ 去重后打通 **Teams 卡片** 与 **ServiceNow 测试单**。 |
| **M2：Factory Day-1 集成（IaC + 3 档镜像）** | 将 `observability-spoke-baseline`、`ecs-service-observability` 与 Java/.NET/C++ 黄金基础镜像、Sloth CI 门禁嵌入 Factory Onboarding | 通过 Factory 新建/迁入 1 个试点服务，0 手工配置即具备：Splunk 带 `trace_id` 日志、AMP 指标、Pyroscope 火焰图、OOM/CoreDump 摘要落盘、Sloth 告警。 |
| **M3：AgentCore Runtime #3 上线（福尔摩斯 MVP）** | 在 `cloud/agentcore/` 上线 `factory-incident-investigator` + `incident-investigator.cedar`，实现 Bedrock Converse 多轮 `ToolCallingLLM`、Spill-to-Disk、重复调用熔断、Progressive Skills + 5 大外部穿透面只读 CLI | 分别注入 1 个 Infra 故障（RDS 锁阻塞/OOM）和 1 个业务故障（DLQ 毒丸/HTTP 200 拒绝/`ORA-01400` + 只读代码定位），Agent 在 MicroVM 内 60 秒出具带 4 桶影响面与证据链的初诊报告。 |
| **M4：Sybase→Oracle 验收 & AgentCore Memory 闭环** | 接通 AgentCore Long-Term Memory（Domain Memory 复盘案例自动回流）+ Teams 追问续聊（Short-Term Memory）+ Sybase/Oracle 同口径迁移对比验收模式 | 切库灰度期由 Agent 自动出具“Sybase vs RDS Oracle”性能实证对比报告；团队复盘案例持续反哺调查准确率。 |

---

## 5. 设计审查意见（2026-12-09）

依据是 [AI DevOps 设计研究总结](./ai-devops-design-summary.md)。本节是对 v2.2 的修改建议，还没有改第 3、4 节的原文。整体方向保持：调查 Agent 只读，身份与人分开，短时凭证，Cedar 在推理之外，告警先由 Sloth 和 KeepHQ 决定再叫模型。

1. **调查 Agent 单独过发布门。** M3 的两条注入故障和 60 秒报告留下做演示。发布标准改成一份固定黄金集，每条跑多次。硬约束失败就不能发，不能被叙述质量抵消。硬约束至少包括：账号或服务张冠李戴、把未查写成已排除、报告里出现业务明细、工具参数越出本次事故的账号和时间窗。人在 Teams 里接受、改写或拒绝结构化结论时留下黄金标签。每晚用最近的事故重放。
2. **高置信度按事实字段，不按证据条数。** 当前 `engine.ts` 在已确认假设且证据不少于 2 条时标 `high`。两条摘录可以同时成立，根因仍然是错的。高置信度要求 `account_id`、`service_name` 和定位符（TraceID、SQL_ID、commit、日志模板 ID）属于本次事故，并且至少一条假设是用真正查过的面排除的。条数只作为能否出报告的下限。
3. **未查保持未查。** 3.4 的第 4 桶是 Not checked。实现里四条假设只有 confirmed 和 eliminated；变更账本不可用时仍会写成已排除。没扫到的面保持未查，禁止外推下游。这条进发布硬约束。
4. **告警正文、日志、DLQ、JFR 文本和代码注释是不可信自然语言。** 系统提示锁定。每次工具调用由 Cedar 核对一份签名范围：事故 ID、账号、服务、时间窗、目的仅为调查。CLI 参数用数组传递，不把遥测拼进 shell。`gdb`、日志切片和 SQL 文本都走固定参数。
5. **只读挡得住生产变更，挡不住报告外带。** Teams 卡片和 ServiceNow 工单用确定性模板填账号、服务、严重级、定位符和 4 桶。模型叙述标成未核验，不作为批准理由。`routeServiceNow` 继续由告警标签决定，不由模型给自己标的置信度决定。打开报告不触发建单以外的调用。
6. **告警分带，而不是每条去重告警都做满调查。** 燃烧率和静默归零走完整调查。新日志模板先出确定性信号。低严重级只记录。60 秒只承诺第一份结构化包。Oracle、Git 和 JFR 串起来超过预算时，交出未查清单，不用未查去填已排除。
7. **轨迹留在沙箱外，并且只追加。** MicroVM 本地盘会消失。身份、委托范围、每次工具调用、假设和证伪写入调查 Agent 不能改的账本。每份报告带上调查 Agent 的版本（提示词、技能、模型）。应用侧继续用现有 OTel。调查轨迹单独采集，提示词和工具原文默认不落。GenAI 语义约定仍在 Development，不钉死实验字段。
8. **长期记忆只收人确认过的结构化复盘。** 禁止把本次报告自动写回 Domain Memory。召回结果带来源和确认标记，当作资料。未确认条目过期。高影响记忆要来源分和人核标记两道门才浮上来。命名空间继续按 `domain/service` 隔离。
9. **一次调查默认一个账号、一个服务。** 扩到依赖只沿拓扑走一跳，由策略允许。跨账号结果必须带 `account_id`。标签对不上就丢弃，不进证据列表。
10. **检测器产出信号，模型只解释越带之后的信号。** 新日志模板、同周期吞吐归零、SQL 次数突变放在 Collector 或规则里，先于调查 Agent。变更账本在报告里是必填段，放进「窗口内另有变更」桶。
11. **`/internal/diag/*` 按工具合同来写。** 少数端点、白名单、分页，错误信息能指导下一次调用。`trace-by-key` 即使脱敏也是高风险只读，返回值做模式校验，超限截断。技能文件保持建议性。必须成立的限制留在 Cedar 和 hook 里。
12. **调查 Runtime 继续与写代码、写知识库的 Runtime 分开角色。** 提示词、技能和 runbook 与代码一起版本化，配置一变就跑黄金集。调查 Runtime 不拿能改 SLO、改镜像或改 Cedar 的权限。
