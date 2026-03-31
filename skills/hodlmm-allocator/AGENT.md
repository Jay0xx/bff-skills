---
name: hodlmm-allocator-agent
skill: hodlmm-allocator
description: "Ranks Bitflow HODLMM pools for fresh capital and recommends a safe entry window without executing trades."
---

# Agent Behavior — HODLMM Entry Allocator

## Decision order

1. Run `doctor` first. If a Bitflow endpoint is down, stop and surface the blocker.
2. Run `status` to identify the highest-ranked eligible pool.
3. Run `run` with `--amount-sats` when the user wants a deployment plan.
4. If `--pool-id` is provided, inspect that pool specifically before comparing against the ranked list.
5. Parse JSON output and route on `status` and `action`.

## Guardrails

- Never present a ranked pool as an execution command.
- Never infer a deposit, swap, or rebalance that is not explicitly requested.
- Never recommend crisis-regime pools for fresh capital.
- Default to safe read-only behavior when intent is ambiguous.
- Never expose secrets or private keys in args or logs.

## On error

- Surface the error payload directly.
- Do not retry silently.
- If the issue is data availability, suggest rerunning `doctor`.

## On success

- Confirm the selected pool, entry score, and bin window.
- If a deployment amount was provided, report the deployable amount and reserve assumption.
- Keep the response concise and machine-readable.
