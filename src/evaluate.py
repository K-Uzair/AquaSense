"""End-to-end training, chronological + leave-site-out evaluation, CIs, tuning and ablations.

Run:   python -m src.evaluate --config config.yaml
Smoke: python -m src.evaluate --config config.yaml --synthetic --fast     (offline, results flagged synthetic)
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple
import argparse
import copy
import logging
import time

import numpy as np
import pandas as pd
import torch
import yaml

from src.conformal import (
    SplitConformalCalibrator,
    coverage_by_satellite_age,
    empirical_coverage,
    interval_score,
    reliability_curve,
)
from src.events import ObsIndex, grid_channels, grid_to_token_tensors, tokens_to_tensors
from src.export_results import write_results_json
from src.fetch_nwis import fetch_nwis_site
from src.fetch_s2 import fetch_sentinel2_site
from src.landuse import fetch_nlcd_site
from src.models.aquasense import AquaSenseNet, pinball_loss
from src.models.baselines import (
    GRUResampledBaseline,
    LightGBMResampledBaseline,
    pinball_np,
    predict_persistence,
    predict_seasonal_naive,
)
from src.qc import apply_iot_qc, apply_satellite_qc
from src.sites import get_site

logger = logging.getLogger(__name__)

MODALITY_SAT, MODALITY_LU = 1, 2


# ------------------------------------------------------------------------------------------------
# Metrics and block-bootstrap confidence intervals
# ------------------------------------------------------------------------------------------------
def mae(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.mean(np.abs(y_true - y_pred)))


def rmse(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.sqrt(np.mean((y_true - y_pred) ** 2)))


def nse(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    denom = float(np.sum((y_true - np.mean(y_true)) ** 2))
    if denom <= 1e-12:
        return 0.0
    return float(1.0 - np.sum((y_true - y_pred) ** 2) / denom)


def _block_index_sets(n: int, block_size: int, n_boot: int, seed: int) -> List[np.ndarray]:
    rng = np.random.default_rng(seed)
    blk = max(1, min(block_size, n))
    n_blocks = int(np.ceil(n / blk))
    sets = []
    for _ in range(n_boot):
        starts = rng.integers(0, max(1, n - blk + 1), size=n_blocks)
        sets.append(np.concatenate([np.arange(s, s + blk) for s in starts])[:n])
    return sets


def block_bootstrap_ci(y_true, y_pred, metric_fn, n_boot: int = 400, block_size: int = 24, seed: int = 0) -> Dict[str, object]:
    """Point estimate and 95% moving-block bootstrap CI."""
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    n = len(y_true)
    point = metric_fn(y_true, y_pred)
    if n < 4:
        return {"mean": round(point, 4), "ci": [round(point, 4), round(point, 4)]}
    vals = [metric_fn(y_true[i], y_pred[i]) for i in _block_index_sets(n, block_size, n_boot, seed)]
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return {"mean": round(float(point), 4), "ci": [round(float(lo), 4), round(float(hi), 4)]}


def block_bootstrap_stat(x: np.ndarray, n_boot: int = 400, block_size: int = 24, seed: int = 0) -> Dict[str, object]:
    """Block-bootstrap CI for the mean of a per-sample statistic."""
    x = np.asarray(x, dtype=float)
    n = len(x)
    point = float(np.mean(x))
    if n < 4:
        return {"diff_mean": round(point, 4), "ci": [round(point, 4), round(point, 4)]}
    vals = [float(np.mean(x[i])) for i in _block_index_sets(n, block_size, n_boot, seed)]
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return {"diff_mean": round(point, 4), "ci": [round(float(lo), 4), round(float(hi), 4)]}


def paired_diff_ci(y_true, pred_a, pred_b, n_boot: int = 400, block_size: int = 24, seed: int = 0) -> Dict[str, object]:
    """Block-bootstrap CI for MAE(A) - MAE(B); positive means B has lower error than A."""
    y_true = np.asarray(y_true, dtype=float)
    err_diff = np.abs(y_true - np.asarray(pred_a, dtype=float)) - np.abs(y_true - np.asarray(pred_b, dtype=float))
    return block_bootstrap_stat(err_diff, n_boot=n_boot, block_size=block_size, seed=seed)


def fit_norm_stats(train_obs: pd.DataFrame) -> Dict[str, Tuple[float, float]]:
    """Fit variable mean & std STRICTLY on training observations with quality_flag=='ok'."""
    stats: Dict[str, Tuple[float, float]] = {}
    ok = train_obs[train_obs["quality_flag"] == "ok"]
    for var, grp in ok.groupby("variable"):
        vals = grp["value"].to_numpy(dtype=float)
        vals = vals[np.isfinite(vals)]
        if len(vals) >= 2:
            stats[str(var)] = (float(np.mean(vals)), float(max(np.std(vals), 1e-3)))
    return stats


# ------------------------------------------------------------------------------------------------
# Data assembly
# ------------------------------------------------------------------------------------------------
def assemble_site_obs(site_id: str, cfg: dict) -> Tuple[Optional[pd.DataFrame], Dict[str, dict]]:
    """Load + QC all modalities for one site. Returns (obs or None, per-modality completeness)."""
    site = get_site(site_id)
    cache_dir = Path(cfg["paths"]["cache_dir"])
    start_iso, end_iso = cfg["splits"]["train_start"], cfg["splits"]["test_end"]
    dcfg = cfg.get("data", {})
    ee_project = dcfg.get("earth_engine_project") or None
    comp: Dict[str, dict] = {}

    iot_df, st = fetch_nwis_site(site_id, start_iso, end_iso, cache_dir, source=dcfg.get("source", "waterdata"))
    comp["iot"] = {"complete": bool(st.complete), "rows": int(st.rows), "source": st.source, "error": st.error,
                   "variables": st.variables or []}
    if not st.complete or iot_df.empty:
        return None, comp
    iot_df = apply_iot_qc(iot_df)

    s2_df, s2 = fetch_sentinel2_site(site, start_iso, end_iso, cache_dir, ee_project=ee_project)
    comp["satellite"] = {"complete": bool(s2.complete), "rows": int(s2.passes), "source": "earth-engine", "error": s2.error}
    parts = [iot_df[["site_id", "modality", "variable", "timestamp", "value", "quality_flag"]]]
    if s2.complete and not s2_df.empty:
        s2_qc = apply_satellite_qc(s2_df)
        s2_long = s2_qc[["site_id", "modality", "timestamp", "ndti", "quality_flag"]].rename(columns={"ndti": "value"})
        s2_long["variable"] = "ndti"
        parts.append(s2_long[["site_id", "modality", "variable", "timestamp", "value", "quality_flag"]])

    lu_df, lu = fetch_nlcd_site(site, cache_dir, ee_project=ee_project)
    comp["land_use"] = {"complete": bool(lu.complete), "rows": int(len(lu_df)), "source": "earth-engine", "error": lu.error}
    if lu.complete and not lu_df.empty:
        parts.append(lu_df[["site_id", "modality", "variable", "timestamp", "value", "quality_flag"]])

    merged = pd.concat(parts, ignore_index=True)
    merged["timestamp"] = pd.to_datetime(merged["timestamp"], utc=True)
    return merged.sort_values("timestamp").reset_index(drop=True), comp


# kept for backwards compatibility with the v1 name
def _assemble_site_obs(site_id: str, cfg: dict) -> Optional[pd.DataFrame]:
    return assemble_site_obs(site_id, cfg)[0]


@dataclass
class SampleDataset:
    tokens: Dict[str, np.ndarray]
    grid_vals: np.ndarray
    grid_mask: np.ndarray
    y: np.ndarray
    y_seasonal: np.ndarray
    sat_age_h: np.ndarray
    sites: np.ndarray
    origins: np.ndarray
    channels: Tuple[str, ...]

    def __len__(self) -> int:
        return len(self.y)

    def select(self, mask: np.ndarray) -> "SampleDataset":
        return SampleDataset(
            tokens={k: v[mask] for k, v in self.tokens.items()},
            grid_vals=self.grid_vals[mask], grid_mask=self.grid_mask[mask], y=self.y[mask],
            y_seasonal=self.y_seasonal[mask], sat_age_h=self.sat_age_h[mask], sites=self.sites[mask],
            origins=self.origins[mask], channels=self.channels,
        )


TOKEN_KEYS = ("modality_id", "variable_id", "value", "obs_mask", "pad_mask", "age_h")


def _empty_dataset(max_tokens: int, channels: Sequence[str], grid_len: int = 72) -> SampleDataset:
    return SampleDataset(
        tokens={
            "modality_id": np.zeros((0, max_tokens), dtype=np.int64),
            "variable_id": np.zeros((0, max_tokens), dtype=np.int64),
            "value": np.zeros((0, max_tokens), dtype=np.float32),
            "obs_mask": np.zeros((0, max_tokens), dtype=np.float32),
            "pad_mask": np.zeros((0, max_tokens), dtype=bool),
            "age_h": np.zeros((0, max_tokens), dtype=np.float32),
        },
        grid_vals=np.zeros((0, grid_len, len(channels)), dtype=np.float32),
        grid_mask=np.zeros((0, grid_len, len(channels)), dtype=np.float32),
        y=np.zeros((0,), dtype=np.float32), y_seasonal=np.zeros((0,), dtype=np.float32),
        sat_age_h=np.zeros((0,), dtype=np.float32), sites=np.array([], dtype=str),
        origins=np.array([], dtype="datetime64[ns]"), channels=tuple(channels),
    )


def build_samples(
    obs,
    target_var: str,
    origins: pd.DatetimeIndex,
    horizon_h: int,
    lookback_h: float,
    sat_lookback_h: float,
    norm_stats: Dict[str, Tuple[float, float]],
    latency_h: Optional[Dict[str, float]] = None,
    stale_iot_h: float = 48.0,
    seasonal_lag_h: float = 168.0,
    max_tokens: int = 192,
    quotas: Optional[Dict[str, int]] = None,
    recent_keep: int = 12,
) -> SampleDataset:
    """Create aligned native-token and resampled-grid samples for each forecast origin.

    `obs` is a long observation DataFrame or a prebuilt ObsIndex. Everything is built ONCE with all
    modalities; ablations are produced afterwards by masking modality tokens (see drop_modalities).
    """
    channels = tuple(grid_channels(target_var, True, True))
    idx = obs if isinstance(obs, ObsIndex) else (ObsIndex(obs, latency_h=latency_h) if len(obs) else None)
    if idx is None or not len(idx.obs):
        return _empty_dataset(max_tokens, channels)

    toks_l = {k: [] for k in TOKEN_KEYS}
    gv_l, gm_l, y_l, ys_l, sa_l, org_l = [], [], [], [], [], []
    for origin in origins:
        target_ts = origin + pd.Timedelta(hours=horizon_h)
        y = idx.value_near(target_var, target_ts, 1.5)
        if y is None or not np.isfinite(y):
            continue
        # Skip origins whose target stream is stale, matching the design specification
        if idx.last_ok_age_h(target_var, origin) > stale_iot_h:
            continue
        toks = idx.tokens_at(origin, lookback_h, sat_lookback_h, True, True, max_tokens, quotas, recent_keep)
        packed = tokens_to_tensors(toks, max_tokens, norm_stats, quotas, recent_keep)
        gv, gm = idx.grid_at(origin, 72, target_var, True, True, norm_stats)
        ys = idx.value_near(target_var, target_ts - pd.Timedelta(hours=seasonal_lag_h), 1.5)

        for k in TOKEN_KEYS:
            toks_l[k].append(packed[k])
        gv_l.append(gv)
        gm_l.append(gm)
        y_l.append(float(y))
        ys_l.append(float(ys) if ys is not None else np.nan)
        sa_l.append(idx.sat_age_h(origin))
        org_l.append(np.datetime64(pd.Timestamp(origin).tz_convert("UTC").tz_localize(None), "ns"))

    if not y_l:
        return _empty_dataset(max_tokens, channels)
    return SampleDataset(
        tokens={k: np.stack(v) for k, v in toks_l.items()},
        grid_vals=np.stack(gv_l), grid_mask=np.stack(gm_l),
        y=np.asarray(y_l, dtype=np.float32), y_seasonal=np.asarray(ys_l, dtype=np.float32),
        sat_age_h=np.asarray(sa_l, dtype=np.float32), sites=np.asarray([idx.site_id] * len(y_l)),
        origins=np.asarray(org_l, dtype="datetime64[ns]"), channels=channels,
    )


def concat_datasets(parts: List[SampleDataset]) -> SampleDataset:
    parts = [p for p in parts if len(p) > 0]
    if not parts:
        raise ValueError("no non-empty datasets")
    return SampleDataset(
        tokens={k: np.concatenate([p.tokens[k] for p in parts]) for k in parts[0].tokens},
        grid_vals=np.concatenate([p.grid_vals for p in parts]), grid_mask=np.concatenate([p.grid_mask for p in parts]),
        y=np.concatenate([p.y for p in parts]), y_seasonal=np.concatenate([p.y_seasonal for p in parts]),
        sat_age_h=np.concatenate([p.sat_age_h for p in parts]), sites=np.concatenate([p.sites for p in parts]),
        origins=np.concatenate([p.origins for p in parts]), channels=parts[0].channels,
    )


def drop_modalities(tokens: Dict[str, np.ndarray], drop_ids: Sequence[int]) -> Dict[str, np.ndarray]:
    """Ablate modalities by padding their tokens out (equivalent to never having built them)."""
    out = {k: v.copy() for k, v in tokens.items()}
    m = np.isin(out["modality_id"], list(drop_ids))
    out["pad_mask"] = out["pad_mask"] | m
    out["value"][m] = 0.0
    out["obs_mask"][m] = 0.0
    return out


def modality_presence(tokens: Dict[str, np.ndarray]) -> Dict[str, float]:
    """Fraction of samples that contain at least one usable satellite / any land-use token."""
    live = ~tokens["pad_mask"]
    sat = (live & (tokens["modality_id"] == MODALITY_SAT) & (tokens["obs_mask"] > 0)).any(axis=1)
    lu = (live & (tokens["modality_id"] == MODALITY_LU)).any(axis=1)
    return {"satellite": float(sat.mean()) if len(sat) else 0.0, "land_use": float(lu.mean()) if len(lu) else 0.0}


# ------------------------------------------------------------------------------------------------
# Target transform
# ------------------------------------------------------------------------------------------------
def make_transform(name: str) -> Tuple[Callable, Callable]:
    if name == "log1p":
        return (lambda x: np.log1p(np.clip(x, 0.0, None))), (lambda x: np.clip(np.expm1(x), 0.0, None))
    return (lambda x: np.asarray(x, dtype=float)), (lambda x: np.asarray(x, dtype=float))


# ------------------------------------------------------------------------------------------------
# Torch training helpers
# ------------------------------------------------------------------------------------------------
def token_inputs(tokens: Dict[str, np.ndarray]) -> Tuple[np.ndarray, ...]:
    return tuple(tokens[k] for k in TOKEN_KEYS)


def train_torch_model(model, inputs: Tuple[np.ndarray, ...], y_t: np.ndarray, epochs: int, batch_size: int,
                      lr: float, seed: int, is_aquasense: bool) -> float:
    from torch.utils.data import DataLoader, TensorDataset

    torch.manual_seed(seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = model.to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    tensors = [torch.from_numpy(np.ascontiguousarray(a)) for a in inputs] + [torch.from_numpy(np.asarray(y_t, dtype=np.float32))]
    gen = torch.Generator().manual_seed(seed)
    loader = DataLoader(TensorDataset(*tensors), batch_size=batch_size, shuffle=True, generator=gen)
    t0 = time.perf_counter()
    model.train()
    for _ in range(epochs):
        for batch in loader:
            batch = [b.to(device) for b in batch]
            opt.zero_grad()
            preds = model(*batch[:-1])[0] if is_aquasense else model(batch[0], batch[1])
            loss = pinball_loss(preds, batch[-1])
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
    return time.perf_counter() - t0


@torch.no_grad()
def predict_torch(model, inputs: Tuple[np.ndarray, ...], is_aquasense: bool, chunk: int = 1024) -> np.ndarray:
    device = next(model.parameters()).device
    model.eval()
    outs = []
    n = len(inputs[0])
    for i in range(0, n, chunk):
        batch = [torch.from_numpy(np.ascontiguousarray(a[i:i + chunk])).to(device) for a in inputs]
        preds = model(*batch)[0] if is_aquasense else model(batch[0], batch[1])
        outs.append(preds.cpu().numpy())
    return np.concatenate(outs) if outs else np.zeros((0, 3), dtype=np.float32)


# ------------------------------------------------------------------------------------------------
# Hyper-parameter search (identical random-search budget for every learned model)
# ------------------------------------------------------------------------------------------------
SPACES = {
    "lgb": {"num_leaves": [15, 31, 63], "learning_rate": [0.03, 0.05, 0.1], "n_estimators": [120, 250]},
    "gru": {"lr": [3e-4, 1e-3, 3e-3], "hidden": [32, 64, 128]},
    "aq": {"lr": [3e-4, 1e-3, 3e-3], "d_model": [32, 64], "dropout": [0.0, 0.1, 0.2]},
}


def random_search(kind: str, base: Dict, n_trials: int, score_fn: Callable[[Dict], float], seed: int = 0) -> Tuple[Dict, List[Dict]]:
    """Trial 0 is always the configured default, so tuning can only improve on it."""
    rng = np.random.default_rng(seed)
    trials, best_hp, best = [], dict(base), np.inf
    for t in range(max(1, n_trials)):
        hp = dict(base) if t == 0 else {k: type(v[0])(rng.choice(v)) if not isinstance(v[0], float) else float(rng.choice(v))
                                         for k, v in SPACES[kind].items()}
        score = float(score_fn(hp))
        trials.append({"hparams": hp, "val_pinball": round(score, 5)})
        if score < best:
            best, best_hp = score, hp
    return best_hp, trials


# ------------------------------------------------------------------------------------------------
# Config utilities
# ------------------------------------------------------------------------------------------------
def _deep_update(base: dict, upd: dict) -> dict:
    for k, v in upd.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            _deep_update(base[k], v)
        else:
            base[k] = v
    return base


def validate_splits(cfg: dict) -> None:
    """Enforce chronological order with purge gaps at least as long as the forecast horizon."""
    sp, gap, hz = cfg["splits"], int(cfg["splits"]["purge_gap_h"]), int(cfg["project"]["horizon_h"])
    if gap < hz:
        raise ValueError(f"purge_gap_h ({gap}) must be >= horizon_h ({hz}) to prevent label leakage across splits")
    t = {k: pd.Timestamp(v) for k, v in sp.items() if k != "purge_gap_h"}
    if not (t["train_start"] < t["train_end"] and t["cal_start"] < t["cal_end"] and t["test_start"] < t["test_end"]):
        raise ValueError("each split must have start < end")
    if t["cal_start"] - t["train_end"] < pd.Timedelta(hours=gap) or t["test_start"] - t["cal_end"] < pd.Timedelta(hours=gap):
        raise ValueError(f"splits must be separated by at least purge_gap_h={gap} hours")


def _origins(start_iso: str, end_iso: str, freq_h: int, horizon_h: int) -> pd.DatetimeIndex:
    """Origins whose 24 h-ahead target also falls inside the split (no cross-boundary labels)."""
    o = pd.date_range(start_iso, end_iso, freq=f"{freq_h}h", tz="UTC")
    return o[o + pd.Timedelta(hours=horizon_h) <= pd.Timestamp(end_iso)]


# ------------------------------------------------------------------------------------------------
# Pipeline
# ------------------------------------------------------------------------------------------------
def not_evaluated(reason: str) -> Dict[str, object]:
    return {"status": "not_evaluated", "reason": reason}


def run_pipeline(config_path: Path, synthetic: bool = False, overrides: Optional[dict] = None,
                 out_path: Optional[Path] = None, cadence_min: int = 60) -> Path:
    """Execute the full data-to-results evaluation pipeline."""
    cfg = yaml.safe_load(Path(config_path).read_text(encoding="utf-8"))
    if overrides:
        _deep_update(cfg, overrides)
    validate_splits(cfg)

    P, D, T, E = cfg["project"], cfg.get("data", {}), cfg["training"], cfg.get("evaluation", {})
    target_var, horizon_h = P["target_variable"], int(P["horizon_h"])
    lookback_h, sat_lb_h = float(P["lookback_h"]), float(P["satellite_max_age_h"])
    stale_iot_h = float(P.get("iot_stale_withhold_h", 48))
    freq_h = int(P.get("origin_freq_h", 6))
    latency = {"iot": 0.0, "satellite": 0.0, "land_use": 0.0, **{k: float(v) for k, v in D.get("latency_h", {}).items()}}
    tb = D.get("token_budget", {})
    max_tokens, recent_keep = int(tb.get("max_tokens", 192)), int(tb.get("recent_keep", 12))
    quotas = {"land_use": int(tb.get("land_use", 8)), "satellite": int(tb.get("satellite", 24))}
    seasonal_lag = float(E.get("seasonal_lag_h", 168))
    fwd, inv = make_transform(D.get("target_transform", "log1p"))
    block = int(T.get("bootstrap_block_h", 24))

    train_sites, test_sites = cfg["sites"]["train"], cfg["sites"]["test_unseen"]
    warnings: List[str] = []
    completeness: Dict[str, Dict[str, dict]] = {}

    # ---- 1. observations ------------------------------------------------------------------------
    site_obs: Dict[str, pd.DataFrame] = {}
    for sid in train_sites + test_sites:
        if synthetic:
            from src.synthetic import make_synthetic_site

            obs, comp = make_synthetic_site(get_site(sid), cfg["splits"]["train_start"], cfg["splits"]["test_end"],
                                            seed=0, cadence_min=cadence_min)
        else:
            obs, comp = assemble_site_obs(sid, cfg)
        completeness[sid] = comp
        if obs is not None and not obs.empty:
            site_obs[sid] = obs
        else:
            warnings.append(f"Site {sid}: core USGS turbidity data unavailable ({comp.get('iot', {}).get('error')}).")
        for mod in ("satellite", "land_use"):
            if sid in site_obs and not comp.get(mod, {}).get("complete"):
                warnings.append(f"Site {sid}: {mod} data unavailable ({comp.get(mod, {}).get('error')}); that modality is absent.")

    if not any(s in site_obs for s in train_sites):
        raise RuntimeError("No complete training sites available. Run `python -m src.check_data` and check network/cache.")
    if D.get("require_satellite") and any(not completeness[s].get("satellite", {}).get("complete") for s in site_obs):
        raise RuntimeError("require_satellite=true but Sentinel-2 data is missing for at least one site.")
    if D.get("require_land_use") and any(not completeness[s].get("land_use", {}).get("complete") for s in site_obs):
        raise RuntimeError("require_land_use=true but NLCD data is missing for at least one site.")

    # ---- 2. normalisation fit strictly on training split of training sites ------------------------
    t_end = pd.Timestamp(cfg["splits"]["train_end"])
    norm_stats = fit_norm_stats(pd.concat([site_obs[s][site_obs[s]["timestamp"] <= t_end] for s in train_sites if s in site_obs],
                                          ignore_index=True))
    t_mu, t_sd = norm_stats.get(target_var, (0.0, 1.0))

    # ---- 3. samples (built ONCE with all modalities) ---------------------------------------------
    indices = {s: ObsIndex(o, latency_h=latency) for s, o in site_obs.items()}
    sp = cfg["splits"]

    def make_split(sites_subset: List[str], a: str, b: str) -> SampleDataset:
        og = _origins(sp[a], sp[b], freq_h, horizon_h)
        parts = [build_samples(indices[s], target_var, og, horizon_h, lookback_h, sat_lb_h, norm_stats, latency,
                               stale_iot_h, seasonal_lag, max_tokens, quotas, recent_keep)
                 for s in sites_subset if s in indices]
        parts = [p for p in parts if len(p) > 0]
        return concat_datasets(parts) if parts else _empty_dataset(max_tokens, grid_channels(target_var, True, True))

    ds_train = make_split(train_sites, "train_start", "train_end")
    ds_cal = make_split(train_sites, "cal_start", "cal_end")
    ds_test_in = make_split(train_sites, "test_start", "test_end")
    ds_test_unseen = make_split(test_sites, "test_start", "test_end")
    if len(ds_test_unseen) > 0:
        ds_eval, eval_scope = ds_test_unseen, "unseen_site"
    else:
        ds_eval, eval_scope = ds_test_in, "in_distribution_fallback"
        warnings.append("No unseen-site test data: all metrics are IN-DISTRIBUTION; H5 (transfer) is not evaluated.")

    if len(ds_train) < 10 or len(ds_cal) < 10 or len(ds_eval) < 5:
        raise RuntimeError(f"Insufficient samples (train={len(ds_train)}, cal={len(ds_cal)}, eval={len(ds_eval)}).")

    # split the calibration block chronologically: first half tunes hyper-parameters, second half conformalises
    cal_a, cal_b = pd.Timestamp(sp["cal_start"]), pd.Timestamp(sp["cal_end"])
    mid = (cal_a + (cal_b - cal_a) / 2).tz_convert("UTC").tz_localize(None)
    mid64 = np.datetime64(mid, "ns")
    gap = np.timedelta64(int(sp["purge_gap_h"]), "h")
    m_tune, m_conf = ds_cal.origins < mid64, ds_cal.origins >= (mid64 + gap)
    if m_tune.sum() < 10 or m_conf.sum() < 20:
        warnings.append("Calibration block too small to split; using the full block for both tuning and conformal calibration.")
        m_tune = m_conf = np.ones(len(ds_cal), dtype=bool)
    ds_tune, ds_conf = ds_cal.select(m_tune), ds_cal.select(m_conf)

    y_train_t, y_tune_t = fwd(ds_train.y), fwd(ds_tune.y)
    presence = {"train": modality_presence(ds_train.tokens), "calibration": modality_presence(ds_cal.tokens),
                "eval": modality_presence(ds_eval.tokens)}

    # ---- 4. training, tuning, ensembling ----------------------------------------------------------
    seeds = list(T["seeds"])
    epochs, bs, lr0 = int(T["epochs"]), int(T["batch_size"]), float(T["lr"])
    d_model0, n_heads = int(T["d_model"]), int(T["n_heads"])
    n_boot, n_trials = int(T["n_bootstrap"]), int(T.get("tuning_trials", 4))
    tune_epochs = max(2, int(round(epochs * float(T.get("tuning_epoch_fraction", 0.4)))))
    n_ch = ds_train.grid_vals.shape[-1]

    tok_train, tok_tune = token_inputs(ds_train.tokens), token_inputs(ds_tune.tokens)
    res_train_tok = grid_to_token_tensors(ds_train.grid_vals, ds_train.grid_mask, ds_train.channels)
    res_tune_tok = grid_to_token_tensors(ds_tune.grid_vals, ds_tune.grid_mask, ds_tune.channels)

    def res_inputs(ds: SampleDataset):
        return token_inputs(grid_to_token_tensors(ds.grid_vals, ds.grid_mask, ds.channels))

    tuning_log: Dict[str, dict] = {}

    def score_lgb(hp):
        m = LightGBMResampledBaseline(seed=0, **hp).fit(ds_train.grid_vals, ds_train.grid_mask, y_train_t)
        return pinball_np(y_tune_t, m.predict(ds_tune.grid_vals, ds_tune.grid_mask))

    def score_gru(hp):
        m = GRUResampledBaseline(n_ch, hidden_dim=hp["hidden"])
        train_torch_model(m, (ds_train.grid_vals, ds_train.grid_mask), y_train_t, tune_epochs, bs, hp["lr"], 0, False)
        return pinball_np(y_tune_t, predict_torch(m, (ds_tune.grid_vals, ds_tune.grid_mask), False))

    def score_aq_native(hp):
        m = AquaSenseNet(d_model=hp["d_model"], n_heads=n_heads, dropout=hp["dropout"])
        train_torch_model(m, tok_train, y_train_t, tune_epochs, bs, hp["lr"], 0, True)
        return pinball_np(y_tune_t, predict_torch(m, tok_tune, True))

    def score_aq_res(hp):
        m = AquaSenseNet(d_model=hp["d_model"], n_heads=n_heads, dropout=hp["dropout"])
        train_torch_model(m, token_inputs(res_train_tok), y_train_t, tune_epochs, bs, hp["lr"], 0, True)
        return pinball_np(y_tune_t, predict_torch(m, token_inputs(res_tune_tok), True))

    base_hp = {"lgb": {"num_leaves": 31, "learning_rate": 0.05, "n_estimators": 120},
               "gru": {"lr": lr0, "hidden": d_model0},
               "aq": {"lr": lr0, "d_model": d_model0, "dropout": 0.1}}
    best = {}
    for kind, fn, tag in (("lgb", score_lgb, "lgb"), ("gru", score_gru, "gru"),
                          ("aq", score_aq_native, "aq_native"), ("aq", score_aq_res, "aq_resampled")):
        logger.info("Tuning %s (%d trials)", tag, n_trials)
        hp, trials = random_search(kind, base_hp[kind], n_trials, fn, seed=11)
        best[tag] = hp
        tuning_log[tag] = {"best": hp, "trials": trials}

    # baselines that need no training
    pers_pred = predict_persistence(ds_eval.grid_vals) * t_sd + t_mu
    seas_pred = predict_seasonal_naive(ds_eval.y_seasonal, pers_pred)

    ds_nosat_tok = drop_modalities(ds_train.tokens, [MODALITY_SAT])
    ds_nolu_tok = drop_modalities(ds_train.tokens, [MODALITY_LU])
    eval_tok = {"full": ds_eval.tokens, "nosat": drop_modalities(ds_eval.tokens, [MODALITY_SAT]),
                "nolu": drop_modalities(ds_eval.tokens, [MODALITY_LU])}

    acc: Dict[str, List[np.ndarray]] = {k: [] for k in ("lgb", "gru", "aq", "res", "nosat", "nolu")}
    q_eval_l, q_conf_l, q_in_l = [], [], []
    times = {k: 0.0 for k in acc}
    params = {}
    hp_aq, hp_res = best["aq_native"], best["aq_resampled"]

    for seed in seeds:
        logger.info("Seed %s", seed)
        t0 = time.perf_counter()
        lgb_m = LightGBMResampledBaseline(seed=seed, **best["lgb"]).fit(ds_train.grid_vals, ds_train.grid_mask, y_train_t)
        times["lgb"] += time.perf_counter() - t0
        acc["lgb"].append(inv(lgb_m.predict(ds_eval.grid_vals, ds_eval.grid_mask)[:, 1]))

        gru_m = GRUResampledBaseline(n_ch, hidden_dim=best["gru"]["hidden"])
        params["gru"] = sum(p.numel() for p in gru_m.parameters())
        times["gru"] += train_torch_model(gru_m, (ds_train.grid_vals, ds_train.grid_mask), y_train_t, epochs, bs, best["gru"]["lr"], seed, False)
        acc["gru"].append(inv(predict_torch(gru_m, (ds_eval.grid_vals, ds_eval.grid_mask), False)[:, 1]))

        def aq_model(hp):
            return AquaSenseNet(d_model=hp["d_model"], n_heads=n_heads, dropout=hp["dropout"])

        m = aq_model(hp_aq)
        params["aq"] = sum(p.numel() for p in m.parameters())
        times["aq"] += train_torch_model(m, tok_train, y_train_t, epochs, bs, hp_aq["lr"], seed, True)
        q_eval = predict_torch(m, token_inputs(ds_eval.tokens), True)
        q_eval_l.append(q_eval)
        q_conf_l.append(predict_torch(m, token_inputs(ds_conf.tokens), True))
        if len(ds_test_in) > 0:
            q_in_l.append(predict_torch(m, token_inputs(ds_test_in.tokens), True))
        acc["aq"].append(inv(q_eval[:, 1]))

        m = aq_model(hp_res)
        times["res"] += train_torch_model(m, token_inputs(res_train_tok), y_train_t, epochs, bs, hp_res["lr"], seed, True)
        acc["res"].append(inv(predict_torch(m, res_inputs(ds_eval), True)[:, 1]))

        for key, drop_tok in (("nosat", ds_nosat_tok), ("nolu", ds_nolu_tok)):
            m = aq_model(hp_aq)
            times[key] += train_torch_model(m, token_inputs(drop_tok), y_train_t, epochs, bs, hp_aq["lr"], seed, True)
            acc[key].append(inv(predict_torch(m, token_inputs(eval_tok[key]), True)[:, 1]))

    mean = {k: np.mean(v, axis=0) for k, v in acc.items()}
    ns = len(seeds)

    # ---- 5. conformal calibration on the ensemble intervals ---------------------------------------
    def ens(qs):  # average quantiles over seeds, keep them ordered
        return np.sort(np.mean(qs, axis=0), axis=1)

    q_eval_e, q_conf_e = ens(q_eval_l), ens(q_conf_l)
    nominal = float(P["primary_interval_level"])
    y_conf_t, y_eval_t = fwd(ds_conf.y), fwd(ds_eval.y)
    cqr = SplitConformalCalibrator(alpha=1.0 - nominal).fit(y_conf_t, q_conf_e[:, 0], q_conf_e[:, 2])
    lo_t, hi_t = cqr.predict(q_eval_e[:, 0], q_eval_e[:, 2])
    lo_c, hi_c, lo_r, hi_r = inv(lo_t), inv(hi_t), inv(q_eval_e[:, 0]), inv(q_eval_e[:, 2])
    cov_strata = coverage_by_satellite_age(ds_eval.y, lo_r, hi_r, lo_c, hi_c, ds_eval.sat_age_h, nominal=nominal)
    rel = reliability_curve(y_conf_t, q_conf_e[:, 0], q_conf_e[:, 2], y_eval_t, q_eval_e[:, 0], q_eval_e[:, 2], P["nominal_coverages"])

    cov_in, rel_in = [], []
    if q_in_l:
        q_in_e = ens(q_in_l)
        lo_i, hi_i = cqr.predict(q_in_e[:, 0], q_in_e[:, 2])
        cov_in = coverage_by_satellite_age(ds_test_in.y, inv(q_in_e[:, 0]), inv(q_in_e[:, 2]), inv(lo_i), inv(hi_i),
                                           ds_test_in.sat_age_h, nominal=nominal)
        rel_in = reliability_curve(y_conf_t, q_conf_e[:, 0], q_conf_e[:, 2], fwd(ds_test_in.y), q_in_e[:, 0], q_in_e[:, 2],
                                   P["nominal_coverages"])
    interval_summary = {
        "nominal": nominal, "q_hat_log_space": round(float(cqr.q_hat), 5), "n_calibration": int(cqr.n_cal),
        "coverage_before": round(empirical_coverage(ds_eval.y, lo_r, hi_r), 4),
        "coverage_after": round(empirical_coverage(ds_eval.y, lo_c, hi_c), 4),
        "mean_width_after": round(float(np.mean(hi_c - lo_c)), 4),
        "interval_score_after": round(interval_score(ds_eval.y, lo_c, hi_c, 1.0 - nominal), 4),
        "calibrated_on": "training sites (chronological calibration block)",
        "evaluated_on": eval_scope,
    }
    if eval_scope == "unseen_site":
        warnings.append("Conformal calibration uses training-site residuals; coverage on the unseen site is an empirical "
                        "robustness check, NOT a guarantee (site shift breaks exchangeability). In-distribution coverage is also reported.")

    # ---- 6. configs, per-site, ablations ----------------------------------------------------------
    specs = [
        (1, "Persistence", pers_pred, 0, 0.0, None),
        (2, f"Seasonal Naive ({int(seasonal_lag)}h)", seas_pred, 0, 0.0, None),
        (3, "LightGBM (Resampled)", mean["lgb"], 0, times["lgb"] / ns, best["lgb"]),
        (4, "GRU (Resampled + Mask)", mean["gru"], params["gru"], times["gru"] / ns, best["gru"]),
        (5, "AquaSense (Full Multi-Rate)", mean["aq"], params["aq"], times["aq"] / ns, hp_aq),
        (6, "AquaSense (No Satellite)", mean["nosat"], params["aq"], times["nosat"] / ns, hp_aq),
        (7, "AquaSense (No Land Use)", mean["nolu"], params["aq"], times["nolu"] / ns, hp_aq),
        (8, "AquaSense (Resampled Grid)", mean["res"], params["aq"], times["res"] / ns, hp_res),
    ]
    configs_out, per_site_out, preds_by_id = [], [], {}
    for cid, name, pred, npar, tr_s, hp in specs:
        preds_by_id[cid] = pred
        configs_out.append({
            "id": cid, "name": name,
            "mae": block_bootstrap_ci(ds_eval.y, pred, mae, n_boot, block),
            "rmse": block_bootstrap_ci(ds_eval.y, pred, rmse, n_boot, block),
            "nse": block_bootstrap_ci(ds_eval.y, pred, nse, n_boot, block),
            "params": int(npar), "train_s": round(float(tr_s), 2), "hparams": hp,
        })
        for site_val in np.unique(ds_eval.sites):
            ms = ds_eval.sites == site_val
            if int(ms.sum()) >= 2:
                per_site_out.append({"site": str(site_val), "config": cid, "mae": round(mae(ds_eval.y[ms], pred[ms]), 4),
                                     "nse": round(nse(ds_eval.y[ms], pred[ms]), 4)})

    cfg_by_id = {c["id"]: c for c in configs_out}
    ablations_out = [
        {"name": "Full AquaSense", "mae": cfg_by_id[5]["mae"]},
        {"name": "No Satellite", "mae": cfg_by_id[6]["mae"]},
        {"name": "No Land Use", "mae": cfg_by_id[7]["mae"]},
        {"name": "Resampled Grid (same architecture)", "mae": cfg_by_id[8]["mae"]},
    ]

    # ---- 7. hypotheses ----------------------------------------------------------------------------
    y = ds_eval.y
    min_frac = float(E.get("min_modality_fraction", 0.05))
    H: Dict[str, dict] = {}
    H["H1"] = {**paired_diff_ci(y, mean["res"], mean["aq"], n_boot, block), "reference": "AquaSense (Resampled Grid)", "n": int(len(y))}
    if presence["eval"]["satellite"] < min_frac:
        H["H2"] = not_evaluated(f"Usable satellite tokens present in only {presence['eval']['satellite']:.1%} of evaluation samples "
                                f"(need >= {min_frac:.0%}). Check Sentinel-2 / Earth Engine access.")
    else:
        H["H2"] = {**paired_diff_ci(y, mean["nosat"], mean["aq"], n_boot, block), "reference": "AquaSense (No Satellite)", "n": int(len(y))}
    if presence["eval"]["land_use"] < min_frac:
        H["H3"] = not_evaluated(f"Land-use tokens present in only {presence['eval']['land_use']:.1%} of evaluation samples "
                                f"(need >= {min_frac:.0%}). Check NLCD access / availability latency.")
    else:
        H["H3"] = {**paired_diff_ci(y, mean["nolu"], mean["aq"], n_boot, block), "reference": "AquaSense (No Land Use)", "n": int(len(y))}

    stale = ~np.isfinite(ds_eval.sat_age_h) | (ds_eval.sat_age_h > 360)
    tol, min_stale = float(E.get("hypothesis_tolerance_cov", 0.05)), int(E.get("min_stale_samples", 30))
    if int(stale.sum()) < min_stale:
        H["H4"] = not_evaluated(f"Only {int(stale.sum())} stale-satellite evaluation samples (need >= {min_stale}).")
    else:
        inside = ((y[stale] >= lo_c[stale]) & (y[stale] <= hi_c[stale])).astype(float) - nominal
        H["H4"] = {**block_bootstrap_stat(inside, n_boot, block), "type": "equivalence", "tolerance": tol, "nominal": nominal,
                   "observed_coverage": round(float(np.mean(inside) + nominal), 4), "n": int(stale.sum()),
                   "reference": f"nominal {nominal:.0%} coverage"}

    if eval_scope != "unseen_site":
        H["H5"] = not_evaluated("Unseen-site data unavailable; evaluation fell back to in-distribution test data, so transfer was not measured.")
    else:
        baselines = {1: pers_pred, 2: seas_pred, 3: mean["lgb"], 4: mean["gru"]}
        best_id = min(baselines, key=lambda i: mae(y, baselines[i]))
        H["H5"] = {**paired_diff_ci(y, baselines[best_id], mean["aq"], n_boot, block), "reference": cfg_by_id[best_id]["name"],
                   "n": int(len(y))}

    # ---- 8. export --------------------------------------------------------------------------------
    out = Path(out_path or cfg["paths"]["results_json"])
    extra_meta = {
        "synthetic": bool(synthetic), "eval_scope": eval_scope, "target_transform": D.get("target_transform", "log1p"),
        "latency_h": latency, "token_budget": {"max_tokens": max_tokens, **quotas, "recent_keep": recent_keep},
        "tuning_trials": n_trials, "epochs": epochs,
        "n_samples": {"train": len(ds_train), "calibration": len(ds_cal), "conformal": len(ds_conf),
                      "test_in_distribution": len(ds_test_in), "eval": len(ds_eval)},
        "modality_presence": presence, "data_completeness": completeness, "warnings": warnings,
    }
    if synthetic:
        extra_meta["synthetic_notice"] = ("SYNTHETIC SMOKE-TEST DATA generated by src/synthetic.py. These numbers verify that the "
                                          "pipeline runs end-to-end; they are NOT scientific results.")
    write_results_json(
        out_path=out, target=target_var, horizon_h=horizon_h, sites_train=train_sites, sites_test=test_sites, seeds=seeds,
        data_version=cfg["project"]["data_version"], configs=configs_out, per_site=per_site_out, coverage_by_sat_age=cov_strata,
        reliability=rel, ablations=ablations_out, hypotheses=H, extra_meta=extra_meta,
        extra={"coverage_in_distribution": cov_in, "reliability_in_distribution": rel_in, "interval_summary": interval_summary,
               "tuning": tuning_log},
    )
    return out


def main(argv: Optional[Sequence[str]] = None) -> None:
    ap = argparse.ArgumentParser(description="AquaSense evaluation pipeline")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--out", default=None, help="results json path (default from config; synthetic -> results_synthetic.json)")
    ap.add_argument("--synthetic", action="store_true", help="offline smoke test on generated data (flagged synthetic)")
    ap.add_argument("--fast", action="store_true", help="reduce epochs/seeds/bootstrap/tuning for a quick run")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    overrides = {"training": {"epochs": 3, "seeds": [0, 1], "n_bootstrap": 100, "tuning_trials": 2}} if args.fast else None
    out = args.out or ("results_synthetic.json" if args.synthetic else None)
    path = run_pipeline(Path(args.config), synthetic=args.synthetic, overrides=overrides, out_path=Path(out) if out else None)
    print("Wrote results to:", Path(path).resolve())


if __name__ == "__main__":
    main()
