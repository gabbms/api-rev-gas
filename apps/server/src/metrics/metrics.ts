import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { round, sumCost } from "../agent/pricing.js";
import { handoffs, llmUsage, messages, orderDrafts } from "../db/schema.js";

export type MetricsRange = { fromDay: string; toDay: string; start: Date; end: Date };

export type Metrics = {
  from: string;
  to: string;
  /** Sales are simulated while REVGAS_WRITE_ENABLED=false. */
  simulated: boolean;
  /** Conversations with at least one customer message in the period. */
  conversations: number;
  /** Conversations with a sale created in the period and no handoff in the period. */
  botResolved: number;
  /** botResolved / conversations, in %, one decimal. */
  automationRate: number;
  sales: { count: number; totalCents: number; averageTicketCents: number };
  handoffs: { total: number; byReason: { reason: string; count: number }[] };
  /** From a customer message to the next bot message (skipped when an attendant answered first). */
  avgBotResponseMs: number | null;
  /** From the first customer message after the previous sale to the sale. */
  avgTimeToOrderMs: number | null;
  /** Estimated Claude cost of the period (llm_usage × agent/pricing.ts). */
  ai: {
    usdBrl: number;
    costUsd: number;
    costBrl: number;
    /** Over the conversations that used the AI in the period; null if none. */
    perConversationBrl: number | null;
    /** Over the sales of the period, so it includes conversations that did not become a sale; null if no sale. */
    perOrderBrl: number | null;
    tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
    /** Responses of a model with no price in agent/pricing.ts (left out of the cost). */
    unpricedResponses: number;
  };
};

// America/Fortaleza has no daylight saving time: always UTC-3.
const OFFSET = "-03:00";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

function fortalezaDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(now);
}

function startOf(day: string): Date {
  return new Date(`${day}T00:00:00${OFFSET}`);
}

/** Days are local to Fortaleza and both inclusive; default is today. Throws a message for the user. */
export function parseRange(from?: string, to?: string, now = new Date()): MetricsRange {
  const today = fortalezaDay(now);
  const fromDay = from ?? to ?? today;
  const toDay = to ?? from ?? today;
  if (!DAY.test(fromDay) || !DAY.test(toDay) || Number.isNaN(startOf(fromDay).getTime()) || Number.isNaN(startOf(toDay).getTime())) {
    throw new Error("Datas inválidas: use AAAA-MM-DD");
  }
  const start = startOf(fromDay);
  const end = new Date(startOf(toDay).getTime() + 24 * 3600_000);
  if (end <= start) throw new Error("A data inicial deve ser anterior ou igual à final");
  if ((end.getTime() - start.getTime()) / (24 * 3600_000) > MAX_DAYS) throw new Error(`Período máximo: ${MAX_DAYS} dias`);
  return { fromDay, toDay, start, end };
}

/** An attendance starts after 30 minutes without any message in the conversation. */
const ATTENDANCE_GAP_MS = 30 * 60_000;

/**
 * Start of the attendance that ended in a sale at `saleAt`: the latest customer message, up to the
 * sale, that came after 30 minutes without messages or after the previous sale (whichever is more
 * recent). `timeline` is the conversation's messages in time order.
 */
function attendanceStart(timeline: { author: string; at: Date }[], saleAt: Date, previousSale: Date | undefined): Date | null {
  let start: Date | null = null;
  timeline.forEach((m, i) => {
    if (m.author !== "customer" || m.at > saleAt || (previousSale && m.at <= previousSale)) return;
    const before = timeline[i - 1];
    // The first customer message after the previous sale opens an attendance; so does one after a 30-minute silence.
    if (start === null || !before || m.at.getTime() - before.at.getTime() >= ATTENDANCE_GAP_MS) start = m.at;
  });
  return start;
}

const avg = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null);

export async function computeMetrics(db: Db, range: MetricsRange, opts: { simulated: boolean; usdBrl?: number }): Promise<Metrics> {
  const { start, end } = range;
  const inPeriod = (col: typeof messages.createdAt) => and(gte(col, start), lt(col, end));

  const active = await db
    .selectDistinct({ id: messages.conversationId })
    .from(messages)
    .where(and(eq(messages.author, "customer"), inPeriod(messages.createdAt)));
  const activeIds = active.map((r) => r.id);

  const sales = await db
    .select({ conversationId: orderDrafts.conversationId, totalCents: orderDrafts.totalCents, at: orderDrafts.updatedAt })
    .from(orderDrafts)
    .where(and(eq(orderDrafts.status, "created"), gte(orderDrafts.updatedAt, start), lt(orderDrafts.updatedAt, end)));

  const periodHandoffs = await db
    .select({ conversationId: handoffs.conversationId, reason: handoffs.reason })
    .from(handoffs)
    .where(and(gte(handoffs.createdAt, start), lt(handoffs.createdAt, end)));

  const handedOff = new Set(periodHandoffs.map((h) => h.conversationId));
  const botResolved = new Set(sales.map((s) => s.conversationId).filter((id) => !handedOff.has(id))).size;
  const totalCents = sales.reduce((sum, s) => sum + s.totalCents, 0);

  const byReason = new Map<string, number>();
  for (const h of periodHandoffs) byReason.set(h.reason, (byReason.get(h.reason) ?? 0) + 1);

  // Timelines of the conversations involved (messages from the period start on, plus earlier sales).
  const ids = [...new Set([...activeIds, ...sales.map((s) => s.conversationId)])];
  const timeline = ids.length
    ? await db
        .select({ conversationId: messages.conversationId, author: messages.author, at: messages.createdAt })
        .from(messages)
        .where(and(inArray(messages.conversationId, ids), lt(messages.createdAt, sql`${end}::timestamptz + interval '1 day'`)))
        .orderBy(asc(messages.createdAt), asc(messages.id))
    : [];
  const byConv = new Map<string, typeof timeline>();
  for (const m of timeline) byConv.set(m.conversationId, [...(byConv.get(m.conversationId) ?? []), m]);

  const responses: number[] = [];
  for (const list of byConv.values()) {
    list.forEach((m, i) => {
      if (m.author !== "customer" || m.at < start || m.at >= end) return;
      const next = list.slice(i + 1).find((n) => n.author !== "customer");
      if (next?.author === "bot") responses.push(next.at.getTime() - m.at.getTime());
    });
  }

  const allSales = ids.length
    ? await db
        .select({ conversationId: orderDrafts.conversationId, at: orderDrafts.updatedAt })
        .from(orderDrafts)
        .where(and(eq(orderDrafts.status, "created"), inArray(orderDrafts.conversationId, ids)))
        .orderBy(asc(orderDrafts.updatedAt))
    : [];
  const toOrder: number[] = [];
  for (const s of sales) {
    const previous = allSales.filter((p) => p.conversationId === s.conversationId && p.at < s.at).at(-1)?.at;
    const start = attendanceStart(byConv.get(s.conversationId) ?? [], s.at, previous);
    if (start) toOrder.push(s.at.getTime() - start.getTime());
  }

  const usdBrl = opts.usdBrl ?? 5.5;
  const usage = await db
    .select({
      conversationId: llmUsage.conversationId,
      model: llmUsage.model,
      inputTokens: llmUsage.inputTokens,
      outputTokens: llmUsage.outputTokens,
      cacheCreationInputTokens: llmUsage.cacheCreationInputTokens,
      cacheReadInputTokens: llmUsage.cacheReadInputTokens,
    })
    .from(llmUsage)
    .where(and(gte(llmUsage.createdAt, start), lt(llmUsage.createdAt, end)));
  const cost = sumCost(usage, usdBrl);
  const aiConversations = new Set(usage.map((u) => u.conversationId)).size;
  const tokens = usage.reduce(
    (t, u) => ({
      input: t.input + u.inputTokens,
      output: t.output + u.outputTokens,
      cacheRead: t.cacheRead + u.cacheReadInputTokens,
      cacheWrite: t.cacheWrite + u.cacheCreationInputTokens,
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  );

  return {
    from: range.fromDay,
    to: range.toDay,
    simulated: opts.simulated,
    conversations: activeIds.length,
    botResolved,
    automationRate: activeIds.length ? Math.round((botResolved / activeIds.length) * 1000) / 10 : 0,
    sales: { count: sales.length, totalCents, averageTicketCents: sales.length ? Math.round(totalCents / sales.length) : 0 },
    handoffs: {
      total: periodHandoffs.length,
      byReason: [...byReason].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    },
    avgBotResponseMs: avg(responses),
    avgTimeToOrderMs: avg(toOrder),
    ai: {
      usdBrl,
      costUsd: cost.usd,
      costBrl: cost.brl,
      perConversationBrl: aiConversations ? round(cost.brl / aiConversations, 4) : null,
      perOrderBrl: sales.length ? round(cost.brl / sales.length, 4) : null,
      tokens,
      unpricedResponses: cost.unpricedResponses,
    },
  };
}
