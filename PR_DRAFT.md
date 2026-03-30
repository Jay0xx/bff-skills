# PR Draft — hodlmm-allocator

## What it does

`hodlmm-allocator` ranks Bitflow HODLMM pools for fresh capital deployment. It scores live pools by APR, 24h volume, TVL, active-bin concentration, and reserve imbalance, then returns a safe entry window around the active bin.

## HODLMM integration

Yes. This skill directly integrates HODLMM through the Bitflow BFF APIs and is read-only. It does not submit transactions or move funds.

## On-chain / live proof

Validation and live smoke tests were run successfully against the repository and live Bitflow endpoints.

### Frontmatter validation

```text
✅ hodlmm-allocator (skills\hodlmm-allocator)

Skills validated: 1 | Errors: 0 | Warnings: 0 | ALL PASSED ✅
```

### Doctor smoke test

```json
{
  "status": "success",
  "action": "READY",
  "data": {
    "checks": [
      { "name": "Bitflow HODLMM pools", "ok": true, "detail": "8 pools found, dlmm_1 active bin: 523" },
      { "name": "Bitflow HODLMM bins (dlmm_1)", "ok": true, "detail": "active_bin_id=523, bins=1001" },
      { "name": "Bitflow app pools", "ok": true, "detail": "dlmm_1 TVL: $189,937.52, vol_24h: $21,810, APR: 3.27%" },
      { "name": "Hiro fee API", "ok": true, "detail": "4 µSTX/byte" }
    ],
    "message": "All data sources reachable. Ready to rank pools."
  },
  "error": null
}
```

### Run smoke test

```json
{
  "status": "success",
  "action": "CHECK — dlmm_2 is not eligible for fresh capital",
  "data": {
    "requested_sats": 250000,
    "deployable_sats": 250000,
    "eligible_pool_count": 0,
    "selected_pool": {
      "poolId": "dlmm_2",
      "poolName": "sBTC-USDCx-LP",
      "activeBinId": 603,
      "totalBins": 1001,
      "volume24hUsd": 642.17,
      "liquidityUsd": 82.2,
      "apr24hPct": 159.69,
      "binSpread": 0.22277722277722278,
      "reserveImbalanceRatio": 0.9988920237644463,
      "activeConcentration": 0.004338484231136902,
      "riskScore": 93,
      "regime": "crisis",
      "entryScore": 0,
      "recommendedBinWidth": 15,
      "minBin": 596,
      "maxBin": 610,
      "eligible": false,
      "rejectionReason": "24h volume below minimum"
    },
    "entry_window": {
      "active_bin": 603,
      "recommended_bin_width": 15,
      "min_bin": 596,
      "max_bin": 610
    },
    "ranked_pools": []
  },
  "error": null
}
```

## Smoke tests

- `bun run scripts/validate-frontmatter.ts skills/hodlmm-allocator` ✅
- `bun run skills/hodlmm-allocator/hodlmm-allocator.ts doctor` ✅
- `bun run skills/hodlmm-allocator/hodlmm-allocator.ts run --amount-sats 250000` ✅

## Security notes

- Read-only skill.
- No wallet required.
- No secret handling.
- Mainnet-only Bitflow data.

## Registry compatibility checklist

- [x] `SKILL.md` uses nested `metadata:` frontmatter.
- [x] `AGENT.md` starts with YAML frontmatter.
- [x] CLI uses Commander-style command routing.
- [x] Error responses are JSON.
- [x] Entry path is repo-root-relative.
- [x] Skill is suitable for promotion without structural changes.

## Notes

- The allocation result is intentionally conservative: if no pool clears the filter set, the skill returns a watch-only recommendation instead of forcing a deployment.
- The repository validator was updated to handle CRLF frontmatter so Windows checkouts validate correctly.