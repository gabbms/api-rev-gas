import { normalizePhone } from "./phone.js";
import {
  RevgasError,
  type RevgasClient,
  type RevgasCustomer,
  type DealFilter,
  type RevgasDeal,
  type RevgasPaymentType,
  type RevgasProduct,
  type RevgasSale,
  type SalePayload,
} from "./types.js";

/** In-memory RevGás used by tests and, with writes disabled, to simulate sales. */
export class FakeRevgasClient implements RevgasClient {
  customers: (RevgasCustomer & { phone?: string })[] = [];
  products: RevgasProduct[] = [];
  /** Deals of every establishment; listDeals returns all of them (tests add only what they need). */
  deals: RevgasDeal[] = [];
  sales: (SalePayload & { id: number })[] = [];
  failNextCreateWith?: RevgasError;
  /**
   * GET /payment-types. null (default): every payment type that has a deal, all ACTIVE.
   * An error: the next reads throw it.
   */
  paymentTypes: RevgasPaymentType[] | RevgasError | null = null;
  /** Category of each customer, for GET /customers?tag_id= (a customer may be in several). */
  customerTags: { customerId: number; tagId: number }[] = [];
  /** Establishment of each listPaymentTypes call. */
  paymentTypeCalls: number[] = [];
  private nextId = 900_000_001;

  async findCustomersByPhone(phone: string): Promise<RevgasCustomer[]> {
    const wanted = normalizePhone(phone);
    if (!wanted) throw new RevgasError("invalid", "Telefone inválido", 422);
    return this.customers
      .filter((c) => c.phone !== undefined && normalizePhone(c.phone) === wanted)
      .map(({ phone: _phone, ...c }) => c);
  }

  async listPaymentTypes(establishmentId: number): Promise<RevgasPaymentType[]> {
    this.paymentTypeCalls.push(establishmentId);
    if (this.paymentTypes instanceof RevgasError) throw this.paymentTypes;
    if (this.paymentTypes) return this.paymentTypes;
    return [...new Set(this.deals.map((d) => d.payment_type))].map((code) => ({ code, description: code, active: true }));
  }

  async listProducts(establishmentId: number): Promise<RevgasProduct[]> {
    return this.products.filter((p) => p.establishment_id === establishmentId);
  }

  async listDeals(_establishmentId: number): Promise<RevgasDeal[]> {
    return this.deals;
  }

  async listDealsBy(_establishmentId: number, filter: DealFilter): Promise<RevgasDeal[]> {
    return this.deals.filter((d) => ("customerId" in filter ? d.customer_id === filter.customerId : d.tag_id === filter.tagId));
  }

  async listTagIds(_establishmentId: number): Promise<number[]> {
    return [...new Set(this.deals.map((d) => d.tag_id).filter((id): id is number => typeof id === "number"))];
  }

  async listCustomerIdsByTag(tagId: number): Promise<number[]> {
    return this.customerTags.filter((c) => c.tagId === tagId).map((c) => c.customerId);
  }

  async createSale(payload: SalePayload): Promise<RevgasSale> {
    if (this.failNextCreateWith) {
      const err = this.failNextCreateWith;
      this.failNextCreateWith = undefined;
      throw err;
    }
    const id = this.nextId++;
    this.sales.push({ ...payload, id });
    return this.toSale(id);
  }

  async getSale(id: number): Promise<RevgasSale> {
    if (!this.sales.some((s) => s.id === id)) throw new RevgasError("invalid", "Venda não encontrada", 404);
    return this.toSale(id);
  }

  hasSale(id: number): boolean {
    return this.sales.some((s) => s.id === id);
  }

  private toSale(id: number): RevgasSale {
    const s = this.sales.find((x) => x.id === id)!;
    const total = Math.round(s.products.reduce((sum, p) => sum + p.quantity * p.value, 0) * 100) / 100;
    return { id, status: "OPEN", total };
  }
}
