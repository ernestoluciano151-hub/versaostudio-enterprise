# Controlo de qualidade — evidência por etapa

Protocolo Zero-Regression (instrução do responsável, 06/11/2026): **implementar → testar →
identificar falhas → corrigir → voltar a testar → validar → avançar**. Nenhuma etapa avança
com testes a falhar.

Estados: **APROVADO** (testes executados e a passar) · **FALHOU** · **BLOQUEADO** (não executável
por falta de acesso, credenciais ou infraestrutura) · **NÃO EXECUTADO**. Um teste que não correu
nunca aparece como aprovado.

---

## Quadro das etapas (quality gates)

| # | Etapa | Condição para avançar | Estado | Data |
|---|---|---|---|---|
| 1 | GitHub privado | Privacidade confirmada | ✅ APROVADO | 2026-11-06 |
| 2 | Auditoria das referências | Inventário concluído | ✅ APROVADO | 2026-11-06 |
| 3 | Arquitectura | Configuração validada | ✅ APROVADO | 2026-11-06 |
| 4 | Infraestrutura | Serviços e health checks aprovados | ✅ APROVADO (local) · ⛔ BLOQUEADO (VPS: sem acesso) | 2026-11-06 (local) |
| 5 | Base de dados | Migrações e testes aprovados | ⏸ PENDENTE | — |
| 6 | Autenticação | Testes de segurança aprovados | ⏸ PENDENTE | — |
| 7 | Frontend | Testes funcionais e visuais aprovados | ⏸ PENDENTE | — |
| 8 | Backend e APIs | Testes de integração aprovados | ⏸ PENDENTE | — |
| 9 | Cloudflare R2 | Uploads e downloads validados | ⏸ PENDENTE | — |
| 10 | Facturação | Regras financeiras aprovadas | ⏸ PENDENTE | — |
| 11 | CRM e reservas | Testes funcionais aprovados | ⏸ PENDENTE | — |
| 12 | Produção | Testes finais e health checks aprovados | ⏸ PENDENTE | — |

---

## Etapa 1 — GitHub privado

| Campo | Informação |
|---|---|
| Funcionalidade | Visibilidade do repositório `ernestoluciano151-hub/versaostudio-enterprise` |
| Data | 2026-11-06 |
| Testes | `gh auth status` · `gh repo view --json visibility,viewerPermission` · pedido à API sem autenticação · pedido a `raw.githubusercontent.com` sem autenticação · `git ls-remote` |
| Resultado | **APROVADO** |
| Falhas | 1.ª tentativa pelo browser integrado: a passkey não funciona nesse browser («Authentication failed»). `brew install gh` falhou (Homebrew Intel em macOS 26) |
| Correções | `gh` 2.103.3 oficial instalado em `~/.local/bin`, com checksum SHA-256 e assinatura Apple verificados; alteração feita com `gh repo edit --visibility private --accept-visibility-change-consequences` |
| Regressões | Remotes e 3 branches intactos; 0 forks afectados; nenhum colaborador alterado |
| Aprovação | Antes: `PUBLIC` · Depois: `PRIVATE`, API 404 e raw 404 sem login · conta com permissão `ADMIN` |

## Etapa 2 — Auditoria das referências

| Campo | Informação |
|---|---|
| Funcionalidade | Inventário de `Referencias/` e do PDF de arquitectura |
| Data | 2026-11-06 |
| Testes | 13/13 ficheiros abertos (5 PNG vistos, 5 HTML analisados, 2 `DESIGN.md` comparados com `diff`, blueprint lido); PDF de 9 páginas lido |
| Resultado | **APROVADO** |
| Falhas | Nenhuma ilegível. Encontrados conteúdos que não podem ir para produção (nomes de empresas reais, métricas inventadas, «certificações») |
| Correções | Listados em `REFERENCES-ANALYSIS.md` §6; o seed do blueprint com empresas reais foi substituído por dados de demonstração identificados |
| Regressões | n/a; originais não alterados (`git status` só mostra a pasta como nova) |
| Aprovação | [`REFERENCES-ANALYSIS.md`](REFERENCES-ANALYSIS.md) |

## Etapa 3 — Arquitectura

| Campo | Informação |
|---|---|
| Funcionalidade | Esqueleto Next.js 16.4.3 + TS 6.0.3 + Tailwind 4.3.3 + Prisma 7.10.1, quatro camadas, tokens do design system, regra de fecho de caixa (domínio), health check |
| Data | 2026-11-06 |
| Testes | `npm run lint` (0 erros, 0 avisos) · `npm run typecheck` (0 erros) · `npm test` (**12/12**) · `npm run build` (sucesso: `/`, `/_not-found`, `/api/health`) · teste negativo das fronteiras |
| Resultado | **APROVADO** |
| Falhas | Nenhuma nos testes. Avisos do ambiente: Node x86 em Rosetta no Mac (só desempenho); o build lê um `.env` antigo com credenciais do Neon que está na pasta (ignorado pelo Git) |
| Correções | `.env.local` próprio para desenvolvimento (tem prioridade); `allowScripts` para os scripts de instalação do Prisma |
| Regressões | n/a (primeira versão) |
| Aprovação | Teste negativo: ficheiros temporários em `domain/` e `application/` a importar `next/server` e `@/infra/db/prisma` → **3 erros** `no-restricted-imports` com a mensagem do ADR-011; ficheiros apagados a seguir |

Testes unitários da regra de fecho de caixa (`tests/domain/download-policy.test.ts`):
PAGO + saldo 0 autoriza · PARCIAL/PENDENTE/BLOQUEADO recusam mesmo com saldo 0 · PAGO + 1 cêntimo
recusa · saldo negativo recusa · não protegido passa · sem permissão → FORBIDDEN · outra
organização → NOT_FOUND (não FORBIDDEN) · posse verificada antes do estado financeiro · sem
entregável/projecto → NOT_FOUND · entregável de outro projecto → NOT_FOUND.

## Etapa 4 — Infraestrutura (parte local)

| Campo | Informação |
|---|---|
| Funcionalidade | Postgres 16 + Redis 7 (init, papéis), `/api/health`, imagens Docker `runtime` e `migrate`, `docker-compose.yml` de produção, Nginx |
| Data | 2026-11-06 |
| Testes | Postgres e Redis de desenvolvimento (`compose.dev.yaml`) com os mesmos scripts de init da produção · servidor standalone com Postgres/Redis ligados e desligados · `docker build` das duas imagens · contentor com `--read-only --cap-drop ALL --security-opt no-new-privileges` · imagem `migrate` contra a base · `docker compose config` da stack de produção · `nginx -t` no `nginx:1.28-alpine` com o template |
| Resultado | **APROVADO (local)**. A parte na VPS continua **BLOQUEADA** |
| Falhas | (1) `eslint-plugin-react` não aceita ESLint 10 (aviso de peer). (2) Imagem `migrate`: Prisma não encontra a libssl na imagem slim («failed to detect the libssl/openssl version»); sem migrações não falha, mas o motor de esquema precisa dela assim que houver migrações. (3) Aviso de actualização do npm no log de cada migração. (4) Regressão: `deploy/init-ssl.sh` falhava `bash -n` (apóstrofo em `${2:?…Let's…}`); e, corrido outra vez, apagava também um certificado real |
| Correções | (1) ESLint fixado em 9.39.5 (ADR-011). (2) Nova etapa `prisma-base` com `openssl` para `deps`, `build` e `migrate`; o `runtime` fica sem ela (o adapter `pg` não usa motor nativo). (3) `NPM_CONFIG_UPDATE_NOTIFIER=false`; a migração corre `node_modules/.bin/prisma` em vez de `npx`. (4) Mensagem sem apóstrofo; o certificado provisório leva a marca `.provisorio` e só esse é apagado; com certificado real o script sai sem tocar em nada. Simulação com `docker` falso: os dois ramos comportam-se como previsto |
| Regressões | Depois das correções: lint 0 · typecheck 0 · 12/12 · build OK · as duas imagens reconstruídas e testadas de novo (resultados abaixo) |
| Aprovação | Ver resultados abaixo |

Resultados:

| Verificação | Resultado |
|---|---|
| Postgres | 16.15; extensões `btree_gist`, `pg_trgm`, `pgcrypto`, `unaccent`, `uuid-ossp` |
| Papel `versaostudio_app` | sem SUPERUSER, CREATEDB nem CREATEROLE; `CREATE TABLE` → «permission denied for schema public» |
| Redis | `PONG`; `maxmemory-policy noeviction`; `appendonly yes` |
| `/api/health` | 200 `{"status":"ok","database":true,"cache":true}` · 503 com Redis parado · 503 com Postgres parado · 200 depois de recuperar, sem reiniciar a app |
| Imagem `runtime` | build OK; 408 MB; corre como `node` (uid 1000); sistema de ficheiros só de leitura (`touch /app/x` recusado); sem `openssl` |
| Health check do Docker | `healthy`; `/` → 200; `/api/health` → 200 com `version: local-test` |
| Imagem `migrate` | sai com 0; «No pending migrations to apply»; 0 avisos de libssl ou do npm |
| Portas na stack de produção | só o `nginx` publica (80, 443); `postgres` e `redis` sem portas e só na rede `internal` (`internal: true`); `app` em `internal` + `edge` |
| Nginx | `nginx -t` OK; domínio substituído nos 5 sítios; `$binary_remote_addr` preservado |
| Scripts de deploy | `bash -n` OK nos seis (cinco em `deploy/` + `02-app-role.sh`); nenhum apóstrofo em expansões `${…:?…}`. `shellcheck` não instalado → **NÃO EXECUTADO** |

---

## Checklists de aprovação por módulo

### Infraestrutura (Etapa 4)
- [x] PostgreSQL 16 arranca, extensões criadas (`uuid-ossp`, `pgcrypto`, `btree_gist`, `pg_trgm`, `unaccent`)
- [x] Papel `versaostudio_app` sem SUPERUSER, sem CREATE no esquema
- [x] Redis 7 responde a PING; `noeviction` e AOF activos
- [x] Imagem da aplicação construída; corre como utilizador não-root
- [x] `/api/health` → 200 com base e Redis; 503 sem eles
- [x] Health check do Docker passa a `healthy`
- [x] `nginx -t` aceita a configuração gerada pelo template
- [x] Postgres e Redis sem portas publicadas na stack de produção
- [ ] Na VPS: UFW só 22/80/443, fail2ban activo, SSH só com chave — **BLOQUEADO até haver acesso**

### Base de dados (Etapa 5)
- [ ] Migrações aplicadas do zero numa base vazia
- [ ] Constraint de exclusão das reservas: sobreposição recusada; 12:00→12:00 aceite
- [ ] `UPDATE`/`DELETE` recusados ao papel da aplicação no livro-razão e na auditoria
- [ ] Todas as colunas de data `timestamptz`; dinheiro em `bigint`
- [ ] Isolamento: consultas de uma organização não vêem dados de outra

### Autenticação (Etapa 6)
- [ ] Registo, login, logout, recuperação de senha
- [ ] MFA obrigatório para `/admin`
- [ ] Sessão revogada deixa de funcionar no pedido seguinte
- [ ] Limite de tentativas
- [ ] Matriz de permissões igual a `docs/security/rbac.md`
- [ ] Nenhum segredo no bundle do cliente
