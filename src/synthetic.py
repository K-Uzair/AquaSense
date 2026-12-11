"""Synthetic multi-rate river data for offline smoke tests.

*** Everything produced here is SYNTHETIC. ***  It exists so the full pipeline (QC -> tokens -> models
-> conformal -> results.json) can be exercised without network access. Any results.json produced from it
carries meta.synthetic = true and must never be reported as a scientific result.
"""

from typing import Dict, Tuple
import numpy as np
import pandas as pd

from src.qc import apply_iot_qc, apply_satellite_qc
from src.sites import SiteInfo

# Per-site "personalities" so the held-out site is genuinely different (distribution shift).
SITE_PARAMS: Dict[str, Dict[str, float]] = {
    "01463500": dict(base=9.0, storm_amp=45.0, storm_rate=1 / 11.0, cond=330.0, temp_mean=13.0, lu=(0.22, 0.45, 0.18)),
    "01646500": dict(base=14.0, storm_amp=70.0, storm_rate=1 / 9.0, cond=420.0, temp_mean=14.5, lu=(0.18, 0.5, 0.2)),
    "14211720": dict(base=6.0, storm_amp=30.0, storm_rate=1 / 13.0, cond=120.0, temp_mean=12.0, lu=(0.3, 0.35, 0.12)),
}


def make_synthetic_site(
    site: SiteInfo,
    start_iso: str,
    end_iso: str,
    seed: int = 0,
    cadence_min: int = 60,
) -> Tuple[pd.DataFrame, Dict[str, dict]]:
    """Return (merged observations after QC, completeness dict) for one synthetic site."""
    sp = SITE_PARAMS.get(site.site_id, SITE_PARAMS["01463500"])
    rng = np.random.default_rng(seed + int(site.site_id[-4:]))
    t = pd.date_range(start_iso, end_iso, freq=f"{cadence_min}min", tz="UTC")
    n = len(t)
    hours = (t - t[0]).total_seconds().to_numpy() / 3600.0
    doy = t.dayofyear.to_numpy()

    # storms: Poisson arrivals, exponential recession
    turb = sp["base"] * (1.0 + 0.25 * np.sin(2 * np.pi * (hours - 8) / 24)) * (1.0 + 0.3 * np.sin(2 * np.pi * doy / 365.0))
    s = 0.0
    while s < hours[-1]:
        s += rng.exponential(1.0 / sp["storm_rate"]) * 24.0 / 3.0 + 6.0
        amp = sp["storm_amp"] * rng.lognormal(0.0, 0.6)
        rise = 4.0 + 6.0 * rng.random()
        dt = hours - s
        tau = 28.0 * (0.6 + rng.random())
        pulse = np.where(dt >= 0, np.where(dt < rise, dt / rise, np.exp(-np.clip(dt - rise, 0.0, None) / tau)), 0.0)
        turb = turb + amp * pulse
    turb = np.clip(turb * rng.lognormal(0.0, 0.05, n), 0.3, 1800.0)
    temp = sp["temp_mean"] + 9.0 * np.sin(2 * np.pi * (doy - 110) / 365.0) + 1.2 * np.sin(2 * np.pi * (hours - 15) / 24) + rng.normal(0, 0.1, n)
    cond = np.round(sp["cond"] * (1.0 - 0.0016 * np.minimum(turb, 300)) + rng.normal(0, 3, n))
    ph = np.round(7.9 - 0.004 * np.minimum(turb, 200) + rng.normal(0, 0.03, n), 2)
    dox = np.round(10.5 - 0.22 * (temp - 10) - 0.01 * np.minimum(turb, 200) + rng.normal(0, 0.1, n), 2)
    cols = {"turbidity": np.round(turb, 1), "water_temp_c": np.round(temp, 2), "conductance_us_cm": cond,
            "ph": ph, "dissolved_oxygen_mg_l": dox}

    iot_parts = []
    for var, vals in cols.items():
        vals = vals.astype(float).copy()
        # sensor faults: random dropouts, flatlines, and a few wild spikes
        keep = rng.random(n) > 0.03
        for _ in range(max(2, n // 6000)):
            a = int(rng.integers(0, max(n - 40, 1)))
            vals[a : a + int(rng.integers(8, 30))] = vals[a]
        for _ in range(max(1, n // 9000)):
            vals[int(rng.integers(0, n))] = vals.max() * 6 if var == "turbidity" else vals.max()
        iot_parts.append(pd.DataFrame({
            "site_id": site.site_id, "modality": "iot", "variable": var,
            "timestamp": t[keep], "value": vals[keep],
        }))
    iot = apply_iot_qc(pd.concat(iot_parts, ignore_index=True))
    iot = iot[["site_id", "modality", "variable", "timestamp", "value", "quality_flag"]]

    # Sentinel-2: ~5-day revisit, cloud-gapped; NDTI loosely tied to turbidity at the pass time
    sat_t = pd.date_range(t[0] + pd.Timedelta(hours=10), t[-1], freq="5D", tz="UTC")
    pos = np.clip(np.searchsorted(t.to_numpy(), sat_t.to_numpy()), 0, n - 1)
    clear = np.clip(rng.beta(1.6, 1.2, len(sat_t)) , 0, 1)
    ndti = -0.12 + 0.07 * np.log1p(turb[pos]) + rng.normal(0, 0.015, len(sat_t))
    sat = apply_satellite_qc(pd.DataFrame({
        "site_id": site.site_id, "modality": "satellite", "timestamp": sat_t,
        "clear_pixel_fraction": clear, "ndti": ndti,
    }))
    sat_long = sat[["site_id", "modality", "timestamp", "ndti", "quality_flag"]].rename(columns={"ndti": "value"})
    sat_long["variable"] = "ndti"

    lu_ts = pd.Timestamp(f"{site.nlcd_year}-07-01T00:00:00Z")
    urban, forest, agri = sp["lu"]
    lu = pd.DataFrame([
        {"site_id": site.site_id, "modality": "land_use", "variable": v, "timestamp": lu_ts, "value": f, "quality_flag": "ok"}
        for v, f in (("lu_urban", urban), ("lu_forest", forest), ("lu_agriculture", agri))
    ])
    merged = pd.concat([iot, sat_long[iot.columns], lu[iot.columns]], ignore_index=True)
    merged["timestamp"] = pd.to_datetime(merged["timestamp"], utc=True)
    merged = merged.sort_values("timestamp").reset_index(drop=True)
    completeness = {
        "iot": {"complete": True, "rows": int(len(iot)), "source": "synthetic", "error": None},
        "satellite": {"complete": True, "rows": int(len(sat)), "source": "synthetic", "error": None},
        "land_use": {"complete": True, "rows": int(len(lu)), "source": "synthetic", "error": None},
    }
    return merged, completeness
