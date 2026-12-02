// Checks the RevGás-dependent configuration and reads each route the bot uses. Read-only.
// Usage: pnpm --filter server preflight
import { config as loadDotenv } from "dotenv";
import { loadConfig } from "../src/config.js";
import { assessConfig, assessPayments, checkAudio, checkWhatsapp, formatReport, probeRoutes } from "../src/preflight/preflight.js";
import { HttpRevgasClient } from "../src/revgas/httpClient.js";
import { RateLimiter } from "../src/revgas/rateLimiter.js";

loadDotenv({ path: new URL("../../../.env", import.meta.url), quiet: true });
const cfg = loadConfig(process.env);
const limiter = new RateLimiter(1000);
const probes = await probeRoutes(cfg, limiter);
const paymentTypes = await new HttpRevgasClient(cfg, limiter).listPaymentTypes(cfg.revgasEstablishmentId).catch(() => null);
console.log(formatReport([...assessConfig(cfg, probes), assessPayments(cfg, paymentTypes)], probes, [...(await checkWhatsapp(cfg)), ...(await checkAudio(cfg))]));
