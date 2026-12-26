# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Decode the Kumo Relational NIM wire format into plain Python.

The vendored engine serializes every table as
``{"format": "arrays", "columns": [...], "rows": [[cell, ...]]}`` with cells
encoded per the column's wire dtype (``bool``, ``int64``, ``float32``,
``float64``, ``string``, ``stringlist``, ``timestamp[us]``). This module is
the shim's only authority on that encoding; it never imports ``sdm`` or
``torch``, so it stays unit-testable anywhere.

Timestamps arrive as ISO-8601 strings and are kept as strings here — the
SDM adapter decides how to hand them to ``TableTensor``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Sequence

__all__ = [
    "DecodedTable",
    "ParsedTask",
    "WireError",
    "decode_table",
    "parse_relationships",
    "parse_task",
    "supported_task_kinds",
]

#: Task kinds the local SDM-backed service can serve. The wire protocol also
#: defines ranking/temporal-link-prediction/forecasting; the SDM
#: ``KumoRelational`` model does not implement them, and the service answers
#: those with a problem document instead of guessing.
_SUPPORTED_TASK_KINDS = frozenset(
    {
        "classification",
        "binary_classification",
        "multiclass_classification",
        "regression",
    }
)

_WIRE_DTYPES = frozenset(
    {"bool", "int64", "float32", "float64", "string", "stringlist", "timestamp[us]"}
)


def supported_task_kinds() -> frozenset[str]:
    return _SUPPORTED_TASK_KINDS


class WireError(ValueError):
    """A request that does not match the NIM wire contract.

    ``status`` is the HTTP status the service should answer with; malformed
    bodies are 400, semantically unsupported ones 501.
    """

    def __init__(self, message: str, *, status: int = 400, invalid_params: list[str] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.invalid_params = invalid_params or []


def _decode_cell(dtype: str, value: Any, *, where: str) -> Any:
    if value is None:
        return None
    try:
        if dtype == "bool":
            return bool(value)
        if dtype == "int64":
            return int(value)
        if dtype in ("float32", "float64"):
            return float(value)
        if dtype == "string":
            return str(value)
        if dtype == "stringlist":
            if not isinstance(value, Sequence) or isinstance(value, (str, bytes)):
                raise TypeError("expected a list of strings")
            return [str(item) for item in value]
        if dtype == "timestamp[us]":
            # Wire form is an ISO-8601 string; keep it verbatim.
            return str(value)
    except (TypeError, ValueError) as error:
        raise WireError(f"{where}: cannot decode {value!r} as {dtype}: {error}") from error
    raise WireError(f"{where}: unknown wire dtype {dtype!r}")


@dataclass(frozen=True)
class DecodedTable:
    """One wire table, column-oriented."""

    name: str
    columns: tuple[str, ...]
    dtypes: dict[str, str] = field(default_factory=dict)
    stypes: dict[str, str] = field(default_factory=dict)
    data: dict[str, list[Any]] = field(default_factory=dict)
    primary_key: str | None = None

    @property
    def num_rows(self) -> int:
        if not self.columns:
            return 0
        return len(self.data[self.columns[0]])

    def column(self, name: str, *, where: str) -> list[Any]:
        if name not in self.data:
            raise WireError(
                f"{where}: column {name!r} is missing; present: {list(self.columns)}"
            )
        return self.data[name]

    def without_columns(self, names: Sequence[str]) -> "DecodedTable":
        keep = [c for c in self.columns if c not in set(names)]
        return DecodedTable(
            name=self.name,
            columns=tuple(keep),
            dtypes={c: self.dtypes[c] for c in keep if c in self.dtypes},
            stypes={c: self.stypes[c] for c in keep if c in self.stypes},
            data={c: self.data[c] for c in keep},
            primary_key=self.primary_key,
        )

    def slice_rows(self, start: int, stop: int) -> "DecodedTable":
        return DecodedTable(
            name=self.name,
            columns=self.columns,
            dtypes=dict(self.dtypes),
            stypes=dict(self.stypes),
            data={c: self.data[c][start:stop] for c in self.columns},
            primary_key=self.primary_key,
        )


def decode_table(
    payload: Mapping[str, Any],
    *,
    name: str,
    where: str,
    columns_spec: Mapping[str, Any] | None = None,
    primary_key: str | None = None,
) -> DecodedTable:
    """Decode one ``{format: arrays, columns, rows}`` wire table.

    ``columns_spec`` is the schema section for this table
    (``{column: {dtype, stype?, nullable?}}``); when present it is the
    authority on dtypes and stypes. Without it, dtypes are inferred from the
    first row (good enough for the shim's own tests, never for production
    payloads, which always carry a schema).
    """
    if not isinstance(payload, Mapping):
        raise WireError(f"{where}: table must be an object")
    fmt = payload.get("format")
    if fmt != "arrays":
        raise WireError(f"{where}: unsupported table format {fmt!r} (expected 'arrays')")
    columns = payload.get("columns")
    rows = payload.get("rows")
    if not isinstance(columns, Sequence) or isinstance(columns, (str, bytes)):
        raise WireError(f"{where}: 'columns' must be a list of names")
    if not isinstance(rows, Sequence) or isinstance(rows, (str, bytes)):
        raise WireError(f"{where}: 'rows' must be a list of row arrays")
    names = [str(c) for c in columns]
    if len(set(names)) != len(names):
        raise WireError(f"{where}: duplicate column names in {names}")

    dtypes: dict[str, str] = {}
    stypes: dict[str, str] = {}
    for column_name in names:
        spec = (columns_spec or {}).get(column_name) or {}
        dtype = str(spec.get("dtype") or "")
        if dtype and dtype not in _WIRE_DTYPES:
            raise WireError(f"{where}.{column_name}: unknown wire dtype {dtype!r}")
        dtypes[column_name] = dtype
        stype = spec.get("stype")
        if stype is not None:
            stypes[column_name] = str(stype)

    data: dict[str, list[Any]] = {c: [] for c in names}
    for row_number, row in enumerate(rows):
        if not isinstance(row, Sequence) or isinstance(row, (str, bytes)):
            raise WireError(f"{where}: row {row_number} must be an array")
        if len(row) != len(names):
            raise WireError(
                f"{where}: row {row_number} has {len(row)} cells, expected {len(names)}"
            )
        for column_name, cell in zip(names, row):
            dtype = dtypes[column_name]
            if not dtype:
                dtype = _infer_dtype(cell)
                dtypes[column_name] = dtype
            data[column_name].append(
                _decode_cell(dtype, cell, where=f"{where}.{column_name}[{row_number}]")
            )
    return DecodedTable(
        name=name,
        columns=tuple(names),
        dtypes=dtypes,
        stypes=stypes,
        data=data,
        primary_key=primary_key,
    )


def _infer_dtype(cell: Any) -> str:
    if isinstance(cell, bool):
        return "bool"
    if isinstance(cell, int):
        return "int64"
    if isinstance(cell, float):
        return "float64"
    if isinstance(cell, list):
        return "stringlist"
    return "string"


@dataclass(frozen=True)
class ParsedTask:
    kind: str
    target_column: str | None
    target_dtype: str | None
    classes: tuple[str, ...] | None
    positive_class: str | None
    entity_table_names: tuple[str, ...]
    anchor_time_column: str | None
    top_k: int | None
    step_size: int | None
    num_forecasts: int | None

    @property
    def is_classification(self) -> bool:
        return self.kind in ("classification", "binary_classification", "multiclass_classification")

    @property
    def sdm_task(self) -> str:
        """The SDM ``KumoRelational`` task name for this wire kind."""
        if self.is_classification:
            return "classification"
        if self.kind == "regression":
            return "regression"
        raise WireError(
            f"task kind {self.kind!r} is not supported by the local inference "
            f"service (supported: {sorted(_SUPPORTED_TASK_KINDS)})",
            status=501,
        )


def parse_task(spec: Mapping[str, Any]) -> ParsedTask:
    if not isinstance(spec, Mapping):
        raise WireError("task: expected an object")
    kind = str(spec.get("kind") or "")
    target = spec.get("target") or {}
    if not isinstance(target, Mapping):
        raise WireError("task.target: expected an object")
    classes = target.get("classes")
    parsed_classes: tuple[str, ...] | None = None
    if classes is not None:
        if not isinstance(classes, Sequence) or isinstance(classes, (str, bytes)):
            raise WireError("task.target.classes: expected a list of class names")
        parsed_classes = tuple(str(c) for c in classes)
    entities = spec.get("entity_table_names") or []
    if not isinstance(entities, Sequence) or isinstance(entities, (str, bytes)):
        raise WireError("task.entity_table_names: expected a list")
    return ParsedTask(
        kind=kind,
        target_column=(str(target["column_name"]) if target.get("column_name") else None),
        target_dtype=(str(target["dtype"]) if target.get("dtype") else None),
        classes=parsed_classes,
        positive_class=(
            str(target["positive_class"]) if target.get("positive_class") is not None else None
        ),
        entity_table_names=tuple(str(e) for e in entities),
        anchor_time_column=(
            str(spec["anchor_time_column"]) if spec.get("anchor_time_column") else None
        ),
        top_k=(int(spec["top_k"]) if spec.get("top_k") is not None else None),
        step_size=(int(spec["step_size"]) if spec.get("step_size") is not None else None),
        num_forecasts=(
            int(spec["num_forecasts"]) if spec.get("num_forecasts") is not None else None
        ),
    )


@dataclass(frozen=True)
class ParsedRelationships:
    """The wire relationship list split the way SDM wants it."""

    task_links: tuple[dict[str, Any], ...]
    relationships: tuple[dict[str, Any], ...]


def parse_relationships(specs: Sequence[Any]) -> ParsedRelationships:
    """Split wire relationship specs into SDM task links and FK joins.

    A spec without ``source_table`` links the task (instance) table to an
    entity table — that is SDM's ``task_links``. A spec with ``source_table``
    is a foreign-key join between related tables — SDM's ``relationships``.
    """
    task_links: list[dict[str, Any]] = []
    relationships: list[dict[str, Any]] = []
    for index, spec in enumerate(specs or []):
        if not isinstance(spec, Mapping):
            raise WireError(f"schema.relationships[{index}]: expected an object")
        where = f"schema.relationships[{index}]"
        target_table = spec.get("target_table")
        target_columns = spec.get("target_columns") or []
        if not target_table or not isinstance(target_columns, Sequence) or not target_columns:
            raise WireError(f"{where}: needs target_table and non-empty target_columns")
        source_table = spec.get("source_table")
        if source_table in (None, ""):
            source_columns = spec.get("source_columns") or []
            if not isinstance(source_columns, Sequence) or not source_columns:
                raise WireError(f"{where}: task link needs non-empty source_columns")
            task_links.append(
                {
                    "task_columns": [str(c) for c in source_columns],
                    "table": str(target_table),
                    "table_columns": [str(c) for c in target_columns],
                }
            )
        else:
            source_columns = spec.get("source_columns") or []
            if not isinstance(source_columns, Sequence) or not source_columns:
                raise WireError(f"{where}: relationship needs non-empty source_columns")
            relationships.append(
                {
                    "left_table": str(source_table),
                    "left_columns": [str(c) for c in source_columns],
                    "right_table": str(target_table),
                    "right_columns": [str(c) for c in target_columns],
                }
            )
    return ParsedRelationships(
        task_links=tuple(task_links), relationships=tuple(relationships)
    )
