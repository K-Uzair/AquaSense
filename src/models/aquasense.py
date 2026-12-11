"""AquaSense PyTorch architecture: multi-rate asynchronous fusion with staleness gate."""

import math
from typing import Tuple
import torch
import torch.nn as nn
import torch.nn.functional as F

from src.events import MODALITY_TO_ID, VARIABLE_TO_ID


def pinball_loss(
    preds: torch.Tensor,
    target: torch.Tensor,
    quantiles: Tuple[float, ...] = (0.10, 0.50, 0.90),
) -> torch.Tensor:
    """Multi-quantile pinball loss for probabilistic interval training."""
    losses = []
    t = target.unsqueeze(-1)
    for i, q in enumerate(quantiles):
        err = t - preds[:, i : i + 1]
        losses.append(torch.maximum(q * err, (q - 1.0) * err))
    return torch.mean(torch.cat(losses, dim=-1))


class SinusoidalAgeEncoder(nn.Module):
    """Continuous-time sinusoidal encoding of observation age in hours.

    Ages are log-compressed (log1p) before encoding, so the geometric frequency ladder spans the
    *log-age* range: the slowest frequency has a period covering log1p(max_age_h), the fastest
    separates ages that differ by a few percent.
    """

    def __init__(self, dim: int = 16, max_age_h: float = 20000.0):
        super().__init__()
        half = dim // 2
        f_min = 1.0 / math.log1p(max_age_h)
        f_max = 4.0
        freqs = torch.exp(torch.linspace(math.log(f_min), math.log(f_max), half))
        self.register_buffer("freqs", freqs)
        self.out_dim = half * 2

    def forward(self, age_h: torch.Tensor) -> torch.Tensor:
        # age_h: (B, L)
        scaled = torch.log1p(torch.clamp(age_h, min=0.0)).unsqueeze(-1) * self.freqs
        return torch.cat([torch.sin(scaled), torch.cos(scaled)], dim=-1)


class AquaSenseNet(nn.Module):
    """Multi-rate asynchronous cross-attention model with per-modality staleness gates.

    Components:
      - Separate modality encoders (iot, satellite, land_use)
      - Sinusoidal age encoding psi(age)
      - Staleness gate g_m = sigmoid(w_m * psi(age) + b_m)
      - Learned missing-modality embedding when a modality has zero valid observations
      - Cross-attention over valid tokens -> quantile forecast head
    """

    def __init__(
        self,
        d_model: int = 64,
        n_heads: int = 4,
        age_dim: int = 16,
        n_quantiles: int = 3,
        dropout: float = 0.1,
    ):
        super().__init__()
        self.d_model = d_model
        self.age_encoder = SinusoidalAgeEncoder(dim=age_dim)
        self.var_emb = nn.Embedding(len(VARIABLE_TO_ID) + 2, 16)
        self.mod_emb = nn.Embedding(len(MODALITY_TO_ID) + 1, 16)

        in_dim = 2 + 16 + 16 + self.age_encoder.out_dim  # value + obs_mask + var + mod + age
        self.modality_encoders = nn.ModuleDict(
            {
                "iot": nn.Sequential(nn.Linear(in_dim, d_model), nn.GELU(), nn.Linear(d_model, d_model)),
                "satellite": nn.Sequential(nn.Linear(in_dim, d_model), nn.GELU(), nn.Linear(d_model, d_model)),
                "land_use": nn.Sequential(nn.Linear(in_dim, d_model), nn.GELU(), nn.Linear(d_model, d_model)),
            }
        )

        # Staleness gate g_m = sigmoid(w_m * psi(age) + b_m) per modality
        self.staleness_gates = nn.ModuleDict(
            {
                "iot": nn.Linear(self.age_encoder.out_dim, 1),
                "satellite": nn.Linear(self.age_encoder.out_dim, 1),
                "land_use": nn.Linear(self.age_encoder.out_dim, 1),
            }
        )

        # Learned missing embeddings (one per modality) appended as fallback memory slots
        self.missing_emb = nn.Parameter(torch.randn(3, d_model) * 0.02)
        self.query_token = nn.Parameter(torch.randn(1, 1, d_model) * 0.02)

        self.cross_attn = nn.MultiheadAttention(
            embed_dim=d_model, num_heads=n_heads, dropout=dropout, batch_first=True
        )
        self.norm = nn.LayerNorm(d_model)
        self.head = nn.Sequential(
            nn.Linear(d_model, d_model),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model, n_quantiles),
        )

    def forward(
        self,
        modality_id: torch.Tensor,
        variable_id: torch.Tensor,
        value: torch.Tensor,
        obs_mask: torch.Tensor,
        pad_mask: torch.Tensor,
        age_h: torch.Tensor,
    ) -> Tuple[torch.Tensor, torch.Tensor]:
        """Forward pass returning (quantiles [B, 3], attention_weights [B, 1, L+3])."""
        bsz, seq_len = value.shape
        psi_age = self.age_encoder(age_h)
        v_emb = self.var_emb(variable_id)
        m_emb = self.mod_emb(modality_id)

        raw = torch.cat(
            [value.unsqueeze(-1), obs_mask.unsqueeze(-1), v_emb, m_emb, psi_age],
            dim=-1,
        )

        tok_repr = torch.zeros(bsz, seq_len, self.d_model, device=value.device, dtype=value.dtype)
        gate_vals = torch.zeros(bsz, seq_len, 1, device=value.device, dtype=value.dtype)

        for mod_name, mid in MODALITY_TO_ID.items():
            sel = (modality_id == mid).unsqueeze(-1)
            encoded = self.modality_encoders[mod_name](raw)
            g_m = torch.sigmoid(self.staleness_gates[mod_name](psi_age))
            tok_repr = torch.where(sel, encoded * g_m, tok_repr)
            gate_vals = torch.where(sel, g_m, gate_vals)

        # Append learned missing-modality slots so attention never sees all-masked keys
        missing_slots = self.missing_emb.unsqueeze(0).expand(bsz, -1, -1)
        memory = torch.cat([tok_repr, missing_slots], dim=1)
        missing_pad = torch.zeros(bsz, 3, dtype=torch.bool, device=value.device)
        full_pad_mask = torch.cat([pad_mask, missing_pad], dim=1)

        q = self.query_token.expand(bsz, -1, -1)
        ctx, attn_w = self.cross_attn(q, memory, memory, key_padding_mask=full_pad_mask)
        ctx = self.norm(ctx.squeeze(1))

        raw_q = self.head(ctx)
        q_low = raw_q[:, 0:1]
        q_med = q_low + F.softplus(raw_q[:, 1:2])
        q_high = q_med + F.softplus(raw_q[:, 2:3])
        return torch.cat([q_low, q_med, q_high], dim=-1), attn_w
