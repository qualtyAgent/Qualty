// ============================================
// costGovernor.ts — Run-level soft/hard cost policy
// ============================================

import {
  OPUS_CACHE_READ_COST,
  OPUS_CACHE_WRITE_COST,
  OPUS_INPUT_COST,
  OPUS_OUTPUT_COST,
  SONNET_CACHE_READ_COST,
  SONNET_CACHE_WRITE_COST,
  SONNET_INPUT_COST,
  SONNET_OUTPUT_COST,
  VERIFY_COST_HARD_CAP_USD,
  VERIFY_COST_SOFT_CAP_USD,
} from './config';

export interface CostSnapshot {
  sonnetCostUsd: number;
  opusCostUsd: number;
  totalCostUsd: number;
  softCapReached: boolean;
  hardCapReached: boolean;
}

export class CostGovernor {
  private sonnetInputTokens = 0;
  private sonnetOutputTokens = 0;
  private sonnetCacheReadTokens = 0;
  private sonnetCacheWriteTokens = 0;
  private opusInputTokens = 0;
  private opusOutputTokens = 0;
  private opusCacheReadTokens = 0;
  private opusCacheWriteTokens = 0;
  private softLogged = false;
  private hardLogged = false;

  addSonnet(inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number): void {
    this.sonnetInputTokens += inputTokens;
    this.sonnetOutputTokens += outputTokens;
    this.sonnetCacheReadTokens += cacheReadTokens;
    this.sonnetCacheWriteTokens += cacheWriteTokens;
  }

  addOpus(inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number): void {
    this.opusInputTokens += inputTokens;
    this.opusOutputTokens += outputTokens;
    this.opusCacheReadTokens += cacheReadTokens;
    this.opusCacheWriteTokens += cacheWriteTokens;
  }

  snapshot(): CostSnapshot {
    const sonnetCost =
      (this.sonnetInputTokens / 1_000_000) * SONNET_INPUT_COST +
      (this.sonnetOutputTokens / 1_000_000) * SONNET_OUTPUT_COST +
      (this.sonnetCacheReadTokens / 1_000_000) * SONNET_CACHE_READ_COST +
      (this.sonnetCacheWriteTokens / 1_000_000) * SONNET_CACHE_WRITE_COST;
    const opusCost =
      (this.opusInputTokens / 1_000_000) * OPUS_INPUT_COST +
      (this.opusOutputTokens / 1_000_000) * OPUS_OUTPUT_COST +
      (this.opusCacheReadTokens / 1_000_000) * OPUS_CACHE_READ_COST +
      (this.opusCacheWriteTokens / 1_000_000) * OPUS_CACHE_WRITE_COST;
    const total = sonnetCost + opusCost;
    return {
      sonnetCostUsd: sonnetCost,
      opusCostUsd: opusCost,
      totalCostUsd: total,
      softCapReached: total >= VERIFY_COST_SOFT_CAP_USD,
      hardCapReached: total >= VERIFY_COST_HARD_CAP_USD,
    };
  }

  shouldBlockOpus(): boolean {
    return this.snapshot().softCapReached;
  }

  shouldHardStop(): boolean {
    return this.snapshot().hardCapReached;
  }

  consumeThresholdLogs(): { softCrossed: boolean; hardCrossed: boolean; snapshot: CostSnapshot } {
    const current = this.snapshot();
    const softCrossed = current.softCapReached && !this.softLogged;
    const hardCrossed = current.hardCapReached && !this.hardLogged;
    if (softCrossed) this.softLogged = true;
    if (hardCrossed) this.hardLogged = true;
    return { softCrossed, hardCrossed, snapshot: current };
  }
}
