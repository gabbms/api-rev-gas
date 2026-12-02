import { beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerTagIndex, customerTagIndexFor } from "../../src/catalog/tagIndex.js";
import { loadConfig } from "../../src/config.js";
import { FakeRevgasClient } from "../../src/revgas/fakeClient.js";
import { RevgasError, type RevgasDeal } from "../../src/revgas/types.js";

let fake: FakeRevgasClient;
let t: number;
const now = () => t;
const noSleep = async () => {};

const tagDeal = (tag_id: number, id: number): RevgasDeal => ({
  id,
  product_id: 23740,
  payment_type: "PIX",
  suggested_value: 140,
  minimum_value: null,
  type: "TAG",
  is_default: false,
  tag_id,
});

beforeEach(() => {
  t = 0;
  fake = new FakeRevgasClient();
  fake.deals.push(tagDeal(5, 1), tagDeal(6, 2), tagDeal(5, 3));
  fake.customerTags = [
    { customerId: 77, tagId: 5 },
    { customerId: 88, tagId: 6 },
    { customerId: 99, tagId: 5 },
    { customerId: 99, tagId: 6 },
  ];
});

describe("CustomerTagIndex", () => {
  it("knows each customer's category from GET /customers?tag_id=, for the categories that have deals", async () => {
    const index = new CustomerTagIndex(fake, 2580, { now, sleep: noSleep });
    await index.refresh();
    expect(index.tagOf(77)).toBe(5);
    expect(index.tagOf(88)).toBe(6);
    expect(index.tagOf(12345)).toBeNull();
  });

  it("Review Focus 4: a customer in two categories gets none, and the log has no id", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const index = new CustomerTagIndex(fake, 2580, { now, sleep: noSleep });
    await index.refresh();
    expect(index.tagOf(99)).toBeNull();
    const logged = info.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("1 cliente(s) em mais de uma categoria");
    expect(logged).not.toContain("99");
    info.mockRestore();
  });

  it("pauses between its requests so customer requests do not wait behind a long queue", async () => {
    const sleep = vi.fn(async () => {});
    const index = new CustomerTagIndex(fake, 2580, { now, sleep, pauseMs: 3000 });
    await index.refresh();
    // one read of the category deals, then one per category (5 and 6): a pause before each of those
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  it("starts building on first use without blocking, and rebuilds after the TTL", async () => {
    const byTag = vi.spyOn(fake, "listCustomerIdsByTag");
    const index = new CustomerTagIndex(fake, 2580, { now, sleep: noSleep, ttlMs: 1000 });
    expect(index.tagOf(77)).toBeNull(); // not built yet: no category price, no waiting
    await vi.waitFor(() => expect(index.tagOf(77)).toBe(5));
    expect(byTag).toHaveBeenCalledTimes(2);
    t = 1000;
    index.tagOf(77);
    await vi.waitFor(() => expect(byTag).toHaveBeenCalledTimes(4));
  });

  it("keeps the previous index when a rebuild fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const index = new CustomerTagIndex(fake, 2580, { now, sleep: noSleep });
    await index.refresh();
    vi.spyOn(fake, "listCustomerIdsByTag").mockRejectedValue(new RevgasError("server", "fora do ar", 500));
    await index.refresh();
    expect(index.tagOf(77)).toBe(5);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("customerTagIndexFor", () => {
  const base = { DATABASE_URL: "postgres://x", REVGAS_API_KEY: "k", ANTHROPIC_API_KEY: "a" };

  it("exists only with REVGAS_PRICE_PRIORITY and REVGAS_CUSTOMERS_ENABLED on", () => {
    const tags = vi.spyOn(fake, "listTagIds");
    expect(customerTagIndexFor(loadConfig(base), fake)).toBeNull();
    expect(customerTagIndexFor(loadConfig({ ...base, REVGAS_PRICE_PRIORITY: "true" }), fake)).toBeNull();
    expect(customerTagIndexFor(loadConfig({ ...base, REVGAS_PRICE_PRIORITY: "true", REVGAS_CUSTOMERS_ENABLED: "true" }), fake)).toBeInstanceOf(
      CustomerTagIndex,
    );
    expect(tags).not.toHaveBeenCalled();
  });
});
