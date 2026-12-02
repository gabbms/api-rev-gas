/**
 * Claude prices in US dollars per million tokens, from the Anthropic pricing page
 * (https://platform.claude.com/docs/en/about-claude/pricing), checked on 2026-12-02. Batch, fast mode
 * and US-only inference are not used here. Update when the page changes.
 */
type Rates = { input: number; output: number; cacheRead: number; cacheWrite: number };

const PRICES: Record<string, Rates> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

/** Claude Haiku 5.5 costs 5x on prompts over 100,000 tokens (cache reads and writes included). */
const HAIKU_LONG_PROMPT = 100_000;
const HAIKU_LONG_MULTIPLIER = 5;

export type UsageCounts = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
};

/** Estimated cost of one response step in dollars, or null when the model has no price here (never 0). */
export function costUsd(u: UsageCounts): number | null {
  const rates = PRICES[u.model];
  if (!rates) return null;
  const prompt = u.inputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
  const k = u.model === "claude-haiku-5-5" && prompt > HAIKU_LONG_PROMPT ? HAIKU_LONG_MULTIPLIER : 1;
  return (
    (k *
      (u.inputTokens * rates.input +
        u.outputTokens * rates.output +
        u.cacheReadInputTokens * rates.cacheRead +
        u.cacheCreationInputTokens * rates.cacheWrite)) /
    1_000_000
  );
}

export type AiCost = { usd: number; brl: number; unpricedResponses: number };

/** Adds up rows; rows of a model without a price are counted apart, not as zero. */
export function sumCost(rows: UsageCounts[], usdBrl: number): AiCost {
  let usd = 0;
  let unpricedResponses = 0;
  for (const r of rows) {
    const c = costUsd(r);
    if (c === null) unpricedResponses++;
    else usd += c;
  }
  return { usd: round(usd, 6), brl: round(usd * usdBrl, 4), unpricedResponses };
}

export const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
