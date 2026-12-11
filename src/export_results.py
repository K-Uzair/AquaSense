"""Export validated AquaSense evaluation summary to results.json."""

from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional
import json

PIPELINE_VERSION = "2.0"


def write_results_json(
    out_path: Path,
    target: str,
    horizon_h: int,
    sites_train: List[str],
    sites_test: List[str],
    seeds: List[int],
    data_version: str,
    configs: List[Dict],
    per_site: List[Dict],
    coverage_by_sat_age: List[Dict],
    reliability: List[Dict],
    ablations: List[Dict],
    hypotheses: Dict[str, Dict],
    extra_meta: Optional[Dict] = None,
    extra: Optional[Dict] = None,
) -> Path:
    """Write results.json (Section 7 data contract + provenance extensions).

    `extra_meta` is merged into `meta` (synthetic flag, eval scope, data completeness, warnings, ...).
    `extra` adds top-level keys (e.g. coverage_in_distribution, reliability_in_distribution).
    """
    meta = {
        "target": target,
        "horizon_h": int(horizon_h),
        "sites_train": list(sites_train),
        "sites_test": list(sites_test),
        "seeds": [int(s) for s in seeds],
        "data_version": str(data_version),
        "pipeline_version": PIPELINE_VERSION,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "synthetic": False,
    }
    meta.update(extra_meta or {})
    payload = {
        "meta": meta,
        "configs": configs,
        "per_site": per_site,
        "coverage_by_sat_age": coverage_by_sat_age,
        "reliability": reliability,
        "ablations": ablations,
        "hypotheses": hypotheses,
    }
    payload.update(extra or {})
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2, default=float), encoding="utf-8")
    return out_path
