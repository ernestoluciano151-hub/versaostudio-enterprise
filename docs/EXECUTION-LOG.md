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
| Cópia de segurança diária no servidor | CONCLUÍDO | cron 03:15 UTC; recuperação testada em contentor isolado (`deploy/checks/restore-test.sh`): esquema igual à produção |
| Cópia cifrada fora do servidor: código, cifra, testes | CONCLUÍDO | age (chave privada só no Mac) + rclone 1.69.1 (imagem oficial); 4 cenários contra S3 descartável; decifragem no Mac idêntica ao original |
| Envio real para o Cloudflare R2 | CONCLUÍDO | Bucket `versaostudio-backups` configurado pelo responsável (16/11). 1.ª tentativa: falso «OK» com `501 NotImplemented` (rclone 1.60 do Ubuntu + `set -e` ignorado) → corrigido em `71c426a`. Configuração (2 negativos + 1 positivo), envio diário, multipart, credenciais erradas (exit 2), cron em ambiente mínimo e recuperação a partir do R2 aprovados (QUALITY-ASSURANCE, «Cloudflare R2 real») |
| Verificação repetível da infraestrutura | CONCLUÍDO | `deploy/checks/verify.sh`: 42/42 no servidor (inclui a idade da última cópia no R2); 18/18 externas |

## Fase 4 — Ligação

| Tarefa | Estado | Evidência / nota |
|---|---|---|
| Deploy Key só de leitura | CONCLUÍDO | `read_only=true`; push recusado |
| Variáveis de produção | CONCLUÍDO | Geradas na VPS em `/opt/versaostudio/shared/` (600); `APP_DOMAIN`/`APP_URL` = `versaodigitallda.com` |
| Domínio e DNS | CONCLUÍDO | Feito pelo responsável: `versaodigitallda.com` e `www` → `2.31.128.114` (Cloudflare, sem proxy) |
| SSL Let's Encrypt | CONCLUÍDO | Domínio + `www`, válido até 2027-02-14; renovação automática testada (`--dry-run`) |
| Deploy com rollback | CONCLUÍDO | Rollback manual e automático testados duas vezes (16/11) |
| Branch de produção | CONCLUÍDO | `rebuild/hetzner` do GitHub ao contentor; `DEPLOY_BRANCH` obrigatório no deploy |
| Protecção da branch no GitHub | NECESSITA DE APROVAÇÃO | Exige GitHub Pro em repositório privado (custo) |

## Fase 5 — Desenvolvimento

| Tarefa | Estado | Nota |
|---|---|---|
| Regra de fecho de caixa (domínio) | CONCLUÍDO | 12 testes unitários |
| Schema Prisma e migrações | CONCLUÍDO | 61 modelos, migração inicial com invariantes na base ([ADR-012](adr/ADR-012-modelo-de-dados.md)); 48 testes da base + teste de mutação; produção migrada (16/11) com cópia prévia; 8 falhas encontradas e corrigidas, incluindo uma na recuperação (QUALITY-ASSURANCE, Etapa 5) |
| RLS por organização (antecipada da Etapa 8) | CONCLUÍDO | 54 tabelas com RLS forçada; `app_set_tenant` valida o contexto na base; `withTenant` na aplicação; testes com duas organizações; em produção (16/11) ([ADR-013](adr/ADR-013-rls-owner-integridade-financeira.md)) |
| Regra «pelo menos um OWNER activo» | CONCLUÍDO | Domínio (`owner-rule.ts`) e base (triggers diferidos com bloqueio); criação, papéis, desactivação e concorrência testados |
| Integridade financeira | CONCLUÍDO | CHECK + triggers: fatura = linhas = livro-razão, emitida imutável, estornos, notas de crédito, reembolsos; domínio `billing/`; 2 falhas corrigidas (deadlock, fuga entre organizações) |
| Recuperação com permissões e políticas | CONCLUÍDO | `restore-test.sh` 42/42 em produção: RLS, políticas, triggers e privilégios iguais após `pg_restore` + `app-privileges.sql`; `verify.sh` 55/55 (57 com reinício); 63/63 após a capacidade |
| Auditoria das credenciais antigas do Neon | CONCLUÍDO | Sem exposição (Git, projecto, servidor, imagens). Vercel não verificável. Rotação preparada ([`neon-credential-rotation.md`](operations/neon-credential-rotation.md)) |
| Sem Vercel (políticas 9 e 10) | CONCLUÍDO | Código, configuração, CI e servidor sem Vercel. Deploy com testes obrigatórios na imagem: teste negativo bloqueia o build; CI 5/5; `4dcf57a` em produção ([ADR-015](adr/ADR-015-sem-vercel.md)). Integração da Vercel retirada pelo responsável e ambientes «Preview»/«Production» do GitHub apagados (17/11, P-9) |
| Capacidade da CPX32 (política 12) | CONCLUÍDO | Recursos medidos; monitorização a cada 5 min, logrotate, journald (1 GB), cache de build ≤ 3 GB (4,9 GB libertados). `verify.sh` 63/63 ([capacity.md](operations/capacity.md)) |
| Módulo de armazenamento R2 (política 13) | EM EXECUÇÃO | ST-1.2 aprovada (17/11): [`STORAGE-ARCHITECTURE.md`](STORAGE-ARCHITECTURE.md) e [ADR-016](adr/ADR-016-armazenamento-r2.md). ST-2.1 concluída (17/11): serviço, configuração validada no arranque, 14 testes num S3 descartável e **12/12 no bucket real**. ST-2.2 concluída (17/11): bundle sem credenciais, `verify.sh` 68/0 e rotação do token ensaiada (prova real 12/12 antes e depois de revogar o antigo). Fase 2 completa. ST-3.1 e ST-3.2 concluídas (18/11): modelo de ficheiros, estados, chave, referências e RLS impostos na base; `test:db` 203/203; em produção (`a512f55`, scripts em `3aa336e`), `verify.sh` 66/3 (as 3 falhas são o envio das cópias para o R2, P-11). Excepção datada na auditoria até 23/11 ([ADR-017](adr/ADR-017-excepcoes-auditoria-dependencias.md)). Fase 4 aprovada (19/11, «Fase 4 aprovada com os valores da ST-0.4»). **ST-4.1 a ST-4.4 implementadas (19/11):** quotas e consumo impostos na base por trigger (8 envios simultâneos de 3 GB em 20 GB → 6), painel `/admin/armazenamento`, reconciliação diária base ↔ R2; unitários 147/147, `test:db` 264/264, CI 5/5; em produção (`3d55ec3`, `02f0e9b`), `verify.sh` **89/0**, `r2-real-proof.sh` 12/12 ([004-quotas-st4.md](migrations/004-quotas-st4.md)). Fases 4 e 5 aprovadas (19/11, «Sim, aprovo a fase 4 e 5»). **ST-5.1 e ST-5.2 concluídas, ST-5.3 implementada (19/11):** envio directo do browser para o R2 (único até 32 MiB, multipart acima), chave e MIME decididos no servidor, conclusão só depois de `HeadObject`, ETag e assinatura do formato; retoma por `ListParts`; limpeza horária dos abandonados; `/admin/ficheiros`. Unitários 284/284, `test:db` 293/293, 4,5 GB interrompido e retomado, 8/8 mutações apanhadas; em produção (`0ab17ad`), `verify.sh` **91/0**, `r2-real-proof.sh` 16/16. O primeiro deploy (`c27824f`) saiu sem as rotas por causa do `.gitignore`; corrigido com teste e verificação nova ([QA](QUALITY-ASSURANCE.md)). Falta validar a interface em desktop, tablet e telemóvel com sessão. Fase 6 aprovada (19/11, com cinco condições). **ST-6.1 e ST-6.2 concluídas, ST-6.3 implementada sem interface (19/11):** saldo de cada projecto calculado do livro-razão (`app_project_balance`, por moeda), `Project.balanceMinor`/`financialStatus` congelados, download por `GET /api/files/{id}/download` só depois de `file:download`, posse e (cliente) saldo ≤ 0 com factura emitida, URL de 5 min, libertação administrativa com `AuditLog` CRITICAL, CSP no Nginx com o R2 em `connect-src`. Unitários 308/308, `test:db` 317/317, 10/10 mutações, CI 5/5; em produção (`ca560e1`, depois `948e5bf` com o aviso do `deploy.sh`), `verify.sh` **99/0**, `r2-real-proof.sh` 16/16, CSP provada no browser. O primeiro deploy correu o `deploy.sh` anterior e deixou a CSP sem o R2 até ao segundo; o `deploy.sh` passa a avisar ([ADR-019](adr/ADR-019-download-livro-razao-e-csp.md), [QA](QUALITY-ASSURANCE.md)). SHA-256 no servidor e antivírus pendentes antes de os clientes enviarem (ST-8.5, ST-8.6). **Fase 6 aprovada pelo responsável (20/11, «aprovo a fase 6»).** **Fase 7 aprovada (20/11, «Approve phase 7»)** com a [proposta](roadmap/storage-fase-7-proposta.md) e as decisões D1–D5 como propostas. **ST-7.1 a ST-7.3 implementadas (20/11):** biblioteca `/admin/ficheiros` com filtros no URL, pesquisa, detalhe e histórico; categorias (11 iniciais, criar, renomear, desactivar); renomear, mover (mesmo cliente, quota imposta pela base), versões pelo envio da fase 5, eliminação em dois passos (restauro 30 dias, definitiva à mão só pelo OWNER com o nome escrito, ou automática na tarefa horária); a app perdeu `DELETE` em `FileObject` e `FileCategory`. Unitários 362/362, `test:db` 363/363, 11/11 mutações, CI 5/5; em produção (`f2b87b3`), 11 categorias, `verify.sh` **108/0**, `r2-real-proof.sh` 17/17 ([006](migrations/006-biblioteca-st7.md), [ADR-021](adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md), [QA](QUALITY-ASSURANCE.md)). A auditoria do CI falhou com uma advertência nova do `effect` (via Prisma): `effect` forçado a 3.22.4, sem excepção. Uma subida do Next para 16.4.6 antes das duas semanas foi revertida. Falta a validação da interface pelo responsável e a aprovação da fase 7. Desbloqueado (17/11): os 4 pré-requisitos cumpridos, incluindo a decisão de aceitar custo acima dos 10 GB. 30 tarefas em [`roadmap/storage-r2-tasks.md`](roadmap/storage-r2-tasks.md). Testes contra o bucket real dependem do P-3 |
| Autenticação (Better Auth + RBAC 11 papéis) | CONCLUÍDO | **Aprovada pelo responsável (17/11).** Em produção (`f6b2a91`, antes `dbf4771`; hoje `b23775e`): login com TOTP obrigatório, convites, equipa, conta, bootstrap do primeiro OWNER. 67 unitários, 161 da base, CI 5/5, `verify.sh` 63/63 (QUALITY-ASSURANCE, Etapa 6). Falta o responsável criar o primeiro OWNER (P-10) |
| Segredos e bootstrap do OWNER (adenda P-7 + P-10) | CONCLUÍDO | **Fase aprovada pelo responsável (18/11, «Aprovo a fase»).** Arquitectura aprovada (18/11, «Aprovo os dois»), [ADR-018](adr/ADR-018-segredos-em-ficheiros-e-bootstrap-owner.md). Segredos em `/etc/versao-studio/secrets` por Docker secrets, `BETTER_AUTH_SECRET` novo e com versões, rotação sem perder 2FA, `deploy/bootstrap-owner.sh` interactivo e atómico, app sem `app_create_organization`, Nginx sem query string, gitleaks em todo o histórico, manifesto SHA-256 por cópia e prova de recuperação 13/13 com a chave offline. Unitários 111/111, base 213/213, CI 5/5 (`64c5793`, `5231728`, `d75b730`); em produção `d75b730`, `verify.sh` 76/1 (o histórico de alertas do P-11, até 19/11 08:40). Evidência: QUALITY-ASSURANCE. **Rotação do `BETTER_AUTH_SECRET` ensaiada em produção (19/11, aprovada pelo responsável):** versão 2 activa, 2 2FA recifrados, versão 1 retirada. Login com TOTP depois da rotação: **confirmado no OWNER do bootstrap** (19/11 14:36:50 UTC, iPhone, `LOGIN_SUCCESS` + `MFA_VERIFIED`); falta o OWNER de reserva (última entrada 19/11 02:32 UTC, antes da rotação). **Segunda rotação, v2 → v3 (19/11 ~20:50 UTC, aprovada com seis condições):** cópia protegida do ficheiro anterior, impressão da versão 3 `acde399d6dfb`, 2 2FA recifrados e verificados só com a versão 3 (20 códigos de recuperação), `verify.sh` 102/0 em `bac29f0`, sessões anteriores inválidas. Entrada com palavra-passe e TOTP confirmada nas duas contas OWNER (20/11 07:23 e 07:24 UTC, `LOGIN_SUCCESS` + `MFA_VERIFIED`); só depois `retire` (versão 2 fora) e `forget` (cópia apagada); `verify.sh` 102/0 ([QA](QUALITY-ASSURANCE.md)). **Incidente de 19/11** («Algo correu mal» na entrada do primeiro OWNER, 14:34 UTC): causa sem prova porque os logs se perderam no deploy; corrigidos o bloqueio do 2FA após 5 códigos errados (subia como erro do servidor), as excepções inesperadas da entrada (agora registadas), a página aberta antes de um deploy e os logs da app (journald) ([QA](QUALITY-ASSURANCE.md)) |
| Site público, portal, backoffice, CRM, reservas, facturação, R2 | PENDENTE | Por ordem do protocolo de qualidade |

---

## Pendências que dependem do responsável

| # | O quê | Bloqueia |
|---|---|---|
| P-3 | ~~Bucket R2 para cópias~~ feito (16/11). ~~Bucket e token da aplicação~~ feitos (16/11, `versaostudio-app`). ~~Variáveis `R2_FILES_*` em `shared/app.env`~~ feitas (17/11) | Entregas a clientes |
| P-4 | ~~Mover o `.env` antigo~~ feito (16/11). Auditoria (16/11): sem exposição encontrada. Falta: verificar a Vercel e apagar o projecto Neon ou rodar a palavra-passe — passos em [`neon-credential-rotation.md`](operations/neon-credential-rotation.md) | Higiene de segredos |
| P-7 | **Resolvido a 19/11.** Implementado a 18/11 (ADR-018). **Gestor de palavras-passe: feito e verificado a 19/11** (linha `AGE-SECRET-KEY-1…` no campo palavra-passe; a chave pública derivada da cópia do gestor tem a impressão `3ce538f2e8f2`, a mesma do manifesto das cópias). **Cópia física:** guardada fora do escritório, em local seguro (confirmado pelo responsável a 19/11). O `BETTER_AUTH_SECRET` já não precisa de cópia (perdê-lo só obriga a novo login e novo 2FA). Opcional: regra de retenção (bucket lock) no `versaostudio-backups`, para que nem o token das cópias apague cópias com menos de 35 dias. **Preparado a 19/11 (`83b39cf`):** nome único por cópia, envio recusado se o nome existir, limpeza só a partir dos 36 dias. O bucket lock deve cobrir só `daily/`, `pre-deploy/` e `manual/` (o `_teste/` é usado pela reconfiguração do token). **Reconfirmado a 19/11 (fase 6):** 20 objectos, nenhum sobrescrito (data do R2 1–7 s depois da hora no nome), única eliminação aos 36 dias por prefixo. Falta o responsável confirmar no painel que nenhuma regra de ciclo de vida do bucket apaga antes dos 36 dias, e activar o lock | Recuperação se o Mac se perder |
| P-10 | ~~Primeiro OWNER~~ feito pelo responsável (19/11): `bootstrap.owner` às 10:36 UTC de 18/11; login e 2FA a 19/11 02:09–02:11; um segundo membro convidado como CONTENT_MANAGER, com 2FA. Recuperação de palavra-passe pelo link emitido pelo OWNER testada (o pedido por e-mail recusa enquanto o e-mail não estiver configurado). Segundo membro promovido a OWNER de reserva a 19/11 02:31 (`membership.change_role` CRITICAL): 2 OWNER activos, ambos com 2FA | — |
| P-8 | Avaliar GitHub Pro (protecção da branch de produção). Não obrigatório (decisão do responsável, 16/11); mitigação actual: deploy só de `rebuild/hetzner`, Deploy Key só de leitura, nunca `push --force` | Protecção contra force push/remoção |
| P-9 | ~~Apagar o projecto na Vercel e retirar o repositório da aplicação GitHub da Vercel~~ feito pelo responsável (16/11); nenhum deploy da Vercel desde então. ~~Ambientes «Preview» e «Production» do GitHub~~ apagados com autorização (17/11). **Resolvido** | — |
| P-11 | **Resolvido a 19/11.** ~~Cópias fora do servidor paradas desde 17/11 (401)~~ resolvido a 18/11. ~~Token da app~~ recolocado pelo responsável a 18/11 no esquema do ADR-018: `R2_FILES_ENDPOINT`, `R2_FILES_BUCKET=versaostudio-app` e `R2_FILES_ACCESS_KEY_ID` no `app.env`; chave secreta em `/etc/versao-studio/secrets` (64 hex, root:deploy 440), app recriada depois. Verificado a 19/11 02:25 UTC: `verify.sh` 79/1 (secção de armazenamento toda PASS; a falha é o histórico de alertas do P-11, até 08:40), `r2-real-proof.sh` **12/12** no bucket real. Token antigo `versaostudio-app-rw-2026-11` apagado na Cloudflare pelo responsável a 19/11; activos só `versaostudio-app-rw-2026-11b` (só `versaostudio-app`) e `versaostudio-backups-rw-2026-11` (só `versaostudio-backups`). Reverificado depois, a 19/11 09:34 UTC: `r2-real-proof.sh` **12/12** com o token novo e `verify.sh` **80/0** (o histórico de alertas já saiu da janela). **Resolvido** | — |
| P-5 | Autorizações de clientes para aparecer no site (REFERENCES-ANALYSIS §8) | Portefólio |
| P-6 | Credenciais EMIS GPO (pedido ao banco) | Pagamentos |
| P-12 | **Resolvido a 19/11:** conta no Resend, domínio `versaodigitallda.com` verificado, chave colocada com `configure-email.sh set`, e-mail de teste recebido pelo responsável. Opcional: registo DMARC. Antes: criar a conta no Resend (plano gratuito), adicionar o domínio de envio (sugestão `mail.versaodigitallda.com`) e pôr no DNS os registos que o Resend mostrar; criar uma chave só de envio para esse domínio; no servidor, `deploy/configure-email.sh set` e depois `test <e-mail>`. O código já está em produção, desligado | Recuperação de palavra-passe por e-mail |
