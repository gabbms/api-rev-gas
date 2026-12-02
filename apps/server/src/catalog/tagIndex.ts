import type { AppConfig } from "../config.js";
import type { RevgasClient } from "../revgas/types.js";

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type TagIndexOptions = {
  ttlMs?: number;
  now?: () => number;
  /**
   * Pause before each request of a rebuild. The RevGás limit (1 req/s) is shared with customer
   * service: pausing keeps at most one index request queued ahead of a customer's.
   */
  pauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Which category (tag) each RevGás customer is in, for category (TAG) prices. The customer record
 * does not say it, so the index asks `GET /customers?tag_id=` for every category that has a deal in
 * the establishment. It lives in memory only (no customer list is stored) and is rebuilt in the
 * background after the TTL. A customer in more than one category gets none: no category is chosen
 * at random.
 */
export class CustomerTagIndex {
  private map: Map<number, number> | null = null;
  private builtAt: number | null = null;
  private building: Promise<void> | null = null;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly pauseMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly client: RevgasClient,
    private readonly establishmentId: number,
    opts: TagIndexOptions = {},
  ) {
    this.ttlMs = opts.ttlMs ?? 30 * 60_000;
    this.now = opts.now ?? Date.now;
    this.pauseMs = opts.pauseMs ?? 3000;
    this.sleep = opts.sleep ?? realSleep;
  }

  /** The customer's category, or null (unknown, in several, or not built yet). Never waits for RevGás. */
  tagOf(customerId: number): number | null {
    if (this.builtAt === null || this.now() - this.builtAt >= this.ttlMs) void this.refresh();
    return this.map?.get(customerId) ?? null;
  }

  /** Rebuilds the index; concurrent calls share one rebuild. A failed rebuild keeps the previous index. */
  refresh(): Promise<void> {
    this.building ??= this.build()
      .catch((e: unknown) => {
        console.error("[catálogo] índice de categorias de clientes não atualizado; mantendo o anterior:", e instanceof Error ? e.message : e);
      })
      .finally(() => {
        this.building = null;
      });
    return this.building;
  }

  private async build(): Promise<void> {
    const tags = await this.client.listTagIds(this.establishmentId);
    const seen = new Map<number, number | null>();
    for (const tag of tags) {
      await this.sleep(this.pauseMs);
      for (const id of await this.client.listCustomerIdsByTag(tag)) {
        const current = seen.get(id);
        seen.set(id, current === undefined || current === tag ? tag : null);
      }
    }
    const map = new Map<number, number>();
    let several = 0;
    for (const [id, tag] of seen) {
      if (tag === null) several++;
      else map.set(id, tag);
    }
    if (several > 0) console.info(`[catálogo] ${several} cliente(s) em mais de uma categoria; preço de categoria ignorado`);
    this.map = map;
    this.builtAt = this.now();
  }
}

/** The index, only when category prices can apply (REVGAS_PRICE_PRIORITY with the customer lookup). */
export function customerTagIndexFor(
  cfg: Pick<AppConfig, "revgasPricePriority" | "revgasCustomersEnabled" | "revgasEstablishmentId">,
  client: RevgasClient,
  opts?: TagIndexOptions,
): CustomerTagIndex | null {
  if (!cfg.revgasPricePriority || !cfg.revgasCustomersEnabled) return null;
  return new CustomerTagIndex(client, cfg.revgasEstablishmentId, opts);
}
