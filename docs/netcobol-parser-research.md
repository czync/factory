# Factory NetCOBOL 解析与可复验依赖图选型

## 当前决策

Factory 首期交付 **共享 Sybase 依赖账本与 PR 影响分析**。主链使用 **TypeScript / Node 22 + tree-sitter WASM + SQLite**。优先导入 WP-00 已有的 NetCOBOL、SAP ESQL 预编译和构建产物。仅在缺少匹配构建证明时重建 COPY 上下文，仍从原始 ESQL 与 DDL 抽取语义并保留出处。ASE DDL、对象目录和 DBA 提供的运行观测都进入同一账本，各自保留证据和覆盖边界。

COPY 用 TypeScript 实现目标语料所需规则，借鉴 cobol-go 的 COPY 位置链和测试案例。Go、Java、4J、Spantree、cobol-py、SQLFluff 留作研究记录。ASE 解析先用真实 DDL 小样评估 Node/WASM 候选。有价值且 Node 路径明显缺失的 AST 提取，可以在离线构建阶段用一个固定版本的 Python 适配器。Graphify 可选导出，OpenWiki 可选生成业务说明。Factory 的查询直接读账本，单条程序—对象边可携带 READ/WRITE 及明细索引。

本轮已在合成语料验证 SQLite 操作聚合与传递查询，并补测 SQLGlot 对视图、过程、触发器和动态执行的行为。尚无真实 Solaris/Linux 构建产物、库 DDL 或 DBA 观测样例，生产能力以试点验收为准。下面的候选表和本地结果为历史试验，部署边界以本节及后文为准。

## 候选与复用边界

| 项目                                                                                                                                                                                                                              | 源码或实测结果                                                                                                                                                                                                                                                         | Factory 用途与部署                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [CodeGraph 补丁](https://github.com/colbymchenry/codegraph/blob/04f25af7b47490742f4758dad7be6ad216ea18be/docs/grammars/tree-sitter-cobol.md)                                                                                      | fixed、转换后的 free、COPY 伪文本和普通 EXEC 语法可识别。实测含字符串 `'END-EXEC'` 的 SQL 被提前截断，`JOINING`、`CLASS-ID`、`INVOKE` 样例有错误。free 转换使用列偏移和宽行标记。                                                                                      | 过程式 CST 首选。复用 MIT grammar 和测试，保留自建 source map。Node/WASM 已验证，Python/C 绑定作为部署备选，尚未验证。                                                   |
| [Spantree](https://github.com/Spantree/tree-sitter-cobol-enterprise/tree/86a2c479cb7e299e8dc3bb9db7a346502335d21e) 与 [cobol-eval](https://github.com/gbaeke/cobol-eval/tree/6d4ed15da26acb57e10b07fb36bb4993e8fecf57)            | Spantree 同一 SQL 引号样例为零错误，输出 `exec_sql_statement`，CICS 有命令节点。官方主范围为固定格式 IBM。cobol-eval 的桥抽 CALL、LINK/XCTL、COPY、VSAM，补丁基于 Graphify 0.9.61，说明中的无内建 COBOL 是当时版本状态。                                               | CICS 固定格式对照。Spantree MIT，Python 原生扩展已编译。cobol-eval 检查的快照未见项目级 LICENSE，桥以设计参考为主，采用前核对许可。                                      |
| [cobol-py](https://github.com/aixfoundry/cobol-py/tree/f5dd23186f610d441a54716ef4369a7a97278037) 与 [ProLeap](https://github.com/uwol/proleap-cobol-parser)                                                                       | cobol-py 0.2.1 将 ProLeap 的预处理、AST 和 ASG 移植到 Python，提供显式 FREE 模式。实测普通 COPY 伪文本发生了真实替换。Fujitsu JOINING、OO、原始 `@OPTIONS` 和含引号终止字的 SQL 样例失败。                                                                             | MIT。cobol-py 适合 Python 环境的程序式语义对照，依赖 ANTLR4 runtime；ProLeap Java 版可在需要成熟 JVM 接口时对照。两者的预处理结果接口主要给文本，出处仍需 Factory 管理。 |
| [cobol-go](https://github.com/Zaba505/cobol-go/tree/28b9286a090c9f6500c093864fa3f97a393cd5c3)                                                                                                                                     | 支持 fixed/free、嵌套 COPY、`OF/IN` 库名、伪文本替换、循环检测和 `Pos.CopyChain()`。本地用公开 `Parse` API 跑通两层 COPY 与替换后的原始列定位。上游让库文本继承调用方格式，COPY 展开函数当前是包内实现。                                                               | MIT、Go。工作区只采用其位置链设计及测试思路。Factory 仍要补成员真实路径、物理字节范围、替换操作数出处、不同库文本格式、Fujitsu 扩展和词法岛。                            |
| [opensource COBOL 4J](https://github.com/opensourcecobol/opensourcecobol4j/tree/9d7659d9c75a653f44d74ba8c89f37f3f1e53ec9) 与 [opensource COBOL](https://github.com/opensourcecobol/opensource-cobol/releases)                     | 4J 的 `cobj -E -std=jp-compat` 实测展开伪文本替换和 `JOINING PRE AS PREFIX`，分别生成 `NEW-NAME`、`PRE-TEST-VAR`，输出有主源及 copybook 的行指示。按 Fujitsu 写法组合 `DISJOINING PRE JOINING NEW AS PREFIX` 的样例失败。日本分支比通用 COBOL85 更贴近目标预处理边界。 | 历史 COPY 差分试验。原生预处理 CLI 可独立运行，编译器 GPLv3，4J 运行库 LGPLv3。生产级出处须验证 include 指令、分支和替换 token，行指示可作交叉检查。                     |
| [Koopa](https://github.com/krisds/koopa)、[GnuCOBOL](https://gnucobol.sourceforge.io/doc/gnucobol.html)、[GCC gcobol](https://gcc.gnu.org/onlinedocs/gcobol/gcobol.html)                                                          | Koopa 有 fixed/free/variable 与 COPY 扩展，能导出 XML 树。GnuCOBOL 公开 `-E` 与多方言格式。GCC 的 gcobol 是另一个编译器，公开手册列出 ISO 2023 目标及 Micro Focus 兼容选项，未发现可直接采用的 NetCOBOL AST/出处接口。                                                 | 通用语法和 COPY 对照。Koopa BSD-3-Clause/JVM，两个编译器走单独 CLI。保留目标 NetCOBOL 编译器作为校准依据。                                                               |
| [Che4z](https://github.com/eclipse-che4z/che-che4z-lsp-for-cobol)、[smojol](https://github.com/avishek-sen-gupta/cobol-rekt)、[CobolScope](https://github.com/GoudaCouda/cobolscope)                                              | Che4z 有 copybook 工作区、IBM CICS/Db2/Datacom。smojol 有 CFG 和图导出，CLI 列出 COBOL/IDMS。CobolScope 提供 ProLeap 到 Python IR 的桥，适合参考批量 JVM 桥和类型化事实。                                                                                              | IBM 工作区、CFG 或数据字典对照。Che4z EPL-2.0，smojol 项目 MIT 并含第三方子模块。按实际需要选择 JVM，对 NetCOBOL/ASE 的覆盖需另验。                                      |
| [MAPA](https://github.com/cschneid-the-elder/mapa/tree/d05705af310730c3e9aa848e824755e652618512) 与 [fromjcl](https://github.com/msradam/fromjcl/tree/d35d6b41dd835b555abc3c4f1a26996e6a3635bb)                                   | MAPA 是 IBM COBOL、CICS、Db2、IMS 与 JCL 的 ANTLR4/JVM 分析工具。fromjcl 是有类型的 Python JCL 解析与结构化输出。                                                                                                                                                      | 若实际有 z/OS JCL，用 fromjcl 提取 job/step/PGM/PROC，再用部署配置解析入口。MAPA MIT，fromjcl Apache-2.0/Python ≥3.12。Solaris shell、AutoSys JIL 依实际部署资产另接。   |
| [Open COBOL ESQL](https://github.com/opensourcecobol/Open-COBOL-ESQL/tree/e116b6ad12d73f8849667fd1f98da62eda2153db) 与 [GixSQL](https://github.com/mridoni/gixsql)                                                                | C/Flex/Bison 和 C++ 的 ESQL 预编译参考，处理 host 变量、SQLCA、游标等，生成运行库调用。OCESQL 面向 PostgreSQL。GixSQL 的 ODBC 驱动能力与 ASE SQL 静态语义是两层接口。                                                                                                  | 用来补 ESQL 宿主测试和预编译行为对照。按组件审查许可证。解析任务只需离线源码，数据库驱动与运行库无需随索引任务部署。                                                     |
| [Cobrix](https://github.com/AbsaOSS/cobrix)、[cb2xml](https://github.com/bmTas/cb2xml)、[python-cobol](https://github.com/melylerman/python-cobol)                                                                                | 面向记录布局或数据解码，适合 `PIC`、`OCCURS`、`REDEFINES` 的后续数据字典任务。                                                                                                                                                                                         | 已经展开的 copybook 可作为输入。独立于本次 CALL/SQL 依赖主链。                                                                                                           |
| [WiseOwl COBOL](https://github.com/BrentRector/COBOL/tree/4c9dbe7e4bc5b340af8903530b81ed4d3073a262) 与 [Moderne rewrite-mainframe](https://github.com/moderneinc/rewrite-mainframe/tree/9893dfa9d683829fdc0260e37988b1de94badce6) | WiseOwl 树中有真实 `CobolOO.g4` 和类、方法、继承样例，当前版本采用 BSL 1.1。Moderne 有多种大型主机解析器和调度模型，模块由商业协议授权。                                                                                                                               | 两者均属于源码可见候选。OO 技术参考价值较高，生产引入须按许可和真实语料另作决策。                                                                                        |

原候选 [Yutaro 原版](https://github.com/yutaro-sakamoto/tree-sitter-cobol)、[COBOL Check](https://github.com/openmainframeproject/cobol-check)、[GitNexus](https://github.com/abhigyanpatwari/GitNexus/blob/main/gitnexus/CHANGELOG.md) 和 [轻量 cobol-migration-toolkit](https://github.com/makedirectory/cobol-migration-toolkit) 可分别做 grammar、测试工具或盘点基线。覆盖率按实际边与证据计分，公开仓的 clean parse 比例只对应各自样本。

## 本地验证

### COBOL 结构和 COPY

使用 CodeGraph `04f25af7` 自带 WASM 和 web-tree-sitter 0.25.10，Spantree `86a2c479` 的 scanner 和 cobol-eval 提供的同提交生成 C parser。运行 Python 版 cobol-py `f5dd2318` 与 ANTLR runtime 4.13.2。表中“识别”表示该样本解析成功，COPY 的展开结果另测。

| 输入                                              | CodeGraph WASM              | Spantree 原生绑定     | cobol-py                                    |
| ------------------------------------------------- | --------------------------- | --------------------- | ------------------------------------------- |
| fixed 字面量 CALL                                 | 识别                        | 识别                  | 识别                                        |
| 带长字面量的 free 样例                            | 经 CodeGraph 宽行转换后识别 | 同一已转换输入识别    | 项目有显式 FREE API，本轮未运行同一宽行样例 |
| `COPY REPLACING`                                  | 多对伪文本为 CST 节点       | 多对伪文本为 CST 节点 | 单对伪文本实际展开为 `NEW-NAME`             |
| `COPY … JOINING PRE AS PREFIX`                    | 有错误                      | 有错误                | 拒绝 JOINING                                |
| 一般 ESQL 和 CICS LINK                            | 两者均为 `exec_statement`   | 分别有 SQL/CICS 节点  | 两者识别                                    |
| SQL 字符串包含 `'END-EXEC'`                       | 提前截断，有错误            | 该样例解析完整        | lexer 报错                                  |
| `CLASS-ID/FACTORY/METHOD-ID`，以及单独的 `INVOKE` | 两个样例均有错误            | 两个样例均有错误      | 两个样例均拒绝                              |
| 裸 `@OPTIONS SRF(FREE)`                           | 直接输入有错误              | 直接输入有错误        | 显式 FREE 下仍报错                          |

另用 `4j 9d7659d` 构建 UTF-8 原生 `cobj`。最小样例在 WORKING-STORAGE 使用 `COPY "copy.inc"`，库文本为 `01 TEST-VAR PIC X(2) VALUE "OK".`。运行 `cobj -std=jp-compat -E sample.cob` 后，`REPLACING ==TEST-VAR== BY ==NEW-NAME==` 和 `JOINING PRE AS PREFIX` 均退出 0。将库字段改为 `PRE-TEST-VAR` 并用 `DISJOINING PRE JOINING NEW AS PREFIX` 时退出 1。Fujitsu 文法列有这种 DISJOINING/JOINING 组合，应由目标版本工具进一步确认。 [Fujitsu COPY 文法](https://software.fujitsu.com/jp/manual/manualfiles/m130017/j2s00437/01z000/j2s0-0437-01z0.pdf) · [4J 自带 JOINING 样例](https://github.com/opensourcecobol/opensourcecobol4j/blob/9d7659d9c75a653f44d74ba8c89f37f3f1e53ec9/tests/jp-compat.src/copy-joining.at)

`cobol-go 28b9286a` 的离线 CLI 样例用 `WithFragment()` 和 `WithCopyBooks()` 解析主源 → A → B。B 中 `:Y:-NAME` 经替换成为 `SECOND-NAME`，返回 B 第 1 行第 4 列、A 第 2 行和主源第 2 行的两层 COPY 链。上游公开 API 给出成员名和 COPY 位置，可以接上实际路径及构建清单。该提交的 `go test ./...` 四个包均通过。 [位置模型源码](https://github.com/Zaba505/cobol-go/blob/28b9286a090c9f6500c093864fa3f97a393cd5c3/tokenizer.go#L40) · [上游出处测试](https://github.com/Zaba505/cobol-go/blob/28b9286a090c9f6500c093864fa3f97a393cd5c3/provenance_test.go)

还对 cobol-eval 带的 CardDemo 源码快照跑了原始 CST 比较。未做预处理或添加句点，按文件扩展名大小写不敏感取样，判据为根节点无错误。CodeGraph 是 **31/31 程序、29/30 copybook**，Spantree 是 **22/31 程序、29/30 copybook**。两者共同失败的 copybook 为 `CSSETATY.cpy`。cobol-eval 上游说明还有另一套由脚本下载的对照输入，结果以本段明确的输入和运行路径为限。 [公开样本快照](https://github.com/gbaeke/cobol-eval/tree/6d4ed15da26acb57e10b07fb36bb4993e8fecf57/carddemo-graph)

### Sybase SQL

针对手写的 10 条语句检查 SQLGlot 30.35.0 `tsql`、SQLFluff 4.5.0 `tsql` 和 sqloxide 0.61.1 `mssql`。对 SQLGlot 检查 AST 类型和表引用，对后两者检查语法返回。结果不等同于表血缘准确率。 [SQLGlot](https://github.com/tobymao/sqlglot) · [SQLFluff](https://github.com/sqlfluff/sqlfluff) · [sqloxide](https://github.com/wseaton/sqloxide) · [SAP ESQL/COBOL 手册](https://help.sap.com/doc/c28f26b2af684bf6b21ecf3febf4cc9b/16.0.4/en-US/Embedded_SQL_COBOL_Programmers_Guide_en.pdf)

| 语句能力                                            | SQLGlot                                          | SQLFluff | sqloxide |
| --------------------------------------------------- | ------------------------------------------------ | -------- | -------- |
| 普通 JOIN、`billing..payment`、`SELECT INTO #stage` | 成功                                             | 成功     | 成功     |
| 带别名的 `UPDATE/DELETE … FROM`                     | 成功，AST 同时含目标别名与底表引用               | 成功     | 成功     |
| `SELECT … INTO :HOST-NAME`                          | 失败                                             | 失败     | 失败     |
| 旧式等价联接例 `a.id *= b.id`                       | 失败                                             | 语法成功 | 失败     |
| `DECLARE c1 CURSOR FOR … FOR READ ONLY`             | 降级成无表结构的 `Command`                       | 失败     | 失败     |
| `ORDER BY … COMPUTE SUM(…) BY …`                    | 失败                                             | 失败     | 失败     |
| `EXEC dbo.p_post @id = 42`                          | `Execute` AST，其中过程名可呈现为 Table 类型节点 | 成功     | 成功     |

建议用 SQLGlot 作常规 SQL AST，SQLFluff 作旧式语法对照，并优先实现 ESQL 宿主薄层。依据语句类型和作用域区分表、别名、过程名、临时表和游标。拒绝把 `Command` 当已结构化结果。ASE 连接名、默认数据库和 owner 未知时保留名称与解析状态。若真实语料发现大量关键 ASE 语法欠缺，再对照 [General SQL Parser ASE](https://docs.sqlparser.com/reference/sql-syntax/sybasease/) 的实际读写输出与许可。 [SAP ASE Transact-SQL 手册](https://help.sap.com/doc/a613023fbc2b1014adfee53d56f9f704/16.0.3.12/en-US/SAP_ASE_Transact_SQL_Users_Guide_en.pdf)

### Graphify 读写边与定位

在 `graphifyy==0.9.123` 上，将同一 `program → table` 配上 `reads:L8` 与 `writes:L10`，经 `build(..., directed=True, dedup=False)`、`to_json(...)` 后得到 `DiGraph`，仅有 `writes:L10`。内建 COBOL 提取器在另一样例给出 COPY 引用和字面量 CALL 候选，未给出 SQL 表或 CICS LINK 关系。

改为 `PROGRAM → SELECT/UPDATE 语句 → TABLE`，同一路径写出了 4 节点、4 边，读回时两条关系分别仍为 `L8`、`L10`。`graphify path DEMO billing.dbo.payment --graph statement-graph.json` 返回两跳路径。两条路线等长时，最短路径查询显示其中一条。`graphify explain billing.dbo.payment --graph statement-graph.json` 同时列出读和写及原始行号。按应用或段落聚合可在 Factory 查询层按事实派生。 [Graphify 构建源码](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/build.py) · [发布包](https://pypi.org/project/graphifyy/0.9.123/)

## 实施设计

### 1. WP-00 先产证据，再处理 PR

- **Tier 0 旧构建证据包**。由旧构建负责人通过现有 WP-00 入口，按构建单元收集原始源和 include 的身份与哈希、平台和实际工具版本、去敏后的参数和 COPY 解析结果、`cobpre` 产物、NetCOBOL listing、构建成功状态及可用的源码映射。按部署环境、构建配置指纹和源 commit 定位。清单在具体构建范围内证明有哪些文本参与编译及符号引用，调用动态目标与数据库执行证据来自其他输入。对于 listing，确认目标版本实际启用 `SOURCE`、`COPY`、`XREF` 及清单输出设置。Fujitsu 的 COPY 限定号和 listing 行号先映射再当源码证据，缺失或截断输出须留诊断。保留预编译前的 SQL，生成的 COBOL 可以用于证明 include 选择和转换结果。 [NetCOBOL 用户指南](https://software.fujitsu.com/jp/manual/manualfiles/m170002/b1wd3306/02enz000/b1wd-3306-02enz0.pdf) · [SAP ESQL/COBOL 使用说明](https://help.sap.com/doc/c28f26b2af684bf6b21ecf3febf4cc9b/16.0.4.4/en-US/Embedded_SQL_COBOL_Programmers_Guide_en.pdf)
- **Tier 1 PR 静态分析**。继承已知构建配置，扫描变更单元及 COPY、DDL 的反向消费者。源文件、传递 copybook、搜索优先级或配置变动后，旧证据仍可用于历史基线，当前 PR 结论须标为静态推导直至匹配新构建。解析器按物理字节和版本处理 fixed/free、`@OPTIONS/SRF`、库文本格式、嵌套 COPY 和伪文本。先按字面量、续行和注释切出 EXEC，再送入 WASM。配置或范围不明时报告哪部分无法核验。样例规则按目标编译器实际出现的写法逐项补。
- **库对象快照与实际观测并行导入**。DBA 提供环境、实例、数据库、owner、对象和时间绑定的 SP / View / Trigger 定义与目录，以及版本适配的 audit/MDA 导出。用授权给定的观测记录离线核验，不在查询时连接生产 ASE。保留采样范围、归属依据、截断或缺失状态。

### 2. 补齐两类传递依赖

- **数据库对象链**。同一 ASE 抽取接口接 COBOL ESQL 和导出的 DDL。为过程调用、视图底表、触发器挂载及触发条件建直接事实，然后沿链计算传递的 READ/WRITE。示例路径 `应用 → COBOL 程序 → sp_post → v_due → payment`，反查 `payment` 时返回应用并展示路径。表更新触发审计表写入时，路径带 INSERT/UPDATE/DELETE 条件和触发器状态；`inserted/deleted` 作为触发上下文，不算共享实体。按环境、ASE 实例、库、owner 和对象解析身份，保留跨库、临时作用域、未知 owner、不可见 DDL 与动态 SQL 的诊断。用 `sp_depends/sysdepends` 补对象校验，因其有跨库和对象创建顺序的覆盖限制。 [SAP sp_depends](https://help.sap.com/docs/SAP_ASE/6b96eacf67e2493db9bad4b2f26a9539/ab5e9df0bc2b1014bca4bea9e2b222c1.html)
- **DDL 解析以对象级验收。** 本地 SQLGlot 30.35.0 的 `tsql` 解析了样例 CREATE VIEW 和过程体，但样例 CREATE TRIGGER 降级为无表结构的 `Command`，`EXEC (@sql)` 的 `Execute` AST 还将变量表示为 Table 节点。先从目录取触发器挂载和事件，用 TypeScript 拆受支持的 DDL 外壳与语句，按语法作用域选用 AST。识别不全的对象发出覆盖缺口和相关原始位置，避免把变量当数据库对象。Node/WASM 可用 [sqllens](https://github.com/NiclasOlofsson/sqllens) 或 [Polyglot](https://github.com/tobilg/polyglot) 做一次真实 DDL 小样验证。二者公开范围是 T-SQL，当前没有 ASE 覆盖实测。最多选一个日常 SQL 后端。
- **动态 CALL 先做有上限的数据流。** 在过程内沿实际控制流，用能证明在该次入口已初始化的 `VALUE` 和到达 `CALL` 的字面量 `MOVE` 传播目标。对跨调用保留的 WORKING-STORAGE，不默认每次回到初始值。所有可达分支一致且中途无可能写入时输出单一推导目标；多个分支给出有限候选；未覆盖路径、别名覆盖、`REDEFINES`、不透明的 BY REFERENCE 写入或超限时标未知。针对 MOVE 到 CALL 至少返回两个源码范围，跨程序同名入口由构建/部署映射消歧。未知率按到达调用统计，不以猜测补满。

- **调度与部署入口**。首期按实际 Solaris/Linux 资产串起 `AutoSys JIL / crontab → shell/wrapper → 可执行件 → 编译单元`，分别标注作业前置条件和程序执行关系；仅凭脚本文件名对齐 `PROGRAM-ID` 会漏掉包装脚本、别名与环境变量。CICS 与 z/OS JCL 仅在确认存在对应资产时接入。

### 3. Factory 数据模型、双端集成与用户体验

- **关系级拓扑，证据级明细。** SQLite 首期存 `entity`、`dependency_fact`、`evidence`、`observation` 及版本化快照（`manifest.json` + `facts.jsonl` 批次发布；`copybook_reverse_deps` 由事实与搜索顺序派生）。依赖表保留每个操作和证据，API 按同一快照、环境、端点和直接关系语义聚合边（如 `ops: ["READ","WRITE"]`、去重后的静态语句数、分页证据入口与独立运行频次）。程序到表的直接依赖保持一跳，过程、视图和触发器保留真实跳数。SQLite 合成样例已验证同一对节点两种操作及证据都能读回，反向查询能经过程和视图找到上游作业。Graphify 按需从已发布快照导出，Factory 计算口径以账本为准；局部取证场景可按需导出语句节点视图。 [Graphify 构建](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/build.py) · [Graphify 序列化](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/export.py)
- **CLI 与服务端双端协同。**
  - **本地 CLI（`packages/cli`）**：与 CI 共用同一 TS/WASM 扫描器。提供 `factory scan`（支持 `--listing`、`--cobpre`、`--push` 幂等批次上传）、`factory graph --local`（单仓离线查询，返回与远端同构的结果并标明单仓覆盖范围）以及升级后的 `factory verify`（保留 WP-00 等确定性检查，基于 diff 反查 COPY/DDL/部署消费者并撤销删改旧事实，WP-04 绑定可查询的中央快照与证据；离线单仓扫描不签发跨仓 Cutover 放行结论）。
  - **中央服务端（`packages/server`）**：现有 REST 请求体上限为 64 KiB，新增 `/api/ingest/facts` 与 `/api/ingest/mda` 采用分块或受控制品引用，校验范围与哈希后原子发布快照（同批重放幂等，迟到旧 head 不覆盖新 head）。GitHub webhook 验签并按 delivery 去重，仅触发后台索引。新增 `/api/facts/evidence` 提供边到语句级证据下钻，REST（UI/CLI）与只读 MCP（IDE/AgentCore）统一读取同一已发布快照。
  - **UI 真实读路径（`src/routes/CodeGraphPage.tsx`）**：彻底拆除前端本地 `CODEGRAPH_EDGES` 硬编码与空 claims 的示例回填；服务端在线时严格渲染服务端快照（含新增过程/视图节点与有效空快照），离线时才显式标示本地参考视图。
- **三个必防工程风险（纳入验收红线）。**
  1. **COPY 抢先遮蔽（Shadowing）**：搜索顺序 `A/`、`B/` 下旧版命中 `B/PAY.cpy`，PR 仅新增 `A/PAY.cpy` 时旧反向索引不含它却改变编译结果；增量索引须记录成员名、搜索顺序与解析上下文，搜索目录变动时按 profile 扩大重扫。
  2. **证据不足不等于“依赖已删除”**：触发器降级为 `Command` 或 DBA 导出遗漏对象时，集合差不能误报依赖消失；差异结果必须区分“已确认删除”和“本次无法核验”。同时 profile、DDL 或解析规则变更也须触发相关 OpenWiki Claim 过期。
  3. **Cutover 硬锁口径统一**：与 [high-level-design.md](high-level-design.md) 4.1 / 4.3 节对齐，将**直接与经确认的传递读写**（含只经触发器写入审计表的“只写不读”场景）全部纳入影响集，条件边、未知归属与有效豁免分列展示。
- **PR 工程师**先看到本次新增、消失和无法核验的依赖，对应受影响的应用、操作、环境及 Wave。点入一条关系才查看过程/视图路径、源码和构建依据。头部显示 PR head 与基线版本。构建证据过旧或覆盖缺失时明确展示允许确认的范围。打开 PR、查看表与使用本机 CLI 都复用同一份快照数据，不需要逐仓跑额外命令。
- **DBA / 应用 Owner**看到代码与运行观测交叉核验的结果。对同时命中、仅静态、仅观测及归属未明提供分开的处理入口。静态存在但没观测到仍保留在影响范围，并挂观测窗口。仅观测到时先核验归属、动态 SQL 和缺失源；共享账号无法归属时保留为“待认领”。MDA 历史表有配置与缓冲覆盖限制，`monSysStatement` 主要提供语句统计、批次和过程上下文，按目标版本结合 SQL 文本、对象审计及会话映射。显示观测的定义，区分语句命中与已提交写入。 [SAP 语句统计](https://help.sap.com/docs/SAP_ASE/a7b1bd3440ec44929fb80b25110dce17/aba7a619bc2b1014884986fcc79a5f72.html?version=16.0.0.0) · [历史监控缓冲](https://help.sap.com/docs/SAP_ASE/47901128010045f39cb226d28a0dc1f3/a8da677ebc2b1014813580c5ffd330e9.html) · [DML 对象审计](https://help.sap.com/docs/SAP_ASE/5dab57784305477e81a4a8f3555413b0/a94b5becbc2b1014bfc1e7063d578825.html)
- **SME**按业务域、交易流或批次查看核心规则。需要核对时同时展示一段源证据和一条 WP-00 基线样例，确认或纠正记为人员复核记录。原始构建、静态及运行观测在审计中保留。
- **迁移负责人**按表看 Owner、受影响 Wave 和未决风险，现有 Cutover 门禁保留。PoC 的输出为影响证据与覆盖状态，便于在不同工作阶段按已有门禁规则决策。OpenWiki 可在后续补跨应用解释，并从可复验的源码事实生成 Claims。它与共享表账本各自有明确用户入口。

## 首个交付与取舍

1. 选已有 WP-00 的 AutoSys / Sybase 批次应用，与 DBA 取得匹配的构建包、SP/View/Trigger DDL 及一段已知批次的观测。先验证一条 `JIL/crontab → shell → COBOL → 过程 → 视图 → 底表` 及带事件条件的触发写入路径（覆盖“只写不读”门禁），再加一个可回溯动态 CALL 和一个必须保留未知的 CALL。
2. 为同一应用做一份 PR 样例。更改过程引用或新增高优先级目录制造 COPY 抢先遮蔽后，验证增量与全量结果一致，Factory API / CLI / UI / MCP 返回同一快照、同一路径与证据（含新增过程节点与有效空快照验证），且静态和 DB 运行观测可同时查看。用两条不同覆盖范围的观测验证“未观测”与“无依赖”的区别。
3. 用真实 NetCOBOL 清单、SAP 预编译输出、DBA 对账和人工标注持续验收。按操作类型量化准确性、漏边、未解析、动态 CALL 误判为确定率和证据错位。第二套 OO/CICS 应用用于量化后续扩展需求。开源差分矩阵留在研究阶段。
4. 本阶段以现有工具与开源组件试点，DMS 不列为采购候选。`PARSE_FALLBACK` 记录受影响源码范围、对象与波及 Wave；LLM 仅输出带锚点候选关系，须具名复核人确认并与静态推导、运行观测分别展示。若出现可量化且影响关键 Wave 的 ASE 缺口，先以同一 DDL 和对账样例确认回报、部署约束及许可，再决定是否评估单一 SQL 组件。
