# Registo de execução — reconstrução na Hetzner

Estado real de cada tarefa. Evidência dos testes: [`QUALITY-ASSURANCE.md`](QUALITY-ASSURANCE.md).
Estados: PENDENTE · EM EXECUÇÃO · CONCLUÍDO · BLOQUEADO · NECESSITA DE APROVAÇÃO.
Nenhuma tarefa é marcada CONCLUÍDO sem evidência.

**Branch:** `rebuild/hetzner` · **Decisão:** [ADR-011](adr/ADR-011-hetzner-reconstrucao.md)

---

## Fase 1 — Protecção do GitHub

| Tarefa | Estado | Evidência / nota |
|---|---|---|
| Identificar repositório, branch e remote | CONCLUÍDO | `ernestoluciano151-hub/versaostudio-enterprise`, branch `infra/prisma-neon`, remote HTTPS |
| Instalar e autenticar o GitHub CLI | CONCLUÍDO | `gh` 2.103.3 oficial (checksum e assinatura verificados); login pelo responsável; permissão `ADMIN` |
| Tornar privado | CONCLUÍDO | `PUBLIC` → `PRIVATE` (2026-11-06); API e raw sem login → 404 |

## Fase 2 — Arquitectura

| Tarefa | Estado | Evidência / nota |
|---|---|---|
| Análise das referências | CONCLUÍDO | [`REFERENCES-ANALYSIS.md`](REFERENCES-ANALYSIS.md) |
| Stack e versões | CONCLUÍDO | ADR-011 §2.2; ESLint fixado em 9.39.5 (o plugin React ainda não suporta o 10) |
| Branch de reconstrução; código anterior removido | CONCLUÍDO | `rebuild/hetzner`; histórico intacto em `main` e `infra/prisma-neon` |
| Next.js + TypeScript + Tailwind + Prisma + quatro camadas | CONCLUÍDO | lint, typecheck, 12 testes, build |
| Regra de fronteiras entre camadas no lint | CONCLUÍDO | Teste negativo: importações proibidas recusadas |

## Fase 3 — Infraestrutura

| Tarefa | Estado | Evidência / nota |
|---|---|---|
| `Dockerfile` multi-stage, não-root, health check | CONCLUÍDO | Imagens `runtime` e `migrate` testadas: utilizador `node`, só leitura, `healthy`; libssl adicionada à etapa do Prisma |
| `docker-compose.yml` (Postgres 16, Redis 7, app, Nginx, certbot; redes interna/edge) | CONCLUÍDO | Stack completa em produção na VPS; só o Nginx publica 80/443 (portas internas fechadas vistas de fora) |
| Init do Postgres: extensões + papel `versaostudio_app` | CONCLUÍDO | Testado localmente: 5 extensões; papel sem superuser; `CREATE TABLE` recusado |
| Redis `noeviction` + AOF | CONCLUÍDO | Testado localmente |
| `/api/health` | CONCLUÍDO | 200 com tudo; 503 sem Redis; 503 sem Postgres; recupera sozinho |
| Nginx (TLS, cabeçalhos, limites, ACME) | CONCLUÍDO | `nginx -t` com o template gerado: OK |
| `hetzner-setup.sh`, `harden-ssh.sh`, `deploy.sh`, `backup.sh`, `init-ssl.sh` | CONCLUÍDO | Executados na VPS; 8 falhas encontradas e corrigidas (QUALITY-ASSURANCE, Etapa 4 VPS) |
| Preparar a VPS (Ubuntu, UFW, fail2ban, Docker, utilizador) | CONCLUÍDO | `2.31.128.114`, Ubuntu 26.04.1 LTS; Docker 29.9.3; UFW 22/80/443; fail2ban; utilizador `deploy`; SSH só com chave, root desligado |
| Cópia de segurança diária no servidor | CONCLUÍDO | cron 03:15 UTC; restauro testado numa base à parte |
| Cópia de segurança fora do servidor (cifrada) | PENDENTE | Precisa de um bucket R2 separado e credenciais |

## Fase 4 — Ligação

| Tarefa | Estado | Evidência / nota |
|---|---|---|
| Deploy Key só de leitura | CONCLUÍDO | `read_only=true`; push recusado |
| Variáveis de produção | CONCLUÍDO | Geradas na VPS em `/opt/versaostudio/shared/` (600); `APP_DOMAIN`/`APP_URL` = `versaodigitallda.com` |
| Domínio e DNS | CONCLUÍDO | Feito pelo responsável: `versaodigitallda.com` e `www` → `2.31.128.114` (Cloudflare, sem proxy) |
| SSL Let's Encrypt | CONCLUÍDO | Domínio + `www`, válido até 2027-02-14; renovação automática testada (`--dry-run`) |
| Deploy com rollback | CONCLUÍDO | Branch `rebuild/hetzner` em produção; rollback manual e automático testados |

## Fase 5 — Desenvolvimento

| Tarefa | Estado | Nota |
|---|---|---|
| Regra de fecho de caixa (domínio) | CONCLUÍDO | 12 testes unitários |
| Schema Prisma e migrações | PENDENTE | Próxima etapa (Etapa 5 do quality gate) |
| Autenticação (Better Auth + RBAC 11 papéis) | PENDENTE | |
| Site público, portal, backoffice, CRM, reservas, facturação, R2 | PENDENTE | Por ordem do protocolo de qualidade |

---

## Pendências que dependem do responsável

| # | O quê | Bloqueia |
|---|---|---|
| P-3 | Conta e bucket Cloudflare R2 + chaves de API | Entregas, cópias fora do servidor |
| P-4 | Mover para fora do projecto o `.env` antigo com credenciais reais do Neon | Higiene de segredos |
| P-5 | Autorizações de clientes para aparecer no site (REFERENCES-ANALYSIS §8) | Portefólio |
| P-6 | Credenciais EMIS GPO (pedido ao banco) | Pagamentos |
