"""NLCD annual land-use class fractions within a context buffer around the gauge."""

from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Optional
import logging

import pandas as pd

from src.ee_utils import init_earth_engine
from src.sites import SiteInfo

logger = logging.getLogger(__name__)

# Aggregated NLCD classes relevant to watershed runoff & turbidity
NLCD_GROUPS: Dict[str, tuple[int, ...]] = {
    "lu_water": (11, 12),
    "lu_urban": (21, 22, 23, 24),
    "lu_barren": (31,),
    "lu_forest": (41, 42, 43),
    "lu_shrub_grass": (52, 71),
    "lu_agriculture": (81, 82),
    "lu_wetlands": (90, 95),
}


@dataclass
class LandUseStatus:
    site_id: str
    complete: bool
    product_year: int
    cache_path: Optional[Path]
    error: Optional[str] = None


def fetch_nlcd_site(
    site: SiteInfo,
    cache_dir: Path,
    force: bool = False,
    ee_project: Optional[str] = None,
) -> tuple[pd.DataFrame, LandUseStatus]:
    """Compute NLCD class fractions in a buffer around the site via Earth Engine.

    Stores product_year timestamp (July 1 of product year) so age_h reflects true annual staleness.
    If Earth Engine is unavailable, returns empty DataFrame and marks site incomplete.
    """
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    out_path = cache_dir / f"nlcd_{site.site_id}.parquet"

    if out_path.exists() and not force:
        df = pd.read_parquet(out_path)
        return df, LandUseStatus(site_id=site.site_id, complete=not df.empty, product_year=site.nlcd_year, cache_path=out_path)

    ok, init_msg = init_earth_engine(ee_project)
    if not ok:
        logger.warning(init_msg)
        return pd.DataFrame(), LandUseStatus(site_id=site.site_id, complete=False, product_year=site.nlcd_year, cache_path=None, error=init_msg)
    try:
        import ee
        geom = ee.Geometry.Point([site.lon, site.lat]).buffer(site.lu_buffer_m)
        img = ee.Image(f"USGS/NLCD_RELEASES/2021_REL/NLCD/{site.nlcd_year}").select("landcover")
        hist = img.reduceRegion(
            reducer=ee.Reducer.frequencyHistogram(),
            geometry=geom,
            scale=30,
            maxPixels=1e7,
        ).getInfo().get("landcover", {})
    except Exception as exc:  # noqa: BLE001
        msg = f"NLCD fetch failed for {site.site_id}: {exc}"
        logger.warning(msg)
        return pd.DataFrame(), LandUseStatus(site_id=site.site_id, complete=False, product_year=site.nlcd_year, cache_path=None, error=msg)

    total = sum(float(v) for v in hist.values())
    if total <= 0:
        return pd.DataFrame(), LandUseStatus(site_id=site.site_id, complete=False, product_year=site.nlcd_year, cache_path=None, error="Empty histogram")

    product_ts = pd.Timestamp(f"{site.nlcd_year}-07-01T00:00:00Z")
    rows = []
    for group_name, codes in NLCD_GROUPS.items():
        frac = sum(float(hist.get(str(c), 0.0)) for c in codes) / total
        rows.append(
            {
                "site_id": site.site_id,
                "modality": "land_use",
                "variable": group_name,
                "timestamp": product_ts,
                "product_year": site.nlcd_year,
                "value": float(frac),
                "quality_flag": "ok",
            }
        )

    df = pd.DataFrame(rows)
    df.to_parquet(out_path, index=False)
    return df, LandUseStatus(site_id=site.site_id, complete=True, product_year=site.nlcd_year, cache_path=out_path)
