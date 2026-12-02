import type Anthropic from "@anthropic-ai/sdk";
import type { Db } from "../db/client.js";
import { llmUsage } from "../db/schema.js";

export type UsageRow = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  /** Answered by the fallback model after the requested one declined. */
  fallback: boolean;
};

const n = (v: number | null | undefined) => v ?? 0;

/**
 * Tokens of one response. With server-side fallback, `usage.iterations` lists each step with its
 * own model (the requested one, then the fallback): one row per step, so each is priced by its
 * model. Without iterations, the totals and the model that answered.
 */
export function usageRows(response: Anthropic.Beta.BetaMessage): UsageRow[] {
  const u = response.usage;
  const steps = (u.iterations ?? []).filter(
    (it): it is Anthropic.Beta.BetaMessageIterationUsage | Anthropic.Beta.BetaFallbackMessageIterationUsage =>
      it.type === "message" || it.type === "fallback_message",
  );
  if (steps.length === 0) {
    return [
      {
        model: response.model,
        inputTokens: n(u.input_tokens),
        outputTokens: n(u.output_tokens),
        cacheCreationInputTokens: n(u.cache_creation_input_tokens),
        cacheReadInputTokens: n(u.cache_read_input_tokens),
        fallback: false,
      },
    ];
  }
  return steps.map((it) => ({
    model: it.model ?? response.model,
    inputTokens: n(it.input_tokens),
    outputTokens: n(it.output_tokens),
    cacheCreationInputTokens: n(it.cache_creation_input_tokens),
    cacheReadInputTokens: n(it.cache_read_input_tokens),
    fallback: it.type === "fallback_message",
  }));
}

/** Stores the usage of a response. Never throws: losing a cost row must not break a conversation. */
export async function recordUsage(db: Db, conversationId: string, response: Anthropic.Beta.BetaMessage): Promise<void> {
  try {
    const rows = usageRows(response).map((r) => ({ conversationId, createdAt: new Date(), ...r }));
    await db.insert(llmUsage).values(rows);
  } catch (e) {
    console.warn("[agente] uso de tokens não gravado:", e instanceof Error ? e.name : "erro");
  }
}
