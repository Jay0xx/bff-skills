#!/usr/bin/env bun
/**
 * HODLMM Entry Allocator
 *
 * Read-only Bitflow HODLMM pool ranking and entry planning.
 * Commands: doctor | status | run
 */

import { Command } from "./commander";

const BITFLOW_HODLMM_API = "https://bff.bitflowapis.finance";
const HIRO_API = "https://api.hiro.so";
const FETCH_TIMEOUT_MS = 30_000;
const MIN_24H_VOLUME_USD = 10_000;

interface HodlmmPool {
  pool_id: string;
  pool_name?: string;
  pool_symbol?: string;
  token_x?: string;
  token_y?: string;
  active_bin?: number;
  x_total_fee_bps?: string;
}

interface HodlmmPoolsResponse {
  pools?: HodlmmPool[];
}

interface HodlmmBin {
  bin_id: number;
  reserve_x?: string;
  reserve_y?: string;
  price?: string;
}

interface HodlmmBinsResponse {
  active_bin_id?: number;
  bins?: HodlmmBin[];
}

interface AppPoolStats {
  poolId: string;
  volumeUsd1d: number;
  tvlUsd: number;
  apr24h: number;
  tokens?: {
    tokenX?: { priceUsd?: number; decimals?: number };
    tokenY?: { decimals?: number };
  };
}

interface AppPoolsResponse {
  data?: AppPoolStats[];
}

interface PoolAnalysis {
  poolId: string;
  poolName: string;
  activeBinId: number;
  totalBins: number;
  volume24hUsd: number;
  liquidityUsd: number;
  apr24hPct: number;
  binSpread: number;
  reserveImbalanceRatio: number;
  activeConcentration: number;
  riskScore: number;
  regime: "calm" | "elevated" | "crisis";
  entryScore: number;
  recommendedBinWidth: number;
  minBin: number;
  maxBin: number;
  eligible: boolean;
  rejectionReason?: string;
}

function determineRejectionReason(stats: AppPoolStats | undefined, eligible: boolean): string | undefined {
  if (eligible) {
    return undefined;
  }
  if (!stats) {
    return "No app-pool stats available";
  }
  if (stats.volumeUsd1d < MIN_24H_VOLUME_USD) {
    return "24h volume below minimum";
  }
  return "Risk regime too high for new capital";
}

interface SkillResult {
  status: "success" | "error";
  action: string;
  data: Record<string, unknown>;
  error: { code: string; message: string; next: string } | null;
}

function output(result: SkillResult): void {
  console.log(JSON.stringify(result, null, 2));
}

function failure(code: string, message: string, next: string): never {
  output({ status: "error", action: next, data: {}, error: { code, message, next } });
  process.exit(1);
}

async function fetchJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "bff-skills/hodlmm-allocator",
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return res.json() as Promise<T>;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPools(): Promise<HodlmmPool[]> {
  const data = await fetchJson<HodlmmPoolsResponse>(`${BITFLOW_HODLMM_API}/api/quotes/v1/pools`);
  return data.pools ?? [];
}

async function fetchPoolBins(poolId: string): Promise<HodlmmBinsResponse> {
  return fetchJson<HodlmmBinsResponse>(`${BITFLOW_HODLMM_API}/api/quotes/v1/bins/${poolId}`);
}

async function fetchAppPools(): Promise<AppPoolStats[]> {
  const data = await fetchJson<AppPoolsResponse>(`${BITFLOW_HODLMM_API}/api/app/v1/pools`);
  return data.data ?? [];
}

async function fetchHiroFee(): Promise<number> {
  const value = await fetchJson<number>(`${HIRO_API}/v2/fees/transfer`);
  return typeof value === "number" ? value : 0;
}

function poolDisplayName(pool: HodlmmPool): string {
  return pool.pool_name ?? pool.pool_symbol ?? pool.pool_id;
}

function classifyRegime(score: number): "calm" | "elevated" | "crisis" {
  if (score <= 30) return "calm";
  if (score <= 60) return "elevated";
  return "crisis";
}

function scoreEntry(
  apr24hPct: number,
  volume24hUsd: number,
  liquidityUsd: number,
  riskScore: number,
  eligible: boolean
): number {
  if (!eligible) return 0;
  const yieldScore = Math.min(apr24hPct * 1.4, 50);
  const activityScore = Math.min(volume24hUsd / 2_000, 20) + Math.min(liquidityUsd / 100_000, 10);
  const stabilityScore = Math.max(0, 100 - riskScore);
  return Math.round(yieldScore + activityScore + stabilityScore * 0.35);
}

function recommendWidth(regime: "calm" | "elevated" | "crisis"): number {
  if (regime === "calm") return 3;
  if (regime === "elevated") return 7;
  return 15;
}

function analyzePool(
  pool: HodlmmPool,
  bins: HodlmmBinsResponse,
  stats: AppPoolStats | undefined
): PoolAnalysis {
  const binList = bins.bins ?? [];
  const activeBinId = bins.active_bin_id ?? pool.active_bin ?? 0;
  if (!activeBinId) {
    throw new Error(`Cannot determine active bin for ${pool.pool_id}`);
  }

  const liquidBins = binList.filter((bin) => {
    const reserveX = Number(bin.reserve_x ?? 0);
    const reserveY = Number(bin.reserve_y ?? 0);
    return reserveX > 0 || reserveY > 0;
  });

  const totalBins = binList.length;
  if (liquidBins.length === 0) {
    const poolName = poolDisplayName(pool);
    return {
      poolId: pool.pool_id,
      poolName,
      activeBinId,
      totalBins,
      volume24hUsd: stats?.volumeUsd1d ?? 0,
      liquidityUsd: stats?.tvlUsd ?? 0,
      apr24hPct: stats?.apr24h ?? 0,
      binSpread: 0,
      reserveImbalanceRatio: 1,
      activeConcentration: 0,
      riskScore: 100,
      regime: "crisis",
      entryScore: 0,
      recommendedBinWidth: 15,
      minBin: activeBinId - 7,
      maxBin: activeBinId + 7,
      eligible: false,
      rejectionReason: "No active liquidity in this pool",
    };
  }

  const minBin = Math.min(...liquidBins.map((bin) => bin.bin_id));
  const maxBin = Math.max(...liquidBins.map((bin) => bin.bin_id));
  const binSpread = totalBins > 0 ? (maxBin - minBin) / totalBins : 0;

  let totalX = 0;
  let totalY = 0;
  for (const bin of binList) {
    totalX += Number(bin.reserve_x ?? 0);
    totalY += Number(bin.reserve_y ?? 0);
  }

  const totalReserves = totalX + totalY;
  const reserveImbalanceRatio = totalReserves > 0 ? Math.abs(totalX - totalY) / totalReserves : 0;
  const activeBin = binList.find((bin) => bin.bin_id === activeBinId);
  const activeLiquidity = activeBin ? Number(activeBin.reserve_x ?? 0) + Number(activeBin.reserve_y ?? 0) : 0;
  const activeConcentration = totalReserves > 0 ? activeLiquidity / totalReserves : 0;

  const spreadComponent = Math.min(binSpread * 150, 40);
  const imbalanceComponent = reserveImbalanceRatio * 35;
  const concentrationComponent = (1 - activeConcentration) * 25;
  const riskScore = Math.min(100, Math.round(spreadComponent + imbalanceComponent + concentrationComponent));
  const regime = classifyRegime(riskScore);
  const eligible = (stats?.volumeUsd1d ?? 0) >= MIN_24H_VOLUME_USD && regime !== "crisis";
  const recommendedBinWidth = recommendWidth(regime);
  const entryScore = scoreEntry(
    stats?.apr24h ?? 0,
    stats?.volumeUsd1d ?? 0,
    stats?.tvlUsd ?? 0,
    riskScore,
    eligible
  );

  return {
    poolId: pool.pool_id,
    poolName: poolDisplayName(pool),
    activeBinId,
    totalBins,
    volume24hUsd: stats?.volumeUsd1d ?? 0,
    liquidityUsd: stats?.tvlUsd ?? 0,
    apr24hPct: stats?.apr24h ?? 0,
    binSpread,
    reserveImbalanceRatio,
    activeConcentration,
    riskScore,
    regime,
    entryScore,
    recommendedBinWidth,
    minBin: activeBinId - Math.floor(recommendedBinWidth / 2),
    maxBin: activeBinId + Math.floor(recommendedBinWidth / 2),
    eligible,
    ...(eligible ? {} : { rejectionReason: determineRejectionReason(stats, eligible) }),
  };
}

async function analyzeUniverse(poolId?: string): Promise<PoolAnalysis[]> {
  const [pools, stats] = await Promise.all([fetchPools(), fetchAppPools()]);
  const statsById = new Map(stats.map((item) => [item.poolId, item]));
  const selectedPools = poolId ? pools.filter((pool) => pool.pool_id === poolId) : pools;

  if (poolId && selectedPools.length === 0) {
    failure("POOL_NOT_FOUND", `No HODLMM pool found for id ${poolId}`, "Pass a valid --pool-id");
  }

  const analyses: PoolAnalysis[] = [];
  for (const pool of selectedPools) {
    const bins = await fetchPoolBins(pool.pool_id);
    analyses.push(analyzePool(pool, bins, statsById.get(pool.pool_id)));
  }

  return analyses.sort((left, right) => right.entryScore - left.entryScore);
}

function buildAction(analysis: PoolAnalysis, amountSats: number): string {
  if (!analysis.eligible) {
    return `CHECK — ${analysis.poolId} is not eligible for fresh capital`;
  }
  if (amountSats <= 0) {
    return `CHECK — ${analysis.poolId} is eligible, provide --amount-sats for a deployment plan`;
  }
  return `ALLOCATE_TO ${analysis.poolId} — deploy ${amountSats} sats with width ${analysis.recommendedBinWidth}`;
}

async function doctor(): Promise<void> {
  const checks: { name: string; ok: boolean; detail: string }[] = [];

  try {
    const pools = await fetchPools();
    const sbtcPool = pools.find((pool) => pool.pool_id === "dlmm_1");
    checks.push({
      name: "Bitflow HODLMM pools",
      ok: pools.length > 0,
      detail: `${pools.length} pools found${sbtcPool ? `, dlmm_1 active bin: ${sbtcPool.active_bin ?? "n/a"}` : ""}`,
    });
  } catch (error: unknown) {
    checks.push({ name: "Bitflow HODLMM pools", ok: false, detail: error instanceof Error ? error.message : String(error) });
  }

  try {
    const bins = await fetchPoolBins("dlmm_1");
    checks.push({
      name: "Bitflow HODLMM bins (dlmm_1)",
      ok: (bins.bins?.length ?? 0) > 0,
      detail: `active_bin_id=${bins.active_bin_id ?? 0}, bins=${bins.bins?.length ?? 0}`,
    });
  } catch (error: unknown) {
    checks.push({ name: "Bitflow HODLMM bins (dlmm_1)", ok: false, detail: error instanceof Error ? error.message : String(error) });
  }

  try {
    const appPools = await fetchAppPools();
    const top = appPools.find((pool) => pool.poolId === "dlmm_1");
    checks.push({
      name: "Bitflow app pools",
      ok: appPools.length > 0,
      detail: top
        ? `dlmm_1 TVL: $${top.tvlUsd.toLocaleString()}, vol_24h: $${Math.round(top.volumeUsd1d).toLocaleString()}, APR: ${top.apr24h.toFixed(2)}%`
        : `${appPools.length} pools found`,
    });
  } catch (error: unknown) {
    checks.push({ name: "Bitflow app pools", ok: false, detail: error instanceof Error ? error.message : String(error) });
  }

  try {
    const fee = await fetchHiroFee();
    checks.push({ name: "Hiro fee API", ok: fee > 0, detail: `${fee} µSTX/byte` });
  } catch (error: unknown) {
    checks.push({ name: "Hiro fee API", ok: false, detail: error instanceof Error ? error.message : String(error) });
  }

  const ok = checks.every((check) => check.ok);
  output({
    status: ok ? "success" : "error",
    action: ok ? "READY" : "CHECK — one or more data sources failed",
    data: { checks, message: ok ? "All data sources reachable. Ready to rank pools." : "One or more sources failed." },
    error: ok ? null : { code: "DOCTOR_FAILED", message: "One or more checks failed", next: "Fix the failing source and rerun doctor" },
  });
  if (!ok) process.exit(1);
}

async function status(poolId?: string): Promise<void> {
  const analyses = await analyzeUniverse(poolId);
  if (analyses.length === 0) {
    output({
      status: "error",
      action: "CHECK — no pools available",
      data: {},
      error: { code: "NO_POOLS", message: "No HODLMM pools were returned", next: "Run doctor to inspect Bitflow API reachability" },
    });
    process.exit(1);
  }

  const eligible = analyses.filter((analysis) => analysis.eligible);
  const best = eligible[0] ?? analyses[0];
  output({
    status: "success",
    action: eligible.length > 0
      ? `WATCH — ${eligible.length} eligible pools, top candidate ${best.poolId}`
      : `CHECK — no eligible pools found, best available snapshot is ${best.poolId}`,
    data: {
      eligible_pool_count: eligible.length,
      analyzed_pool_count: analyses.length,
      recommended_pool: best,
      entry_window: {
        active_bin: best.activeBinId,
        recommended_bin_width: best.recommendedBinWidth,
        min_bin: best.minBin,
        max_bin: best.maxBin,
      },
      ranked_pools: analyses.slice(0, 5),
    },
    error: null,
  });
}

async function run(poolId: string | undefined, amountSats: number | undefined): Promise<void> {
  const analyses = await analyzeUniverse(poolId);
  if (analyses.length === 0) {
    failure("NO_POOLS", "No HODLMM pools were returned", "Run doctor to inspect Bitflow API reachability");
  }

  const eligible = analyses.filter((analysis) => analysis.eligible);
  const recommended = eligible[0] ?? analyses[0];
  const deployableSats = Math.max(0, Math.floor(amountSats ?? 0));

  output({
    status: "success",
    action: buildAction(recommended, deployableSats),
    data: {
      requested_sats: amountSats ?? null,
      deployable_sats: deployableSats,
      eligible_pool_count: eligible.length,
      selected_pool: recommended,
      entry_window: {
        active_bin: recommended.activeBinId,
        recommended_bin_width: recommended.recommendedBinWidth,
        min_bin: recommended.minBin,
        max_bin: recommended.maxBin,
      },
      ranked_pools: analyses.slice(0, 5),
      recommendation_note: recommended.eligible
        ? "Use the selected pool as the first HODLMM deployment candidate and recheck before execution."
        : "No eligible pool cleared the filter set; treat this as a watch-only result.",
    },
    error: null,
  });
}

const program = new Command();

program
  .name("hodlmm-allocator")
  .description("Rank Bitflow HODLMM pools for fresh capital entry")
  .version("1.0.0");

program
  .command("doctor")
  .description("Check Bitflow and Hiro data sources")
  .action(async () => {
    try {
      await doctor();
    } catch (error: unknown) {
      failure("DOCTOR_FAILED", error instanceof Error ? error.message : String(error), "Run doctor again after fixing the source");
    }
  });

program
  .command("status")
  .description("Show the current HODLMM ranking snapshot")
  .option("--pool-id <id>", "Inspect a single pool instead of the full universe")
  .action(async (options: { poolId?: string }) => {
    try {
      await status(options.poolId);
    } catch (error: unknown) {
      failure("STATUS_FAILED", error instanceof Error ? error.message : String(error), "Run doctor to diagnose the data source");
    }
  });

program
  .command("run")
  .description("Generate a HODLMM deployment plan")
  .option("--pool-id <id>", "Inspect a single pool instead of the full universe")
  .option("--amount-sats <n>", "Capital amount to plan for, in sats", (value: string) => parseInt(value, 10))
  .action(async (options: { poolId?: string; amountSats?: number }) => {
    try {
      await run(options.poolId, options.amountSats);
    } catch (error: unknown) {
      failure("RUN_FAILED", error instanceof Error ? error.message : String(error), "Run doctor to diagnose the data source");
    }
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  failure("CLI_FAILED", error instanceof Error ? error.message : String(error), "Run doctor to diagnose the data source");
});
