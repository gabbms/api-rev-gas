import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recordUsage, usageRows } from "../../src/agent/usage.js";
import type { Db } from "../../src/db/client.js";
import { conversations, llmUsage } from "../../src/db/schema.js";
import { resetTables, setupTestDb } from "../helpers/testDb.js";

type Msg = Anthropic.Beta.BetaMessage;
const message = (model: string, usage: Record<string, unknown>) => ({ model, usage }) as unknown as Msg;

describe("usageRows", () => {
  it("without iterations: one row with the totals and the model that answered (null counts as 0)", () => {
    expect(
      usageRows(message("claude-opus-5-5", { input_tokens: 1200, output_tokens: 300, cache_creation_input_tokens: null, cache_read_input_tokens: null })),
    ).toEqual([{ model: "claude-opus-5-5", inputTokens: 1200, outputTokens: 300, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, fallback: false }]);
  });

  it("Review Focus 5: with a fallback, one row per step, each with its own model", () => {
    const rows = usageRows(
      message("claude-opus-4-8", {
        input_tokens: 2000,
        output_tokens: 500,
        iterations: [
          { type: "message", model: "claude-opus-5-5", input_tokens: 1000, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
          { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 1000, output_tokens: 480, cache_creation_input_tokens: 0, cache_read_input_tokens: 10 },
        ],
      }),
    );
    expect(rows).toEqual([
      { model: "claude-opus-5-5", inputTokens: 1000, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, fallback: false },
      { model: "claude-opus-4-8", inputTokens: 1000, outputTokens: 480, cacheCreationInputTokens: 0, cacheReadInputTokens: 10, fallback: true },
    ]);
  });

  it("a step without a model takes the one that answered; other step types are left out", () => {
    const rows = usageRows(
      message("claude-opus-5-5", {
        input_tokens: 10,
        output_tokens: 5,
        iterations: [
          { type: "message", model: null, input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
          { type: "compaction", input_tokens: 99, output_tokens: 9 },
        ],
      }),
    );
    expect(rows).toEqual([{ model: "claude-opus-5-5", inputTokens: 10, outputTokens: 5, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, fallback: false }]);
  });
});

describe("recordUsage", () => {
  let db: Db;
  let close: () => Promise<void>;
  let conversationId: string;

  beforeAll(async () => {
    ({ db, close } = await setupTestDb());
  });
  afterAll(async () => {
    await close();
  });
  beforeEach(async () => {
    await resetTables(db);
    const [c] = await db.insert(conversations).values({ phone: "86999998888" }).returning();
    conversationId = c!.id;
  });

  it("stores one row per step of the response", async () => {
    await recordUsage(db, conversationId, message("claude-opus-5-5", { input_tokens: 7, output_tokens: 3 }));
    const rows = await db.select().from(llmUsage);
    expect(rows).toEqual([
      expect.objectContaining({ conversationId, model: "claude-opus-5-5", inputTokens: 7, outputTokens: 3, cacheReadInputTokens: 0, fallback: false }),
    ]);
  });

  it("never throws: a failed write is logged without content", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { insert: () => ({ values: async () => Promise.reject(new Error("db down")) }) } as unknown as Db;
    await expect(recordUsage(broken, conversationId, message("claude-opus-5-5", { input_tokens: 1, output_tokens: 1 }))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
