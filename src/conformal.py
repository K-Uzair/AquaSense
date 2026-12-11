"""Split Conformal Quantile Regression (CQR) calibration & stratum coverage."""

from typing import Dict, List, Sequence
import numpy as np


class SplitConformalCalibrator:
    """Conformalized Quantile Regression (Romano et al., 2019) on a later calibration block."""

    def __init__(self, alpha: float = 0.20):
        if not 0.0 < alpha < 1.0:
            raise ValueError(f"alpha must be in (0, 1), got {alpha}")
        self.alpha = alpha
        self.q_hat: float = 0.0
        self.n_cal: int = 0

    def fit(self, y_cal: np.ndarray, q_low_cal: np.ndarray, q_high_cal: np.ndarray) -> "SplitConformalCalibrator":
        """Compute finite-sample conformal adjustment q_hat on held-out calibration residuals."""
        y_cal = np.asarray(y_cal, dtype=float)
        q_low_cal = np.asarray(q_low_cal, dtype=float)
        q_high_cal = np.asarray(q_high_cal, dtype=float)
        n = len(y_cal)
        if n == 0:
            raise ValueError("Calibration set cannot be empty.")

        self.n_cal = n
        scores = np.maximum(q_low_cal - y_cal, y_cal - q_high_cal)
        level = min(1.0, np.ceil((n + 1) * (1.0 - self.alpha)) / n)
        self.q_hat = float(np.quantile(scores, level, method="higher"))
        return self

    def predict(self, q_low: np.ndarray, q_high: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Return calibrated (lower, upper) bounds."""
        return np.asarray(q_low, dtype=float) - self.q_hat, np.asarray(q_high, dtype=float) + self.q_hat


def interval_score(y_true: np.ndarray, lo: np.ndarray, hi: np.ndarray, alpha: float = 0.20) -> float:
    """Winkler / interval score (lower is better): width plus a 2/alpha penalty for misses."""
    y = np.asarray(y_true, dtype=float)
    lo = np.asarray(lo, dtype=float)
    hi = np.asarray(hi, dtype=float)
    pen = (2.0 / alpha) * (np.maximum(lo - y, 0.0) + np.maximum(y - hi, 0.0))
    return float(np.mean((hi - lo) + pen))


def empirical_coverage(y_true: np.ndarray, lo: np.ndarray, hi: np.ndarray) -> float:
    """Fraction of true targets inside [lo, hi]."""
    y_true = np.asarray(y_true, dtype=float)
    return float(np.mean((y_true >= lo) & (y_true <= hi)))


def coverage_by_satellite_age(
    y_true: np.ndarray,
    q_low_raw: np.ndarray,
    q_high_raw: np.ndarray,
    lo_cal: np.ndarray,
    hi_cal: np.ndarray,
    sat_age_h: np.ndarray,
    nominal: float = 0.80,
) -> List[Dict]:
    """Stratify empirical coverage & mean width by satellite observation staleness."""
    sat_age_h = np.asarray(sat_age_h, dtype=float)
    strata = [
        ("0-5d", (sat_age_h >= 0) & (sat_age_h <= 120)),
        ("5-15d", (sat_age_h > 120) & (sat_age_h <= 360)),
        (">15d / missing", ~np.isfinite(sat_age_h) | (sat_age_h > 360)),
    ]
    rows = []
    for name, mask in strata:
        if not np.any(mask):
            rows.append({"stratum": name, "nominal": nominal, "before": 0.0, "after": 0.0, "width": 0.0})
            continue
        before = empirical_coverage(y_true[mask], q_low_raw[mask], q_high_raw[mask])
        after = empirical_coverage(y_true[mask], lo_cal[mask], hi_cal[mask])
        width = float(np.mean(hi_cal[mask] - lo_cal[mask]))
        rows.append(
            {
                "stratum": name,
                "nominal": round(float(nominal), 3),
                "before": round(before, 4),
                "after": round(after, 4),
                "width": round(width, 4),
            }
        )
    return rows


def reliability_curve(
    y_cal: np.ndarray,
    q_low_cal: np.ndarray,
    q_high_cal: np.ndarray,
    y_test: np.ndarray,
    q_low_test: np.ndarray,
    q_high_test: np.ndarray,
    nominal_levels: Sequence[float],
) -> List[Dict]:
    """Evaluate observed coverage across multiple nominal levels."""
    curve = []
    for nom in nominal_levels:
        cal = SplitConformalCalibrator(alpha=1.0 - float(nom)).fit(y_cal, q_low_cal, q_high_cal)
        lo, hi = cal.predict(q_low_test, q_high_test)
        obs = empirical_coverage(y_test, lo, hi)
        curve.append({"nominal": round(float(nom), 2), "observed": round(obs, 4)})
    return curve
