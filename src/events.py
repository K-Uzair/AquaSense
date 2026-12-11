"""Asynchronous event token builder with strict causal origin enforcement.

Guarantees: never emits any token with timestamp > forecast origin, and (optionally) never emits a
token before it could realistically have been available (per-modality availability latency).

Token budget: the model has a fixed number of token slots. Selecting "the newest N tokens" starves
slow modalities (satellite passes and annual land use are always older than the dense IoT stream),
so slots are allocated per modality: land-use and satellite get dedicated quotas and the IoT stream is
split evenly across variables, keeping the newest readings at native timing and thinning older ones.
"""

from typing import Dict, List, Optional, Sequence, Tuple
import numpy as np
import pandas as pd

MODALITY_TO_ID: Dict[str, int] = {"iot": 0, "satellite": 1, "land_use": 2}
VARIABLE_TO_ID: Dict[str, int] = {
    "turbidity": 0,
    "water_temp_c": 1,
    "conductance_us_cm": 2,
    "dissolved_oxygen_mg_l": 3,
    "ph": 4,
    "ndti": 5,
    "lu_water": 6,
    "lu_urban": 7,
    "lu_barren": 8,
    "lu_forest": 9,
    "lu_shrub_grass": 10,
    "lu_agriculture": 11,
    "lu_wetlands": 12,
}

DEFAULT_QUOTAS = {"land_use": 8, "satellite": 24}
DEFAULT_RECENT_KEEP = 12


def _to_ns(series: pd.Series) -> np.ndarray:
    """Timezone-safe conversion of a datetime Series to a datetime64[ns] numpy array (UTC, naive)."""
    ts = pd.to_datetime(series, utc=True)
    return ts.dt.tz_convert("UTC").dt.tz_localize(None).to_numpy(dtype="datetime64[ns]")


def _origin_utc(origin) -> pd.Timestamp:
    o = pd.Timestamp(origin)
    return o.tz_localize("UTC") if o.tzinfo is None else o.tz_convert("UTC")


def select_indices(
    modality: np.ndarray,
    variable: np.ndarray,
    max_tokens: int,
    quotas: Optional[Dict[str, int]] = None,
    recent_keep: int = DEFAULT_RECENT_KEEP,
) -> np.ndarray:
    """Pick which tokens (ascending-time arrays) fit in `max_tokens` slots, per-modality aware."""
    n = len(modality)
    if n <= max_tokens:
        return np.arange(n)
    q = dict(DEFAULT_QUOTAS)
    if quotas:
        q.update(quotas)
    keep: List[np.ndarray] = []

    for mod in ("land_use", "satellite"):
        idx = np.flatnonzero(modality == mod)
        keep.append(idx[-q[mod]:] if len(idx) > q[mod] else idx)
    used = int(sum(len(k) for k in keep))

    iot_idx = np.flatnonzero((modality != "land_use") & (modality != "satellite"))
    budget = max(max_tokens - used, 1)
    if len(iot_idx):
        vars_present = pd.unique(variable[iot_idx])
        per_var = max(budget // max(len(vars_present), 1), 1)
        for v in vars_present:
            idx = iot_idx[variable[iot_idx] == v]
            if len(idx) <= per_var:
                keep.append(idx)
                continue
            n_recent = min(recent_keep, per_var)
            recent = idx[-n_recent:]
            older = idx[:-n_recent]
            n_old = per_var - n_recent
            if n_old > 0 and len(older):
                pick = np.unique(np.linspace(0, len(older) - 1, n_old).round().astype(int))
                keep.append(np.concatenate([older[pick], recent]))
            else:
                keep.append(recent)
    sel = np.sort(np.concatenate(keep)) if keep else np.arange(0)
    return sel[-max_tokens:]


def build_event_tokens(
    observations: pd.DataFrame,
    origin: pd.Timestamp,
    lookback_h: float = 168.0,
    sat_lookback_h: float = 720.0,
    include_landuse: bool = True,
    include_satellite: bool = True,
    latency_h: Optional[Dict[str, float]] = None,
    max_tokens: Optional[int] = None,
    quotas: Optional[Dict[str, int]] = None,
    recent_keep: int = DEFAULT_RECENT_KEEP,
) -> List[dict]:
    """Convert raw multi-rate observation table into causal event token dicts.

    Strict leakage rule: observations with timestamp > origin are NEVER emitted. With `latency_h`
    (hours per modality) an observation is additionally withheld until timestamp + latency <= origin;
    `age_h` is still the true observation age (origin - timestamp).
    If `max_tokens` is given, the per-modality budget (see module docstring) is applied.
    """
    if observations.empty:
        return []

    origin_ts = _origin_utc(origin)
    ts = pd.to_datetime(observations["timestamp"], utc=True)
    mod = observations["modality"].astype(str)
    lat = mod.map(lambda m: float((latency_h or {}).get(m, 0.0))).to_numpy(dtype=float)
    avail = ts + pd.to_timedelta(lat, unit="h")
    valid_mask = (ts <= origin_ts) & (avail <= origin_ts)
    df = observations.loc[valid_mask].copy()
    if df.empty:
        return []

    df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
    df["age_h"] = (origin_ts - df["timestamp"]).dt.total_seconds() / 3600.0

    mod = df["modality"].astype(str)
    age = df["age_h"].to_numpy(dtype=float)
    keep = np.zeros(len(df), dtype=bool)
    keep |= (mod == "iot").to_numpy() & (age >= 0.0) & (age <= lookback_h)
    if include_satellite:
        keep |= (mod == "satellite").to_numpy() & (age >= 0.0) & (age <= sat_lookback_h)
    if include_landuse:
        # Annual layers: only the most recent available product per variable matters.
        lu = df[(mod == "land_use").to_numpy()]
        if not lu.empty:
            latest = lu.sort_values("timestamp").groupby("variable").tail(1).index
            keep |= df.index.isin(latest)

    df = df.loc[keep].sort_values("timestamp", kind="stable").reset_index(drop=True)
    if df.empty:
        return []

    if max_tokens is not None and len(df) > max_tokens:
        sel = select_indices(df["modality"].astype(str).to_numpy(), df["variable"].astype(str).to_numpy(),
                             max_tokens, quotas, recent_keep)
        df = df.iloc[sel].reset_index(drop=True)

    tokens: List[dict] = []
    flags = df["quality_flag"].astype(str).to_numpy() if "quality_flag" in df.columns else np.array(["ok"] * len(df))
    for row, qf in zip(df.itertuples(index=False), flags):
        val = float(row.value) if pd.notna(row.value) else 0.0
        qf = "ok" if qf == "ok" else "masked"
        age_h = float(row.age_h)
        assert age_h >= -1e-9, f"Causal violation: token age_h={age_h} < 0"
        tokens.append(
            {
                "site_id": str(row.site_id),
                "modality": str(row.modality),
                "variable": str(row.variable),
                "timestamp": pd.Timestamp(row.timestamp).isoformat(),
                "value": val if qf == "ok" else 0.0,
                "quality_flag": qf,
                "age_h": max(0.0, age_h),
            }
        )
    return tokens


def tokens_to_tensors(
    tokens: List[dict],
    max_tokens: int = 192,
    norm_stats: Optional[Dict[str, tuple[float, float]]] = None,
    quotas: Optional[Dict[str, int]] = None,
    recent_keep: int = DEFAULT_RECENT_KEEP,
) -> Dict[str, np.ndarray]:
    """Pack token list into fixed-length numpy arrays for the PyTorch AquaSense model.

    If more than `max_tokens` tokens are supplied, the per-modality budget is applied (it does NOT
    simply keep the newest tokens, which would drop all satellite and land-use context).
    """
    if len(tokens) > max_tokens:
        sel = select_indices(
            np.array([t["modality"] for t in tokens]), np.array([t["variable"] for t in tokens]),
            max_tokens, quotas, recent_keep,
        )
        tail = [tokens[i] for i in sel]
    else:
        tail = tokens
    n = len(tail)
    mod_id = np.zeros(max_tokens, dtype=np.int64)
    var_id = np.zeros(max_tokens, dtype=np.int64)
    val = np.zeros(max_tokens, dtype=np.float32)
    mask = np.zeros(max_tokens, dtype=np.float32)  # 1.0 = ok, 0.0 = masked/pad
    pad_mask = np.ones(max_tokens, dtype=bool)     # True = padding slot (for MultiheadAttention)
    age_h = np.zeros(max_tokens, dtype=np.float32)

    for i, tok in enumerate(tail):
        mod_id[i] = MODALITY_TO_ID.get(tok["modality"], 0)
        var_name = tok["variable"]
        var_id[i] = VARIABLE_TO_ID.get(var_name, 0)
        is_ok = tok["quality_flag"] == "ok" and np.isfinite(tok["value"])
        raw_v = float(tok["value"]) if is_ok else 0.0
        if is_ok and norm_stats and var_name in norm_stats:
            mu, sd = norm_stats[var_name]
            raw_v = (raw_v - mu) / max(sd, 1e-6)
        val[i] = raw_v
        mask[i] = 1.0 if is_ok else 0.0
        pad_mask[i] = False
        age_h[i] = float(tok["age_h"])

    return {
        "modality_id": mod_id,
        "variable_id": var_id,
        "value": val,
        "obs_mask": mask,
        "pad_mask": pad_mask,
        "age_h": age_h,
        "valid_count": np.array(n, dtype=np.int64),
    }


def grid_channels(target_var: str = "turbidity", include_satellite: bool = True, include_landuse: bool = True) -> List[str]:
    """Channel order of the forward-filled hourly grid used by baselines and the H1 ablation."""
    channels = [target_var, "water_temp_c", "conductance_us_cm", "ph"]
    if include_satellite:
        channels.append("ndti")
    if include_landuse:
        channels.extend(["lu_urban", "lu_forest", "lu_agriculture"])
    return channels


_VAR_MODALITY = {"ndti": "satellite", "lu_urban": "land_use", "lu_forest": "land_use", "lu_agriculture": "land_use"}


class ObsIndex:
    """Pre-sorted, array-backed view of one site's observations for fast per-origin queries.

    Every query is a binary search, so building thousands of samples costs O(log N) per origin rather
    than O(N). All causal / availability rules are enforced here and again in `build_event_tokens`.
    """

    def __init__(self, observations: pd.DataFrame, latency_h: Optional[Dict[str, float]] = None):
        self.latency_h = {"iot": 0.0, "satellite": 0.0, "land_use": 0.0}
        if latency_h:
            self.latency_h.update(latency_h)
        obs = observations.copy()
        obs["timestamp"] = pd.to_datetime(obs["timestamp"], utc=True)
        obs = obs.sort_values("timestamp", kind="stable").reset_index(drop=True)
        self.obs = obs
        self.site_id = str(obs["site_id"].iloc[0]) if len(obs) else ""
        self.ts_ns = _to_ns(obs["timestamp"]) if len(obs) else np.array([], dtype="datetime64[ns]")
        self._mod_idx: Dict[str, np.ndarray] = {}
        self._mod_ts: Dict[str, np.ndarray] = {}
        for m in MODALITY_TO_ID:
            idx = np.flatnonzero(obs["modality"].astype(str).to_numpy() == m) if len(obs) else np.array([], dtype=int)
            self._mod_idx[m] = idx
            self._mod_ts[m] = self.ts_ns[idx]
        self._series: Dict[str, Tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
        for var in obs["variable"].astype(str).unique() if len(obs) else []:
            sub = obs[(obs["variable"].astype(str) == var) & (obs["quality_flag"].astype(str) == "ok")]
            if sub.empty:
                continue
            t = _to_ns(sub["timestamp"])
            lat = self.latency_h.get(str(sub["modality"].iloc[0]), 0.0)
            self._series[var] = (t, sub["value"].to_numpy(dtype=float), t + np.timedelta64(int(round(lat * 3600)), "s"))

    # --- queries -------------------------------------------------------------------------------
    def tokens_at(
        self,
        origin,
        lookback_h: float = 168.0,
        sat_lookback_h: float = 720.0,
        include_landuse: bool = True,
        include_satellite: bool = True,
        max_tokens: Optional[int] = 192,
        quotas: Optional[Dict[str, int]] = None,
        recent_keep: int = DEFAULT_RECENT_KEEP,
    ) -> List[dict]:
        o = _origin_utc(origin)
        o64 = np.datetime64(o.tz_convert("UTC").tz_localize(None), "ns")
        pieces = []
        for m, win in (("iot", lookback_h), ("satellite", sat_lookback_h)):
            if m == "satellite" and not include_satellite:
                continue
            ts = self._mod_ts[m]
            if not len(ts):
                continue
            lo = np.searchsorted(ts, o64 - np.timedelta64(int(win * 3600), "s"), side="left")
            hi = np.searchsorted(ts, o64, side="right")
            if hi > lo:
                pieces.append(self.obs.iloc[self._mod_idx[m][lo:hi]])
        if include_landuse and len(self._mod_idx["land_use"]):
            lu = self.obs.iloc[self._mod_idx["land_use"]]
            lu = lu[lu["timestamp"] <= o]
            if not lu.empty:
                pieces.append(lu)
        if not pieces:
            return []
        sl = pd.concat(pieces, ignore_index=True)
        return build_event_tokens(
            sl, o, lookback_h=lookback_h, sat_lookback_h=sat_lookback_h,
            include_landuse=include_landuse, include_satellite=include_satellite,
            latency_h=self.latency_h, max_tokens=max_tokens, quotas=quotas, recent_keep=recent_keep,
        )

    def last_ok_age_h(self, variable: str, origin) -> float:
        """Age (hours) of the newest available ok observation of `variable` at `origin`; inf if none."""
        if variable not in self._series:
            return float("inf")
        t, _, avail = self._series[variable]
        o64 = np.datetime64(_origin_utc(origin).tz_convert("UTC").tz_localize(None), "ns")
        pos = np.searchsorted(avail, o64, side="right") - 1
        if pos < 0:
            return float("inf")
        return float((o64 - t[pos]) / np.timedelta64(1, "h"))

    def sat_age_h(self, origin) -> float:
        """Age of the newest usable (clear) satellite pass available at origin; inf if none."""
        return self.last_ok_age_h("ndti", origin)

    def value_near(self, variable: str, when, tol_h: float = 1.5) -> Optional[float]:
        """Nearest ok observation of `variable` to `when` within tolerance (labels / seasonal refs)."""
        if variable not in self._series:
            return None
        t, v, _ = self._series[variable]
        w64 = np.datetime64(_origin_utc(when).tz_convert("UTC").tz_localize(None), "ns")
        pos = np.searchsorted(t, w64)
        best, best_d = None, None
        for cand in (pos - 1, pos):
            if 0 <= cand < len(t):
                d = abs((t[cand] - w64) / np.timedelta64(1, "h"))
                if d <= tol_h and (best_d is None or d < best_d):
                    best, best_d = float(v[cand]), d
        return best

    def grid_at(
        self,
        origin,
        lookback_h: int = 72,
        target_var: str = "turbidity",
        include_satellite: bool = True,
        include_landuse: bool = True,
        norm_stats: Optional[Dict[str, tuple[float, float]]] = None,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Forward-filled hourly grid + 'fresh observation' mask (vectorised, availability-aware)."""
        channels = grid_channels(target_var, include_satellite, include_landuse)
        o = _origin_utc(origin)
        hours = pd.date_range(end=o.floor("h"), periods=lookback_h, freq="1h", tz="UTC")
        h64 = hours.tz_convert("UTC").tz_localize(None).to_numpy(dtype="datetime64[ns]")
        gv = np.zeros((lookback_h, len(channels)), dtype=np.float32)
        gm = np.zeros((lookback_h, len(channels)), dtype=np.float32)
        for c_idx, ch in enumerate(channels):
            if ch not in self._series:
                continue
            t, v, avail = self._series[ch]
            mu, sd = norm_stats.get(ch, (0.0, 1.0)) if norm_stats else (0.0, 1.0)
            sd = max(sd, 1e-6)
            pos = np.searchsorted(avail, h64, side="right") - 1
            okp = pos >= 0
            if not okp.any():
                continue
            pp = np.clip(pos, 0, None)
            gv[:, c_idx] = np.where(okp, ((v[pp] - mu) / sd), 0.0).astype(np.float32)
            age = (h64 - t[pp]) / np.timedelta64(1, "h")
            gm[:, c_idx] = np.where(okp & (age <= 1.5), 1.0, 0.0).astype(np.float32)
        return gv, gm


def build_resampled_grid(
    observations: pd.DataFrame,
    origin: pd.Timestamp,
    lookback_h: int = 72,
    target_var: str = "turbidity",
    include_satellite: bool = True,
    include_landuse: bool = True,
    norm_stats: Optional[Dict[str, tuple[float, float]]] = None,
    latency_h: Optional[Dict[str, float]] = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Construct forward-filled hourly grid + binary observation mask channels.

    Used by LightGBM and GRU baselines (and the H1 native-vs-resampled ablation).
    Returns (grid_vals, grid_mask), each of shape (lookback_h, n_channels).
    """
    idx = ObsIndex(observations, latency_h=latency_h)
    return idx.grid_at(origin, lookback_h, target_var, include_satellite, include_landuse, norm_stats)


def grid_to_token_tensors(
    grid_vals: np.ndarray,
    grid_mask: np.ndarray,
    channels: Sequence[str],
) -> Dict[str, np.ndarray]:
    """Re-express the resampled hourly grid as AquaSenseNet tokens (the H1 'resampling trap').

    Every grid cell becomes a token whose age is its distance from the forecast origin on the *grid*,
    so a satellite value forward-filled for nine days looks exactly as fresh as a probe reading from
    the same hour. Same architecture as native AquaSense; only the timing representation differs.

    grid_vals / grid_mask: (N, T, C). Returns arrays shaped (N, T*C).
    """
    n, t_len, c = grid_vals.shape
    mod_c = np.array([MODALITY_TO_ID[_VAR_MODALITY.get(ch, "iot")] for ch in channels], dtype=np.int64)
    var_c = np.array([VARIABLE_TO_ID.get(ch, 0) for ch in channels], dtype=np.int64)
    hours_back = (t_len - 1 - np.arange(t_len)).astype(np.float32)  # age relative to origin on the grid
    mod_id = np.broadcast_to(mod_c[None, None, :], (n, t_len, c)).reshape(n, -1).copy()
    var_id = np.broadcast_to(var_c[None, None, :], (n, t_len, c)).reshape(n, -1).copy()
    age = np.broadcast_to(hours_back[None, :, None], (n, t_len, c)).reshape(n, -1).copy()
    return {
        "modality_id": mod_id,
        "variable_id": var_id,
        "value": grid_vals.reshape(n, -1).astype(np.float32),
        "obs_mask": grid_mask.reshape(n, -1).astype(np.float32),
        "pad_mask": np.zeros((n, t_len * c), dtype=bool),
        "age_h": age.astype(np.float32),
    }
