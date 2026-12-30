# evals — P1-1 双臂 NL2SQL 评测回归闭环

对照实验：**A 臂**（`ontology_grounding_enabled=false`，schema-only 检索）
vs **B 臂**（`true`，本体接地——术语/列属性/SQL 属性/meaning 索引全开，即产品默认）。
同一套中文黄金问题、同一部署后端、确定性判分（执行结果集对比，**不用 LLM judge**）。

## 文件

| 路径 | 说明 |
|---|---|
| `golden/wwi_zh.yaml` | 手写黄金题集（29 题 × 6 类：simple_aggregate / topn / join_filter / temporal / zh_semantics / subquery）。字段见文件头注释。**不要**往里写 expected。 |
| `golden/bank_corp_zh.yaml` | 银行**对公营销**场景黄金题集（8 题：有效户计数/逾期借据/授信使用率TopN/交易流水TopN/存款流失/支行汇总/活动漏斗/交叉销售名单），跑在 `bankcorp` 库（`fixtures/bankcorp_seed.sql` 建库：corp schema 11 表，确定性种子，钩子数见文件头注释）。用法：`--golden evals/golden/bank_corp_zh.yaml --target-db bankcorp` + 对应 capture。 |
| `golden/wwi_zh.expected.json` | 机器生成的期望值 sidecar（gold 结果集 + 事实串），由 `evals.capture` 产出。 |
| `protocol.py` | 纯函数（stdlib-only）：SSE 解析、行归一、结果集对比、require_tables 结构校验、事实包含、臂切换 SQL、报告渲染。 |
| `capture.py` | 对库执行全部 gold_sql，写 sidecar。 |
| `harness.py` | 跑测 CLI：翻臂 → 逐题发问（真实网关签名身份）→ 判分 → 审计核对 → JSON + Markdown 报告。退出时**总是**恢复 B 臂。 |
| `tests/test_protocol.py` | 离线单测（无 I/O）。 |
| `check_leak_guard.py` | 防泄漏守卫：golden 问题 vs 已存 CustomAnalysis（VQR 召回集）的归一化双向子串检测——**golden 题永不进召回集**，否则评测测的是复制粘贴不是接地能力。违规 exit 1；进 CI / 每轮评测前跑。 |

## 判分口径

1. **执行匹配（主指标）**：agent 最终 SQL 与 gold SQL 在同一库各自执行，
   结果集归一后对比（Decimal→float 六位、日期→ISO；gold 带 ORDER BY 则按序比，
   否则多重集合比）。

   **列集口径（M1 决策，2026-12）**：严格位置匹配——列数、列序、值必须与
   gold 完全一致；**额外列、缺列、列序调换都判错**（对齐 Genie Chat 判分
   "额外列=Bad"：企业 BI 最常见的静默失败就是口径漂移多带列；我们的 gold
   SQL 手工编写、列集最小，严格是可达的）。明确**不采用** Spider 2.0-Lite
   的"必需列包含、额外列不罚"宽松口径——两种口径分数不可比、调优方向相反，
   只选一个写死在这里。列**名**不比较（别名无害）。若未来发现严格口径误杀
   正确答案，补救是加一个"必需列包含"**诊断性第二指标**（只报告不进门禁），
   而不是放松主指标。测试见 `tests/test_protocol.py::TestComparison`。
2. **require_tables（结构校验）**：结果集无法区分选表对错的题（如 zh-001
   两张 customers 行数相同），用 sqlglot 解析 agent SQL 核对必须引用的表。
3. **事实包含**：`facts_mode: contains` 的题，sidecar 里 gold 首行标量串必须
   出现在自然语言答案里（大小写不敏感、容忍千分位逗号）。
4. **审计落库**：每题核对 P0-1 的 `frontend.conversation_analytics` 行
   （status='ok'、sql 非空、target_db 正确）。

## 运行（服务器，backend 容器内）

```bash
# 0) 代码进容器：镜像已含 evals/（重建时自动拷入）；临时迭代可
#    docker compose -f ... cp evals auto-ontology:/app/
# 1) 生成期望值（WWI 库可达即可，不依赖 LLM）
docker compose $CF exec -T auto-ontology python -m evals.capture < /dev/null
# 2) 基建自检（不调 LLM）：健康/网关头/翻臂往返/WWI/sidecar/审计表
docker compose $CF exec -T auto-ontology python -m evals.harness --selftest < /dev/null
# 3) 完整双臂跑测（需要可用 LLM；29 题 × 2 臂）
docker compose $CF exec -T auto-ontology python -m evals.harness --arm both \
    --out /tmp/eval-results.json --report /tmp/eval-report.md < /dev/null
# 单臂 / 子集
docker compose $CF exec -T auto-ontology python -m evals.harness --arm B --only zh-001,zh-002
```

环境变量覆盖：`EVAL_BASE_URL`（默认 `http://127.0.0.1:3001`，容器内直连）、
`EVAL_USER_ID`（默认服务器 admin UUID）、`EVAL_WWI_DB`（默认 `wideworldimporters`）。

## Stub 模式（无 LLM 配额时的全链路自测）

`evals/stub/sitecustomize.py` 在解释器启动时给 **backend 容器**的
`llm_invoke` 工厂打补丁：仅当容器以 `CHAT_STUB_ENABLED=1` 启动 **且**
`/tmp/chat_stub_tool.json`（或 `$CHAT_STUB_TOOL_FILE`）存在时，
`get_llm_client` / `get_non_reasoning_llm_client` 返回一个脚本化模型，按
轮次重放文件里的 tool call 脚本（格式：`{"calls": [{"name": "retrieve",
"args": {"query": "sales.customers"}}, {"name": "submit", "args": {"sql":
..., "response": ...}}, ...]}`，单 call 的 `{"name", "args"}` 也兼容）；
其余情况与原生行为完全一致。**双开关缺一不可**：没有环境变量的部署上，
评测中断残留的 stub 文件完全惰性，绝无可能劫持真实用户流量。生产代码
零改动；只补 backend 容器（ingestion 的语义编译不受影响）；删除该文件
即还原——stub 模型带**自愈回退**：文件消失后，被 worker 缓存的 stub
实例会现场构建真实客户端转发，无需重启（重启一次可回到完全原生路径）。
注意 ReAct loop 的反幻觉门：**submit 引用的表必须先 retrieve 过**
（"Not in view" 拒绝），所以 harness 自动为 gold SQL 的每张表生成一次
精确名 retrieve，再跟两次相同 submit（fanout/空结果拒绝对同一 SQL 只触发
一次）。

安装（幂等；**容器 recreate 后需重跑**，restart 不用）：

```bash
# 第 0 步：让 backend 以 stub 模式 recreate（docker-compose.yml 已内置
# CHAT_STUB_ENABLED 透传；.env 或 shell 二选一）。跑完全套后 `up -d`
# 一次（不带变量）recreate 回惰性，残留文件从此无害。
CHAT_STUB_ENABLED=1 docker compose $CF up -d auto-ontology
# 先确认没有已存在的 sitecustomize
docker compose $CF exec -T auto-ontology python -c "import sitecustomize" < /dev/null
docker compose $CF cp evals/stub/sitecustomize.py \
    auto-ontology:/opt/venv/lib/python3.12/site-packages/sitecustomize.py
docker compose $CF restart auto-ontology   # sitecustomize 只在解释器启动时加载
```

全链路自测（默认只跑 agg-001 一题；`--only` 可选题）：

```bash
# 注意：worker 在启动时模块级构建并缓存 LLM 客户端
# （retrieval/text_to_sql/main.py:52-62），所以种子 stub 文件必须在
# restart 之前写入；跑完删文件即可——stub 实例的自愈回退会现场构建
# 真实客户端，无需第二次 restart（介意残留补丁路径可再 restart 一次）。
# restart ~30s 服务闪断，选低峰窗口。
docker compose $CF exec -T auto-ontology python -c "
import json; open('/tmp/chat_stub_tool.json', 'w').write(json.dumps(
    {'name': 'submit', 'args': {'sql': 'SELECT 1', 'response': 'seed'}}))" < /dev/null
docker compose $CF restart auto-ontology   # 等 healthy
docker compose $CF exec -T auto-ontology python -m evals.harness --stub-chain < /dev/null
docker compose $CF exec -T auto-ontology rm -f /tmp/chat_stub_tool.json < /dev/null
# 收尾：撤掉 stub 模式（不带变量 recreate；此后即使文件意外残留也完全惰性）
docker compose $CF up -d auto-ontology
```

覆盖：HTTP → 网关签名身份 → ReAct loop → submit 校验 → 真实 SQL 执行 →
SSE 解析 → 执行匹配判分 → 事实包含 → P0-1 审计行核对。全程不调用任何
LLM，欠费/断网均可跑。stub 文件被 worker 缓存的 stub 模型**每次调用时
重读**，harness 逐题改写文件即可逐题换 gold SQL，无需再次重启。
stub 只发一次 `submit`（不检索），因此
answer-synthesis（默认关）与 evidence-conflict（仅对携带 evidence 的
episode 触发）等旁路 LLM 调用天然不在链路上；`resolve_follow_up` 对无
history 的请求直接短路（follow_up.py:47），也不会碰到 LLM。

**Stub 模式的两个已知绕过**（都是欠费环境的产物，文档化而非隐藏）：
① 查询 embedding 用 sha256 确定性假向量顶替（`retriever.embed_query`）；
② 向量库为空时 `retrieve` 连精确表名都命不中，in-view 反幻觉门
（`run_sql.tables_not_shown`）在 stub 激活期间放行。该门自身由 react
单测（1500+）与实跑 LLM 的双臂评测覆盖，stub-chain 只验证传输与判分链。

## 注意

- **臂切换是运行时配置**（`frontend.configurations` upsert，`is_flag_enabled`
  每次现读），无需重启；但两个 worker 子进程各自现读，无缓存一致性问题。
- harness 异常退出也会把旗标恢复为 B（产品默认）。跑测期间线上用户会命中
  A 臂语义——**评测窗口选低峰期**。
- LLM 为真实 DashScope `qwen-plus`：账户欠费（Arrearage）时 `--arm` 跑测会全
  错，`--selftest` 与 `capture` 不受影响。
- gold_sql 变更或 WWI 数据重灌后必须重跑 `capture`（sidecar 过期 = 判分错误）。
