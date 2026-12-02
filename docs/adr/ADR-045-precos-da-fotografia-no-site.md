# ADR-045 — Preços da fotografia no site público

**Estado:** aceite (02/12/2026). Pedido do responsável a 02/12: «aqui estão os preços actualizados, quero que
os integres no site». Valores e respostas dele no mesmo dia (§2).
**Substitui:** [ADR-029](ADR-029-site-publico-sp1.md) §2.6, na parte «Sem invenções: sem preços». Passa a ser:
sem preços inventados; os preços que o responsável deu aparecem na página e no JSON-LD. O resto do ADR-029
mantém-se.
**Relacionado:** [proposta do site](../roadmap/site-publico-proposta.md) D5 (preços no site, decidida por delegação
a 24/11; faltavam os valores), [ADR-032](ADR-032-pedido-de-orcamento.md) (pedido de orçamento).
**Nota sobre o número:** o 044 é o dos contactos da empresa, no PR n.º 14, ainda por juntar.

## 1. Contexto

- A página de Fotografia tinha três pacotes do site antigo (Meia Jornada, Jornada Completa, Casamento Premium),
  todos com «A Negociar». A D5 da proposta do site já tinha decidido mostrar preços, em `amountMinor`, com o
  texto formatado a partir do valor. Faltavam os valores, que só o responsável pode dar.
- A 02/12 o responsável enviou cinco imagens com a tabela nova: fotografia de estúdio (três pacotes) e
  fotografia de eventos (duas versões da tabela, com valores diferentes).
- Os outros serviços (vídeo, design, edição) não têm valores: ficam como estão.

## 2. O que o responsável decidiu (02/12)

| Pergunta | Resposta |
|---|---|
| Qual das duas tabelas de eventos vale | A de 120.000 / 180.000 / 250.000 Kz, com entrega em link |
| Os valores incluem IVA | «sem iva» |
| O que fazer aos três pacotes antigos sem preço | Substituir pelos novos |

**Estúdio** (taxa de urgência: Kz 3.000):

| Pacote | Ensaio | Fotos | Sessão | Edição | Formatos | Entrega | Preço |
|---|---|---|---|---|---|---|---|
| Mini | normal | 1 | 15 minutos | profissional | Instagram, Facebook e WhatsApp | 3 dias | Kz 4.000 |
| Essencial | normal | 4 | 35 minutos | profissional | Instagram, Facebook e WhatsApp | 48 horas | Kz 14.500 |
| Premium | corporativo | 4 | 1 hora | premium | redes sociais, LinkedIn e impressão | 24 horas | Kz 25.000 |

Todos com retoque de pele avançado e entrega em 3 formatos.

**Eventos** (casamento, pedidos, aniversários):

| Pacote | Fotografias editadas | Entrega | Inclui | Preço |
|---|---|---|---|---|
| Mini | 100 | digital, em link | | Kz 120.000 |
| Essencial | 150 | digital, em link | Quadro A3 | Kz 180.000 |
| Premium | 200 | digital, em link | Quadro A2 | Kz 250.000 |

Extras dos eventos: vídeo a partir de Kz 90.000; álbum digital de 20 páginas a Kz 80.000 e de 30 páginas a
Kz 110.000.

## 3. Decisão

- **D1. Os preços são conteúdo, não a tabela de preços das reservas.** Vivem em `src/domain/content/services.ts`.
  O que se cobra continua a ser calculado no servidor a partir da `PriceList` (CLAUDE.md, regra 2), que chega
  com as reservas. Esta entrega não cria tabelas, rotas nem pagamentos.
- **D2. O valor guarda-se em `amountMinor` (BigInt, cêntimos de kwanza) com a moeda** (`Price`, em `types.ts`), e
  todo o texto com preço sai dele por `priceText` (`src/domain/content/prices.ts`): «Kz 120.000», «Desde
  Kz 90.000». Nenhum preço é escrito à mão numa frase, incluindo a taxa de urgência na pergunta sobre prazos.
- **D3. Dois blocos de pacotes na página de Fotografia**: «Fotografia de Estúdio» e «Fotografia de Eventos»
  (`packages` e `morePackages`). Os três pacotes antigos saem. Cada bloco pode ter extras com preço e notas.
- **D4. IVA.** `PRICES_INCLUDE_VAT = false` e a nota «Valores sem IVA.» por baixo de cada bloco com preços. A
  validação do conteúdo recusa um bloco com preços sem nota. Muda a D5 da proposta do site, que previa «IVA
  incluído»: vale a resposta do responsável de 02/12.
- **D5. O pedido de orçamento leva o nome do bloco e do pacote, sem o valor**: «Estúdio Mini», «Eventos
  Premium». Os dois blocos têm pacotes com o mesmo nome, e a equipa tem de saber qual foi pedido. O valor não vai
  no endereço nem na mensagem do WhatsApp: quem lê o pedido tira-o do conteúdo pelo nome, e não de um endereço
  que qualquer pessoa pode escrever. Muda a D5 da proposta do site, que previa levar «o valor de referência».
- **D6. JSON-LD.** O `Service` da fotografia ganha uma `Offer` por pacote com preço: `price` e `priceCurrency`
  (AOA), e `priceSpecification` com `valueAddedTaxIncluded: false`. Os serviços sem preço não têm `offers`.
  Continuam proibidos `aggregateRating`, `review` e `priceRange`.
- **D7. Os outros serviços ficam «A Negociar»** até o responsável dar valores. Um pacote sem preço mostra o
  texto do bloco, como antes.

## 4. O que muda no texto da página

- Pergunta «Em quanto tempo recebo as fotos editadas?»: passa a dizer os prazos do estúdio (3 dias, 48 horas,
  24 horas) e a taxa de urgência de Kz 3.000. A parte dos eventos fica como estava (5 dias úteis; expressa em
  48h com custo adicional), porque as imagens não dizem o prazo dos eventos. **Por confirmar com o responsável.**
- Pergunta «Quantas fotos estão incluídas?»: passa a dizer os números dos pacotes (1 ou 4 no estúdio; 100, 150
  ou 200 nos eventos). Saiu «muitas vezes entregamos mais», que os pacotes novos não prometem.
- «Retoque da pele avançada», nas imagens, ficou «Retoque de pele avançado».
- Data da página (`updated`): 2026-12-02.

## 5. Consequências

- **Sem migração, sem segredo, sem variável nova, sem fornecedor novo.** Não muda a CSP nem a política de
  privacidade.
- **Mudar um preço** é mudar um número em `services.ts` e a tabela do teste `tests/domain/prices.test.ts`, que
  repete os valores do responsável de propósito: um preço alterado por engano falha o teste.
- **BigInt no conteúdo:** `JSON.stringify` não sabe escrever BigInt. O conteúdo dos serviços não é enviado em
  JSON para o browser (as páginas são geradas no servidor), e o JSON-LD leva o valor em texto.
- **Reversão:** reverter o commit. A página volta aos três pacotes «A Negociar».

## 6. Testes

- `tests/domain/prices.test.ts`: a tabela do responsável, valor a valor; cêntimos; texto; IVA; nome do pacote no
  pedido; ofertas no JSON-LD.
- `tests/ui/packages-view.test.ts`: o HTML dos dois blocos, extras, notas e botões; um serviço sem preços igual
  ao que era.
- `tests/domain/site-content.test.ts`: só a fotografia tem preços; JSON-LD sem avaliações nem faixas de preço.
- `e2e/site-publico.spec.ts`: os preços no browser, nos três tamanhos; o pedido de «Eventos Essencial» até ao
  backoffice.
- 8 mutações `prices.*` no catálogo.
