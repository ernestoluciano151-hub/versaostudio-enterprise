# ADR-011 — Reconstrução de raiz na Hetzner com Docker Compose

**Data:** 2026-11-06 · **Estado:** aceite (instrução do responsável do projecto, 06/11/2026)
**Substitui:** [ADR-010](ADR-010-infraestrutura.md) (Neon + Vercel) por inteiro;
[ADR-007](ADR-007-authentication-provider.md) apenas na escolha da biblioteca (NextAuth v5 → Better Auth).
**Mantém:** ADR-002 (monólito modular), ADR-003 (PostgreSQL + Prisma), ADR-005 (Cloudflare R2),
ADR-006 (Stripe + EMIS), ADR-008 e ADR-009 (RBAC de 11 papéis).

---

## 1. Contexto

O responsável do projecto decidiu, a 06/11/2026:

1. alojar a aplicação numa VPS **Hetzner Cloud** (Ubuntu 24.04 LTS), com **Docker Compose**
   como única forma de execução em produção;
2. **reconstruir a aplicação de raiz**. O projecto não tem dados de produção, utilizadores
   nem facturação a preservar;
3. não ficar preso ao Next.js 14 do blueprint: usar a versão estável actual.

O código anterior fica no histórico Git (branches `main` e `infra/prisma-neon`). Nada é
apagado do repositório remoto.

## 2. Decisão

### 2.1 Infraestrutura

| Camada | Escolha | Nota |
|---|---|---|
| Servidor | Hetzner Cloud CPX32 existente (Falkenstein, fsn1) — servidor oficial | Medido em 2026-11-16: 4 vCPU AMD EPYC, 7,7 GiB, 152 GB de disco. Sem outra VPS sem necessidade medida e autorização ([capacity.md](../operations/capacity.md)) |
| SO | Ubuntu 24.04 LTS | |
| Execução | Docker Engine + Docker Compose | **Sem PM2.** Um só gestor de processos |
| Proxy | Nginx + Let's Encrypt (certbot em contentor, webroot) | TLS 1.2/1.3, HSTS |
| Base de dados | PostgreSQL 16 em contentor, rede interna | Porta 5432 nunca publicada |
| Cache e limites | Redis 7 em contentor, rede interna | Porta 6379 nunca publicada |
| Ficheiros | Cloudflare R2 (sem custo de saída) | Upload e download directos por URL pré-assinada |
| Código na VPS | `git clone` por SSH com **Deploy Key só de leitura** | Chave privada só na VPS; `known_hosts` verificado contra as impressões digitais publicadas pelo GitHub |

### 2.2 Versões (verificadas no registo npm a 06/11/2026)

Critério: última versão estável com pelo menos duas semanas de publicação e compatível com
o resto. Fixadas sem `^`; o `package-lock.json` é versionado.

| Pacote | Versão | Porque não a mais recente |
|---|---|---|
| Node.js | 24 LTS (imagem `node:24-bookworm-slim`) | 26 ainda não é LTS |
| next / eslint-config-next | 16.4.3 | 16.4.4 e 16.4.5 têm menos de uma semana |
| react / react-dom | 19.3.0 | |
| typescript | 6.0.3 | 7.0 não é suportado pelo `typescript-eslint` (`<6.1.0`) |
| prisma / @prisma/client / @prisma/adapter-pg | 7.10.1 | A etiqueta `latest` do pacote `prisma` aponta para `8.0.0-rc.30`, uma pré-versão |
| better-auth | 1.7.15 | Já validada noutro projecto da empresa (VN INVOICE) |
| tailwindcss / @tailwindcss/postcss | 4.3.3 | 4.3.4 tem 4 dias |
| zod | 4.6.7 | |
| vitest | 4.1.10 | |

### 2.3 Autenticação: Better Auth em vez de NextAuth v5

O NextAuth v5 nunca saiu de beta (o `latest` do pacote `next-auth` continua a ser 4.24.x), e
o projecto Auth.js passou a ser mantido pela equipa do Better Auth. O Better Auth é estável e
traz sessões em base de dados com revogação imediata, 2FA TOTP com códigos de recuperação,
limite de tentativas e organizações. Assim não se reimplementa o que a biblioteca já faz.

O que **não muda** do ADR-007 e do ADR-008:
- o cookie leva só um identificador opaco: papéis e permissões são resolvidos no servidor em
  cada pedido;
- `requirePermission()` é a única função que autoriza;
- a matriz de 11 papéis × 73 permissões continua a ser gerada de `docs/security/rbac.md`;
- MFA obrigatório para a equipa (`/admin`).

### 2.4 Arquitectura de código

Quatro camadas, dependências só para dentro (PDF de arquitectura §2.2):

```
src/app/          rotas, páginas, Route Handlers, Server Actions   → application
src/application/  casos de uso, orquestração, permissões           → domain + portas
src/domain/       regras e invariantes, sem I/O nem bibliotecas    → nada
src/infra/        Prisma, Redis, R2, EMIS, Stripe, e-mail          → implementa as portas
```

Uma regra de lint (`no-restricted-imports`) faz falhar o build se `domain/` importar Next,
React, Prisma ou SDKs externos.

### 2.5 Dinheiro

Inteiros na unidade menor (cêntimos de kwanza) com `BigInt` no Prisma e `bigint` em
TypeScript, mais o código ISO-4217. `Float` e `Decimal` continuam proibidos para valores
monetários.

## 3. Consequências

- **Positivas:** custo fixo e previsível; tudo na mesma máquina e rede (latência
  aplicação→base de dados em microssegundos); sem limites de funções serverless para uploads
  e tarefas agendadas; controlo total dos papéis do Postgres. Desaparece a armadilha do
  `neon_superuser` (ESTADO.md §5).
- **Negativas:** a operação do servidor passa a ser nossa: actualizações, cópias de segurança,
  monitorização e certificados. Um só servidor é um ponto único de falha até existir um
  segundo nó ou réplica.
- **Mitigação:** `unattended-upgrades`, cópias diárias cifradas fora do servidor com restauro
  testado, health checks com reinício automático, deploy com rollback para a imagem anterior.

## 4. Alternativas consideradas

| Alternativa | Porque não |
|---|---|
| Manter Neon + Vercel (ADR-010) | Decisão do responsável do projecto |
| PM2 em vez de Docker | As directrizes proíbem misturar os dois. O Docker dá isolamento e o mesmo artefacto do desenvolvimento à produção |
| Next.js 14 (blueprint) | Fora de suporte activo; as directrizes pedem a versão estável actual |
| NextAuth v5 | Continua em beta (§2.3) |
