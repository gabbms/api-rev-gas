import { describe, expect, it } from "vitest";
import { costUsd } from "../../src/agent/pricing.js";

const row = (model: string, over: Partial<{ inputTokens: number; outputTokens: number; cacheCreationInputTokens: number; cacheReadInputTokens: number }> = {}) => ({
  model,
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
  ...over,
});

describe("costUsd (prices per million tokens, Anthropic pricing page, 2026-12-02)", () => {
  it("prices Claude Opus 5.5: $4 input, $20 output, $0.20 cache read, $5 cache write", () => {
    const cost = costUsd(row("claude-opus-5-5", { inputTokens: 1000, outputTokens: 500, cacheReadInputTokens: 2000, cacheCreationInputTokens: 400 }));
    expect(cost).toBeCloseTo(0.004 + 0.01 + 0.0004 + 0.002, 10);
  });

  it("prices the fallback models with their own rates", () => {
    expect(costUsd(row("claude-opus-4-8", { inputTokens: 1_000_000 }))).toBeCloseTo(5, 10);
    expect(costUsd(row("claude-opus-5", { outputTokens: 1_000_000 }))).toBeCloseTo(25, 10);
    expect(costUsd(row("claude-sonnet-5-5", { cacheReadInputTokens: 1_000_000 }))).toBeCloseTo(0.1, 10);
  });

  it("prices Claude Haiku 5.5 at 5x above 100,000 prompt tokens (cache included)", () => {
    expect(costUsd(row("claude-haiku-5-5", { inputTokens: 100_000 }))).toBeCloseTo(0.01, 10);
    expect(costUsd(row("claude-haiku-5-5", { inputTokens: 90_000, cacheReadInputTokens: 20_000 }))).toBeCloseTo(90_000 * 0.5e-6 + 20_000 * 0.05e-6, 10);
  });

  it("Review Focus 6: a model without a price gives null, never zero", () => {
    expect(costUsd(row("claude-modelo-novo", { inputTokens: 1000 }))).toBeNull();
  });
});
