import { z } from "zod";

/**
 * A RevGás payment code (`PIX`, `MONEY`, `GAS_DO_POVO`...). RevGás says which exist
 * (`GET /payment-types`); REVGAS_PAYMENT_TYPES says which the bot offers.
 */
export type PaymentType = string;

/** REVGAS_PAYMENT_TYPES default: what the bot offered before the list came from RevGás. Sorted. */
export const DEFAULT_PAYMENT_TYPES = ["CARTAO_DE_CREDITO", "CARTAO_DE_DEBITO", "MONEY", "PIX"] as const;

/** Never offered, even if configured: a sale on credit needs a credit-limit check the bot does not do. */
export const BLOCKED_PAYMENT_TYPES: readonly string[] = ["CREDITO_CLIENTE"];

/**
 * Payment types the bot offers: the configured ones minus the blocked ones; VALEGAS only with
 * REVGAS_VALEGAS_ENABLED (coupon code in payments[].serial), and then always. Sorted, so the tool
 * definition built from it stays the same while the configuration does.
 */
export function acceptedPaymentTypes(configured: readonly string[], valegasEnabled: boolean): string[] {
  const set = new Set(configured.filter((t) => !BLOCKED_PAYMENT_TYPES.includes(t) && t !== "VALEGAS"));
  if (valegasEnabled) set.add("VALEGAS");
  return [...set].sort();
}

/** Names used when RevGás has not said (or could not be read). */
export const LOCAL_PAYMENT_LABELS: Record<string, string> = {
  PIX: "Pix",
  MONEY: "Dinheiro",
  CARTAO_DE_CREDITO: "Cartão de crédito",
  CARTAO_DE_DEBITO: "Cartão de débito",
  VALEGAS: "Vale Gás",
  GAS_DO_POVO: "Gás do Povo",
};

export const localPaymentLabel = (type: string): string => LOCAL_PAYMENT_LABELS[type] ?? type;

/** One entry of `GET /payment-types?establishment_id=`. */
export type RevgasPaymentType = { code: string; description: string; active: boolean };

export const paymentTypePageSchema = z.object({
  data: z.array(
    z.object({
      payment_type: z.string(),
      payment_type_description: z.string().nullish(),
      status: z.string().nullish(),
    }),
  ),
  pagination: z.object({ has_next: z.boolean() }).optional(),
});

export const SALE_STATUSES = ["CANCEL", "OPEN", "ACTIVE", "WARNING", "CONFIRM", "CHECK"] as const;

const nullableText = z.string().nullish().transform((v) => v ?? null);

// Schemas tolerate extra fields from the API (zod objects strip unknown keys by default).
export const customerSchema = z.object({
  id: z.number(),
  name: z.string(),
  location: nullableText,
  number: nullableText,
  neighborhood: nullableText,
  city: nullableText,
  state_federation: nullableText,
  complement: nullableText,
  landmark: nullableText,
  /** Customer category, used for TAG price deals. */
  tag_id: z.number().nullish().transform((v) => v ?? null),
});
export type RevgasCustomer = Omit<z.infer<typeof customerSchema>, "tag_id"> & { tag_id?: number | null };

export const productSchema = z.object({
  id: z.number(),
  description: z.string(),
  inactive: z.boolean(),
  establishment_id: z.number(),
  /** Empty cylinder (vasilhame) sold with this gas when the customer has none to swap. */
  container_id: z.number().nullish().transform((v) => v ?? null),
});
export type RevgasProduct = z.input<typeof productSchema> & { container_id?: number | null };

// Status: the list filter spells it WARN, responses WARNING; unknown values (e.g. RECEIVED) pass through.
export const saleSchema = z.object({
  id: z.number(),
  status: z.string().transform((s) => (s === "WARN" ? "WARNING" : s)),
  total: z.number(),
});
export type RevgasSale = { id: number; status: (typeof SALE_STATUSES)[number] | (string & {}); total: number };

const decimal = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number)]);

/** Price agreement (acordo). Real responses send values as numbers; the spec says decimal strings. */
export const dealSchema = z.object({
  id: z.number(),
  product_id: z.number(),
  payment_type: z.string(),
  suggested_value: decimal,
  minimum_value: decimal.nullish(),
  type: z.string(),
  is_default: z.boolean().nullish().transform((v) => v ?? false),
  customer_id: z.number().nullish().transform((v) => v ?? null),
  tag_id: z.number().nullish().transform((v) => v ?? null),
});
export type RevgasDeal = Omit<z.output<typeof dealSchema>, "customer_id" | "tag_id"> & {
  customer_id?: number | null;
  tag_id?: number | null;
};

export type DealFilter = { customerId: number } | { tagId: number };

export const dealPageSchema = z.object({
  data: z.array(dealSchema),
  pagination: z.object({ has_next: z.boolean() }).optional(),
});

/** Only the id: the rest of the customer record (CPF, e-mail, credit) is not needed here. */
export const customerIdPageSchema = z.object({
  data: z.array(z.object({ id: z.number() })),
  pagination: z.object({ has_next: z.boolean() }).optional(),
});

export const productPageSchema = z.object({
  data: z.array(productSchema),
  pagination: z.object({ has_next: z.boolean() }).optional(),
});

export type SalePayload = {
  location: string;
  number: string;
  neighborhood: string;
  city: string;
  state_federation: string;
  complement?: string;
  landmark?: string;
  observation?: string;
  customer_id?: number;
  establishment_id: number;
  products: { product_id: number; quantity: number; value: number }[];
  /** serial: Vale Gás coupon code. */
  payments: { payment_type: PaymentType; value: number; serial?: string }[];
  channel: "WHATSAPP";
  origin: "INTEGRATION";
  option: "NORMAL";
  broadcast: "NONE" | "NEW_SALE";
};

export type RevgasErrorKind =
  | "invalid"
  | "auth"
  | "rate_limited"
  | "conflict_lock"
  | "duplicate"
  | "server"
  | "network";

export class RevgasError extends Error {
  constructor(
    public readonly kind: RevgasErrorKind,
    message?: string,
    public readonly status?: number,
  ) {
    super(message ?? `Erro RevGás (${kind})`);
    this.name = "RevgasError";
  }
}

export interface RevgasClient {
  findCustomersByPhone(phone: string): Promise<RevgasCustomer[]>;
  /** Payment types of the establishment and whether each is ACTIVE there, every page. */
  listPaymentTypes(establishmentId: number): Promise<RevgasPaymentType[]>;
  /** Walks every page. */
  listProducts(establishmentId: number): Promise<RevgasProduct[]>;
  /** Deals without customer or tag (general price per payment type), every page. */
  listDeals(establishmentId: number): Promise<RevgasDeal[]>;
  /** Deals of one customer (CUSTOMER) or one customer category (TAG), every page. */
  listDealsBy(establishmentId: number, filter: DealFilter): Promise<RevgasDeal[]>;
  /** Categories (tag_id) that have a deal in the establishment, without repeats. */
  listTagIds(establishmentId: number): Promise<number[]>;
  /** Ids of the customers in a category (the customer record itself does not say its category). */
  listCustomerIdsByTag(tagId: number): Promise<number[]>;
  createSale(payload: SalePayload): Promise<RevgasSale>;
  getSale(id: number): Promise<RevgasSale>;
}
