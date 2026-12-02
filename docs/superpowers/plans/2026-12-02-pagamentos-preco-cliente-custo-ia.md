# Formas de pagamento da RevGás, preço por cliente e custo da IA — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (A) o bot oferece formas de pagamento vindas da RevGás, filtradas por uma lista configurada;
(B) o preço por cliente e por categoria passa a funcionar de verdade; (C) o painel mostra quanto a IA custa por
conversa e por pedido.

**Architecture:** (A) o `RevgasClient` ganha `listPaymentTypes`, o `Catalog` guarda a lista no mesmo cache dos
preços e decide as formas oferecidas; `PaymentType` vira `string` validada. (B) o `Catalog` monta, em segundo
plano, um índice `customerId → tagId` a partir de `GET /customers?tag_id=`; `pricingCustomer` usa esse índice.
(C) o agente grava o uso de cada resposta numa tabela nova `llm_usage`; uma tabela de preços no código converte
em dólar e real; as métricas e os bastidores mostram o custo.

**Tech Stack:** o do projeto. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-02-pagamentos-preco-cliente-custo-ia-design.md` (ler antes).

**Ordem:** as três partes são independentes. Faça na ordem A → B → C, com commit por tarefa. Se o tempo
apertar, C é a mais útil para a apresentação ("quanto custa?").

**Branch:** `feat/payments-pricing-ai-cost`, a partir da `main`.

## Global Constraints

- `REVGAS_WRITE_ENABLED` continua `false`. Nada de `POST /sales`.
- Todas as chamadas à RevGás passam pelo `RateLimiter` (1 por segundo). Atualizações grandes (índice de
  categorias) rodam em segundo plano, nunca no meio de uma resposta ao cliente.
- O preço só vem do `Catalog`. Nada de preço, forma de pagamento ou custo decidido pelo prompt.
- `llm_turns` não muda (só de inserção). O uso vai para a tabela nova `llm_usage`.
- Nunca logar nome, telefone, endereço ou CPF de cliente. Os logs do índice de categorias levam só contagens.
- A definição das ferramentas da IA precisa ser estável: o `enum` de pagamento sai da configuração, não da
  resposta da RevGás.
- Segredos só no `.env`. Testes com chaves falsas.
- TDD em cada tarefa com lógica. Código e commits em inglês; textos ao cliente e ao atendente em português.

## Review Focus

1. **`CREDITO_CLIENTE` configurado** → não é oferecido e o preflight avisa. Teste na Task 1.
2. **RevGás fora do ar ao carregar as formas** → o bot continua com a lista configurada e os nomes locais. Teste na Task 1.
3. **`enum` da ferramenta estável** → duas atualizações do catálogo com respostas diferentes da RevGás não mudam `toolDefinitionsFor`. Teste na Task 2.
4. **Cliente em duas categorias** → sem preço de categoria, com log sem dados pessoais. Teste na Task 3.
5. **Resposta com fallback** → uma linha de uso por etapa, cada uma com o próprio modelo. Teste na Task 4.
6. **Modelo sem preço cadastrado** → custo "sem preço", nunca zero nem inventado. Teste na Task 5.

---

### Task 1: Formas de pagamento da RevGás no catálogo

**Files:** `apps/server/src/revgas/types.ts`, `revgas/httpClient.ts`, `revgas/fakeClient.ts`, `catalog/catalog.ts`,
`config.ts`, `preflight/preflight.ts`, `.env.example`
**Test:** `test/revgas/httpClient.test.ts`, `test/revgas/fakeClient.test.ts`, `test/catalog/catalog.test.ts`,
`test/config.test.ts`, `test/preflight/preflight.test.ts`

- `RevgasClient.listPaymentTypes(establishmentId)`: `GET /payment-types?establishment_id=<id>` (todas as páginas),
  schema Zod com `payment_type: string`, `payment_type_description: string`, `status: string` (tolerar outros campos).
- Config: `REVGAS_PAYMENT_TYPES` (lista separada por vírgula, maiúsculas, padrão
  `PIX,MONEY,CARTAO_DE_CREDITO,CARTAO_DE_DEBITO`). `cfg.revgasPaymentTypes: string[]`, ordenada e sem repetidos.
- `PaymentType` passa a ser `string`. Manter constantes para as formas com regra própria (`VALEGAS`,
  `CREDITO_CLIENTE`). `BLOCKED_PAYMENT_TYPES = ["CREDITO_CLIENTE"]`; `VALEGAS` só com `revgasValegasEnabled`.
- `Catalog`: no mesmo carregamento dos produtos e acordos, carrega `/payment-types`. Formas oferecidas =
  configuradas − bloqueadas ∩ `ACTIVE` na RevGás. Se `/payment-types` falhar: última lista boa; se nunca carregou,
  as configuradas − bloqueadas, sem checar status. Expõe `catalog.paymentLabel(type)`: descrição da RevGás,
  `PIX` → "Pix", senão os nomes locais de hoje, senão o próprio código.
- Preflight: linha `REVGAS_PAYMENT_TYPES` com as formas oferecidas; aviso para forma bloqueada, forma `INACTIVE`
  na RevGás e forma sem nenhum acordo no estabelecimento.

- [x] **Step 1: Testes que falham** — config: padrão, lista customizada, valores normalizados. Catálogo: forma
  configurada e `ACTIVE` com acordo é oferecida; `INACTIVE` não; **Review Focus 1:** `CREDITO_CLIENTE` não; `VALEGAS`
  só com o flag; **Review Focus 2:** `/payment-types` com erro usa a lista configurada e os nomes locais; nome vem da
  descrição da RevGás. Preflight: avisos acima.
- [x] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS e `tsc` limpo (a troca de `PaymentType` para
  `string` vai apontar todos os lugares a ajustar).
- [x] **Step 5:** Commit `feat: load payment types from RevGás and filter them by configuration`.

---

### Task 2: Formas de pagamento no bot (ferramentas, resumo e venda)

**Files:** `agent/tools.ts`, `orders/draft.ts`, `orders/orderService.ts`, `conversations/trace.ts` (se mostrar forma)
**Test:** `test/agent/agent.test.ts`, `test/orders/draft.test.ts`, `test/orders/orderService.test.ts`

- `toolDefinitionsFor(cfg)`: o `enum` de `payments[].type` sai de `cfg.revgasPaymentTypes` − bloqueadas (e `VALEGAS`
  conforme o flag), **ordenado**. Não depende do que a RevGás devolveu.
- `montar_pedido` com uma forma do `enum` que o catálogo não oferece agora (ficou `INACTIVE` ou sem acordo para o
  produto) responde com o erro de hoje ("não pode ser pago com ..."), usando o nome do catálogo.
- `listar_produtos` e o resumo usam `catalog.paymentLabel`.
- `PAYMENT_LABELS` vira só o fallback local.
- Se `GAS_DO_POVO` estiver no pedido, o resumo gerado pelo código ganha a linha fixa da spec (A.4).
- A venda (`SalePayload.payments[].payment_type`) leva o código como veio da RevGás.

- [x] **Step 1: Testes que falham** — **Review Focus 3:** `toolDefinitionsFor` é igual antes e depois de o catálogo
  carregar respostas diferentes da RevGás; forma configurada sem acordo para o produto é recusada com o nome certo;
  resumo com `GAS_DO_POVO` tem a linha fixa; resumo e `listar_produtos` usam o nome da RevGás; venda simulada
  grava o código certo.
- [x] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [x] **Step 5:** Commit `feat: offer and summarize the configured RevGás payment types`.

---

### Task 3: Preço por categoria (índice de clientes por categoria)

**Files:** `catalog/catalog.ts` (ou `catalog/tagIndex.ts` novo), `revgas/httpClient.ts`, `revgas/fakeClient.ts`,
`customers/customerProfiles.ts`, `conversations/trace.ts`, `preflight/preflight.ts`
**Test:** `test/catalog/catalog.test.ts`, `test/customers/customerProfiles.test.ts` (novo), `test/conversations/trace.test.ts`

- `RevgasClient.listCustomerIdsByTag(tagId)`: `GET /customers?tag_id=<id>` (todas as páginas). Devolve **só os ids**
  (o schema descarta o resto).
- Índice `customerId → tagId`: só quando `revgasPricePriority && revgasCustomersEnabled`. Montado em segundo
  plano na atualização do catálogo, para as categorias que têm acordo `TAG` no estabelecimento
  (`listDealsBy` / acordos com `tag_isnull=false`). Cliente em duas ou mais categorias: fica fora do índice e gera
  `console.info("[catálogo] N cliente(s) em mais de uma categoria; preço de categoria ignorado")`. Falha ao montar:
  mantém o índice anterior.
- `pricingCustomer()`: `tagId` do perfil local, senão do índice.
- Conferir com um teste da `HttpRevgasClient` (fetch falso, formato real da spec B.2) que os acordos de cliente são
  buscados de forma que tragam só os daquele cliente. Antes, rodar **uma** leitura real (GET, sem dados pessoais
  no terminal) para confirmar se `GET /deals?customer_id=<id>` filtra. Se não filtrar, usar
  `customer_isnull=false` e filtrar no código pelo `customer_id`. Registrar o resultado em `docs/revgas-api.md`.
- Bastidores: a linha do `montar_pedido` acrescenta "(preço do cliente)" ou "(preço da categoria)" quando algum
  `priceSources` for `CUSTOMER` ou `TAG`.

- [x] **Step 1: Testes que falham** — cliente numa categoria com acordo `TAG` paga o preço da categoria; cliente
  com acordo próprio paga o dele (prioridade sobre a categoria); **Review Focus 4:** cliente em duas categorias paga o
  geral e o log não tem id nem nome; flag desligado não monta o índice nem chama `/customers?tag_id=`; bastidores
  mostram a origem do preço.
- [x] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [x] **Step 5:** Commit `feat: apply customer category prices using a tag index`.

---

### Task 4: Gravar o uso da IA

**Files:** `db/schema.ts`, migração nova, `agent/agent.ts`, `agent/usage.ts` (novo), `demo/` (o `demo:reset`)
**Test:** `test/agent/agent.test.ts`, `test/agent/usage.test.ts` (novo), `test/db/schema.test.ts`

- Tabela `llm_usage`: `id bigserial pk`, `conversation_id uuid not null references conversations`,
  `created_at timestamptz not null default now()`, `model text not null`, `input_tokens int not null`,
  `output_tokens int not null`, `cache_creation_input_tokens int not null default 0`,
  `cache_read_input_tokens int not null default 0`, `fallback boolean not null default false`. Índice
  `(conversation_id)` e `(created_at)`.
- `usageRows(response)`: com `usage.iterations` não vazio, uma linha por etapa do tipo `message` ou
  `fallback_message` (`fallback = type === "fallback_message"`; modelo da etapa, ou `response.model` quando vier
  `null`). Sem `iterations`: uma linha com os totais e `response.model`. `null` vira 0.
- `agent.ts`: grava depois de cada `messages.create`, **inclusive** quando `stop_reason === "refusal"`. Erro ao
  gravar: `console.warn` sem conteúdo e segue.
- `demo:reset` apaga `llm_usage` junto com as conversas.

- [x] **Step 1: Testes que falham** — `usageRows` sem `iterations`; **Review Focus 5:** com `message` + `fallback_message`
  gera duas linhas com os modelos certos; `null` vira 0; o agente grava uma linha por chamada (inclusive recusa);
  falha ao gravar não derruba o turno; `demo:reset` limpa a tabela.
- [x] **Step 2:** FAIL. **Step 3:** implementar e gerar a migração. **Step 4:** PASS.
- [x] **Step 5:** Commit `feat: record Claude token usage per response`.

---

### Task 5: Custo da IA nas métricas e nos bastidores

**Files:** `agent/pricing.ts` (novo), `config.ts`, `metrics/metrics.ts`, `packages/shared` (schema das métricas),
`apps/web/src/MetricsPane.tsx`, bastidores (`conversations/trace.ts` e a tela), `.env.example`, `README.md`
**Test:** `test/agent/pricing.test.ts` (novo), `test/metrics/metrics.test.ts`, `test/conversations/trace.test.ts`, `test/config.test.ts`

- `pricing.ts`: tabela da spec (C.1), em dólar por milhão de tokens, por modelo. **Conferir os valores na página de
  preços da Anthropic** antes de fechar (a skill `claude-api` aponta onde). `costUsd(row)` devolve número ou `null`
  (modelo sem preço).
- Config `AI_COST_USD_BRL` (número positivo, padrão `5.50`).
- Métricas do período: `aiCostUsd`, `aiCostBrl`, `aiCostPerConversationBrl`, `aiCostPerOrderBrl` (custo ÷ vendas
  criadas; `null` sem vendas), `aiTokens { input, output, cacheRead, cacheWrite }`, `aiUnpricedResponses`.
- Painel (aba Métricas): cartões "Custo da IA", "Custo por conversa" e "Custo da IA por pedido", com o valor em reais,
  o valor em dólar menor embaixo e a nota "estimado; cotação configurada: R$ X". Com `aiUnpricedResponses > 0`:
  aviso "N respostas de um modelo sem preço cadastrado".
- Bastidores: rodapé "Custo de IA desta conversa: R$ 0,00 (US$ 0,00)".

- [x] **Step 1: Testes que falham** — custo de uma linha do Opus 5.5 com os quatro contadores; **Review Focus 6:**
  modelo desconhecido dá `null` e entra em `aiUnpricedResponses`; custo por pedido com e sem vendas; conversão em
  reais com a cotação configurada; config rejeita cotação inválida; rodapé dos bastidores.
- [x] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS. `pnpm -r test` e `pnpm -r exec tsc --noEmit` limpos.
- [x] **Step 5:** Commit `feat: show estimated AI cost per conversation and per order`.

---

### Task 6: Documentação e teste ponta a ponta (com o usuário)

- [x] **Step 1:** `README.md` (variáveis novas e o que cada uma faz), `docs/revgas-api.md` (formas de pagamento,
  categorias, resultado do teste do filtro `customer_id`), `CLAUDE.md` local (a lista de formas deixou de ser fixa).
- [ ] **Step 2:** Usuário escolhe `REVGAS_PAYMENT_TYPES` e liga `REVGAS_PRICE_PRIORITY=true` no `.env`.
- [x] **Step 3:** `pnpm --filter server preflight`: formas oferecidas, avisos esperados.
- [ ] **Step 4:** No chat simulado ou pelo WhatsApp: pedir com uma forma nova (ex.: Gás do Povo, se ligado) e ver o
  nome certo no resumo; pedir com uma forma não oferecida e ver a recusa.
- [x] **Step 5:** Abrir a aba Métricas depois de algumas conversas: custo total, por conversa e por pedido, em reais.
- [x] **Step 6:** Anotar no plano o que foi visto (custo médio real por pedido, para a resposta "quanto custa?" da
  apresentação).

**Notas da execução (2026-12-02):**
- Feito nesta sessão, não no VS Code. Tasks 1 a 5 com teste antes do código, um commit por tarefa; 454 testes passando.
- `GET /deals?customer_id=` e `?tag_id=` filtram certo (leitura real, só contagens). Registrado em `docs/revgas-api.md`.
- A RevGás pode devolver a descrição igual ao código (ex.: `MONEY`); nesse caso o nome local é usado. Teste incluído.
- Preços conferidos na página da Anthropic: iguais à spec; Haiku 5.5 custa 5x acima de 100 mil tokens de prompt (tratado em `pricing.ts`).
- Uma pergunta ao bot pelo chat simulado ("quanto custa o botijão de 13 kg?"): 8.613 tokens de entrada e 211 de saída,
  US$ 0,0387 (R$ 0,21 a R$ 5,50). O painel e o rodapé dos bastidores mostraram esses valores.
- Steps 2 e 4 ficam com o usuário: escolher `REVGAS_PAYMENT_TYPES`, ligar `REVGAS_PRICE_PRIORITY=true` e testar um pedido.
