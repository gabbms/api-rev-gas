import type { ConversationSummary } from "@revgas/shared";
import { useEffect, useState } from "react";
import { AttendantPane } from "./AttendantPane";
import { ChatPane } from "./ChatPane";
import { MetricsPane } from "./MetricsPane";
import { useOnline, useServerMessages } from "./ws";

type View = "desk" | "metrics" | "customer";

/** The product's mark: a 13 kg cylinder (P13) drawn in the accent. */
function Mark() {
  return (
    <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="2.5" width="6" height="3" rx="1" />
      <rect x="5" y="5.5" width="14" height="16" rx="5" />
      <rect x="7" y="12" width="10" height="1.6" rx="0.8" className="mark-band" />
    </svg>
  );
}

export function App() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [version, setVersion] = useState(0);
  const [view, setView] = useState<View>("desk");
  const [writeEnabled, setWriteEnabled] = useState<boolean | null>(null);
  const online = useOnline();

  useEffect(() => {
    void fetch("/health")
      .then((r) => r.json() as Promise<{ revgasWriteEnabled: boolean }>)
      .then((h) => setWriteEnabled(h.revgasWriteEnabled))
      .catch(() => setWriteEnabled(null));
  }, [online]);

  useServerMessages((msg) => {
    if (msg.type === "conversations") {
      setConversations(msg.items);
      setVersion((v) => v + 1);
    } else if (msg.type === "message") {
      setVersion((v) => v + 1);
    }
  });

  const waiting = conversations.filter((c) => c.mode === "human").length;
  const nav: { id: View; label: string; count?: number; narrowOnly?: boolean }[] = [
    { id: "desk", label: "Atendimento", count: waiting || undefined },
    { id: "metrics", label: "Métricas" },
    { id: "customer", label: "Cliente simulado", narrowOnly: true },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Mark />
          <div>
            <strong>Atendimento IA</strong>
            <span>RevGás · revenda de gás</span>
          </div>
        </div>
        <nav className="nav" aria-label="Telas">
          {nav.map((item) => (
            <button
              key={item.id}
              className={`nav-item${item.narrowOnly ? " narrow-only" : ""}`}
              aria-current={view === item.id ? "page" : undefined}
              onClick={() => setView(item.id)}
            >
              <span>{item.label}</span>
              {item.count !== undefined && (
                <span className="nav-count" aria-label={`${item.count} aguardando atendente`}>
                  {item.count}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          {writeEnabled === false && (
            <p className="notice" role="status">
              <strong>Modo de teste</strong> <span>As vendas são simuladas e não vão à RevGás.</span>
            </p>
          )}
          {writeEnabled === true && (
            <p className="notice danger" role="status">
              <strong>Vendas reais ligadas</strong> <span>Um pedido confirmado é criado na RevGás.</span>
            </p>
          )}
          <p className={`conn ${online ? "on" : "off"}`} role="status">
            <span className="dot" aria-hidden="true" />
            {online ? "Conectado ao servidor" : "Sem conexão · tentando reconectar"}
          </p>
        </div>
      </aside>

      <main className="sheet">
        {view === "metrics" ? (
          <MetricsPane version={version} />
        ) : view === "customer" ? (
          <div className="customer-view">
            <h1 className="sr-title">Cliente simulado</h1>
            <ChatPane conversations={conversations} />
          </div>
        ) : (
          <AttendantPane conversations={conversations} version={version} rail={<ChatPane conversations={conversations} />} />
        )}
      </main>
    </div>
  );
}
