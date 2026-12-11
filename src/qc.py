"""Causal quality control for IoT and satellite observations.

Rule: mask bad values (quality_flag='masked'), NEVER impute or repair them.
All checks are strictly causal (backward-looking only) to prevent temporal leakage.

Design notes (why the rules look the way they do):
  * Flatline detection is duration-aware. A sensor that repeats one value for four 15-minute
    readings is usually just quantised (conductance to 1 uS/cm, pH to 0.01), not stuck. A run only
    counts as a flatline when it has >= flatline_run readings AND lasts at least a per-variable
    minimum number of hours.
  * Spike detection uses a robust causal baseline (median/MAD of the last *accepted* readings) and
    requires a jump that is statistically extreme, physically large for that variable, and abrupt
    relative to the previous accepted reading. Real storm-onset turbidity rises must survive QC, so a
    sustained change is accepted as signal after `spike_persist` consecutive anomalous readings
    instead of being masked forever.
"""

from collections import deque
from typing import Dict, Optional, Tuple
import numpy as np
import pandas as pd

# Physical validity bounds per variable
PHYSICAL_BOUNDS: Dict[str, Tuple[float, float]] = {
    "turbidity": (0.0, 2000.0),
    "water_temp_c": (-2.0, 45.0),
    "conductance_us_cm": (0.0, 60000.0),
    "dissolved_oxygen_mg_l": (0.0, 25.0),
    "ph": (0.0, 14.0),
    "ndti": (-1.0, 1.0),
}

# Minimum duration (hours) an identical-value run must last before it is called a flatline.
FLATLINE_MIN_HOURS: Dict[str, float] = {
    "turbidity": 3.0,
    "water_temp_c": 6.0,
    "conductance_us_cm": 12.0,
    "dissolved_oxygen_mg_l": 6.0,
    "ph": 12.0,
}

# Spike jump rule per variable: ("rel", k) -> |x - median| > k * max(|median|, floor)
#                               ("abs", d) -> |x - median| > d
SPIKE_JUMP: Dict[str, Tuple[str, float]] = {
    "turbidity": ("rel", 5.0),
    "conductance_us_cm": ("rel", 3.0),
    "water_temp_c": ("abs", 4.0),
    "dissolved_oxygen_mg_l": ("abs", 5.0),
    "ph": ("abs", 1.5),
}
SPIKE_REL_FLOOR: Dict[str, float] = {"turbidity": 2.0, "conductance_us_cm": 50.0}


def apply_iot_qc(
    df: pd.DataFrame,
    flatline_run: int = 4,
    flatline_tol: float = 1e-4,
    spike_window: int = 12,
    spike_z: float = 8.0,
    spike_persist: int = 3,
    flatline_min_hours: Optional[Dict[str, float]] = None,
) -> pd.DataFrame:
    """Apply causal range, flatline, and spike checks to IoT observations.

    Never alters 'value' (no imputation); only sets 'quality_flag' to 'ok' or 'masked'.
    """
    if df.empty:
        out = df.copy()
        out["quality_flag"] = pd.Series(dtype=str)
        return out

    min_hours = dict(FLATLINE_MIN_HOURS)
    if flatline_min_hours:
        min_hours.update(flatline_min_hours)

    out = df.sort_values("timestamp").reset_index(drop=True).copy()
    flags = np.array(["ok"] * len(out), dtype=object)
    ts_all = pd.to_datetime(out["timestamp"], utc=True).dt.tz_convert("UTC").dt.tz_localize(None).to_numpy(dtype="datetime64[ns]")

    for var, idxs in out.groupby("variable", sort=False).groups.items():
        idx_arr = np.sort(np.asarray(list(idxs), dtype=int))
        vals = out.loc[idx_arr, "value"].to_numpy(dtype=float)
        tvals = ts_all[idx_arr]
        var = str(var)

        # 1. Physical range & NaN check
        lo, hi = PHYSICAL_BOUNDS.get(var, (-np.inf, np.inf))
        bad = ~np.isfinite(vals) | (vals < lo) | (vals > hi)

        # 2. Causal flatline check: >= flatline_run identical readings lasting >= min hours
        need_h = float(min_hours.get(var, 3.0))
        run, run_start = 1, 0
        for k in range(1, len(vals)):
            if np.isfinite(vals[k]) and np.isfinite(vals[k - 1]) and abs(vals[k] - vals[k - 1]) <= flatline_tol:
                run += 1
            else:
                run, run_start = 1, k
            if run >= flatline_run:
                dur_h = (tvals[k] - tvals[run_start]) / np.timedelta64(1, "h")
                if dur_h >= need_h:
                    bad[k] = True

        # 3. Causal spike check against the last accepted readings (never future values)
        mode, thr = SPIKE_JUMP.get(var, (None, 0.0))
        floor = SPIKE_REL_FLOOR.get(var, 1.0)
        good = deque(maxlen=spike_window)
        consec = 0
        for k in range(len(vals)):
            if bad[k] or not np.isfinite(vals[k]):
                continue
            if len(good) >= 4:
                hist = np.fromiter(good, dtype=float)
                med = float(np.median(hist))
                mad = float(np.median(np.abs(hist - med)))
                scale = max(1.4826 * mad, 1e-3)
                dev = abs(vals[k] - med)
                extreme = dev / scale > spike_z
                # A glitch jumps away from BOTH the recent baseline and the previous accepted reading.
                # A real storm rise is continuous: each step is moderate relative to the previous reading,
                # even though the median (a lagging baseline) is still far behind.
                prev = good[-1]
                dev_prev = abs(vals[k] - prev)
                if mode == "rel":
                    large = (dev > thr * max(abs(med), floor)) and (dev_prev > (thr - 1.0) * max(abs(prev), floor))
                elif mode == "abs":
                    large = (dev > thr) and (dev_prev > 0.5 * thr)
                else:
                    large = True
                if extreme and large:
                    consec += 1
                    if consec <= spike_persist:
                        bad[k] = True  # isolated/short excursion -> masked
                        continue
                    # sustained change: accept as real signal
                else:
                    consec = 0
            good.append(vals[k])

        flags[idx_arr[bad]] = "masked"

    out["quality_flag"] = flags
    return out


def apply_satellite_qc(df: pd.DataFrame, min_clear_fraction: float = 0.5) -> pd.DataFrame:
    """Mask satellite passes below clear-pixel threshold or with invalid NDTI."""
    if df.empty:
        return df.copy()
    out = df.sort_values("timestamp").reset_index(drop=True).copy()
    clear_ok = out["clear_pixel_fraction"].fillna(0.0) >= min_clear_fraction
    ndti_ok = out["ndti"].notna() & np.isfinite(out["ndti"])
    out["quality_flag"] = np.where(clear_ok & ndti_ok, "ok", "masked")
    return out
