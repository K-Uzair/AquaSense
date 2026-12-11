"""Pre-flight check: do the configured sites actually publish turbidity (63680) for the study window?

Run:  python -m src.check_data --config config.yaml
Prints one row per site/parameter with the record count so you find data gaps BEFORE a long run.
"""

import argparse
from pathlib import Path

import pandas as pd
import yaml

from src.fetch_nwis import USGS_PARAMS


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.yaml")
    args = ap.parse_args(argv)
    cfg = yaml.safe_load(Path(args.config).read_text(encoding="utf-8"))
    sites = cfg["sites"]["train"] + cfg["sites"]["test_unseen"]
    start, end = cfg["splits"]["train_start"][:10], cfg["splits"]["test_end"][:10]
    try:
        from dataretrieval import waterdata
    except ImportError:
        print("dataretrieval>=1.1 with the `waterdata` module is required: pip install -U dataretrieval")
        return 2

    ok_all = True
    for sid in sites:
        try:
            meta, _ = waterdata.get_time_series_metadata(
                monitoring_location_id=f"USGS-{sid}", parameter_code=list(USGS_PARAMS.keys()))
        except Exception as exc:  # noqa: BLE001
            print(f"{sid}: metadata query failed: {exc}")
            ok_all = False
            continue
        if meta is None or meta.empty:
            print(f"{sid}: NO continuous water-quality series found")
            ok_all = False
            continue
        meta = meta.copy()
        have = set(meta["parameter_code"].astype(str))
        for code, name in USGS_PARAMS.items():
            row = meta[meta["parameter_code"].astype(str) == code]
            span = ""
            if not row.empty and {"begin", "end"} <= set(row.columns):
                span = f"{pd.to_datetime(row['begin']).min():%Y-%m-%d} .. {pd.to_datetime(row['end']).max():%Y-%m-%d}"
            print(f"{sid}  {code}  {name:<22} {'yes' if code in have else 'NO '}  {span}")
        if "63680" not in have:
            ok_all = False
            print(f"  -> {sid} has no turbidity (63680): choose a different site or parameter before running.")
    print(f"\nStudy window: {start} .. {end}")
    return 0 if ok_all else 1


if __name__ == "__main__":
    raise SystemExit(main())
