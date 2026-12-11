"""Fetch continuous (instantaneous) water-quality records from USGS.

Primary path: the modernised USGS Water Data API (``dataretrieval.waterdata``).
Fallback path: legacy NWIS WaterServices (``dataretrieval.nwis``), which USGS is
decommissioning in early 2027. A failed download marks the site incomplete and never
fills synthetic defaults.
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional
import logging

import pandas as pd

logger = logging.getLogger(__name__)

# Canonical USGS parameter codes mapped to AquaSense variable names
USGS_PARAMS: Dict[str, str] = {
    "00010": "water_temp_c",
    "00095": "conductance_us_cm",
    "00300": "dissolved_oxygen_mg_l",
    "00400": "ph",
    "63680": "turbidity",
}

OUT_COLS = ["site_id", "modality", "variable", "timestamp", "value", "source_flag"]


@dataclass
class FetchStatus:
    site_id: str
    complete: bool
    rows: int
    cache_path: Optional[Path]
    error: Optional[str] = None
    source: str = "cache"
    variables: Optional[List[str]] = None


def _empty() -> pd.DataFrame:
    return pd.DataFrame(columns=OUT_COLS)


def _chunk_ranges(start_date: str, end_date: str, days: int = 180) -> List[tuple]:
    """Split a date range into chunks so each API call stays small and resumable."""
    s, e = pd.Timestamp(start_date), pd.Timestamp(end_date)
    out, cur = [], s
    while cur <= e:
        nxt = min(cur + pd.Timedelta(days=days - 1), e)
        out.append((cur.strftime("%Y-%m-%d"), nxt.strftime("%Y-%m-%d")))
        cur = nxt + pd.Timedelta(days=1)
    return out


def _normalize_waterdata_frame(raw_df: pd.DataFrame, site_id: str, param_map: Dict[str, str]) -> pd.DataFrame:
    """Convert the long-format Water Data API table into AquaSense's tidy observation table."""
    if raw_df is None or raw_df.empty:
        return _empty()
    work = raw_df.copy()
    ts = pd.to_datetime(work["time"], utc=True, errors="coerce")
    vals = pd.to_numeric(work["value"], errors="coerce")
    pcode = work["parameter_code"].astype(str)
    flag = work["approval_status"].astype(str) if "approval_status" in work.columns else pd.Series([""] * len(work), index=work.index)
    out = pd.DataFrame(
        {
            "site_id": site_id,
            "modality": "iot",
            "variable": pcode.map(param_map),
            "timestamp": ts,
            "value": vals,
            "source_flag": flag,
        }
    )
    out = out.dropna(subset=["variable", "timestamp", "value"])
    return out.sort_values("timestamp").reset_index(drop=True)[OUT_COLS]


def _normalize_nwis_frame(raw_df: pd.DataFrame, site_id: str, param_map: Dict[str, str]) -> pd.DataFrame:
    """Convert the legacy wide NWIS DataFrame into a tidy long observation table."""
    work = raw_df.reset_index()
    time_col = "datetime" if "datetime" in work.columns else work.columns[0]
    ts = pd.to_datetime(work[time_col], utc=True, errors="coerce")

    records = []
    for pcode, var_name in param_map.items():
        matching = [c for c in work.columns if str(c).startswith(pcode) and not str(c).endswith("_cd")]
        if not matching:
            continue
        val_col = matching[0]
        cd_col = f"{val_col}_cd"
        vals = pd.to_numeric(work[val_col], errors="coerce")
        codes = work[cd_col].astype(str) if cd_col in work.columns else pd.Series([""] * len(work))
        sub = pd.DataFrame(
            {"site_id": site_id, "modality": "iot", "variable": var_name, "timestamp": ts, "value": vals, "source_flag": codes}
        )
        records.append(sub.dropna(subset=["timestamp", "value"]))
    if not records:
        return _empty()
    out = pd.concat(records, ignore_index=True)
    return out.sort_values("timestamp").reset_index(drop=True)[OUT_COLS]


def _fetch_waterdata(site_id: str, start_date: str, end_date: str, param_map: Dict[str, str]) -> pd.DataFrame:
    from dataretrieval import waterdata  # imported lazily so unit tests run offline

    frames = []
    for a, b in _chunk_ranges(start_date, end_date):
        df, _ = waterdata.get_continuous(
            monitoring_location_id=f"USGS-{site_id}",
            parameter_code=list(param_map.keys()),
            time=f"{a}T00:00:00Z/{b}T23:59:59Z",
        )
        if df is not None and not df.empty:
            frames.append(df)
    if not frames:
        return _empty()
    return _normalize_waterdata_frame(pd.concat(frames, ignore_index=True), site_id, param_map)


def _fetch_legacy_nwis(site_id: str, start_date: str, end_date: str, param_map: Dict[str, str]) -> pd.DataFrame:
    from dataretrieval import nwis  # legacy WaterServices (being decommissioned 2027)

    raw_df, _ = nwis.get_iv(sites=site_id, parameterCd=list(param_map.keys()), start=start_date, end=end_date)
    if raw_df is None or raw_df.empty:
        return _empty()
    return _normalize_nwis_frame(raw_df, site_id, param_map)


def fetch_nwis_site(
    site_id: str,
    start_iso: str,
    end_iso: str,
    cache_dir: Path,
    params: Optional[Dict[str, str]] = None,
    force: bool = False,
    source: str = "waterdata",
) -> tuple[pd.DataFrame, FetchStatus]:
    """Download continuous values and cache to parquet.

    ``source`` is "waterdata" (default, with automatic legacy fallback) or "nwis".
    If every route fails the site is marked incomplete; nothing is ever imputed.
    """
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    out_path = cache_dir / f"nwis_{site_id}.parquet"
    param_map = params or USGS_PARAMS

    if out_path.exists() and not force:
        df = pd.read_parquet(out_path)
        return df, FetchStatus(
            site_id=site_id, complete=not df.empty, rows=len(df), cache_path=out_path,
            variables=sorted(df["variable"].unique().tolist()) if not df.empty else [],
        )

    start_date, end_date = start_iso[:10], end_iso[:10]
    routes = ["waterdata", "nwis"] if source == "waterdata" else ["nwis"]
    errors, df, used = [], _empty(), "none"
    for route in routes:
        try:
            fn = _fetch_waterdata if route == "waterdata" else _fetch_legacy_nwis
            df = fn(site_id, start_date, end_date, param_map)
        except ImportError as exc:
            errors.append(f"{route}: dataretrieval not installed/too old ({exc})")
            continue
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{route}: {exc}")
            continue
        if not df.empty:
            used = route
            break
        errors.append(f"{route}: empty result")

    if df.empty:
        msg = f"USGS fetch failed for {site_id}: " + " | ".join(errors)
        logger.error(msg)
        return _empty(), FetchStatus(site_id=site_id, complete=False, rows=0, cache_path=None, error=msg)

    target_name = param_map.get("63680", "turbidity")
    if target_name not in set(df["variable"]):
        msg = f"{site_id}: no turbidity (63680) records returned for {start_date}..{end_date}"
        logger.error(msg)
        return df, FetchStatus(site_id=site_id, complete=False, rows=len(df), cache_path=None, error=msg, source=used,
                               variables=sorted(df["variable"].unique().tolist()))

    df.to_parquet(out_path, index=False)
    return df, FetchStatus(site_id=site_id, complete=True, rows=len(df), cache_path=out_path, source=used,
                           variables=sorted(df["variable"].unique().tolist()))
