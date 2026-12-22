# Estado do projeto — passagem de contexto

> ⚠️ **As §1 a §4 são históricas (fase Neon + Vercel, até 2026-11-06).** Essa fase foi abandonada pela
> reconstrução na Hetzner ([ADR-011](adr/ADR-011-hetzner-reconstrucao.md), [ADR-015](adr/ADR-015-sem-vercel.md)).
> O estado de cada tarefa está em [`EXECUTION-LOG.md`](EXECUTION-LOG.md). Continuam actuais: as armadilhas
> da §5, os próximos passos da §6 e as regras da §8.

**Actualizado:** 2026-12-22 (§6), 2026-12-03 (§8) · **Branch:** `rebuild/hetzner` · **Produção:** Hetzner, Docker Compose atrás do Nginx

> Este documento existe para que uma sessão nova saiba, em cinco minutos, onde
> está o projeto e onde pisar com cuidado. É o **primeiro** a ler, antes do
> `CLAUDE.md` (regras) e do `docs/README.md` (índice).
>
> Regra de manutenção: quem fechar um passo actualiza este ficheiro no mesmo
> commit. Um documento de estado desactualizado é pior do que não existir —
> induz em erro em vez de deixar procurar.

---

## 1. O que é

SaaS de gestão para a **Versão Digital LDA** (Luanda, Angola): estúdio
audiovisual + agência digital. Monólito modular em Next.js 16, Clean
Architecture, 11 bounded contexts.

Visão e âmbito: [`00-foundation/product-vision.md`](00-foundation/product-vision.md)
Arquitetura e diagramas: [`00-foundation/architecture.md`](00-foundation/architecture.md)
Modelo de domínio: [`00-foundation/domain-model.md`](00-foundation/domain-model.md)

---

## 2. O que já funciona

| Área | Estado |
|---|---|
| **Fase 0 — Fundação** | ✅ Fechada. ~40 documentos, ADR-001 a ADR-010 |
| **CI** | ✅ 4 portões obrigatórios, `main` protegido |
| **RBAC** | ✅ 11 papéis × 73 permissões, gerado a partir de `rbac.md` |
| **TOTP** | ✅ RFC 6238 sobre `node:crypto`, validado contra os vetores oficiais |
| **UI de login** | ✅ Formulário + desafio de 6 dígitos |
| **Base de dados** | ✅ 61 modelos migrados na branch `dev` do Neon |
| **Invariantes** | ✅ Impostos pelo Postgres e verificados (ver §4) |
| **Testes** | ✅ 291 em 13 ficheiros |

**O que ainda NÃO funciona:** ninguém consegue iniciar sessão. A política de
autorização está escrita, testada e ligada a uma base de dados real — falta o
NextAuth ligado, o argon2 e um utilizador semeado.

---

## 3. Infraestrutura — factos verificados

| Camada | Serviço | Detalhe |
|---|---|---|
| Base de dados | Neon, projeto `versaostudio` | Postgres 18, AWS `eu-central-1` |
| Branches Neon | `production` (vazia) · `dev` (migrada) | Papéis são **por branch** e não transitam |
| Aplicação | Vercel | Integração Neon-Managed instalada |
| Ficheiros | Cloudflare R2 | Decidido, ainda não configurado |

Decisão e modelo de custos: [`adr/ADR-010-infraestrutura.md`](adr/ADR-010-infraestrutura.md)

### Ligações — duas, com papéis diferentes

| Variável | Papel | Usada por |
|---|---|---|
| `DATABASE_URL` (pooled, host com `-pooler`) | `versaostudio_app` | Aplicação em runtime |
| `DATABASE_URL_UNPOOLED` (directa) | `neondb_owner` | Migrações do Prisma |

A separação é deliberada e não é opcional: quem corre migrações pode alterar a
estrutura; quem serve pedidos, não. Trocá-las produz erros que não apontam para
a causa — migrações que bloqueiam sem explicação, ou ligações esgotadas sob
carga.

Os **nomes** são os que a integração Neon↔Vercel injeta sozinha. Não os mude.

---

## 4. Invariantes impostos pela base de dados

Verificáveis a qualquer momento:

```bash
npm run db:verificar
```

| Invariante | Como é imposto |
|---|---|
| Duplo agendamento impossível | Constraint de exclusão `btree_gist` + `tstzrange` em `BookingResource` |
| Datas sem ambiguidade | 148 colunas `TIMESTAMPTZ(3)`, zero `TIMESTAMP(3)` |
| Livro-razão e auditoria imutáveis | `REVOKE UPDATE, DELETE` ao papel `versaostudio_app` |

O verificador testa o que as constraints **fazem**, não só que existem. Inclui o
caso que distingue uma implementação correcta de uma que o parece: uma sessão
que começa às 12:00 a seguir a outra que acaba às 12:00 **não** é sobreposição
(`tstzrange` é `[)`). Se esse caso passasse a falhar, a agenda perderia metade
da capacidade do estúdio sem erro visível.

---

## 5. Armadilhas descobertas por tentativa — não repetir

Cada uma destas custou tempo. Estão aqui para não serem redescobertas.

**Um nome com mais de 63 caracteres: o Postgres e o Prisma cortam-no de maneiras diferentes.** O Postgres corta no
63.º carácter; o Prisma encurta o nome por defeito à sua maneira (`ClientConversationEmail_organizationId_clientId_projectId_r_idx`).
Se o SQL da migração usar o nome inteiro, o `prisma migrate diff` do `tests/db/schema.test.ts` quer renomear o
índice. No SQL, usar o nome que o Prisma gera. Os índices parciais (`WHERE`) não entram no `migrate diff`: ficam só
no SQL da migração. Apanhado a 11/12 na 030.

**Um rollback que muda `Membership` e depois faz `ALTER TABLE "Membership"` falha** com «pending trigger events»:
o trigger `Membership_keeps_owner` é diferido. Começar o bloco com `SET CONSTRAINTS "Membership_keeps_owner"
IMMEDIATE` (como na 018 e na 029). Apanhado a 10/12 pelo teste que corre o rollback da 029 numa base descartável:
sem esse teste, o rollback documentado falharia em produção se alguém tivesse uma concessão das permissões novas.

**Papéis do Neon criados pela consola recebem `neon_superuser`**, que inclui
`pg_write_all_data` — escrita em todas as tabelas. O papel pareceria restrito no
painel e teria permissão total, e os `REVOKE` não serviriam de nada. Criar
sempre por SQL. Ver [`migrations/002-papel-aplicacional.md`](migrations/002-papel-aplicacional.md).

**Um dono de tabela não pode revogar privilégios a si próprio.** Foi por isso
que os `REVOKE` da migração inicial não tiveram efeito nenhum. A imutabilidade
só existe porque há um papel aplicacional separado.

**Prisma 7 mudou mais do que parece.** O gerador `prisma-client-js` está
deprecado; `url` e `directUrl` saíram do schema para `prisma.config.ts`; e
`directUrl` foi **removido** — existe uma só `datasource.url`, que tem de ser a
ligação directa. O cliente gerado vai para `src/generated/` e está no
`.gitignore`, por isso qualquer build precisa de `prisma generate` antes.

**`DateTime` do Prisma mapeia para `timestamp(3)`, sem fuso.** O `tstzrange` não
compila contra isso. Todos os campos levam `@db.Timestamptz(3)` — já aplicado
aos 146 que faltavam.

**Importar uma constante de um módulo que usa `node:crypto` contamina o grafo
do cliente inteiro** e parte o build. Por isso existe `totp-constants.ts`,
separado de `totp.ts`.

**Verificar versões de pacotes no registo antes de as escrever.** Já foram
inventadas versões que não existem (`@eslint/js@10.8.1`) por assumir que
acompanhavam as de outro pacote.

**O `.gitignore` cobre `.env.*`** — o `nano` deixa `.env.save` para trás, e um
desses chegou a entrar num commit.

**O adaptador `pg` do Prisma 7 não devolve o nome da restrição que falhou.** Só o
SQLSTATE e a mensagem, em `error.meta.driverAdapterError.cause`. Traduzir por
SQLSTATE (23P01 exclusão, 23514 check, 23505 único) ou pela mensagem das guardas
(`src/infra/db/pg-error.ts`), nunca por `constraint` (Fase 6 dos painéis).

**No e2e, o `next dev` compila cada rota na primeira visita**, e isso pode fazer
falhar um pedido com P2028 do Prisma («Unable to start a transaction in the given
time»), mesmo com um só trabalhador. É intermitente e não aparece no `test:db`.
A causa era a espera por omissão do Prisma (2 s para ir buscar uma ligação e fazer
`BEGIN`), que se esgota com a máquina ocupada sem o pool estar cheio. Desde 02/12
a espera é de 10 s (`TRANSACTION_MAX_WAIT_MS` em `src/infra/db/prisma.ts`, teste
`tests/db/tenant-wait.test.ts`). Um P2028 depois disto já não é o modo de
desenvolvimento: ver primeiro se há transacções presas ou o pool (10) cheio.
Também no e2e: todos os browsers saem de 127.0.0.1, e o limite de 10 usos de links
de uso único por IP e por hora apanha quem convida muitos membros
(`resetTokenUseLimit()` em `e2e/support/helpers.ts`).

**`now()` tem microssegundos e as colunas `@db.Timestamptz(3)` arredondam ao
milissegundo**, às vezes para cima. Num trigger, `NEW."x" := now()` seguido de
`IF NEW."x" > now()` falha cerca de metade das vezes. Comparar com
`now()::timestamptz(3)` (Fase 7 dos painéis, guarda das publicações; teste
`publicar não falha pelo arredondamento ao milissegundo` em `tests/db/business.test.ts`).

**Guardas da base com papel, não só com sessão.** Desde a Fase 7, as escritas de
negócio verificam também o papel ou a concessão pontual (`business_can`, migração
014), como as despesas na 011. Um membro activo de outro papel é recusado pela base.

**No Prisma 7, `create` manda também as colunas com valor por omissão** (por exemplo
`Project.balanceMinor` e `financialStatus`). Numa tabela em que a app só tem `INSERT`
coluna a coluna (ADR-019, `deploy/postgres/app-privileges.sql`), o `create` falha com
42501 «permission denied for table Project», mesmo sem essas colunas no código. Na
Fase 8 dos painéis, o projecto nasce com um `INSERT` em SQL com as colunas explícitas
(`src/infra/panels/flow-store.ts`). Testar sempre pelo papel da app, não pelo dono.

**O histórico das fases dos projectos é escrito pela base** (migração 015): os triggers
de `Project` escrevem `ProjectStageTransition` e a linha do feed; a app não tem
`INSERT` nessa tabela. A passagem automática a Edição usa a marca de transacção
`app.stage_cause`, que a guarda só aceita com uma edição viva de uma sessão desse
projecto.

**A actualização automática dos painéis ouve a base com `LISTEN`** (Fase 9, ADR-038,
migração 016). Uma ligação `pg` própria, por processo da aplicação, fica aberta em
`LISTEN panel_change`. Precisa de uma ligação directa ao Postgres: atrás de um pooler em
modo transacção (PgBouncer), o `LISTEN` não funciona e os painéis passam ao modo lento
(recarregam de minuto a minuto). Uma tabela nova que os painéis leiam tem de entrar na
lista de avisos da migração (o `tests/db/live.test.ts` falha se faltar). Não pôr o aviso
na `AuditLog`: a supervisão escreve nela ao desenhar a página, o que daria recarregamentos
em ciclo. O sinal (`/api/painel/sinal`) lê a sessão com `refresh: false`, para não a
prolongar.

**A Área do Cliente tem o seu sinal, por empresa** (ADR-048 Etapa 3, migração 031). A mesma ligação `LISTEN` ouve
também `client_conversation_change` (`organizationId:clientId`) e guarda um contador por empresa. Não usar o sinal
da organização na Área do Cliente: todas as empresas clientes estão na mesma organização. O sinal do cliente lê-se no
`clientContext` (em `src/app/cliente/_lib/portal.ts`), antes de qualquer dado: o layout e a página correm em
paralelo, e ler o sinal no layout podia deixá-lo mais novo que os dados. A lógica do browser dos dois lados está em
`src/app/_live/useLiveSignal.ts`; o ritmo de cada ecrã (`PANEL_PACE`, `CONVERSATION_PACE`, `CLIENT_PAGE_PACE`) em
`src/domain/panels/live.ts`. Um formulário com `data-live-keep` (o campo de resposta de uma conversa) não trava o
recarregamento: o `router.refresh` mantém o texto escrito. Um formulário novo sem esse atributo, numa página com
actualização automática, faz esperar a actualização enquanto tiver campos alterados (é o que se quer nos outros).

**Os testes da base partilham uma base por execução.** Um teste que estraga um contador
de propósito tem de o repor: a limpeza dos uploads abandonados corre sobre todas as
organizações (foi a falha intermitente do `uploads.test.ts`, 26/11).

**Uma migração com tabelas novas muda o que o `verify.sh` espera** (Fase 10 dos painéis):
o número de tabelas com RLS, de políticas, as guardas e os privilégios. As migrações 013
a 015 deixaram-no a esperar 66/66 e 62 (a base tinha 78/78 e 83); em produção daria falhas
depois de um deploy bom. O `tests/db/ops-queries.test.ts` compara agora essas linhas com
uma base nova.

**Salários (ADR-039): a base decide, não só a aplicação.** Uma conta a pagar do tipo
`SALARY` só entra se quem a cria for titular (`payroll:manage`), se o membro estiver
activo e se o valor for igual ao salário em vigor nesse mês (`StaffSalary`, só de
acrescentar). Um teste ou um seed que crie salários tem de criar antes o `StaffSalary`,
com a sessão do titular (`app.user_id`). A tarefa e a notificação do financeiro não
levam valores, porque o administrador lê tarefas.

**Papéis retirados (ADR-040): ficam no tipo `"Role"`, mas a base recusa-os.** `PHOTOGRAPHER`, `VIDEOGRAPHER`,
`EDITOR`, `SALES` e `STAFF` continuam no enum (recriar o tipo obrigava a mexer em funções que o devolvem), mas
`Membership_role_active` e `Invitation_role_active` impedem-nos. Um teste, um seed ou um SQL à mão que crie um
membro com um deles falha com `check_violation`. Usar `PRODUCER`, `CONTENT_MANAGER` ou `FINANCE_MANAGER`.

**Não mexer no código durante os testes no browser.** O `next dev` dos e2e recompila e
os formulários enviados nesse momento falham («Invalid Server Actions request», 500).
Outro projecto (`vd-portal-cliente`) usa a mesma porta 3217 por omissão: com os dois a
correr, `E2E_PORT=<outra>`.

---

## 6. Próximos passos (22/12/2026)

A lista que manda é a das pendências no [`EXECUTION-LOG.md`](EXECUTION-LOG.md) (P-1 a P-28); isto é o resumo.

**Do responsável, por ordem de urgência:**

1. **Contactos, Fase A (P-22):** em produção desde 04/12; falta o roteiro manual
   ([`release/contactos-fase-a-roteiro.md`](release/contactos-fase-a-roteiro.md)).
2. **Excepções do `cross-spawn` (P-20): resolvida.** A 7.1.2 forçada e as três excepções retiradas (PR n.º 42,
   juntado a 14/12 com o CI 6/6), em produção com `27010b0` a 14/12.
3. **Fotografias e vídeos do site (P-19, ADR-043):** confirmar a conta da Cloudflare e o vídeo pela CDN,
   criar o bucket `versaostudio-site` e o subdomínio, entregar os originais e as autorizações dos clientes (P-5).
4. **Política de privacidade (P-21):** versão `2026-12-10` aprovada e juntada (PR n.º 35), publicada com o
   deploy de `feba643`. Descreve os dados da conta da Área do Cliente, as mensagens e os avisos por e-mail da
   Etapa 2 do ADR-048, em produção desde 14/12 (`27010b0`). Os Termos estão publicados desde 04/12.
5. **Credenciais EMIS GPO (P-6):** pedido ao banco; bloqueia os pagamentos em kwanzas.
6. **Segredos antigos (P-4):** projecto Neon apagado a 07/12; falta verificar a Vercel.
7. **Avisos do cliente à equipa (P-26):** em produção desde 08/12 (PR n.º 32, migração 028). Falta o teste: um
   pedido feito na Área do Cliente tem de aparecer em «Trabalho» do gestor de conta (ou do Financeiro e comercial)
   e do titular.
8. **Conversa entre o cliente e a equipa (P-27):** D1 a D6 aprovadas a 09/12 e o
   [ADR-048](adr/ADR-048-conversa-cliente-equipa.md) a 10/12. Etapa 1 (caixa de atendimento da equipa) em
   produção com `feba643` (PR n.º 36, migração 029, `verify.sh` 217/0). Falta o teste de aceitação (§13 do ADR)
   e atribuir um gestor de conta a cada empresa. **Etapas 2 e 3 em produção desde 14/12 com `27010b0`** (PR n.º 40
   e 43, [migração 030](migrations/030-conversa-atendimento-empresa.md) e
   [031](migrations/031-sinal-do-cliente.md)). O deploy de `b36f622` a 12/12 não chegou a correr (ver
   QUALITY-ASSURANCE). Tarefa dos e-mails a correr sem erros. Etapa 3: a mensagem aparece do outro lado em menos de
   10 s (responsável, 14/12). Falta: o teste de aceitação da Etapa 2 e, na Etapa 3, «A reconectar…» com a rede
   cortada.
9. **Pagamentos por referência (P-24): ligados a 17/12**, com dois ensaios reais pagos (100,00 Kz e 4.000,00 Kz).
   Falta: a comissão no extracto da conta, confirmar que o VN INVOICE continua igual e, quando o suporte do EasyPay
   apagar os parâmetros repetidos do webhook, trocar o valor com `rotate-webhook`. Pedido do responsável: criar a
   referência mais depressa (hoje cerca de 10 s), no ramo `perf/pagamentos-referencia-rapida`.
10. **Cash e TPA (P-28): resolvida.** Em produção desde 19/12 (`fc4ffd4`), com o ensaio feito pelo responsável.
11. **Servidor:** mostra «System restart required» desde 14/12. Actualizar e reiniciar numa hora calma, com
    `verify.sh` depois.

**Produção:** `fc4ffd4` (19/12), visto pelo responsável e mostrado aqui em imagens: cópia manual
`versaostudio-20261219T152119Z-manual.dump` com saída 0 e cifrada no R2, `deploy/deploy.sh fc4ffd4`, `verify.sh`
**223 PASS, 0 FAIL**, `current_tag` `fc4ffd4eb603`, `previous_tag` `85d4481da7cd`. Sobre `27010b0` entraram as
correcções do adaptador da AppyPay (PR n.º 46, `85d4481`, em produção a 16/12 com `verify.sh` 222/0), o roteiro do
servidor (PR n.º 47, só docs) e o pagamento em cash e por TPA (PR n.º 48, ADR-049,
[migração 032](migrations/032-pagamento-cash-tpa.md)). Os pagamentos por referência (ADR-046, migrações 025 a 027)
estão **ligados desde 17/12** (`configure-payments.sh set` pelo responsável, passos em
[`release/pagamentos-ligar-roteiro.md`](release/pagamentos-ligar-roteiro.md)). Um rollback com o `previous_tag` volta
a `85d4481`: a migração 032 só acrescenta e a imagem antiga funciona com ela. O registo dos e-mails da conversa está em
`/opt/versaostudio/monitoring/conversation-notify.log` (fora da pasta `app`).
Cada deploy só a pedido do responsável, com cópia manual antes e `verify.sh` depois; quem o
fizer regista-o no `EXECUTION-LOG.md` e actualiza este parágrafo. Antes de um deploy, confirmar no servidor o
`current_sha`: o de `6d7af30` (02/12) só foi anotado dois dias depois.

---

## 7. Decisões de negócio que bloqueiam — não são técnicas

Vivem em [`business-bible/README.md §10`](business-bible/README.md) e nenhuma
depende de código:

- **Credenciais EMIS GPO** — têm de ser pedidas ao banco adquirente. É o
  processo mais lento de todos e bloqueia os pagamentos em kwanzas. Começar já.
- **Política de retenção de ficheiros** — determina o custo do R2 a longo prazo.
- **Preços, prazos de entrega e NIF/facturação** — bloqueiam o catálogo público.

---

## 8. Como se trabalha aqui

Regras vinculativas: [`../CLAUDE.md`](../CLAUDE.md)

O essencial:

- **Nada entra em `rebuild/hetzner` sem PR** com os seis portões do CI verdes; o deploy sai só dessa branch.
- **Mudança de fase exige** relatório de conclusão, testes executados,
  documentos criados, ADRs novos, riscos remanescentes e pedido explícito de
  aprovação.
- **Dinheiro é sempre `BigInt`** em unidade menor (`amountMinor`) + moeda ISO-4217. `Float` e
  `Decimal` são proibidos.
- **Papéis não se comparam à mão** — há uma regra de lint que o impede
  (ADR-008). A única excepção justificada está em `ownership.ts`.
- **Investigar antes de afirmar.** Versões, APIs e comportamentos de
  fornecedores confirmam-se na documentação, não na memória.

```bash
npm run check && npm run build
npm run db:up && npm run test:db
npm run test:e2e
```
