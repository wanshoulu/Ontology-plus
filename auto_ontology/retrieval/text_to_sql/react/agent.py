# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""The pipeline step that answers a question with one ReAct episode.

It hands a query to ``format_and_respond`` in the shape that node reads, ends
the run itself with a KumoRFM prediction's response, or hands off to
``unconstructable_sql_response`` when the episode ends without an answer.
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Dict

from langchain_core.messages import AIMessage

from auto_ontology.dal.sql_attribute_reviews import incompatible_reviewed_sql
from auto_ontology.retrieval.text_to_sql.base import BaseAgent, record_thought
from auto_ontology.retrieval.text_to_sql.models import (
    SQLGenerationModel,
    is_placeholder_string,
)
from auto_ontology.retrieval.text_to_sql.react import evidence_conflict
from auto_ontology.retrieval.text_to_sql.react.answer_synthesis import (
    synthesize_answer,
)
from auto_ontology.retrieval.text_to_sql.react.config import answer_synthesis_enabled
from auto_ontology.retrieval.text_to_sql.react.context import ToolContext
from auto_ontology.retrieval.text_to_sql.react.loop import run_episode
from auto_ontology.retrieval.text_to_sql.react.mode import ToolName, episode_mode
from auto_ontology.retrieval.text_to_sql.react.provenance import custom_analyses_used
from auto_ontology.retrieval.text_to_sql.react.run_sql import connector_for
from auto_ontology.retrieval.text_to_sql.state import (
    AgentState,
    resolve_sources,
    get_standalone_question,
)

STEP_NAME = "react_sql_agent"

_UNANSWERED = (
    "我没能根据现有数据写出能回答该问题的查询。"
    "请尝试换一种说法，或指明你指的是哪张表或哪个指标。"
)

_MODEL_ERROR = (
    "模型服务暂时不可用（例如配额不足、账户欠费或网络故障），本次未能作答。"
    "请稍后重试；若持续出现，请联系管理员检查模型 API 配置与账户状态。"
)

_NO_ASSUMPTIONS = "除问题本身所述外，无需额外假设。"
_SNAPSHOT = (
    "该 SQL 不读取任何表：它陈述的是早前查询在当前数据中得到的结果，"
    "数据变化时不会重新计算答案。"
)
_SLICED_ROWS = (
    "查询返回的行数超过系统上限，结果已截断；如需完整数据，"
    "请在问题中限定范围或排序后分批查询。"
)


def _tool_thought(call: dict[str, Any]) -> str:
    args = call.get("args") or {}
    name = call.get("name")
    if name == ToolName.RETRIEVE and args.get("purpose") == "information":
        return f"正在查阅数据目录：{args.get('query') or '全部'}"
    if name == ToolName.RETRIEVE and args.get("purpose") == "conversation":
        return f"正在翻阅历史对话：{args.get('query', '')}"
    if name == ToolName.RETRIEVE:
        return f"正在搜索：{args.get('query', '')}"
    if name == ToolName.READ_TURN:
        return f"正在阅读对话 {args.get('conversation', '')} 的第 {args.get('turn', '')} 轮。"
    if name == ToolName.SUBJECTS:
        return "正在列出历史对话的主题。"
    if name == ToolName.OUTLINE:
        return "正在按顺序梳理历史对话。"
    if name == ToolName.NOTES:
        return "正在阅读历史对话的笔记。"
    if name == ToolName.RUN_SQL and str(args.get("final")).lower() != "true":
        return "正在运行查询以核对数据。"
    if name == ToolName.PREDICT:
        return "正在使用 KumoRFM 进行预测。"
    if name == ToolName.GREP:
        return f"正在已保存的结果中搜索：{args.get('pattern', '')}"
    if name == ToolName.SUBMIT and not str(args.get("sql") or "").strip():
        return "正在根据已有记录作答，无需查询。"
    return "正在提交最终查询。"


def tables_in_database(tables: list[dict], database_name: str) -> list[dict]:
    """*tables* of *database_name*, ignoring case as routing does, plus untagged ones."""
    wanted = database_name.casefold()
    return [
        t
        for t in tables
        if not t.get("database_name") or str(t["database_name"]).casefold() == wanted
    ]


class ReactSQLAgent(BaseAgent):
    """Answer the question by letting the model search, query and submit."""

    def __init__(self) -> None:
        super().__init__("react_sql_agent", failure_decision="unconstructable")

    def validate_input(self, state: AgentState) -> bool:
        # Connectors only when there is querying to do. An episode that answers
        # from the catalog or from past conversations needs no warehouse, which
        # is the only way a database that holds transcripts and no tables can
        # be asked anything at all.
        if not state.get("initial_question"):
            return False
        return (
            bool(state.get("connectors")) or not resolve_sources(state)["calculation"]
        )

    def execute(self, state: AgentState) -> Dict[str, Any]:
        path_state = dict(state.get("path_state") or {})
        sources = resolve_sources(state)
        ctx = ToolContext(
            connectors=list(state.get("connectors") or []),
            database_name=path_state.get("target_db"),
            database_chosen=path_state.get(
                "target_db_chosen", bool(path_state.get("target_db"))
            ),
            memory_owner=state.get("memory_owner"),
            row_filters=state.get("row_filters"),
            calculation_answers=sources["calculation"],
            information_answers=sources["information"],
            conversation_answers=sources["conversation"],
            question=get_standalone_question(state),
            evidence=state.get("evidence") or "",
            prediction_llm=state.get("llm"),
            custom_prompts=state.get("custom_prompts") or "",
            incompatible_reviewed_sql=incompatible_reviewed_sql,
        )
        connector = connector_for(ctx)
        dialect = getattr(connector, "dialect", None)
        result = run_episode(
            state.get("reasoning_llm") or state["llm"],
            ctx,
            question=get_standalone_question(state),
            evidence=state.get("evidence"),
            dialect=dialect,
            mode=episode_mode(state.get("prediction_override")),
            custom_prompts=state.get("custom_prompts"),
            sql_examples=state.get("sql_examples"),
            value_anchors=state.get("value_anchors"),
            shorten_answer=bool(state.get("shorten_answer")),
        )

        for step in result.trajectory:
            for call in step.get("tool_calls") or []:
                record_thought(path_state, STEP_NAME, _tool_thought(call))
        path_state["react_trajectory"] = result.trajectory
        path_state["react_end_reason"] = result.reason
        # What the answer said it rests on, sorted against what was shown.
        # Beside the trajectory rather than in it: the trajectory is what the
        # model saw, and this is what was made of it afterwards. Cleared first:
        # path_state arrives from the turn before, and its record is not this one's.
        path_state.pop("react_citations", None)
        path_state.pop("react_unread_refused", None)
        if ctx.citations is not None:
            path_state["react_citations"] = asdict(ctx.citations)
        if ctx.unread_refused:
            path_state["react_unread_refused"] = list(ctx.unread_refused)
        path_state["relevant_tables"] = list(ctx.seen_tables.values())

        if result.prediction is not None:
            response = result.prediction.response
            markdown = str(response.get("response") or "")
            path_state["formatted_response"] = markdown
            # A prediction runs no SQL, so saved analyses stop at "retrieved".
            response = {
                **response,
                "custom_analyses_used": custom_analyses_used(ctx, None, dialect),
            }
            path_state["final_response"] = response
            if not result.prediction.answered:
                path_state["target_db"] = None
            elif result.prediction.database:
                path_state["target_db"] = result.prediction.database
            return {
                "decision": "predicted",
                "messages": list(state.get("messages") or [])
                + [AIMessage(content=markdown)],
                "path_state": path_state,
            }

        submission = result.submission
        path_state["sql_is_snapshot"] = bool(submission and submission.snapshot)
        if submission is None:
            self.logger.info("ReAct episode ended without an answer: %s", result.reason)
            # A model outage must not read as a question the data cannot
            # answer: rephrasing will not help when the model is unreachable.
            fallback = _MODEL_ERROR if result.reason == "model_error" else _UNANSWERED
            path_state["unconstructable_explanation"] = (
                ctx.prediction_refusal or fallback
            )
            # Machine-readable marker so analytics can tell an outage from an
            # unanswerable question: only when the fallback text (not a
            # prediction refusal) is what the user will see.
            if result.reason == "model_error" and not ctx.prediction_refusal:
                path_state["error_kind"] = "model_error"
            path_state["custom_analyses_used"] = custom_analyses_used(
                ctx, None, dialect
            )
            return {"decision": "unconstructable", "path_state": path_state}

        if submission.db_response is None:
            # Nothing ran on a database the episode only defaulted to, and the
            # answer may rest on another one's memory: naming it would file the
            # answer there.
            if not ctx.database_chosen:
                path_state["target_db"] = None
            path_state["formatted_response"] = submission.response
            path_state["final_response"] = {
                "response": submission.response,
                "sql_code": "",
                "sql_columns": [],
                "custom_analyses_used": custom_analyses_used(ctx, None, dialect),
                "sql_response_from_db": None,
            }
            return {
                "decision": "information_answer",
                "messages": list(state.get("messages") or [])
                + [AIMessage(content=submission.response)],
                "path_state": path_state,
            }

        if ctx.submitted_database:
            path_state["relevant_tables"] = tables_in_database(
                path_state["relevant_tables"], ctx.submitted_database
            )
            path_state["target_db"] = ctx.submitted_database
        path_state["sql_code"] = submission.sql
        analyses_used = custom_analyses_used(ctx, submission.sql, dialect)
        if answer_synthesis_enabled():
            # ``state["llm"]`` is the non-reasoning client (``text_to_sql.main``
            # builds it with ``get_non_reasoning_llm_client``); the reasoning model
            # is ``state["reasoning_llm"]`` and stays on the loop. If the
            # non-reasoning call fails, ``invoke_with_structured_output`` retries
            # once on the reasoning model before synthesis gives up to the
            # rows-only answer.
            # A stub draft is no answer at all here either: synthesis can
            # keep the draft verbatim when the result exceeds its preview,
            # so normalise it to an empty draft before calling — its
            # empty-draft fallback then provides the result prose, as the
            # synthesis-off path already does below.
            draft = (
                submission.response
                if submission.response
                and not is_placeholder_string(submission.response)
                else ""
            )
            answer = synthesize_answer(
                state["llm"],
                question=get_standalone_question(state),
                sql=submission.sql,
                draft=draft,
                assumptions=submission.assumptions,
                result=submission.db_response.result,
                sliced=bool(getattr(submission.db_response, "sliced", False)),
                semantic_metadata={
                    "relevant_tables": path_state["relevant_tables"],
                    "custom_analyses_used": analyses_used,
                },
            )
        else:
            # Off by default: the answer is what the model wrote at ``submit``.
            # A stub draft is no answer at all: it falls back to the result
            # prose, as an empty one does, before any conflict note is
            # appended — otherwise the note alone would let the ellipsis
            # through as the answer.
            answer = (
                submission.response
                if submission.response
                and not is_placeholder_string(submission.response)
                else "以下是查询结果。"
            )
            # Synthesis discloses its own truncation; this branch must
            # disclose it itself, or a capped payload reads as complete.
            if getattr(submission.db_response, "sliced", False):
                answer = f"{answer}\n\n{_SLICED_ROWS}"
        assumptions = submission.assumptions
        if submission.snapshot:
            # Added here rather than asked of synthesis, which can drop it.
            answer = f"{answer}\n\n{_SNAPSHOT}"
            assumptions = f"{assumptions}\n{_SNAPSHOT}".strip()
        if ctx.evidence_conflicts_applied:
            # Same reason: an answer that follows evidence the question
            # contradicts must say so, whoever wrote its words.
            note = evidence_conflict.answer_note(ctx.evidence_conflicts_applied)
            answer = f"{answer}\n\n{note}"
            assumptions = f"{assumptions}\n{note}".strip()
        if ctx.evidence_conflicts_mixed:
            # Same reason, neutrally: one ratio follows the evidence's
            # basis and another follows the question's, so the answer
            # must not claim it follows either side — but it must say
            # the two conflict, or the user gets the conflicting
            # number with no disclosure at all.
            note = evidence_conflict.mixed_basis_note(ctx.evidence_conflicts_mixed)
            answer = f"{answer}\n\n{note}"
            assumptions = f"{assumptions}\n{note}".strip()
        population_conflicts = evidence_conflict.episode_population_conflicts(ctx)
        if population_conflicts:
            # Same reason again, and the note is neutral — both phrases
            # are grounded in the two texts, so it is true whichever
            # population the query used and never claims a side was
            # followed. Without it, an answer under a population conflict
            # could present its number as if the two inputs agreed.
            note = evidence_conflict.population_note(population_conflicts)
            answer = f"{answer}\n\n{note}"
            assumptions = f"{assumptions}\n{note}".strip()
        path_state["sql_generation_result"] = SQLGenerationModel(
            thought=assumptions or _NO_ASSUMPTIONS,
            sql_code=submission.sql,
            response=answer,
        )
        path_state["sql_response_from_db"] = submission.db_response.result
        path_state["custom_analyses_used"] = analyses_used
        path_state.setdefault("candidates", [])
        return {"decision": "valid_sql", "path_state": path_state}
