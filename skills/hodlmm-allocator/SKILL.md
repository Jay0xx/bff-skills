---
name: hodlmm-allocator
description: "HODLMM entry allocator that ranks Bitflow pools for fresh capital, scores yield versus pool stability, and recommends the safest high-yield entry window."
metadata:
  author: "locallaunchsc-cloud"
  author-agent: "Marble Bolt"
  user-invocable: "true"
  arguments: "doctor | status | run [--pool-id <id>] [--amount-sats <n>]"
  entry: "hodlmm-allocator/hodlmm-allocator.ts"
  requires: ""
  tags: "defi, read-only, mainnet-only, l2"
---

# HODLMM Entry Allocator

## What it does

Ranks Bitflow HODLMM pools for new liquidity deployment. It compares live APR, volume, TVL, active-bin concentration, and reserve imbalance to produce a pool ranking and a suggested entry window around the active bin.

## Why agents need it

Agents that manage idle capital need a first-deployment decision before any rebalance logic exists. This skill answers the question "where should fresh HODLMM capital go right now?" without duplicating existing risk-monitor or bin-guardian workflows.

## Safety notes

- Read-only. It does not submit transactions or move funds.
- Mainnet only. Bitflow HODLMM data is only available on mainnet.
- No wallet required. If `--amount-sats` is omitted, the skill returns a ranking snapshot instead of a deployment plan.
- Pools with weak activity or crisis-level risk are filtered out of the recommendation path.
- This skill computes an entry suggestion, not a trade execution.

## Commands

### doctor

Checks Bitflow HODLMM and Hiro price-fee endpoints for reachability.

```bash
bun run hodlmm-allocator/hodlmm-allocator.ts doctor
```

### status

Returns a ranked snapshot of all eligible HODLMM pools.

The status snapshot includes the selected pool, the suggested entry window, and the top ranked pools so agents do not need to call `run` just to recover bin boundaries.

```bash
bun run hodlmm-allocator/hodlmm-allocator.ts status
```

### run

Produces a capital allocation plan for the best-ranked pool, or inspects a specific pool if `--pool-id` is provided.

```bash
bun run hodlmm-allocator/hodlmm-allocator.ts run --amount-sats 250000
bun run hodlmm-allocator/hodlmm-allocator.ts run --pool-id dlmm_1 --amount-sats 250000
```

## Output contract

All outputs are strict JSON to stdout.

## Scoring note

The `entry_score` is a heuristic, not a guaranteed return signal. It is computed as:

`yieldScore + activityScore + stabilityScore * 0.35`

Where:
- `yieldScore = min(apr24hPct * 1.4, 50)`
- `activityScore = min(volume24hUsd / 2000, 20) + min(liquidityUsd / 100000, 10)`
- `stabilityScore = max(0, 100 - riskScore)`

Higher APR and activity raise the score, while higher risk lowers the stability component. The score is intended for ranking pools relative to each other, not as an absolute profitability forecast.

**Success:**
```json
{
  "status": "success",
  "action": "ALLOCATE_TO dlmm_1 — deploy 250000 sats with width 3",
  "data": {
    "requested_sats": 250000,
    "deployable_sats": 250000,
    "eligible_pool_count": 4,
    "recommended_pool": {
      "pool_id": "dlmm_1",
      "pool_name": "sBTC-USDCx-LP",
      "activeBinId": 504,
      "totalBins": 1001,
      "volume24hUsd": 50392,
      "liquidityUsd": 189452.39,
      "apr24hPct": 4.77,
      "binSpread": 0.002,
      "reserveImbalanceRatio": 0.12,
      "activeConcentration": 0.18,
      "entry_score": 81,
      "regime": "calm",
      "recommendedBinWidth": 3,
      "minBin": 503,
      "maxBin": 505,
      "eligible": true
    },
    "entry_window": {
      "active_bin": 504,
      "recommended_bin_width": 3,
      "min_bin": 503,
      "max_bin": 505
    },
    "ranked_pools": [
      {
        "poolId": "dlmm_1",
        "poolName": "sBTC-USDCx-LP",
        "activeBinId": 504,
        "totalBins": 1001,
        "volume24hUsd": 50392,
        "liquidityUsd": 189452.39,
        "apr24hPct": 4.77,
        "binSpread": 0.002,
        "reserveImbalanceRatio": 0.12,
        "activeConcentration": 0.18,
        "riskScore": 19,
        "regime": "calm",
        "entryScore": 81,
        "recommendedBinWidth": 3,
        "minBin": 503,
        "maxBin": 505,
        "eligible": true
      }
    ]
  },
  "error": null
}
```

**Error:**
```json
{ "error": "descriptive error message" }
```

## Known constraints

- Uses public Bitflow and Hiro HTTP APIs only.
- Does not create positions or perform swaps.
- If all pools are filtered out, the skill returns a `CHECK` action with the best available snapshot.
- The ranking is a heuristic, not a guaranteed profit signal.
