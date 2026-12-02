import Anthropic from "@anthropic-ai/sdk";
import { config as loadDotenv } from "dotenv";
import { Catalog } from "./catalog/catalog.js";
import { createOutgoingRouter } from "./channels/router.js";
import { createOpenAICompatibleTranscriber } from "./audio/transcriber.js";
import { createAudioToInbound } from "./channels/waha/audio.js";
import { createWahaLidResolver, createWahaMediaDownloader, createWahaSender } from "./channels/waha/client.js";
import { buildWahaWebhookServer } from "./channels/waha/server.js";
import { loadConfig } from "./config.js";
import { ConversationService } from "./conversations/conversationService.js";
import { createDb } from "./db/client.js";
import { Hub, buildServer } from "./http/server.js";
import { OrderService } from "./orders/orderService.js";
import { createRevgasClient } from "./revgas/httpClient.js";
import { acceptedPaymentTypes } from "./revgas/types.js";
import { customerTagIndexFor } from "./catalog/tagIndex.js";

loadDotenv({ path: new URL("../../../.env", import.meta.url), quiet: true });
const cfg = loadConfig(process.env);

const { db, close } = createDb(cfg.databaseUrl);
const revgas = createRevgasClient(cfg, db);
// C2: prices come from RevGás deals (/deals), cached; warmed up now so the first customer doesn't wait.
// TAG prices: which category each RevGás customer is in (only with REVGAS_PRICE_PRIORITY).
const tagIndex = customerTagIndexFor(cfg, revgas);
const catalog = new Catalog(revgas, cfg.revgasEstablishmentId, {
  tagIndex,
  productIds: cfg.revgasProductIds,
  acceptedPayments: acceptedPaymentTypes(cfg.revgasPaymentTypes, cfg.revgasValegasEnabled),
});
void catalog
  .list()
  .then((items) => {
    console.info(`[catálogo] ${items.length} produtos com preço (acordos) carregados`);
    // After the first load, so the first customer is not waiting behind the index requests.
    if (tagIndex) void tagIndex.refresh();
  })
  .catch((e: unknown) => console.error("[catálogo] falha ao carregar produtos/acordos:", e instanceof Error ? e.message : e));
const orders = new OrderService(db, catalog, revgas, cfg);
// A draft left in 'sending' by a crash would block that phone forever: settle it before serving.
// Limit zero: a single server, so nothing can be mid-sale while it starts.
await orders.recoverInterruptedSales();
const anthropic = new Anthropic({ apiKey: cfg.anthropicApiKey });

const hub = new Hub();
// WhatsApp (WAHA) only when WHATSAPP_PROVIDER=waha; loadConfig already required its secrets.
const waha =
  cfg.whatsappProvider === "waha"
    ? { baseUrl: cfg.wahaUrl, apiKey: cfg.wahaApiKey!, session: cfg.wahaSession }
    : null;
const conversations = new ConversationService(
  { anthropic, orders, catalog, revgas, db, cfg },
  createOutgoingRouter({ db, hub, whatsapp: waha ? createWahaSender(waha) : null }),
  (id) => hub.changed(id),
);
hub.attach(conversations);

const app = await buildServer({ cfg, conversations, hub, db, logger: true });
app.addHook("onClose", async () => close());

await app.listen({ port: cfg.port, host: "127.0.0.1" });
console.info(
  cfg.revgasWriteEnabled
    ? "[revgas] ATENÇÃO: escrita LIGADA — vendas serão criadas na RevGás"
    : "[revgas] escrita desligada: vendas são simuladas",
);

// Voice notes: downloaded from WAHA and transcribed only with AUDIO_TRANSCRIPTION=groq (the audio goes to Groq).
const toInbound = waha
  ? createAudioToInbound({
      download: createWahaMediaDownloader({ baseUrl: waha.baseUrl, apiKey: waha.apiKey, maxBytes: cfg.audioMaxBytes }),
      transcriber:
        cfg.audioTranscription === "groq"
          ? createOpenAICompatibleTranscriber({ apiKey: cfg.groqApiKey!, url: cfg.transcribeUrl, model: cfg.transcribeModel })
          : null,
    })
  : null;

// The webhook has its own server and port, with only POST /webhooks/waha; the panel never sees WAHA traffic.
const webhook =
  waha && toInbound
    ? buildWahaWebhookServer({
        cfg,
        db,
        resolveLid: createWahaLidResolver(waha),
        // Runs inside the sender's queue, so a slow transcription keeps the order of that sender's messages.
        onInbound: async (m, receivedAt) => {
          const { kind, text } = await toInbound(m);
          await conversations.handleInbound({ channel: "whatsapp", address: m.from, rawPhone: m.from, text, kind, receivedAt });
        },
      })
    : null;
if (webhook) {
  await webhook.listen({ port: cfg.whatsappWebhookPort, host: "127.0.0.1" });
  console.warn("[whatsapp] aviso: WhatsApp não oficial (WAHA), só para demonstração; o número pode ser banido");
  console.info(
    `[whatsapp] webhook em http://127.0.0.1:${cfg.whatsappWebhookPort}/webhooks/waha` +
      (cfg.whatsappAllowedNumbers ? ` (só ${cfg.whatsappAllowedNumbers.length} número(s) permitidos)` : " (qualquer número)"),
  );
  console.info(
    cfg.audioTranscription === "groq"
      ? `[áudio] transcrição ligada (${cfg.transcribeModel}); o áudio do cliente é enviado à Groq`
      : "[áudio] transcrição desligada: áudios recebem \"entendo só texto\"",
  );
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void Promise.all([app.close(), webhook?.close()]).then(() => process.exit(0)));
}
