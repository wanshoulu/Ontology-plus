# evals — P1-1 双臂 NL2SQL 评测回归闭环

对照实验：**A 臂**（`ontology_grounding_enabled=false`，schema-only 检索）
vs **B 臂**（`true`，本体接地——术语/列属性/SQL 属性/meaning 索引全开，即产品默认）。
同一套中文黄金问题、同一部署后端、确定性判分（执行结果集对比，**不用 LLM judge**）。

## 文件

| 路径 | 说明 |
|---|---|
| `golden/wwi_zh.yaml` | 手写黄金题集（29 题 × 6 类：simple_aggregate / topn / join_filter / temporal / zh_semantics / subquery）。字段见文件头注释。**不要**往里写 expected。 |
| `golden/wwi_zh.expected.json` | 机器生成的期望值 sidecar（gold 结果集 + 事实串），由 `evals.capture` 产出。 |
| `protocol.py` | 纯函数（stdlib-only）：SSE 解析、行归一、结果集对比、require_tables 结构校验、事实包含、臂切换 SQL、报告渲染。 |
| `capture.py` | 对库执行全部 gold_sql，写 sidecar。 |
| `harness.py` | 跑测 CLI：翻臂 → 逐题发问（真实网关签名身份）→ 判分 → 审计核对 → JSON + Markdown 报告。退出时**总是**恢复 B 臂。 |
| `tests/test_protocol.py` | 离线单测（无 I/O）。 |

## 判分口径

1. **执行匹配（主指标）**：agent 最终 SQL 与 gold SQL 在同一库各自执行，
   结果集归一后对比（Decimal→float 六位、日期→ISO；gold 带 ORDER BY 则按序比，
   否则多重集合比）。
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

## 注意

- **臂切换是运行时配置**（`frontend.configurations` upsert，`is_flag_enabled`
  每次现读），无需重启；但两个 worker 子进程各自现读，无缓存一致性问题。
- harness 异常退出也会把旗标恢复为 B（产品默认）。跑测期间线上用户会命中
  A 臂语义——**评测窗口选低峰期**。
- LLM 为真实 DashScope `qwen-plus`：账户欠费（Arrearage）时 `--arm` 跑测会全
  错，`--selftest` 与 `capture` 不受影响。
- gold_sql 变更或 WWI 数据重灌后必须重跑 `capture`（sidecar 过期 = 判分错误）。
