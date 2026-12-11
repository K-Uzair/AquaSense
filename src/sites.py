"""Site registry for AquaSense USGS + Sentinel-2 + NLCD stations."""

from dataclasses import dataclass
from typing import Dict, List


@dataclass(frozen=True)
class SiteInfo:
    site_id: str
    name: str
    lat: float
    lon: float
    buffer_m: int
    nlcd_year: int
    huc: str
    lu_buffer_m: int = 5000  # NLCD context buffer (riparian/near-catchment context, not the full basin)


SITE_REGISTRY: Dict[str, SiteInfo] = {
    "01463500": SiteInfo(
        site_id="01463500",
        name="Delaware River at Trenton, NJ",
        lat=40.2217,
        lon=-74.7781,
        buffer_m=500,
        nlcd_year=2021,
        huc="02040105",
    ),
    "01646500": SiteInfo(
        site_id="01646500",
        name="Potomac River near Washington, DC (Little Falls)",
        lat=38.9498,
        lon=-77.1276,
        buffer_m=500,
        nlcd_year=2021,
        huc="02070008",
    ),
    "14211720": SiteInfo(
        site_id="14211720",
        name="Willamette River at Portland, OR",
        lat=45.5175,
        lon=-122.6692,
        buffer_m=500,
        nlcd_year=2021,
        huc="17090012",
    ),
}


def get_site(site_id: str) -> SiteInfo:
    """Return SiteInfo for a registered USGS gauge ID."""
    if site_id not in SITE_REGISTRY:
        raise KeyError(f"Unknown site_id '{site_id}'. Registered: {list(SITE_REGISTRY)}")
    return SITE_REGISTRY[site_id]


def list_sites(site_ids: List[str]) -> List[SiteInfo]:
    """Return SiteInfo objects in the requested order."""
    return [get_site(sid) for sid in site_ids]
