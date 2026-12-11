"""Fetch Sentinel-2 SR Harmonized water reflectance & NDTI via Google Earth Engine."""

from dataclasses import dataclass
from pathlib import Path
from typing import Optional
import logging

import pandas as pd

from src.ee_utils import init_earth_engine
from src.sites import SiteInfo

logger = logging.getLogger(__name__)

# SCL classes considered clear water/land vs cloud/shadow/invalid
# SCL 6 = water, 4 = vegetation, 5 = bare soil, 7 = unclassified; 3,8,9,10,11 = cloud/shadow/snow
CLEAR_SCL_CLASSES = [4, 5, 6, 7]
WATER_SCL_CLASS = 6


@dataclass
class S2FetchStatus:
    site_id: str
    complete: bool
    passes: int
    cache_path: Optional[Path]
    error: Optional[str] = None


def compute_ndti(b4_red: float, b3_green: float) -> float:
    """Normalized Difference Turbidity Index: (Red - Green) / (Red + Green)."""
    denom = b4_red + b3_green
    if denom == 0:
        return float("nan")
    return float((b4_red - b3_green) / denom)


def dedupe_passes(df: pd.DataFrame, window: str = "30min") -> pd.DataFrame:
    """Collapse tile-overlap duplicates of the same overpass, keeping the clearest pass."""
    if df.empty:
        return df
    out = df.copy()
    out["_bin"] = out["timestamp"].dt.floor(window)
    out = out.sort_values(["_bin", "clear_pixel_fraction"], ascending=[True, False]).drop_duplicates("_bin", keep="first")
    return out.drop(columns="_bin").sort_values("timestamp").reset_index(drop=True)


def fetch_sentinel2_site(
    site: SiteInfo,
    start_iso: str,
    end_iso: str,
    cache_dir: Path,
    min_clear_fraction: float = 0.5,
    force: bool = False,
    ee_project: Optional[str] = None,
) -> tuple[pd.DataFrame, S2FetchStatus]:
    """Extract Sentinel-2 SR Harmonized bands + NDTI over the site buffer.

    Never imputes cloudy passes: passes with clear_pixel_fraction < min_clear_fraction
    are retained with quality_flag='masked' so staleness and cloud gaps remain explicit.
    """
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    out_path = cache_dir / f"s2_{site.site_id}.parquet"

    if out_path.exists() and not force:
        df = pd.read_parquet(out_path)
        return df, S2FetchStatus(site_id=site.site_id, complete=not df.empty, passes=len(df), cache_path=out_path)

    ok, msg = init_earth_engine(ee_project)
    if not ok:
        logger.error(msg)
        return pd.DataFrame(), S2FetchStatus(site_id=site.site_id, complete=False, passes=0, cache_path=None, error=msg)
    import ee

    try:
        geom = ee.Geometry.Point([site.lon, site.lat]).buffer(site.buffer_m)
        col = (
            ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
            .filterBounds(geom)
            .filterDate(start_iso[:10], end_iso[:10])
        )

        def _extract_image(img):
            scl = img.select("SCL")
            clear_mask = scl.eq(4).Or(scl.eq(5)).Or(scl.eq(6)).Or(scl.eq(7))
            water_mask = scl.eq(WATER_SCL_CLASS)
            use_mask = water_mask.And(clear_mask)

            clear_frac_dict = clear_mask.rename("clear_frac").reduceRegion(
                reducer=ee.Reducer.mean(), geometry=geom, scale=20, maxPixels=1e6
            )
            bands = img.select(["B2", "B3", "B4", "B8A"]).divide(10000.0).updateMask(use_mask)
            means = bands.reduceRegion(
                reducer=ee.Reducer.mean(), geometry=geom, scale=20, maxPixels=1e6
            )
            return ee.Feature(
                None,
                {
                    "time_ms": img.get("system:time_start"),
                    "clear_frac": clear_frac_dict.get("clear_frac"),
                    "B2": means.get("B2"),
                    "B3": means.get("B3"),
                    "B4": means.get("B4"),
                    "B8A": means.get("B8A"),
                },
            )

        feats = col.map(_extract_image).getInfo()["features"]
    except Exception as exc:  # noqa: BLE001
        msg = f"Earth Engine extraction failed for {site.site_id}: {exc}"
        logger.error(msg)
        return pd.DataFrame(), S2FetchStatus(site_id=site.site_id, complete=False, passes=0, cache_path=None, error=msg)

    rows = []
    for f in feats:
        props = f.get("properties", {})
        tms = props.get("time_ms")
        if tms is None:
            continue
        ts = pd.to_datetime(tms, unit="ms", utc=True)
        clear_frac = props.get("clear_frac")
        b3 = props.get("B3")
        b4 = props.get("B4")
        b8a = props.get("B8A")
        usable = (
            clear_frac is not None
            and clear_frac >= min_clear_fraction
            and b3 is not None
            and b4 is not None
        )
        ndti = compute_ndti(float(b4), float(b3)) if usable else float("nan")
        rows.append(
            {
                "site_id": site.site_id,
                "modality": "satellite",
                "timestamp": ts,
                "clear_pixel_fraction": float(clear_frac) if clear_frac is not None else 0.0,
                "b2": float(props["B2"]) if props.get("B2") is not None else float("nan"),
                "b3": float(b3) if b3 is not None else float("nan"),
                "b4": float(b4) if b4 is not None else float("nan"),
                "b8a": float(b8a) if b8a is not None else float("nan"),
                "ndti": ndti,
                "quality_flag": "ok" if usable else "masked",
            }
        )

    df = dedupe_passes(pd.DataFrame(rows)) if rows else pd.DataFrame()
    if df.empty:
        return df, S2FetchStatus(site_id=site.site_id, complete=False, passes=0, cache_path=None, error="No passes found")

    df.to_parquet(out_path, index=False)
    return df, S2FetchStatus(site_id=site.site_id, complete=True, passes=len(df), cache_path=out_path)
