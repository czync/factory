# Migration Factory (`factory`)

> **实施状态**：本文档描述的是**目标架构**。当前仓库仍保留旧版实现，默认只读/预览、Jira 同步、CDP 凭据边界与抓单逻辑、方式 A 目标态诊断容器尚未完成迁移与验收。运行现有 CLI 前必须核对实际命令行为，任何涉及外部执行的操作必须人工确认。

**Migration Factory** 是面向受监管企业迁云项目（约 58 个 As-Is / 78 个总应用）的**场景驱动、轻量、可演进迁云能力工具箱**。不建设重型中心平台、不定义强制单一路径，围绕 **Knowledge、Patterns、Execution、Assurance、Learning** 五大能力支柱提供独立、可插拔的辅助能力；以 **Jira 为业务主源**，以 **`CLI + Playwright CDP（Bookmarklet 兜底）+ 方式 A ECS 诊断容器`** 为核心，哪一环出现真实瓶颈信号再加厚那一环。

完整设计与能力清单请查阅：**[Migration Engineering Toolkit：场景驱动的轻量迁云能力设计](docs/factory-architecture.md)**。

---

## 核心原则

1. **场景驱动，不强行定义单一路径**：直面四类真实痛点——**流程/审批、认证/网络、数据/依赖、小部分可自动化创建**；每个辅助能力独立可用（Opt-in），不绑架上下游工作流。
2. **脚本优先，AI/Agent 守窄缝**：原生/GitOps > 确定性脚本（CLI / CDP / Bookmarklet / 探针）> 轻量 AI/Agent 辅助（仅限非结构化、规则写不死、长尾一次性的只读分析与起草，绝不持有写凭据）> 人工直接干。反复出现的问题从 AI 降级固化成脚本。
3. **模板化是目标，不是唯一手段**：安全、凭据、独立审批、环境实测、恢复方案与 Day-2 交接是统一硬底线；具体交付手段允许按实际形态分流（标准模板 / 模板+应用仓原生覆盖 / 抄改拼积木 / 坦然手工）。
4. **复用企业已有服务端**：Jira、原生审批门户（ServiceNow / SailPoint / Appian / ATO）、Git、TFE、Harness 与 AWS ECS 全部直接复用；条件触发前暂不自建常驻 Backend Server、并行任务数据库、Web 管理大盘与云端 Agent 运行时。

---

## 文档导航

- **唯一权威架构与能力设计**：[docs/factory-architecture.md](docs/factory-architecture.md)
- **真实企业迁移案例归档**：[docs/case-studies.md](docs/case-studies.md)
- **企业门户凭据与回读研究**：[docs/enterprise-portal-automation-research.md](docs/enterprise-portal-automation-research.md)
- **Harness 同源 API 与取证验证指南**：[docs/harness-browser-automation-and-verification.md](docs/harness-browser-automation-and-verification.md)
- **历史归档（已由新设计取代）**：[docs/high-level-design.md](docs/high-level-design.md)
