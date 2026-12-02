import { describe, expect, it } from "vitest";
import type { SellableProduct } from "../../src/catalog/catalog.js";
import {
  GAS_DO_POVO_ALONE,
  GAS_DO_POVO_NEEDS_EMPTY,
  GAS_DO_POVO_NOTE,
  GAS_DO_POVO_ONE_UNIT,
  GAS_DO_POVO_ONLY_P13,
  buildDraft,
  formatCents,
  toSalePayload,
  type DraftInput,
} from "../../src/orders/draft.js";

const GAS = 23740;
const CYLINDER = 23741;
const GAS45 = 23974;
const CYLINDER45 = 23975;
const WATER = 26255;

const products: SellableProduct[] = [
  { productId: GAS, description: "GLP 13KG", containerId: CYLINDER, pricesCents: { PIX: 11000, MONEY: 11000, CARTAO_DE_CREDITO: 11500 } },
  { productId: CYLINDER, description: "VASILHAME 13KG", containerId: null, pricesCents: { PIX: 1000, MONEY: 1000, CARTAO_DE_CREDITO: 1000 } },
  { productId: GAS45, description: "GLP 45KG", containerId: CYLINDER45, pricesCents: { PIX: 40000 } },
  { productId: CYLINDER45, description: "VASILHAME 45KG", containerId: null, pricesCents: { PIX: 30000 } },
  { productId: WATER, description: "AGUA 20L", containerId: null, pricesCents: { PIX: 1200, MONEY: 1200 } },
];

const address = { location: "Rua das Flores", number: "120", neighborhood: "Centro", city: "Teresina", state: "PI" };

const input = (over: Partial<DraftInput> = {}): DraftInput => ({
  items: [{ productId: GAS, quantity: 1 }],
  address,
  payments: [{ type: "PIX" }],
  emptyCylinders: 10, // enough to swap every gas unless a test says otherwise
  ...over,
});

function ok(result: ReturnType<typeof buildDraft>) {
  if (!result.ok) throw new Error(`expected ok, got ${result.errors.join("; ")}`);
  return result;
}

function errors(result: ReturnType<typeof buildDraft>) {
  if (result.ok) throw new Error("expected errors");
  return result.errors;
}

describe("buildDraft", () => {
  it("produces the exact summary text for one item", () => {
    const r = ok(buildDraft(input(), products, null, 10));
    expect(r.summaryText).toBe(
      [
        "Resumo do pedido:",
        "• 1x GLP 13KG — R$ 110,00",
        "Total: R$ 110,00",
        "Pagamento: Pix",
        "Entrega: Rua das Flores, 120 – Centro, Teresina/PI",
        "Posso registrar o pedido? Responda *sim* para confirmar ou me diga o que mudar.",
      ].join("\n"),
    );
  });

  it("totals 22000 cents for 2x of 11000", () => {
    const r = ok(buildDraft(input({ items: [{ productId: GAS, quantity: 2 }] }), products, 7, 10));
    expect(r.data.totalCents).toBe(22000);
    expect(r.data.lines).toEqual([
      { productId: GAS, description: "GLP 13KG", quantity: 2, unitCents: 11000, totalCents: 22000, priceSource: "PAYMENT_TYPE" },
    ]);
    expect(r.data.customerId).toBe(7);
    expect(r.data.payments).toEqual([{ type: "PIX", amountCents: 22000 }]);
  });

  it("rejects an unknown product", () => {
    expect(errors(buildDraft(input({ items: [{ productId: 999, quantity: 1 }] }), products, null, 10))).toContain(
      "Produto 999 não disponível",
    );
  });

  it.each([0, 11, 1.5, -1])("rejects quantity %d", (quantity) => {
    expect(errors(buildDraft(input({ items: [{ productId: GAS, quantity }] }), products, null, 10))).toHaveLength(1);
  });

  it("rejects an order with no items", () => {
    expect(errors(buildDraft(input({ items: [] }), products, null, 10))).toHaveLength(1);
  });

  it("C8: still requires the full address (number missing)", () => {
    const errs = errors(buildDraft(input({ address: { ...address, number: "  " } }), products, null, 10));
    expect(errs.join(" ")).toMatch(/número/);
  });

  it("accepts MONEY 5000 + PIX 6000 for a total of 11000", () => {
    const r = ok(
      buildDraft(input({ payments: [{ type: "MONEY", amountCents: 5000 }, { type: "PIX", amountCents: 6000 }] }), products, null, 10),
    );
    expect(r.summaryText).toContain("Pagamento: Dinheiro R$ 50,00 + Pix R$ 60,00");
  });

  it("rejects payments that do not add up to the total", () => {
    expect(
      errors(buildDraft(input({ payments: [{ type: "MONEY", amountCents: 5000 }, { type: "PIX", amountCents: 5000 }] }), products, null, 10)),
    ).toContain("Pagamentos não somam o total");
  });

  it("rejects an order with no payment, without price errors", () => {
    expect(errors(buildDraft(input({ payments: [] }), products, null, 10))).toEqual(["Forma de pagamento não informada"]);
  });

  it("merges repeated items of the same product into one line", () => {
    const r = ok(
      buildDraft(
        input({ items: [{ productId: GAS, quantity: 1 }, { productId: WATER, quantity: 1 }, { productId: GAS, quantity: 2 }] }),
        products,
        null,
        10,
      ),
    );
    expect(r.data.lines.map((l) => [l.productId, l.quantity])).toEqual([
      [GAS, 3],
      [WATER, 1],
    ]);
  });

  it("checks the merged quantity against the maximum", () => {
    const items = [{ productId: GAS, quantity: 6 }, { productId: GAS, quantity: 5 }];
    expect(errors(buildDraft(input({ items }), products, null, 10))).toHaveLength(1);
  });

  it("shows complement, landmark and observation", () => {
    const r = ok(
      buildDraft(input({ address: { ...address, complement: "Apto 2", landmark: "perto da praça" }, observation: "Troco para 200" }), products, null, 10),
    );
    expect(r.summaryText).toContain("Entrega: Rua das Flores, 120 (Apto 2; ref.: perto da praça) – Centro, Teresina/PI");
    expect(r.summaryText).toContain("\nObs.: Troco para 200\n");
  });

  it("keeps the customer name and cylinder answer in the draft data", () => {
    const r = ok(buildDraft(input({ customerName: "  Maria  " }), products, null, 10));
    expect(r.data).toMatchObject({ customerName: "Maria", emptyCylinders: 10 });
  });
});

describe("buildDraft — C2: price depends on the payment type", () => {
  it("uses the price of the chosen payment type", () => {
    const r = ok(buildDraft(input({ payments: [{ type: "CARTAO_DE_CREDITO" }] }), products, null, 10));
    expect(r.data.lines[0]).toMatchObject({ unitCents: 11500, totalCents: 11500 });
    expect(r.summaryText).toContain("• 1x GLP 13KG — R$ 115,00");
  });

  it("rejects a payment type without a deal for the product", () => {
    expect(errors(buildDraft(input({ payments: [{ type: "CARTAO_DE_DEBITO" }] }), products, null, 10))).toEqual([
      "GLP 13KG não pode ser pago com Cartão de débito",
    ]);
  });

  it("rejects split payments whose types price the product differently", () => {
    const errs = errors(
      buildDraft(input({ payments: [{ type: "PIX", amountCents: 5000 }, { type: "CARTAO_DE_CREDITO", amountCents: 6000 }] }), products, null, 10),
    );
    expect(errs.join(" ")).toMatch(/GLP 13KG.*muda conforme a forma de pagamento/);
  });
});

describe("buildDraft — C3: empty cylinder", () => {
  it("asks whether the customer has an empty cylinder when it is not known", () => {
    expect(errors(buildDraft(input({ emptyCylinders: undefined }), products, null, 10)).join(" ")).toMatch(/botijões vazios/);
  });

  it("does not ask for products without a container", () => {
    ok(buildDraft(input({ items: [{ productId: WATER, quantity: 1 }], emptyCylinders: undefined }), products, null, 10));
  });

  it("adds the cylinder line, priced by the same payment type, when there is none to swap", () => {
    const r = ok(buildDraft(input({ items: [{ productId: GAS, quantity: 2 }], emptyCylinders: 0 }), products, null, 10));
    expect(r.data.lines.map((l) => [l.productId, l.quantity, l.unitCents])).toEqual([
      [GAS, 2, 11000],
      [CYLINDER, 2, 1000],
    ]);
    expect(r.data.totalCents).toBe(24000);
    expect(r.summaryText).toContain("• 2x GLP 13KG — R$ 220,00\n• 2x VASILHAME 13KG — R$ 20,00\nTotal: R$ 240,00");
  });

  it("does not double the cylinder when the AI already listed it", () => {
    const items = [{ productId: GAS, quantity: 1 }, { productId: CYLINDER, quantity: 1 }];
    const r = ok(buildDraft(input({ items, emptyCylinders: 0 }), products, null, 10));
    expect(r.data.lines.map((l) => [l.productId, l.quantity])).toEqual([
      [GAS, 1],
      [CYLINDER, 1],
    ]);
  });

  it("rejects the order when the cylinder is not sellable", () => {
    const noCylinder = products.filter((p) => p.productId !== CYLINDER);
    expect(errors(buildDraft(input({ emptyCylinders: 0 }), noCylinder, null, 10))).toEqual([
      "Vasilhame do GLP 13KG não disponível",
    ]);
  });

  it("partial swap: 2x GLP 13KG with 1 empty cylinder charges 1 cylinder", () => {
    const r = ok(buildDraft(input({ items: [{ productId: GAS, quantity: 2 }], emptyCylinders: 1 }), products, null, 10));
    expect(r.data.lines.map((l) => [l.productId, l.quantity])).toEqual([
      [GAS, 2],
      [CYLINDER, 1],
    ]);
    expect(r.summaryText).toContain("• 2x GLP 13KG — R$ 220,00\n• 1x VASILHAME 13KG — R$ 10,00\nTotal: R$ 230,00");
  });

  it("charges no cylinder when there are at least as many empties as gas", () => {
    const r = ok(buildDraft(input({ items: [{ productId: GAS, quantity: 2 }], emptyCylinders: 5 }), products, null, 10));
    expect(r.data.lines.map((l) => l.productId)).toEqual([GAS]);
  });

  it("does not need a sellable cylinder when every gas is swapped", () => {
    const noCylinder = products.filter((p) => p.productId !== CYLINDER);
    ok(buildDraft(input({ emptyCylinders: 1 }), noCylinder, null, 10));
  });

  it("groups cylinders by type, using the empties in item order", () => {
    const items = [{ productId: GAS, quantity: 2 }, { productId: GAS45, quantity: 1 }];
    const r = ok(buildDraft(input({ items, emptyCylinders: 1 }), products, null, 10));
    expect(r.data.lines.map((l) => [l.productId, l.quantity])).toEqual([
      [GAS, 2],
      [GAS45, 1],
      [CYLINDER, 1],
      [CYLINDER45, 1],
    ]);
  });

  it.each([-1, 1.5])("rejects emptyCylinders %d", (emptyCylinders) => {
    expect(errors(buildDraft(input({ emptyCylinders }), products, null, 10)).join(" ")).toMatch(/botijões vazios/);
  });

  it("keeps the number of empties in the draft data", () => {
    expect(ok(buildDraft(input({ emptyCylinders: 0 }), products, null, 10)).data.emptyCylinders).toBe(0);
  });
});

describe("formatCents", () => {
  it.each([
    [11000, "R$ 110,00"],
    [5, "R$ 0,05"],
    [123456789, "R$ 1.234.567,89"],
  ])("formats %i as %s", (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });
});

describe("toSalePayload", () => {
  it("C4: sends the UNIT price per product (q=2, value=110, not 220), fixed fields, no empty optionals", () => {
    const r = ok(buildDraft(input({ items: [{ productId: GAS, quantity: 2 }] }), products, null, 10));
    const p = toSalePayload(r.data, 2580, "NONE");
    expect(p).toEqual({
      location: "Rua das Flores",
      number: "120",
      neighborhood: "Centro",
      city: "Teresina",
      state_federation: "PI",
      establishment_id: 2580,
      products: [{ product_id: GAS, quantity: 2, value: 110 }],
      payments: [{ payment_type: "PIX", value: 220 }],
      channel: "WHATSAPP",
      origin: "INTEGRATION",
      option: "NORMAL",
      broadcast: "NONE",
    });
    expect(p).not.toHaveProperty("customer_id");
    expect(p).not.toHaveProperty("deliverer_id");
  });

  it("sends the cylinder as its own product line at its unit price", () => {
    const r = ok(buildDraft(input({ items: [{ productId: GAS, quantity: 2 }], emptyCylinders: 0 }), products, null, 10));
    expect(toSalePayload(r.data, 2580, "NONE").products).toEqual([
      { product_id: GAS, quantity: 2, value: 110 },
      { product_id: CYLINDER, quantity: 2, value: 10 },
    ]);
  });

  it("includes customer_id, complement, landmark and observation when present", () => {
    const r = ok(buildDraft(input({ address: { ...address, complement: "Apto 2", landmark: "praça" }, observation: "Troco para 200" }), products, 42, 10));
    expect(toSalePayload(r.data, 2580, "NEW_SALE")).toMatchObject({
      customer_id: 42,
      complement: "Apto 2",
      landmark: "praça",
      observation: "Troco para 200",
      broadcast: "NEW_SALE",
    });
  });

  it("keeps cents exact when converting to reais", () => {
    const r = ok(buildDraft(input(), [{ productId: GAS, description: "X", containerId: null, pricesCents: { PIX: 10990 } }], null, 10));
    expect(toSalePayload(r.data, 2580, "NONE").products[0]?.value).toBe(109.9);
  });
});

describe("buildDraft — Vale Gás coupon", () => {
  const withVg: SellableProduct[] = products.map((p) =>
    p.productId === GAS || p.productId === CYLINDER ? { ...p, pricesCents: { ...p.pricesCents, VALEGAS: p.productId === GAS ? 11000 : 1000 } } : p,
  );

  it("requires the coupon code when paying with Vale Gás", () => {
    expect(errors(buildDraft(input({ payments: [{ type: "VALEGAS" }] }), withVg, null, 10)).join(" ")).toMatch(/código do cupom/);
  });

  it("rejects a coupon code on other payment types", () => {
    expect(errors(buildDraft(input({ payments: [{ type: "PIX", couponCode: "12345678" }] }), withVg, null, 10)).join(" ")).toMatch(
      /cupom só vale para Vale Gás/,
    );
  });

  it("shows only the last 4 characters of the coupon in the summary", () => {
    const r = ok(buildDraft(input({ payments: [{ type: "VALEGAS", couponCode: " 9988776655441234 " }] }), withVg, null, 10));
    expect(r.summaryText).toContain("Pagamento: Vale Gás (cupom final 1234)");
    expect(r.summaryText).not.toContain("9988776655441234");
  });

  it("tells the customer there is nothing to pay on delivery when Vale Gás covers it all", () => {
    const r = ok(buildDraft(input({ payments: [{ type: "VALEGAS", couponCode: "1234" }] }), withVg, null, 10));
    const lines = r.summaryText.split("\n");
    const at = lines.indexOf("Pagamento: Vale Gás (cupom final 1234)");
    expect(lines[at + 1]).toBe("Nada a pagar na entrega: o valor é coberto pelo vale.");
  });

  it("says only the remainder is paid on delivery when Vale Gás covers part", () => {
    const r = ok(
      buildDraft(input({ payments: [{ type: "VALEGAS", couponCode: "1234", amountCents: 10000 }, { type: "PIX" }] }), withVg, null, 10),
    );
    expect(r.summaryText).toContain("Na entrega, só R$ 10,00; o restante é coberto pelo vale.");
    expect(r.summaryText).not.toContain("Nada a pagar");
  });

  it("adds no delivery note without Vale Gás", () => {
    const r = ok(buildDraft(input(), withVg, null, 10));
    expect(r.summaryText).not.toMatch(/coberto pelo vale|Nada a pagar/);
  });

  it("sends the coupon code in payments[].serial", () => {
    const r = ok(buildDraft(input({ payments: [{ type: "VALEGAS", couponCode: "9988776655441234" }] }), withVg, null, 10));
    expect(toSalePayload(r.data, 2580, "NONE").payments).toEqual([{ payment_type: "VALEGAS", value: 110, serial: "9988776655441234" }]);
  });

  it("still requires a Vale Gás deal for the product", () => {
    expect(errors(buildDraft(input({ items: [{ productId: WATER, quantity: 1 }], payments: [{ type: "VALEGAS", couponCode: "1234" }] }), withVg, null, 10))).toEqual([
      "AGUA 20L não pode ser pago com Vale Gás",
    ]);
  });

  it("does not send serial for other payment types", () => {
    const r = ok(buildDraft(input(), withVg, null, 10));
    expect(toSalePayload(r.data, 2580, "NONE").payments[0]).not.toHaveProperty("serial");
  });
});

describe("buildDraft — price source", () => {
  it("records on each line which kind of deal its price came from", () => {
    const priced: SellableProduct[] = [
      { ...products[0]!, pricesCents: { PIX: 10500 }, priceSources: { PIX: "CUSTOMER" } },
      { ...products[1]!, pricesCents: { PIX: 900 }, priceSources: { PIX: "TAG" } },
    ];
    const r = ok(buildDraft(input({ emptyCylinders: 0 }), priced, 77, 10));
    expect(r.data.lines.map((l) => [l.productId, l.unitCents, l.priceSource])).toEqual([
      [GAS, 10500, "CUSTOMER"],
      [CYLINDER, 900, "TAG"],
    ]);
  });

  it("defaults to the general deal", () => {
    expect(ok(buildDraft(input(), products, null, 10)).data.lines[0]?.priceSource).toBe("PAYMENT_TYPE");
  });
});

describe("payment names and Gás do Povo", () => {
  const withPovo: SellableProduct[] = [
    { productId: GAS, description: "GLP 13KG", containerId: CYLINDER, pricesCents: { PIX: 11000, GAS_DO_POVO: 10500 } },
    { productId: CYLINDER, description: "VASILHAME 13KG", containerId: null, pricesCents: { PIX: 1000, GAS_DO_POVO: 1000 } },
  ];
  const revgasName = (t: string) => ({ PIX: "Pix", MONEY: "Dinheiro em espécie", GAS_DO_POVO: "Gás do Povo" })[t] ?? t;

  it("names the payment in the summary with the given names (the catalog's RevGás names)", () => {
    const r = ok(buildDraft(input({ payments: [{ type: "MONEY" }] }), products, null, 10, revgasName));
    expect(r.summaryText).toContain("Pagamento: Dinheiro em espécie");
  });

  it("names a payment the product cannot take with the same names", () => {
    const e = errors(buildDraft(input({ items: [{ productId: GAS45, quantity: 1 }], payments: [{ type: "MONEY" }] }), products, null, 10, revgasName));
    expect(e).toContain("GLP 45KG não pode ser pago com Dinheiro em espécie");
  });

  it("adds a fixed line saying Gás do Povo is validated on delivery", () => {
    const r = ok(buildDraft(input({ payments: [{ type: "GAS_DO_POVO" }] }), withPovo, null, 10, revgasName));
    expect(r.summaryText).toContain("Pagamento: Gás do Povo");
    expect(r.summaryText).toContain(
      "Gás do Povo: a validação é feita na entrega, com o cartão do Bolsa Família, o cartão de débito da Caixa ou o CPF.",
    );
    expect(ok(buildDraft(input(), withPovo, null, 10, revgasName)).summaryText).not.toContain("validação é feita na entrega");
  });

  it("sends the RevGás code as it is in the sale", () => {
    const r = ok(buildDraft(input({ payments: [{ type: "GAS_DO_POVO" }] }), withPovo, null, 10));
    expect(toSalePayload(r.data, 2580, "NONE").payments).toEqual([{ payment_type: "GAS_DO_POVO", value: 105 }]);
  });
});

describe("Gás do Povo rules (decided by the code, not the AI)", () => {
  // Real prices of the RevGás test account: 45 kg and water at R$ 0,01, no price for the 13 kg cylinder.
  const povo: SellableProduct[] = [
    { productId: GAS, description: "GLP 13KG ENVASADO NO BOTIJÃO", containerId: CYLINDER, pricesCents: { PIX: 15000, GAS_DO_POVO: 15000 } },
    { productId: CYLINDER, description: "VASILHAME 13KG", containerId: null, pricesCents: { PIX: 1000 } },
    { productId: GAS45, description: "GLP 45KG MA", containerId: CYLINDER45, pricesCents: { PIX: 10000, GAS_DO_POVO: 1 } },
    { productId: CYLINDER45, description: "VASILHAME 45KG MA", containerId: null, pricesCents: { PIX: 120000, GAS_DO_POVO: 1 } },
    { productId: WATER, description: "AGUA 10L", containerId: null, pricesCents: { PIX: 1500, GAS_DO_POVO: 1 } },
  ];
  const gdp = (over: Partial<DraftInput> = {}) => input({ payments: [{ type: "GAS_DO_POVO" }], emptyCylinders: 1, ...over });

  it("is only for the 13 kg gas cylinder, even when RevGás has a price for other products", () => {
    expect(errors(buildDraft(gdp({ items: [{ productId: GAS45, quantity: 1 }] }), povo, null, 10))).toEqual([GAS_DO_POVO_ONLY_P13]);
    expect(errors(buildDraft(gdp({ items: [{ productId: WATER, quantity: 1 }] }), povo, null, 10))).toEqual([GAS_DO_POVO_ONLY_P13]);
    expect(
      errors(buildDraft(gdp({ items: [{ productId: GAS, quantity: 1 }, { productId: WATER, quantity: 1 }] }), povo, null, 10)),
    ).toEqual([GAS_DO_POVO_ONLY_P13]);
  });

  it("needs the empty cylinder for the swap, with a clear message instead of a price error", () => {
    expect(errors(buildDraft(gdp({ emptyCylinders: 0 }), povo, null, 10))).toEqual([GAS_DO_POVO_NEEDS_EMPTY]);
  });

  it("covers one cylinder per order", () => {
    expect(errors(buildDraft(gdp({ items: [{ productId: GAS, quantity: 2 }], emptyCylinders: 2 }), povo, null, 10))).toEqual([GAS_DO_POVO_ONE_UNIT]);
  });

  it("cannot be combined with another payment", () => {
    const mixed = gdp({ payments: [{ type: "GAS_DO_POVO", amountCents: 10000 }, { type: "PIX" }] });
    expect(errors(buildDraft(mixed, povo, null, 10))).toEqual([GAS_DO_POVO_ALONE]);
  });

  it("tells the customer there is nothing to pay for the gas, freight apart, and how it is validated", () => {
    const r = ok(buildDraft(gdp(), povo, null, 10));
    expect(r.summaryText).toContain("Total: R$ 150,00 (pago pelo programa Gás do Povo)");
    expect(r.summaryText).toContain("Na entrega, nada a pagar pelo gás. Se a revenda cobrar frete, ele é pago à parte.");
    expect(r.summaryText).toContain(GAS_DO_POVO_NOTE);
    expect(r.summaryText.split(String.fromCharCode(10))).not.toContain("Total: R$ 150,00");
  });
});
