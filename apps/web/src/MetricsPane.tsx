import { metricsSchema, type Metrics } from "@revgas/shared";
import { useEffect, useState } from "react";

const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 });

/** AI costs are small: tiny values are said as such, never shown as R$ 0,00. */
export function reais(value: number | null): string {
  if (value === null) return "—";
  if (value > 0 && value < 0.01) return "menos de R$ 0,01";
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 });
}

export function dollars(value: number): string {
  return `US$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}

function duration(ms: number | null): string {
  if (ms === null) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${String(s % 60).padStart(2, "0")} s`;
}

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(new Date());
}

/** Refetches whenever `version` changes (any server-side change), at most once per second. */
export function MetricsPane({ version }: { version: number }) {
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<Metrics | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      void fetch(`/metrics?from=${from}&to=${to}`)
        .then(async (r) => {
          const body: unknown = await r.json();
          if (!r.ok) throw new Error((body as { error?: string }).error ?? "Não foi possível carregar as métricas");
          return metricsSchema.parse(body);
        })
        .then((m) => {
          if (!alive) return;
          setData(m);
          setProblem(null);
        })
        .catch((e: unknown) => alive && setProblem(e instanceof Error ? e.message : String(e)));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [from, to, version]);

  const simulated = data?.simulated ? <span className="pill neutral">simuladas</span> : null;
  const percent = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  const finding = !data
    ? ""
    : data.conversations === 0
      ? "Nenhuma conversa no período."
      : `O bot resolveu sozinho ${data.botResolved} de ${data.conversations} conversa${data.conversations === 1 ? "" : "s"}` +
        (data.ai.perOrderBrl !== null ? ` · IA a ${reais(data.ai.perOrderBrl)} por pedido` : "");

  return (
    <section className="metrics" aria-labelledby="metrics-title">
      <header className="title-row">
        <div>
          <h1 id="metrics-title">Métricas</h1>
          <p className="finding">{finding || " "}</p>
        </div>
        <div className="range" role="group" aria-label="Período">
          <label>
            <span>De</span>
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            <span>até</span>
            <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      </header>
      {problem && (
        <p className="block-error" role="alert">
          {problem}
        </p>
      )}
      {!data ? (
        <div className="panel loading" aria-busy="true">
          Carregando as métricas do período…
        </div>
      ) : (
        <>
          <div className="kpis panel">
            <div className="kpi lead">
              <span className="kpi-label">Resolvidas só pelo bot</span>
              <span className="kpi-value num">{data.botResolved}</span>
              <span className="kpi-note">
                {data.conversations === 0 ? "—" : `${percent(data.automationRate)} das conversas, sem atendente`}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Conversas atendidas</span>
              <span className="kpi-value num">{data.conversations}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Vendas {simulated}</span>
              <span className="kpi-value num">{data.sales.count}</span>
              <span className="kpi-note num">Total {money(data.sales.totalCents)}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Ticket médio {simulated}</span>
              <span className="kpi-value num">{data.sales.count ? money(data.sales.averageTicketCents) : "—"}</span>
            </div>
          </div>

          <div className="metric-grid">
            <article className="panel">
              <header className="panel-head">
                <h2>Passagens para atendente</h2>
                <span className="num">{data.handoffs.total}</span>
              </header>
              {data.handoffs.byReason.length === 0 ? (
                <p className="panel-empty">Nenhuma conversa foi para um atendente no período.</p>
              ) : (
                <ul className="kv">
                  {data.handoffs.byReason.map((r) => (
                    <li key={r.reason}>
                      <span>{r.reason}</span>
                      <span className="num">{r.count}</span>
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="panel-sub">Tempos</h3>
              <ul className="kv">
                <li>
                  <span>Resposta média do bot</span>
                  <span className="num">{duration(data.avgBotResponseMs)}</span>
                </li>
                <li>
                  <span>Do primeiro “oi” ao pedido registrado</span>
                  <span className="num">{duration(data.avgTimeToOrderMs)}</span>
                </li>
              </ul>
            </article>

            <article className="panel">
              <header className="panel-head">
                <h2>Custo da IA</h2>
                <span className="num">{reais(data.ai.costBrl)}</span>
              </header>
              <ul className="kv">
                <li>
                  <span>Por conversa</span>
                  <span className="num">{reais(data.ai.perConversationBrl)}</span>
                </li>
                <li>
                  <span>Por pedido {simulated}</span>
                  <span className="num">{reais(data.ai.perOrderBrl)}</span>
                </li>
                <li>
                  <span>Em dólar</span>
                  <span className="num">{dollars(data.ai.costUsd)}</span>
                </li>
                <li>
                  <span>Tokens de entrada · saída</span>
                  <span className="num">
                    {data.ai.tokens.input.toLocaleString("pt-BR")} · {data.ai.tokens.output.toLocaleString("pt-BR")}
                  </span>
                </li>
              </ul>
              <p className="panel-note">
                Estimado pela tabela de preços da Anthropic, a {reais(data.ai.usdBrl)} por dólar. O custo por pedido divide o
                custo de todas as conversas pelos pedidos registrados.
                {data.ai.unpricedResponses > 0 && ` ${data.ai.unpricedResponses} resposta(s) de um modelo sem preço cadastrado ficaram de fora.`}
              </p>
            </article>
          </div>
        </>
      )}
    </section>
  );
}
