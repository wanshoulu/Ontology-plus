# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Adapt NIM wire payloads to the open-source SDM ``KumoRelational`` model.

This is the shim's only heavyweight module: ``sdm``/``torch`` are imported
lazily inside :meth:`SDMRunner.ensure_loaded`, so the pure helpers here
(stype mapping, timestamp normalisation, label canonicalisation) stay unit
testable everywhere and the FastAPI app can be constructed even when SDM is
not installed — its endpoints then answer 503 until the imports succeed.

The vendored engine trains KumoRFM per request (no server-side model cache
in the wire protocol), so the runner keeps no model state between calls:
every :meth:`SDMRunner.run` builds tensors, constructs a fresh
``KumoRelational`` and serialises the call through a lock.
"""

from __future__ import annotations

import logging
import math
import os
import threading
import uuid
from typing import Any, Mapping, Sequence

from . import wire
from .wire import DecodedTable, ParsedTask, WireError

__all__ = [
    "MODEL_ID",
    "SDMRunner",
    "SDMUnavailableError",
    "canonical_label",
    "sdm_stype_for",
    "strip_timestamp_z",
]

logger = logging.getLogger(__name__)

#: The ``model`` id the wire contract pins for Kumo Relational endpoints;
#: the vendored client only warns on a mismatch, but we answer exactly.
MODEL_ID = "kumo-relational"

_DEFAULT_NUM_HOPS = 1
_DEFAULT_SEED = 0
#: Hard ceiling for ``inference_config.num_estimators``: the shim trains in
#: process, and an estimator count that big is a typo, not a request.
_MAX_NUM_ESTIMATORS = 64

#: Wire stype -> SDM stype. The wire spelling of the identifier stype is
#: uppercase ``ID``; matching happens after ``.lower()``. Stypes without an
#: entry (multicategorical, sequence, image, unsupported) have no SDM
#: equivalent, so the column is dropped from the tensor instead of guessed at.
_WIRE_STYPE_TO_SDM: dict[str, str] = {
    "numerical": "numerical",
    "categorical": "categorical",
    "id": "id",
    "timestamp": "datetime",
    "text": "categorical",
}

#: Wire dtype -> SDM stype for columns whose schema entry carries no stype
#: (plain feature columns; the engine only pins stypes for special ones).
_DTYPE_TO_SDM_STYPE: dict[str, str | None] = {
    "bool": "categorical",
    "int64": "numerical",
    "float32": "numerical",
    "float64": "numerical",
    "string": "categorical",
    "timestamp[us]": "datetime",
    # List cells have no single SDM stype; the column is dropped.
    "stringlist": None,
}


class SDMUnavailableError(RuntimeError):
    """``sdm``/``torch`` are missing or broken in this process."""


def sdm_stype_for(dtype: str, stype_override: str | None) -> str | None:
    """The SDM stype for one wire column, or ``None`` to drop the column."""
    if stype_override is not None:
        return _WIRE_STYPE_TO_SDM.get(stype_override.strip().lower())
    return _DTYPE_TO_SDM_STYPE.get(dtype)


def strip_timestamp_z(value: Any) -> Any:
    """Drop a trailing ``Z`` from an ISO-8601 wire timestamp.

    The engine normalises ``timestamp[us]`` cells to UTC and appends ``Z``;
    SDM's ``datetime`` stype parses plain ISO strings. Everything the wire
    carries is already UTC, so the suffix is noise.
    """
    if isinstance(value, str) and value[-1:] in ("Z", "z"):
        return value[:-1]
    return value


def canonical_label(raw: str, classes: Sequence[str] | None) -> str:
    """Map one SDM output label back onto the wire class label.

    SDM names classification output columns ``str(unique_target_value)`` —
    ``"True"``/``"False"`` for a bool target while the wire contract says
    ``"true"``/``"false"``. Exact matches win; otherwise the first
    case-insensitive match among the declared classes.
    """
    if not classes:
        return raw
    for label in classes:
        if label == raw:
            return label
    folded = raw.casefold()
    for label in classes:
        if label.casefold() == folded:
            return label
    return raw


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int | None) -> int | None:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        logger.warning("Ignoring non-integer %s=%r", name, raw)
        return default


def _table_stypes(table: DecodedTable) -> dict[str, str]:
    """SDM stype per usable column; unmappable columns are dropped."""
    stypes: dict[str, str] = {}
    for column in table.columns:
        mapped = sdm_stype_for(
            table.dtypes.get(column, ""), table.stypes.get(column)
        )
        if mapped is not None:
            stypes[column] = mapped
    return stypes


def _table_columns(
    table: DecodedTable, stypes: Mapping[str, str]
) -> dict[str, list[Any]]:
    """Column data for ``TableTensor.from_columns``, timestamps normalised."""
    data: dict[str, list[Any]] = {}
    for column, stype in stypes.items():
        values = table.data[column]
        if stype == "datetime":
            values = [strip_timestamp_z(value) for value in values]
        data[column] = values
    return data


def _finite_float(value: Any, *, where: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise RuntimeError(f"{where}: non-finite SDM output {value!r}")
    return number


class SDMRunner:
    """Serve one NIM ``/v1/predictions`` payload with a fresh SDM model.

    Construction is cheap and side-effect free; :meth:`ensure_loaded` does
    the heavy imports and raises :class:`SDMUnavailableError` when they are
    missing. Environment knobs (read at construction):
    ``KUMO_LOCAL_NIM_PRETRAINED``, ``KUMO_LOCAL_NIM_CHECKPOINT``,
    ``KUMO_LOCAL_NIM_NUM_HOPS``, ``KUMO_LOCAL_NIM_SEED``,
    ``KUMO_LOCAL_NIM_NUM_ESTIMATORS``, ``KUMO_LOCAL_NIM_DEVICE``.
    """

    def __init__(
        self,
        *,
        device: str | None = None,
        pretrained: bool | None = None,
        checkpoint: str | None = None,
        num_hops: int | None = None,
        seed: int | None = None,
        num_estimators: int | None = None,
        max_num_estimators: int | None = None,
    ) -> None:
        self._device = device or os.environ.get("KUMO_LOCAL_NIM_DEVICE", "cpu")
        self._pretrained = (
            _env_flag("KUMO_LOCAL_NIM_PRETRAINED") if pretrained is None else bool(pretrained)
        )
        self._checkpoint = (
            checkpoint
            or os.environ.get("KUMO_LOCAL_NIM_CHECKPOINT", "").strip()
            or None
        )
        self._num_hops = (
            num_hops
            if num_hops is not None
            else _env_int("KUMO_LOCAL_NIM_NUM_HOPS", _DEFAULT_NUM_HOPS)
        )
        self._seed = (
            seed if seed is not None else _env_int("KUMO_LOCAL_NIM_SEED", _DEFAULT_SEED)
        )
        self._num_estimators = (
            num_estimators
            if num_estimators is not None
            else _env_int("KUMO_LOCAL_NIM_NUM_ESTIMATORS", None)
        )
        self._max_num_estimators = int(max_num_estimators or _MAX_NUM_ESTIMATORS)
        self._lock = threading.Lock()
        self._loaded = False
        self._torch: Any = None
        self._table_tensor: Any = None
        self._related_tables: Any = None
        self._kumo_relational: Any = None

    # -- lifecycle ---------------------------------------------------------

    def ensure_loaded(self) -> None:
        """Import ``torch``/``sdm`` once; raise if they are unavailable."""
        with self._lock:
            if self._loaded:
                return
            try:
                import torch
                from sdm import RelatedTables, TableTensor
                from sdm.models import KumoRelational
            except Exception as error:  # noqa: BLE001 - any import failure
                raise SDMUnavailableError(
                    f"SDM is not importable in this process: {error}"
                ) from error
            self._torch = torch
            self._table_tensor = TableTensor
            self._related_tables = RelatedTables
            self._kumo_relational = KumoRelational
            self._loaded = True
            logger.info(
                "Local Kumo Relational shim ready (torch %s, device %s)",
                getattr(torch, "__version__", "?"),
                self._device,
            )

    # -- request handling ---------------------------------------------------

    def run(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        """Execute one merged payload and build the NIM response dict.

        Raises :class:`WireError` (mapped to 4xx/501 by the service) for
        contract violations, :class:`SDMUnavailableError` (503) for missing
        imports and :class:`RuntimeError` (500) for internal inconsistencies.
        """
        if not isinstance(payload, Mapping):
            raise WireError("request payload must be a JSON object")
        self.ensure_loaded()
        task = wire.parse_task(self._section(payload, "task"))
        # Touch sdm_task before any heavy decoding: unsupported wire kinds
        # (ranking, forecasting, link prediction) become a clean 501.
        sdm_task_name = task.sdm_task
        schema = self._section(payload, "schema")
        context = self._section(payload, "context")
        predict = self._section(payload, "predict")
        fields = self._output_fields(payload, task)
        num_estimators = self._num_estimators_for(payload)

        instance_spec = schema.get("instance_table")
        if instance_spec is not None and not isinstance(instance_spec, Mapping):
            raise WireError("schema.instance_table: expected an object")
        instance_spec = instance_spec or {}
        primary_key = str(instance_spec.get("primary_key") or "instance_id")
        instance_columns = instance_spec.get("columns")

        ctx_instance = self._decode(
            context, "instance_table", "context", instance_columns
        )
        qry_instance = self._decode(
            predict, "instance_table", "predict", instance_columns, primary_key
        )
        if not task.target_column:
            raise WireError("task.target.column_name is required")
        ctx_stypes = _table_stypes(ctx_instance)
        if task.target_column not in ctx_stypes:
            raise WireError(
                f"context.instance_table: target column "
                f"{task.target_column!r} is missing or has no SDM-compatible "
                "stype"
            )
        qry_stypes = {
            column: stype
            for column, stype in _table_stypes(qry_instance).items()
            if column != task.target_column
        }
        if not qry_stypes:
            raise WireError(
                "predict.instance_table has no SDM-compatible columns"
            )

        related_specs = schema.get("related_tables") or {}
        if not isinstance(related_specs, Mapping):
            raise WireError("schema.related_tables: expected an object")
        parsed = wire.parse_relationships(schema.get("relationships") or [])
        ctx_related = self._decode_related(
            context, "context", related_specs
        )
        qry_related = self._decode_related(
            predict, "predict", related_specs
        )
        if bool(ctx_related) != bool(qry_related):
            raise WireError(
                "context and predict must both carry related tables or "
                "neither (SDM consumes them as a pair)"
            )

        ids = qry_instance.column(primary_key, where="predict.instance_table")

        frame = self._predict(
            sdm_task_name=sdm_task_name,
            target_column=task.target_column,
            ctx_instance=ctx_instance,
            ctx_stypes=ctx_stypes,
            qry_instance=qry_instance,
            qry_stypes=qry_stypes,
            ctx_related=ctx_related,
            qry_related=qry_related,
            parsed=parsed,
            num_estimators=num_estimators,
        )

        predictions = self._predictions(task, frame, ids, fields)
        metadata: dict[str, Any] = {"task_kind": task.kind}
        if not task.is_classification:
            metadata["output_type"] = (
                "quantiles" if "quantiles" in fields else "median"
            )
        return {
            "id": uuid.uuid4().hex,
            "model": MODEL_ID,
            "predictions": predictions,
            "metadata": metadata,
        }

    # -- payload plumbing ----------------------------------------------------

    @staticmethod
    def _section(payload: Mapping[str, Any], key: str) -> Mapping[str, Any]:
        value = payload.get(key)
        if not isinstance(value, Mapping):
            raise WireError(f"{key}: missing or not a JSON object")
        return value

    @staticmethod
    def _decode(
        section: Mapping[str, Any],
        key: str,
        where: str,
        columns_spec: Any,
        primary_key: str | None = None,
    ) -> DecodedTable:
        if key not in section:
            raise WireError(f"{where}.{key}: missing")
        return wire.decode_table(
            section[key],
            name=key,
            where=f"{where}.{key}",
            columns_spec=columns_spec if isinstance(columns_spec, Mapping) else None,
            primary_key=primary_key,
        )

    def _decode_related(
        self,
        section: Mapping[str, Any],
        where: str,
        related_specs: Mapping[str, Any],
    ) -> dict[str, tuple[DecodedTable, dict[str, str]]]:
        payload = section.get("related_tables") or {}
        if not isinstance(payload, Mapping):
            raise WireError(f"{where}.related_tables: expected an object")
        decoded: dict[str, tuple[DecodedTable, dict[str, str]]] = {}
        for name, table_payload in payload.items():
            table_name = str(name)
            spec = related_specs.get(table_name)
            columns_spec = (
                spec.get("columns") if isinstance(spec, Mapping) else None
            )
            table = wire.decode_table(
                table_payload,
                name=table_name,
                where=f"{where}.related_tables.{table_name}",
                columns_spec=(
                    columns_spec if isinstance(columns_spec, Mapping) else None
                ),
            )
            stypes = _table_stypes(table)
            if not stypes:
                logger.warning(
                    "%s.related_tables.%s has no SDM-compatible columns; "
                    "skipping the table",
                    where,
                    table_name,
                )
                continue
            decoded[table_name] = (table, stypes)
        return decoded

    @staticmethod
    def _output_fields(
        payload: Mapping[str, Any], task: ParsedTask
    ) -> frozenset[str]:
        output = payload.get("output")
        if isinstance(output, Mapping):
            fields = output.get("fields")
            if isinstance(fields, Sequence) and not isinstance(
                fields, (str, bytes)
            ):
                return frozenset(str(field) for field in fields)
        if task.is_classification:
            return frozenset({"prediction", "probabilities"})
        return frozenset({"prediction"})

    def _num_estimators_for(self, payload: Mapping[str, Any]) -> int | None:
        inference = payload.get("inference")
        config: Any = None
        if isinstance(inference, Mapping):
            config = inference.get("inference_config")
        requested: Any = None
        if isinstance(config, Mapping):
            requested = config.get("num_estimators")
        value = self._num_estimators
        if isinstance(requested, bool):
            requested = None
        if isinstance(requested, int):
            value = requested
        elif isinstance(requested, str) and requested.strip().isdigit():
            value = int(requested)
        if value is None:
            return None
        if value < 1 or value > self._max_num_estimators:
            clamped = min(max(value, 1), self._max_num_estimators)
            logger.warning(
                "num_estimators=%s outside 1..%d; clamping to %d",
                value,
                self._max_num_estimators,
                clamped,
            )
            value = clamped
        return value

    # -- SDM execution --------------------------------------------------------

    def _pretrained_arg(self) -> Any:
        return self._checkpoint or self._pretrained

    def _related_tables_obj(
        self,
        related: Mapping[str, tuple[DecodedTable, dict[str, str]]],
        parsed: wire.ParsedRelationships,
    ) -> Any:
        tensors: dict[str, Any] = {}
        for name, (table, stypes) in related.items():
            tensors[name] = self._table_tensor.from_columns(
                _table_columns(table, stypes), stypes=dict(stypes)
            )
        relationships = tuple(
            {
                "left_table": item["left_table"],
                "left_columns": tuple(item["left_columns"]),
                "right_table": item["right_table"],
                "right_columns": tuple(item["right_columns"]),
            }
            for item in parsed.relationships
        )
        task_links = tuple(
            {
                "task_columns": tuple(item["task_columns"]),
                "table": item["table"],
                "table_columns": tuple(item["table_columns"]),
            }
            for item in parsed.task_links
        )
        if len(task_links) > 1:
            logger.warning(
                "SDM consumes exactly one task link; keeping the link to %r "
                "and dropping %d more",
                task_links[0]["table"],
                len(task_links) - 1,
            )
            task_links = task_links[:1]
        return self._related_tables(
            tables=tensors,
            relationships=relationships,
            task_links=task_links,
        )

    def _predict(
        self,
        *,
        sdm_task_name: str,
        target_column: str,
        ctx_instance: DecodedTable,
        ctx_stypes: Mapping[str, str],
        qry_instance: DecodedTable,
        qry_stypes: Mapping[str, str],
        ctx_related: Mapping[str, tuple[DecodedTable, dict[str, str]]],
        qry_related: Mapping[str, tuple[DecodedTable, dict[str, str]]],
        parsed: wire.ParsedRelationships,
        num_estimators: int | None,
    ) -> Any:
        with self._lock:
            torch = self._torch
            torch.manual_seed(self._seed)
            ctx_tensor = self._table_tensor.from_columns(
                _table_columns(ctx_instance, ctx_stypes),
                stypes=dict(ctx_stypes),
            )
            qry_tensor = self._table_tensor.from_columns(
                _table_columns(qry_instance, qry_stypes),
                stypes=dict(qry_stypes),
            )
            model = self._kumo_relational(
                task=sdm_task_name, pretrained=self._pretrained_arg()
            )
            call: dict[str, Any] = {
                "x_context": ctx_tensor.drop_columns([target_column]),
                "y_context": ctx_tensor[:, target_column],
                "x_query": qry_tensor,
                "num_hops": self._num_hops,
                "generator": torch.Generator().manual_seed(self._seed),
            }
            if ctx_related and qry_related:
                call["related_context_tables"] = self._related_tables_obj(
                    ctx_related, parsed
                )
                call["related_query_tables"] = self._related_tables_obj(
                    qry_related, parsed
                )
            if num_estimators is None:
                output = model(**call)
                return output.to_pandas()
            try:
                output = model(**call, num_estimators=num_estimators)
            except TypeError:
                logger.warning(
                    "KumoRelational rejected num_estimators=%s; retrying "
                    "without it",
                    num_estimators,
                )
                output = model(**call)
            return output.to_pandas()

    # -- response mapping ------------------------------------------------------

    def _predictions(
        self,
        task: ParsedTask,
        frame: Any,
        ids: Sequence[Any],
        fields: frozenset[str],
    ) -> list[dict[str, Any]]:
        if len(frame) != len(ids):
            raise RuntimeError(
                f"SDM returned {len(frame)} rows for {len(ids)} query rows"
            )
        predictions: list[dict[str, Any]] = []
        for index in range(len(ids)):
            row = frame.iloc[index]
            item: dict[str, Any] = {
                "id": str(ids[index]),
                "row_index": index,
            }
            if task.is_classification:
                label, probabilities = self._classification_row(task, row, index)
                item["prediction"] = label
                if "probabilities" in fields:
                    item["probabilities"] = probabilities
            else:
                prediction, quantiles = self._regression_row(row, index)
                item["prediction"] = prediction
                if "quantiles" in fields:
                    item["quantiles"] = quantiles
            predictions.append(item)
        return predictions

    @staticmethod
    def _classification_row(
        task: ParsedTask, row: Any, index: int
    ) -> tuple[str, dict[str, float]]:
        probabilities: dict[str, float] = {}
        for column in row.index:
            probabilities[str(column)] = _finite_float(
                row[column], where=f"prediction[{index}].probabilities.{column}"
            )
        if not probabilities:
            raise RuntimeError(
                f"prediction[{index}]: SDM classification output has no "
                "columns"
            )
        best = max(probabilities, key=lambda key: probabilities[key])
        return canonical_label(best, task.classes), {
            canonical_label(column, task.classes): value
            for column, value in probabilities.items()
        }

    @staticmethod
    def _regression_row(row: Any, index: int) -> tuple[float, dict[str, float]]:
        quantiles: dict[str, float] = {}
        for column in row.index:
            quantiles[str(column)] = _finite_float(
                row[column], where=f"prediction[{index}].quantiles.{column}"
            )
        if not quantiles:
            raise RuntimeError(
                f"prediction[{index}]: SDM regression output has no columns"
            )
        if "q500" in quantiles:
            return quantiles["q500"], quantiles
        columns = sorted(quantiles)
        return quantiles[columns[len(columns) // 2]], quantiles
