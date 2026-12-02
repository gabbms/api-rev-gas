import { aiCostSchema, traceItemSchema, type AiCost, type ConversationSummary, type HistoryItem, type TraceItem } from "@revgas/shared";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { MessageText, ago, time, waited } from "./MessageText";
import { dollars, reais } from "./MetricsPane";
import { connection, formatPhone } from "./ws";

const AUTHOR_LABEL: Record<string, string> = { customer: "Cliente", bot: "Bot", attendant: "Atendente", system: "Sistema" };
const CHANNEL_LABEL = { whatsapp: "WhatsApp", simulated: "Simulado" } as const;

type Filter = "all" | "human" | "bot";

/** Re-renders every 30 s so "há 6 min" and the waiting times stay true. */
function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

const nameOf = (c: ConversationSummary) => c.customerName ?? formatPhone(c.phone);

function preview(c: ConversationSummary): string {
  if (!c.lastMessageText) return "Sem mensagens ainda";
  const who = c.lastMessageAuthor === "customer" ? "" : `${AUTHOR_LABEL[c.lastMessageAuthor ?? ""] ?? "Bot"}: `;
  return `${who}${c.lastMessageText.replace(/\s+/g, " ")}`;
}

export function AttendantPane({
  conversations,
  version,
  rail,
}: {
  conversations: ConversationSummary[];
  version: number;
  /** The simulated customer, shown beside the conversation on wide screens. */
  rail: ReactNode;
}) {
  const now = useNow();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"messages" | "trace">("messages");
  const [showRail, setShowRail] = useState(true);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [aiCost, setAiCost] = useState<AiCost | null>(null);
  const [reply, setReply] = useState("");
  const selected = conversations.find((c) => c.id === selectedId) ?? null;

  const waiting = conversations
    .filter((c) => c.mode === "human")
    .sort((a, b) => (a.handoffAt ?? a.lastMessageAt).localeCompare(b.handoffAt ?? b.lastMessageAt));
  const oldest = waiting[0];
  const counts = { all: conversations.length, human: waiting.length, bot: conversations.length - waiting.length };
  // Waiting conversations first, the oldest wait on top; then the rest by their last message.
  const rows = [...waiting, ...conversations.filter((c) => c.mode !== "human")].filter((c) => filter === "all" || c.mode === filter);

  // Every change on the server bumps `version`; refetch the open conversation and its AI steps.
  useEffect(() => {
    if (!selectedId) return;
    let alive = true;
    void fetch(`/conversations/${selectedId}/messages`)
      .then((r) => r.json() as Promise<{ items: HistoryItem[] }>)
      .then((body) => alive && setHistory(body.items));
    void fetch(`/conversations/${selectedId}/trace`)
      .then((r) => r.json() as Promise<{ items: unknown[]; aiCost?: unknown }>)
      .then((body) => {
        if (!alive) return;
        setTrace(body.items.map((i) => traceItemSchema.parse(i)));
        const cost = aiCostSchema.safeParse(body.aiCost);
        setAiCost(cost.success ? cost.data : null);
      });
    return () => {
      alive = false;
    };
  }, [selectedId, version]);

  // On a wide screen the conversation pane is never an empty frame: open the first row
  // (the oldest wait, when someone waits). On a phone the list comes first.
  const first = rows[0]?.id;
  useEffect(() => {
    if (selectedId || !first) return;
    if (window.matchMedia("(min-width: 900px)").matches) setSelectedId(first);
  }, [selectedId, first]);

  function open(id: string) {
    setSelectedId(id);
    setReply("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = reply.trim();
    if (!text || !selected) return;
    if (connection.send({ type: "attendant_reply", conversationId: selected.id, text })) setReply("");
  }

  const finding =
    waiting.length === 0
      ? `${counts.all} conversa${counts.all === 1 ? "" : "s"} com o bot. Ninguém aguardando atendente.`
      : `${waiting.length} aguardando atendente · a mais antiga há ${waited(oldest!.handoffAt ?? oldest!.lastMessageAt, now)}`;

  return (
    <section className={`desk${showRail ? " with-rail" : ""}${selected ? " has-open" : ""}`} aria-labelledby="desk-title">
      <header className="title-row">
        <div>
          <h1 id="desk-title">Atendimento</h1>
          <p className={`finding${waiting.length ? " urgent" : ""}`}>{finding}</p>
        </div>
        <div className="title-actions">
          {oldest && oldest.id !== selectedId && (
            <button className="btn primary" onClick={() => open(oldest.id)}>
              Atender a mais antiga
            </button>
          )}
          <button className="btn wide-only" aria-pressed={showRail} onClick={() => setShowRail((v) => !v)}>
            {showRail ? "Ocultar cliente simulado" : "Mostrar cliente simulado"}
          </button>
        </div>
      </header>

      <div className="desk-grid">
        <div className="queue" aria-label="Conversas">
          <div className="tabs" role="tablist" aria-label="Filtrar conversas">
            {(
              [
                ["all", "Todas"],
                ["human", "Aguardando"],
                ["bot", "Com o bot"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={filter === id} onClick={() => setFilter(id)}>
                {label} <span className="num">{counts[id]}</span>
              </button>
            ))}
          </div>
          <ul className="rows">
            {rows.length === 0 && (
              <li className="empty-row">
                {conversations.length === 0
                  ? "As conversas aparecem aqui quando um cliente escrever."
                  : filter === "human"
                    ? "Ninguém aguardando atendente agora."
                    : "Nenhuma conversa com o bot agora."}
              </li>
            )}
            {rows.map((c) => (
              <li key={c.id}>
                <button className="row" aria-current={c.id === selectedId ? "true" : undefined} onClick={() => open(c.id)}>
                  <span className="row-line">
                    <span className={`row-name${c.mode === "human" ? " strong" : ""}`}>{nameOf(c)}</span>
                    {c.mode === "human" ? (
                      <span className="pill warning">Aguardando · {waited(c.handoffAt ?? c.lastMessageAt, now)}</span>
                    ) : (
                      <span className="row-time">{ago(c.lastMessageAt, now)}</span>
                    )}
                  </span>
                  <span className="row-line sub">
                    <span className="row-preview">{c.mode === "human" && c.handoffReason ? c.handoffReason : preview(c)}</span>
                    <span className="row-channel">{CHANNEL_LABEL[c.channel]}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="convo">
          {!selected ? (
            <div className="convo-empty">
              <p>Escolha uma conversa na lista para ver as mensagens e o que a IA fez.</p>
              {oldest && (
                <button className="btn primary" onClick={() => open(oldest.id)}>
                  Atender {nameOf(oldest)}
                </button>
              )}
            </div>
          ) : (
            <>
              <header className="convo-head">
                <button className="btn back phone-only" onClick={() => setSelectedId(null)}>
                  Voltar
                </button>
                <div className="convo-who">
                  <h2>{nameOf(selected)}</h2>
                  <p>
                    {selected.customerName ? `${formatPhone(selected.phone)} · ` : ""}
                    {CHANNEL_LABEL[selected.channel]} ·{" "}
                    {selected.mode === "human"
                      ? `aguardando atendente há ${waited(selected.handoffAt ?? selected.lastMessageAt, now)}`
                      : "o bot está atendendo"}
                    {aiCost && ` · custo de IA ${reais(aiCost.brl)}`}
                  </p>
                </div>
                <div className="convo-actions">
                  <div className="segmented" role="tablist" aria-label="O que mostrar">
                    <button role="tab" aria-selected={view === "messages"} onClick={() => setView("messages")}>
                      Mensagens
                    </button>
                    <button role="tab" aria-selected={view === "trace"} onClick={() => setView("trace")}>
                      Bastidores
                    </button>
                  </div>
                  {selected.mode === "human" && (
                    <button className="btn" onClick={() => connection.send({ type: "return_to_bot", conversationId: selected.id })}>
                      Devolver ao bot
                    </button>
                  )}
                </div>
              </header>

              {selected.mode === "human" && selected.handoffReason && (
                <p className="handoff">
                  <strong>Motivo da passagem:</strong> {selected.handoffReason}
                </p>
              )}

              {view === "messages" ? (
                <ol className="transcript" aria-label="Mensagens">
                  {history.map((m, i) => (
                    <li key={i} className={`msg ${m.author === "customer" ? "in" : "out"} by-${m.author}`}>
                      {m.author !== "customer" && <span className="msg-who">{AUTHOR_LABEL[m.author] ?? m.author}</span>}
                      <span className="msg-text">
                        <MessageText text={m.text} />
                      </span>
                      <span className="msg-meta">
                        {time(m.createdAt)}
                        {m.deliveryStatus === "failed" && <span className="undelivered"> · não entregue</span>}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <ol className="steps" aria-label="Bastidores da IA">
                  {trace.map((item, i) =>
                    item.kind === "message" ? (
                      <li key={i} className={`step said by-${item.author}`}>
                        <span className="step-who">{AUTHOR_LABEL[item.author] ?? item.author}</span>
                        <span className="step-text">
                          <MessageText text={item.text} />
                        </span>
                        <time>{time(item.at)}</time>
                      </li>
                    ) : (
                      <li key={i} className={`step tool${item.isError ? " failed" : ""}`}>
                        <span className="step-who">IA</span>
                        <span className="step-text">
                          <span className="tool-name">{item.name}</span> {item.summary}
                        </span>
                        <time>{time(item.at)}</time>
                      </li>
                    ),
                  )}
                  {aiCost && (
                    <li className="step cost">
                      Custo de IA desta conversa: {reais(aiCost.brl)} ({dollars(aiCost.usd)}), estimado.
                      {aiCost.unpricedResponses > 0 && ` ${aiCost.unpricedResponses} resposta(s) sem preço cadastrado.`}
                    </li>
                  )}
                </ol>
              )}

              {selected.mode === "human" && (
                <form className="composer" onSubmit={submit}>
                  <input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder={`Responder a ${nameOf(selected)} como atendente`}
                    aria-label="Resposta do atendente"
                  />
                  <button type="submit" className="btn primary" disabled={!reply.trim()}>
                    Responder
                  </button>
                </form>
              )}
            </>
          )}
        </div>

        {showRail && <div className="rail wide-only">{rail}</div>}
      </div>
    </section>
  );
}
