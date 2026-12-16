# Migration Factory (`factory`)

> **实施状态**：本文档描述的是**目标架构**。当前仓库仍保留旧版实现，默认 Dry-Run、Jira 同步、凭据边界收紧、原生提交回执捕获、方式 A 目标态探针与可信 CI 接管尚未完成迁移与验收。运行现有 CLI 前必须核对实际命令行为，任何涉及外部执行的操作必须人工确认。

**Migration Factory** 是面向受监管企业迁云项目（约 58 个 As-Is / 78 个总应用）的**迁云工程体系（Migration Engineering System）**，以多系统联邦方式围绕 **Knowledge、Patterns、Execution、Assurance、Learning** 五大工程能力组合交付，目标不是搭建重型中心平台，而是持续降低边际人工投入，使后续应用比第一个应用更容易迁移。

完整架构与工程搭建详细设计请查阅：**[Migration Engineering System：核心架构与工程搭建详细设计](docs/factory-architecture.md)**。

---

## 核心目标设计原则

1. **多系统联邦，不造重型单平台**：
   - **Jira** 是应用台账、波次、负责人、阻塞与 Day-2 签收的**唯一业务真相源**（审批效力与状态以各原生企业系统为最终权威）；
   - **Protected Git + TFE + Harness Git Experience** 是规则、模板、基础设施与流水线定义的**唯一代码真相源**；
   - **本地 TypeScript CLI（目标默认只读/预览）+ Playwright CDP 挂接已登录企业 Chrome（Bookmarklet 兜底）** 承担跨系统执行胶水；
   - **条件保留的可重建 SQLite 技术索引 + 只读 MCP** 补齐跨 78 仓共享 DB 依赖与盘点事实查询；
   - **目标环境 ECS 诊断容器（方式 A）+ 可信 CI 门禁** 承担独立质量保障，结果受控回写 Jira。
2. **现实硬约束驱动设计**：
   - **无 Wave 级批量审批** → 依赖驱动的提前拉取队列 + 基于 Jira 实测语义的互斥占坑（无法原子占坑时指定单一提交人）+ `SUBMISSION_UNKNOWN` 阻断重试 + 目标侧履约核验；
   - **技术栈分布未知** → D0/D1/D2 渐进盘点 + `UNKNOWN` 一等公民 + 粗粒度垂直 Archetype + 显式 Escape Hatch 例外通道（不做五维正交矩阵与自定义 Infra DSL）；
   - **终端禁用 Chrome Extension，支持本地 Chrome CDP** → **Playwright CDP Attach 作为浏览器自动化主力引擎**（需通过企业凭据处理边界校验，禁导出/录包/无限制 Trace，Bookmarklet 保留为 Zero-CDP 兜底），并预留 `PortalReader` 接口供官方只读 API 渐进替换。
3. **AI 边界**：`AI-assisted, deterministically executed, continuously verified`——模型只做理解、归因与建议（`HYPOTHESIS`），执行、策略裁决与验证由确定性代码和原生系统完成，模型绝不持有写凭据。

---

## 文档导航

- **唯一权威架构与搭建设计**：[docs/factory-architecture.md](docs/factory-architecture.md)
- **企业门户凭据与回读研究**：[docs/enterprise-portal-automation-research.md](docs/enterprise-portal-automation-research.md)
- **Harness 同源 API 与取证验证指南**：[docs/harness-browser-automation-and-verification.md](docs/harness-browser-automation-and-verification.md)
- **AI DevOps 工程原则摘要**：[docs/ai-devops-design-summary.md](docs/ai-devops-design-summary.md)
- **验证闭环缺口记录**：[docs/verification-gaps-and-roadmap.md](docs/verification-gaps-and-roadmap.md)
- **历史归档（已由新设计取代）**：[docs/high-level-design.md](docs/high-level-design.md)
