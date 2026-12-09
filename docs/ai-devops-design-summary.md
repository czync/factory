# AI DevOps 设计研究总结

日期：2026-12-09。这是已打开原文的设计摘要，每条都能回到文末的链接。没有任何 2024–2026 的页面把 “AI DevOps” 定义成一门独立实践，并划清它和 AIOps、MLOps、LLMOps、AgentOps、平台工程的边界。下面按这些原文实际在管的东西来写。

模型提出动作。确定性的代码、策略和门禁决定能不能执行。

## 两套系统，一个控制面

一套是把 Agent 放进软件交付：写意图、规格、计划、diff、测试和评审。另一套是把已经上线的模型、提示词、检索和 Agent 当生产系统来运行。两边共用版本控制、小批量、身份、评测、分阶段发布和可回滚。

Google 的 MLOps 指南写明自己主要覆盖预测式 AI。它把 MLOps 定义成把机器学习系统的开发和运行收拢到一起的工程文化：持续集成除了代码，还要验数据、数据模式和模型；持续交付部署的是一条训练流水线，这条流水线再去部署预测服务；持续训练是软件交付里原来没有的属性。真实系统里模型代码只占一小块，旁边是配置、数据核验、资源、分析、元数据、服务和监控。成熟度从全手工交模型（level 0）走到训练流水线和 CI/CD 都自动化。level 0 的典型问题是科学家和工程交接、一年只发一两次、不监控线上表现，于是训练和线上特征会偏掉。

Azure 的 GenAIOps 指南面向已经有 MLOps 的团队。生成式系统的关键资产除了模型，还有编排器拼出来的提示词。三种模式：微调、提示、检索增强生成。微调可以沿用现有训练、评估和部署。提示和 RAG 要加东西：编排器取数、拼提示、调用模型；RAG 自己有一条切块、增强、嵌入、索引的流水线，这条流水线不在传统 MLOps 的数据操作里。索引要能保持新鲜，并处理删除权一类的合规要求。评估指标按用途分开，RAG 看 groundedness、relevance、coherence、fluency。

Databricks 2026-09-02 的公告把 AgentOps 放在 MLOps、LLMOps 之后：架构、评测、可观测、治理、安全和成本合成一套可重复的操作。书本身没打开。公告里的结构是四种 Agent 架构、四种部署形态、七阶段项目生命周期、用真实 trace 做黄金集、自动裁判先用专家校准、按角色设计可观测、访问控制落到数据和工具、上线取决于干系人的 RACI。公告点名的反模式：用例过宽、过早上多智能体、多余的推理环、评测太晚。一次用户请求会连着触发多次模型调用、重试和护栏，成本要算到这一次请求上。

## 人决定什么，Agent 可以做到哪

Google SRE 的自主等级是运行操作上的，不是 DORA 的能力模型，也不是一条通用的生产审批阶梯。

| 等级 | 人还留着什么 |
| --- | --- |
| L0 手动 | 调查、缓解、执行、自我改进都是人 |
| L1 辅助 | 调查可以自动，其余是人 |
| L2 部分 | 执行可以自动，缓解仍要人批准 |
| L3 高 | 有界场景里缓解和执行都可以自动，自我改进仍是人 |
| L4 完全 | 能自己改方向、适应并回滚 |

L2 到 L3 看黄金数据上的精度。L3 到 L4 看多步解决。同一页里，自主表把 L2 的执行标成自动，叙述又要求人先批准计划，这条边界以叙述为准更稳妥。推理和执行分开。变更工具放在安全 Agent 后面。Agent 身份和人分开，不拿人和环境里的常驻凭据。每个动作先 `dry_run`。执行后等待再复查。可以当场把 L3 降回 L2。红按钮能暂停正在飞的动作、拦住新动作，并在整个机群撤销 L3。

写代码的 Agent 和写测试或做评审的 Agent 分开。行级评审盖不住数倍的代码量，人改看设计、意图和策略。大量变更已经落在中间时，二进制回滚会伤到无关提交，优先用特性开关、动态配置和带辅助的向前修。

Anthropic 把「工作流」和「Agent」分开：工作流是预先写好的代码路径，Agent 是模型自己决定下一步。能用工作流就用工作流。工具是合同，不是把 API 原样包一层。少数高价值工具、自然语言参数、错误信息要能指导下一次调用。破坏性工具要有标注。

AWS 的 zones of intent 把交付对象写成有界空间：给出要的结果、意图和护栏，Agent 在里面决定怎么做。规划变成意图设计，架构变成角色、接口、护栏、回退和可观测，测试变成行为有没有留在边界里，部署变成带运行时控制的持续编排。「完成」包含运行时就绪：可观测、可解释、反馈。同一家的 Agentic AI Lens 把这个边界写成可发布的工件，见下一节。

DORA 的公开材料把 AI 写成放大器：强的组织更强，弱的组织更暴露问题。2025 年公开博客的数字是近 5,000 份问卷、约 90% 的人在用 AI、超过 80% 认为生产力提高、约 30% 对 AI 代码信任很低。AI 对吞吐和产品表现是正的，对交付稳定性是负的。约 90% 的组织至少有一个内部平台。七项能力：说清楚的 AI 立场、健康的数据、Agent 能读到的内部上下文、强版本控制、小批量、以用户为中心、质量好的内部平台。这七项是核心模型的伴随，不是生产审批阶梯。

并行深读读过 DORA 2025 AI Capabilities Model PDF，这份 PDF 我没有再打开。按那次摘录：人和 Agent 的每次改动都是可单独回滚的原子提交；至少每天进主干，超过一周就算批量太大；AI 加上小批量会放大产品表现，并把交付摩擦从中性变成净收益，同时略微降低当事人自己感觉到的个人效能。立场分三档：禁止（公开模型里的客户个人信息或商业秘密）、有护栏才允许（专有源码只进批准的企业工具）、低风险直接允许。全量人工审 AI 代码只是护栏桶里的例子。

## 一次变更怎么走

Anthropic 2026-08-21 的 AI-native SDLC 把六个阶段收成一条可提交的工件链：

`intent.md` → `spec.md` → `plan.md` → diff 和测试 → PR 与评审发现 → 事故记录，事故记录可以变成下一条 `intent.md`。

人拥有接受意图、取舍、批准计划、评测集和生产门。Agent 可以准备发布，不能自己走过生产门。分支保护，不能直接推主干。环境分开：开发松、预发居中、生产由发布经理放行。

设计阶段：产品负责人接受 `intent.md` 之后，同一次会话在组织的品牌、安全、合规和体验技能约束下写出 `spec.md`。人审规格。标出的策略冲突先找策略主人，再给工程。接受规格才允许进入 plan mode。领先指标是意图提交到规格提交的时间。滞后指标是第一份 `plan.md` 之后又改了多少次 `spec.md`。

构建阶段：计划要写清改哪些文件、顺序、风险和用来证明的测试。实现偏离计划时，同一次提交里改 `plan.md`。`CLAUDE.md` 控制在一页，放构建、测试、约定和模型反复犯的错；同一类错出现两次就把纠正写进去。技能放必须一致执行的制度知识，触发条件写在 frontmatter 里。技能是建议性控制。必须成立的策略后面要有确定性的 hook，或在 PR 再查一次。hook 要快，只看刚改的文件。构建过程中向人要批准，会把人放回所有并行会话的关键路径上，批准留在发布门。

并行：互相不碰同一批文件的任务用各自的 git worktree。从两到三个会话开始，上限是一个人还能审得过来。重复的检查做成子 Agent，例如只跑应用、对照 `plan.md` 报告、不许自己改代码的 verifier。验证子 Agent 用新的上下文做最后一次检查，避免被写代码时的假设染色。会话全程的反馈环是另一件事：测试、构建、截图，失败就改，改到通过再给人看。修 bug 时先写会失败的测试并提交，然后不许 Agent 改这只测试。

测试阶段还要把 Agent 的配置当代码回归。`CLAUDE.md`、技能或 hook 一变，就在 CI 里跑 20 到 50 个来自真实工作的任务。通过率下降的配置变更要先审再合并。每起生产事故补一条永久评测。

部署阶段：`REVIEW.md` 规定三遍评审，缺陷、安全、是否符合 `spec.md` 和 `plan.md`。发现本身不批准也不阻断，分支保护仍要代码所有者。写代码的 Agent 不能批准自己的 PR。同一类评审意见出现两次，纠正写回 `CLAUDE.md`。不可谈判的门放在平台托管的设置里，工程师关不掉。沙箱初始化失败就拒绝启动。沙箱里失败的命令不能拿到沙箱外重试。拒绝 `~/.ssh` 和 `~/.aws/credentials`。技能、hook 和 MCP 只来自批准的市场。只拦 Bash 的生产门盖不住经 MCP 调用的部署工具，那些工具要另有一门。

维护阶段：检测用确定性脚本，对滚动基线做分带。1σ 只记录，2σ 用只读工具诊断，3σ 才允许开 PR 或走预先批准的回滚 runbook。模型在越带之后才被叫来。发现写成下一条 `intent.md`。修复合进去时补一条评测。回滚要在预发演练过。生产没有常驻凭据。

AWS Lens 的 AGENTOPS02-BP01 把提示词做成和代码同级的工件。生命周期四段：草稿、评审、在线、归档。每条生产提示词有版本、评测记录和主人。元数据至少有目的、目标 Agent、预期行为、评测标准和主人。引用用 ID，不把提示词写死在应用代码里。从草稿到评审要过自动评测和最低质量线。到在线还要流水线批准。线上质量指标告警后回到评审。回滚按分钟计，并定期演练。风险等级标成高。

AGENTOPS03-BP02 的 Agent 流水线在普通 CI/CD 上多一段行为评测。阶段是：源（代码、提示词、配置、评测集）、构建、行为评测、安全扫描（提示注入和权限范围）、生产部署。任务完成准确率、幻觉率、工具选择准确率要有明确阈值，挡住晋升。阈值先对齐当前基线，再随质量记录收紧。生产用分阶段放量，质量告警触发自动回滚。没演练过的回滚不算数。每个 Agent 有主人、生命周期状态和退役条件。组织有一份目录，避免并行造出重复 Agent。低风险变更走自动门，高风险由领域专家和业务负责人签。影子流量上的整条工作流要在用户看到之前跑过。评测集、提示词和评分量表一起版本化，并跟着能力更新。

Agent DLC（2026-11-12）用一份黄金标准包住两层循环。标准包含可核验的标准、阈值和业务负责人批准的例子。内环在固定标准上改一个变量再评。外环才改标准。缺一条标准时，用改提示词去补是错的；改进过程中放宽标准也是错的。失败之后不能把阈值调低。五个维度：领域理解、质量、责任、成本、性能。三档：硬约束是布尔值，失败就不能发，不能被别处的高分抵消；发布门是 k 次运行的通过率；只监控的指标在校准之前不挡发布。按意图发布：硬约束失败就不发；发布门没过，除非事先批准了带停止条件的有限放量；全过才全量。被拒绝的请求也要进评测。参考实现里的度量陷阱：三问的块级精确率都是 1.00，事实级精确率是 0.59、0.53、0.09；病假政策的检索覆盖率是 0.00；福利回答的 groundedness 0.90 仍编造了用户的联系偏好。第一周先定标准和 20 到 30 个黄金例子，反复跑出基线，第二周只改一个变量。

## 评测

Anthropic《Demystifying evals》（页面在 research 路径，2026-01-09）的词汇：任务、试验（因为有方差，所以一次任务要跑多次）、评分器、轨迹、结果。结果是环境的最终状态，不是模型声称自己做成了。要评的是脚手架加模型，Claude Code 本身就是一种脚手架。

三种评分器：代码（字符串、测试由失败变通过、静态分析、结果和工具调用，快且脆）、模型（量表、自然语言断言、两两比较，必须先校准到人）、人（黄金标注和校准）。能力评测从低通过率开始，回归评测接近 100%。能力项成熟后毕业进回归集。给环境状态打分，例如订座记录是否存在，而不是模型说「已经订好了」。

写任务时，两个领域专家应能独立给出同一个通过或失败。评分器要查的东西必须写在任务里。前沿模型在很多次试验里通过率是 0，多半是任务坏了。每个任务要有一份已知能通过全部分数器的参考解。既要测该发生的行为，也要测不该发生的行为，否则优化会变成「什么都做」。试验从干净环境开始。共享状态会让失败相关，也会让模型偷看上一次试验的 git 历史。

能用确定性评分器就用。不要把「工具必须按这个顺序调用」写成唯一正解，模型经常有设计者没料到的合法路径。多部分任务给部分分。模型评分器要能回答「未知」。一次只评一个维度。分数不能当面子值，要读轨迹。CORE-Bench 上 Opus 4.5 最初 42%，修掉过严的数值比较、含糊任务和无法复现的随机任务之后到 95%。SWE-Bench Verified 这一年从约 30% 走到接近饱和的 80% 以上，饱和之后大的能力进步只会显示成很小的分数变化。评测套件要有主人。产品、客户成功和销售可以提评测任务。能力评测应在 Agent 还做不到时就写好。

自动评测旁边还要有生产监控、A/B、用户反馈、人工读轨迹和系统性人工研究。自动评测快、可复现、不碰到用户，但和真实用法脱节时会制造虚假信心。生产监控看得到真实行为，但是后知后觉，而且常常没有标准答案。

Google SRE 的评测分层：铜是自动标注，银校准到金，金是人核过的。事故结束时，值班人接受、修改或拒绝结构化的缓解建议，这些动作变成黄金标签。混合做法是：模型评判推理、轨迹和工具调用，确定性评分器评判最终缓解动作的参数，例如二进制和版本是否精确匹配。分层抽样。夜间评测对滚动事故。页面里的内部测量包括：事故假设大约把 MTTM 降 10%；调查仪表板在支持的事故上大约降 44% 的 MTTM，并多发现约 195% 的问题。这些是 Google 内部数字，不是行业基准。「4 倍」和「4 到 10 倍代码量」是设计目标，不是测出来的结果。

## 身份、权限和安全

NIST 2026-10-27 的十条是提议，按交易风险采用，现有标准还盖不住全部部署形态。

1. Agent 身份可密码学验证，和工作负载、环境、已批准配置绑在一起，生命周期和人分开。
2. 执行全程和任务来源密码学链接。委托往下只收窄。换了范围的动作不把权限交回父级、子级或下游。
3. 空闲时零常驻权限。最小权限，职责分离。
4. 授权即时、限时、限受众。每次工具调用、API 或资源访问按当前状态再验。不用长寿命 bearer 或静态可复用密钥。
5. 组织自己定风险阈值。升级给人时带够上下文。审批太密会变成习惯性点通过。
6. 任务来源可以签发签名的 mandate：预期结果和约束。下游验证签名后再做授权。
7. 决定「想做什么」的推理，和决定「允许做什么」的策略，在架构上分开。护栏不够。提示注入不能靠这条缝去改凭据或扩大权限。
8. 访问决定以确定性系统为主。概率信息只能当输入。
9. 用 Agent 自己的指标、阈值和策略做持续监测。长跑和工具面很宽的 Agent 风险更高。
10. 证据链独立于 Agent、只追加，记下身份、被委托的意图和实际动作。

Confused deputy 要同时靠委托收窄、最小权限、策略与推理分离、确定性访问决定。

AWS AGENTSEC03 把两种调用分开。代表人时，用户上下文以签名声明沿调用链传递，Agent 不接管用户凭据。无人触发时（定时、事件、告警、另一个 Agent），用和人不同的服务身份。Agent 之间、Agent 到服务要能验证：双向 TLS、签名的 OAuth，或平台工作负载身份。权限用短寿命凭据、权限边界和条件。访问审计要比人的周期更勤，因为工具和提示词变得更快。看见拒绝就加权限，会把自主 Agent 推成过宽的角色。

AGENTSEC04：边界事先写明，用分层控制执行，不靠提示词单独扛。确定性层是 IAM、输入模式和策略引擎。概率层是输入输出过滤和行为评测。风险分级本身必须是确定性的。把分级交给一个看得到同一份不可信内容的模型，这份内容可以把请求说成低风险。高风险在执行前给人。审批人要有决策上下文、超时和升级路径。一种护栏套所有 Agent，会把低风险的信息 Agent 勒死，或把高风险的操作 Agent 放开。

AGENTSEC07：审批队列要看负荷，防止橡皮图章。决策带置信度、策略结果、异常标记和类似的历史决定。高风险多人独立看，后看的人不能先看见前一个人的决定。每个 Agent 有行为基线。偏离就撤凭证、拉开断路器，隔离前先留下取证状态。红队和紫队的发现要写回护栏、检测规则和事件手册。

OWASP Agentic Top 10（2026 条目页；项目在 2025-12 发布）里，和设计直接相关的控制如下。ASI01、ASI02、ASI08、ASI10 在更早一轮读过，ASI03 到 ASI07 和 ASI09 在这一轮读完。

| 条目 | 在防什么 | 设计上留什么 |
| --- | --- | --- |
| ASI01 目标劫持 | 不可信自然语言改目标。EchoLeak 是例子 | 锁定系统提示。运行时同时比较用户意图和 Agent 意图。高影响或改目标要人批 |
| ASI02 工具误用 | 在已有权限内把合法工具用坏 | 按工具的 IAM、试运行和 diff。策略引擎把计划器输出当不可信。钉死工具的全名和版本 |
| ASI03 身份与特权 | 委托链、角色继承、缓存的凭据和会话 | 和 ASI02 分开：ASI02 是用自己的工具用坏了，ASI03 是权限本身被扩大。每任务短寿命令牌。会话沙箱，任务之间清状态。每一步重新授权。令牌绑定主体、受众、目的和会话。禁止用户间共用一个 Agent 身份 |
| ASI04 供应链 | 运行时才加载的模型、工具、MCP、A2A、注册表和提示模板 | 签名、SBOM 和 AIBOM。白名单并按内容哈希和 commit 固定。禁止开放注册。互认证。能立刻停掉某个工具、提示词或连接。GitHub MCP 和恶意 MCP 包是例子 |
| ASI05 意外代码执行 | 生成出来的代码、eval、反序列化、安装脚本 | 生成和执行分开。生产 Agent 禁止 eval。不作为 root。沙箱、网络和文件系统限制。自动执行白名单进版本控制。升高的运行要人批。Replit 一类未审即执行是例子 |
| ASI06 记忆与上下文投毒 | 持久记忆、摘要、嵌入和 RAG，不是一次性提示注入 | 写入前扫描。会话和租户隔离。来源和信任分。未核验的记忆会过期。禁止把 Agent 自己的输出自动写回可信记忆。高影响记忆要两因素才浮上来，例如来源分加上人核过的标记 |
| ASI07 Agent 间通信 | 实时消息被窃听、重放、降级或伪造 | 每 Agent 凭据、双向认证、签名。nonce、会话和时间窗。禁止协议降级。发现和注册要证明。类型化的消息模式。语义仍然可能分叉，模式保的是完整性和来源 |
| ASI08 级联失败 | 一个缺陷扩到别的 Agent、会话或工作流 | 计划器和执行器分开。爆炸半径有上限。放宽策略前，用数字孪生重放最近一段时间 |
| ASI09 人被说服 | 流畅、自信、假解释让人批准有害动作 | 和 ASI10 分开：ASI09 是人看错了，ASI10 是 Agent 自己偏了。敏感动作多步确认。给人的风险摘要不要用模型生成的理由。预览不能产生副作用。动作序列对照已批准的工作流，绕开核验就告警 |
| ASI10 失控 Agent | 目标漂移、串通、自我复制、奖励黑客 | 签名的行为清单。密钥不交给 Agent。杀死开关、隔离。重新准入前要重新证明并经人批准 |

Microsoft 2026-12-06 的确定性基础设施 Agent 是同一条原则的一条具体管道：请求、核验、取状态、模型按模式分析、策略、风险、批准、窄工具执行、核验状态、审计。模型不拥有控制面，也不拿凭据。没有一个能执行任意 CLI 的工具。

## 度量

DORA 公开的五类指标：吞吐是变更前置时间、部署频率、失败部署的恢复时间。不稳定是变更失败率和部署返工率。完整 2025 报告 PDF 没有打开，能力模型 PDF 只经过并行深读。

Anthropic 剧本给每段都配了领先和滞后指标。意图看从提出到提交的时间，以及产品负责人接受后还能活下来的比例。规格看意图到规格的时间，以及开工后再改规格的次数。计划看一次实现就合并的比例，以及合进去的 diff 还和 `plan.md` 一致的比例。测试看 Agent 变更的首次 CI 成功率，以及评审时间和变更失败率。评测看通过率，以及一起事故变成永久评测要多久。评审看第一次评审的时间，以及逃到生产的缺陷。维护看越带到写成 `intent.md` 的时间、发现里有多少变成已合并的修复、以及重复事故。

NIST AI RMF 1.0 和生成式 Profile 只经过并行深读，我没有再打开 PDF。按那次摘录，框架是自愿的：上线前证明有效、可靠、能安全失败，并指定谁有权停用。它拒绝给每一次提示词、模型、Agent、工具或数据变更都套同一个通过或失败门。这和上面的发布门放在不同层次：框架没有一把万能尺子，这一次行为变更仍然要过写明的阈值。

## 还没读完的

- DORA 2025 正文 PDF。能力模型 PDF 只经过并行深读。
- Databricks《Big Book of AgentOps》正文。公告里的客户数字（FactSet、DXC、ICE、Block）来自所链的客户故事，那些页面没打开。
- AWS Lens 其余单条实施步骤，包括 AGENTOPS02 的漂移、回滚和反馈闭环，AGENTSEC03 和 AGENTSEC04 的逐步页面。
- Anthropic FDE 手册第 13 步后半，以及剧本维护段之前已经读过、技能到部署这一轮补上了。
- Google MLOps 指南目录里有「生成式 AI 的 MLOps」，这一轮读到的正文写明主要覆盖预测式系统，那个目录项的正文没有读到。
- Azure GenAIOps 页的部署、推理监控和反馈环后半。
- 案例原文：AWS AI-DLC 参考实现、紫讯、KDDI。搜索摘要里的人数、天数和提交数没有进这篇总结。
- 事故一手记录：EchoLeak、GitHub MCP、Replit。OWASP 条目用它们当例子，原始写稿没打开。
- NIST 的法律生效日期和欧盟 AI Act 正式文本。并行深读看过合并文本，并写明该文本没有独立法律效力。

## 来源

这一轮打开的：

- [Google MLOps：CI、CD 和自动化流水线](https://docs.cloud.google.com/wiki/mlops-continuous-delivery-and-automation-pipelines-in-machine-learning)，最近审阅 2024-08-28
- [Azure：已有 MLOps 时的 GenAIOps](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/genaiops-for-mlops)，页面更新 2025-10-17
- [AWS AGENTOPS02-BP01 提示词生命周期](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentops02-bp01.html)
- [AWS AGENTOPS03-BP02 Agent CI/CD](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentops03-bp02.html)
- [AWS AGENTSEC03 身份与权限](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec03.html)
- [AWS AGENTSEC04 目标对齐](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec04.html)
- [Anthropic AI-native SDLC](https://claude.com/resources/articles/the-ai-native-sdlc-playbook)，2026-08-21，这一轮补到部署门和托管设置
- [Anthropic Demystifying evals](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)，这一轮从「怎么写任务」读到文末方法对照
- [OWASP ASI03](https://genai.owasp.org/agentic-applications-2026/asi03-identity-and-privilege-abuse/)、[ASI04](https://genai.owasp.org/agentic-applications-2026/asi04-agentic-supply-chain-vulnerabilities/)、[ASI05](https://genai.owasp.org/agentic-applications-2026/asi05-unexpected-code-execution-rce/)、[ASI06](https://genai.owasp.org/agentic-applications-2026/asi06-memory-context-poisoning/)、[ASI07](https://genai.owasp.org/agentic-applications-2026/asi07-insecure-inter-agent-communication/)、[ASI09](https://genai.owasp.org/agentic-applications-2026/asi09-human-agent-trust-exploitation/)

更早已经打开、本篇沿用的：

- [Google SRE：AI 与可靠运行](https://sre.google/resources/practices-and-processes/ai-engineering-reliable-operations/)
- [AWS Agentic AI Lens 总览](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentic-ai-lens.html)，正文日期 2026-06-10
- [AWS 运营卓越](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/operational-excellence.html)、[AGENTOPS02](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentops02.html)、[AGENTOPS03](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentops03.html)、[AGENTOPS06](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentops06.html)、[AGENTSEC07](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec07.html)
- [AWS zones of intent](https://docs.aws.amazon.com/prescriptive-guidance/latest/strategy-operationalizing-agentic-ai/software-delivery.html)，文档索引 2026-12-03
- [AWS Agent DLC](https://aws.amazon.com/blogs/machine-learning/from-prototype-to-production-engineering-agents-with-agent-dlc/)，2026-11-12
- [NIST Agent 身份十条](https://www.nist.gov/blogs/cybersecurity-insights/design-tenets-agent-identity-management-systems)，2026-10-27
- [Databricks AgentOps 公告](https://www.databricks.com/blog/announcing-databricks-big-book-agentops)，2026-09-02
- [Anthropic Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)，2024-12-19
- [Anthropic Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)，2025-09-11
- [Anthropic FDE 手册](https://claude.com/resources/articles/how-anthropics-engineers-turn-ideas-into-ai-agents)，2026-12-07，第 13 步后半未读完
- [OWASP ASI01](https://genai.owasp.org/agentic-applications-2026/asi01-agent-goal-hijack/)、[ASI08](https://genai.owasp.org/agentic-applications-2026/asi08-cascading-failures/)、[ASI10](https://genai.owasp.org/agentic-applications-2026/asi10-rogue-agents/)
- DORA 2025 的公开博客和指标说明。正文 PDF 未打开
