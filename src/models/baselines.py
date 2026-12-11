"""Baselines for AquaSense evaluation: Persistence, Seasonal Naive, LightGBM, GRU."""

from typing import Dict, Optional, Tuple
import numpy as np
import torch
import torch.nn as nn


def predict_persistence(grid_vals: np.ndarray, target_col: int = 0) -> np.ndarray:
    """Predict the most recent forward-filled target value at forecast origin."""
    return grid_vals[:, -1, target_col].copy()


def predict_seasonal_naive(y_seasonal: np.ndarray, fallback: np.ndarray) -> np.ndarray:
    """Seasonal naive: the observation one full season before the *target* time.

    The reference value (e.g. the same hour seven days before the target) is looked up causally in
    `build_samples` (it is always earlier than the forecast origin). When no reference observation
    exists the baseline falls back to persistence so it always issues a forecast.

    NOTE: with a 24 h horizon and a 24 h season this definition collapses to persistence, which is
    why the default season is 7 days (same hour, previous week).
    """
    y_seasonal = np.asarray(y_seasonal, dtype=float)
    return np.where(np.isfinite(y_seasonal), y_seasonal, np.asarray(fallback, dtype=float))


def pinball_np(y: np.ndarray, q_preds: np.ndarray, quantiles: Tuple[float, ...] = (0.10, 0.50, 0.90)) -> float:
    """Mean pinball loss for an (N, Q) quantile prediction array."""
    y = np.asarray(y, dtype=float)[:, None]
    q = np.asarray(quantiles)[None, :]
    err = y - np.asarray(q_preds, dtype=float)
    return float(np.mean(np.maximum(q * err, (q - 1.0) * err)))


class LightGBMResampledBaseline:
    """LightGBM quantile regressor trained on summary features of the resampled grid."""

    def __init__(
        self,
        quantiles: Tuple[float, float, float] = (0.10, 0.50, 0.90),
        seed: int = 0,
        num_leaves: int = 31,
        learning_rate: float = 0.05,
        n_estimators: int = 120,
    ):
        self.quantiles = quantiles
        self.seed = seed
        self.num_leaves = num_leaves
        self.learning_rate = learning_rate
        self.n_estimators = n_estimators
        self.models: Dict[float, object] = {}

    @property
    def hparams(self) -> Dict[str, float]:
        return {"num_leaves": self.num_leaves, "learning_rate": self.learning_rate, "n_estimators": self.n_estimators}

    @staticmethod
    def featurize(grid_vals: np.ndarray, grid_mask: np.ndarray) -> np.ndarray:
        """Flatten summary statistics (last, mean, std, diff, obs fraction) per channel."""
        last_v = grid_vals[:, -1, :]
        mean_v = grid_vals.mean(axis=1)
        std_v = grid_vals.std(axis=1)
        delta_v = grid_vals[:, -1, :] - grid_vals[:, max(0, grid_vals.shape[1] - 7), :]
        obs_rate = grid_mask.mean(axis=1)
        return np.concatenate([last_v, mean_v, std_v, delta_v, obs_rate], axis=1)

    def fit(self, grid_vals: np.ndarray, grid_mask: np.ndarray, y: np.ndarray) -> "LightGBMResampledBaseline":
        import lightgbm as lgb

        X = self.featurize(grid_vals, grid_mask)
        for q in self.quantiles:
            model = lgb.LGBMRegressor(
                objective="quantile",
                alpha=q,
                n_estimators=self.n_estimators,
                learning_rate=self.learning_rate,
                num_leaves=self.num_leaves,
                subsample=0.8,
                subsample_freq=1,
                colsample_bytree=0.8,
                min_child_samples=10,
                random_state=self.seed,
                verbose=-1,
            )
            model.fit(X, y)
            self.models[q] = model
        return self

    def predict(self, grid_vals: np.ndarray, grid_mask: np.ndarray) -> np.ndarray:
        """Return array of shape (N, 3) corresponding to (q_low, q_med, q_high)."""
        X = self.featurize(grid_vals, grid_mask)
        preds = [self.models[q].predict(X) for q in self.quantiles]
        return np.sort(np.stack(preds, axis=1), axis=1)


class GRUResampledBaseline(nn.Module):
    """GRU operating on forward-filled resampled hourly grid + explicit mask channels."""

    def __init__(self, n_channels: int, hidden_dim: int = 64, n_quantiles: int = 3):
        super().__init__()
        self.gru = nn.GRU(input_size=n_channels * 2, hidden_size=hidden_dim, batch_first=True)
        self.head = nn.Sequential(
            nn.Linear(hidden_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, n_quantiles),
        )

    def forward(self, grid_vals: torch.Tensor, grid_mask: torch.Tensor) -> torch.Tensor:
        x = torch.cat([grid_vals, grid_mask], dim=-1)
        _, h_n = self.gru(x)
        q = self.head(h_n.squeeze(0))
        # Ensure non-crossing quantiles via cumulative positive increments
        q_low = q[:, 0:1]
        q_med = q_low + torch.nn.functional.softplus(q[:, 1:2])
        q_high = q_med + torch.nn.functional.softplus(q[:, 2:3])
        return torch.cat([q_low, q_med, q_high], dim=-1)
