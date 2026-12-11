"""Google Earth Engine initialisation shared by Sentinel-2 and NLCD fetchers."""

import os
from typing import Optional, Tuple


def init_earth_engine(project: Optional[str] = None) -> Tuple[bool, Optional[str]]:
    """Initialise Earth Engine. Returns (ok, error_message).

    Earth Engine now requires a Google Cloud project. The project is taken from the
    argument, else the EE_PROJECT / GOOGLE_CLOUD_PROJECT environment variables.
    """
    try:
        import ee  # noqa: WPS433 (lazy import keeps unit tests offline)
    except ImportError as exc:
        return False, f"earthengine-api not installed: {exc}"
    proj = project or os.environ.get("EE_PROJECT") or os.environ.get("GOOGLE_CLOUD_PROJECT")
    try:
        if proj:
            ee.Initialize(project=proj)
        else:
            ee.Initialize()
        return True, None
    except Exception as exc:  # noqa: BLE001
        hint = "" if proj else " (no Cloud project set: pass earth_engine_project in config.yaml or set EE_PROJECT)"
        return False, f"Earth Engine not initialised: {exc}{hint}"
