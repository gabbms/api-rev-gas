# Formas de pagamento da RevGás, preço por cliente e custo da IA — Design

Data: 2026-12-02 · Status: aguardando revisão do usuário · Base: `main` em `e9200c6`

Três melhorias independentes, que podem ser feitas e revisadas uma de cada vez:

- **A. Formas de pagamento vindas da RevGás**, em vez da lista fixa no código.
- **B. Preço por cliente**: ligar e completar o que já existe atrás de `REVGAS_PRICE_PRIORITY`.
- **C. Custo da IA por pedido** no painel de métricas.

Regras do `CLAUDE.md` que continuam valendo em todas: nenhuma venda real (`REVGAS_WRITE_ENABLED=false`),
segredos só no `.env`, o preço só vem do `Catalog`, 1 requisição por segundo à RevGás (tudo pelo
`RateLimiter`), histórico com a IA só de inserção, textos ao cliente em português.

---

## A. Formas de pagamento vindas da RevGás

### A.1 O que existe hoje

- `revgas/types.ts`: `ALL_PAYMENT_TYPES = ["PIX", "MONEY", "CARTAO_DE_CREDITO", "CARTAO_DE_DEBITO", "VALEGAS"]`,
  `PaymentType` é a união fixa desses cinco, e `acceptedPaymentTypes(valegasEnabled)` decide quais o bot aceita.
- `orders/draft.ts`: `PAYMENT_LABELS` com o nome de cada forma em português.
- `agent/tools.ts`: o `enum` de formas de pagamento na ferramenta `montar_pedido` sai da lista aceita.
- `catalog/catalog.ts`: só vende um produto por uma forma aceita que tenha acordo.

### A.2 O que a RevGás tem (lido com a chave nova em 2026-12-02)

`GET /payment-types?establishment_id=2580` devolve 14 formas, com `payment_type`, `payment_type_description`
e `status`. Sem o filtro de estabelecimento, todas vêm `INACTIVE`; **com o filtro, 13 vêm `ACTIVE`** e só
`TRANSFERENCIA_BANCARIA` vem `INACTIVE`:

| `payment_type` | Descrição na RevGás | Acordos gerais no 2580 | Observação |
|---|---|---|---|
| `PIX` | PIX | 105 | aceita hoje |
| `MONEY` | Dinheiro | 126 | aceita hoje |
| `CARTAO_DE_CREDITO` | Cartão de Crédito | 109 | aceita hoje |
| `CARTAO_DE_DEBITO` | Cartão de Débito | 103 | aceita hoje |
| `VALEGAS` | Vale Gás | 86 | só com `REVGAS_VALEGAS_ENABLED` (cupom em `payments[].serial`) |
| `GAS_DO_POVO` | Gás do Povo | 64 | validado na maquininha da Caixa, na entrega |
| `CARTAO_OUTRO` | Cartão Outro | 93 | |
| `CARTAO_REVGAS` | Cartão RevGás | 93 | |
| `CREDISHOP` | Cartão Credishop | 58 | |
| `WALLET` | Carteira | 96 | significado a confirmar com a RevGás |
| `BANKDRAFT` | Cheque | 91 | |
| `FETLOCK` | Boleto Bancário | 90 | |
| `CREDITO_CLIENTE` | Crédito de Cliente | 94 | venda a prazo: exige checar o limite de crédito |
| `TRANSFERENCIA_BANCARIA` | Transferência Bancária | 35 | `INACTIVE` no 2580 |

### A.3 Decisão

**A RevGás diz quais formas existem e como se chamam; a revenda escolhe quais o bot oferece.** Oferecer as
13 automaticamente seria um risco: "Crédito de Cliente" deixaria qualquer pessoa comprar fiado, e "Cheque"
ou "Boleto" não fazem sentido numa entrega pedida pelo WhatsApp.

- Nova opção `REVGAS_PAYMENT_TYPES`: lista separada por vírgula, **padrão `PIX,MONEY,CARTAO_DE_CREDITO,CARTAO_DE_DEBITO`**
  (o comportamento de hoje).
- Uma forma é oferecida quando: está em `REVGAS_PAYMENT_TYPES`, está `ACTIVE` em
  `GET /payment-types?establishment_id=<estabelecimento>` e o produto tem acordo para ela (regra de hoje).
- **Bloqueadas no código, mesmo se configuradas:** `CREDITO_CLIENTE` (precisa de checagem de crédito, fora do
  escopo) e `VALEGAS` quando `REVGAS_VALEGAS_ENABLED=false`. Configurar uma delas gera aviso no preflight e ela
  é ignorada.
- **Nome mostrado ao cliente:** a `payment_type_description` da RevGás, com um ajuste de grafia para as conhecidas
  (`PIX` → "Pix"; as demais como vierem). Se a RevGás não responder, usa os nomes locais de hoje e, para uma
  forma sem nome local, o próprio código.
- `PaymentType` deixa de ser uma união fixa e passa a ser `string` validada contra a lista carregada. As formas
  que precisam de tratamento especial (`VALEGAS`) continuam com o código delas.
- A lista de `/payment-types` entra no cache do `Catalog` (mesmo TTL de 30 minutos e mesma atualização em
  segundo plano). Falhou ao atualizar: mantém a última lista. Nunca carregou: usa `REVGAS_PAYMENT_TYPES` como está.
- **A ferramenta `montar_pedido` deve ter um `enum` estável.** Ele sai da lista configurada (ordenada), não do
  que a RevGás devolver a cada atualização. Assim a definição da ferramenta só muda quando a configuração muda,
  e o raciocínio guardado não é descartado a cada 30 minutos.

### A.4 Gás do Povo (sugestão para a demonstração, não obrigatória)

Com `GAS_DO_POVO` em `REVGAS_PAYMENT_TYPES`, o bot aceita "vou pagar com o Gás do Povo". O bot **não valida**
o benefício: o entregador valida na maquininha da Caixa. O resumo deve avisar isso numa linha fixa, gerada pelo
código: "Gás do Povo: a validação é feita na entrega, com o cartão do Bolsa Família, o cartão de débito da Caixa
ou o CPF.". Fica a critério do usuário ligar.

---

## B. Preço por cliente

### B.1 O que existe hoje

Já implementado e desligado (`REVGAS_PRICE_PRIORITY=false`):

- `Catalog.list(customer)` monta o preço de cada (produto, forma) pelo acordo do cliente (`CUSTOMER`), senão
  da categoria dele (`TAG`), senão o geral (`PAYMENT_TYPE`), e guarda em `priceSources` de onde veio cada preço.
- `pricingCustomer()` só devolve um cliente quando `REVGAS_PRICE_PRIORITY` e `REVGAS_CUSTOMERS_ENABLED` estão
  ligados e o cliente foi identificado na RevGás (`buscar_cliente`).
- `listar_produtos` e `OrderService` já usam esse caminho.

### B.2 O que os dados mostram (2026-12-02)

- No 2580 há **1255 acordos**: 1206 gerais, **37 de categoria (`TAG`)** em 20 categorias e **12 de cliente
  (`CUSTOMER`)** para 10 clientes.
- `GET /deals?type=CUSTOMER` **não** traz `customer_id` nos itens. Com `customer_isnull=false`, os itens trazem
  `customer_id` e `customer_name`. Conferir se o filtro `customer_id=<id>` que `listDealsBy` usa hoje devolve só
  os acordos daquele cliente.
- **O cadastro do cliente (`/customers` e `/customers/{id}`) não traz a categoria.** O `tag_id` do schema do
  cliente vem sempre nulo, então o preço de categoria nunca é aplicado. Mas `GET /customers?tag_id=<tag>`
  funciona (devolveu 6 clientes para uma categoria).

### B.3 Decisão

1. **Índice de categorias:** em segundo plano, junto com a atualização do catálogo, para cada categoria que tem
   acordo `TAG` no estabelecimento (hoje 20), buscar `GET /customers?tag_id=<tag>` (todas as páginas) e montar
   `customerId → tagId`. Isso são cerca de 20 requisições a cada 30 minutos, todas pelo `RateLimiter`. Um cliente
   em mais de uma categoria fica **sem** categoria (não se escolhe uma ao acaso) e gera um log sem dados pessoais.
2. `pricingCustomer()` passa a pegar o `tagId` desse índice quando o perfil local não tiver.
3. Conferir com um teste de leitura (sem venda) que o filtro `customer_id` em `/deals` funciona. Se não
   funcionar, buscar com `customer_isnull=false` e filtrar no código pelo `customer_id`.
4. **Ligar para a demonstração:** `REVGAS_PRICE_PRIORITY=true` no `.env` do usuário. As vendas continuam
   simuladas, então nenhum preço chega ao ERP.
5. **Produção continua bloqueada** pela pergunta 4 do `README.md` ("a prioridade é CUSTOMER > TAG > PAYMENT_TYPE?").
   O preflight mantém o aviso enquanto ela não for respondida.
6. **Bastidores:** a linha do `montar_pedido` mostra quando algum preço veio de acordo do cliente ou da categoria
   ("preço do cliente" / "preço da categoria"). O resumo para o cliente não muda.

Não guardar no nosso banco a lista de clientes por categoria: o índice fica só em memória.

---

## C. Custo da IA por pedido

### C.1 De onde vem o custo

Cada resposta de `client.beta.messages.create` traz `usage` com `input_tokens`, `output_tokens`,
`cache_creation_input_tokens` e `cache_read_input_tokens` (os dois últimos podem vir `null`). Com
`fallbacks: "default"`, outro modelo pode responder no lugar do Opus 5.5. Nesse caso, `usage.iterations`
lista cada etapa, com `type` (`message` ou `fallback_message`), `model` e os mesmos quatro contadores. O
raciocínio (`thinking`) entra em `output_tokens`.

Preços por milhão de tokens (tabela da Anthropic de 2026-11-03, em dólar):

| Modelo | Entrada | Saída | Leitura de cache | Escrita de cache (5 min) |
|---|---|---|---|---|
| `claude-opus-5-5` | 4,00 | 20,00 | 0,20 | 5,00 |
| `claude-opus-5` | 5,00 | 25,00 | 0,50 | 6,25 |
| `claude-opus-4-8` | 5,00 | 25,00 | 0,50 | 6,25 |
| `claude-haiku-5-5` | 0,10 | 0,50 | conferir | conferir |

A escrita de cache de 5 minutos custa 1,25 vez a entrada. O projeto ainda não usa cache de prompt, então
essas colunas devem ficar perto de zero. Quem implementar deve conferir os valores na página de preços da
Anthropic antes de fechar a tabela.

### C.2 Decisão

- **Guardar o uso bruto, calcular o custo na leitura.** Tabela nova `llm_usage`: `id`, `conversation_id`,
  `created_at`, `model` (o que respondeu), `input_tokens`, `output_tokens`, `cache_creation_input_tokens`,
  `cache_read_input_tokens`, `fallback` (boolean). Uma linha por etapa de `usage.iterations` (ou uma linha com
  os totais e `response.model` quando `iterations` vier vazio).
- Gravar logo depois da chamada em `agent/agent.ts`, inclusive em resposta recusada (`refusal`), que também é
  cobrada. Falha ao gravar o uso nunca derruba a conversa: loga e segue.
- `llm_usage` é separada de `llm_turns`. O histórico com a IA continua só de inserção e sem campos novos.
- **Tabela de preços no código** (`agent/pricing.ts`), por modelo. Modelo sem preço: o custo daquela linha fica
  "sem preço" e o painel avisa ("X respostas de modelo sem preço cadastrado"). Nunca inventar preço.
- **Cotação do dólar:** opção `AI_COST_USD_BRL`, padrão `5.50`. O painel mostra em reais e em dólar e escreve
  "cotação configurada: R$ 5,50". Não buscar cotação na internet.
- O crédito de fallback (`usage.fallback_credit`) é ignorado. É uma aproximação, e o painel diz que o custo é
  estimado.

### C.3 O que o painel mostra (aba Métricas, no mesmo período das outras métricas)

| Métrica | Como se calcula |
|---|---|
| Custo da IA no período | Soma do custo de todas as linhas de `llm_usage` do período |
| Custo médio por conversa | Custo do período ÷ conversas com uso de IA no período |
| **Custo da IA por pedido** | Custo do período ÷ vendas criadas no período (inclui conversas que não viraram venda: é o custo real de conseguir um pedido) |
| Tokens no período | Entrada, saída e cache, para conferência |

Em "Ver bastidores", no fim da conversa: "Custo de IA desta conversa: R$ 0,12 (US$ 0,02)".
Com vendas simuladas, o "custo por pedido" usa as vendas simuladas, com a mesma marca "(simuladas)" das outras
métricas.

---

## Fora do escopo

- Cobrar ou checar crédito de cliente (`CREDITO_CLIENTE`).
- Cache de prompt (fica como próxima melhoria; o painel de custo vai mostrar o ganho quando entrar).
- Buscar cotação do dólar automaticamente.
- Usar os entregadores (`/deliverers`).

## O que fica com o usuário

1. Decidir quais formas de pagamento o bot oferece (`REVGAS_PAYMENT_TYPES`) e se o Gás do Povo entra.
2. Ligar `REVGAS_PRICE_PRIORITY=true` no `.env` para a demonstração.
3. Conferir a cotação em `AI_COST_USD_BRL`.
4. Perguntar à RevGás: o que é a forma "Carteira" (`WALLET`); se a prioridade CUSTOMER > TAG > geral está certa;
   e se existe um jeito de ler a categoria do cliente direto no cadastro.
