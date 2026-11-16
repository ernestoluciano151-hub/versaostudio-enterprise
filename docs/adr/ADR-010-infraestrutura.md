# ADR-010 — Infraestrutura: Neon + Vercel + Cloudflare R2

**Data:** 2026-08-17 · **Estado:** ⛔ substituído por inteiro pelo [ADR-011](ADR-011-hetzner-reconstrucao.md) (2026-11-06); a Vercel está proibida pelo [ADR-015](ADR-015-sem-vercel.md). Mantido como registo histórico.
**Contexto:** VOL01, antes da primeira migração
**Substitui parcialmente:** [ADR-003](ADR-003-prisma-postgresql.md) (escolha do fornecedor, não do motor)
**Relacionado:** [ADR-001](ADR-001-stack.md), [ADR-005](ADR-005-cloudflare-r2.md)

---

## 1. Contexto

A P0 definiu Postgres, Next.js e armazenamento de objetos compatível com S3, mas
não escolheu **quem os aloja**. Chegou o momento em que essa escolha bloqueia
tudo o resto: sem base de dados não há migração, sem migração não há Prisma
Client, e sem Prisma Client o VOL01 não passa dos ficheiros de política.

A operação é um estúdio audiovisual em Luanda. Isso condiciona a decisão de três
formas que um SaaS genérico não teria:

1. **Ficheiros grandes e pesados de sair.** Uma sessão fotográfica entregue são
   gigabytes que o cliente descarrega. O custo dominante não é guardar, é enviar.
2. **Nenhum fornecedor sério tem região em África.** Verificado. A latência para
   Luanda é o que é, e a decisão de região passa a ser sobre coerência interna,
   não sobre proximidade ao utilizador.
3. **Equipa de uma pessoa.** Tempo gasto a administrar infraestrutura é tempo não
   gasto no produto. Isto pesa mais do que poupar dezenas de dólares por mês.

---

## 2. Decisão

| Camada | Escolha | Região |
|---|---|---|
| Base de dados | **Neon** — Postgres 18 serverless | AWS `eu-central-1` (Frankfurt) |
| Aplicação | **Vercel** — Next.js 16 | `fra1` (Frankfurt) |
| Ficheiros | **Cloudflare R2** — Standard | automática |

### Ligação entre Neon e Vercel — **Neon-Managed**

Existem duas integrações com o mesmo nome e consequências diferentes. Usamos a
**Neon-Managed Integration** (Vercel Marketplace → *Connectable Accounts* → Neon
→ *Link Existing Neon Account*), que liga o projeto `versaostudio` já criado e
mantém a faturação do lado do Neon.

O que a integração injeta, e que molda o resto da configuração:

- `DATABASE_URL` (pooled) e `DATABASE_URL_UNPOOLED` (directa). **Adoptámos esses
  nomes** em todo o projeto, incluindo localmente. A alternativa — nomes próprios
  e uma tradução em produção — cria uma variável escrita à mão que alguém esquece
  de actualizar quando a palavra-passe roda.
- Cada preview deployment recebe uma branch Neon isolada `preview/<git-branch>`,
  criada e apagada automaticamente. Substitui o plano anterior de apontar todos
  os previews à mesma branch `dev`: um preview deixa de poder corromper os dados
  de teste de outro.
- Relação um-para-um: um projeto Neon liga a exactamente um projeto Vercel.

#### Alternativa ponderada e recusada: Vercel-Managed

A integração Vercel-Managed provisiona o Neon a partir da Vercel e junta tudo
numa **fatura única** — o que, a operar a partir de Angola com uma pessoa a gerir
tudo, é uma vantagem operacional real e não um detalhe.

Foi considerada explicitamente e recusada por dois motivos:

1. **A limpeza das branches de preview passaria a seguir a política de retenção
   de deployments da Vercel**, que a documentação do Neon avisa poder atrasar a
   eliminação em meses. Com 10 branches e 0,5 GB no plano gratuito, branches
   esquecidas acumulam-se até bater no limite — e o sintoma seria um deploy a
   falhar por uma razão sem relação aparente com o código.
2. **Obrigava a apagar e recriar** o projeto, a branch `dev` e a verificação das
   extensões, para ganhar um passo de configuração de dois minutos.

A decisão inverte-se se a faturação dupla se tornar uma fricção prática — é uma
questão operacional, não técnica.

As regiões da base de dados e das funções são deliberadamente **a mesma**. Uma
função em Washington a consultar uma base em Frankfurt atravessa o Atlântico em
cada query; num pedido com 15 queries, isso são 15 travessias. A latência
Luanda↔Frankfurt paga-se uma vez por pedido e não há forma de a evitar — a
latência função↔base pagar-se-ia N vezes e é totalmente evitável.

---

## 3. Verificação que condicionou a decisão

O ADR-003 fixou como invariante #2 que **um duplo agendamento é impossível**, não
apenas improvável — imposto pela base de dados com uma constraint de exclusão
sobre `tstzrange`, que exige a extensão `btree_gist`.

Isto foi verificado no Neon antes de escrever qualquer migração, não assumido:

| Extensão | Versão disponível | Para quê |
|---|---|---|
| `btree_gist` | 1.8 | Constraint de exclusão — **bloqueante** |
| `pg_trgm` | 1.6 | Pesquisa por semelhança |
| `unaccent` | 1.1 | Pesquisa sem acentos em português |
| `pgcrypto` | 1.4 | Funções criptográficas |
| `uuid-ossp` | 1.1 | Não usado — o Prisma gera `cuid` |

Além da disponibilidade, o comportamento foi provado com quatro casos numa
tabela descartável, incluindo o que costuma partir implementações ingénuas:
**duas sessões encostadas (uma acaba às 12:00, a seguinte começa às 12:00) não
são sobreposição**, porque `tstzrange` é `[)` — fechado à esquerda, aberto à
direita. Se esse caso fosse rejeitado, a agenda perderia metade da capacidade do
estúdio sem sintoma visível.

> **Se `btree_gist` não estivesse disponível**, a decisão teria sido outra. A
> alternativa — verificar sobreposições em código antes de inserir — permite que
> dois pedidos concorrentes leiam ambos "livre" e insiram ambos. É uma condição
> de corrida que se manifesta exactamente no pior momento: quando há procura.

---

## 4. Modelo de custos

### 4.1 Estado atual (desenvolvimento)

| Serviço | Plano | Custo |
|---|---|---|
| Neon | Free — 0,5 GB, 10 branches, adormece quando inativo | **$0** |
| Vercel | a definir | — |
| R2 | Free — 10 GB, 1 M Classe A, 10 M Classe B | **$0** |

### 4.2 Onde está o custo real: o egresso

Preços R2 verificados na documentação da Cloudflare (última actualização
2026-08-07):

| Item | R2 Standard |
|---|---|
| Armazenamento | $0,015 / GB-mês |
| Operações Classe A (escritas) | $4,50 / milhão |
| Operações Classe B (leituras) | $0,36 / milhão |
| **Egresso** | **$0** |

Cenário de trabalho — 20 sessões/mês, 5 GB entregues por sessão, retenção de
12 meses, cada cliente a descarregar a sua galeria algumas vezes:

| | Ano 1, mês 12 |
|---|---|
| Armazenamento acumulado | ~1 200 GB → **$18/mês** |
| Egresso estimado | ~300 GB/mês |
| **Egresso no R2** | **$0** |
| *O mesmo egresso na S3 (~$0,09/GB)* | *~$27/mês* |

O egresso é a única linha que cresce com o **sucesso** do negócio: mais clientes
satisfeitos a rever as suas galerias significa mais tráfego de saída. Num
fornecedor que cobra egresso, o custo mensal torna-se imprevisível e proporcional
à utilização — precisamente a variável que não se quer desincentivar num serviço
cuja entrega É o ficheiro.

Nota sobre operações Classe B: uma galeria de 200 fotografias vista 10 vezes por
20 clientes são 40 000 leituras/mês, muito abaixo do milhão gratuito. Se um dia
servirmos miniaturas em massa, esta linha passa a contar — o exemplo de "asset
hosting" da própria Cloudflare chega a $104/mês com 300 M de leituras. Fica
registado como ponto a rever, não como problema actual.

### 4.3 Quando é preciso pagar

- **Neon Free → pago:** ao passar de 0,5 GB. Base de dados relacional sem
  ficheiros — os ficheiros vão para o R2 e a base guarda apenas chaves e
  metadados. 0,5 GB dá para muitos milhares de registos.
- **Vercel:** o plano a escolher depende de precisarmos de proteção de deploys e
  de logs retidos. Decisão adiada, não esquecida — ver §7.
- **R2:** ao passar de 10 GB, ou seja, cerca de duas sessões entregues.

---

## 5. Alternativas consideradas

| Alternativa | Porque não |
|---|---|
| **Supabase** | Traz auth, storage e realtime que não vamos usar — já temos NextAuth, RBAC próprio com 803 células e R2. Pagar por uma plataforma e usar-lhe um quinto é pagar complexidade. O argumento decisivo contra era a latência, mas verificou-se que também não tem região em África, o que anula essa comparação e deixa a decisão pelo âmbito. |
| **Cloudflare Workers + D1** | `argon2` é um módulo nativo e não corre em Workers. Trocar por uma alternativa em WASM para poupar em alojamento seria deixar a função de derivação de palavras-passe determinar a infraestrutura — a ordem inversa da correcta. |
| **Postgres gerido por nós (VPS)** | Backups, actualizações de segurança, monitorização e recuperação passam a ser trabalho nosso. Numa equipa de uma pessoa, é a primeira coisa a ser adiada e a primeira a falhar. |
| **AWS S3** | Cobra egresso. Ver §4.2. |
| **Guardar ficheiros na base de dados** | Cresce o custo do Postgres, torna os backups pesados e não serve ficheiros com eficiência. Nunca foi uma opção séria; fica registada para não voltar a ser proposta. |

---

## 6. Consequências

### Positivas

- O invariante #2 é imposto pela base de dados, verificado antes de o assumir.
- O egresso — a linha que cresce com o sucesso — é gratuito.
- Branching de base de dados no Neon permite ter `dev` isolada de `production`
  sem manter dois servidores.
- Nada de administração de sistemas.

### Negativas — assumidas conscientemente

- **Latência de base para Luanda.** Frankfurt está longe. Nenhuma alternativa
  resolve isto; mitiga-se reduzindo o número de idas à base por pedido, não
  mudando de fornecedor.
- **`scale to zero` no plano Free.** A base adormece e o primeiro pedido paga o
  arranque. Aceitável em desenvolvimento; **inaceitável em produção** e é a razão
  principal para sair do plano Free antes do lançamento.
- **Três fornecedores, três faturas, três painéis.** O custo de coordenação é
  real. Aceita-se porque cada um é o melhor na sua camada e as fronteiras entre
  eles são normalizadas (Postgres, S3 API, HTTP).
- **Dependência da Vercel para o runtime.** Mitigada por o Next.js correr em
  qualquer sítio com Node; a migração seria trabalhosa, não impossível.

---

## 7. Por decidir

| # | Questão | Quando |
|---|---|---|
| 1 | Plano da Vercel — depende de proteção de deploys e retenção de logs | Antes do primeiro utilizador real |
| 2 | Sair do Neon Free — o `scale to zero` não é aceitável em produção | Antes do lançamento |
| 3 | Política de retenção de ficheiros — determina o custo de armazenamento a longo prazo | `business-bible §10`, em aberto |
| 4 | Estratégia de miniaturas — se servidas em massa, as operações Classe B passam a contar | Fase 3 |

---

## 8. Referências

- Extensões: verificadas em `pg_available_extensions` no projeto `versaostudio`, 2026-08-17
- Preços R2: <https://developers.cloudflare.com/r2/pricing/>
- Suporte a Postgres 18: <https://www.prisma.io/docs/orm/reference/supported-databases>
