"""Unit, leakage, mask, shape, overfit, and conformal coverage tests for AquaSense."""

import numpy as np
import pandas as pd
import torch

from src.conformal import SplitConformalCalibrator, empirical_coverage
from src.events import (
    ObsIndex, build_event_tokens, build_resampled_grid, grid_channels, grid_to_token_tensors, tokens_to_tensors,
)
from src.evaluate import (
    block_bootstrap_stat, drop_modalities, modality_presence, paired_diff_ci, validate_splits,
)
from src.fetch_nwis import _normalize_waterdata_frame, USGS_PARAMS
from src.fetch_s2 import dedupe_passes
from src.models.aquasense import AquaSenseNet, pinball_loss
from src.models.baselines import predict_persistence, predict_seasonal_naive
from src.qc import apply_iot_qc, apply_satellite_qc


def test_planted_future_observation_leakage():
    """Planted future observations (t > origin) MUST NEVER leak into event tokens."""
    origin = pd.Timestamp("2024-05-10T12:00:00Z")
    base_rows = [
        {"site_id": "01463500", "modality": "iot", "variable": "turbidity", "timestamp": origin - pd.Timedelta(hours=2), "value": 12.5, "quality_flag": "ok"},
        {"site_id": "01463500", "modality": "satellite", "variable": "ndti", "timestamp": origin - pd.Timedelta(days=3), "value": 0.14, "quality_flag": "ok"},
        # Planted future observation 1 second and 6 hours after origin:
        {"site_id": "01463500", "modality": "iot", "variable": "turbidity", "timestamp": origin + pd.Timedelta(seconds=1), "value": 9999.0, "quality_flag": "ok"},
        {"site_id": "01463500", "modality": "iot", "variable": "turbidity", "timestamp": origin + pd.Timedelta(hours=6), "value": -555.0, "quality_flag": "ok"},
    ]
    df_with_future = pd.DataFrame(base_rows)
    df_no_future = df_with_future.iloc[:2].copy()

    tok_a = build_event_tokens(df_with_future, origin=origin)
    tok_b = build_event_tokens(df_no_future, origin=origin)

    assert len(tok_a) == 2
    assert tok_a == tok_b
    for tk in tok_a:
        assert pd.Timestamp(tk["timestamp"]) <= origin
        assert tk["age_h"] >= 0.0


def test_qc_masks_without_repair():
    """Flatlines and out-of-range spikes must be masked and never imputed."""
    t0 = pd.Timestamp("2024-05-01T00:00:00Z")
    vals = [10.0, 11.2, 10.5, 10.5, 10.5, 10.5, 10.5, -5.0]
    df = pd.DataFrame(
        {
            "site_id": ["S1"] * len(vals),
            "modality": ["iot"] * len(vals),
            "variable": ["turbidity"] * len(vals),
            "timestamp": [t0 + pd.Timedelta(hours=i) for i in range(len(vals))],
            "value": vals,
        }
    )
    qc_df = apply_iot_qc(df, flatline_run=4)
    flags = qc_df["quality_flag"].tolist()
    assert flags[:3] == ["ok", "ok", "ok"]
    assert flags[5] == "masked"  # 4th identical 10.5 reading
    assert flags[6] == "masked"
    assert flags[7] == "masked"  # negative turbidity
    # Verify original values preserved (never repaired/imputed)
    assert qc_df["value"].iloc[5] == 10.5
    assert qc_df["value"].iloc[7] == -5.0


def test_satellite_cloud_mask():
    t0 = pd.Timestamp("2024-05-01T00:00:00Z")
    df = pd.DataFrame(
        {
            "site_id": ["S1", "S1"],
            "modality": ["satellite", "satellite"],
            "timestamp": [t0, t0 + pd.Timedelta(days=5)],
            "clear_pixel_fraction": [0.85, 0.15],
            "ndti": [0.12, 0.30],
        }
    )
    out = apply_satellite_qc(df, min_clear_fraction=0.5)
    assert out["quality_flag"].tolist() == ["ok", "masked"]


def test_aquasense_shapes_and_overfit_one_batch():
    """Verify AquaSenseNet output shapes, non-crossing quantiles, and ability to overfit one synthetic batch."""
    torch.manual_seed(0)
    origin = pd.Timestamp("2024-06-01T00:00:00Z")
    rng = np.random.default_rng(7)
    bsz = 8
    packed_list = []
    targets = []

    for i in range(bsz):
        level = 10.0 + i * 3.0
        rows = [
            {"site_id": "S1", "modality": "iot", "variable": "turbidity", "timestamp": origin - pd.Timedelta(hours=h), "value": level + rng.normal(0, 0.1), "quality_flag": "ok"}
            for h in range(1, 12)
        ]
        toks = build_event_tokens(pd.DataFrame(rows), origin=origin)
        packed_list.append(tokens_to_tensors(toks, max_tokens=32))
        targets.append(level)

    batch = {k: torch.from_numpy(np.stack([p[k] for p in packed_list])) for k in packed_list[0] if k != "valid_count"}
    y = torch.tensor(targets, dtype=torch.float32)

    model = AquaSenseNet(d_model=32, n_heads=4)
    opt = torch.optim.Adam(model.parameters(), lr=0.02)

    initial_loss = None
    final_loss = None
    for step in range(80):
        opt.zero_grad()
        preds, attn = model(
            batch["modality_id"],
            batch["variable_id"],
            batch["value"],
            batch["obs_mask"],
            batch["pad_mask"],
            batch["age_h"],
        )
        assert preds.shape == (bsz, 3)
        assert attn.shape[0] == bsz
        # Non-crossing quantiles
        assert torch.all(preds[:, 0] <= preds[:, 1] + 1e-5)
        assert torch.all(preds[:, 1] <= preds[:, 2] + 1e-5)
        loss = pinball_loss(preds, y)
        if step == 0:
            initial_loss = float(loss.item())
        loss.backward()
        opt.step()
        final_loss = float(loss.item())

    assert final_loss < initial_loss * 0.25


def test_conformal_coverage_synthetic():
    """Split conformal calibration achieves near-nominal coverage on exchangeable synthetic data."""
    rng = np.random.default_rng(123)
    n_cal, n_test = 400, 600
    y_cal = rng.normal(20.0, 4.0, size=n_cal)
    y_test = rng.normal(20.0, 4.0, size=n_test)

    # Deliberately under-covering raw intervals
    q_low_cal = np.full(n_cal, 18.0)
    q_high_cal = np.full(n_cal, 22.0)
    q_low_test = np.full(n_test, 18.0)
    q_high_test = np.full(n_test, 22.0)

    cal = SplitConformalCalibrator(alpha=0.20).fit(y_cal, q_low_cal, q_high_cal)
    lo, hi = cal.predict(q_low_test, q_high_test)
    cov = empirical_coverage(y_test, lo, hi)
    assert 0.74 <= cov <= 0.88


# ---------------------------------------------------------------------------------------------------
# Regression tests for the v2 fixes
# ---------------------------------------------------------------------------------------------------
def _dense_obs(origin, days=8, cadence_min=15):
    rows = []
    for v in ["turbidity", "water_temp_c", "conductance_us_cm", "dissolved_oxygen_mg_l", "ph"]:
        for k in range(days * 24 * 60 // cadence_min):
            rows.append(("S", "iot", v, origin - pd.Timedelta(minutes=cadence_min * k), 10.0 + np.sin(k), "ok"))
    rows.append(("S", "satellite", "ndti", origin - pd.Timedelta(days=3), 0.1, "ok"))
    for v in ["lu_urban", "lu_forest", "lu_agriculture"]:
        rows.append(("S", "land_use", v, pd.Timestamp("2021-07-01T00:00:00Z"), 0.3, "ok"))
    return pd.DataFrame(rows, columns=["site_id", "modality", "variable", "timestamp", "value", "quality_flag"])


def test_slow_modalities_survive_the_token_budget():
    """Dense 15-min IoT must NOT crowd satellite / land-use tokens out of the fixed token slots."""
    origin = pd.Timestamp("2024-05-10T12:00:00Z")
    obs = _dense_obs(origin)
    toks = build_event_tokens(obs, origin)
    assert len(toks) > 3000
    packed = tokens_to_tensors(toks, max_tokens=192)
    live = ~packed["pad_mask"]
    mods = packed["modality_id"][live]
    assert (mods == 1).sum() >= 1, "satellite token was dropped"
    assert (mods == 2).sum() >= 1, "land-use token was dropped"
    # IoT history must reach well beyond the ~10 h that 'keep newest 192' would give
    iot_age = packed["age_h"][live & (packed["modality_id"] == 0)]
    assert iot_age.max() > 100.0
    # newest readings stay at native resolution
    assert np.sort(iot_age)[0] < 0.5


def test_obsindex_matches_dataframe_path_and_is_causal():
    origin = pd.Timestamp("2024-05-10T12:00:00Z")
    obs = _dense_obs(origin, days=3, cadence_min=60)
    future = obs.iloc[:2].copy()
    future["timestamp"] = origin + pd.Timedelta(hours=5)
    future["value"] = 9999.0
    obs2 = pd.concat([obs, future], ignore_index=True)
    a = ObsIndex(obs2).tokens_at(origin, max_tokens=64)
    b = ObsIndex(obs).tokens_at(origin, max_tokens=64)
    assert a == b
    assert all(pd.Timestamp(t["timestamp"]) <= origin for t in a)
    assert len(a) <= 64


def test_availability_latency_withholds_fresh_satellite_pass():
    origin = pd.Timestamp("2024-05-10T12:00:00Z")
    rows = [
        {"site_id": "S", "modality": "iot", "variable": "turbidity", "timestamp": origin - pd.Timedelta(hours=1), "value": 5.0, "quality_flag": "ok"},
        {"site_id": "S", "modality": "satellite", "variable": "ndti", "timestamp": origin - pd.Timedelta(hours=10), "value": 0.2, "quality_flag": "ok"},
    ]
    df = pd.DataFrame(rows)
    with_lat = build_event_tokens(df, origin, latency_h={"satellite": 72.0})
    no_lat = build_event_tokens(df, origin)
    assert [t["modality"] for t in with_lat] == ["iot"]
    assert sorted(t["modality"] for t in no_lat) == ["iot", "satellite"]
    idx = ObsIndex(df, latency_h={"satellite": 72.0})
    assert idx.sat_age_h(origin) == float("inf")
    assert ObsIndex(df).sat_age_h(origin) == 10.0


def test_qc_keeps_storm_onset_and_quantised_data():
    """Real storm rises and integer-resolution plateaus must not be masked wholesale."""
    t0 = pd.Timestamp("2024-05-01T00:00:00Z")
    rng = np.random.default_rng(0)

    def run(vals, var="turbidity", mins=15):
        df = pd.DataFrame({"site_id": "S", "modality": "iot", "variable": var,
                           "timestamp": [t0 + pd.Timedelta(minutes=mins * i) for i in range(len(vals))], "value": vals})
        return apply_iot_qc(df)["quality_flag"].tolist()

    base = list(np.round(8 + rng.normal(0, 0.3, 40), 1))
    storm = base + [11.0, 16.0, 26.0, 40.0, 60.0, 85.0, 110.0]  # steep but real rise (< 5x median per step)
    assert run(storm)[40:].count("masked") == 0
    # an absurd glitch is still caught
    glitch = base + [900.0] + base[:5]
    assert run(glitch)[40] == "masked"
    # a persistent regime change is accepted after the persistence window
    step = base + [95.0] * 12
    f = run(step)
    assert f[-1] == "ok" and f[-5:].count("masked") == 0
    # conductance reported to 1 uS/cm: short plateaus are not flatlines
    cond = [412.0] * 20 + [413.0] * 20
    assert run(cond, "conductance_us_cm").count("masked") == 0
    # but a 24 h-long dead plateau is
    assert run([412.0] * 120, "conductance_us_cm").count("masked") > 50


def test_seasonal_naive_uses_reference_and_falls_back():
    pers = np.array([5.0, 6.0, 7.0])
    ref = np.array([2.0, np.nan, 9.0])
    out = predict_seasonal_naive(ref, pers)
    assert out.tolist() == [2.0, 6.0, 9.0]
    grid = np.arange(72, dtype=np.float32).reshape(1, 72, 1)
    assert predict_persistence(grid)[0] == 71.0


def test_resampled_grid_causal_and_token_conversion_hides_staleness():
    origin = pd.Timestamp("2024-05-10T12:00:00Z")
    obs = _dense_obs(origin, days=5, cadence_min=60)
    fut = obs.iloc[:1].copy()
    fut["timestamp"] = origin + pd.Timedelta(hours=2)
    fut["value"] = 5555.0
    ga, ma = build_resampled_grid(pd.concat([obs, fut], ignore_index=True), origin)
    gb, mb = build_resampled_grid(obs, origin)
    assert np.array_equal(ga, gb) and np.array_equal(ma, mb)
    ch = grid_channels()
    tok = grid_to_token_tensors(ga[None], ma[None], ch)
    n_ch = len(ch)
    assert tok["value"].shape == (1, 72 * n_ch)
    # H1 trap: forward-filled satellite cells carry grid-relative age (<= 71 h) although the pass is 72+ h old
    sat_cols = np.flatnonzero(tok["modality_id"][0] == 1)
    assert len(sat_cols) == 72 and tok["age_h"][0][sat_cols].max() <= 71.0


def test_ablation_masking_removes_only_the_requested_modality():
    origin = pd.Timestamp("2024-05-10T12:00:00Z")
    packed = tokens_to_tensors(build_event_tokens(_dense_obs(origin), origin), max_tokens=192)
    toks = {k: v[None] for k, v in packed.items() if k != "valid_count"}
    full = modality_presence(toks)
    no_sat = modality_presence(drop_modalities(toks, [1]))
    no_lu = modality_presence(drop_modalities(toks, [2]))
    assert full["satellite"] == 1.0 and full["land_use"] == 1.0
    assert no_sat["satellite"] == 0.0 and no_sat["land_use"] == 1.0
    assert no_lu["land_use"] == 0.0 and no_lu["satellite"] == 1.0


def test_split_validation_enforces_purge_gap():
    cfg = {"project": {"horizon_h": 24}, "splits": {
        "purge_gap_h": 48, "train_start": "2022-01-01T00:00:00Z", "train_end": "2023-06-30T23:00:00Z",
        "cal_start": "2023-07-03T00:00:00Z", "cal_end": "2023-12-31T23:00:00Z",
        "test_start": "2024-01-03T00:00:00Z", "test_end": "2024-09-30T23:00:00Z"}}
    validate_splits(cfg)
    bad = {**cfg, "splits": {**cfg["splits"], "cal_start": "2023-07-01T12:00:00Z"}}
    try:
        validate_splits(bad)
        raise AssertionError("expected ValueError")
    except ValueError:
        pass
    bad2 = {**cfg, "splits": {**cfg["splits"], "purge_gap_h": 12}}
    try:
        validate_splits(bad2)
        raise AssertionError("expected ValueError")
    except ValueError:
        pass


def test_bootstrap_ci_and_paired_diff_sign():
    rng = np.random.default_rng(0)
    y = rng.normal(20, 5, 400)
    good = y + rng.normal(0, 0.5, 400)
    bad = y + rng.normal(0, 4.0, 400)
    d = paired_diff_ci(y, bad, good, n_boot=200)  # MAE(bad) - MAE(good) > 0 => good is better
    assert d["diff_mean"] > 0 and d["ci"][0] > 0
    s = block_bootstrap_stat(np.full(100, 0.01), n_boot=50)
    assert abs(s["diff_mean"] - 0.01) < 1e-9


def test_waterdata_frame_normalisation():
    raw = pd.DataFrame({
        "time": pd.to_datetime(["2024-01-01T00:00:00Z", "2024-01-01T00:15:00Z", "2024-01-01T00:15:00Z"]),
        "value": ["3.1", "3.2", "x"], "parameter_code": ["63680", "63680", "00010"], "approval_status": ["Approved"] * 3})
    out = _normalize_waterdata_frame(raw, "01463500", USGS_PARAMS)
    assert out["variable"].tolist() == ["turbidity", "turbidity"]
    assert out["value"].tolist() == [3.1, 3.2]


def test_dedupe_s2_tile_overlap():
    t = pd.Timestamp("2024-03-01T15:40:00Z")
    df = pd.DataFrame({"timestamp": [t, t + pd.Timedelta(minutes=2), t + pd.Timedelta(days=5)],
                       "clear_pixel_fraction": [0.4, 0.9, 0.7]})
    out = dedupe_passes(df)
    assert len(out) == 2 and out["clear_pixel_fraction"].tolist()[0] == 0.9


def test_conformal_log_space_roundtrip_keeps_coverage():
    """Calibrating in log space and inverting keeps near-nominal coverage on heavy-tailed targets."""
    rng = np.random.default_rng(5)
    n_cal, n_test = 800, 1200
    y_cal = rng.lognormal(2.0, 0.9, n_cal)
    y_test = rng.lognormal(2.0, 0.9, n_test)
    lo = np.full(n_cal, np.log1p(4.0))
    hi = np.full(n_cal, np.log1p(10.0))
    cal = SplitConformalCalibrator(alpha=0.2).fit(np.log1p(y_cal), lo, hi)
    l, h = cal.predict(np.full(n_test, np.log1p(4.0)), np.full(n_test, np.log1p(10.0)))
    cov = empirical_coverage(y_test, np.expm1(l), np.expm1(h))
    assert 0.74 <= cov <= 0.87
