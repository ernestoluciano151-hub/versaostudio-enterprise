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
| 4 | Infraestrutura | Serviços e health checks aprovados | ✅ APROVADO (revisão final, incluindo o envio real para o R2 e a recuperação a partir dele) | 2026-11-16 |
| 5 | Base de dados | Migrações e testes aprovados | ✅ APROVADO (61 modelos; invariantes na base; produção migrada; recuperação com tabelas reais) | 2026-11-16 |
| 5-A | Revisão de segurança e integridade (pedido do responsável) | RLS, OWNER, finanças, recuperação e credenciais aprovados | ✅ APROVADO (130 testes da base; produção com RLS; recuperação 42/42) — aguarda aprovação do responsável | 2026-11-16 |
| 5-B | Sem Vercel e capacidade da CPX32 (políticas 9, 10 e 12) | Sem dependência da Vercel; deploy com testes obrigatórios; monitorização e limpeza | ✅ APROVADA (falta P-9, acção do responsável na Vercel/GitHub) | 2026-11-16 |
| 6 | Autenticação | Testes de segurança aprovados | ✅ APROVADA pelo responsável (em produção; falta o responsável criar o primeiro OWNER, P-10) | 2026-11-17 |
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

## Etapa 4 — Infraestrutura (VPS Hetzner)

| Campo | Informação |
|---|---|
| Funcionalidade | Servidor `2.31.128.114` (Hetzner FSN1, 4 vCPU AMD EPYC, 7,6 GB RAM, 150 GB) preparado; stack completa em produção em `https://versaodigitallda.com` |
| Data | 2026-11-16 |
| Testes | Ver resultados abaixo: SSH, firewall, Deploy Key, deploy, HTTPS e cabeçalhos vistos de fora, portas, rollback manual e automático, cópia de segurança com restauro, renovação do certificado |
| Resultado | **APROVADO** |
| Falhas | (1) O servidor tem Ubuntu **26.04.1 LTS**; o script só aceitava 24.04. (2) 1.º deploy: health 503, papel `versaostudio_app` inexistente. O Compose monta os segredos com as permissões do anfitrião (600, `deploy`) e o init do Postgres corre como `postgres` (uid 70): o `02-app-role.sh` não lia a palavra-passe e o init parou a meio. O teste local não apanhou porque o `compose.dev.yaml` passa as palavras-passe por variáveis de ambiente. (3) `compose run certbot certonly` ignorava os argumentos (o entrypoint do serviço é o ciclo de renovação). (4) 1.º pedido ao Let's Encrypt: «Connection refused». O `deploy.sh` arrancava o Nginx sem certificado (ciclo de reinício) e o `init-ssl.sh` apagava o provisório antes de o Nginx o carregar. (5) O `git checkout` dentro do `deploy.sh` substituía o próprio script a meio; o bash continuou a ler o ficheiro novo e correu uma linha fora de contexto. (6) `compose run` sem `-T` lia o stdin de quem chama. (7) A mensagem de rollback repetia a versão. (8) A linha de cron do README para recarregar o Nginx não definia `APP_TAG` (exigido pelo compose) |
| Correções | (1) Aceita 24.04 e 26.04 (o repositório da Docker tem as duas). (2) `pg_*_password` com grupo 70 e modo 640; erro explícito no `02-app-role.sh`. Testado num projecto Compose descartável (`vstest`, volume próprio, removido no fim); na produção o papel foi criado correndo o mesmo script como `postgres`, **sem apagar o volume**. (3) `--entrypoint certbot`. (4) O deploy só arranca o Nginx com certificado; o `init-ssl.sh` espera pelo 404 no caminho ACME, faz um ensaio no servidor de testes e repõe o provisório se o pedido real falhar. (5) Script dentro de `{ … exit; }`, provado com um script que se reescreve. (6) `-T </dev/null` em todos os `compose run`. (7) Mensagem com `if`. (8) Linha corrigida e instalada |
| Regressões | Seis deploys na VPS, os últimos três sem erros; rollback testado depois de todas as correções; site 200 no fim |
| Aprovação | Ver resultados abaixo |

Resultados:

| Verificação | Resultado |
|---|---|
| SSH | Só chave: root recusado (`Permission denied (publickey)`), palavra-passe não oferecida; valores efectivos do `sshd -T`: `permitrootlogin no`, `passwordauthentication no`, `authenticationmethods publickey`. Endurecido com uma sessão root aberta em paralelo, fechada só no fim |
| Firewall | UFW activo, só 22/80/443 (IPv4 e IPv6); fail2ban com a jail `sshd`; swap 2 GB; fuso UTC; actualizações automáticas activas |
| Portas vistas de fora | 22, 80, 443 abertas; 3000, 5432, 5433, 6379, 6380 fechadas |
| Deploy Key | Só leitura (`read_only=true` na API do GitHub); clone OK; `git push --dry-run` recusado |
| Segredos | Gerados no servidor; `shared/` 700, ficheiros 600 (`pg_*` 640 grupo 70); nada no Git |
| HTTPS | `https://versaodigitallda.com/` → 200, `lang="pt-AO"`, `robots: noindex, nofollow`. HTTP → 301 para HTTPS (caminho e query preservados); `www` (HTTP e HTTPS) → 301 para o domínio principal |
| Certificado | Let's Encrypt (YE1), ECDSA, `versaodigitallda.com` + `www`, válido até 2027-02-14; renovação `--dry-run` com sucesso (≈5 min à espera do servidor de testes) |
| TLS | 1.0 e 1.1 recusados pelo servidor (`alert protocol version`); 1.2 e 1.3 aceites |
| Cabeçalhos | HSTS `max-age=31536000; includeSubDomains`, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; `Server: nginx` sem versão; sem `X-Powered-By`. CSP ainda não definida (etapa 7) |
| Anfitriões desconhecidos | Por IP em HTTP: ligação fechada sem resposta (444); por IP em HTTPS: handshake recusado |
| `/api/health` | De fora → 404; dentro → 200 `{"database":true,"cache":true}` |
| Contentor `app` | `node`, raiz só de leitura, `cap_drop ALL`, `no-new-privileges`, `restart: unless-stopped`; 70 MB de RAM |
| Memória | 1,2 GB usados de 7,6 GB com a stack completa |
| Rollback manual | `deploy.sh 2a34d1b` → versão anterior `healthy` |
| Rollback automático | `HEALTH_TIMEOUT=5` força a falha → «Rollback para 2a34d1ba717f», saída 1, versão anterior `healthy`; deploy seguinte volta à actual |
| Cópia de segurança | `backup.sh` OK (verificada com `pg_restore --list`); restauro numa base à parte (`versaostudio_restore_test`) com as 6 extensões, base de teste apagada no fim |
| Tarefas agendadas | `crontab` do `deploy`: cópia diária às 03:15 UTC; recarga do Nginx às 04:00 UTC (linha testada) |
| Cópia fora do servidor | Ver «Revisão final do Gate 4» |


## Etapa 4 — Revisão final (pedido do responsável, 2026-11-16)

| Campo | Informação |
|---|---|
| Funcionalidade | (1) cópia cifrada fora do servidor; (2) `.env` antigo e histórico Git; (3) branch de produção; (4) nova verificação de HTTPS, Nginx, Compose, Postgres, Redis e rollback; (5) recuperação de cópia |
| Data | 2026-11-16 |
| Testes | `deploy/checks/verify.sh --com-reinicio` (39 verificações no servidor) · 18 verificações externas a partir do Mac · rollback manual e automático · teste de cópia fora do servidor contra um S3 descartável (4 cenários) + decifragem no Mac · `deploy/checks/restore-test.sh` (17 verificações, contentor sem rede) · pesquisa de segredos em todo o histórico Git |
| Resultado | **APROVADO**, incluindo o envio real para o Cloudflare R2 (ver «Cloudflare R2 real» abaixo) |
| Falhas | (1) `deploy.sh` sem `DEPLOY_BRANCH` assumia `main` em silêncio (código e migrações antigas); a fixação só existia no `compose.env` deste servidor. (2) MinIO deixou de publicar imagens no Docker Hub; o primeiro teste correu sem servidor S3. (3) `backup.sh`: chamado em `if offsite`, o bash ignorava o `set -e` dentro do passo do R2 e um envio falhado deixava correr os passos seguintes. (4) Restauro num Postgres «limpo» falhava em `GRANT … TO versaostudio_app`: o dump não leva papéis, e o README não o dizia. (5) Falhas dos próprios testes, sem efeito no sistema: parênteses a mais nas verificações do Compose; contagem exacta de uma linha que o OpenSSL imprime duas vezes; uma reserva «encostada» que afinal se sobrepunha (a constraint recusou-a correctamente); `pkill -f` que apanhou a própria sessão |
| Correções | (1) `deploy.sh` recusa correr sem `DEPLOY_BRANCH`; `hetzner-setup.sh` escreve-o. (2) Teste refeito com `rclone serve s3` (imagem oficial `rclone/rclone:1.69.1`, só 127.0.0.1, em memória). (3) O passo do R2 corre fora de condição; com credenciais erradas pára agora no envio. (4) README: num servidor novo, inicializar o Postgres com `deploy/postgres/init/` antes do `pg_restore`; o teste de recuperação faz exactamente isso. (5) Testes corrigidos e repetidos |
| Regressões | lint 0 · typecheck 0 · 12/12 · build OK (agora só lê `.env.local`) · 3 deploys na VPS sem erros · site 200 no fim |
| Aprovação | Ver resultados abaixo |

| Verificação | Resultado |
|---|---|
| Credenciais do Neon no Git | **Nunca entraram**. Os valores reais (palavra-passe e endpoint) foram procurados em todas as versões de todos os ficheiros, em 9 refs (branches e pull requests) e 16 commits: 0 ocorrências. O `.env.save` versionado em `569a6e5` tinha só exemplos (`ep-nome-123`, `user:password`). As 15 URLs com palavra-passe do histórico são exemplos `user:password`; os 14 `sk_live_` são a regra do CI que os bloqueia |
| `.env` antigo | Movido (não apagado) com `.env.save` para `~/.config/versaostudio/legacy-neon/` (700/600), checksums iguais. No projecto ficam `.env.example` e `.env.local` |
| Rotação | Não obrigatória (sem exposição no Git). Recomendada por higiene: o projecto Neon já não é usado |
| Branch de produção | GitHub = clone no servidor = `current_sha` = imagem em execução = versão reportada pela app; `DEPLOY_BRANCH=rebuild/hetzner`; deploy sem `DEPLOY_BRANCH` recusa (exit 1, antes de git e docker) |
| Protecção da branch no GitHub | **NÃO DISPONÍVEL** no plano actual: regras de protecção em repositórios privados exigem GitHub Pro (API: 403). Mitigação: Deploy Key só de leitura; escrita só pela conta do responsável |
| Compose (15) | Só o nginx publica (80, 443); `internal: true`; Postgres e Redis só em `internal`; nginx só em `edge` e não resolve `postgres` nem `redis`; `unless-stopped` em todos; healthchecks; 4 volumes; app `node`/só leitura/`cap_drop ALL` |
| Postgres (8) | 16; 5 extensões; papel da app sem privilégios e sem `CREATE TABLE`; login TCP; UTC; 1GB/60; `scram-sha-256` |
| Redis (4) | `PONG`; `noeviction`; AOF; 256 MB |
| Nginx e certificado (3) | `nginx -t`; 89 dias de validade; sem certificado provisório |
| Sistema (7) | UFW 22/80/443; fail2ban; `sshd` sem root e sem palavra-passe; Docker no arranque; 2 crons; `DEPLOY_BRANCH`; `shared/` e `secrets/` 700 |
| Política de reinício | Processo da app morto pelo anfitrião (`kill -9`): o contentor reiniciou sozinho (1 reinício) e voltou a `healthy` |
| Externo (18) | HTTPS 200; HTTP e `www` → 301 com caminho e query; `/api/health` 404; IP: 444 em HTTP e handshake recusado em HTTPS; HSTS, `nosniff`, `DENY`, `Referrer-Policy`; `Server: nginx` sem versão; `pt-AO` e `noindex`; Let's Encrypt com domínio + `www`; TLS 1.2 (`ECDHE-ECDSA-AES256-GCM-SHA384`) e 1.3; 3000/5432/6379 fechadas |
| Rollback | Manual (`deploy.sh $(cat previous_tag)`) → `9080ff1` saudável; automático (`HEALTH_TIMEOUT=5`) → «Rollback para 9080ff1f7f3b», exit 1, saudável; regresso a `51151ce` saudável; site 200 em todos os passos |
| Cópia fora do servidor (lógica) | Contra S3 descartável: sucesso (exit 0, objecto `age-encryption.org/v1`, sem texto do dump visível, nenhum `.age` deixado no disco); credenciais erradas (exit 2, cópia local mantida); pre-deploy com falha (exit 0 + aviso); R2 por configurar (exit 3) |
| Cifra | Chave privada só no Mac (600), nenhuma no servidor; objecto enviado decifrado no Mac **idêntico** ao dump do servidor; outra chave não decifra |
| Cópia fora do servidor (R2 real) | **APROVADO** — ver secção seguinte |
| Recuperação da cópia real | Postgres 16 isolado (`--network none`) inicializado com os scripts do repositório; `pg_restore` OK; esquema restaurado = esquema de produção (md5 igual); 5 extensões; produção intacta (413 objectos antes e depois) |
| Recuperação de conteúdo | Dados sintéticos só no contentor isolado (20 001 pagamentos, 1 000 reservas): contagens e checksums iguais; `bigint` máximo, acentos e `timestamptz` preservados; constraint de exclusão restaurada, sobreposição recusada, reserva encostada aceite. Com tabelas reais (Etapa 5) repete-se com `deploy/checks/restore-test.sh` |
| `shellcheck` | **NÃO EXECUTADO** (não instalado no Mac) |


### Cloudflare R2 real (2026-11-16)

Bucket `versaostudio-backups` (jurisdição normal), token só com leitura e escrita nesse bucket,
credenciais escritas pelo responsável no servidor (`shared/secrets/r2_backup.env`, 600) — nunca
passaram pelo chat nem pelo Git.

| Campo | Informação |
|---|---|
| Falhas | (6) **Falso sucesso no `configure-offsite-backup.sh`**: na primeira configuração o rclone deu `501 NotImplemented` e o script respondeu «Configurado … OK». Causa dupla: o teste corria em `( … ) \|\| die`, onde o bash ignora o `set -e`, por isso o erro do envio não parava o teste; e o rclone 1.60 do Ubuntu é incompatível com o R2: envia os dados mas termina com erro num pedido posterior que o R2 não implementa (todos os modos de envio, com e sem ACL; o 1.69.1 não tem o problema). (7) Falha de um teste: a verificação de credenciais na lista de processos punha a própria credencial na linha de comandos do `grep` e encontrava-se a si mesma |
| Correções | (6) `deploy/lib/r2.sh` partilhado pelos dois scripts: rclone pela imagem oficial `rclone/rclone:1.69.1` (versão fixa), credenciais passadas ao contentor pelo nome da variável; cada passo do teste e do envio verifica o próprio resultado (`\|\| exit 1`), sem depender do `set -e`; `rclone` retirado do apt no `hetzner-setup.sh` e removido do servidor. Commit `71c426a`, instalado com `deploy.sh`. (7) Comparação feita dentro do bash (`[[ … ]]`), sem processo externo, e confirmado que o processo do rclone estava visível nas mesmas amostras |
| Regressões | `verify.sh --com-reinicio` 42/42 (3 verificações novas do R2); HTTPS 200, HTTP e `www` → 301, `/api/health` 404 de fora |

| Verificação | Resultado |
|---|---|
| Configuração com secret errado | Recusada (exit 1, `SignatureDoesNotMatch`, «o teste ao bucket falhou; nada foi guardado»); sem «Configurado»; ficheiro existente intacto (sha256 igual); nenhum temporário deixado |
| Configuração com bucket inexistente | Recusada (exit 1, `AccessDenied`); ficheiro existente intacto |
| Configuração com os valores certos | Aceite (exit 0): escrita, leitura e apagamento OK; ficheiro igual ao anterior; 600 `deploy`; objecto de teste apagado do bucket |
| `backup.sh` diário real | Exit 0; marca `last_offsite_backup` escrita; objecto `daily/…-daily.dump.age` no R2 com o tamanho local (4 182 bytes); começa por `age-encryption.org/v1`; nenhum `.age` deixado no servidor |
| Envio multipart | 12 MB em partes de 5 MB: exit 0, sha256 descarregado = enviado. 30 MB: exit 0 |
| Credenciais fora da lista de processos | 19 amostras de `ps` durante um envio de 30 MB: processo do rclone visível em 17, credenciais em 0 |
| `backup.sh` com credenciais erradas | Exit 2 («envio para o R2 falhou; a cópia local está em …»); marca não actualizada; nada enviado |
| Linha do cron em ambiente mínimo | `env -i PATH=/usr/bin:/bin` com a linha exacta do crontab: exit 0, marca actualizada, novo objecto no R2 |
| Recuperação a partir do R2 | Objecto descarregado do R2 → decifrado no Mac com a chave privada (`PGDMP`) → sha256 **igual** ao dump local do servidor; outra chave recusada → os bytes decifrados restaurados num Postgres 16 isolado (`--network none`, init do repositório): `pg_restore` exit 0, esquema igual ao de produção (md5), 5 extensões; produção intacta (413 objectos antes e depois); contentor e cópias decifradas apagados |


## Etapa 5 — Base de dados (2026-11-16)

| Campo | Informação |
|---|---|
| Funcionalidade | Esquema Prisma (61 modelos, 46 enums) e migração inicial com invariantes na base. Decisões: [ADR-012](adr/ADR-012-modelo-de-dados.md) |
| Data | 2026-11-16 |
| Testes | `npm run test:db` (48 testes, Postgres 16 descartável com os scripts de init, `migrate deploy` do zero) · teste de mutação (os mesmos testes sem os invariantes) · `deploy/checks/migration-guard-test.sh` (20) · `deploy/checks/verify.sh --com-reinicio` (49) · `deploy/checks/restore-test.sh` com as tabelas reais (30) · rollback manual e automático · verificação do catálogo em produção · lint, typecheck, 12 testes unitários, build |
| Resultado | **APROVADO** |
| Aprovação | Pendente do responsável (pedido no relatório final da etapa) |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | Revisão do esquema de referência (fase anterior): dinheiro em `Int` (tecto ≈ 21,5 M Kz); tabelas-filhas sem `organizationId` e FK só por `id` (uma reserva de B podia apontar para o cliente de A); identidade no formato NextAuth; `SetNull` em relações das tabelas imutáveis | ADR-012: `BigInt`; `organizationId` + FK compostas; formato do Better Auth 1.7.15 confirmado com `getAuthTables()`; `Restrict` |
| 2 | `prisma validate`: relações 1:1 compostas sem chave única composta (2 erros) | `@@unique([organizationId, paymentId])` |
| 3 | O detector de migrações destrutivas do `deploy.sh` bloquearia esta migração: via `TRUNCATE` na própria protecção (`REVOKE … TRUNCATE ON`) | `deploy/lib/migration-guard.sh`: ignora comentários, só reconhece instruções que apagam dados; teste com 20 casos |
| 4 | A 1.ª versão desse detector dependia do `pipefail` de quem a chamava (falso positivo noutro shell) | Resultado vindo do `grep`; 2 casos de teste sem `pipefail` |
| 5 | 1.º deploy parado pelo detector **antigo**: o `deploy.sh` lê-se antes do `git checkout` (desenho da Etapa 4) | Paragem segura antes da cópia e das migrações; produção intacta (versão anterior, 0 tabelas, site 200); 2.º deploy com o detector novo |
| 6 | **Recuperação perdia uma protecção:** num servidor novo, os privilégios por omissão do `02-app-role.sh` davam UPDATE/DELETE em cada tabela criada pelo `pg_restore`, e o dump só acrescenta GRANTs. O livro-razão e a auditoria voltavam a aceitar UPDATE/DELETE da aplicação (o trigger continuou a recusar). O teste da Etapa 4 não o via: comparava com `--no-privileges` | `deploy/postgres/app-privileges.sql` (idempotente; lista das tabelas só de acrescentar lida dos triggers; `_prisma_migrations` só do dono), corrido em todos os deploys e obrigatório após `pg_restore` (README §5); `restore-test.sh` compara esquema **e** privilégios; `verify.sh` verifica-os; `tests/db/restore.test.ts` reproduz a falha e prova a correcção |
| 7 | O novo passo do `deploy.sh` chamava o Compose sem `APP_TAG` (o mesmo erro numa aplicação manual minha, apanhado pelo `verify.sh`) | `APP_TAG="$TAG"` como no resto do script; paragem antes de trocar a app (versão em curso intacta); depois dois deploys seguidos com exit 0 |
| 8 | Falhas dos próprios testes: número de colunas de moeda estimado (20; são 14); tipo `ProcessEnv` no arranque dos testes; INSERT com 7 colunas e 6 valores no teste de FK do `restore-test.sh`; teste de restauro dependente da ordem dos ficheiros | Valor exacto; tipo corrigido; INSERT corrigido e erro verificado pelo nome da constraint; dados próprios no teste |

### Evidência

| Verificação | Resultado |
|---|---|
| Migração do zero | Contentor novo com `deploy/postgres/init/` → `prisma migrate deploy` → 61 tabelas; em produção, a mesma migração com cópia antes (local + R2 cifrada) |
| Desvio esquema ↔ base | `prisma migrate diff` da base migrada para o esquema: migração vazia |
| Tipos (catálogo) | 0 colunas `timestamp` sem fuso; 0 `real`/`double`/`numeric`; 37 colunas `*Minor`, todas `bigint` com CHECK ≥ 0; 14 colunas de moeda com CHECK ISO-4217 |
| Isolamento (catálogo) | Só 11 tabelas sem `organizationId NOT NULL`, todas globais por desenho; nenhuma FK entre tabelas de negócio sem `organizationId` (66 FK compostas) |
| Isolamento (dados) | Recusado com FK: reserva de B com cliente de A, ocupação de B com recurso de A, entregável de B no projecto de A, movimento de B com pagamento de A, fatura de B com cliente de A, acesso ao portal de B ao cliente de A, estorno de B de um movimento de A. Consulta Prisma filtrada por B só devolve B |
| Reservas | Sobreposição recusada (`23P01`), também com o mesmo instante noutro fuso; 12:00→12:00 aceite; outro recurso aceite; cancelar liberta; intervalo vazio/invertido recusado; duas transacções simultâneas: só uma confirma |
| Dinheiro | `9 223 372 036 854 775 807` pelo Prisma sem perda (`bigint` em TS); negativos, zero em pagamentos, `aoa`/`KZ`, reembolso > pago recusados; projecto `PAGO` só com saldo 0; fatura emitida exige número único |
| Só de acrescentar | LedgerEntry, AuditLog, AuthEvent, FileAccessLog: a aplicação insere e lê; UPDATE/DELETE/TRUNCATE `42501`; o dono também é recusado pelo trigger; apagar uma organização com movimentos é recusado; correcção = nova entrada com `reversalOfId` |
| Outras regras | CLIENT nunca membro da equipa; papel inexistente recusado; 08:00 Luanda = 07:00 UTC; disponibilidade (semanal OU data, HH:MM, ordem); limite de downloads; SHA-256 |
| Teste de mutação | Sem a parte 2 da migração (CHECK, exclusão, só de acrescentar): **25 testes falham**. Os testes não passam por acaso |
| Produção (catálogo, só leitura) | 61 tabelas, 85 CHECK, 1 exclusão, 66 FK compostas, 37 `bigint`, 0 sem fuso; aplicação com só INSERT/SELECT nas 4 tabelas, sem acesso a `_prisma_migrations`, sem CREATE; 0 linhas de dados |
| Recuperação com tabelas reais | Cópia de produção num Postgres isolado sem rede → esquema **e privilégios** iguais à produção → dados sintéticos só no contentor (500 clientes, 5 000 reservas e ocupações, 20 001 pagamentos e movimentos, 5 000 registos de auditoria) → dump → restauro: contagens e checksums iguais em 9 tabelas; `bigint` máximo, acentos e instante preservados; exclusão, trigger, privilégios e FK composta funcionam após o restauro (30/30) |
| Rollback com a base migrada | Manual → `b71692b` saudável; automático (`HEALTH_TIMEOUT=5`) → reposição de `b71692b`, exit 1; regresso a `9a9c751` saudável; site 200 em todos os passos; tabelas intactas |
| Infraestrutura | `verify.sh --com-reinicio` 49/49 (novas: migrações aplicadas, exclusão, privilégios das 4 tabelas, `_prisma_migrations`) |
| `shellcheck` | **NÃO EXECUTADO** (não instalado no Mac) |

---

## Revisão de segurança e integridade — antes da Etapa 6 (2026-11-16)

| Campo | Informação |
|---|---|
| Pedido | Antecipar a RLS; regra «pelo menos um OWNER activo»; integridade financeira; recuperação completa com permissões e políticas; credenciais antigas do Neon. Fundação segura antes da autenticação |
| Decisões | [ADR-013](adr/ADR-013-rls-owner-integridade-financeira.md) (substitui ADR-012 §2.2 quanto à RLS) |
| Código | Migração `20261116150000_rls_owner_financeiro` · `src/infra/db/tenant.ts` (`withTenant`) · `src/domain/identity/owner-rule.ts` · `src/domain/billing/{invoice-totals,ledger}.ts` · `deploy/postgres/app-privileges.sql` (funções) · `verify.sh` · `restore-test.sh` |
| Testes | `npm test` (44) · `npm run test:db` (130: era 48) · teste de mutação (3 variantes) · `migration-guard-test.sh` (20) · `verify.sh` (55) e `--com-reinicio` (57) em produção · `restore-test.sh` (42) em produção · rollback e regresso · lint, typecheck, build |
| Resultado | **APROVADO** — com os riscos remanescentes abaixo |
| Aprovação | Pendente do responsável |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | **Bloqueio mútuo** (`40P01`) com dois pagamentos simultâneos: as FK tomam `KEY SHARE` na fatura e a verificação pedia `FOR UPDATE` | `FOR NO KEY UPDATE` em todas as verificações; o teste agora espera um COMMIT e uma recusa `23514` |
| 2 | **Fuga entre organizações:** o guarda do livro-razão (SECURITY DEFINER) procurava o movimento original sem filtro; B recebia «já foi estornado» sobre um movimento de A, revelando que existia | Todas as procuras das funções SECURITY DEFINER limitadas à organização da linha; B recebe agora só a recusa da FK (`23503`), igual a um id inexistente. Teste de regressão |
| 3 | `tax_round` com uma fórmula desnecessariamente complexa e errada em casos-limite | `floor((base × taxa + 5000) / 10000)`; 60 faturas geradas: domínio e base iguais |
| 4 | Pesquisa das credenciais do Neon no histórico **vazia por erro do próprio comando** (0 blobs analisados: o `cut` lia o campo errado) | Comando corrigido (235 blobs) e **controlo positivo** (o mesmo método encontra um texto conhecido); só depois o resultado 0 foi aceite |
| 5 | Testes da Etapa 5 que deixaram de ser válidos com as novas regras: uma única migração; 2 triggers exactos; reembolso total com estado `CAPTURED`; fatura emitida sem linhas; enum `CARD` inexistente; apagar uma organização agora recusado também por `invoice_guard` | Expectativas actualizadas para o comportamento correcto, **sem remover cobertura**: o reembolso total usa `REFUNDED` com reembolso `COMPLETED`; a fatura é emitida com linhas e movimento; a organização apagada aceita uma das duas recusas e verifica-se que continua a existir |
| 6 | Lint: o helper `useTenant` era tratado como hook React | Renomeado para `setSessionTenant` |

### Evidência

| Verificação | Resultado |
|---|---|
| **RLS — catálogo** | 54/54 tabelas com `organizationId` com RLS activa e forçada, cada uma com exactamente a política `<T>_tenant_isolation` (ALL, `versaostudio_app`); `Organization` com leitura/alteração do contexto; sem RLS só as 6 tabelas de identidade; 56 políticas |
| **RLS — duas organizações** | Sem contexto: 0 linhas em todas as tabelas, INSERT recusado (`42501`), UPDATE/DELETE afectam 0. Contexto A: `SELECT` **sem WHERE** devolve só A; registos de B invisíveis por id; escrever com `organizationId` de B recusado; mudar uma linha de A para B recusado. Prisma `findMany()` sem filtro devolve só A; 40 transacções em paralelo no mesmo pool (A e B alternadas) nunca se misturam |
| **Contexto validado na base** | `app_set_tenant` recusa: organização inexistente, utilizador de outra organização, membership desactivada, utilizador desactivado; aceita o utilizador do portal do cliente. O contexto desaparece com COMMIT e com ROLLBACK (ligação reutilizada volta a ver 0) |
| **Credenciais que contornam a RLS** | `versaostudio_app`: sem SUPERUSER, sem BYPASSRLS, não é dono, não consegue `ALTER TABLE … DISABLE ROW LEVEL SECURITY`; só `versaostudio_owner` contorna (superutilizador, só em migrações e cópias). Em produção, o `DATABASE_URL` da app usa `versaostudio_app` (verificado sem imprimir a palavra-passe). A app só executa 5 funções; as funções SECURITY DEFINER têm `search_path` fixo |
| **OWNER** | Criar organização pela função (com OWNER) aceite; sem OWNER recusado **também ao dono do esquema**; OWNER na mesma transacção aceite; utilizador desactivado como 1.º OWNER recusado. Despromover, desactivar a membership, desactivar o utilizador, remover a membership ou apagar o utilizador do único OWNER: recusado. Troca de OWNER numa transacção aceite. Com dois OWNER: o 1.º sai, o 2.º não. OWNER de duas organizações. Apagar a organização inteira aceite. **Concorrência:** dois OWNER despromovidos em simultâneo → exactamente um confirma |
| **Finanças — valores** | Total, IVA por taxa (metade para cima), desconto ≤ subtotal, linha = qtd × preço; fatura emitida sem linhas, com subtotal/IVA/total adulterado ou com dívida ≠ livro-razão: recusada no COMMIT. 60 faturas geradas aleatoriamente: o que o domínio calcula a base aceita |
| **Finanças — saldos e correcções** | Pagamento parcial e total actualizam dívida e estado; pagamento acima do saldo ou sem movimento recusado; dois pagamentos simultâneos sobre o mesmo saldo → um confirma. Reembolso: `refundedMinor` = soma dos `COMPLETED`, estado coerente. Nota de crédito reduz a dívida da original, nunca acima do total, mesmo cliente e moeda. Anular: estorno até 0 e `VOID` com motivo; `VOID` definitivo. Estorno: sentido oposto, mesmo valor e ligações, uma só vez (também em concorrência), nunca de um estorno. Moeda diferente e movimentos sobre rascunhos recusados |
| **Imutabilidade** | Fatura emitida: valores, cliente, número e data não mudam, não volta a rascunho, não se apaga; linhas só em rascunho — recusado também ao dono do esquema |
| **Teste de mutação** | Base sem RLS → **28** testes falham; sem os triggers OWNER → **11**; sem as regras financeiras → **24**. Os testes dependem das regras |
| **Migração em produção** | Deploy `7d0b48b` exit 0 com cópia antes (`…T105845Z-pre-deploy.dump`, local e R2); 2 migrações aplicadas; o detector de migrações destrutivas não a bloqueou (nada apaga dados) |
| **`verify.sh` em produção** | 55/55; `--com-reinicio` 57/57. Novas: app sem BYPASSRLS; só o dono contorna; `DATABASE_URL` com o papel da app; RLS 54/54; 56 políticas; app sem contexto vê 0 organizações; app executa só as 5 funções; 8 triggers diferidos |
| **Recuperação completa** | `restore-test.sh` 42/42: cópia de produção → Postgres isolado sem rede → `pg_restore` → `app-privileges.sql` → esquema, privilégios, RLS, políticas (md5) e triggers **iguais à produção**; dados sintéticos (org, OWNER, 500 clientes, 20 001 pagamentos, fatura emitida com linhas e movimento) com contagens e checksums iguais; após o restauro a app sem contexto vê 0, com contexto vê 500/500, contexto alheio recusado, regra OWNER, fatura imutável, dívida = livro-razão e pagamento incoerente recusado. `tests/db/restore.test.ts` prova o mesmo localmente, incluindo a ordem `pg_restore` → `app-privileges.sql` |
| **Rollback** | Para `9a9c751` (sem as regras novas no código; a base mantém-nas) exit 0, site 200; regresso a `7d0b48b` exit 0, site 200 |
| **Credenciais Neon (P-4)** | Sem exposição: 0 ocorrências em 235 blobs de 9 refs (com controlo positivo), na pasta do projecto, no servidor, em 10 imagens Docker; nenhum segredo nas Actions; repositório privado. **Vercel: NÃO VERIFICADO** (sem acesso). Rotação preparada: [`operations/neon-credential-rotation.md`](operations/neon-credential-rotation.md); depende do responsável |
| `shellcheck` | **NÃO EXECUTADO** (não instalado no Mac) |

### Riscos remanescentes
1. `versaostudio_owner` é superutilizador e contorna a RLS (só migrações e cópias; credenciais 600 fora do repositório). Torná-lo papel comum é trabalho próprio.
2. A RLS protege de erros da aplicação, não de SQL arbitrário com o papel da app (que pode chamar `set_config`).
3. Leituras de sistema de linhas sem organização (eventos de webhooks) a desenhar na etapa de pagamentos.
4. Aceitar convites (Etapa 6) precisa de uma função SECURITY DEFINER para procurar o convite antes de haver contexto.
5. Livro-razão de entrada simples; retenção na fonte não modelada; o limite das notas de crédito no livro-razão é verificado no domínio e na soma das notas, não movimento a movimento.
6. Rotação do Neon e verificação da Vercel por fazer (responsável).
7. P-7 (chave `age` fora do Mac) por resolver: até lá, a cópia no R2 só é recuperável a partir do Mac.

---

## Sem Vercel e capacidade da CPX32 (2026-11-16)

| Campo | Informação |
|---|---|
| Pedido | Políticas 9 e 10 (sem Vercel; deploy com testes obrigatórios) e 12 (CPX32 existente: medir, dimensionar, monitorizar, limpar) |
| Decisões | [ADR-015](adr/ADR-015-sem-vercel.md) · [`operations/capacity.md`](operations/capacity.md) |
| Alterações | Dockerfile (etapa `test` obrigatória) · CI reescrito (`rebuild/hetzner`, Node 24, base de dados, imagem) · `deploy.sh` (limpeza da cache de build, passo de sistema) · `deploy/monitor.sh` · `deploy/system/` (logrotate, journald, crontab gerido) · `verify.sh` (capacidade) · 20 documentos corrigidos |
| Resultado | ✅ Aprovado. Commit `4dcf57a` em produção. A integração da Vercel no GitHub continua activa até o responsável fazer o P-9 |

### Auditoria da Vercel

| Onde | Encontrado | Exclusivo da Vercel? | Usado? | Acção |
|---|---|---|---|---|
| `vercel.json`, `.vercel/`, dependências `@vercel/*`, scripts, código, variáveis `VERCEL_*` | **Nada** | — | — | — |
| `node_modules/next/dist/compiled/@vercel` | Compiladores internos do próprio Next.js | Não (fazem parte do pacote `next`) | Sim, pelo Next | Manter |
| `.gitignore`: `.vercel/` | Uma linha | Sim | Não | Manter (impede commit acidental) |
| CI (`.github/workflows/ci.yml`) | Sem Vercel, mas **desactualizado**: só `main`, Node 22, teste RBAC de um ficheiro que já não existe; nenhum commit de `rebuild/hetzner` passava pelo CI | — | — | Reescrito para `rebuild/hetzner` |
| **GitHub: aplicação Vercel ligada ao repositório** | Deploys «Preview» do projecto `versaostudio-enterprise` (equipa «versao-digital-studio») em cada push, todos com falha, o último hoje; ambientes «Preview» e «Production» criados por ela | Sim | Não (nada depende dela) | **Responsável:** apagar o projecto na Vercel e retirar o repositório da aplicação (ADR-015). Depois, com autorização, apagar os 2 ambientes |
| Servidor (configuração, variáveis, serviços) | Nada | — | — | — |
| Documentação | 20 ficheiros com instruções da fase Vercel | — | — | Actualizados para a Hetzner. ADR-001/010 e os runbooks de migração do Neon ficam como histórico, marcados |

### Capacidade medida na CPX32

4 vCPU AMD EPYC, 7,7 GiB, swap 2 GiB, **152 GB de disco** (131 GB livres), Ubuntu 26.04.1, Docker 29.9.3 /
Compose v5.7.1. Ocupação, dimensionamento e limites: [`operations/capacity.md`](operations/capacity.md).
Falhas encontradas: cache de build sem tecto (6,1 GB recuperáveis) e journal sem limite próprio.

### Evidência (2026-11-16)

| Verificação | Resultado |
|---|---|
| Sintaxe dos scripts (`bash -n`: deploy, monitor, apply, verify) e YAML do CI | OK |
| Procura de segredos nas alterações | Nada encontrado; `Referencias/` e o PDF ficaram fora do commit |
| Local: lint, typecheck, unitários, `test:db`, `npm run build` | OK · 44/44 · 130/130 · OK |
| Etapa `test` da imagem (local) | lint, tipos e 44/44 dentro do Docker |
| **Teste negativo:** um teste unitário a falhar | Build parado na etapa `test` (exit 1, 1 falhou / 44 passaram); **nenhuma imagem criada**; teste temporário removido |
| Build local completo da imagem | ❌ Falhou: sem acesso a `fonts.gstatic.com` a partir do OrbStack (a rede do Mac estava lenta; o apt também). A falha é do ambiente, não do código: no CI e no servidor passou. Risco registado no ADR-015 |
| CI do GitHub (`4dcf57a`, run 43872100606) | 5/5: segredos · lint, tipos, testes e build · base de dados · imagens Docker · auditoria |
| Deploy na VPS (`deploy.sh`) | 44/44 testes na construção da imagem; migrações: nenhuma nova; app `healthy`; 2 imagens antigas apagadas; volumes intactos |
| `deploy/system/apply.sh` (2 vezes) | Mesmo resultado nas duas: idempotente. Crontab com 3 tarefas num bloco gerido, sem duplicados |
| `deploy/monitor.sh` | rc 0; CSV escrito (disco 10 %, RAM disponível 77 %, carga 0,60); 0 alertas |
| Cache de build | 7,9 GB → 3,0 GB (4,9 GB libertados); disco 14 GB → 9,6 GB (7 %) |
| `verify.sh` no servidor | **63 PASS, 0 FAIL** (inclui as 8 verificações novas de capacidade) |
| Exterior | `/` 200; `www` e `http` → 301; `/api/health` 404 de fora (não exposto, por desenho); portas 5432, 6379 e 3000 fechadas; HSTS e `X-Frame-Options` presentes |
| Interior | `/api/health` 200 (base e Redis OK, versão `4dcf57ad033a`); 0 erros nos logs; 0 reinícios |
| Não executado | `verify.sh --com-reinicio`: um reinício durante a recolha a cada 5 min deixaria um alerta crítico durante 24 h. Nada nesta alteração mexe nas políticas de reinício |

---

## Etapa 6 — Autenticação da equipa (2026-11-17)

| Campo | Informação |
|---|---|
| Pedido | Retomar e executar a Etapa 6 (autorização do responsável, 16/11: «ST-0.1: Etapa 6 aprovada») |
| Decisão | [ADR-014](adr/ADR-014-autenticacao-better-auth.md) (actualizado ao implementado: sem API HTTP do Better Auth, §2.10) |
| Alterações | `0879da5` domínio, casos de uso, infra, migração `20261117090000_auth_etapa6` · `eb6883b` backoffice `/admin` e `proxy.ts` · `f6b2a91` `bootstrap-owner.mjs --reissue` e documentação (SHAs depois da reescrita do histórico; os originais estão na tabela abaixo) |
| Resultado | ✅ Aprovada pelo responsável (17/11). Em produção. Falta o responsável criar o primeiro OWNER (P-10) |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | A política de senhas aceitava blocos repetidos («abcabcabcabc») | Detecção de bloco de 1 a 4 caracteres repetido; o teste falhou antes da correcção |
| 2 | Um ID vazio ou ausente vindo de um formulário podia chegar à consulta do membro | IDs validados (`[A-Za-z0-9_-]{8,64}`) no caso de uso e recusados no repositório; teste «ids vazios ou inválidos» |
| 3 | Depois de uma senha errada o formulário apagava também o e-mail (reposição automática do React) | O e-mail volta ao formulário (`KeptField`); a senha nunca. Verificado no navegador |
| 4 | O teste do bootstrap só passava quando outros ficheiros criavam organizações antes | O teste cria a sua própria organização anterior; passa isolado e em conjunto |
| 5 | Se o link do primeiro OWNER expirasse, não havia recuperação sem mexer na base à mão | `bootstrap-owner.mjs --reissue` (só OWNER activo; `AuditLog` CRITICAL); 2 testes |
| 6 | O ADR-014 descrevia hooks e limites da biblioteca que não foram usados | ADR-014 §2.10 e `authentication.md` (nota de estado) alinhados com o código |

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · 67/67 |
| Testes da base (`test:db`) | **161/161**: 20 do fluxo de autenticação (link de senha de uso único, bloqueio progressivo com senha certa recusada, e-mail inexistente igual a senha errada, limite por IP, sessão sem 2FA só configura o MFA, segredo TOTP cifrado, desafio 2FA sem «confiar no dispositivo», código de recuperação de uso único, cookie forjado, 12 h absolutas, convites de uso único, EDITOR sem acesso à equipa, mudança de papel termina sessões com `AuditLog` CRITICAL, anti-escalada, IDs inválidos, isolamento entre organizações, link de senha emitido pelo OWNER, desactivação, recuperação sem e-mail, nenhum segredo em `AuthEvent`/`AuditLog`) + 5 do bootstrap + esquema |
| Build de produção | OK, 14 rotas + proxy; constrói sem `BETTER_AUTH_SECRET` (lida só em execução) |
| Segredos no bundle do cliente | Build com um marcador no lugar do segredo: 0 ocorrências em `.next/static` (marcador, `postgresql://`, `redis://`, `BETTER_AUTH_SECRET`, senhas locais da base); o marcador também não fica no código do servidor |
| Navegador (local, 1024 px e 375 px) | Link do bootstrap → senha fraca recusada, forte aceite · entrar → MFA obrigatório · QR, chave e 10 códigos · activação → painel (OWNER, 73 permissões) · convite de EDITOR, link mostrado uma vez · sair · aceitar convite · link reutilizado recusado · senha errada: mensagem genérica · EDITOR obrigado a configurar o MFA, `/admin/equipa` recusado («Não tem permissão») · sair e entrar com código de recuperação · sem erros na consola · sem deslocamento horizontal em 375 px. Cookie de sessão `HttpOnly` (invisível ao JavaScript) |
| CI do GitHub | `03142eb`→`eb6883b` (run 43977823396) e `dbf4771`→`f6b2a91` (run 43978601477): 5/5 |
| Deploy (`deploy.sh dbf4771`, hoje `f6b2a91`) | 67/67 na imagem; cópia antes da migração (local e R2, cifrada); migração aplicada; app `healthy`; 0 linhas de erro nos logs; 0 reinícios |
| `verify.sh` no servidor | **63 PASS, 0 FAIL**: migrações 3/0, RLS 54/54, a app executa só as 6 funções previstas (inclui `app_find_invitation`) |
| Exterior | `/admin` e `/admin/equipa` sem cookie → 307 `/admin/entrar` · com cookie `__Host-` forjado → 307 `/admin/entrar` (recusado no layout) · `/api/auth/*` → 404 (API da biblioteca não montada) · convite com token inválido → «inválido, já foi usado ou expirou» · página de senha com `referrer` `no-referrer` · `/admin/entrar` com `Cache-Control: no-store`, HSTS, `X-Frame-Options: DENY`, `nosniff` · `/api/health` 404 de fora |
| Produção | 0 organizações, 0 utilizadores, 0 sessões: nenhum dado fictício. `BETTER_AUTH_SECRET` já existia em `shared/app.env` (600, 64 caracteres; valor nunca mostrado) |
| Não executado | Primeiro OWNER real e o nome `__Host-versaostudio.session_token` do cookie em HTTPS: só no primeiro acesso do responsável. Testes automáticos de navegador (Playwright): ficam para a Etapa 7; o percurso foi feito à mão |

### Riscos remanescentes

1. **Sem envio de e-mail** (Resend por configurar): a recuperação diz que não está disponível; um OWNER emite um link de uso único. Recomendado um segundo OWNER de reserva.
2. **`BETTER_AUTH_SECRET` é crítica:** cifra os segredos TOTP. Tem de ter cópia fora do servidor, como a chave `age` (P-7).
3. Lista de senhas comuns reduzida (164 raízes); sem Turnstile; sem CSP (Etapa 7).
4. **Next.js 16.4.3:** aviso moderado GHSA-mfr8-8qww-v76h (`use cache` via `unstable_cache()`), não aplicável (nenhum dos dois é usado). Actualizar para 16.4.6 a 23/11/2026, quando cumprir as duas semanas do ADR-011 §2.2.
5. A regra do Nginx em `/api/auth/` (Etapa 4) fica sem uso.

---

## Reescrita do histórico para retirar o PDF do responsável (2026-11-17)

| Campo | Informação |
|---|---|
| Motivo | O commit `55285eb` (16/11) incluiu por engano `docs/VersaoStudio-Enterprise-Arquitectura.pdf`, documento do responsável que não deve estar no repositório. Retirado do índice em `77826e2`, mas continuava no histórico |
| Autorização | Responsável, 17/11: «retire com o push force». Excepção pontual à regra «Não utilizes git push --force» |
| Antes | Cópia completa: `versaostudio-enterprise-antes-reescrita-20261117.bundle` (verificada), fora do repositório. Só a branch `rebuild/hetzner` continha o PDF (`main`, `infra/prisma-neon`, `seo/bloquear-indexacao` e o PR 1 não) |
| Como | `git filter-branch --index-filter 'git rm --cached …'` só em `55285eb^..rebuild/hetzner` (6 commits); `git push --force-with-lease` contra o SHA antigo |
| Resultado | PDF ausente do histórico remoto, do clone local e do clone do servidor (`reflog expire` + `gc`). O ficheiro local do responsável ficou intacto (mesma impressão digital). Só a árvore de `55285eb` mudou; as árvores dos 5 commits seguintes são idênticas às anteriores |
| Produção | Deploy de `b23775e` (mesmo código, sem migrações); `previous_tag` apontado para `f6b2a91` (equivalente de `dbf4771`) para o rollback continuar a resolver; `verify.sh` 63/63; CI 5/5 (run 43985449506) |
| Limite | O GitHub pode manter os commits antigos acessíveis pelo SHA em cache até à sua limpeza interna; a remoção imediata só por pedido ao suporte do GitHub |

| SHA antigo | SHA novo | Commit |
|---|---|---|
| `55285eb` | `693eace` | docs(storage): decisões ST-0.2, ST-0.3 e ST-0.4 |
| `77826e2` | `7c12702` | chore(git): retira o PDF (agora só muda o `.gitignore`) |
| `073b095` | `0879da5` | feat(auth): núcleo da Etapa 6 |
| `03142eb` | `eb6883b` | feat(auth): backoffice |
| `dbf4771` | `f6b2a91` | feat(auth): reemissão do link do OWNER |
| `621bb4e` | `b23775e` | docs(qa): evidência da Etapa 6 |

---

## Armazenamento R2 — ST-2.1 e ST-2.2 (2026-11-17)

| Campo | Informação |
|---|---|
| Pedido | «Aprovado, avança» (17/11): arquitectura e [ADR-016](adr/ADR-016-armazenamento-r2.md) aprovados; avançar para a fase 2 |
| Alterações | Porta `application/storage/ports.ts`; regras puras em `domain/storage/` (chave `org/{org}/files/{id}`, plano de envio, ETag composto, `Content-Disposition`); adaptador `infra/storage/r2-storage.ts` (`@aws-sdk/client-s3` e `s3-request-presigner` 3.1161.0, fixos); `R2_FILES_*` em `env.ts`, validadas no arranque (`instrumentation.ts`); `bundle-secrets.sh` no CI; secção nova no `verify.sh`; rotação em `environment-variables.md` §4.1 |
| Resultado | ✅ **ST-2.1 concluída**: local 14/14 e **bucket real 12/12** (17/11). ✅ **ST-2.2 concluída**: bundle limpo, `verify.sh` 68/0, rotação do token ensaiada com o token real (17/11) |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | O teste de multipart falhava 2 vezes em 12: com o MD5 errado, o servidor recusa a parte de 5 MiB antes de ler o corpo e fecha a ligação; o cliente vê `ECONNRESET` em vez de 403 | O teste aceita as duas formas de recusa e confirma com `ListParts` que nada ficou guardado. Depois: 15/15 execuções seguidas. Registado para o cliente do browser (ST-5.3) |
| 2 | Com só algumas `R2_FILES_*`, o `verify.sh` também dizia «ainda não configuradas» | A mensagem só aparece com 0 de 4; ensaiado com ficheiros fictícios (correcto, parcial, mesmo bucket/chave das cópias, http) |
| 3 | CI, «Imagem Docker» (run 43993330504): os testes unitários correm dentro da imagem e importavam o substituto de `server-only` de `tests/db/`, pasta que o `.dockerignore` exclui → `Cannot find package 'server-only'` | Reproduzido localmente (`docker build --target test` → exit 1). Substituto movido para `tests/server-only-stub.ts`; depois: exit 0, 85/85 na imagem |
| 5 | As credenciais foram colocadas no bloco antigo do `app.env` («por preencher quando o bucket existir»), com os nomes `R2_ACCESS_KEY_ID`, `R2_BUCKET`, etc., que a aplicação não lê; o `verify.sh` deu «0 de 4» | Só os nomes foram mudados para `R2_FILES_*` no servidor (valores nunca lidos nem mostrados; cópia temporária 600 apagada a seguir); app recriada `healthy`, 4 variáveis lidas; `verify.sh` 68/68 |
| 6 | O painel do Cloudflare mostra o «S3 API» com `/versaostudio-app` no fim; a validação aceitava esse caminho, que duplicaria o bucket em todos os pedidos | `R2_FILES_ENDPOINT` só aceita a origem. Teste escrito antes da correcção (falhou), depois 19/19 |
| 7 | A prova no servidor não arrancava: o vitest grava um ficheiro temporário ao lado da configuração e a imagem corre como `node`, sem escrita em `/app` | `--configLoader runner` (carrega a configuração em memória) |
| 8 | O teste do CORS exigia 200 no preflight; o R2 responde 204, que também é sucesso | Aceita qualquer 2xx (`ok`); as verificações de segurança (origem autorizada, `ETag` exposto, outra origem recusada) mantêm-se e passaram |
| 4 | O MinIO deixou de publicar imagens Docker | S3 de teste trocado pelo Versity S3 Gateway v1.10.0 (Apache 2.0, publicado a 22/10), que valida as assinaturas SigV4 |
| 9 | Ensaio da rotação, 1.ª tentativa: foi criado um token novo para o bucket **das cópias** (`versaostudio-backups-rw-3`) e colocado nas `R2_FILES_*`, com `R2_FILES_BUCKET=versaostudio-backups`. A app ficou `healthy`, mas com permissão para apagar as cópias | Detectado pelo `verify.sh` (67/1: «bucket dos ficheiros ≠ bucket das cópias») antes de qualquer escrita: nenhuma rota usa ainda o armazenamento e a prova real **não** foi corrida nesse estado. O responsável criou o token certo (`versaostudio-app-rw-2026-11`, só `versaostudio-app`), repôs o bucket e foi-lhe pedido que apagasse o `-rw-3`. §4.1 passou a dizer que o bucket não muda e o que fazer se o `verify.sh` acusar a chave ou o bucket das cópias |

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **85/85** (18 novos: chave, plano de 5 GB → 597 partes, ETag composto igual ao exemplo da documentação do R2, `Content-Disposition` sem injecção, validação das `R2_FILES_*`) |
| Testes da base (`test:db`) | **175/175**, incluindo 14 novos em `tests/db/storage.test.ts` contra um S3 descartável: PUT certo aceite e confirmado por `HEAD`; corpo de outro tamanho → 403; outro MD5 ou sem o cabeçalho → 403; mesmo tamanho e conteúdo diferente → 400 `BadDigest`; URL expirado → 403; o URL assina `content-length`, `content-md5` e `host`; multipart por URLs, `ListParts`, ETag composto igual ao calculado; segunda conclusão na mesma chave → `already_exists` e o objecto fica intacto; abortar idempotente; leitura limitada a 64 KiB; download com nome e tipo pedidos; apagar idempotente; credenciais erradas → `access_denied`; servidor inacessível → `unavailable` em menos de 5 s; nenhuma mensagem com endereço, chave ou segredo |
| Arranque com a imagem de produção (`server.js`) | Só com algumas `R2_FILES_*` → código 1, log «R2_FILES_*»; endpoint `http://` em produção → código 1, log «R2_FILES_ENDPOINT»; com as 4 → arranca; sem nenhuma → arranca. 0 valores nos logs |
| Build | OK sem nenhuma variável de ambiente (a validação não corre no build) |
| Bundle do browser | `bundle-secrets.sh`: 0 ocorrências de 12 padrões (nomes das variáveis do servidor, `@aws-sdk`, `r2.cloudflarestorage.com`, `X-Amz-Credential`); ensaio negativo com um ficheiro plantado → FALHA, como devia. No CI corre com valores-canário nas `R2_FILES_*` |
| CI do GitHub | `e3a49af` (run 43993330504): 4/5, «Imagem Docker» falhou (falha 3) · `8d33b42` (run 43993912558): **5/5** |
| Deploy (`deploy.sh 8d33b42`) | Sem migrações; 85/85 na imagem; app `healthy`; 0 linhas de erro nos logs; 0 reinícios; site 200, `/admin` 307. `previous_tag` = `b23775ee7718` (imagem presente para o rollback). Sem `R2_FILES_*` a app arranca sem armazenamento, como previsto |
| `verify.sh` no servidor | **65 PASS, 0 FAIL** depois do deploy (2 novos: `app.env` 600 `deploy`; `R2_FILES_*` todas ou nenhuma, hoje 0 de 4) |
| `npm audit` | Só o aviso moderado já conhecido do Next.js (risco 4 da Etapa 6); nada dos pacotes novos |
| Bucket real (`deploy/checks/r2-real-proof.sh`, `9d1d477` + correcções 7 e 8) | **12/12** no `versaostudio-app`: URL no domínio do R2 com `content-length`/`content-md5` assinados; corpo maior, outro MD5 ou sem MD5 → recusados, nada guardado; mesmo tamanho com conteúdo diferente → 400 `BadDigest`; URL expirado recusado; multipart por URLs com parte errada recusada, `ListParts`, ETag composto, segunda conclusão → `already_exists` com o objecto intacto; abortar idempotente; leitura por intervalo; download com nome e tipo; **CORS**: `https://versaodigitallda.com` autorizado (preflight 204, `ETag` exposto), outra origem sem autorização; **o token não lê nem escreve em `versaostudio-backups`**; limpeza confirmada (nenhum objecto de teste ficou). Credenciais passadas ao contentor só pelo nome |
| Deploy (`deploy.sh 9d1d477`) | CI 5/5 (run 43998682856); app `healthy`, 0 reinícios, 4 `R2_FILES_*` lidas; `verify.sh` 68/68 |
| Rotação do token (ST-2.2, §4.1) | Token novo `versaostudio-app-rw-2026-11` colocado pelo responsável; app recriada às 11:02 UTC, `healthy`. Impressão digital da chave (SHA-256, 12 caracteres) mudou de `49f2ec395267` para `4a38b59b754b`; bucket `versaostudio-app`; `r2_backup.env` intacto. `verify.sh` **68/0**. Prova real com o token novo (`4fe9d3d`, 11:05 UTC): **12/12**, incluindo «não chega a `versaostudio-backups`». Token antigo revogado pelo responsável depois das 11:17 UTC; prova repetida às 22:37 UTC: **12/12**; `verify.sh` 68/0; app `healthy` com 0 reinícios, `/api/health` 200 (base e cache), 0 linhas de erro nos logs, site 200. Nenhum valor de credencial lido, mostrado ou registado |
| Não verificável daqui | Que o `versaostudio-backups-rw-3` (falha 9) foi apagado no Cloudflare: pedido ao responsável. A chave deixou de estar no servidor |

### Riscos remanescentes

1. ~~O S3 de teste não é o R2~~: repetido no bucket real, 12/12.
2. Recusa de uma parte grande pode chegar ao browser como erro de rede sem resposta: o cliente (ST-5.3) não pode depender de ler o 403.

---

## Armazenamento R2 — fase 3: ST-3.1 e ST-3.2 (2026-11-18)

| Campo | Informação |
|---|---|
| Pedido | «Aprovado, avança» (17/11): fase 2 aprovada, avançar para a fase 3. «Sim, excepção datada» (18/11): excepção na auditoria de dependências |
| Alterações | Migração aditiva `20261118090000_ficheiros_st3` ([003-ficheiros-st3.md](migrations/003-ficheiros-st3.md)): `FileObject` com projecto e cliente obrigatórios (FK composta), estados do upload, multipart, ETag, versão, classe, retenção; `FileCategory` com RLS forçada; CHECK da chave, da conclusão, do ETag e da parte; trigger `FileObject_guard` (transições, campos imutáveis); entregável e projecto com `RESTRICT`. CI: `scripts/audit-gate.ts`, `deploy/checks/runtime-image-deps.sh`, runtime sem npm ([ADR-017](adr/ADR-017-excepcoes-auditoria-dependencias.md)). `verify.sh` e `monitor.sh`: envio das cópias para o R2 |
| Resultado | ✅ **ST-3.1 e ST-3.2 concluídas** e em produção (`a512f55`). ⚠️ Encontrado em produção: cópias fora do servidor paradas desde 17/11 (falha 4, P-11), por resolver pelo responsável |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | O teste de mutação do trigger continuava a receber 23514 sem o trigger: o CHECK `completed_at_only_when_completed` também recusa `COMPLETED → UPLOADING` | A sonda passou a usar um ficheiro `ABORTED → UPLOADING`, que só o trigger recusa. Depois: 203/203 e 3 repetições estáveis |
| 2 | CI 44194303109: «Auditoria de dependências» falhou com o GHSA-fc5q-39xc-vjpf (`picomatch`, alto, sem versão corrigida), vindo do `vitest`, peer opcional do `better-auth`. O `package-lock.json` não tinha mudado | Excepção datada aprovada pelo responsável, só para este alerta e estes caminhos, até 23/11 (ADR-017). 12 testes do portão, incluindo expiração, caminho novo e outro alerta |
| 3 | A imagem base do Node trazia o `npm` com o `picomatch` 4.0.4 para a imagem de produção (o Dockerfile dizia «sem npm»). O `npm audit` não o vê | Runtime sem `npm`, `npx`, `corepack` e `yarn`. `runtime-image-deps.sh`: a imagem base falha (3 pacotes), a imagem nova passa, a imagem de ensaio com um `vitest` falso falha. O servidor arranca sem `npm` |
| 4 | O envio das cópias para o R2 falha com **401** desde 17/11 03:15 UTC (última cópia no R2: 16/11 23:27). O `verify.sh` de 17/11 22:37 deu 68/0 porque só olhava para a idade (< 26 h) | Não corrigível daqui: a credencial está no servidor e foi recusada pelo R2 (P-11). Detecção: `monitor.sh` gera CRITICO quando a cópia diária não chega ao R2 em 30 min, e quando o último envio passa das 26 h; `verify.sh` verifica que a cópia diária mais recente chegou ao R2. Ensaiado no servidor: com os dados reais, 2 alertas CRITICO; com envio posterior à cópia, 0 |
| 5 | `verify.sh` esperava 54 tabelas com RLS e 56 políticas; a fase 3 acrescentou `FileCategory` | Esperados 55/55 e 57; os testes da base já contavam 55 |
| 6 | P-11, 18/11 08:30 UTC: o token novo das cópias (`versaostudio-backups-rw-2026-11`) foi colocado nas `R2_FILES_*` do `app.env`, com `R2_FILES_BUCKET=versaostudio-backups`, e não no `r2_backup.env`, como na falha 9 da fase 2. A cópia manual continuou com 401 e o `verify.sh` acusou «bucket dos ficheiros ≠ bucket das cópias». O token da app foi substituído e perdeu-se | Com autorização do responsável: as duas credenciais passaram para o `r2_backup.env` sem serem lidas (mesmo endpoint e bucket confirmados por comparação), as 4 `R2_FILES_*` saíram do `app.env` (600), app recriada `healthy` sem armazenamento, cópia temporária apagada. Cópia manual às 08:40 UTC no R2 (337 522 bytes, cifrada); `verify.sh` 65/1 (só o histórico de alertas CRITICO das 24 h); a monitorização deixou de alertar. Falta recolocar o token da app |

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **98/98** (12 novos do portão da auditoria) |
| Testes da base (`test:db`) | **203/203** (27 novos em `files-model.test.ts`: valores por omissão, chave, conclusão, ETag, parte, versão, transições, imutáveis, referências entre organizações e projectos, `RESTRICT`, categorias, RLS e 5 mutações); `prisma migrate diff` vazio; restauro com um ficheiro concluído e o trigger activo; 3 repetições estáveis |
| Detector de migrações | `migration-guard-test.sh` 20/0; nada destrutivo na migração nova |
| CI do GitHub | `4fc3b99` (run 44194303109): 4/5, auditoria (falha 2) · `a512f55` (run 44250559125): **5/5**, com o aviso da excepção, a imagem limpa e o ensaio negativo detectado |
| Deploy (`deploy.sh a512f55`, de `9d1d477`) | 98/98 na imagem; cópia local antes da migração (316 KB; o envio para o R2 falhou, falha 4); migração aplicada; app `healthy`, 0 reinícios, `/api/health` 200 (base e cache) dentro do contentor; site 200, `/admin` 307; 0 linhas de erro; `FileObject` e `FileCategory` com 0 linhas. `previous_tag` = `9d1d4771c823` |
| Imagem em produção | `runtime-image-deps.sh versaostudio-app:a512f55ea203`: OK; `npm` ausente |
| Bucket real (`r2-real-proof.sh`, `a512f55`) | **12/12** (o 13.º só corre sem `R2_FILES_*`) |
| `verify.sh` | Antes da correcção 5: 65/3. Com as correcções: **67 PASS, 2 FAIL**, as duas do envio das cópias para o R2 (P-11). Depois do deploy de `3aa336e` (CI 5/5, run 44251833486; app `healthy`, 0 reinícios): **66 PASS, 3 FAIL**, todas do P-11; a terceira é a monitorização nova, que já registou os 2 alertas CRITICO do envio |

### Riscos remanescentes

1. **Sem cópias fora do servidor desde 17/11** (P-11). Se o disco ou a VPS se perderem, perde-se tudo o que mudou desde 16/11 23:27. Hoje a base tem só a configuração inicial, sem clientes nem ficheiros.
2. Cópia compilada do `picomatch` dentro do Next, fora da auditoria; usada só com os padrões do `next.config.ts` (dependency-audit.md). Revê-se com o Next 16.4.6 a 23/11, data em que a excepção caduca.
3. A FK composta torna impossível mudar o cliente de um projecto com ficheiros; o fluxo próprio fica para a ST-4.3.

---

## Segurança — segredos e primeiro OWNER: adenda P-7 + P-10 (2026-11-18)

| Campo | Informação |
|---|---|
| Pedido | Adenda de segurança P-10 + P-7 (18/11); «Aprovo os dois» (18/11): arquitectura de [`secrets-and-owner-bootstrap.md`](security/secrets-and-owner-bootstrap.md) e geração de um `BETTER_AUTH_SECRET` novo em produção |
| Alterações | [ADR-018](adr/ADR-018-segredos-em-ficheiros-e-bootstrap-owner.md). Segredos num ficheiro cada em `/etc/versao-studio/secrets` (`deploy/setup-secrets.sh`), Docker secrets por serviço, `*_FILE` validado em `src/infra/config/secrets.ts`; `BETTER_AUTH_SECRET` com versões e `deploy/rotate-auth-secret.sh` (recifra dos 2FA); `deploy/bootstrap-owner.sh` + `src/infra/ops/bootstrap-owner.ts` (interactivo, transacção única, auditado); papel da app sem `app_create_organization`; Nginx sem query string; gitleaks 8.30.1 no CI; `.dockerignore`; manifesto SHA-256 por cópia e `deploy/checks/offsite-restore-drill.sh`; `deploy.sh` e `verify.sh` |
| Resultado | ✅ Implementado, em produção (`d75b730`) e **aprovado pelo responsável (18/11)**. Falta ao responsável: criar o primeiro OWNER (P-10) e guardar a chave privada das cópias em dois sítios (P-7) |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | O lint passou a analisar `dist/ops` (pacotes gerados pelo `build:ops`): 13 avisos | `dist/**` nos `globalIgnores` do ESLint (já estava no `.gitignore` e passou ao `.dockerignore`) |
| 2 | Uma opção desconhecida no comando do bootstrap (`--password …`) terminava com stack trace do Node e código 1. Teste endurecido primeiro: falhou com `expected 1 to be 2` | `parseCli`: código 2, mensagem curta, nunca repete o que foi escrito. Testes também com a palavra-passe solta, colada a uma opção e depois de `--reset-password`: nunca aparece no ecrã |
| 3 | Teste de concorrência do bootstrap instável: as duas execuções usavam e-mails diferentes e, quando ganhava a segunda, os testes seguintes falhavam (2 de 9, numa de três execuções) | As duas com o mesmo titular; 3 execuções seguidas 9/9 |
| 4 | Gitleaks no histórico: 2 achados | Revistos: `CRON_SECRET=` vazio (a regra junta-lhe a linha seguinte), no `.env.example` e no `.env.save` retirado a 03/11; esse ficheiro só tinha marcadores (`user:password@ep-nome-123…`). Aceites por impressão digital em `.gitleaksignore`; um segredo novo volta a falhar |
| 5 | Produção, deploy de `64c5793`: o Compose não recriou o Postgres (só mudou a origem dos secrets) nem o Nginx (só gera a configuração dos templates ao arrancar). O Postgres continuava a montar `shared/secrets`: apagá-las no `cleanup` impedi-lo-ia de arrancar num reinício. O `verify.sh` só via o destino das montagens | `verify.sh`: origem das montagens em `SECRETS_DIR` (falhou com 2 antes da correcção). `deploy.sh` (`d75b730`): recria o Postgres quando a origem difere (volume intacto) e, com templates alterados, valida com `nginx -t` num contentor descartável antes de recriar o Nginx. Precisou de um segundo deploy da mesma versão: o bash lê o `deploy.sh` antigo antes do checkout. O `cleanup` só correu depois de o `verify.sh` confirmar a origem nova |
| 6 | Operação: ao ler o registo do Nginx, um `tail` sobre `access.log` (ligação para o stdout do contentor) ficou preso, e um `pkill` terminou a própria sessão SSH | Sem efeito na produção; o `tail` foi terminado (`ps` → 0). A prova passou a ler `docker logs` |

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **111/111** (`tests/domain/secrets.test.ts`: ficheiros em produção, ambiente proibido, ambos definidos, versões, valores fracos, de exemplo e de baixa entropia) |
| Testes da base (`test:db`) | **213/213**. `auth-secret-rotation.test.ts` (6, Better Auth real, base própria): 2FA cifrado com `$ba$1$`; com as versões 2 e 1 a sessão anterior é recusada e senha + TOTP entram; só com a 2, sem recifra, o 2FA falha; recifra para `$ba$2$`, repetida dá 0; só com a 2, TOTP e código de recuperação entram; nada em claro. `bootstrap.test.ts` (9, base vazia própria): entrada inválida e palavra-passe fraca sem tocar na base; falha a meio sem restos; duas execuções em simultâneo, uma cria; argon2id e auditoria com o operador, sem a palavra-passe; segunda execução recusada com explicação; Better Auth entra e exige o 2FA (`mfa_setup`); `--reset-password` só para OWNER activo, termina sessões, auditado; papel da app recebe 42501 em `app_create_organization`; o comando recusa sem terminal e nunca mostra a palavra-passe |
| Gitleaks (CI, todo o histórico) | 48 commits, 0 achados além dos 2 revistos (falha 4); a árvore de trabalho só acusa o `.env.local`, ignorado pelo Git |
| CI do GitHub | `64c5793` (run 44275930599), `5231728` (run 44276565767), `d75b730` (run 44277483165): **5/5** cada, com o passo novo do gitleaks |
| Imagem migrate | `dist/ops` vem da etapa build (depois dos testes); os dois comandos carregam na imagem; sem terminal, o bootstrap recusa |
| Migração da produção | Cópia `pre-deploy` antes (R2 OK). `setup-secrets.sh install`: 8 ficheiros, donos e modos certos, sem valores impressos; comparação sem os mostrar: palavras-passe, URLs, `r2_backup.env` e chave pública **iguais** às anteriores; `BETTER_AUTH_SECRET` **novo** (`1:` + 64 hex, impressão `6799b3f3b8d2`, diferente dos dois anteriores). `switch`, deploy `64c5793`, deploy `d75b730` ×2, `cleanup` |
| Produção depois (`d75b730`) | App `healthy`, 0 reinícios, 0 linhas de erro; site 200, `/admin` 307. **0 valores de segredo no `docker inspect`** de app, postgres, redis e nginx; app lê 3 por `_FILE`; cada contentor monta só os seus, de `/etc/versao-studio/secrets`; `app.env` sem segredos; `shared/` sem cópias antigas. Pedido com `?token=…`: 0 linhas no registo com o token |
| Bootstrap em produção | `deploy/bootstrap-owner.sh` sem terminal: recusa (código 1); o comando na imagem: «precisa de um terminal interactivo». Papel da app sem `EXECUTE` em `app_create_organization`. Base: 0 utilizadores, 0 organizações, 0 sessões, 0 2FA (o primeiro OWNER é do responsável) |
| Cópia com manifesto | `backup.sh` às 09:49 UTC: 337 400 bytes cifrados, SHA-256 confirmado **lendo o objecto do R2**, manifesto enviado e confirmado; chave pública com a impressão `3ce538f2e8f2`, igual à calculada no Mac a partir da privada |
| Prova de recuperação (Mac, chave offline) | `offsite-restore-drill.sh`: **13/13**. SHA-256 do cifrado e do claro iguais ao manifesto, impressão da chave confere, `age` decifra, `pg_restore` num Postgres sem rede, privilégios reaplicados, 4/4 migrações sem falhas, RLS forçada em todas as tabelas com organização, papel da app sem BYPASSRLS. Contentor e ficheiros decifrados apagados. **Ensaio negativo**, com uma chave gerada para o efeito: 5 FAIL (impressão, decifra, hash, restauro, migrações) |
| `verify.sh` | Antes da correcção 5: 73/4 (cópias antigas por limpar, origem das montagens, Nginx sem o template novo, alertas históricos). Depois do `cleanup`: **76 PASS, 1 FAIL**, só «sem alertas CRITICO nas últimas 24 h»: são os 52 alertas do P-11, o último às 08:40:01 UTC (o minuto da correcção); saem da janela a 19/11 08:40 |

### Riscos remanescentes

1. **A chave privada das cópias só existe no Mac** até o responsável a guardar no gestor de palavras-passe e numa segunda cópia física (P-7). Sem ela, as cópias do R2 não se abrem.
2. **O primeiro OWNER ainda não existe** (P-10); o backoffice não tem quem entre.
3. **A rotação do `BETTER_AUTH_SECRET` não foi ensaiada em produção:** está coberta pelos testes com o Better Auth real. Ensaiá-la agora não custaria nada (0 sessões, 0 2FA), mas gera mais um segredo de produção, por isso fica à decisão do responsável.
4. **Sem retenção imposta pelo R2:** o token das cópias tem «Object Read & Write» e pode apagá-las. Uma regra de retenção (bucket lock) no `versaostudio-backups` impede-o; é configurada no painel da Cloudflare, pelo responsável.
5. **Rollback limitado:** já não é possível voltar a uma versão anterior a `64c5793` sem pôr os segredos de novo no `app.env` (a cópia `app.env.pre-secrets` foi apagada no `cleanup`). As versões seguintes voltam atrás normalmente.
6. **O bootstrap escreve `User` e `Account` em SQL** (com o hash do Better Auth), para ficar na mesma transacção da organização (ADR-018 §2.3). Uma mudança do esquema do Better Auth exige rever este código; o teste de login com o Better Auth real detecta-o.
7. **A app continua sem armazenamento de ficheiros** até ser recolocado o token da app (P-11), agora no esquema novo.

---

## Armazenamento R2 — fase 4: ST-4.1 a ST-4.4 (2026-11-19)

| Campo | Informação |
|---|---|
| Pedido | «Fase 4 aprovada com os valores da ST-0.4» (19/11). No mesmo pedido: confirmar, antes do bucket lock de 35 dias, que o envio das cópias nunca apaga nem substitui objectos com menos de 35 dias e que cada cópia tem nome único; «Aprovado o ensaio de rotação do `BETTER_AUTH_SECRET` em produção» |
| Alterações | Migração aditiva `20261119120000_quotas_st4` ([004-quotas-st4.md](migrations/004-quotas-st4.md)): `StoragePolicy`, `StorageUsage`, `StorageReconciliation`; consumo mantido por trigger de `FileObject` com bloqueio por ordem fixa; quotas por projecto, cliente e organização; tamanho máximo; RLS e privilégios. Domínio (`storage-policy.ts`, `reconcile.ts`), casos de uso (painel, alteração auditada, reconciliação), painel `/admin/armazenamento`, `deploy/storage-reconcile.sh` (contentor `storage-tools`), `monitor.sh` (ocupação da conta R2), `backup.sh` (tamanho do bucket), `verify.sh`. Antes, no mesmo dia: `backup.sh` com nome único e limpeza só a partir dos 36 dias (`83b39cf`), `rotate-auth-secret.sh status` corrigido (`d68e036`) |
| Resultado | ✅ **ST-4.1 a ST-4.4 implementadas** e em produção (`3d55ec3`, `02f0e9b`). Rotação do `BETTER_AUTH_SECRET` ensaiada em produção. Falta a prova do responsável: entrar com palavra-passe e TOTP nas duas contas OWNER |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | Envio das cópias: o `--immutable` do rclone 1.69.1 **substituiu** um objecto existente no R2 (código 0, conteúdo mudado). Duas cópias no mesmo segundo teriam o mesmo nome | `83b39cf`: `flock` (a hora é lida depois do bloqueio) e `r2_new_name` lista o prefixo e recusa um nome que já exista ou uma listagem que falhe. Provado no R2 real: nome existente → 1, nome novo → 0, erro do R2 → 1. Limpeza só a partir dos 36 dias, pela data do R2 |
| 2 | `rotate-auth-secret.sh status`: «aggregate functions are not allowed in GROUP BY». Teste novo falhou primeiro | `deploy/sql/two-factor-versions.sql` agrupa por subconsulta; o teste passa a esperar `versão 2: 1 2FA` |
| 3 | `rls.test.ts` «LedgerEntry: 0 linhas visíveis» só passava se outro ficheiro de testes tivesse criado o lançamento antes (falhava já antes desta fase) | O teste semeia o seu próprio lançamento |
| 4 | O adaptador do Prisma 7 não passa o nome da constraint: a aplicação não sabia distinguir quota excedida de ficheiro grande | O DETAIL leva `reason` em JSON; `storageLimitError()` com testes |
| 5 | Reconciliação: um ficheiro concluído entre a listagem do R2 e a leitura da base contaria como «em falta» | Lista primeiro, lê depois, e ignora os concluídos depois da listagem; teste na fronteira |
| 6 | `monitor.sh`: a segunda expressão regular apagava o `BASH_REMATCH` da primeira | `read -r` com os dois valores |
| 7 | Lint: `useDatabaseUrl` lido como hook do React | Renomeado `setDatabaseUrl` |
| 8 | Produção, depois do deploy de `3d55ec3`: `verify.sh` 88/1, «app executa só as 5 funções previstas»: a lista do script não tinha as 2 funções novas (o `schema.test.ts` já as tinha) | `02f0e9b`: 7 funções; `verify.sh` 89/0 |

Nota: no Mac, o `next build` falha uma vez e passa na repetição (`SecurityFatalError`). É o aviso
do Next para agentes de IA (detecta o ambiente do agente e pára a primeira execução) sobre o
GHSA-mfr8-8qww-v76h, não aplicável (sem `use cache`). O CI e o servidor não o accionam. A
actualização para 16.4.6 mantém-se a 23/11, quando a versão cumprir as duas semanas do ADR-011 §2.2.

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **147/147** (domínio: política, tamanhos, campos do painel, estado das quotas, reconciliação com divergências provocadas) |
| Testes da base (`test:db`) | **264/264**. `storage-quotas.test.ts` 30: política e CHECK; reserva, conclusão, cancelamento, falha, eliminação lógica e definitiva; quotas de projecto, cliente e organização; tamanho máximo; **8 envios de 3 GB em simultâneo para 20 GB → 6**; movimentos cruzados sem deadlock; mover mantém as somas; destino cheio recusa; app sem escrita nos contadores; RLS; `TRUNCATE`; **mutações**: sem o trigger a quota passa; com uma versão sem bloqueio passam os 8. `storage-admin.test.ts` 19: painel; STAFF e FINANCE_MANAGER sem acesso; alteração com `AuditLog` só do que mudou; nada mudou → sem auditoria; quota nova aplica-se; tradução dos erros; reconciliação num S3 descartável com 6 divergências provocadas (2 órfãos, 1 em falta, 1 tamanho, 1 abandonado, 1 contador), organização limpa sem divergências, prefixo validado |
| Detector de migrações | Nada destrutivo na 004; `migration-guard-test.sh` 20/0 |
| CI do GitHub | `3d55ec3` (run 44505913721) e `02f0e9b` (run 44507073798): **5/5** |
| Deploy `3d55ec3` | Cópia `pre-deploy` antes da migração (341 239 bytes cifrados, SHA-256 confirmado no R2, impressão `3ce538f2e8f2`); 147/147 na imagem; migração aplicada; app `healthy`; 4 tarefas agendadas |
| Produção | `StoragePolicy`: 5 GB, 20 GB, cliente e organização sem limite, 8 GB, 15 tipos, 8 MiB, 32 MiB (os valores da ST-0.4); 0 ficheiros; site 200; `/admin/armazenamento` 307 para o login sem sessão |
| Reconciliação em produção | `storage-reconcile.sh` no contentor só de leitura: 1 organização, 0 objectos, 0 divergências, código 0; gravada na base |
| Ocupação da conta | Bucket das cópias medido: 3 984 484 bytes (`shared/r2_backups_bytes`) |
| Bucket real (`r2-real-proof.sh`) | **12/12** |
| `verify.sh` | `3d55ec3`: 88/1 (falha 8). `02f0e9b`: **89 PASS, 0 FAIL** (RLS 58/58, 61 políticas, privilégios de `StorageUsage` e `StoragePolicy`, 7 funções, 4 tarefas, reconciliação < 26 h e sem divergências, contadores = ficheiros) |
| Cópias e bucket lock | Nomes repetidos no R2: 0 em `daily/` (8) e `pre-deploy/` (5); cópia manual com o script novo às 09:47:31 UTC (SHA-256 confirmado); simulação da limpeza: 0 objectos a apagar |
| Rotação do `BETTER_AUTH_SECRET` (produção) | `add` (versão 2) → `reencrypt` (2 recifrados) → `retire` (2 já na versão 2, versão 1 retirada, cópias de trabalho apagadas, app `healthy`). Impressão do segredo novo `927f34bf10af` (antes `6799b3f3b8d2`). `status`: «versão 2: 2 2FA». Ficaram 2 linhas `Session`, inutilizáveis (cookie assinado com o segredo antigo). Falta: entrada com palavra-passe e TOTP nas duas contas OWNER |

### Riscos remanescentes

1. **O painel não foi visto num browser com sessão:** o login local exige o bootstrap interactivo. Está coberto pelos testes do caso de uso e pelo build; falta o responsável abri-lo.
2. **Uploads abandonados mantêm a reserva** até a retenção (ST-8.3) os marcar `ABORTED`; a reconciliação conta-os a partir das 24 h e avisa.
3. **O aviso dos 8 GB conta o bucket das cópias medido na última cópia** (até 24 h de atraso); o crescimento das cópias é lento (≈ 0,3 MB por cópia).
4. **Sem bucket lock** até o responsável o activar, limitado a `daily/`, `pre-deploy/` e `manual/` (deploy/README.md §5).
5. Excepção do `picomatch` (ADR-017) e Next 16.4.6: revêem-se a 23/11.

---

## Armazenamento R2 — fase 5: ST-5.1 a ST-5.3 (2026-11-19)

| Campo | Informação |
|---|---|
| Pedido | «Sim, aprovo a fase 4 e 5» (19/11) |
| Alterações | Sem migração (o modelo da fase 3 e a reserva da fase 4 já cobriam os estados). Domínio: `file-type.ts` (15 tipos, assinaturas dos primeiros 64 KiB, MIME a partir da extensão), `multipartPlanOf`. Casos de uso `upload.ts` (início, URLs por parte, estado, conclusão, recusa, cancelamento, limpeza dos abandonados) com contrato Zod estrito (`upload-contract.ts`); `PrismaUploadStore` com transições condicionais e `FileAccessLog` + `AuditLog` em cada escrita; `RedisRateLimiter`. Rotas `/api/files/uploads` (POST), `/[id]` (GET), `/[id]/parts`, `/[id]/complete`, `/[id]/abort`: mesma origem (`Sec-Fetch-Site` e `Origin`), JSON ≤ 16 KiB, sessão resolvida no servidor, `no-store`. Motor do browser (`_upload/engine.ts`: MD5 por parte, SHA-256 incremental, paralelismo limitado, retoma por `ListParts` com ETag, reenvios com espera crescente, URLs renovados aos 12 min) e página `/admin/ficheiros`. Limpeza horária `deploy/storage-cleanup.sh` (cron, contentor `storage-tools`). Desvios ao desenho em [ARQ §5.7](STORAGE-ARCHITECTURE.md) |
| Resultado | ✅ **ST-5.1 e ST-5.2 concluídas; ST-5.3 implementada**, com a validação em dispositivos pendente. Em produção desde `0ab17ad`. O primeiro deploy (`c27824f`) saiu **sem as rotas da API** (falha 7) |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | Ensaio de 4,5 GB: «Unable to start a transaction in the given time» (Prisma P2028) e 0 partes enviadas. O cálculo dos hashes nunca devolvia o controlo ao event loop quando a leitura do ficheiro resolve logo, e o pedido de URLs ficava sem tempo para abrir a transacção | `engine.ts`: `yieldToEventLoop()` depois de cada parte. Teste novo («o primeiro PUT sai antes de metade do ficheiro estar calculada») falhou antes da correcção |
| 2 | Testes de mutação: sem a comparação do ETag (M5) e com a conclusão sem condição de estado (M6), a bateria continuava verde | Testes novos: S3 que mente no ETag → recusa; duas conclusões do mesmo envio → só uma escreve. As 8 mutações (formato, tamanho, autor, âmbito «próprio», ETag, conclusão condicional, expiração das 24 h, MD5 na retoma) passam a ser apanhadas |
| 3 | Ensaio de 4,5 GB: 536 envios contados para 537 partes. Um PUT em curso no momento da interrupção chegou ao S3 sem a resposta chegar ao cliente; a retoma viu-o no `ListParts` e não o reenviou (comportamento certo, teste errado) | O teste compara com o que o S3 tem antes da retoma: a retoma envia exactamente o que falta e nada do que já lá está |
| 4 | Lint do React (`set-state-in-effect`): a fila de envios era movida por um efeito | Fila conduzida por `pump()` com referências, sem efeito |
| 5 | Teste «ficheiro mudou durante o envio» instável: dependia da ordem dos reenvios | Determinístico: a alteração é marcada na tentativa corrompida |
| 6 | Erro de aritmética num teste (3×8 MiB + 32 MiB + 12 345 bytes são 8 partes, não 7) | Tamanho corrigido para 6×8 MiB + 12 345 |
| 7 | **Produção, depois do deploy de `c27824f`: `/api/files/uploads` → 404.** A regra `uploads/` do `.gitignore` (ficheiros de clientes) também apanhava `src/app/api/files/uploads/`. As rotas existiam só no Mac: os testes e o build locais passavam, e o CI e a imagem foram construídos sem elas. Nenhum teste importava os `route.ts`, e o `verify.sh` não pedia nenhuma rota | `4a6df2f`: excepção estreita no `.gitignore` (a raiz e `public/uploads/` continuam ignorados). Teste novo `tracked-sources.test.ts`, que falhou antes da correcção: as 5 rotas existem (falha no CI e no `docker build`) e nenhum ficheiro de `src/`, `tests/`, `scripts/`, `deploy/` ou `prisma/` está ignorado. `verify.sh` pede a rota pelo Nginx |
| 8 | A verificação nova do `verify.sh` mandava `projectId` «p» e recebia 400 (o corpo é validado antes da sessão), não 401 | `0ab17ad`: identificador com formato válido; 91/0 |

Nota: um 400 do R2 num PUT pode ser `BadDigest` (parte corrompida em trânsito) ou o ficheiro local ter
mudado. O motor relê a parte: MD5 diferente → «O ficheiro mudou durante o envio» (pára); igual → volta
a enviar. O `next build` local continua a falhar uma vez com `SecurityFatalError` e a passar na repetição
(nota da fase 4).

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **284/284** (+137: rotas presentes e nenhuma fonte ignorada pelo `.gitignore`; assinaturas dos 15 tipos, extensão e MIME, plano multipart, contrato estrito que recusa `storageKey`, `key`, `bucket`, `partSizeBytes` e `organizationId`, regras de origem, tradução dos erros HTTP; MD5 e SHA-256 contra o `node:crypto`; motor). `next build` com as 6 rotas novas |
| Testes da base (`test:db`) | **293/293** (+29; 1 ignorado: o de vários GB). `uploads.test.ts` 28: envio único de ponta a ponta; MIME pela extensão; MD5 errado → incompleto; tamanho errado → recusado, apagado do S3, reserva libertada, `AuditLog` WARNING; formato falso; tipos não aceites e tipo retirado da política; demasiado grande e vazio; quota do projecto com espaço livre na resposta; permissões (FINANCE_MANAGER recusado, outra organização, entregável e categoria de outro projecto, EDITOR só nos projectos atribuídos, só o autor continua o envio); limite de frequência (falso e Redis real: o 31.º recusado); multipart com retoma e ETag composto; parte corrompida; cancelamento; S3 que mente no ETag; conclusão condicional e concorrente; limpeza dos abandonados (24 h); registos sem URLs assinados; motor (limite de paralelismo, interrupção e retoma, ficheiro diferente com o mesmo tamanho, rede a falhar e parte corrompida, ficheiro alterado, 415). **8 mutações, 8 apanhadas** |
| Ficheiro de vários GB (`UPLOAD_LARGE=1`) | **1/1**: 4,5 GB (acima de 2³² bytes), 537 partes de 8 MiB, S3 em disco; interrompido depois de 200 partes e retomado: 337 enviadas depois, nenhuma repetida; SHA-256 e ETag `-537` certos; `usedBytes` 4 500 000 000 e reserva 0. 97 s no Mac |
| Detector de migrações | Sem migração nesta fase |
| CI do GitHub | `c27824f` (run 44532054647), `4a6df2f` (run 44533787615) e `0ab17ad` (run 44535047021): **5/5**. O primeiro passou sem as rotas: nenhum teste importava os ficheiros `route.ts` (falha 7) |
| Deploy | Sem migração. `c27824f`: 278/278 na imagem, app `healthy`, mas `/api/files/uploads` respondia **404**. `4a6df2f` e `0ab17ad`: 283/283 na imagem (+1 ignorado: a verificação do `.gitignore` precisa do `.git`, que não entra na imagem); as 5 rotas no build; app `healthy`; 5 tarefas agendadas |
| Bucket real (`r2-real-proof.sh`) | **16/16** (12 anteriores + 4 da fase 5: envio único com a `Origin` do site e `Access-Control-Allow-Origin` confirmado; multipart de 3 partes interrompido e retomado, ETag `-3`; formato falso → 422 e objecto apagado; cancelamento → `ListParts` deixa de o conhecer). Objectos de prova apagados no fim |
| `verify.sh` | `c27824f`: 89/0, **sem detectar a falta das rotas**. `4a6df2f`: 90/1 (a verificação nova mandava um identificador inválido e recebia 400). `0ab17ad`: **91 PASS, 0 FAIL** (5 tarefas agendadas com a limpeza dos uploads; outra origem → 403; mesma origem sem sessão → 401) |
| Produção (pedidos sem sessão) | `/admin/ficheiros` → 307 para `/admin/entrar`; `POST /api/files/uploads` de outra origem → 403; da mesma origem sem sessão → 401; site 200 |
| Limpeza dos abandonados | Execução manual às 13:25:47 UTC: 1 organização, 0 envios cancelados, código 0, gravada em `shared/last_storage_cleanup`. Agendada aos 20 minutos de cada hora; a primeira execução automática (14:20 UTC) ainda não tinha acontecido à hora deste registo |
| Desktop, tablet, telemóvel e rede lenta (ST-5.3) | **Não verificado.** Produção tem 0 projectos e não se criam dados fictícios; o login local exige o bootstrap interactivo |

### Riscos remanescentes

1. **A interface de envio não foi usada num browser com sessão**, nem em tablet, telemóvel ou 3G real. O motor está provado em Node (paralelismo, interrupção e retoma, falhas de rede, parte corrompida, ficheiro alterado, 4,5 GB) e no R2 real com a `Origin` do site; o `XMLHttpRequest`, o `Blob.slice` e o desenho no ecrã não.
2. **Ainda não há envios possíveis em produção:** 0 projectos. O primeiro envio real acontece quando houver um projecto verdadeiro.
3. **Sem CSP no Nginx.** Quando a Etapa 7 a puser, o `connect-src` tem de incluir `https://<conta>.r2.cloudflarestorage.com`, senão os PUT param.
4. **O SHA-256 é declarado pelo browser**, não recalculado no servidor (o servidor não lê o ficheiro inteiro). O tamanho, o MD5 de cada parte e o ETag são verificados pelo R2 e pelo backend.
5. **ZIP e PDF não são inspeccionados** para além da assinatura (conteúdo, macros, ficheiros dentro do ZIP), nem há antivírus. Nenhuma tarefa do roteiro o prevê; fica para decisão (antivírus custa CPU e RAM na CPX32).
6. Não há rota de download: os ficheiros enviados ainda não chegam a clientes. É a fase 6 (ST-6), com o bloqueio financeiro.
7. Herdados: bucket lock por activar (`daily/`, `pre-deploy/`, `manual/`); entrada com TOTP nas duas contas OWNER por confirmar; Next 16.4.6 e `picomatch` (ADR-017) a 23/11.

---

## Armazenamento R2 — fase 6: ST-6.1 a ST-6.3 (2026-11-19)

| Campo | Informação |
|---|---|
| Pedido | «Fase 6 (ST-6) aprovada, com estas condições» (19/11): confirmar a limpeza das 15:20; saldo só do livro-razão, download só com saldo em dívida ≤ 0, `file:download`; CSP no Nginx com o R2, testada; links assinados e curtos gerados só depois da permissão e do saldo; SHA-256 no servidor e antivírus registados como pendentes |
| Alterações | Migração `20261119180000_download_st6` ([005](migrations/005-download-st6.md)): `LedgerEntry.projectId` imposto pelo trigger, `app_project_balance`, libertação no `Deliverable`; `Project.balanceMinor`/`financialStatus` sem escrita pela app (privilégios por coluna). Política `decideDownload` reescrita; casos de uso `downloadFile`, `releaseDeliverable`, `revokeRelease`; `PrismaDownloadStore`/`PrismaReleaseStore`; rota `GET /api/files/{id}/download` (302, 5 min, `no-store`, `no-referrer`); link «Descarregar» em `/admin/ficheiros`; permissão `deliverable:release` (OWNER, FINANCE_MANAGER). CSP no Nginx (`map` + snippet), `deploy/lib/csp.sh`, validação num contentor descartável antes de recriar o Nginx, aviso quando o próprio `deploy.sh` muda. [ADR-019](adr/ADR-019-download-livro-razao-e-csp.md), [ARQ §5.8](STORAGE-ARCHITECTURE.md) |
| Resultado | ✅ **ST-6.1 e ST-6.2 concluídas; ST-6.3 implementada sem interface.** Em produção desde `ca560e1` (o primeiro deploy deixou a CSP sem o R2 durante cerca de 10 min; falha 9). **Fase aprovada pelo responsável a 20/11** («aprovo a fase 6») |

### Condições prévias (confirmadas antes de começar)

| Pedido | Resultado |
|---|---|
| Limpeza agendada das 15:20 (14:20 UTC) | Correu às 14:20:04 UTC: «limpeza: 0 cancelados, 0 por cancelar, 1 organizações»; `shared/last_storage_cleanup` actualizado e nenhum alerta AVISO/CRITICO, o que só acontece com código de saída 0. Nada apagado: 0 `FileObject` e 0 registos de ficheiros no `AuditLog`. A linha do cron aparece no syslog |
| Bucket lock de 35 dias: nomes únicos e nada apaga ou sobrescreve o que tem menos de 35 dias | 20 objectos (10 `daily/`, 3 `manual/`, 7 `pre-deploy/`), de 16/11 08:42 a 19/11 10:33. Em todos, a data do R2 fica 1 a 7 s depois da hora no nome: nenhum foi sobrescrito. Nome com data ao segundo + `flock` + `r2_new_name`, que recusa um nome existente ou uma listagem falhada. A única eliminação é `rclone delete --use-server-modtime --min-age 36d` dentro de cada prefixo; o `find` local só apaga o disco do servidor. O `_teste/` é escrito e apagado pela reconfiguração do token: o lock deve cobrir só `daily/`, `pre-deploy/` e `manual/`. **Não verificado:** regras de ciclo de vida do bucket no painel da Cloudflare (nenhuma pode apagar antes dos 36 dias) |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | Testes de mutação: 3 das 10 sobreviveram. M5 (contar sem respeitar o limite), M6 (proforma conta como factura emitida) e M9 (projecto do movimento sem regra do cliente) | M5: `countDownload` → `false` no limite, e corrida determinística com barreira (dois pedidos para o último download, só um passa). M6: a proforma do teste passou a estar mesmo emitida. M9: o pagamento do projecto errado passou a ser válido em tudo o resto, e a mensagem exacta é verificada. **10/10 apanhadas** |
| 2 | Revisão do `deploy.sh`: um `compose up -d nginx` com o ambiente novo recriava o Nginx **antes** do `nginx -t`. Com uma configuração inválida, o Nginx de produção ficava em ciclo de reinício | Validação primeiro, recriação depois; `tests/tooling/deploy-script.test.ts` (3 dos 5 testes falham contra o `deploy.sh` de `0ab17ad`) |
| 3 | O `init-ssl.sh` também faz `compose up -d nginx`, sem a origem do R2: recriava o Nginx com a CSP fechada | `deploy/lib/csp.sh` partilhado pelos dois scripts, com testes (só esquema e anfitrião; nada do resto do `app.env` impresso; 5 origens inválidas → vazio e AVISO) |
| 4 | `tests/db/storage.test.ts` intermitente (1 vez no `test:db`; 2 em 25 execuções isoladas): a parte recusada pelo S3 (MD5 de outra parte) chegava como `UND_ERR_SOCKET` («other side closed», 0 bytes lidos), uma terceira forma da mesma recusa. Falha do teste, desde a fase 3; a prova no R2 real já a aceitava | `putRefused` aceita também `UND_ERR_SOCKET`; o `listParts` seguinte continua a provar que nada ficou guardado. 30/30 depois |
| 5 | `schema.test.ts`: a lista de migrações e a das funções que a app executa não tinham a migração e a função novas | Listas actualizadas (6 migrações, 8 funções); o `verify.sh` também |
| 6 | O ADR desta fase ia ser o 018, que já existe (segredos e bootstrap do OWNER) | ADR-019; referências corrigidas |
| 7 | `invariants.test.ts` «projecto PAGO só com saldo zero» inseria com o papel da app, que já não escreve `financialStatus` (42501) | Insere como dono do esquema; a CHECK continua testada |
| 8 | Erros ao escrever os testes novos (relação `client` que não existe em `FileObject`, ETag sem o formato MD5, nota de crédito que deixava a factura `PARTIALLY_PAID` com 0 em dívida, coluna `at` do `AuditLog`, `FileKind` sem `IMAGE`) | Corrigidos nos testes; as regras da base estavam certas e recusaram cada um |
| 9 | **Produção, primeiro deploy de `ca560e1`: CSP com `connect-src 'self'` sem o R2.** O bash lê o `deploy.sh` inteiro antes do `git checkout`; correu o `deploy.sh` de `0ab17ad`, que não exportava `R2_FILES_ORIGIN`, e o Compose usou o valor vazio. Os envios do browser para o R2 ficaram bloqueados (sem impacto: 0 projectos, nenhum envio possível). O `verify.sh` novo apanhou-o (98/1) | Segundo deploy do mesmo commit, já com o `deploy.sh` novo: validação, recriação, `verify.sh` **99/0**. O `deploy.sh` passa a avisar no fim quando ele próprio mudou nesse deploy, e o teste da falha 2 prende a ordem |

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **308/308** (+1 ignorado) (+24 desde a fase 5: política de download, rota, `CLIENT` sem `file:upload` enquanto faltarem a ST-8.5 e a ST-8.6, CSP real com `nginx:1.28-alpine` em 5 caminhos e sem origem, `r2_files_origin`, ordem do `deploy.sh`, rota de download no Git). `next build` com `/api/files/[id]/download` |
| Testes da base (`test:db`) | **317/317** (+24; 1 ignorado: o de vários GB). `downloads.test.ts` 24: projecto herdado, recusado e de outro cliente; saldo = soma do livro-razão depois de pagamento, estorno, reembolso e nota de crédito; RLS; app sem escrita nas colunas antigas (42501); equipa (URL, conteúdo e `Content-Disposition` lidos do S3; EDITOR só atribuído; FINANCE_MANAGER recusado); 404 sem revelar; limite de frequência; URL expirado → 403 do S3; cliente: sem factura, com dívida, pago, crédito a favor, `Project.financialStatus = PAGO` falso ignorado, proforma não conta, multimoeda, pré-visualização, outro cliente, não publicado, fora do prazo, limite com corrida; libertação e revogação com `AuditLog` CRITICAL e finanças intactas. **10 mutações, 10 apanhadas** |
| Detector de migrações | 20/20; a migração 005 não tem instruções destrutivas |
| CI do GitHub | `ca560e1` (run 44555069534): **5/5**. O teste da CSP correu com Docker (5 testes, 1 ignorado: o de «sem Docker») |
| Deploy | `ca560e1`: migração aplicada, cópia antes das migrações, 301/301 na imagem (+3 ignorados: CSP com Docker e `.git`), app `healthy`. Primeiro deploy: CSP sem o R2 (falha 9). Segundo deploy: `nginx -t` num contentor descartável e só depois a recriação |
| `verify.sh` | Primeiro deploy: 98/1 (apanhou a CSP sem o R2). Depois do segundo: **99 PASS, 0 FAIL** (+8: 8 funções com `app_project_balance`; app sem escrita em `balanceMinor`/`financialStatus` e com escrita nas outras colunas; 0 movimentos com projecto diferente do da factura; download sem sessão → 401; navegação de outro site → 403; `connect-src 'self'` + R2; `frame-ancestors`/`object-src 'none'`; CSP também nas respostas de erro) |
| Bucket real (`r2-real-proof.sh`) | **16/16**, depois do segundo deploy |
| Deploy de `948e5bf` (aviso do `deploy.sh` e teste da ordem) | CI 5/5 (run 44557963279); 306/306 na imagem (+3 ignorados); Nginx não recriado (configuração igual); `verify.sh` **99/0** |
| Browser em produção (Chrome) | `/` e `/admin/entrar` sem violações da CSP na consola; o JavaScript do Next corre e as fontes carregam. XHR `PUT` para o R2 dos ficheiros: **sem violação** (falha só por CORS, porque não é assinado). XHR para `example.com`: **bloqueado por `connect-src`**. Link para o R2 (como o 302 do download): a navegação chega ao R2 e o R2 recusa o pedido sem assinatura |
| Download de ponta a ponta em produção | **Não verificado:** 0 projectos, 0 entregáveis e 0 ficheiros; não se criam dados fictícios. Coberto pelos testes da base com S3 e pela prova no R2 real («download com o nome e o tipo pedidos») |

### Riscos remanescentes

1. **Não há portal de cliente:** o download do cliente está provado com actores de teste, não em produção. Entregáveis `PASSWORD` e `PUBLIC_LINK` dão 404 a clientes.
2. **A libertação administrativa não tem interface**; só os casos de uso, testados.
3. **`'unsafe-inline'` em `script-src` e `style-src`** (ADR-019 §3): a CSP não trava um script injectado inline. Mitigado pelo resto da política e por não haver HTML de utilizadores; reavaliar com o CMS.
4. **SHA-256 no servidor (ST-8.5) e antivírus (ST-8.6) pendentes**, obrigatórios antes de `CLIENT` ter `file:upload`; um teste falha se a permissão for concedida antes.
5. **A equipa descarrega sem depender do saldo** (ADR-016 §2.8, mantido no ADR-019 §2.4), com `FileAccessLog`.
6. **URL de 5 min, não 15** (ADR-019 §2.3): mais restritivo; o download longo continua depois de começar.
7. `Project.balanceMinor`/`financialStatus` ficam na tabela, congelados; removê-los é destrutivo e precisa de autorização.
8. Herdados: interface de envio por validar em desktop, tablet e telemóvel; bucket lock por activar e regras de ciclo de vida do bucket por confirmar no painel; entrada com TOTP confirmada no OWNER do bootstrap (19/11 14:36:50 UTC), por confirmar no OWNER de reserva; Next 16.4.6 e `picomatch` (ADR-017) a 23/11.

---

## Incidente: «Algo correu mal» na entrada do primeiro OWNER (2026-11-19)

| Campo | Informação |
|---|---|
| Pedido | Captura do iPhone às 15:34 (14:34 UTC): `/admin` com «Algo correu mal», referência `1918543999`. «O primeiro owner deu esse erro» |
| Causa | **Provada às 17:14 UTC, com os logs novos** (falha 5): qualquer código errado ou expirado dava a página de erro. Antes disso, sem prova: os logs da app das 14:34 UTC foram apagados quando o deploy recriou o contentor (driver `json-file`). Sem `AuthEvent` de falha nesse minuto; nada no log do Postgres. O mesmo OWNER entrou com êxito às 14:36:50 UTC, no iPhone. O digest só existe para um erro lançado no servidor, por isso foi uma excepção dentro de uma server action (palavra-passe ou código) |
| Defeitos encontrados | Dois que dão esta página, provados e corrigidos (abaixo); mais a falta de logs, que impediu provar qual foi |
| Resultado | ✅ Cinco correcções com testes que falham antes. As quatro primeiras em produção desde `c2f2500`; a quinta depois, porque o OWNER de reserva continuou sem conseguir entrar às 17:14 UTC |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | **5 códigos errados ou expirados seguidos bloqueiam a conta 15 min no plugin de 2FA** (`accountLockout`), que a partir daí lança `APIError` 429. O gateway só tratava 400/401/403 como recusa, por isso o 429 subia como erro do servidor: a página «Algo correu mal» com um digest, sem `AuthEvent` e sem dizer ao utilizador que espere. Reproduzido em `tests/db/auth.test.ts` antes da correcção | O gateway devolve `locked` com 900 s (`TWO_FACTOR_LOCKOUT_SECONDS`, a mesma constante da configuração); o caso de uso regista `MFA_FAILED` «locked» e o formulário mostra o tempo de espera. Testes: código errado → `invalid_code` e o certo entra; 5 errados → o certo é recusado com `locked`; conta já bloqueada → `locked`. Os dois últimos falhavam antes |
| 2 | Qualquer outra excepção inesperada da biblioteca na entrada ou no código dava a mesma página, sem registo | `signIn` e `verifySecondFactor` apanham-na: `console.error` com o passo e o nome do erro, `AuthEvent` com `error:<nome>[:<estado>]` (sem a mensagem, que pode ter dados) e mensagem no formulário («Tente de novo dentro de momentos…»). Teste com falhas simuladas: 2 eventos, nenhum texto da mensagem no registo; falhava antes |
| 3 | **Separador aberto antes de um deploy:** os identificadores das server actions mudam a cada build; ao submeter, o Next lança `UnrecognizedActionError` no browser e a página dizia «Algo correu mal», referência «—». Provado no Chrome contra produção | `src/app/admin/_lib/error-kind.ts`: a página de erro mostra «Página desactualizada» e um botão que recarrega. `tests/ui/admin-error.test.ts` (5 testes; o da página falhava antes) |
| 4 | **Logs da app perdidos em cada deploy** (`json-file` vive com o contentor) | App com o driver `journald` e a etiqueta `versaostudio-app` (persistente em `/var/log/journal`, tecto de 1 GB). `docker logs` continua a funcionar. `tests/tooling/compose-logging.test.ts` (falhava antes) e 2 verificações novas no `verify.sh` |
| 5 | **Causa provada.** OWNER de reserva às 17:14 UTC (18:14 em Luanda): «Não foi possível concluir a entrada» duas vezes. O journal, novo desde a falha 4: `[auth] segundo passo: error:APIError:401 Invalid code`. O build do Next tem **duas cópias da classe `APIError`** (uma nas rotas, outra nas server actions); o «Invalid code» do plugin de 2FA falhava o `instanceof` do gateway. Antes de `c2f2500` subia como erro do servidor, que é a página «Algo correu mal» com referência das 14:34 UTC. Os testes da base não o apanhavam, porque no Vitest há uma só cópia. Os 2 códigos falhados sem `AuthEvent` do OWNER de reserva eram isto | O gateway usa o `isAPIError` da biblioteca, que aceita as duas cópias e o nome da classe, e lê o `statusCode`. `tests/infra/auth-gateway.test.ts` com uma segunda classe `APIError`: 5 dos 6 testes falham antes (código TOTP, código de recuperação, desafio expirado, conta bloqueada, palavra-passe) |
| 6 | OWNER de reserva às 17:40–17:42 UTC: código de recuperação recusado (`malformed_code`, depois `invalid_code`) e conta bloqueada (5 falhas). Os códigos de recuperação têm maiúsculas e minúsculas, e o campo não desligava a maiúscula automática do Safari do iPhone, que põe a primeira letra em maiúscula. **Causa provável, não provada:** os códigos escritos não ficam registados | `BackupCodeField` com `autoCapitalize="none"`, `autoCorrect="off"` e `spellCheck={false}`, mais uma nota a dizer que maiúsculas e minúsculas contam. `tests/ui/backup-code-field.test.ts` (falha antes) |
| 7 | A reposição do 2FA por um OWNER («Repor 2FA» em Equipa) só tinha o teste da recusa a quem não é OWNER; o caminho que desbloqueia um membro nunca tinha sido provado | Teste na base: membro bloqueado (5 falhas) → o OWNER repõe → `TwoFactor` apagado, 2FA desligado, sessões apagadas, `AuditLog` CRITICAL com o OWNER como autor, `MFA_DISABLED` «reset_by_owner» → o membro entra com a mesma senha, só pode configurar o 2FA, recebe um segredo novo e entra com ele. Passou à primeira |

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **314/314** (+1 ignorado) (+6: página de erro, logs da app) |
| Lint, typecheck, unitários (falha 5) | OK · **320/320** (+1 ignorado) (+6: gateway com a classe duplicada); `test:db` 321/321 |
| Lint, typecheck, unitários (falhas 6 e 7) | OK · **322/322** (+1 ignorado) (+2: campo do código de recuperação); `test:db` **322/322** (+1: reposição do 2FA) |
| Testes da base (`test:db`) | **321/321** (+4: código errado, 5 errados bloqueiam, conta bloqueada, falha inesperada) (1 ignorado: o de vários GB) |
| `next build` | OK (à segunda, a falha conhecida da primeira execução) |
| CI do GitHub | `c2f2500` (run 44562959922): **5/5** |
| Deploy | `c2f2500`: 312/312 na imagem (+3 ignorados), app `healthy`, contentor recriado com o driver `journald` |
| `verify.sh` | **101 PASS, 0 FAIL** (+2: driver da app `journald versaostudio-app`; linhas da app no journal) |
| Logs depois do deploy | `docker logs` e `journalctl CONTAINER_TAG=versaostudio-app` mostram as mesmas linhas de arranque |
| Deploy de `38a1218` (falha 5) | CI 5/5 (run 44575913748); app `healthy`; `verify.sh` **101/0**. As linhas de 17:14 UTC continuam no journal depois deste deploy: os logs sobrevivem à recriação. Código errado no formulário em produção **não verificado por mim** (precisa de uma conta real); coberto pelo teste do gateway e pelos testes da base |
| Página desactualizada no browser | **Não verificado em produção** depois da correcção (precisa de um separador aberto antes de outro deploy); coberto pelo teste da página |

### Riscos remanescentes

1. O erro das 14:34 UTC tem a mesma assinatura da falha 5 (código errado ou expirado → página de erro), mas os logs desse minuto perderam-se.
2. Os códigos do OWNER de reserva são recusados pela biblioteca (o segredo decifra; um segredo mal decifrado lançaria outro erro). Sem prova de qual: entrada errada na aplicação autenticadora (as duas contas no mesmo telemóvel) ou relógio. `failedVerificationCount` = 4: mais um código errado bloqueia a conta 15 min.
3. A página desactualizada pede um clique; não recarrega sozinha, para não haver ciclos se o erro vier de outro lado.

---

## Envio de e-mail pelo Resend (2026-11-19)

| Campo | Informação |
|---|---|
| Pedido | «Não consegui aceder, nem com o código nem com autenticação, vamos ativar o resend e resolva essa situação!» (19/11, 18:42 em Luanda) |
| Alterações | [ADR-020](adr/ADR-020-envio-de-email-resend.md). `src/infra/email/resend.ts` (API HTTP, sem SDK); `RESEND_API_KEY` só por ficheiro e `EMAIL_FROM`, as duas ou nenhuma; a recuperação diz quando o envio falha (`email_failed`, `AuthEvent` com o estado HTTP); segredo `resend_api_key` montado só na app; `deploy/configure-email.sh set/test/status/off`; `verify.sh` com o ficheiro, a montagem, o ambiente e «chave e remetente juntos» |
| Resultado | ✅ **Activo desde 19/11.** O responsável criou a conta, verificou o domínio `versaodigitallda.com` e correu `deploy/configure-email.sh set`: app saudável com a chave e o remetente (`…@versaodigitallda.com`), `verify.sh` 102/0, «chave e remetente juntos (configurado)». O e-mail não repõe um 2FA: o desbloqueio do OWNER de reserva é o «Repor 2FA» (falha 7 do incidente acima) |

### Evidência

| Verificação | Resultado |
|---|---|
| Unitários | **336/336** (+1 ignorado) (+14: envio com `fetch` falso, configuração, `configure-email.sh` e Compose) |
| `test:db` | **323/323** (+1: link por e-mail define a senha uma vez; e-mail desconhecido não envia; falha do envio dita ao utilizador, sem a mensagem do erro no registo; falhava antes) |
| Envio real | `deploy/configure-email.sh test`: Resend aceitou e o responsável **recebeu o e-mail de teste** (19/11). O e-mail de recuperação enviado pela própria app ainda não foi pedido em produção; está coberto pelos testes. DNS a 19/11: DMARC `v=DMARC1; p=none;` publicado; SPF do Resend nos subdomínios de envio (`send`, `rsend`), por isso não precisa de SPF na raiz; SPF da raiz em falta (só o pede o encaminhamento de e-mail do Cloudflare) |

## Segunda rotação do `BETTER_AUTH_SECRET` em produção, v2 → v3 (2026-11-19)

| Campo | Informação |
|---|---|
| Pedido | «Ensaio de rotação do BETTER_AUTH_SECRET em produção aprovado», com seis condições: cópia protegida antes da troca; segredo gerado no servidor e só a impressão digital mostrada; app saudável, `verify.sh` sem falhas e sessões antigas inválidas; TOTP e códigos de recuperação a funcionar; avisar quando as duas contas OWNER podem entrar; a cópia só se apaga depois da confirmação das duas entradas (19/11) |
| Alterações | `deploy/rotate-auth-secret.sh` (`6b3eca4`): o `add` guarda o ficheiro em `.better_auth_secret.antes-v<N>` (mesmo dono e modo, root:deploy 440) e repõe-no sozinho se a app não arrancar; mostra só impressões digitais (12 primeiros caracteres do SHA-256 do segredo); novo `check` (`checkTwoFactor`: cada 2FA decifra só com a versão actual, sem entrar em contas, só contagens), também corrido pelo `retire`; o `retire` já não apaga a cópia, só o novo `forget`, depois de retiradas as versões anteriores. **Correcção** (`bac29f0`): o `auth-tools` passou a montar a chave do Resend (ver falha abaixo); um teste exige os mesmos segredos por ficheiro que a app |
| Resultado | ✅ **Concluída a 20/11.** Versão 3 activa, 2FA recifrados e verificados, entrada com palavra-passe e TOTP confirmada nas duas contas OWNER; só então `retire` (versão 2 fora do ficheiro) e `forget` (cópia apagada) |

### Falha encontrada e corrigida

O primeiro `reencrypt` foi recusado: «Configuração do servidor inválida: RESEND_API_KEY+EMAIL_FROM». Desde que o e-mail ficou activo, o `app.env` tem `EMAIL_FROM`, e o `auth-tools`, que valida a configuração da app inteira, não tinha a chave. Sem danos: a versão 2 continuava a decifrar os 2FA e a app estava saudável. Teste novo em `tests/tooling/rotate-auth-secret.test.ts` (falhava antes); o `auth-tools` continua só na rede interna, sem poder enviar e-mails. Lição: ao acrescentar um segredo à app, rever os serviços que leem o mesmo `app.env` (o `storage-tools` usa um esquema próprio e não é afectado).

### Evidência

| Verificação | Resultado |
|---|---|
| Unitários | **344/344** (+1 ignorado) (+8: script da rotação e paridade de segredos entre `app` e `auth-tools`) |
| `test:db` | **324/324** (+1 e mais asserções: antes da recifra a verificação acusa o 2FA na versão anterior; depois, segredo e 10 códigos decifram só com a nova; um código gasto sai da lista; TOTP e código de recuperação entram só com a versão nova; a sessão antiga continua recusada) |
| CI | 5/5 em `6b3eca4` e em `bac29f0` |
| Antes | Cópia `manual` da base (R2, SHA-256 confirmado). `status`: versão 2, impressão `927f34bf10af` (igual à registada no primeiro ensaio), 2 2FA na versão 2 |
| `add` | Cópia `.better_auth_secret.antes-v3` (root:deploy 440); versão 3 gerada no servidor com `openssl rand -hex 32`, impressão **`acde399d6dfb`**; app `healthy` |
| `reencrypt` | 2 no total, 2 recifrados (depois do deploy de `bac29f0`) |
| `check` | 2 no total, **2 decifram só com a versão 3, 0 partidos; 20 códigos de recuperação por usar** |
| `status` | versões 3 2; `v3=acde399d6dfb v2=927f34bf10af`; cópia guardada; «versão 3: 2 2FA» |
| `verify.sh` | **102 PASS, 0 FAIL** em `bac29f0`; 0 erros no registo da app |
| Sessões | A única sessão por expirar foi criada às 20:34 UTC, antes da troca (cookie assinado com a versão 2): já não abre. `/admin` sem sessão → 307 para `/admin/entrar` |
| Contas OWNER | «Ernesto Luciano» (2FA desde o bootstrap) e «Versão digital» (2FA reposto pelo primeiro OWNER às 20:13 e configurado de novo às 20:34): ambos os 2FA na versão 3 |
| Primeira confirmação | O responsável respondeu «Both signed in», mas a base não tinha nenhuma entrada depois da troca (as últimas eram as de 20:13 e 20:34, com o segredo antigo) e o Nginx só tinha o pedido de teste a `/admin`. Não se avançou; pedida a entrada outra vez |
| Entradas depois da troca | 20/11 07:23:25 UTC «Versão digital» `LOGIN_SUCCESS` + `MFA_VERIFIED` (TOTP); 07:24:06 UTC «Ernesto Luciano» `LOGIN_SUCCESS` + `MFA_VERIFIED` (TOTP), iPhone, páginas do backoffice com 200 |
| `retire` | Recifra: 0 recifrados, 2 já na versão 3; `check` 2/2, 0 partidos, 20 códigos; versão 2 retirada, app `healthy` |
| `forget` | `.better_auth_secret.antes-v3` apagada; 0 ficheiros ocultos na pasta dos segredos. `status`: só `v3=acde399d6dfb`, «versão 3: 2 2FA» |
| Depois | `check` 2/2 só com a versão 3; `verify.sh` **102 PASS, 0 FAIL** |
| Fica | 2 linhas `Session` de antes da troca (19/11 02:11 e 20:34), inutilizáveis; expiram sozinhas. Os códigos de recuperação não foram usados numa entrada real em produção (gastam-se); cobertos pelo `check` e pelos testes |

---

## Armazenamento R2 — fase 7: ST-7.1 a ST-7.3 (2026-11-20)

| Campo | Informação |
|---|---|
| Pedido | «Approve phase 7» (20/11), com a [proposta](roadmap/storage-fase-7-proposta.md) e as decisões D1–D5 como propostas: restauro durante 30 dias e depois eliminação automática; mover só entre projectos do mesmo cliente; guardar todas as versões, cada uma na quota; `file:read` OWN/ADM/PRD (PHO/VID/EDT/STF só nos projectos atribuídos), `file:update` OWN/ADM/PRD, `file:purge` só OWNER, `file_category:manage` OWN/ADM, `file:delete` mantém-se OWN/ADM; 11 categorias iniciais. Fora: acesso do CLIENT, miniaturas, acesso infrequente |
| Alterações | Migração `20261120090000_biblioteca_st7` ([006](migrations/006-biblioteca-st7.md)): `versionOfId`, `purgeRequestedAt`, CHECK das versões, do nome e dos passos da eliminação, trigger diferido do projecto comum, categorias iniciais por trigger, `versaostudio_app` sem `DELETE`/`TRUNCATE` em `FileObject` e `FileCategory`. Casos de uso em `src/application/storage/library.ts` e `categories.ts`; `PrismaLibraryStore`, `PrismaPurgeStore`, `PrismaCategoryStore`; nova versão pelo envio da fase 5 (`replacesFileId`). Páginas `/admin/ficheiros` (biblioteca), `/admin/ficheiros/{id}`, `/admin/ficheiros/categorias`; o envio passou para `/admin/ficheiros/enviar` (e `?versao=`). Eliminação automática na tarefa horária (`deploy/storage-cleanup.sh`); `monitor.sh` avisa ao fim de 3 h sem limpeza. [ADR-021](adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md), [ARQ §5.9](STORAGE-ARCHITECTURE.md). Dependências: `effect` forçado a 3.22.4 ([dependency-audit.md](security/dependency-audit.md)) |
| Resultado | ✅ **ST-7.1, ST-7.2 e ST-7.3 implementadas e em produção** (`f2b87b3`). **Fase aprovada pelo responsável a 20/11** («Aprovo a fase 7»). Interface: o responsável reportou o teste em desktop, tablet e telemóvel como bem sucedido a 20/11 («teste feito com sucesso, tudo certo»), mas a produção tem 0 clientes, 0 projectos e 0 ficheiros e nenhuma alteração de categorias no `AuditLog`: ficaram validadas as páginas, não os fluxos com ficheiros (envio, nova versão, mover, eliminar, categorias) |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | Testes de mutação: 1 das 11 sobreviveu na primeira ronda: tirar a condição da data em `PrismaPurgeStore.due()`. O `requestPurge` volta a verificar a data, e o teste só via o resultado final | Testes directos a `due()` e a `requestPurge` (um ficheiro ainda no prazo não aparece nem é pedido). **11/11 apanhadas** |
| 2 | O `next build` local terminou com um aviso de segurança do próprio Next, dirigido a agentes, a mandar correr um comando de actualização. O comando não foi corrido; mas a 16.4.3 passou a 16.4.6 (`564f0fa`), que tem menos de duas semanas (ADR-011: elegível a 23/11) | Revertido em `873ab86`: `next` e `eslint-config-next` voltam à 16.4.3, que o CI constrói. As advertências moderadas da 16.4.3 ficam nos riscos |
| 3 | O `564f0fa` levou também, por engano, a mudança da página de envio para `enviar/` (estava no índice). O `git revert` entrou em conflito, e o `revert --abort` falhou porque o `npm install` tinha mexido no `package-lock.json` | Os dois ficheiros de dependências repostos a partir do `HEAD`, `revert --abort`, e depois os dois repostos a partir de `78c3029` num commit só de dependências. Sem `reset --hard` nem `push --force`; a mudança da página fica no histórico em `564f0fa` |
| 4 | **CI: a auditoria de dependências falhou** no commit da proposta e no da fase 7 (runs 44695418761 e 44701557988; os outros 4 trabalhos passaram). Advertência nova, GHSA-7589-6fvf-x4pw (`effect` ≤ 3.22.0, alto, publicada a 19/11), trazida pelo `@prisma/config` 7.10.1 | `overrides` com `effect` 3.22.4 (de 22/10, cumpre o ADR-011), fora do intervalo afectado. `prisma validate`, `prisma generate` e as migrações do zero passam. **Sem excepção na auditoria** (não precisou de aprovação). CI 5/5 em `f2b87b3` |
| 5 | Erros ao escrever os testes e a página (tipo do auxiliar `code()` preso a um resultado; `.next/types` com a página antiga depois de a mudar) | Auxiliar genérico; `.next/types` regenerado. Só local |

### Evidência

| Verificação | Resultado |
|---|---|
| Lint, typecheck, unitários | OK · **362/362** (+1 ignorado) (+54 desde a fase 6, em `tests/domain/library.test.ts` (filtros do URL, nome, categoria, confirmação da eliminação), `permissions.test.ts` (as 4 permissões novas, `rbac.md` = `permissions.ts`), `uploads.test.ts` (`replacesFileId`) e `tests/tooling/storage-cleanup.test.ts` (limpeza e `monitor.sh`)). `build:ops` OK |
| Testes da base (`test:db`) | **363/363** (+46; 1 ignorado: o de vários GB). `library-model.test.ts` 18 (regras da migração, uma a uma); `library.test.ts` 19: lista e filtros, páginas por cursor, âmbito «own» (404 fora dos projectos atribuídos), detalhe e histórico, renomear, papéis do D4, categoria, mover (outro cliente recusado, quota recusada com o espaço livre, entregável), eliminar e restaurar, eliminação definitiva à mão (nome escrito, só OWNER), R2 a falhar e a tarefa horária a concluir, eliminação automática aos 30 dias, categorias; `uploads.test.ts` +2 (nova versão: número, categoria herdada, outro projecto recusado). **11 mutações, 11 apanhadas** |
| Detector de migrações | A migração 006 não tem instruções destrutivas; corrido pelo `deploy.sh` |
| CI do GitHub | `f2b87b3` (run 44702402374): **5/5** |
| Deploy | `f2b87b3`: cópia antes das migrações (`versaostudio-20261120T083327Z-pre-deploy.dump`), migração `20261120090000_biblioteca_st7` aplicada, app `healthy`, 5 tarefas agendadas. Na base: **11 categorias** (4K, 6K, 8K, Arquivo, Documentos, MP4, Podcasts, ProRes, RAW, Verticais, WAV), 0 ficheiros |
| Limpeza horária (à mão, depois do deploy) | «0 cancelados, 0 por cancelar; 0 eliminados definitivamente, 0 por eliminar; 1 organizações», saída 0, `last_storage_cleanup` 08:34:23 UTC |
| `verify.sh` | **108 PASS, 0 FAIL** (+9: `INSERT,SELECT,UPDATE` em `FileObject` e `FileCategory`, 11 categorias por organização, 9 triggers diferidos, limpeza há menos de 2 h, 0 eliminações em atraso há mais de 2 h, `/admin/ficheiros` sem sessão → `307 /admin/entrar`) |
| Bucket real (`r2-real-proof.sh`) | **17/17** (+1, `real-purge.test.ts`): o token dos ficheiros apaga mesmo (nenhuma regra do bucket o impede), só o que passou o prazo sai, e apagar outra vez não é erro |
| Interface em produção | **Não verificada com sessão** (o responsável valida; nenhum login feito pelo agente). 0 ficheiros: não se criam dados fictícios |

### Riscos remanescentes

1. **Interface validada só em parte:** o responsável reportou o teste em desktop, tablet e telemóvel como bem sucedido a 20/11 («teste feito com sucesso, tudo certo»), mas a produção tem 0 clientes, 0 projectos e 0 ficheiros e nenhuma alteração de categorias no `AuditLog`: ficaram validadas as páginas, não os fluxos com ficheiros (envio, nova versão, mover, eliminar, categorias). O primeiro envio real com sessão (ST-5.3, herdado da fase 5) continua por fazer e precisa de um cliente e de um projecto reais.
2. **Next 16.4.3 tem advertências moderadas** (fugas no `'use cache'`, SVG na optimização de imagens; nenhuma usada aqui). A correcção, 16.4.6, fica elegível a 23/11, com a revisão da excepção do `picomatch` (ADR-017). Até lá o `next build` local mostra o aviso de segurança e termina; o CI e a imagem constroem.
3. **`effect` forçado** a 3.22.4: sai do `overrides` quando o Prisma trouxer uma versão corrigida.
4. Eliminar uma versão antiga **não poupa espaço durante 30 dias** (D1, D3); só a eliminação definitiva liberta a quota.
5. Um ficheiro num entregável **não se move** (ADR-021 §2.3): sai primeiro do entregável.
6. A eliminação automática depende da tarefa horária: o `monitor.sh` avisa às 3 h sem limpeza e o `verify.sh` falha com uma eliminação em atraso há mais de 2 h.
7. Fora desta fase: acesso do CLIENT à biblioteca (depende de ST-8.5/8.6), miniaturas, acesso infrequente.
8. Herdados: bucket lock e regras de ciclo de vida das cópias por confirmar no painel; libertação administrativa sem interface; SHA-256 no servidor e antivírus (ST-8.5, ST-8.6).

---

## Armazenamento R2 — fase 8: ST-8.1 a ST-8.6 (2026-11-20)

| Campo | Informação |
|---|---|
| Pedido | «Aprovo D1–D6» (20/11), com a [proposta](roadmap/storage-fase-8-proposta.md): ClamAV na CPX32 com as assinaturas de `database.clamav.net` (D1); clientes até 2 GB por ficheiro, ficheiros da equipa acima de 2 GB `NOT_SCANNED` com o SHA-256 verificado (D2); ninguém descarrega antes do resultado (D3); bloqueado eliminado logo, sem restauro, auditoria CRITICAL; SHA-256 diferente bloqueado sem eliminação automática (D4); papel da base próprio do verificador com um segredo novo criado pelo `setup-secrets.sh` (D5); sem Infrequent Access, `Deliverable.purgeAt` na página dos entregáveis (D6) |
| Alterações | Migração `20261121090000_seguranca_st8` ([007](migrations/007-seguranca-st8.md)): `scanStatus` e colunas da verificação, CHECK, trigger das transições, entregáveis só com ficheiros verificados, papel `versaostudio_scanner` só com 3 funções `SECURITY DEFINER`, app sem `UPDATE` nas colunas da verificação, `app_request_rescan`. Domínio `src/domain/storage/scan.ts`; caso de uso `src/application/storage/scan.ts`; `ClamdClient` (só `node:net`), `PrismaScanStore`, `ObjectReader` no R2; `scripts/ops/file-scanner.ts` e `clamd-check.ts`. Download recusa `PENDING`/`ERROR` (`not_verified`) e `BLOCKED`/`CHECKSUM_MISMATCH` (`blocked`) antes da regra financeira; biblioteca com o estado, «Repetir a verificação» e limites de 60 alterações por minuto; clientes até 2 GB. Compose: `clamav` (imagem fixa por digest, redes `scan` e `clamav_updates`, capacidades mínimas) e `file-scanner` (só leitura, 2 segredos). `deploy.sh`, `setup-secrets.sh`, `scanner-login.sh`, `verify.sh`, `monitor.sh`, `r2-real-proof.sh`, CI. [ADR-022](adr/ADR-022-verificacao-de-ficheiros-clamav.md) (substitui o ADR-016 §2.5; cumpre o ADR-019 §4), [ARQ §5.10](STORAGE-ARCHITECTURE.md) |
| Resultado | ✅ **Fase aprovada (20/11, «Fase aprovada. Antes de fechar, três ajustes»)**; em produção (`0605f74`): `verify.sh` 126/0, `r2-real-proof.sh` 18/18 com o EICAR no clamd de produção. Os três ajustes estão em «Ajustes à fase 8», abaixo |

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 1 | A imagem `clamav/clamav:1.4.7` não tem `arm64` (o CI usa `amd64`, o Mac `arm64`) | Variante `1.4.7_base-debian13-slim`, multi-arquitectura, fixa por digest (a mesma no CI, nos testes e na produção) |
| 2 | `decideScan` dava `CHECKSUM_MISMATCH` quando o clamd falhava a meio (a leitura parava e o SHA-256 ficava incompleto) | O erro do clamd decide antes do SHA-256: nova tentativa. Teste unitário |
| 3 | A resposta do clamd ao limite do stream perdia-se: o clamd fecha a ligação com dados por ler e o RST chega antes da resposta | O cliente aceita a resposta já recebida quando a ligação cai, e espera por ela depois de uma escrita falhada. Continua às vezes «indisponível»; o teste aceita os dois, e em produção nunca acontece (o verificador não envia mais de 2 GB, abaixo dos 2000 MiB) |
| 4 | `INSERT` por coluna em `FileObject` partiu 21 testes de envio: o Prisma envia todas as colunas com valor por omissão | `INSERT` de tabela de volta; o trigger obriga a nascer `PENDING` e sem resultado. Só o `UPDATE` é por coluna |
| 5 | Ajudante dos testes de download: «inconsistent types deduced for parameter $2» (o mesmo parâmetro como enum e como texto) | Conversões explícitas (`$2::"FileScanStatus"`, `$2::text`) |
| 6 | Testes do modelo falharam na suite completa (passavam sozinhos): os ficheiros dos outros testes também nascem `PENDING` e estão à frente na fila, e o ajudante desistia ao fim de 50 | O ajudante trata-os até chegar ao do teste |
| 7 | O `/init` da imagem do ClamAV não arrancava sem `FOWNER` (mudar o modo de `/scantmp`, que já era do utilizador `clamav`) | `cap_add` com `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETUID`, `SETGID`; provado num contentor igual ao do compose, com as assinaturas oficiais |
| 8 | Um clamd em baixo gastaria as 3 tentativas de cada ficheiro em 15 minutos | O verificador só reserva com o clamd a responder (`PING`). Teste de processo |
| 9 | O `docker stop` dá 10 s e o verificador podia estar a dormir 30 s | Esperas canceladas pelo sinal: pára em menos de 5 s (teste) |
| 10 | A consulta do `monitor.sh` corre com os erros para `/dev/null`: uma consulta partida calaria os alertas | Alerta quando a consulta falha, e um teste corre na base dos testes todas as consultas do `verify.sh` e a do `monitor.sh` |
| 12 | **CI: a imagem não se construiu** (run 44726139880; os outros 4 trabalhos passaram): o teste da configuração do ClamAV lia `tests/db/global-setup.ts`, que o `.dockerignore` deixa fora da imagem | A imagem do ClamAV passa a ter uma fonte única, o `docker-compose.yml`, lida pelos testes da base; o teste da configuração só confirma que está fixa por digest. Estágio de testes da imagem construído localmente: 412 passam, 3 ignorados |
| 11 | Mutação sobrevivente: sem a guarda do restauro no `PrismaLibraryStore`, a base recusava na mesma, mas com um erro em vez de «não se restaura» | Teste do caso de uso: `BLOCKED` e `CHECKSUM_MISMATCH` → `blocked`, `CLEAN` restaura |
| 13 | **Produção, `verify.sh` depois do deploy de `3b650a5`: 124/1.** «Camada gravável vazia» falhava com 12,3 kB na app e no verificador: são os pontos de montagem que o Docker cria para os segredos (ficheiros vazios em `/run/secrets`); os dois contentores são só de leitura e não escreveram nada (`docker diff`). O tamanho da camada (`docker ps --size`) nunca é 0 com segredos montados | `0605f74`: conta o `docker diff` sem esses pontos, e só esses; um contentor em falta não passa por vazio; confirma `ReadonlyRootfs`. 3 testes novos em `scan-config.test.ts`, que falhavam antes; um deles apanhou o padrão sem dígitos, que deixava contar o `r2_files_secret_access_key` |

### Evidência (local, antes do commit)

| Verificação | Resultado |
|---|---|
| Lint, typecheck | OK |
| Unitários | **414/414** (+1 ignorado: o da CSP que precisa de Docker e openssl) (+52 desde a fase 7). Novos: `tests/domain/scan.test.ts` (respostas reais do clamd, decisão, estados, mensagens, D2, SHA-256 em fluxo com vários blocos e acima de 2 GB), `download-route.test.ts` (409 sem nome do vírus), `tests/tooling/scan-config.test.ts` (15: `clamd.conf`, `freshclam.conf`, serviços do compose, ordem do deploy, `scanner-login.sh`) |
| Testes da base (`test:db`) | **471/471** (+108 desde a fase 7; 1 ignorado: o de vários GB). Novos: `scan-model.test.ts` (30: estado inicial, app sem escrita no resultado `42501`, papel do verificador sem tabelas, reservar e gravar, BLOCKED eliminado com 30 dias e CRITICAL, MISMATCH sem eliminação, uma vez só, tentativas e ERROR, reserva expirada, `SKIP LOCKED`, repetir por organização, transições, restauro recusado, entregáveis); `scanner.test.ts` (10, **clamd real** com o `clamd.conf` de produção: limpo, EICAR, SHA-256 errado, ZIP acima de `MaxFiles`, stream acima do limite, clamd em baixo, objecto em falta, `/scantmp` vazio, PING/VERSION/EICAR); `downloads.test.ts` (+5); `uploads.test.ts` (+1, D2); `library.test.ts` (+2); `abuse.test.ts` (20, ST-8.1); `no-secrets.test.ts` (3, ST-8.2, com o verificador empacotado como processo); `file-scanner-process.test.ts` (3); `ops-queries.test.ts` (34) |
| Mutações | **6 apanhadas, 1 equivalente:** sem o estado no download (3 falhas); sem a comparação do SHA-256 (4 unitários + 1 com clamd real); sem a guarda do restauro na base (1); sem a guarda do restauro no caso de uso (1, depois do teste novo; sobreviveu na primeira ronda, falha 11); `SELECT` em `FileObject` dado ao verificador (3). Equivalente: sem a verificação de `ERROR` no `requestRescan`, a função da base responde o mesmo `not_error` |
| ClamAV de produção (local) | Contentor com a imagem, a configuração, os volumes, as capacidades e o limite do compose: assinaturas oficiais descarregadas (daily 28189), `clamdcheck.sh` «Clamd is up», EICAR → `Eicar-Test-Signature FOUND`, `clamd` e `freshclam` a correr como `clamav`, 962 MiB, `/scantmp` vazio depois da análise, base 113 MB. Contentor e volumes apagados no fim |
| Detector de migrações | A migração 007 não tem instruções destrutivas |
| Produção (só leitura, 20/11) | 0 ficheiros, 0 entregáveis, 1 organização, sem o papel do verificador; última migração `biblioteca_st7`; contentores a usar ~260 MiB, 6,2 GB disponíveis |

### Evidência (CI e produção, 20/11)

| Verificação | Resultado |
|---|---|
| CI do GitHub | `2f11ea5` (run 44726139880): 4/5, imagem (falha 12) · `3b650a5` (run 44726890192): **5/5** · `0605f74` (run 44729649458): **5/5** |
| Segredos (P-13) | Criados pelo responsável com o `setup-secrets.sh` de `3b650a5` (o do servidor ainda era o anterior): `pg_scanner_password` e `database_url_scanner` root:deploy 440; os 8 existentes «mantido». Nenhum valor mostrado |
| Deploy | `3b650a5` duas vezes (o primeiro correu o `deploy.sh` anterior, com o aviso: migração 007 aplicada depois da cópia de segurança, app nova saudável); o segundo activou o login do verificador e subiu `clamav` e `file-scanner`. Assinaturas descarregadas e clamd saudável 32 s depois; o verificador esperou pelo clamd sem reservar ficheiros. Depois `0605f74` (falha 13) |
| `verify.sh` | `3b650a5`: 124/1 (falha 13) · **`0605f74`: 126/0** — clamd com PING e EICAR, assinaturas de 5 h; papel do verificador só com login e as 3 funções, sem tabelas; app sem escrita nas colunas da verificação; 0 ficheiros por verificar ou em `ERROR`; 0 URLs assinados nos registos; app e verificador só de leitura, camada gravável vazia; assinaturas 112 MB; temporários do clamd vazios |
| `r2-real-proof.sh` | **18/18** (3 ignorados: os de «sem R2_FILES_*», que só correm fora do servidor). Novo: bucket real + clamd de produção, limpo → `CLEAN`, **EICAR → `BLOCKED`**, SHA-256 errado → `CHECKSUM_MISMATCH` |
| Memória ([capacity.md](operations/capacity.md)) | `clamav` 969 MiB de 1 750 MiB; `file-scanner` 85 MiB de 256 MiB; servidor 2 522 MiB usados, 5 217 MiB disponíveis, swap 0; disco 9 % |
| Interface | O responsável confirmou (20/11, «Pages load fine») que `/admin/ficheiros` e `/admin/armazenamento` abrem normalmente com sessão depois do deploy. **Os estados da verificação no ecrã ficam por validar**: com 0 clientes, 0 projectos e 0 ficheiros em produção não há nenhum ficheiro onde aparecerem |

### Riscos remanescentes

1. **ClamAV 1.4.7 foi publicado a 18/11** (em produção): o ADR-011 pede duas semanas (elegível a 02/12). Corrige 4 CVE do 1.4.6 (CVE-2026-76422, -76411, -76415, -76414). **Excepção ao ADR-011 aprovada pelo responsável a 20/11** («Allow 1.4.7 now»), só para esta versão e o digest fixado.
2. ~~Um membro de um arquivo acima do `MaxFileSize` (2000 MiB) é saltado em silêncio~~ **resolvido pelo [ADR-023](adr/ADR-023-ajustes-verificacao-rollback-token.md) §2.3** (a falha era maior: ver «Ajustes à fase 8»).
3. Ficheiros da equipa acima de 2 GB ficam `NOT_SCANNED` (D2), agora visível como «Não analisado» (ADR-023); ~~o token do R2 do verificador também escreve (D5)~~ **resolvido pelo ADR-023 §2.2**.
4. ~~Um rollback pelo `deploy.sh` corre o `app-privileges.sql` antigo~~ **resolvido pelo ADR-023 §2.1** (só para rollbacks com o `deploy.sh` desta versão ou posterior).
5. ~~O primeiro deploy corre o `deploy.sh` anterior~~: **feito a 20/11**, os dois deploys de `3b650a5` correram seguidos, com 0 ficheiros em produção.
6. Aviso do `pg` («client.query() when the client is already executing a query») vindo do adaptador do Prisma dentro das transacções da biblioteca; **já existia na fase 7** (confirmado no commit anterior). Não falha hoje; parte com o `pg` 9.
7. Herdados: interface validada só nas páginas (0 ficheiros em produção); primeiro envio real com sessão por fazer; Next 16.4.3 com advertências moderadas até 23/11; `effect` forçado.

## Armazenamento R2 — ajustes à fase 8 (2026-11-20)

| Campo | Informação |
|---|---|
| Pedido | «Fase aprovada. Antes de fechar, três ajustes» (20/11): (1) o rollback corre o `app-privileges.sql` automaticamente, com teste que falhe sem isso; (2) o verificador precisa de escrever no R2? Se não, token só de leitura; (3) «não analisado» visível na interface e no registo, nunca «limpo», com teste para cada caso. Riscos 1, 2, 6 e 7 ficam como estão; revisão do Next/picomatch a 23/11 |
| Alterações | [ADR-023](adr/ADR-023-ajustes-verificacao-rollback-token.md) (substitui o ADR-022 §2.4, §2.5 e as linhas 1 e 3 do §3). **(1)** `deploy/lib/db-scripts.sh`: os scripts da base vêm das migrações aplicadas; cópia em `shared/db-scripts`; o `deploy.sh` lê a biblioteca antes do `git checkout` e salta o antivírus quando a versão não o define; `verify.sh` confere a cópia. **(2)** O verificador só chama `GetObject`: token próprio «Object Read only» (`R2_SCANNER_ACCESS_KEY_ID` + `r2_scanner_secret_access_key`), `deploy/configure-r2-scanner.sh`, prova `dist/ops/r2-token-check.mjs` no contentor, `deploy.sh` pára sem o token, `verify.sh` corre a prova. **(3)** `clamd.conf` `MaxScanSize` 2000M (= `MaxFileSize`); alertas de tamanho → `NOT_SCANNED` com o motivo; «Não analisado: maior que 2 GB» / «…arquivo acima do limite do antivírus» na lista e no detalhe; `FileAccessLog` `SCAN_SKIPPED` com o motivo e `AuditLog` `file.scan.not_scanned` |
| Resultado | ✅ **Em produção (`4281587`, 20/11)**: `verify.sh` 130/0, `r2-real-proof.sh` 18/18, token do verificador provado só de leitura. Falta a aprovação |

### O que se descobriu no ajuste 3

Com a imagem de produção, `clamscan` com os limites dos testes e uma assinatura do corpo do EICAR:
um **ZIP** com um ficheiro interno entre o `MaxFileSize` e o `MaxScanSize` era cortado **sem alerta**
e dava `OK`, mesmo com o EICAR no fim desse ficheiro. Com o `clamd.conf` aprovado (2000/4000 MiB), um
ficheiro interno de 2000 a 4000 MiB passava por limpo. gzip e tar.gz davam sempre alerta. Com
`MaxFileSize = MaxScanSize`, todos os casos dão alerta ou a assinatura (tabela no ADR-023 §1).

### Falhas encontradas e corrigidas

| # | Falha | Correcção |
|---|---|---|
| 14 | ZIP com ficheiro interno entre `MaxFileSize` e `MaxScanSize` → `OK` sem análise (acima) | `MaxScanSize` = `MaxFileSize`; invariante nos testes de configuração |
| 15 | O `test.hdb` do clamd dos testes é o MD5 do ficheiro EICAR inteiro: um EICAR dentro de um ficheiro maior não é detectado | Os testes põem o EICAR num ficheiro interno próprio e não afirmam o que não provam («EICAR depois do corte» saiu dos nomes) |
| 16 | O teste da configuração importava os limites de `tests/db/`, que fica fora da imagem do CI (a mesma causa da falha 12) | Limites em `tests/clamd-test-limits.ts` |
| 17 | `tests/db/scan-model.test.ts` («1.ª e 2.ª falha…», já existente) passou a falhar sempre neste Mac: comparava o relógio da base (VM do Docker, uns ms à frente) com o do anfitrião (`5,00005 ≤ 5`) | A espera mede-se só com o relógio da base (`clock_timestamp()`); a mesma afirmação. 3/3 depois |
| 18 | **Produção: o clamd corria com o `clamd.conf` de antes do ADR-023** (bind mount de ficheiro; o `compose up` não recria o contentor). Um ZIP com ficheiro interno de 2100 MiB dava «OK». 0 ficheiros afectados | `deploy.sh` recria o ClamAV quando a configuração em uso não é a do clone; `verify.sh` prova os limites do clamd em uso com um ZIP acima do limite. Secção própria, abaixo |

### Evidência (local, antes do commit)

| Verificação | Resultado |
|---|---|
| Lint, typecheck | OK |
| Unitários | **433/433** (+1 ignorado). Novos: `tests/domain/scan.test.ts` (respostas `MaxScanSize`/`MaxFileSize` → `too_large`, `MaxRecursion` → limites; decisão `NOT_SCANNED` depois do SHA-256; rótulos e avisos), `tests/domain/token-check.test.ts` (6), `tests/tooling/scan-config.test.ts` (22: `MaxFileSize ≥ MaxScanSize` em produção e nos testes; ligação do rollback; token no compose, deploy e verify; propriedades do `configure-r2-scanner.sh`; `build:ops`) |
| Testes da base (`test:db`) | **488/488** (+1 ignorado; a suite completa deu 487 + a falha 17, que depois da correcção passou 3/3 sozinha). Novos: `scanner.test.ts` «não analisado: nunca CLEAN» (8, **clamd real**: ZIP com ficheiro interno acima do limite, ZIP limpo acima, vários ficheiros que somados passam, ZIP dentro de ZIP, gzip, ficheiro grande + EICAR → `BLOCKED`, EICAR primeiro → `BLOCKED`, equipa > 2 GB; cada um confere estado, `scanResult`, `SCAN_SKIPPED` com o motivo, `file.scan.not_scanned` INFO e o rótulo); `library.test.ts` (+lista e detalhe com o motivo); `rollback-privileges.test.ts` (5, com o `app-privileges.sql` de `f2b87b3`: o antigo devolve o `UPDATE`, o escolhido não); `file-scanner-process.test.ts` (+2: a prova do token sai 1 contra um S3 com escrita e não deixa `_probe/`; sem configuração sai 2) |
| Falham sem a correcção | **(3)** com `MaxScanSize` 20M nos testes: 4 dos testes de arquivo dão `CLEAN`. **(1)** sem `deploy/lib/db-scripts.sh` e com o `deploy.sh` anterior: 3 testes de `rollback-privileges` e 1 de `scan-config`. **(2)** a prova contra o S3 dos testes (que escreve) sai 1 |
| ClamAV de produção (local) | Experiência da tabela do ADR-023 §1 com a imagem fixada por digest |
| CI do GitHub | `638382e` (run 44736721526): **5/5** |

### Evidência (produção, 20/11)

| Verificação | Resultado |
|---|---|
| Token (P-15) | Criado pelo responsável (`versaostudio-app-scanner-ro`, «Object Read only», só `versaostudio-app`) e colocado com `configure-r2-scanner.sh set`; no servidor: ID no `compose.env`, chave root:deploy 440 (64 caracteres). Nenhum valor mostrado |
| Deploy | `4281587` duas vezes: o primeiro correu o `deploy.sh` anterior (com o aviso); o segundo correu o passo novo «Scripts da base» e guardou a cópia em `shared/db-scripts` (marcada `20261121090000_seguranca_st8`) |
| `verify.sh` | **130/0** (+4): cópia dos scripts da base da última migração e igual à desta versão; token do verificador próprio (≠ da aplicação); **token só de leitura** («lê, não escreve nem apaga», no contentor) |
| `r2-real-proof.sh` | **18/18** (3 ignorados, os de fora do servidor) |
| `configure-r2-scanner.sh check` | «token do verificador: lê, não escreve nem apaga» |

### Riscos remanescentes

1. Um arquivo com mais de 2000 MiB de conteúdo total fica `NOT_SCANNED` (antes: analisado até 4000 MiB). Visível no estado e no motivo.
2. **`NOT_SCANNED` descarrega-se como um `CLEAN`** (D2), também num arquivo enviado por um cliente. Hoje os clientes não enviam (`file:upload` não está dado a `CLIENT`). **Decisão pendente do responsável** antes de dar `file:upload` a clientes.
3. Um rollback com um `deploy.sh` anterior a esta versão corre a lógica antiga (`deploy/README.md` diz como fazer).
4. Até o token existir (P-15), o `deploy.sh` desta versão pára antes de construir; a produção fica em `0605f74`.
5. Os do ADR-022 que ficam como estão: 1 (ClamAV 1.4.7), 2, 6 (aviso do `pg`) e 7 (herdados; Next/picomatch revisto a 23/11).

## Armazenamento R2 — ficheiros «não analisados» por origem, ADR-024 (2026-11-20)

| Campo | Informação |
|---|---|
| Pedido | Decisão do responsável (20/11), a aplicar antes de os clientes poderem enviar: (1) enviados por clientes, download bloqueado por omissão; (2) enviados pela equipa, permitido com aviso «Não analisado»; (3) um OWNER pode libertar, com quem, quando e porquê no livro de auditoria; (4) testes para os três casos |
| Alterações | [ADR-024](adr/ADR-024-nao-analisado-por-origem.md); migração [008](migrations/008-nao-analisado-origem.md) (`uploadedByClient` decidido pela base no `INSERT` e imutável; libertação uma vez, só por um OWNER activo, «quando» da base; app sem `UPDATE` em `uploadedByClient`); `scanGate` no domínio e no download (`409` «Não analisado», `ACCESS_DENIED` `SCAN_NOT_RELEASED`); permissão `file:release_unscanned` só do OWNER (rbac.md); «Libertar o download» no detalhe, com justificação de 10 a 500 caracteres; rótulos «Não analisado: bloqueado até um OWNER o libertar» / «…libertado por um OWNER»; botão «Descarregar (não analisado)»; `AuditLog` `file.scan.release` CRITICAL e `FileAccessLog` `SCAN_RELEASED`; `verify.sh` com 2 verificações novas |
| Resultado | ✅ **Em produção (`06d6bbc`, 20/11)**: migração 008 aplicada depois da cópia de segurança, `verify.sh` 132/0, `r2-real-proof.sh` 18/18. Falta a aprovação |

### Evidência (local, antes do commit)

| Verificação | Resultado |
|---|---|
| Lint, typecheck | OK |
| Unitários | **437/437** (+1 ignorado). Novos em `tests/domain/scan.test.ts`: os três casos e os outros estados (`scanGate`, `isReleasable`, rótulos, avisos, mensagens); `permissions.test.ts`: `file:release_unscanned` só OWNER (matriz: 79 permissões, 869 células) |
| Testes da base (`test:db`) | **504/504** na suite completa (+1 ignorado); depois de mexer em 3 ficheiros a meio da corrida, esses 3 outra vez: 80/80. Novo: `tests/db/not-scanned-origin.test.ts` (14): origem decidida pela base (membro → equipa; cliente, desconhecido ou membro desactivado → cliente; o valor da app ignorado; imutável, também para o dono do esquema); **caso 1** (equipa, ADMIN e cliente recebem `not_released`, 3 `ACCESS_DENIED`, nenhum `DOWNLOAD`; rótulo na lista e no detalhe; um `CLEAN` de cliente descarrega-se); **caso 2** (equipa e cliente descarregam, 2 `DOWNLOAD`, rótulo e aviso «Não analisado», nada a libertar); **caso 3** (ADMIN, PRODUCER e cliente `forbidden`; justificação curta ou longa recusada; OWNER liberta: `AuditLog` CRITICAL com `actorId`, `at` e `reason`, `SCAN_RELEASED`, depois descarrega-se e continua «Não analisado»; uma vez só; eliminado ou `CLEAN` não se libertam; a base recusa um ADMIN pela app, um ficheiro da equipa, uma justificação curta, mudar ou retirar, e nascer libertado). `schema.test.ts` (sem diferenças schema ↔ base), `ops-queries.test.ts` (consultas novas do `verify.sh`) |
| Mutações | **4/4 apanhadas:** download sem a origem (1 falha); libertação com `file:update` (1); base sem a verificação do OWNER (1); base a aceitar o valor da app (9) |
| Interface | Não vista no browser: em produção há 0 ficheiros e a validação com sessão é do responsável. Os rótulos e os avisos que a página mostra são os testados acima, pelos casos de uso |
| CI do GitHub | `06d6bbc` (run 44741829530): **5/5** |
| Deploy (20/11) | `06d6bbc`, um deploy (o `deploy.sh` não mudou): cópia de segurança, migração `20261122090000_nao_analisado_origem`, scripts da base guardados com a migração nova, app saudável |
| `verify.sh` | **132/0** (+2: app sem escrita em `uploadedByClient`; guarda `FileObject_origin_guard` activa); cópia dos scripts da base = `20261122090000_nao_analisado_origem`; token do verificador só de leitura |
| `r2-real-proof.sh` | **18/18** (3 ignorados) |

### Riscos remanescentes

1. Um `NOT_SCANNED` da equipa descarrega-se também por um cliente (decisão, ponto 2); o cliente ainda não tem portal onde ver o aviso.
2. Uma libertação não se retira (não pedido); um engano corrige-se eliminando o ficheiro.
3. Um rollback para antes desta versão: a app anterior não aplica a regra (hoje os clientes não enviam, não há nenhum).

**Aprovado pelo responsável (20/11, «Fase 8 e ADR-024 aprovados, com dois ajustes»):** os ajustes estão no ADR-025, abaixo. O risco 1 deixa de existir (o cliente só descarrega depois da confirmação) e o risco 3 passa a ter aviso e confirmação no `deploy.sh`.

---

## Armazenamento R2 — partilha de um «não analisado» com o cliente e rollback, ADR-025 (2026-11-20)

| Campo | Informação |
|---|---|
| Pedido | Ajustes do responsável na aprovação (20/11): (1) ficheiro «não analisado» da equipa: ao partilhar com um cliente (ou tornar o download disponível para ele), confirmação explícita de quem partilha, registada no livro de auditoria (quem, quando); aviso no portal do cliente quando existir; (2) `deploy.sh`: avisar e pedir confirmação num rollback para antes da migração 008 |
| Alterações | [ADR-025](adr/ADR-025-partilha-nao-analisado-e-rollback.md); migração [009](migrations/009-partilha-nao-analisado.md) (`clientShareConfirmedAt`/`ById`, uma vez, por um membro activo, «quando» da base; publicar ou associar a um entregável publicado sem a confirmação → `file_share_not_confirmed`); `scanGate(f, "team" \| "client")`; download do cliente `409` «Ainda não disponível» (`ACCESS_DENIED` `SCAN_SHARE_NOT_CONFIRMED`); `confirmClientShare` com `deliverable:publish` e a caixa obrigatória; «Disponibilizar ao cliente» no detalhe; `AuditLog` `file.scan.share_confirm` WARNING e `FileAccessLog` `SCAN_SHARE_CONFIRMED`; `clientNotScannedNotice()` para o portal; `deploy/lib/rollback-guard.sh` (lista 008 e 009) chamado pelo `deploy.sh` antes de construir e, obrigatório, antes das migrações; `verify.sh` com 1 verificação nova |
| Resultado | ✅ **Em produção (`7389f2c`, 20/11)**: migração 009 aplicada depois da cópia de segurança, dois deploys (o `deploy.sh` mudou), `verify.sh` 133/0, `r2-real-proof.sh` 18/18, guarda do rollback provada no servidor. Falta a aprovação |

### Evidência (local, antes do commit)

| Verificação | Resultado |
|---|---|
| Lint, typecheck | OK |
| Unitários | **453/453** (+1 ignorado). `tests/domain/scan.test.ts`: o destinatário no `scanGate`, `isShareConfirmable`, aviso da equipa com e sem confirmação, aviso do cliente sem o nome de nenhuma assinatura. `tests/tooling/rollback-guard.test.ts` (12, novo): regras perdidas num deploy normal (nenhuma), num rollback para antes da 008 (008 e 009), entre a 008 e a 009 (só a 009) e numa base que ainda não tem a 008 (nenhuma); a lista aponta para migrações que existem; sem terminal e sem `CONFIRMAR_ROLLBACK` recusa e diz o nome a usar; o nome certo confirma, outro valor ou «sim» não; no terminal, igual; no `deploy.sh`, a biblioteca lida antes do checkout, a verificação antes de construir e a obrigatória depois da base e antes da cópia de segurança e das migrações, o clone de volta e `die` sem confirmação, o rollback automático só avisa |
| Testes da base (`test:db`) | **512/512** na suite completa (+1 ignorado). `not-scanned-origin.test.ts` 21 (7 novos): o cliente recebe `not_confirmed` e a equipa descarrega, também num entregável já publicado; EDITOR, STAFF e o cliente recebem `forbidden`, sem a caixa `confirmation_required` e nada muda; PRODUCER confirma: `AuditLog` WARNING com `actorId` e `at`, `SCAN_SHARE_CONFIRMED`, depois o cliente descarrega, e uma segunda vez dá `not_confirmable`; um de cliente, um `CLEAN` ou um eliminado não se confirmam; publicar (depois da confirmação, publica-se) e associar recusados pela base; a guarda recusa um membro inactivo, mudar, retirar, nascer confirmado e um ficheiro de cliente. **Mudança esperada (não removida):** o caso 2 do ADR-024 e o teste de `downloads.test.ts` esperavam que o cliente descarregasse um `NOT_SCANNED` da equipa sem mais nada; agora esperam `not_confirmed` e, depois de confirmar, `ok` |
| Mutações | **9/9 apanhadas:** `scanGate` sem o destinatário; base sem a verificação do membro; publicar sem a recusa; associar sem a recusa; confirmação com `file:upload`; caixa ignorada; `deploy.sh` sem a verificação obrigatória; guarda que confirma sempre; lista sem a 008 |
| Guarda das migrações | 009 sem instruções destrutivas; `migration-guard-test.sh` 20/20; `bash -n` do `deploy.sh` e da biblioteca |
| Interface | Não vista no browser: em produção há 0 ficheiros e 0 entregáveis; a validação com sessão é do responsável |
| CI do GitHub | `7389f2c` (run 44752394548): **5/5** |
| Deploy (20/11) | `7389f2c` duas vezes: o primeiro correu o `deploy.sh` anterior (cópia de segurança `…20261120T142628Z-pre-deploy`, local e cifrada no R2; migração `20261123090000_partilha_nao_analisado`; app e verificador saudáveis; aviso de `deploy.sh` novo); o segundo, com a guarda, sem migrações novas nem avisos de rollback |
| `verify.sh` | **133/0** (+1: guarda `FileObject_share_guard` activa); token do verificador só de leitura (`configure-r2-scanner.sh check`) |
| `r2-real-proof.sh` | **18/18** (3 ignorados) |
| Guarda do rollback no servidor (só leitura, sem deploy) | Com as 10 migrações aplicadas na base de produção e o código de cada versão (`git archive`): `4281587` perde a 008 e a 009, `06d6bbc` só a 009, `7389f2c` nada. Sem terminal e sem confirmação → 1, com «Sem terminal para confirmar: repetir com CONFIRMAR_ROLLBACK=20261122090000_nao_analisado_origem»; `CONFIRMAR_ROLLBACK=sim` → 1; o nome certo → 0. O clone ficou em `7389f2c`, sem alterações |

### Riscos remanescentes

1. A confirmação é por ficheiro: vale para o cliente do projecto do ficheiro (mover só no mesmo cliente, fase 7).
2. Um rollback confirmado desliga na app as regras da 008 e da 009 até ao próximo deploy de uma versão actual (é o propósito da confirmação). O rollback automático não pergunta, para não deixar a app em baixo; avisa.
3. Um rollback feito com um `deploy.sh` anterior a esta versão não tem a guarda (fazer o rollback a partir do clone actualizado, `deploy/README.md`).
4. O portal do cliente não existe: o aviso `clientNotScannedNotice()` está pronto e testado, e ficou como requisito do portal (`storage-r2-tasks.md`, ST-6.2).

**Aprovado pelo responsável (20/11, «Aprovo o ADR-025»).**

---

## Armazenamento R2 — o clamd de produção corria com o `clamd.conf` antigo (falha 18, 2026-11-20)

| Campo | Informação |
|---|---|
| Como se encontrou | Ao preparar a validação da interface pedida pelo responsável (20/11), antes de criar qualquer dado: um ZIP com um ficheiro interno de 2100 MiB, enviado só ao clamd de produção, deu «OK» em vez do alerta de tamanho que o ADR-023 §2.3 garante («nunca CLEAN») |
| Causa | O `clamd.conf` entra no contentor por bind mount de **ficheiro**. O deploy de `638382e` (12:52) trocou o ficheiro no clone (o `git checkout` escreve um ficheiro novo, inode novo); o contentor, criado às 11:38, continuou a ver o anterior (`MaxScanSize 4000M`), e o clamd só lê a configuração ao arrancar. O `compose up -d clamav` não recria o contentor quando só muda o conteúdo de um ficheiro montado. O `verify.sh` verificava o clamd (PING, EICAR, assinaturas), não os limites com que corre |
| Impacto | Desde o deploy de `638382e` até à correcção, um ZIP com um ficheiro interno acima de 2000 MiB ficaria `CLEAN` sem análise completa. Em produção há **0 ficheiros**: nenhum foi verificado com a configuração antiga. O resto do ADR-023 (token só de leitura, scripts da base) não depende disto |
| Correcção | `deploy/lib/clamav-config.sh`: o contentor tem de ser recriado se o que vê em `/etc/clamav/` é diferente do clone, ou se o ficheiro do clone mudou depois do arranque; o `deploy.sh` recria-o (`--force-recreate --wait`) antes do verificador. `verify.sh` com 2 verificações novas: a configuração que o contentor lê é a do clone; e o efeito, `clamd-check.mjs --limits`, um ZIP de 2100 MiB de zeros gerado em fluxo (~10 MB, nada em disco) tem de dar o alerta de tamanho. Tem de ser um ZIP: um gzip do mesmo conteúdo dá o alerta também com a configuração antiga (provado no clamd de produção), e não distinguiria |
| Resultado | ✅ **Em produção (`ee704d1`, 20/11)**: no segundo deploy, «A configuração do ClamAV mudou (clamd.conf): a recriar o contentor»; o contentor passou a ler `MaxScanSize 2000M` e ficou saudável. `verify.sh` **135/0** (+2), com «clamd: limites de tamanho activos (2100 MiB num arquivo → Heuristics.Limits.Exceeded.MaxScanSize)»; `r2-real-proof.sh` 18/18; token do verificador só de leitura. CI 5/5 (run 44758674680; a primeira tentativa da imagem Docker falhou com `ECONNRESET` a descarregar os motores do Prisma no `npm ci`, rede; repetida sem alterações) |

### Evidência

| Verificação | Resultado |
|---|---|
| Diagnóstico em produção (só leitura) | Clone: `MaxScanSize 2000M`, inode 151388, alterado 12:52; contentor: `MaxScanSize 4000M`, inode 151149, criado e arrancado às 11:38 UTC; `clamconf` no contentor: `MaxScanSize = 4194304000`, `MaxFileSize = 2097152000` |
| O que o clamd de produção respondia | ZIP com ficheiro interno de 2100 MiB (três variantes: em fluxo com zip64, com tamanhos no cabeçalho, e o ZIP gerado pela prova nova) → **«OK»** (o da prova: 415 s). gzip de 2100 MiB → `Heuristics.Limits.Exceeded.MaxFileSize` (28 s): por isso a prova usa um ZIP |
| A decisão no servidor (`uutils` coreutils 0.10) | `clamav_config_stale` → «desactualizado: clamd.conf»; contentor inexistente → nada a recriar |
| Unitários | **463/463** (+1 ignorado). `tests/tooling/clamav-config.test.ts` (10, novo): em dia; o caso de 20/11 (conteúdo antigo no contentor); só o `freshclam.conf`; mesmo conteúdo mas alterado depois do arranque; contentor inexistente; contentor sem o ficheiro; `deploy.sh` lê a biblioteca antes do checkout e recria entre o `compose up` do clamav e o verificador; `verify.sh` com as duas verificações; a lista cobre todos os bind mounts de ficheiro do clamav. Um destes testes apanhou um defeito na primeira versão da biblioteca (com `set -e`, um contentor sem o ficheiro terminava a shell em vez de pedir a recriação) |
| Testes da base (`test:db`) | **513/513** na suite completa (+1 ignorado). Novo em `scanner.test.ts`, com o clamd real dos testes: o ZIP da prova acima do limite → `Heuristics.Limits.Exceeded.Max(File\|Scan)Size`; abaixo → `OK` |
| Mutações | **6/6 apanhadas:** clamd dos testes com a configuração antiga (`MaxScanSize` 20M > `MaxFileSize` 10M: a prova dá «OK» e o teste falha); biblioteca sem comparar o conteúdo (3 falhas); sem a data (1); `deploy.sh` sem `--force-recreate` (1); `verify.sh` sem `--limits` (1); prova com um ficheiro interno abaixo do limite (1). A primeira tentativa da mutação do `deploy.sh` alterou a linha do Postgres e não a do ClamAV; refeita na linha certa |

### Encontrado depois da correcção: ZIP64 (falha 19, corrigida a 21/11 pelo ADR-026)

Com o clamd já corrigido, um **ZIP64** com um ficheiro interno de 2100 MiB dá «OK», sem o alerta de tamanho;
o mesmo conteúdo num ZIP de 32 bits dá `Heuristics.Limits.Exceeded.MaxScanSize`. Provado com ZIP64 do Python
(`force_zip64`, e `ZipFile.write` acima de 2 GiB) e do Info-ZIP (`zip -fz`, e `zip` a ler do stdin, que também
escreve ZIP64): todos «OK» em 6 a 19 s. O ZIP64 é o formato das ferramentas para ficheiros acima de 4 GiB e
para escrita em fluxo. A regra do ADR-023 §2.3 («conteúdo acima do limite nunca fica CLEAN») não vale para
estes arquivos. Um EICAR noutro ficheiro interno do mesmo ZIP64 é detectado (a análise continua depois do
ficheiro grande); não se provou se o ficheiro grande é analisado (a assinatura oficial do EICAR é a do ficheiro
inteiro). **Em produção há 0 ficheiros.** Correcção possível, por decidir pelo responsável: o verificador ler o
directório central do ZIP (sem descomprimir) e dar `NOT_SCANNED` quando um ficheiro interno passa o limite.

**Corrigida a 21/11.** O responsável decidiu «não analisado». Ao reproduzir a falha nos testes, viu-se que o
problema era maior: o ClamAV 1.4.7 não lê ZIP64 de todo, e um EICAR num ZIP64 também dá «OK». Correcção e
evidência na secção «ADR-026» abaixo.

---

## Validação da interface com um projecto de teste em produção (2026-11-20)

Pedida pelo responsável depois de aprovar o ADR-025. Tudo marcado «[TESTE]» e a apagar no fim: cliente
`teste-ui-cliente`, projecto `TESTE-UI-20261120`, utilizador do cliente sem conta de acesso (sem palavra-passe,
não entra), entregável `teste-ui-entregavel` publicado, `CLIENT_ONLY`, protegido, sem factura. Cada criação e
cada alteração com `AuditLog` (SYSTEM, WARNING, `test.ui_validation.*`). **Nenhum movimento no livro-razão**
(append-only: ficaria para sempre).

| Passo | Resultado |
|---|---|
| Envio pelo OWNER em `/admin/ficheiros/enviar` (`1-limpo.pdf`, `2-nao-analisado.zip`, `3-bloqueado-por-saldo.pdf`) | CLEAN, NOT_SCANNED (`Heuristics.Limits.Exceeded.MaxScanSize`, ZIP de 32 bits com um ficheiro interno de 2100 MiB), CLEAN; SHA-256 igual nos três. Confirmado no ecrã pelo responsável |
| PDF 3 associado ao entregável protegido (SQL, `AuditLog` `test.ui_validation.attach_file`) | A base aceitou (CLEAN entra num entregável publicado) |
| Download do cliente de teste pelo caso de uso real `downloadFile` (contentor descartável com a imagem e a configuração da app; base com o papel da app, Redis, R2) | PDF 3 → `payment_required`; ZIP → `not_confirmed`. Duas linhas `ACCESS_DENIED` em `FileAccessLog` (`PAYMENT_REQUIRED`, `SCAN_SHARE_NOT_CONFIRMED`), nenhum URL emitido |

O bloqueio do PDF 3 vem da regra do ADR-016 §2.8: um entregável protegido só se descarrega com o saldo
liquidado **e** uma factura emitida. Aqui não há factura (saldo 0 sem factura conta como não pago); não se
criou dívida no livro-razão.

**Ajuste pedido na validação:** a lista `/admin/ficheiros` só mostrava a etiqueta da verificação nos ficheiros
não verificados. Agora todas as linhas têm etiqueta (`ScanStatusTag`, mesmo texto do detalhe), em três tons:
verificado, a pedir atenção (em verificação, não analisado), bloqueado ou erro. `tests/ui/library-scan-tag.test.ts`
(3 testes) falha antes da alteração (componente inexistente; a página condicionava a etiqueta a
`scanStatus !== "CLEAN"`). Unitários 466/466, lint e `tsc` sem erros, CI 5/5; em produção (`a04b14e`): `verify.sh` **135/0**, `r2-real-proof.sh` 18/18.

### Resultado do responsável e limpeza (21/11)

O responsável reportou as partes A e B como passadas. Os registos de 21/11 (hora de Luanda):

| Hora | Registo | Quem |
|---|---|---|
| 05:03:01 | `DOWNLOAD` do PDF 3 (a equipa descarrega sempre) | Ernesto Luciano |
| 05:06:11 | `DOWNLOAD` do ZIP | Ernesto Luciano |
| 05:06:43 | `SCAN_SHARE_CONFIRMED` do ZIP | Ernesto Luciano |
| 05:07–05:09 | `DELETE`, `PURGE_REQUESTED` e `PURGED` do ZIP, do PDF 1 e de uma captura de ecrã enviada por engano | Ernesto Luciano |

O relatório diz que a partilha do ZIP **não** foi confirmada, mas o registo tem a confirmação às
05:06:43, pela conta do responsável, 32 s depois do download e antes da eliminação. Está pedido ao
responsável que confirme se a marcou.

O PDF 3 não se eliminava: «O ficheiro está num entregável publicado ao cliente; não se move nem se
elimina.» A regra está correcta, mas o backoffice não tem ecrã de entregáveis (proposta em
[entregaveis-backoffice-proposta.md](roadmap/entregaveis-backoffice-proposta.md)). A limpeza foi feita
por SQL, numa transacção, só sobre linhas «[TESTE]», com `AuditLog` SYSTEM
`test.ui_validation.cleanup` em cada entidade:
- entregável → `ARCHIVED`;
- PDF 3 eliminado, com a eliminação definitiva pedida pelo sistema (`FileAccessLog` `DELETE` e
  `PURGE_REQUESTED` sem utilizador);
- projecto → `CANCELLED`;
- cliente e utilizador do cliente com `deletedAt`;
- acesso do cliente (`ClientUser`) removido.

O `storage-cleanup.sh` tirou o PDF 3 do R2 («1 eliminados definitivamente»). Provas de que não ficou
nada no armazenamento:
- `HeadObject` das quatro chaves no R2: todas ausentes;
- `storage-reconcile.sh`: «0 objectos (0 B); órfãos 0, em falta 0, tamanho diferente 0, abandonados 0,
  contadores 0»;
- consumo do projecto e do cliente de teste: 0 B.

As linhas de `Client`, `Project`, `Deliverable`, `FileObject` e `User` ficam na base: o `FileAccessLog`
e o `AuditLog` são append-only e as chaves estrangeiras são RESTRICT. O utilizador de teste não foi
apagado de vez para o histórico continuar a mostrar quem tentou descarregar.

A pasta do Ambiente de Trabalho e os ficheiros temporários do servidor foram apagados.

---

## Armazenamento R2 — arquivos que o antivírus não abre por inteiro, ADR-026 (falha 19, 2026-11-21)

**Decisão do responsável (21/11):** «ZIP64 (falha 19): tratar como «Não analisado» quando o antivírus não o
consegue abrir, com as mesmas regras de partilha já aprovadas.» Regra e alcance em
[ADR-026](adr/ADR-026-arquivos-que-o-antivirus-nao-abre.md).

### O que se descobriu ao reproduzir

No clamd dos testes, com a mesma configuração de produção:
- um ZIP com o EICAR dá `FOUND`;
- o mesmo ZIP com **um só** marcador ZIP64 dá `stream: OK`. Há três marcadores: tamanhos a `0xFFFFFFFF`
  no cabeçalho local; tamanhos ou offset a `0xFFFFFFFF` no directório central; o fim de directório ZIP64;
- um ZIP com a flag «cifrado» e o EICAR também dá «OK».

A falha 19 era só um caso disto. Os testes da base provam a resposta do clamd para cada variante antes de
provar o verificador.

### Falhas encontradas e corrigidas

| # | Falha | Correcção | Teste que falhava antes |
|---|---|---|---|
| 19 | Um ZIP64 ou um ZIP cifrado com um vírus ficava `CLEAN` | Depois de um «OK» do clamd, o verificador lê o índice do ZIP e, numa segunda leitura do R2 em fluxo, confere cada cabeçalho local e descomprime e conta cada ficheiro interno, ZIPs internos incluídos. O que o clamd não abre por inteiro fica `NOT_SCANNED`, com o motivo | `tests/db/scanner.test.ts`, «arquivos que o antivírus não abre por inteiro»: o EICAR em cada variante de ZIP64 dava `CLEAN` |

### Evidência (local, CI e produção, 21/11)

| Prova | Resultado |
|---|---|
| Regras do índice (`tests/domain/zip-index.test.ts`) | 22 testes |
| Mutação: sem a inspecção depois do «OK» | 9 testes da base falham |
| Mutação: sem conferir o cabeçalho local | 1 teste unitário falha |
| Mutação: sem verificar os ZIPs internos | 3 testes unitários falham |
| ZIP normal, `.docx` e auto-extraível normal | Continuam `CLEAN` ou `BLOCKED`, como antes |
| CI de `cbf349f` | 5/5 |
| Deploy de `cbf349f` em produção | `verify.sh` **135/0** |
| `r2-real-proof.sh` (R2 real e clamd de produção) | **19 passados**, incluindo «EICAR num ZIP → BLOCKED; num ZIP64 o clamd de produção não o vê, e o verificador → NOT_SCANNED» |

### Riscos remanescentes

- Um ZIP64 dentro de outro formato que o clamd abre (tar, gzip, 7z, RAR, ISO, anexo de PDF) não é
  verificado (ADR-026 §4).
- Um ZIP legítimo com um ZIP interno acima de 32 MiB fica «não analisado».
- Actualizar o ClamAV pode juntar-se mais tarde, com decisão própria.

---

## Entregáveis no backoffice, ADR-027 (2026-11-21)

**Decisão do responsável (21/11):** «Aprovo D1 e D2. D3 com ajuste: quem pode ver entregáveis vê só
«Bloqueado: pagamento pendente»; o saldo e a factura só aparecem a quem tem permissão financeira.» Regras em
[ADR-027](adr/ADR-027-entregaveis-no-backoffice.md).

### Evidência (local, antes do commit)

| Prova | Resultado |
|---|---|
| Unitários (`tests/domain/deliverable-admin.test.ts`) | 13 testes: transições D1, D2 e D3, montantes em BigInt, e casos de uso com uma porta em memória |
| Interface (`tests/ui/deliverables-ui.test.ts`) | 5 testes: link e «protegido» no aviso do ficheiro, etiquetas de estado, menu, saldo só quando o caso de uso o devolve |
| Base (`tests/db/deliverables-admin.test.ts`) | 8 testes, contra o Postgres dos testes e o S3 local (lista abaixo) |
| Suite unitária | 507 passados (1 ignorado) |
| `test:db` completo | 533 passados (1 ignorado), 28 ficheiros |
| `tsc --noEmit` e `eslint .` | Sem erros |

Os 8 testes da base provam:
- RLS e filtro entre organizações;
- o âmbito `own`, também com o filtro por cliente;
- D3 com um PRODUCER (vê o bloqueio, sem valores), o OWNER e o ADMIN (vêem o saldo e a factura), e o
  FINANCE_MANAGER e o SALES (recusados);
- o cliente perde o download logo a seguir a «Retirar do cliente», e a equipa não;
- `publishedAt` fica depois de retirar;
- tirar um ficheiro é recusado com o entregável com o cliente;
- o apagar de vez e o `PURGED`, com os ficheiros eliminados a 30 dias e restauráveis;
- nenhuma linha do `FileAccessLog` se apaga;
- a FK RESTRICT recusa apagar um entregável com registos, mesmo ao dono do esquema (`23503`).

**Mutações** (cada uma reposta e confirmada a seguir):

| Mutação | Apanhada por |
|---|---|
| Tirar ficheiros com o entregável com o cliente | 2 unitários |
| Apagar de vez ignorando os registos de acesso (domínio) | 1 unitário |
| O saldo sai para quem não tem `ledger:read` | 1 unitário |
| Mudar o texto «Bloqueado: pagamento pendente» | 1 unitário |
| O aviso do ficheiro sem link | 1 de interface |
| Retirar do cliente apaga `publishedAt` | 1 da base |
| A lista sem o âmbito `own` | 1 da base |
| `PURGED` sem eliminar os ficheiros na biblioteca | 1 da base |
| Apagar sem tirar os ficheiros do entregável (a FK recusa) | 2 da base |
| O registo de «tirar ficheiro» com `deliverableId` (passaria a contar como acesso) | 1 da base |
| Apagar de vez ignorando os registos (store) | 1 da base |

### Evidência (CI e produção, 21/11)

| Prova | Resultado |
|---|---|
| CI de `391464f` | 5/5 |
| Deploy de `391464f` | `verify.sh` **135/0**; `r2-real-proof.sh` 19 passados |
| `/admin/entregaveis` sem sessão | 307 para `/admin/entrar` |
| Registos da app nos 5 minutos a seguir ao deploy | 0 erros |
| Ecrã com sessão | Por validar pelo responsável. Em produção só existe o entregável de teste já arquivado a 21/11 |

### Riscos remanescentes

- O FINANCE_MANAGER não vê o ecrã: não tem `deliverable:read` pela matriz de hoje.
- Um `PURGED` não volta. Os ficheiros restauram-se 30 dias na biblioteca.
- Criar e publicar entregáveis fica para a fase do portal.

---

## Fase 9 — testes e qualidade do armazenamento, D1–D7 (2026-11-21 e 22)

**Decisão do responsável (21/11):** «Approve D1–D7», sobre
[storage-fase-9-proposta.md](roadmap/storage-fase-9-proposta.md). Correcção do tempo de espera do
antivírus dentro da fase (22/11): «Sim, corrige agora». **Fecho aprovado (23/11):** «aprovo o fecho da fase 9».

### Resultado por decisão

| Decisão | Resultado | Commit |
|---|---|---|
| D1 — testes no browser com sessão | Playwright 13/13 em desktop, tablet e telemóvel, contra uma base local descartável; job próprio no CI | `1750e84` |
| D2 — cobertura | Domínio 99 % (mínimo 90 % no CI), aplicação 83 % (medida no `test:db`) | `1750e84` |
| D3 — catálogo de mutações | `tests/mutations/catalog.ts`, corrido por `scripts/qa/mutate.ts`: 36 entradas (28 unitárias, 8 da base), todas apanhadas | `1750e84`, `e5ee27c` |
| ST-9.2 — mapa regra → teste | [storage-rules-map.md](quality/storage-rules-map.md): 134 regras de ADR-016 a ADR-028; 3 sem teste e 2 em parte no primeiro levantamento, as 5 com teste novo | `2840623`, `6b320e0` |
| D4 — fluxos «[TESTE]» em produção | Feitos pelo responsável a 21 e 22/11; medições e limpeza abaixo. Encontrou a falha 21 | — |
| D5 — restore-test | **58/0** em produção. A primeira corrida desde 16/11 falhou 2 verificações, as duas do script: uma cosmética (o Postgres escreve um CHECK de outra forma depois do restauro) e uma que corria com o papel errado e não provava nada | `1bbfce3`, `f9209bd`, `ad60bcc` |
| D6 — libertar, revogar e retenção | [ADR-028](adr/ADR-028-libertacao-e-retencao-dos-entregaveis.md). Corrige também uma regressão: o store da libertação libertava um entregável já eliminado | `7d1c887` |
| D7 — ClamAV mais recente | Só avaliação: o 1.5.4 detecta 2 de 4 variantes de ZIP64, o 1.4.7 nenhuma. A inspecção do ADR-026 continua necessária; o 1.4.7 fica | `cee8eaf` |

### Falha 20 — a mensagem de sucesso desaparecia com a secção (encontrada pelo D1)

Seis acções escondem a própria secção quando têm sucesso, e a mensagem de sucesso estava dentro dela:
retirar do cliente, libertar e revogar (entregáveis); repetir a verificação, libertar o download e
confirmar a partilha (ficheiros). A acção ficava feita, mas sem mensagem. Corrigida com teste no
Playwright. É a explicação mais provável da diferença de 21/11: a confirmação da partilha do ZIP às
05:06:43 passou, mas o responsável não viu mensagem.

### Falha 21 — a primeira verificação de cada ficheiro de 1 GB falhava (encontrada pelo D4, 22/11)

Os três ficheiros de 1 GB ficaram «Verificado» cerca de 8 minutos depois do fim do envio: a primeira
tentativa de cada um falhou com `clamd_timeout` e voltou à fila (5 min).

- **Causa, medida em produção:** depois do fim do envio, o clamd fica calado enquanto analisa. Para
  1 GB de bytes aleatórios novos, respondeu ao fim de **127,3 s** (envio 5,6 s). O verificador desistia
  aos 120 s sem actividade na ligação.
- **Risco:** a segunda tentativa passou em ~30 s, quase de certeza pela cache de ficheiros limpos do
  clamd. Com a cache limpa (nova base de assinaturas, verificada de hora a hora), um ficheiro de 1 a
  2 GB podia gastar as 3 tentativas e ficar em ERROR. Sem risco de segurança: o ficheiro nunca chega ao
  cliente sem resultado.
- **Correcção (`e5ee27c`):** depois do bloco final, a espera passa a 120 s + 250 ms por MiB enviado
  (quase o dobro do medido): 358 s para 1 GB e cerca de 10,5 min para 2 GB, muito abaixo da reserva de
  2 h da fila. Regra 22.24 do mapa.
- **Teste que falhou antes:** `tests/infra/clamd.test.ts`, com um clamd falso por TCP: 6/6 falharam
  com o código anterior e passam com a correcção. Três mutações novas, todas apanhadas.
- **Prova em produção (22/11, depois do deploy):** o `ClamdClient` do commit, com os valores do
  verificador, enviou 1 GB de bytes aleatórios novos ao clamd de produção, a partir do contentor
  `file-scanner`: «stream: OK», envio 5,6 s, **espera depois do fim 124,2 s** (acima dos 120 s antigos),
  total 129,8 s. Depois: 0 temporários no clamd, `/tmp` do verificador só com o batimento, disco igual.

### D4 — fluxos em produção (hora de Luanda)

| Parte | Resultado | Registo |
|---|---|---|
| 1. Biblioteca | Envio e «Verificado», nova versão, download, categoria «Arquivo», mover TESTE-F9-1 → TESTE-F9-2, eliminar e restaurar | `DOWNLOAD` 8 200 B às 10:11:48 (22/11); `MOVED`, `DELETE`, `RESTORED` |
| 2. ZIP64 | «Não analisado» com o SHA-256 verificado; confirmação da partilha com a mensagem verde (falha 20 corrigida) | `SCAN_SHARE_CONFIRMED` às 10:09:32 |
| 3. PDF do entregável | «Verificado» (CLEAN). Não há ecrã para associar um ficheiro a um entregável (fica para o portal): associado por SQL, com `AuditLog` `test.f9_validation.attach_file` | — |
| 4. Entregável para retirar | Retirar do cliente; retenção a 22/11, que a 22/11 aparece «vencida» e só avisa; tirar o ficheiro (o PDF fica activo na biblioteca); eliminar com o título | `deliverable.file.detach` 17:53:47 e `deliverable.purge` (CRITICAL) 17:53:59, 22/11; estado `PURGED` |
| 5. Entregável protegido | «Bloqueado: pagamento pendente»; libertar com justificação e revogar | Libertação 17:32:47 e revogação 17:32:58, 21/11 |

Depois de eliminar, o endereço fica `?eliminado=purgado&ficheiros=0`. «purgado» é o nome interno do modo
de eliminação que guarda a linha com o estado `PURGED` (na interface, «Eliminado»); «apagado» é o modo
que apaga a linha, só para um entregável nunca publicado e sem acessos. O nome não aparece na página.

**Os dois pontos do responsável, confirmados como esperados:**
- os 3 envios «simultâneos» correram um a seguir ao outro: o envio é de um ficheiro de cada vez, com 4
  partes em paralelo (`uploader.tsx`: quando um acaba, segue o próximo da fila), para não dividir uma ligação de 3G
  por vários ficheiros;
- o ficheiro de 4,9 GB ficou «Não analisado: maior que 2 GB»: o ClamAV não analisa acima de 2 GB; o
  SHA-256 é verificado e o ficheiro segue as regras do «não analisado» (ADR-022 D2, ADR-024).

### Medições do D4

| Medição | Resultado |
|---|---|
| Envio de 4,9 GB | 10:16 → 12:40, cerca de 0,57 MB/s |
| 3 envios de 1 GB | 15:32 → 17:03, 0,53, 0,56 e 0,56 MB/s |
| Gargalo | A ligação do responsável (cerca de 4,5 Mbit/s de envio) |
| Rede da VPS durante os envios (7,9 GB) | Saída +25 MB: os bytes vão do browser para o R2 sem passar pela VPS. Entrada +10,96 GB: as leituras do verificador |
| Disco da VPS e `/tmp` da app | Iguais; `/tmp` da app com 40 B |
| SHA-256 de 4,9 GB no verificador | 121,5 s |
| Resposta do clamd a 1 GB | 127,3 s antes da correcção; 124,2 s depois (falha 21) |

Não medido: CPU e RAM durante os envios (o amostrador tinha terminado antes) e concorrência real de
vários utilizadores (o envio é de um ficheiro de cada vez por sessão).

### Limpeza com prova (22/11)

Uma transacção, só sobre linhas `teste-f9-*`, com `AuditLog` SYSTEM `test.f9_validation.cleanup` em cada
entidade (12 registos):
- 8 ficheiros eliminados, com a eliminação definitiva pedida pelo sistema (`FileAccessLog` `DELETE` e
  `PURGE_REQUESTED`, 16 linhas);
- entregável protegido → `PURGED`; os 2 projectos → `CANCELLED`; cliente com `deletedAt`.

Provas:
- `storage-cleanup.sh`: «8 eliminados do R2, 0 por eliminar»;
- `HeadObject` das 8 chaves no R2: 8/8 ausentes (404);
- `storage-reconcile.sh`: «0 objectos (0 B); órfãos 0, em falta 0, tamanho diferente 0, abandonados 0,
  contadores 0»;
- `StorageUsage`: organização, cliente e projectos a 0 B;
- os scripts e registos temporários na VPS foram apagados (cópia das métricas no espaço de trabalho
  local).

Fica o «[TESTE] Entregável protegido, sem factura» de 20/11 (`ARCHIVED`, 0 ficheiros, nada no R2), à
espera da decisão do responsável.

### Regressão completa depois de `e5ee27c` (22/11)

| Prova | Resultado |
|---|---|
| `tsc --noEmit` e `eslint` | Sem erros |
| Unitários | 524 passados (1 ignorado), 36 ficheiros |
| `test:db` completo | 547 passados (1 ignorado), 28 ficheiros; o verificador contra o clamd real 31/31 |
| Playwright (desktop, tablet, telemóvel) | 13/13 |
| Mutações | 36/36 apanhadas (28 unitárias, 8 da base); `--check`: 36/36 com o texto original |
| CI de `e5ee27c` | Passou (4 min 43 s) |
| Deploy de `e5ee27c` | Concluído; app e verificador `healthy`, o verificador com o código novo |
| `verify.sh` em produção | **135 PASS, 0 FAIL** |
| `r2-real-proof.sh` | 19 passados (3 ignorados: as guardas que só correm sem R2) |

### Riscos remanescentes

- O FINANCE_MANAGER não usa o ecrã de entregáveis (não tem `deliverable:read` pela matriz).
- Uma retenção vencida só avisa na página: não há alerta por e-mail.
- Aviso moderado do Next.js na auditoria de dependências (excepção datada, ADR-017).
- O Playwright corre sobre o `next dev`, sem a CSP do Nginx; a CSP é provada pelo `verify.sh`.
- Os traces do Playwright têm a palavra-passe descartável dos testes (só local e no CI, nunca de
  produção).
- O aviso `?feito=` fica no endereço depois da acção (recarregar mostra-o de novo).
- Concorrência real de vários utilizadores a enviar não foi medida; CPU e RAM durante os envios também
  não.
- «purgado» no endereço é um nome interno; a página diz «Eliminado».
- Não há ecrã para associar um ficheiro a um entregável nem para criar entregáveis (fase do portal).

---

## Fase 10 — documentação e entrega do armazenamento, D1–D5 (2026-11-23)

**Decisão do responsável (23/11):** «Aprovo D1–D5», sobre
[storage-fase-10-proposta.md](roadmap/storage-fase-10-proposta.md). Relatório:
[storage-r2-entrega.md](release/storage-r2-entrega.md).

### Resultado por decisão

| Decisão | Resultado |
|---|---|
| D1 — arquitectura | [STORAGE-ARCHITECTURE.md](STORAGE-ARCHITECTURE.md) reescrito como «o que corre hoje» (ADR-016 a 028, falha 21, tarefas agendadas, autorização conferida contra o `rbac.md`, limites conhecidos). Nota no topo do ADR-005 a apontar para o ADR-016 |
| D2 — guia da equipa | [guia-ficheiros-equipa.md](operations/guia-ficheiros-equipa.md): os estados e os botões com os textos dos ecrãs, conferidos contra o código. Por rever pelo responsável |
| Runbook | [storage-runbook.md](operations/storage-runbook.md): 10 procedimentos; a ordem das recusas do download conferida contra `application/storage/download.ts` |
| Outros documentos | `environment-variables.md` (segredo Docker da chave do R2, `R2_FILES_ORIGIN`, `FRESHCLAM_CHECKS`, `CLAMAV_MEM_LIMIT`, limites do clamd); `capacity.md` §3.1 com as medições da fase 9; `deploy/README.md` e `docs/README.md` com os links; `storage-r2-tasks.md` com o estado real das 30 tarefas |
| D3 — riscos | No relatório de entrega, cada um com dono e fase |
| D4 — Next.js 16.4.6 | `next` e `eslint-config-next` 16.4.3 → 16.4.6 (os 3 alertas moderados do Next desaparecem da auditoria; ficam 7 moderados, todos do `typescript-eslint`/`minimatch`, só de desenvolvimento); excepção do `picomatch` removida. Local: `tsc` e `eslint` sem erros, build, unitários 524 passados, `test:db` 547 passados, mutações 36/36. Playwright: a 1.ª corrida falhou no `auth.setup.ts` (código TOTP apagado pelo React entre o preencher e o clicar, depois da mensagem de erro); a 2.ª, sem alterações, passou 13/13: corrida no teste, não na aplicação. Corrigida no teste (espera pelo campo vazio); depois 13/13 duas vezes seguidas. **Deploy só depois das 20:33 UTC de 23/11**, quando a 16.4.6 cumpre as duas semanas do ADR-011 §2.2; até lá a produção continua em `e5ee27c` (16.4.3). **Fotografia antes do deploy** (13:16 UTC de 23/11, no `e5ee27c`, Next 16.4.3): `verify.sh` 135 PASS / 0 FAIL, `r2-real-proof.sh` 19 passados (3 ignorados por desenho), 0 erros da app em 10 min e 2 em 24 h (ambos «Server Reference ID did not match the expected format»: pedidos de Server Action com um identificador mal formado, de fora), RAM 5,2 GB disponíveis, disco 9 %, carga 0,15; serve para comparar com o depois. **Deploy feito a 23/11 às 20:36 UTC** (`55e326c`, `deploy.sh` saída 0, app e verificador `healthy`, `next` 16.4.6 na imagem): `verify.sh` 135 PASS / 0 FAIL, `r2-real-proof.sh` 19 passados (3 ignorados por desenho), 0 erros da app em 10 min, verificador a arrancar com o clamd, `/admin` 307 para a entrada. Igual à fotografia de antes |
| D5 — entregável «[TESTE]» de 20/11 | `PURGED` por SQL numa transacção com guardas (estado `ARCHIVED`, título «[TESTE]», nenhum ficheiro por purgar), como o «Eliminar» da app: o PDF de 20/11 (já purgado) saiu do entregável com `FileAccessLog` `MOVED`, e `AuditLog` SYSTEM `deliverable.purge` CRITICAL. Resultado: `PURGED`, `purgedAt` preenchido, 0 ficheiros |

### Encontrado ao escrever

- **Excepção da auditoria (`picomatch`, GHSA-fc5q-39xc-vjpf):** venceu a 23/11; o GitHub retirou o alerta
  («Withdrawn Advisory»). Excepção removida; o teste do ficheiro passa a exigir a lista vazia.
- **Instrução perigosa evitada:** o rascunho do `environment-variables.md` mandava correr outra vez o
  `setup-secrets.sh install` depois de mudar a chave do R2; esse script também gera um
  `BETTER_AUTH_SECRET` novo e terminaria todas as sessões. O texto final remete para o §4.1.
- **Horas das tarefas:** o servidor está em UTC; a reconciliação corre às 04:30 UTC (05:30 em Luanda),
  não às 04:30 de Luanda como dizia a arquitectura anterior.

---

## Site público — SP-1: endereços antigos, indexação, robots e sitemap (2026-11-23)

[ADR-029](adr/ADR-029-site-publico-sp1.md) · [proposta](roadmap/site-publico-proposta.md) (D1–D3 aprovadas a 23/11,
«Aprovo D1–D3») · [tarefas](roadmap/site-publico-tasks.md) · commit `6dfa6f2`.

### Problema (encontrado a 23/11 ao preparar a proposta)

Desde a mudança do DNS para a Hetzner (16/11):
- `/fotografia.html`, `/videoclips.html`, `/design.html` e `/edicao-video.html` davam 404;
- a página inicial tinha `noindex, nofollow`, vinda do layout raiz;
- não havia `robots.txt` nem `sitemap.xml`.

O plano de migração previa os 301 antes do corte, e não foram feitos. O site antigo continua intacto no
GitHub Pages (`github.io`), e foi de lá que o texto foi recuperado.

### Testes que falham antes da correcção

As 13 verificações novas do `verify.sh` (secção «Site público»), corridas a 23/11 contra a produção
(`e5ee27c`, código antigo), deram **12 FAIL e 1 PASS**:
- 5 endereços antigos: `301 → mesmo .html` em HTTP e no `www`, e `404` em HTTPS;
- páginas: `200 404 404 404 404`;
- `noindex` em 5 de 5 páginas;
- sem canónico;
- robots 0/2;
- sitemap 0/5;
- sem imagem de partilha.

O PASS é o `noindex` do backoffice.

### Resultados (local e CI, antes do deploy)

| Prova | Resultado |
|---|---|
| `tsc`, `eslint`, build | Sem erros; 5 páginas e 5 imagens de partilha geradas no build (estáticas) |
| Unitários | **542 passados** (1 ignorado), dos quais 18 novos em `tests/domain/site-content.test.ts`: conteúdo válido, lista do Nginx = lista do Next = lista do `verify.sh`, sitemap = rotas, robots, JSON-LD sem preços nem avaliações, escape do `<` |
| `test:db` | 547 passados (1 ignorado), 28 ficheiros: sem regressão (a SP-1 não toca na base) |
| Mutações | **42/42** apanhadas (34 unitárias, 8 da base); 6 novas: destino de um 301, linha em falta no `map` do Nginx, `/admin` fora do robots, limite do título, escape do JSON-LD, canónico com `www` |
| Playwright | **31/31** (13 anteriores + 6 novos × 3 resoluções): 301 directos, 200, título, canónico, sem `noindex`, descrição, um `h1`, `og:image` 200 `image/png`, JSON-LD válido, `/admin` com `noindex`, robots, sitemap, 404 num serviço inexistente, navegação até ao WhatsApp e às perguntas |
| Nginx (contentor descartável `nginx:1.28-alpine`, certificado de teste) | `nginx -t` OK. As 5 páginas antigas × 4 variantes (`http`/`https`, com e sem `www`) + query string: todas `301` directo para a página nova no domínio sem `www` |
| Revisão visual (browser, 1366 px e telemóvel) | Página inicial e fotografia: pacotes, perguntas, chamadas para o WhatsApp; consola sem erros |
| CI (`6dfa6f2`) | 6/6: segredos; lint, typecheck, testes e build; imagem Docker; base; auditoria; browser |

### Falha encontrada pelos testes

A 1.ª corrida do Playwright falhou em 3 de 18 testes, um por resolução: as páginas de serviço não tinham
`og:image`. O `openGraph` definido na página substitui a imagem herdada da página inicial. Corrigido com uma
imagem de partilha por serviço, gerada no build. Confirmado no HTML gerado e depois 31/31.

### Decisões tomadas ao implementar (no ADR-029)

- **Redireccionamentos:** 301 e não 308 no `next.config.ts` (`statusCode: 301`), o mesmo código que o Nginx.
- **Maiúsculas e minúsculas:** o `map` do Nginx compara texto sem distinguir maiúsculas
  (`/FOTOGRAFIA.html` também é redireccionado). É inofensivo.
- **`metadataBase`:** é a constante `SITE_URL` e não o `APP_URL`, para o canónico ser o mesmo em
  desenvolvimento.

### Deploy em produção (23/11)

- **Ordem:** Next.js 16.4.6 (`55e326c`) às 20:36 UTC, provado (`verify.sh` 135/0, `r2-real-proof.sh` 19); depois a SP-1
  (`b3bb7a2`) às 20:44 UTC: `deploy.sh` saída 0, app, verificador e Nginx a correr, `r2-real-proof.sh` 19 passados
  (3 ignorados por desenho), 0 erros da app em 10 min.
- **Os 5 `curl` pedidos pelo responsável:** página inicial com `<meta name="robots" content="index, follow"/>`;
  `HTTP/2 200` sem `X-Robots-Tag`; `sitemap.xml` válido com as 5 páginas no domínio sem `www`; `robots.txt` com
  `Allow: /`, `Disallow: /admin`, `Disallow: /api` e a linha `Sitemap`; `https://www.versaodigitallda.com/` →
  `301` para `https://versaodigitallda.com/`. Os 4 `.html` antigos pelo `www`: um `301` directo para a página nova.
- **Falha encontrada no deploy:** o `verify.sh` deu **135**, não 150. A secção do site estava dentro do bloco
  `--com-reinicio` (opcional), por isso não corria. Teste novo em `tests/domain/site-content.test.ts` (a secção
  vem antes do bloco opcional): falhou antes da correcção, passa depois. Corrigido; o `verify.sh` corrigido,
  corrido contra a produção por `ssh … bash -s` (só leitura, sem o reinício): **150 PASS, 0 FAIL**. O servidor
  recebe o ficheiro corrigido no próximo deploy.

### Por fazer

- **Do responsável:** o Search Console ([passo a passo](operations/search-console.md)) e a revisão do texto e
  dos contactos (SP-1.8, SP-1.9).

**Pedido do responsável (23/11, depois do commit):** `robots: { index: true, follow: true }` explícito no layout
raiz, em vez de nenhuma etiqueta. As páginas públicas saem com `index, follow`; o `/admin` substitui-o por
`noindex, nofollow`. Procurado em todo o projecto: nenhum `noindex` dependente de variáveis de ambiente e
nenhum `X-Robots-Tag` no Nginx. Mais 2 verificações no `verify.sh` (`index, follow` nas 5 páginas, sem
`X-Robots-Tag`). Unitários 542, Playwright 31/31 com o teste a exigir `index, follow`.

**Corrida no teste de ficheiros (CI de `ece220a`, 23/11), anterior à SP-1:**
- **O que falhou:** o teste «enviar, verificar…» no desktop, à espera do botão «Descarregar» durante 3 minutos.
- **Causa:** o snapshot do CI mostra a página do ficheiro desenhada a meio da verificação. Nos «Detalhes» estava
  «Em verificação» e no «Histórico» já «Verificado: sem ameaças»: são duas leituras separadas, e a verificação
  terminou entre elas. O `waitForScan` aceitava o texto «Verificado» em qualquer sítio da página, por isso
  parou sem recarregar.
- **Correcção:** o `waitForScan` espera pelo campo «Verificação» dos detalhes (o `dd` a seguir ao `dt`), que é
  o que decide os botões. A 1.ª tentativa apontava para o `dd` errado (o do «Projecto») e falhou 9 de 13: a
  própria corrida provou-o.
- **Depois:** Playwright **31/31**.
- **Na aplicação:** um recarregar resolve. Fica como nota de interface: os detalhes e o histórico deviam vir da
  mesma leitura.

## Site público — IndexNow (SP-1.10, ADR-030, 23–24/11)

**Pedido do responsável (23/11):** chave IndexNow, ficheiro da chave em `/<chave>.txt`, chave em `INDEXNOW_KEY`,
`POST` a `api.indexnow.org` depois de cada deploy e sempre que uma página for publicada, editada ou apagada no
admin. Sem mexer no `robots.txt`, no sitemap nem na indexação.

**Decisões (ADR-030):**
- Ficheiro da chave por um *rewrite* para um route handler, sem pasta dinâmica na raiz.
- Envio no deploy só quando os ficheiros do site público mudaram desde o último envio aceite (o IndexNow pede
  só URLs alteradas).
- No admin não há edição de páginas antes da SP-5 (D4): fica como critério de aceite do CMS.
- Contentor `indexnow-tools` só com a rede `edge` e só com `INDEXNOW_KEY`.

**Testes:**
- `tests/domain/indexnow.test.ts`, 20 testes, falharam antes da implementação:
  - chave e ficheiro da chave;
  - URLs com `www`, `http`, outro anfitrião, porta, credenciais ou `#` recusadas;
  - 200/202 = aceite, 400/403/422/429/500 = recusa, sem rede não lança;
  - `Content-Type: application/json`;
  - deploy, Compose e rewrite.
- Playwright: o ficheiro da chave com 200, `text/plain` e só a chave; outra chave e a chave em maiúsculas dão 404; robots e sitemap iguais.
- Mutações: +3, todas apanhadas.
- `verify.sh`: +3 (chave no `app.env`, ficheiro da chave, outra chave 404).

**Resultados:** unitários 565 (1 ignorado), `test:db` 547, Playwright 34/34, mutações unitárias 37/37, CI 6/6 em
`fbf51f1`.

**Falhas encontradas:**
1. **CI, `gitleaks` (`09db38a`):** a chave fictícia dos testes (`0123456789abcdef` duas vezes) disparou a regra
   genérica. É um valor de teste, não uma chave real; revisto e aceite em `.gitleaksignore` (`6e85568`). CI verde.
2. **Deploy de `6e85568` recusado pelo Compose:** «mapping key "read_only" already defined». Ao inserir o
   `indexnow-tools`, o `read_only: true` do `storage-tools` ficou no serviço novo; com um YAML tolerante, o
   `storage-tools` teria o disco gravável. O deploy parou antes da base: a produção continuou no `b3bb7a2`,
   saudável. Teste novo (`tests/tooling/compose-structure.test.ts`: chaves repetidas por serviço e `read_only`
   na app, verificador, `storage-tools` e `indexnow-tools`) falhou antes da correcção. Corrigido em `fbf51f1`;
   `docker compose config` local aceita o ficheiro e reproduz a recusa na versão errada.
3. **Commit `fbf51f1` com 1 unitário a falhar:** o meu comando não parava quando os testes falhavam. Foi limite
   de tempo de um teste pesado (2 GB ou ZIP), com a carga do Mac a 191. Sozinhos, 70/70; a suite inteira
   repetida, 565/565; CI 6/6.

**Deploy (23/11, 23:36 UTC, `fbf51f1`):**
- `deploy.sh` saída 0; `configure-indexnow.sh set`: chave `06f0fe2b08287c00175a36a0e103b05f`, app recriada e saudável.
- `curl https://versaodigitallda.com/06f0fe2b08287c00175a36a0e103b05f.txt`: só a chave, HTTP 200,
  `text/plain; charset=utf-8`, 32 bytes. Outra chave: 404.
- **Envio de teste:** HTTP **202** (aceite, chave por validar), as 5 URLs do sitemap, todas sem `www`.
- `verify.sh` **153 PASS, 0 FAIL**; `r2-real-proof.sh` 19 passados; 0 erros da app em 10 min.
- 2.º deploy do mesmo commit (corre o `deploy.sh` novo): «Site público igual ao do último envio: nada a
  avisar». O ramo que envia no deploy usa o mesmo contentor e o mesmo comando do envio de teste; corre no
  primeiro deploy que mude o site.
- SEO igual: `index, follow`, sem `X-Robots-Tag`, `robots.txt` igual, sitemap com 5, `www` → 301.

**Por fazer:** o responsável confirma a chave no Bing Webmaster Tools (o 202 passa a 200 quando o Bing a valida).

## Site público — medição de visitas (SP-1.11, ADR-031, 24/11)

**Decisão do responsável (24/11):** D6 = Cloudflare Web Analytics.

**Encontrado antes de começar:** o site não passa pelo proxy da Cloudflare (DNS directo para a Hetzner, resposta
do Nginx). A injecção automática não se aplica: o script vai na página, e a CSP tem de o autorizar.

**Decisões (ADR-031):**
- Script só no layout do site público e só em produção (`type="module"`, adiado).
- Token público no código (`src/domain/content/analytics.ts`), porque as páginas são geradas no build; `null`
  até o responsável o dar, e sem token não há script.
- CSP por caminho: `/admin` e `/api` ficam com a CSP de antes; o resto ganha o endereço exacto do script e
  `https://cloudflareinsights.com` em `connect-src`, e mantém o R2 (navegação sem recarregar do site para o backoffice).
- Substitui o ADR-029 §2.7 («nenhum script de terceiros»).

**Testes:**
- `tests/domain/web-analytics.test.ts`, 10 testes, falharam antes da implementação (módulo inexistente): produção
  com token, nada fora de produção ou sem token, token mal formado recusado, linha do token legível pelo
  `verify.sh`, HTML do componente, componente só no layout público, CSP do template igual ao que o componente usa.
- `tests/tooling/nginx-csp.test.ts` (Nginx real em Docker): 12 caminhos (6 do backoffice e API, 6 do site,
  incluindo `/administracao`, `/apis` e uma página inexistente). **Falhou com o template antigo e passa com o novo.**
- Mutações: +2 (`analytics.any-env`, `analytics.token-unchecked`), apanhadas; catálogo 39/39.
- Build de produção: sem token, nenhuma página com o script; com um token de teste temporário (não commitado), o
  script na página inicial e nos serviços e em nenhuma página do backoffice.
- `verify.sh`: +4 (CSP do site com o script e o destino, CSP do backoffice sem a Cloudflare, script na página
  só com token). A verificação do `connect-src` com o R2 passou a ler a CSP do backoffice.

**Resultados locais:** lint, typecheck, unitários 575 (1 ignorado), mutações 39/39, build.

**Falhas encontradas:**
1. **Lint (`@next/next/no-sync-scripts`):** a regra não reconhece que um `type="module"` é adiado. Acrescentado
  `defer`, que num módulo não muda o comportamento.
2. **CI, `gitleaks` (`df03996`):** o token fictício dos testes voltou a disparar a regra genérica, como a chave do
  IndexNow a 23/11. Montá-lo com `"0123456789abcdef".repeat(2)` não chegou: 16 caracteres hexadecimais já passam
  o limite. Erro meu: a lição de 23/11 era não pôr um valor destes num identificador com «token» ou «key».
  O histórico não se reescreve: aceite em `.gitleaksignore` (commit, ficheiro, regra, linha) e o comentário do
  teste corrigido (`a6623d0`). CI 6/6 em `a6623d0`.

**Deploy (24/11, 06:49 UTC, `a6623d0`):**
- `deploy.sh` saída 0; Nginx recriado com a configuração nova (passou o `nginx -t` antes); app e verificador saudáveis.
- CSP em produção:
  - `/`, `/servicos/fotografia` e uma página inexistente: `script-src` com
    `https://static.cloudflareinsights.com/beacon.min.js`, `connect-src 'self'` + R2 + `https://cloudflareinsights.com`;
  - `/admin/entrar` e `/api/files/…/download`: iguais a antes (`'self' 'unsafe-inline'`; `'self'` + R2).
- Sem token: nenhuma página com o script.
- O IndexNow enviou sozinho (HTTP 200, 5 URLs), porque o layout público mudou; o texto das páginas não mudou.
- `verify.sh` **157 PASS, 0 FAIL**; `r2-real-proof.sh` 19 passados; 0 erros da app em 10 min.
- SEO igual: `index, follow`, sem `X-Robots-Tag`, sitemap com 5, `www` → 301.

**Por fazer:** o responsável cria o site em Cloudflare → Web Analytics e dá o token; com ele, uma linha no
código, deploy, e o `verify.sh` confirma o script na página.

## Site público — logótipo oficial e favicon (SP-2.0, 24/11)

**Pedido do responsável (24/11):** «mantém o logótipo dos 3 cubos, e também configura o favicon»; depois, o
logótipo oficial (imagem) e o prompt «logótipo adaptativo» (`BrandLogo` com as variantes `full`, `header`,
`icon` e `watermark`, favicon só com o símbolo sobre o squircle espresso).

**Primeira versão errada, nunca publicada:** antes de receber o logótipo, desenhei o símbolo a partir do
cabeçalho do protótipo Stitch: três barras em degrau (`4fbeae8`). O logótipo oficial é outro: um quadrado
grande em baixo à esquerda, um lateral em baixo à direita e um superior por cima da junção. O CI do `4fbeae8`
passou, mas não houve deploy; substituído no commit seguinte.

**Implementação:**
- `src/components/brand/BrandLogo.tsx`: geometria, gradientes, borda reflexiva e brilho do prompt, sem alterações.
  Diferenças pelas regras do repositório:
  - o nome em texto normal com `uppercase` por CSS (o leitor de ecrã lê «Versão Digital», não letras soltas);
  - a variante `full` sem `<h1>` (cada página tem o seu);
  - a assinatura com 11 px, não 9 px;
  - ids dos gradientes únicos por instância (`useId`).
- **Onde está:**
  - cabeçalho do site (`header`);
  - rodapé (`header` + marca de água a partir de 768 px);
  - ecrãs de entrada do backoffice (`full`, no `AuthShell`);
  - topo do painel (`header` sem assinatura).
  - Não há ecrã de carregamento, por isso não se criou nenhum.
- **Telemóvel:** até 640 px, o cabeçalho usa o símbolo com 32 px, o nome numa linha e não mostra a
  assinatura; a 320 px o logótipo acaba aos 193 px e o Menu começa aos 233.
- **Favicon:**
  - `src/app/icon.svg` com o SVG do prompt;
  - `favicon.ico` (16, 32, 48 e 64 px, PNG dentro do ICO) e `apple-icon.png` (180 px, sem cantos transparentes)
    gerados a partir dele com o `sharp` que o Next já instala.
  - Convenção de ficheiros do Next 16 em `src/app/`, não `public/favicon.svg` + `metadata.icons` como no prompt
    (escrito para o Next 14): o Next declara os três no `<head>`, com versão no endereço.

**Falha encontrada (regressão minha):** com o logótipo oficial, mais largo, a navegação completa a partir de 768 px
deixava a página inicial com 876 px num ecrã de 768. Teste novo no Playwright (sem scroll horizontal a 320, 375, 768,
1024 e 1280 px, nas 5 páginas) **falhou antes da correcção** («/ a 768 px: 876»). Correcção: navegação completa só a
partir de 1024 px; abaixo, o Menu.

**Testes:**
- `tests/domain/brand-icons.test.ts` (10):
  - a regra de ouro da geometria nas quatro variantes, no rodapé, no `AuthShell` e no favicon;
  - os materiais e o símbolo decorativo;
  - ids únicos com dois logótipos na mesma página;
  - sem `h1` na variante completa;
  - ICO com 16/32/48/64 em PNG e PNG da Apple 180×180;
  - nada em `public/`.
- **Playwright:** os 3 ficheiros com 200 e o tipo certo, declarados no `<head>`; o teste de scroll horizontal.
- **Resultados:** site público no browser 28/28 (desktop, tablet, telemóvel); unitários 585 (1 ignorado); lint;
  typecheck; build. CI 6/6 em `0572f70`.

**Deploy (24/11, 07:47 UTC, `0572f70`):**
- `deploy.sh` saída 0; app saudável.
- `/favicon.ico` 200 `image/x-icon` (4,9 KB); `/icon.svg` 200 `image/svg+xml`; `/apple-icon.png` 200 `image/png`;
  os três declarados no `<head>`.
- Logótipo no HTML da página inicial (cabeçalho, rodapé, marca de água) e da entrada do backoffice.
- IndexNow enviou sozinho (HTTP 200), porque o cabeçalho público mudou.
- `verify.sh` **157 PASS, 0 FAIL**; `index, follow`; sitemap com 5; 0 erros da app em 10 min.

## Site público — textos humanizados, serviços e logótipo só com o nome (SP-2.1, 24/11)

**Pedidos do responsável (24/11):** «humaniza os textos do site, tem muito travessão, logo na cara que é IA»;
«inclua filmagem com drones 4K» / «fica dentro da produção… pacote essencial ou premium ou à medida da
actividade»; «retire desenvolvimento web»; no logótipo, «quero que apenas tenha o nome Versão Digital, tira o texto
agência de marketing… sem especificações».

**O que mudou:**
- Página inicial e 4 serviços reescritos: frases curtas, na segunda pessoa, sem travessões nem fórmulas de
  marketing («elevar o seu conteúdo», «impacto duradouro»). Os factos (ofertas, pacotes, prazos, FAQ) são os mesmos.
  Os títulos (`title`) não mudaram; as descrições sim, dentro dos 50–160 caracteres.
- Os 7 serviços na página inicial, sem desenvolvimento web; «Filmagem com drone em 4K» nas ofertas da produção e
  uma pergunta frequente (plano Essencial, Premium ou orçamento à medida). Nada sobre homologação.
- Logótipo: só o símbolo e «Versão Digital»; sem a assinatura nem o traço por baixo, em todas as variantes.

**Testes que falharam antes da mudança** (confirmado com o texto e o logótipo antigos):
- «sem travessões no texto público» (conteúdo, imagens de partilha e componentes);
- «os 7 serviços confirmados a 24/11, com os drones dentro da produção»;
- «só o nome, sem assinatura nem enfeites por baixo» (site e backoffice).

**Resultados:** lint, tipos, 588 unitários, 40/40 no browser; CI 6/6 (`6aad9b4`); deploy; `verify.sh` **157 PASS, 0
FAIL**; IndexNow aceite (200, 5 URLs). Em produção: a página inicial sem nenhum «—»; «Filmagem com drone em 4K» em
`/servicos/videoclipes`.

## Site público — pedido de orçamento (SP-3, 24/11, [ADR-032](adr/ADR-032-pedido-de-orcamento.md))

**Pedido do responsável:** «inclua formulário no site, quando se clica em solicitar orçamento deve redireccionar ao
formulário e com um botão ao lado solicitar orçamento urgente que deve redireccionar para o WhatsApp com uma
mensagem predefinida».

**Implementação:** `/contacto` com o formulário (serviço e pacote vindos do botão), `/politica-privacidade`
(rascunho), `QuoteButtons` («Pedir orçamento» + «Orçamento urgente») no cabeçalho, nos heróis, em cada pacote e no
bloco final; `submitPublicLead` (organização da configuração, contexto de sistema, AuditLog), aviso por e-mail,
`/admin/leads`, `deploy/configure-leads.sh`, verificações novas no `verify.sh`.

**Falhas encontradas durante o trabalho:**
- O id das organizações é um UUID com hífenes; a primeira regra da variável só aceitava letras e números. Apanhado
  ao ler `app_create_organization`, antes dos testes.
- O React 19 limpa o formulário depois de cada envio: com um erro do servidor, a pessoa perdia o que tinha
  escrito. Envio passado para o `onSubmit` (sem o reset); o teste no browser confirma que o nome fica.
- As duas páginas novas não tinham imagem de partilha nem JSON-LD: o `openGraph` da página substitui a imagem da
  inicial. O teste «cada página pública…» falhou nas 3 larguras; corrigido com uma imagem e um JSON-LD por página.
- Nos testes no browser, os 3 dispositivos partilhavam o mesmo IP e passavam o limite de 5 pedidos por hora. Cada
  dispositivo usa agora o seu `X-Real-IP`, como o Nginx faria.

- **CI vermelho no `34f628d` (erro meu, como a 24/11 de manhã):** o gitleaks apanhou 2 valores fictícios em
  `tests/domain/leads.test.ts` (a chave do formulário e um `BETTER_AUTH_SECRET` de teste). Trocados por valores sem
  entropia no `2d26b42`; as impressões do commit anterior ficam no `.gitleaksignore`. CI 6/6 a seguir.

**Testes:** 20 unitários novos (`tests/domain/leads.test.ts`), 5 na base (`tests/db/leads.test.ts`), 4 no browser
(formulário nos 3 dispositivos e a armadilha), 5 mutações novas, todas apanhadas. Lint, tipos, 608 unitários, 44/44 no browser; CI 6/6 (`2d26b42`).

**Em produção a 24/11:** política aprovada pelo responsável («aprovo a politica»); CI 6/6 em `4b835a2`; deploy; IndexNow
aceite (200, 7 URLs); `deploy/configure-leads.sh set request@versaodigitallda.com` (organização «Versao Digital LDA»,
app saudável); `verify.sh` **161 PASS, 0 FAIL** (7 páginas, organização do site, aviso com o envio ligado, urgente e
política na página de contacto, botões dos pacotes). Sem pedido de teste meu em produção (não pôr dados fictícios na
base real): o primeiro pedido verdadeiro é o do responsável (SP-3.8).

## Site público — Turnstile e Web Analytics (SP-3.10, SP-1.11.3, 25/11, [ADR-032](adr/ADR-032-pedido-de-orcamento.md) §2.3)

O responsável criou o widget Turnstile («Site Versão Digital», Managed) e o site no Web Analytics (instalação manual),
e deu as duas chaves públicas. O segredo do Turnstile nunca passou pelo chat: vai para o servidor pelo próprio
responsável, com `deploy/configure-turnstile.sh set`.

| Verificação | Resultado |
|---|---|
| `npm run check` (lint, tipos, unitários) | 44 ficheiros, 630 passados, 1 ignorado |
| `tests/domain/turnstile.test.ts` | Widget só em produção e com chave; formato da chave; confirmação na Cloudflare: aceite, recusada (só códigos no registo), outro site, outra acção, erro HTTP, resposta estranha, sem rede, sem tempo; segredo só por ficheiro e fora da mensagem de erro; composição só com as duas chaves |
| `tests/tooling/turnstile-config.test.ts` | Segredo só na app (e no auth-tools, sem Internet); `setup-secrets.sh` cria o ficheiro vazio; `deploy.sh` exige-o; o script lê sem eco, nunca põe o segredo na linha de comando do curl, confirma-o na Cloudflare antes de gravar e repõe o anterior se a app não arrancar |
| CSP real do Nginx em Docker (`nginx-csp.test.ts`) | Site: `script-src` e `frame-src` com `https://challenges.cloudflare.com`; backoffice e API sem nenhum dos dois |
| Mutações | `turnstile.fail-open`, `turnstile.any-hostname`, `turnstile.any-action`, `turnstile.secret-without-site-key`: 4/4 apanhadas; catálogo 56/56 com o texto original |
| e2e `site-publico.spec.ts` (`next dev`, sem widget) | 32 passados, 2 ignorados (armadilha só no desktop): o formulário continua a funcionar sem o Turnstile |
| Build de produção | OK; token do Web Analytics no HTML da página inicial; chave do site no código do formulário |

A política de privacidade ganha a Cloudflare (Turnstile) como destinatária (versão 25/11): aprovada pelo
responsável a 25/11 («aprovo a politica»). O responsável correu o `configure-turnstile.sh` antes do deploy e o
ficheiro ainda não existia no servidor («No such file or directory»): nada mudou, o script só chega com o deploy.

**Em produção a 25/11:** CI 6/6 em `8e4ec2c` (o de `8c70b27` foi cancelado pelo push seguinte, com o mesmo código);
`turnstile_secret_key` vazio criado com o `setup-secrets.sh install` do commit novo (os outros 11 mantidos); deploy duas
vezes (o `deploy.sh` mudou); `verify.sh` **163 PASS, 0 FAIL** (segredo montado só na app, Turnstile desligado até ao
`set`, CSP do site com `challenges.cloudflare.com` em `script-src` e `frame-src`, backoffice sem nenhum, Web Analytics
com o script na página inicial). Chromium sem interface contra `/contacto`: o script do Turnstile carrega, o widget
monta e o campo `cf-turnstile-response` está no formulário; o script e a medição do Web Analytics carregam; nenhum
bloqueio da nossa CSP (os 3 avisos de `data:` vêm da CSP do próprio iframe da Cloudflare). Num browser sem interface a
Cloudflare não emitiu resposta em 8 s (esperado com robôs): a prova com uma pessoa é o pedido de teste do responsável
depois do `configure-turnstile.sh set`.

**Ligado a 25/11:** o responsável correu `deploy/configure-turnstile.sh set` («Cloudflare: segredo aceite», «app
saudável», «Turnstile ligado»). `configure-turnstile.sh status`: ligado. `verify.sh` **163 PASS, 0 FAIL** (segredo só na
app, Turnstile ligado com a chave do site, nenhum segredo no ambiente dos contentores).

**Pedido de teste do responsável (SP-3.8):** 25/11 às 09:43 (Luanda), serviço Fotografia, pacote «4 fotos»: gravado na
base (estado NEW) e aviso recebido em request@versaodigitallda.com com o link para o backoffice. Entrou antes de o
Turnstile estar ligado no servidor (11:23).

**Pedido com o Turnstile ligado (SP-3.10):** 25/11 às 11:32 (Luanda), Edição de vídeo, pacote «Vídeo instantâneo».
Registo da app: `lead.created {"service":"edicao"}` às 10:32:56 UTC, sem `lead.challenge_*` (a Cloudflare confirmou a
resposta: válida, do nosso site, da acção `pedido-orcamento`). Na lista do backoffice e aviso recebido às 11:33.
SP-3.10 fechada.

## Pedidos no backoffice e eliminação com autorização do titular (SP-3.11, SP-3.12, 25/11, [ADR-033](adr/ADR-033-leads-no-backoffice-e-eliminacao-autorizada.md))

Pedidos do responsável a 25/11: «considero que deva ter opções de eliminar os editaveis mas com previa autorização
do titular» (Pedidos, Ficheiros e Entregáveis; «titular» são os dois: o OWNER aprova sempre e, quando foi a pessoa a
pedir, fica o canal e o dia) e «tambem a possibilidade de adicionar leads pelo sistema, para quando o cliente é
registado localmente». ADR-033 e a política de privacidade revisão 2 aprovadas («Aprovo tudo»).

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 45 ficheiros, 647 passados, 1 ignorado. Novo `tests/domain/deletion.test.ts` (16): motivo e campos do titular, prazos (14 dias; o do titular não caduca), quem elimina e quem pede em cada um dos 11 papéis, pedir/aprovar/recusar/cancelar com o store em memória (ninguém decide o próprio pedido; caducado e já decidido não se aprovam), registo manual (Zod, caixa da política, `lead:create`), eliminar um pedido (OWNER directo, ADMIN pede, com proposta ou cliente não), política revisão 2 |
| `npm run test:db` (Postgres real) | 30 ficheiros, 566 passados, 1 ignorado. Novo `tests/db/deletions.test.ts` (12): registo manual na organização com o AuditLog USER sem dados pessoais; OWNER apaga com a autorização directa e o `lead.delete` CRITICAL sem dados pessoais; ADMIN só pede e o OWNER aprova (eliminação em nome do OWNER, AuditLog `deletion.request` e `deletion.approve`); recusar e cancelar não apagam; lead com cliente não se apaga; caducar. **A base recusa** (SQL directo com a sessão, como o código faria se falhasse): apagar um lead sem autorização (ADMIN e OWNER), autorização directa de um ADMIN, uma autorização de outra transacção, pedido em nome de outro, dois pendentes (23505), registo inexistente ou de outra organização (23503), aprovar o próprio pedido, ADMIN aprovar ou cancelar o de outro, mudar o motivo, `DELETE` e `TRUNCATE` do registo (até ao dono do esquema), eliminar ficheiro ou entregável com sessão sem autorização; sem utilizador (tarefas de sistema) passa |
| Testes existentes ajustados | Biblioteca, entregáveis, abuso, segredos e origem não analisada: cada eliminação leva o motivo; o ADMIN que eliminava um entregável passa a pedir e o OWNER aprova (`deliverables-admin.test.ts`); duas preparações do `scan-model.test.ts` eliminavam com a sessão do OWNER por SQL e a guarda nova recusou-as, como deve: passaram ao caminho de sistema, sem mudar o que testam. Esquema: 66 tabelas, 59 com RLS. Nenhum teste removido |
| Mutações | `deletion.admin-direct`, `deletion.self-approve`, `leads.manual-without-privacy-box` (unitárias) e `deletion.db-self-approve`, `deletion.db-lead-unguarded` (na base): 5/5 apanhadas; catálogo 61/61 com o texto original |
| e2e (`next dev`, desktop, tablet e telemóvel) | 50 passados, 2 ignorados (os mesmos de antes). Novo `e2e/leads.spec.ts`: registar um pedido presencial (sem a caixa da política não envia), aparece com a origem e o responsável, nome errado recusado, eliminar com o motivo, «Eliminado directamente» em Autorizações; o OWNER aprova um pedido de um ADMIN e o lead sai da base. Ficheiros e entregáveis com o motivo no formulário |
| Build de produção | OK (o aviso do `instrumentation.ts` já existia) |

**Falhas encontradas pelos testes e corrigidas:** (1) o e2e novo não encontrava a lista «Serviço» pelo rótulo exacto
(o `<label>` envolve o `<select>` e o texto inclui as opções): passou a procurar pelo papel e nome acessível; (2) o
teste da base procurava «912» no AuditLog e encontrou-o dentro de um UUID: passou a procurar o telefone escrito.
Nenhuma era falha da aplicação.

**Em produção a 25/11:** CI 6/6 em `840074c`; deploy com a migração `20261125090000_eliminacao_autorizada` aplicada
(11/11 migrações, nenhuma falhada); app e verificador saudáveis, sem erros no registo. `verify.sh` **167 PASS, 0 FAIL**,
com as verificações novas: a app em `DeletionRequest` só com SELECT, INSERT e UPDATE; as cinco guardas activas; RLS
59/59 e 62 políticas; `/admin/autorizacoes` sem sessão → `/admin/entrar`; a política mostra «revisão 2». As tarefas de
sistema não passam pelas guardas: só a biblioteca e os entregáveis (caminhos autorizados) marcam ficheiros como
eliminados.

**Critério de aceite cumprido a 25/11:** o responsável apagou pela página «Pedidos» os dois pedidos de teste, às 18:24
(Luanda), com o motivo «Pedido de teste». Na base: duas autorizações directas `APPROVED` (LEAD, TEST), nenhum lead,
e no AuditLog 2 `deletion.direct` e 2 `lead.delete`, todos CRITICAL. SP-3.11 e SP-3.12 fechadas.

## Painéis da equipa, Fase 1: design system e moldura (25/11, [ADR-034](adr/ADR-034-paineis-da-equipa.md))

Plano aprovado pelo responsável a 25/11 («Aprovo o plano»). Branch `feature/paineis-equipa`, só commits locais
(sem push, merge nem deploy). Sem migrações nem mudanças de permissões nesta fase.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 48 ficheiros, 705 passados, 1 ignorado. Novos: `tests/ui/panel-shell.test.ts` (o menu lateral mostra, papel a papel nos 10 papéis da equipa, exactamente as entradas do menu anterior; concessões; número pendente só quando há; página activa; iniciais; hora de Luanda; salto para o conteúdo, gaveta em `<details>`), `tests/ui/panel-components.test.ts` (escalas dos gráficos em inteiros; estados com texto; ícones decorativos escondidos; barra de progresso com nome e valor; separadores com `aria-current`; tabela e cartões; gráficos com tabela dos valores e estado vazio; pré-visualização 404 em produção), `tests/ui/panel-tokens.test.ts` (17 pares de cor ≥ 4,5:1) |
| Testes existentes ajustados | `deliverables-ui.test.ts` e `brand-icons.test.ts` liam o menu e o logótipo no código do layout; passaram a ler `nav.ts` e `AdminShell.tsx`, com as mesmas verificações. Nenhum teste removido |
| Mutações | `nav.leads-ungated` e `nav.badge-always`: 2/2 apanhadas, ficheiro reposto |
| e2e (`next dev`, desktop, tablet e telemóvel) | 50 passados, 2 ignorados (os mesmos de antes): entrar com TOTP, Pedidos, Ficheiros, Entregáveis e Autorizações com a moldura nova |
| Build de produção | OK; `/dev/paineis` sai pré-gerada com estado 404 (o aviso do `instrumentation.ts` já existia) |
| Browser (`/dev/paineis`, 1366 px e 375 px) | Sem scroll horizontal, sem erros na consola; a gaveta abre em ecrã inteiro, fecha com Escape e devolve o foco ao botão |

**Falhas encontradas na verificação e corrigidas:** (1) a 375 px os cartões dos gráficos alargavam a página
(itens da grelha sem `min-w-0`); (2) a gaveta ficava presa a 64 px, porque o `backdrop-filter` da barra de topo a
tornava o contentor dos elementos `fixed`: a barra passou a fundo opaco a 95 %; (3) os eixos de contagens mostravam
2,5 e 7,5: o passo é inteiro quando o máximo é inteiro; (4) os rótulos dos indicadores eram cortados: passam a
quebrar linha; (5) as barras verticais cortavam os nomes no telemóvel: passaram a horizontais.

## Painéis da equipa, Fase 2: matriz, migração e seed de demonstração (25/11, [ADR-034](adr/ADR-034-paineis-da-equipa.md))

Matriz §4 aprovada pelo responsável a 25/11 («Aprovo, avançar»). Branch `feature/paineis-equipa`, só commits
locais. Migração `20261125180000_paineis_equipa` aplicada **só** na base local e nas bases dos testes
([migração 011](migrations/011-paineis-equipa.md)).

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 49 ficheiros, 724 passados, 1 ignorado. `permissions.test.ts` lê a matriz nova (95 × 11 = 1045 células) e prova a D2 (o ADMIN sem nenhuma permissão financeira; produção e STAFF sem finanças e só as próprias despesas; quem decide aprovações e despesas). Novo `tests/tooling/demo-seed.test.ts` (o seed recusa em produção, com base remota ou sem confirmação, sai com 2 antes de ligar, nunca repete a ligação; sem credenciais; tudo `[DEMO]` e `@demo.invalid`) |
| `npm run test:db` | 31 ficheiros, 590 passados, 1 ignorado; mais o teste do rollback (`panels.test.ts`, 22 no total). Novo `tests/db/panels.test.ts`: privilégios, funções fora da app, concessões iguais ao catálogo, as recusas das seis guardas, RLS entre organizações, e o SQL de rollback documentado aplicado numa base descartável dentro de uma transacção revertida |
| Testes existentes ajustados | `schema.test.ts`: 72 tabelas, 65 com RLS, 15 colunas de moeda, `TeamActivity` só de acrescentar. `deliverables-admin.test.ts`: o ADMIN continua a ver «Bloqueado: pagamento pendente» mas deixa de ver o saldo e a factura (perdeu `ledger:read` pela D2). Nenhum teste removido |
| Mutações | `panels.db-task-impersonate`, `panels.db-report-read-twice`, `panels.db-approval-self-decide`, `panels.db-expense-any-approver`, `panels.db-expense-self-approve`, `panels.db-time-day-cap`: 6/6 apanhadas, ficheiro reposto |
| Guarda das migrações destrutivas | Nada encontrado |
| Seed na base local | Primeira tentativa parou a meio (`Approval` sem `updatedAt`) e, como cada passo era uma transacção, deixou parte dos dados: o seed passou a uma só transacção e a reaproveitar o que existe; a segunda execução completou, a terceira não alterou nada; sem a confirmação recusa com 2 |
| e2e (`next dev` contra a base local migrada e com o seed) | 50 passados, 2 ignorados (os mesmos de antes), desktop, tablet e telemóvel |
| Build de produção | OK |

**Corrigido durante a verificação:** (1) a CHECK do valor da despesa não seguia os nomes da casa
(`<Tabela>_<coluna>_nonnegative`, `_iso4217`) e o teste do esquema apanhou-a; (2) a lista de concessões
pontuais na base tinha 73 permissões e o catálogo já tinha 80: passa a igual ao catálogo, com teste.

## Painéis da equipa, Fase 3: rotas, acesso e supervisão (25/11, [ADR-034](adr/ADR-034-paineis-da-equipa.md))

Aprovada pelo responsável a 25/11 («Aprovo, avançar»). Branch `feature/paineis-equipa`, só commits locais. Sem
migrações.

**O que entrou**

- **«Início» leva ao painel do papel:** `/admin` redirecciona para `/admin/painel/<papel>`, e a entrada «Início»
  do menu aponta para lá.
- **Acesso a cada painel:** decidido por `decidePanelAccess`, em `src/domain/panels/access.ts`, que é puro.
  - Cada membro abre o seu painel.
  - Noutro painel: o OWNER e o ADMIN (`panel:supervise`) escolhem o membro que querem ver; os outros papéis
    recebem 403, exista ou não o membro pedido, para não revelar quem existe.
  - Painel inexistente ou membro desactivado: 404.
  - Membro aberto no painel errado: redirecciona para o painel certo.
- **Os valores financeiros dependem sempre de quem vê:**
  - no próprio painel, o OWNER, o FINANCE_MANAGER e o SALES;
  - em supervisão, só o OWNER (o ADMIN não, pela D2).
- **Supervisão:**
  - página só de leitura, com a faixa «A ver como: <nome>»;
  - fica no AuditLog (`panel.supervise`, NOTICE, sem conteúdo), uma vez por quem vê e por quem é visto a cada
    30 minutos, para a actualização automática da Fase 9 não encher o registo;
  - não dá forma de agir em nome de outra pessoa: as escritas dos painéis (Fase 4 em diante) são sempre em nome
    de quem tem a sessão, e a base recusa o resto (guardas da migração 011);
  - a Equipa ganhou o link «Ver o painel de <nome>» para quem supervisiona.
- **403 com o estado HTTP certo:** `forbidden()` do Next, com `experimental.authInterrupts` (ainda
  experimental no 16.4; o e2e confirma o 403) e a página `src/app/forbidden.tsx`.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 50 ficheiros, 748 passados, 1 ignorado. Novo `tests/domain/panel-access.test.ts`: os 10 papéis da equipa contra os 10 painéis, sem membro e com membro; valores por quem vê; 404, redireccionamentos e identificadores inválidos que nem chegam à base; a supervisão registada e a escolha não. `panel-shell.test.ts`: menu com «Início» no painel do papel; a faixa de supervisão; a página usa `forbidden()` e `notFound()` |
| `npm run test:db` | 32 ficheiros, 596 passados, 1 ignorado. Novo `tests/db/panel-store.test.ts`, pelo papel da aplicação com RLS: supervisão com e sem valores; um só registo na janela de 30 min; membro de outra organização dá 404 ao OWNER e 403 a quem não supervisiona, sem registo; desactivados fora da escolha |
| Mutações | `panels.open-others`, `panels.choose-without-supervise`, `panels.admin-sees-finance`, `panels.supervision-unaudited`: 4/4 apanhadas, ficheiro reposto |
| e2e (desktop, tablet, telemóvel) | 53 passados, 2 ignorados (os mesmos). Novo `e2e/panels.spec.ts`. O titular entra e cai no Centro de Comando; um painel inexistente dá 404. Um colaborador real é convidado pela Equipa, aceita o convite, entra com palavra-passe e activa o 2FA pelas páginas; depois cai no seu painel e recebe **HTTP 403** no do titular, no do administrador e com `?membro=`. O titular abre o painel dele pela Equipa, com a faixa, e fica um registo no AuditLog. `auth.setup.ts`: depois de entrar, o URL esperado passa de `/admin` para `/admin/painel/titular` |
| Build de produção | OK (o aviso do `instrumentation.ts` já existia) |
| Browser (`/dev/paineis` com a faixa, 1366 px e 375 px) | Sem scroll horizontal, sem erros na consola |

**Corrigido durante a verificação:**

- A faixa de supervisão partia o texto em linhas curtas a 375 px: o link passou para baixo do texto.
- No e2e, o contexto novo do colaborador herdava a sessão do titular: o estado vazio passou a explícito.
- No e2e, no tablet e no telemóvel, o «Início» está na gaveta fechada: o teste lê o atributo pelo seletor.

## Painéis da equipa, Fase 4: o trabalho de cada membro (25/11, [ADR-034](adr/ADR-034-paineis-da-equipa.md))

Aprovada pelo responsável a 25/11 («Aprovo, avançar»). Branch `feature/paineis-equipa`, só commits locais.
**Migração nova, 012** (`20261125210000_notificacoes_equipa`, [doc](migrations/012-notificacoes-equipa.md)):
aplicada só na base local e nas dos testes. Antes de qualquer outro ambiente, o titular faz o backup (D5).

**O que entrou**

- **Cabeçalho do membro:**
  - nome, papel e estado («Em linha» no próprio painel; em supervisão, a última actividade);
  - «Ligado ao Titular» em todos menos no do titular;
  - atalhos para Pedidos, Ficheiros e Entregáveis, pelas permissões de quem vê.
- **«Reportar ao Titular»:**
  - tipo (actualização, bloqueio, pedido de aprovação), mensagem, «É urgente» e anexo opcional;
  - o anexo é escolhido entre os ficheiros que a pessoa enviou e já foram verificados; a base volta a exigi-lo
    (`TeamReport_attachment_guard`);
  - cada OWNER activo recebe uma notificação;
  - o feed regista o envio sem o texto, porque o ADMIN lê o feed mas não os reportes.
- **Tarefas:**
  - separadores «Hoje», «Esta semana» (com as sem prazo à parte e quantas há depois) e «Atrasadas», pela hora
    de Luanda;
  - cada tarefa mostra prioridade, prazo, cliente e projecto, e quem atribuiu;
  - o responsável muda o estado; cancelar é só de quem tem `task:assign` em toda a organização;
  - a mudança fica no feed e avisa quem criou a tarefa.
- **«O que fiz hoje»:** registo rápido no feed (`WORK_LOG`), que o titular e o administrador lêem.
- **Notificações:** caixa de cada membro, com a tabela nova `TeamNotification`. Só o destinatário a lê e a marca
  como lida (política restritiva e guarda na base); nem o titular lê as dos outros. Comentários do titular e do
  administrador ficam para a Fase 5.
- **Desempenho do mês:** tarefas concluídas e % de prazos cumpridos. A «avaliação» não aparece, porque ainda
  não há dados para ela (D4).
- **Supervisão:** o mesmo painel, só de leitura. Sem formulários, sem atalhos e sem as notificações da pessoa.
  As acções resolvem sempre quem está na sessão.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 52 ficheiros, 782 passados, 1 ignorado. Novos: `tests/domain/panel-work.test.ts` (23: calendário de Luanda, separadores, mudanças de estado, desempenho; casos de uso com a matriz, o âmbito «own», o limite e a supervisão só de leitura) e `tests/ui/panel-member.test.ts` (11: o que cada peça mostra, e nenhum formulário em supervisão) |
| `npm run test:db` | 33 ficheiros, 604 passados, 1 ignorado. Novo `tests/db/panel-work.test.ts`, pelo papel da aplicação: cada um vê as suas tarefas; o estado muda com feed e aviso a quem atribuiu; a tarefa de outro não muda; o registo do dia visto em supervisão; o reporte chega aos 2 titulares activos (não ao desactivado nem ao ADMIN) e o feed não leva o texto; marcar como lida só as suas. `panels.test.ts`: a guarda e a política das notificações, a do anexo, e o rollback da 012 antes do da 011. `schema.test.ts`: 73 tabelas, 66 com RLS, as políticas restritivas |
| Mutações | 9/9 apanhadas, ficheiros repostos: `panels.db-notification-read-others`, `panels.db-notification-impersonate`, `panels.db-report-foreign-attachment`, `panels.work-cancel-without-assign`, `panels.work-others-task`, `panels.work-supervise-writes`, `panels.work-supervise-inbox`, `panels.work-owner-reports`, `panels.ui-supervise-task-form` |
| e2e (desktop, tablet, telemóvel) | 53 passados, 2 ignorados (os mesmos). `e2e/panels.spec.ts` alargado: o colaborador real vê uma tarefa atribuída pelo sistema e muda-lhe o estado (confirmado na base), regista o dia e envia um bloqueio urgente ao titular; o titular recebe a notificação no seu painel e marca-a como lida; em supervisão vê o registo e a tarefa, sem «Registar», «Guardar», «Reportar ao Titular» nem as notificações da pessoa |
| Build de produção | OK (o aviso do `instrumentation.ts` já existia) |
| Browser (`/dev/paineis`, secção «Fase 4», 1366 px e 375 px) | Sem scroll horizontal, sem erros na consola |

**Corrigido durante a verificação:**

- **Pool de ligações esgotado (`P2028`)**: o painel lia as cinco partes em paralelo, cada uma na sua transacção.
  Com os três browsers do e2e, outras páginas (a biblioteca de ficheiros) deixaram de conseguir abrir transacção.
  As leituras passaram a ser em sequência (um painel ocupa uma ligação de cada vez), com um teste que falhava
  antes (5 em simultâneo) e passa depois (1). Importa para a actualização automática da Fase 9.
- No e2e, o título da tarefa aparece também no rótulo escondido da lista do estado: o localizador passou a exacto.
- Um teste do site público (pedido de orçamento, tablet) falhou uma vez porque o React limpou o telefone antes do
  clique, a corrida já descrita no `auth.setup.ts`; passou nas duas execuções seguintes. Fora do âmbito desta fase,
  fica anotado.
- Na pré-visualização, dois atalhos com o mesmo endereço tinham a mesma chave React: a chave passou a ser o nome.
- O rollback documentado da 011 deixava de se aplicar com a 012 presente: o teste corre agora o da 012 primeiro, e
  as duas documentações dizem a ordem.

**Por decidir (matriz, não alterada):** o FINANCE_MANAGER tem `task:update` «own» mas não `task:read`. Por isso o
painel dele não mostra a lista de tarefas. Proposta: dar-lhe `task:read` «own».

## Painéis da equipa, Fase 5: Centro de Comando e painel do Administrador (25/11, [ADR-034](adr/ADR-034-paineis-da-equipa.md))

Aprovada pelo responsável a 25/11 («Aprovo, avançar»). Branch `feature/paineis-equipa`, só commits locais.
**Sem migração nova:** a Fase 5 lê e escreve nas tabelas das migrações 011 e 012 e nas que já existiam.

**O que entrou**

- **Centro de Comando do titular** (`/admin/painel/titular`, separadores «Geral», «Equipa ao vivo», «Actividade»,
  «Desempenho» e «O meu trabalho»):
  - indicadores: facturação do mês (Kz, as outras moedas à parte), pedidos em curso, projectos atrasados,
    propostas pendentes, % de prazos cumpridos da equipa e margem estimada;
  - facturação = facturas menos notas de crédito emitidas no mês (emitidas, pagas, em parte ou em atraso, não
    anuladas). Recibos e proformas não contam, para não contar o mesmo dinheiro duas vezes;
  - margem estimada = (facturado − despesas da equipa aprovadas) ÷ facturado, em AOA. Não inclui salários nem
    fornecedores, e o cartão diz isso;
  - alertas operacionais (tarefas atrasadas, reportes urgentes, armazenamento, despesas por decidir);
  - «Aguardam a minha aprovação»: propostas, orçamentos, entregáveis finais e despesas, com «Aprovar» ou
    «Rejeitar» explícitos e um comentário, obrigatório para rejeitar. O próprio pedido não tem formulário. A
    decisão fica no AuditLog (com IP e navegador), no feed e numa notificação a quem pediu;
  - reportes da equipa por ler, com «Marcar como lido»;
  - pipeline Briefing → Pré-produção → Captação → Edição → Revisão → Entrega, com a contagem de projectos;
  - equipa ao vivo (última actividade, tarefa em curso, carga, atrasos), com ligação para o painel de cada um;
  - feed da equipa com filtro por papel;
  - ranking do mês e receita vs custos (6 meses, barras agrupadas, legenda, valores em texto e tabela; cores
    validadas para daltonismo contra a superfície escura).
- **Painel do Administrador** (`/admin/painel/admin`, separadores «Tarefas», «Calendário», «Equipamento»,
  «Membros», «Auditoria» e «O meu trabalho»), **sem valores financeiros**:
  - quadro de tarefas (Por fazer, Em curso, Em revisão, Concluída), criar tarefa e mudar o responsável. Cada
    escrita vai para o AuditLog, para o feed e notifica o responsável. Um membro suspenso não recebe tarefas;
  - calendário de 14 dias: reservas de estúdio, reuniões, prazos de tarefas e de projectos;
  - inventário de equipamento: disponível, reservado, fora de serviço e as próximas reservas (30 dias);
  - membros (reaproveita «Equipa»: estado, 2FA, último acesso) e auditoria (50 últimas, sem antes e depois).
- **Comentários ao membro:** em supervisão, quem supervisiona deixa um comentário, que chega às notificações da
  pessoa (ficou da Fase 4).

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 54 ficheiros, 872 passados, 1 ignorado. Novos: `tests/domain/panel-command.test.ts` (69: facturação, margem com arredondamento, meses, alertas, calendário; cada caso de uso com a matriz, papel a papel: só o titular e o gestor financeiro recebem valores, os outros nem os pedem à loja; só o titular decide aprovações; só o titular e o gestor financeiro decidem despesas) e `tests/ui/panel-command.test.ts` (21: o que cada peça mostra, os campos que as acções lêem, o aviso depois de decidir, e que o painel do Administrador e a sua loja não lêem nem formatam dinheiro) |
| `npm run test:db` | 34 ficheiros, 616 passados, 1 ignorado. Novo `tests/db/panel-command.test.ts` (12), pelo papel da aplicação: a facturação conta facturas menos notas de crédito e não os recibos; aprovar e rejeitar com AuditLog, feed e aviso a quem pediu; ninguém decide o próprio pedido; equipa ao vivo sem o titular; feed por papel; reportes marcados como lidos; comentários; o administrador cria e atribui tarefas (com auditoria e aviso), não as dá a um membro suspenso, e lê o calendário, o equipamento, os membros e a auditoria sem colunas de dinheiro |
| Mutações | 98/98 apanhadas, ficheiros repostos (97 na execução completa do catálogo, mais `panels.ui-decision-notice` corrida sozinha depois de entrar). 16 novas da Fase 5: `panels.command-finance-leak`, `panels.command-approvals-open`, `panels.command-revenue-leak`, `panels.command-reject-without-note`, `panels.command-approve-keeps-note`, `panels.command-comment-self`, `panels.command-margin-rounding`, `panels.admin-task-without-assign`, `panels.admin-task-past-due`, `panels.ui-own-request-form`, `panels.ui-decision-notice`, `panels.db-invoiced-receipts`, `panels.db-credit-notes-added`, `panels.db-decide-own`, `panels.db-decide-no-audit`, `panels.db-live-team-owner` |
| e2e (desktop, tablet, telemóvel) | 56 passados, 2 ignorados (os mesmos). `e2e/panels.spec.ts`: novo teste com um administrador real (convite, palavra-passe e 2FA pelas páginas). O titular aprova uma proposta e vê a confirmação; rejeitar a despesa sem motivo não passa, com motivo passa; a base tem as duas decisões no AuditLog, e o feed mostra a decisão. O administrador vê o quadro sem valores, cria uma tarefa para o titular (confirmado na base, com a notificação) e vê-a na auditoria. Em supervisão do titular, vê o painel comum sem a fila nem valores, e recebe a decisão nas suas notificações |
| Build de produção | OK (o aviso do `instrumentation.ts` já existia) |
| Browser (`/dev/paineis`, secções «Fase 5», 1366 px e 375 px) | Sem scroll horizontal, sem erros na consola; quadro, fila de aprovações e gráfico legíveis nas duas larguras |

**Corrigido durante a verificação:**

- **A confirmação de uma decisão perdia-se** (apanhado pelo e2e): decidir tira o pedido da fila, o formulário
  desmonta-se e a mensagem ia com ele. As decisões redireccionam com `?feito=…` e o Centro de Comando mostra um
  texto fixo, o padrão da falha 20. Teste que falhava antes e mutação `panels.ui-decision-notice`.
- Uma entrada antiga do catálogo de mutações (`panels.work-supervise-inbox`) já não encontrava o código desde a
  correcção das leituras em sequência (`398d574`); actualizada, e apanhada.
- O teste de UI da Fase 4 fixava 4 acções; passou a 10, com a lista de campos nova.
- e2e da Fase 4: o prazo «daqui a 2 h» caía no dia seguinte depois das 22:00 de Luanda. Fixado às 23:59 de
  Luanda do dia.
- e2e: o seletor do papel no convite passou a ser o do formulário «Criar convite»; «Rejeitar» passou a exacto
  (o rótulo do comentário também diz «rejeitar»); a auditoria procura só o que está visível (a tabela responsiva
  tem tabela e lista no DOM).

**Dados que ainda não existem (D4, sem inventar):**

- O entregável não tem prazo: o indicador é «Projectos atrasados» (data prevista do projecto).
- O equipamento não tem estado de manutenção: o inactivo aparece como «Fora de serviço».
- Não há modelo de folgas: o calendário diz isso em vez de as mostrar.
- Aprovar uma proposta ou um entregável fica registado, mas ainda não muda a proposta nem o entregável (Fase 8,
  fluxo).

**Por decidir (matriz, não alterada):** o FINANCE_MANAGER continua sem `task:read` (proposta da Fase 4). O
PRODUCER tem `task:assign` em toda a organização: os casos de uso de criar e atribuir tarefas já servem o
painel dele na Fase 6.

## Painéis da equipa, Fase 6: Produtor, Fotógrafo, Videógrafo, Editor e Colaborador (26/11, [ADR-035](adr/ADR-035-paineis-de-producao.md))

Começada a 26/11 com a aprovação da Fase 5 («Aprovo, avançar»). Branch `feature/paineis-equipa`, só commits locais.
Orçamento de produção: o responsável escolheu a «Permissão estreita» (26/11), a permissão nova `production:budget`
([ADR-035](adr/ADR-035-paineis-de-producao.md) P5, que substitui em parte o §4 do ADR-034 e do `rbac.md`).
**Migração nova `20261126090000_producao`** ([013](migrations/013-producao.md)): só acrescenta; aplicada só na base
local e nas dos testes. **Antes de qualquer outro ambiente, o titular faz o backup (D5).**

**O que entrou**

- **Produtor** (`/admin/painel/produtor`, separadores «Produção», «Sessões», «Edição», «Equipamento», «O meu
  trabalho»):
  - folha de produção: projecto, fotografia ou vídeo, título, horas de Luanda, local, briefing, shot list, checklist,
    equipa e equipamento. A equipa é avisada; equipamento ocupado (noutra sessão ou numa reserva de cliente) recusa;
  - projectos em produção: fase, prazo, responsáveis, sessões e edições em curso e, com `production:budget`, o
    orçamento face às despesas aprovadas do projecto (barra e texto). Nunca facturas, contrato, saldo nem margem;
  - fila de edição: pôr um trabalho na fila e escolher o editor; aprovar; enviar a versão aprovada ao conteúdo;
  - só quem tem `production:assign` cancela sessões e edições.
- **Fotógrafo e Videógrafo** («Sessões», «Equipamento», «O meu trabalho»): só as sessões onde estão escalados.
  Avançam um passo do seu tipo (fotografia: Captada → Seleccionada → Retocada → Entregue; vídeo: Captado → Backup →
  Enviado para edição), marcam a shot list e a checklist, ligam ficheiros que enviaram, escolhem a favorita, registam
  notas ou problemas no local (um problema avisa produtores e titulares) e enviam para retoque ou edição.
- **Editor** («Edição», «Equipamento», «O meu trabalho»): só as edições que lhe foram dadas, com o material recebido
  e os assets da marca do projecto. Versões V1, V2… a partir de ficheiros já enviados, comentários por timecode,
  resolver e avançar os estados.
- **Requisições de equipamento:** qualquer papel de produção pede; o administrador (ou o titular, se não houver
  administrador) é avisado e decide no separador «Requisições». Ninguém decide o próprio pedido, e recusar exige o
  motivo. Aprovar um pedido para uma sessão reserva o equipamento nela, e o inventário do administrador mostra as
  reservas das sessões.
- **Registo de horas** no painel de cada membro com `time:log`: duração escrita como se fala («1h30», «90», «1:30»),
  hoje até 31 dias para trás, até 24 h por dia (a base recusa o resto), total da semana desde segunda-feira e entrada
  no feed. Atalho «Registo de horas» no menu.
- **Colaborador:** faixa «Acesso restrito», as suas tarefas, entregáveis e ficheiros dados, e as suas horas.
- **Centro de Comando › Produção:** projectos com o orçamento e o formulário para o definir (só com
  `production:budget` e `finance:amounts`, com AuditLog), e a fila de requisições.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 56 ficheiros, 921 passados, 1 ignorado. Novos: `tests/domain/panel-production.test.ts` (28): passos de cada tipo, listas, horas de Luanda, timecodes, orçamento, duração e dia das horas, e cada caso de uso papel a papel. Só quem tem `production:assign` cria e cancela; quem não está na equipa recebe «não encontrada»; o orçamento só com `production:budget` e definido só com `finance:amounts`; ninguém decide o próprio pedido. E `tests/ui/panel-production.test.ts` (19): o que cada peça mostra a quem; sem `production:budget` não há coluna nem valores; sem formulários a quem não pode agir. Actualizados `panel-work`, `panel-shell` e `panel-member` (27 acções, todas com `requireStaff()`, e a lista dos campos que lêem: nenhum diz quem age) |
| `npm run test:db` | 35 ficheiros, 634 passados, 1 ignorado. Novo `tests/db/production.test.ts` (18), pelo papel da aplicação. Sessão com equipa e equipamento (auditoria, feed, aviso); equipamento ocupado recusa sem deixar nada a meio; os passos do fotógrafo; quem não é da equipa não vê; um problema avisa; o backup exige um ficheiro no armazenamento; V1, V2, comentários, aprovação e envio ao conteúdo; requisições com reserva na sessão; reservas de clientes contam; orçamento definido pelo titular (auditado) e visto pelo produtor; 24 h por dia; escrever em nome de outro; outra organização. `schema.test.ts` e `panels.test.ts` actualizados |
| Mutações | 114/114 apanhadas na execução completa do catálogo, ficheiros repostos. 16 novas da Fase 6: `panels.production-budget-without-amounts`, `panels.production-budget-leak`, `panels.production-crew-only`, `panels.production-editor-only`, `panels.production-cancel-shoot-without-assign`, `panels.production-cancel-edit-without-assign`, `panels.production-decide-own`, `panels.production-reject-without-note`, `panels.work-time-over-day`, `panels.work-time-back-days`, `panels.ui-budget-column`, `panels.ui-own-equipment-request`, `panels.ui-brand-empty-state`, `panels.db-edit-once-per-shoot`, `panels.db-approve-reserves`, `panels.db-budget-no-audit`. `panels.ui-decision-notice` actualizada |
| e2e (desktop, tablet, telemóvel) | Execução completa: 58 passados, 1 falhado, 2 ignorados (os mesmos). Teste novo em `e2e/panels.spec.ts` com um produtor, um fotógrafo e um editor reais (convite, palavra-passe e 2FA pelas páginas), nas três larguras. O produtor cria a folha de produção (o aviso chega ao fotógrafo); o fotógrafo não cria folhas, marca a sessão como captada, risca um plano, regista um problema (o aviso chega ao produtor) e regista 1 h 30; o produtor põe uma edição na fila; o editor faz a V1, comenta com timecode, resolve e passa à revisão; o produtor aprova e envia ao conteúdo. Confirmado na base, com `shoot.create` no AuditLog. A falha foi `deliverables.spec.ts` no tablet: P2028 no `next dev` (abaixo). Corrido sozinho, 7/7 |
| Build de produção | OK (o aviso do `instrumentation.ts` já existia) |
| Browser (`/dev/paineis`, secção «Fase 6», 1366 px e 375 px) | Sem scroll horizontal, sem erros na consola; folha de produção, projectos, sessões, fila de edição, requisições e horas legíveis nas duas larguras |

**Corrigido durante a verificação:**

- **Os assets da marca desapareciam em vez de dizer que não há** (apanhado pelo teste de UI novo, que falhava
  antes): quem os pode ver, num projecto sem nenhum, não via a secção. Agora vê o estado vazio. Mutação
  `panels.ui-brand-empty-state`.
- A 375 px, o nome dos ficheiros de uma sessão ficava em «e…» e o título dos cartões de sessão e de edição era
  esmagado pelas pílulas. O nome passou para uma linha própria, e o título tem um mínimo de 12 rem.
- e2e: com mais três convites por largura, a execução passa os 10 usos de links de uso único por IP e por hora
  (todos os browsers saem de 127.0.0.1). O limite não mudou. `resetTokenUseLimit()` zera só esse contador, no Redis
  descartável dos testes, antes de cada convite.
- e2e: depois de uma acção que redirecciona, o React mantém o cartão aberto. O teste abre-o só se estiver fechado e
  espera pelo estado novo no cartão, não pelo endereço (que já tinha `feito=…` do passo anterior).
- A entrada `panels.ui-decision-notice` do catálogo seguiu a mensagem para onde ela foi (todos os painéis próprios
  mostram o aviso), e continua apanhada.

**Risco observado, não corrigido:** em 2 de 5 execuções do e2e, um pedido falhou com P2028 do Prisma («Unable to
start a transaction in the given time»): `PanelLayout`, `createEditJob` e `listLibrary`, sempre na primeira vez que o
`next dev` compila essa rota, com pouca carga (um trabalhador). O `test:db` (634) não o mostra. Não se mudou a
espera do Prisma (2 s por omissão) por causa de um efeito do modo de desenvolvimento. Proposta para a Fase 10: e2e
contra `next build` + `next start`, como em produção.

**Dados que ainda não existem (D4, sem inventar):**

- Não há módulo de mensagens: o menu não tem «Mensagens».
- O fluxo automático entre painéis (sessão entregue → entregável, versão aprovada → publicação) é da Fase 8. Por
  agora, «enviar ao conteúdo» marca a edição e avisa o gestor de conteúdo, se houver um activo.
- A supervisão de um painel de produção mostra o painel comum (tarefas, actividade, horas), só de leitura.

**Limitação técnica:** o adaptador `pg` do Prisma não devolve o nome da restrição que falhou, só o SQLSTATE e a
mensagem. A loja traduz pelo SQLSTATE (23P01 → ocupado, 23514/23505 → conflito) e, nas guardas com mensagem
própria, pela mensagem (`isConstraint`).

**Por decidir (matriz, não alterada):** o FINANCE_MANAGER continua sem `task:read` (proposta da Fase 4). Tem
`production:budget` e `finance:amounts`, mas o formulário do orçamento só existe no Centro de Comando (do titular).
O painel dele é da Fase 7.

## Painéis da equipa, Fase 7: Gestor financeiro, Comercial, Gestor de conteúdo e metas (26/11, [ADR-036](adr/ADR-036-paineis-de-negocio.md))

Começada a 26/11 com a aprovação da Fase 6 («Aprovo, avançar»). Branch `feature/paineis-equipa`, só commits locais.
Escolhas do responsável (26/11): «Acrescentar etapas», «Titular define», «Tabela nova simples», «Pedido vai ao
Produtor». Três permissões novas: `payable:manage`, `sales:target` e `content:request` (ADR-036 N7, que substitui
em parte o §4 do ADR-034 e do `rbac.md`). **Migração nova `20261126150000_negocio`** ([014](migrations/014-negocio.md)):
só acrescenta (etapas nos enums, `Lead.closedAt`, `SocialMediaPost.editJobId`, tabelas `Payable` e `SalesTarget`,
guardas); aplicada só na base local e nas dos testes. **Antes de qualquer outro ambiente, o titular faz o backup
(D5).**

**O que entrou**

- **Gestor financeiro** (`/admin/painel/financeiro`; «Visão geral», «Facturas», «Contas a pagar», «Despesas»,
  «Rentabilidade», «O meu trabalho»):
  - recebido no mês, a receber, vencido, despesas do mês e saldo previsto a 90 dias (o cartão diz que não é o saldo
    bancário);
  - fluxo de caixa de 13 semanas, com tabela e «Enviar ao Titular»;
  - facturas com estado e a coluna VN INVOICE «Por ligar» (stub: a ligação ainda não existe);
  - contas a pagar (registar, pagar, cancelar; AuditLog; nunca no feed);
  - a fila de despesas da equipa;
  - rentabilidade por projecto e por cliente.
- **Comercial** (`/admin/painel/comercial`; «Pipeline», «Follow-ups», «O meu trabalho»):
  - volume negociado, meta do mês, taxa de conversão e comissão estimada;
  - pipeline pessoal com «Negociação», mover de etapa e valor estimado;
  - pedidos sem responsável com «Assumir»;
  - follow-ups de hoje e atrasados (marcar e concluir) e propostas à espera do visto.
- **Gestor de conteúdo** (`/admin/painel/conteudo`; «Pipeline», «Calendário», «Métricas», «Ideias», «Relatório
  mensal», «O meu trabalho»):
  - peças aprovadas prontas a agendar;
  - pipeline Ideia → Copy → Design/Vídeo → Aprovação → Agendada → Publicada;
  - calendário editorial por mês, cliente e rede;
  - métricas à mão;
  - banco de ideias e hashtags mais usadas;
  - «Pedir peça ao Produtor» (tarefa `CONTENT_REQUEST`);
  - relatório mensal por cliente, com «Enviar ao Titular».
- **Centro de Comando › Metas:** o titular define a meta e a comissão de cada comercial para o mês corrente e os
  seguintes. Os meses passados ficam só de leitura. Cada alteração fica no AuditLog e avisa o comercial.
- **Defesa em profundidade na base** (`business_can`, migração 014): as contas a pagar, as metas, as publicações
  e os pedidos de peça exigem o papel que traz a permissão, ou a concessão pontual. Não basta ser um membro activo.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos (ver «Corrigido» abaixo: o lint rebentava num `BigInt` dentro do JSX) |
| `npm test` (unitários) | 58 ficheiros, 977 passados, 1 ignorado. Novos: `tests/domain/panel-business.test.ts` (39): etapas, conversão, comissão (nunca negativa), metas e meses, transições e permissões das publicações, hashtags, métricas, fluxo de caixa, facturas vencidas, rentabilidade, texto do relatório; cada caso de uso papel a papel (o Administrador, o Comercial, o Conteúdo, o Produtor, o Editor e o Colaborador não abrem o financeiro). E `tests/ui/panel-business.test.ts` (16): o que cada peça mostra a quem; as 17 acções novas, todas com `requireStaff()`, e a lista exacta dos campos que lêem (nenhum diz quem age) |
| `npm run test:db` | 36 ficheiros, 650 passados, 1 ignorado. Novo `tests/db/business.test.ts` (16), pelo papel da aplicação. Contas a pagar: auditoria com IP, sem feed, quem pagou pela base, uma vez só, o Administrador recusado pela base, `DELETE` recusado. Visão geral com factura vencida, conta aberta no fluxo e contas pagas nas despesas. Negócios: «Negociação» auditada e no feed sem valor, data de fecho pela base, contada no Centro de Comando, só o responsável mexe, «Assumir» deixa um só responsável (também na loja). Follow-ups em nome próprio. Metas: quem definiu pela base, aviso só ao comercial, recusas na base (outro papel, não comercial, mudar o mês, apagar); uma concessão pontual de `sales:target` chega à base. Publicações: da ideia à publicação com quem aprovou pela base, métricas, texto bloqueado depois de aprovada, recusas (nascer publicada, métricas antes de publicar, outros papéis). Pedido de peça: tarefa, aviso, auditoria; recusas na base. `panels.test.ts` (reversão com `business_can`) e `schema.test.ts` actualizados |
| Mutações | 9 novas, todas apanhadas: `panels.lead-closed-to-closed`, `panels.commission-negative`, `panels.finance-overview-access`, `panels.target-past-month`, `panels.db-payable-role`, `panels.db-target-owner`, `panels.db-published-at-rounding`, `panels.db-claim-once`, `panels.db-piece-request-audit`. Duas sobreviveram na primeira execução e os testes foram reforçados (abaixo). Catálogo completo: 123/123 apanhadas, ficheiros repostos |
| e2e (desktop, tablet, telemóvel) | Execução completa: 59 passados, 3 falhados, 2 ignorados (os mesmos). As 3 falhas eram do teste novo, por um selector ambíguo no teste (abaixo); corrigido, o teste novo e o de produção correram de novo: 7/7. Teste novo em `e2e/panels.spec.ts` com um gestor financeiro, um comercial e um gestor de conteúdo reais (convite, palavra-passe e 2FA pelas páginas). O financeiro regista e paga uma conta (quem pagou confirmado na base, nada no feed); o comercial passa um negócio a «Em negociação» e marca um follow-up; o titular define a meta (aviso só ao comercial); o conteúdo cria uma ideia e passa-a a «Copy» (`post.create` e `post.status` no AuditLog) |
| Build de produção | OK (o aviso do `instrumentation.ts` já existia) |
| Browser (`/dev/paineis`, secção «Fase 7», 1366 px e 375 px) | Sem scroll horizontal, sem erros na consola; indicadores, fluxo de caixa, contas a pagar, pipeline comercial, follow-ups, metas, pipeline de publicações, calendário, métricas e relatório legíveis nas duas larguras |

**Corrigido durante a verificação:**

- **Publicar uma publicação falhava cerca de metade das vezes** (bug da guarda nova, apanhado pelo teste de base, que
  falhava de forma intermitente). A base escrevia `publishedAt := now()` e recusava se `publishedAt > now()`. Mas a
  coluna guarda milissegundos e arredonda, às vezes para cima. Reproduzido de forma determinística (24 publicações:
  12 falhavam), corrigido comparando com `now()::timestamptz(3)`. Mutação `panels.db-published-at-rounding`;
  armadilha anotada no `ESTADO.md`.
- **As guardas novas só verificavam a sessão, não o papel.** Um membro activo de qualquer papel, a passar à frente
  dos casos de uso, podia escrever contas a pagar, metas e publicações. Acrescentada `business_can`, como a guarda
  das despesas na 011. Testado na base para cada tabela; mutações `panels.db-payable-role` e
  `panels.db-target-owner`.
- **O lint rebentava** (`jsx-a11y/role-supports-aria-props`, «Cannot mix BigInt») ao avaliar `targetMinor / 100n`
  dentro do JSX das metas. O cálculo passou para uma função fora do JSX.
- **Duas mutações sobreviveram na primeira execução.** A comissão negativa passava porque o teste usava −5 (−5 × 500
  ÷ 10 000 já dá 0); passou a −100 000 e a uma % negativa. «Assumir» passava porque o pool dos testes põe os dois
  pedidos em série; o teste chama também a loja duas vezes seguidas e exige `conflict` à segunda.
- e2e: as peças prontas a agendar (criadas pelo teste de produção) têm os mesmos campos que «Nova ideia». O teste
  procura dentro do formulário «Nova ideia».
- O teste de base da visão geral falhou uma vez (10,5 s) numa execução com outro projecto a correr o e2e na mesma
  máquina. Não se repetiu em quatro execuções seguintes. O mais provável é o mesmo P2028 (espera da transacção) com
  a máquina carregada.

**Risco observado, não corrigido:** o P2028 do `next dev` (Fase 6) continua possível no e2e. Desta vez não apareceu.

**Dados que ainda não existem (D4, sem inventar):**

- «Proposta ganha → Passar para Produção» é da Fase 8 (fluxo automático). O painel lista os ganhos do mês e não
  tem nenhum botão que finja essa passagem.
- VN INVOICE: a ligação não existe. A coluna diz «Por ligar» e há uma nota.
- O saldo previsto não é o saldo bancário (não há ligação ao banco).
- As métricas são introduzidas à mão. Nada publica nas redes.

## Painéis da equipa, Fase 8: fluxo entre painéis e Mapa de Fluxo (26/11, [ADR-037](adr/ADR-037-fluxo-automatico-e-mapa.md))

Começada a 26/11 com a aprovação da Fase 7 («Aprovo, avançar»). Branch `feature/paineis-equipa`, só commits locais.
Escolhas do responsável (26/11): «Botão no ganho», «Criar do pedido», «Só as do prompt», «Projecto em Entrega».
Sem permissões novas. **Migração nova `20261127090000_fluxo`** ([015](migrations/015-fluxo.md)): só acrescenta
(`Project.leadId` único, tabela `ProjectStageTransition`, enum `ProjectStageCause`, `NEW_PROJECT` e
`READY_TO_INVOICE` nas notificações, guardas e triggers); aplicada só na base local e nas dos testes. **Antes de
qualquer outro ambiente, o titular faz o backup (D5).**

**O que entrou**

- **Comercial › Pipeline: «Proposta ganha → Passar para Produção».** Os negócios ganhos do próprio, ainda sem
  projecto. Nome, tipo e prazo (opcional, nunca no passado). O cliente vem do negócio: o já convertido, o que tem o
  mesmo e-mail, ou um novo com os dados do pedido (o formulário pede o e-mail só quando falta). O projecto nasce em
  Briefing com o código `BASE-AAAA-n` (iniciais do cliente) e o valor de contrato a 0 (define-o o financeiro).
  Avisa os produtores e os titulares (`NEW_PROJECT`). Auditoria `client.create_from_lead` e
  `project.create_from_lead`. Um negócio, no máximo um projecto (índice único na base).
- **Fases à mão, um passo:** nos projectos em produção (painel do Produtor e Centro de Comando › Produção), «← fase
  anterior» e «fase seguinte →». Só com `project:update` em toda a organização (OWNER, ADMIN, PRODUCER, ou concessão
  pontual). Auditoria `project.stage`.
- **Automático, só o do prompt:** ganho → Briefing (o botão acima); enviar uma captação para edição → o projecto
  passa a Edição, pela base, em nome de quem enviou, e nunca recua.
- **Histórico das fases e feed, escritos pela base** (`ProjectStageTransition`, causa e quem). A app não insere,
  não muda e não apaga.
- **Entrega → financeiro:** ao passar a Entrega, os gestores financeiros (ou, sem eles, os titulares) recebem
  «Pronto a facturar» (`READY_TO_INVOICE`). O painel financeiro tem «Prontos a facturar» em «Visão geral» e em
  «Facturas», até haver factura. O VN INVOICE continua «Por ligar».
- **Mapa de Fluxo** (`/admin/painel/fluxo`, no menu de quem supervisiona: titular e administrador): o projecto em
  monitorização com as seis fases e o histórico, a faixa do Administrador, o nó do Titular, os seis passos com o
  número de cada um e «Abrir painel», e a legenda. Sem valores. Os outros papéis recebem 403.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 59 ficheiros, 998 passados, 1 ignorado. Novo `tests/domain/panel-flow.test.ts` (21): fases um passo (pontas e fora do pipeline), código do projecto (iniciais, sem «de»/«Lda», acentos, o maior + 1 por base e ano), fases do mapa (feitas, actual, por fazer, última entrada), e cada caso de uso papel a papel: «Passar para Produção» só SALES, OWNER e ADMIN, só o negócio ganho do próprio e sem projecto, prazo no passado, e-mail pedido só quando falta, ano de Luanda; fases só OWNER, ADMIN e PRODUCER (concessão pontual aceite); «Prontos a facturar» só OWNER e FINANCE_MANAGER; Mapa só OWNER e ADMIN. Ajustados: `panel-shell` (Mapa no menu), `panel-business` e `panel-member` (as duas acções novas com `requireStaff()` e os campos que lêem) |
| `npm run test:db` | 37 ficheiros, 662 passados, 1 ignorado (terceira execução completa). Novo `tests/db/flow.test.ts` (12), pelo papel da aplicação: «Passar para Produção» com o cliente criado do pedido (código `BAI-AAAA-1`, histórico `LEAD_WON` e feed pela base, avisos a produtor e titular, auditoria, segunda vez → conflito), e-mail pedido e cliente reaproveitado pelo e-mail; recusas da aplicação e da base (negócio não ganho, sem `project:create`, não convertido, outra fase, dois projectos do mesmo negócio, mudar o negócio); fases um passo, Entrega avisa o financeiro (sem ele, os titulares), «Prontos a facturar» até haver factura; saltos, papéis sem `project:update` e escrita sem sessão recusados pela base, concessão pontual aceite; histórico só de acrescentar e isolado por organização; passagem automática a Edição em nome de quem enviou, nunca recua, a marca sozinha não abre nada; Mapa sem valores, só titular e administrador. `panels.test.ts` (reversão da 015 antes das outras) e `schema.test.ts` (85 tabelas, 78 com RLS) actualizados. **Intermitente, não corrigido:** `uploads.test.ts` › «passadas 24 h…» falhou em 2 das 3 execuções completas (`StorageUsage_non_negative` na limpeza dos abandonados, que corre sobre todas as organizações); passou 3/3 sozinho e junto com `flow.test.ts`. Na segunda execução correu primeiro (o Vitest põe à frente o que falhou) e falhou na mesma, o que aponta para o próprio ficheiro e não para a Fase 8, que não toca no armazenamento. Fica em aberto |
| Mutações | 15 novas, todas apanhadas: `flow.stage-step`, `flow.code-next`, `flow.code-stop-words`, `flow.start-own-lead`, `flow.start-past-target`, `flow.start-email-required`, `flow.moves-stages-role`, `flow.ready-access`, `flow.map-access`, `flow.db-stage-step`, `flow.db-stage-permission`, `flow.db-auto-never-back`, `flow.db-from-won-lead`, `flow.db-ready-to-invoice-filter`, `flow.db-finance-fallback`. Para duas, o teste foi reforçado antes (abaixo). Catálogo das unitárias completo: 98/98 apanhadas; as 6 novas da base, uma a uma, todas apanhadas; ficheiros repostos |
| e2e (desktop, tablet, telemóvel) | Execução completa: 62 passados, 3 falhados, 2 ignorados (os mesmos). As 3 falhas eram do teste novo, por um erro no teste: ao marcar «Ganho», a aplicação confirma com `feito=negocio-ganho` (desde a Fase 7) e o teste esperava `negocio-movido`. Corrigido, o teste novo correu de novo: 3/3. Teste novo em `e2e/panels.spec.ts` com um comercial, um produtor e um gestor financeiro reais (convite, palavra-passe e 2FA pelas páginas): o comercial marca o negócio como Ganho e passa-o à produção (projecto em Briefing, aviso ao produtor confirmado na base); o produtor avança cinco fases até Entrega (histórico: `LEAD_WON` pelo comercial e `MANUAL` pelo produtor); o financeiro recebe `READY_TO_INVOICE` e vê o projecto em «Prontos a facturar»; o titular abre o Mapa de Fluxo do projecto, sem «Kz»; o comercial recebe 403 no mapa |
| Build de produção | OK |
| Browser (`/dev/paineis`, secção «Fase 8», 1366 px e 375 px) | Sem scroll horizontal, sem erros na consola; «Passar para Produção» aberto, «Prontos a facturar», botões de fase nos projectos, Mapa de Fluxo (fases, histórico, passos) legíveis nas duas larguras. `/admin/painel/fluxo` real coberto pelo e2e (exige sessão com 2FA) |

**Corrigido durante a implementação:**

- **O projecto não nascia pelo papel da app** (42501 «permission denied for table Project»), embora a mesma escrita
  passasse na consola como dono. O `create` do Prisma 7 manda também as colunas com valor por omissão
  (`balanceMinor`, `financialStatus`), e a app só tem `INSERT` coluna a coluna em `Project` (ADR-019). O projecto
  nasce com um `INSERT` em SQL com as colunas explícitas. Armadilha anotada no `ESTADO.md`.
- e2e: o teste novo esperava a confirmação errada ao marcar «Ganho» (acima).
- **Duas mutações não seriam apanhadas com os testes como estavam:** o código seguinte passava com «o último da
  lista» porque o maior era o último; a lista do teste foi reordenada. E a guarda «a passagem automática nunca
  recua» não tinha teste próprio; o teste da base tenta-o agora com a marca e uma edição viva (recusado).

**Fica para depois, sem inventar (D4):**

- O VN INVOICE continua por ligar: «Prontos a facturar» lista e avisa, não emite.
- O Mapa de Fluxo não tem SLA nem telemetria (o ecrã do Stitch tem-nos; os dados não existem).
- Os projectos anteriores à migração ficam sem histórico (o mapa di-lo).
- O Administrador pode mudar fases pela base e pelo caso de uso, mas o painel dele não tem a lista de projectos em
  produção (o titular e o produtor têm).

## Painéis da equipa, Fase 9: actualização automática (26/11, [ADR-038](adr/ADR-038-actualizacao-automatica.md))

Começada a 26/11 com a aprovação da Fase 8 («Aprovado, avança para a fase 9, e revisão a falha do uploads.test.ts»).
Branch `feature/paineis-equipa`, só commits locais. Escolhas do responsável (26/11): «Sinal leve», «Todos os
painéis», «Esperar», «Discreto». Sem permissões novas. **Migração nova `20261128090000_tempo_real`**
([016](migrations/016-tempo-real.md)): só acrescenta (1 função e 33 triggers de aviso, sem dados); aplicada só na
base local e nas dos testes. **Antes de qualquer outro ambiente, o titular faz o backup (D5).** `pg` passa de
dependência de desenvolvimento a dependência da aplicação (mesma versão 8.23.1; já vinha com o adaptador do Prisma).

**Revisão da falha intermitente do `uploads.test.ts` (Fase 8):** reproduzida sempre que `storage-quotas.test.ts`
corre antes (ordem forçada: 1 falha em 64). O teste «um contador alterado por fora» punha a reserva do projecto em
7 bytes com 1 GB em curso, e não a repunha. A limpeza dos abandonados corre sobre todas as organizações da base
partilhada, abortava esse 1 GB e o contador ia abaixo de zero (`StorageUsage_non_negative`). Corrigido no teste (repõe
o contador e confirma que não há divergências), commit `6e7a0d7`; com a mesma ordem forçada, 83/83. Não era um erro
da aplicação: a base recusou, como deve, um contador negativo.

**O que entrou**

- **Aviso de mudança pela base:** cada escrita confirmada numa das 33 tabelas que os painéis lêem faz
  `NOTIFY panel_change` com o id da organização (só no `COMMIT`; avisos iguais da mesma transacção juntam-se).
  Fora: `AuditLog` (a supervisão escreve nela ao desenhar a página), `StorageUsage`, `User`.
- **`PanelSignalHub`** (`src/infra/realtime/panel-signal.ts`): uma ligação `LISTEN` por processo, contador por
  organização em memória, época nova a cada (re)ligação; em baixo, sinal de minuto a minuto (`live: false`) e novas
  tentativas (1, 5, 15, 30 s).
- **`GET /api/painel/sinal`:** sessão de equipa com 2FA lida **sem a prolongar** (`resolveActor(…, { refresh: false
  })`, `disableRefresh` do Better Auth); responde `{ v, live }`, `no-store`; 401 sem sessão.
- **`LiveRefresh`** em todos os painéis de papel (Centro de Comando e supervisão incluídos) e no Mapa de Fluxo: pergunta
  de 20 em 20 s e recarrega os dados (`router.refresh`) só quando o sinal muda; espera por quem está a preencher um
  formulário («Há novidades»); não pergunta com o separador escondido; «Sem ligação» com espera a dobrar até 160 s;
  pára ao fim de 15 min sem actividade («Em pausa»), para a sessão continuar a expirar por inactividade; botão
  «Actualizar». As páginas lêem o sinal antes dos dados.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 61 ficheiros, 1016 passados, 1 ignorado. Novos: `tests/domain/panel-live.test.ts` (13: intervalo e espera depois de falhas, quando pode perguntar, recarregar ou esperar, formulários alterados e listas sem opção marcada, campos de escrita, texto do indicador, anúncios aos leitores de ecrã, sinal da organização de quem pergunta, contrato da resposta) e `tests/ui/panel-live.test.ts` (5: o indicador em cada estado, com botão de 44 px; a rota lê a sessão sem a prolongar, sem cache; as páginas lêem o sinal antes dos dados) |
| `npm run test:db` | 38 ficheiros, 671 passados, 1 ignorado (o `schema.test.ts` falhou na execução completa por não listar a migração nova; acrescentada, 24/24). O `uploads.test.ts` passou. Novo `tests/db/live.test.ts` (9): as 33 tabelas e só elas avisam, depois de criar, mudar e apagar; cobrem todas as tabelas com `organizationId` que os stores dos painéis lêem (lidas do código); a `AuditLog` não avisa; pelo papel da aplicação, o aviso leva o id da organização; uma transacção revertida não avisa e 200 linhas dão um aviso; custo medido; o ouvinte muda o sinal só da organização escrita (não com escritas revertidas); a ligação cai, responde «em baixo» e volta com outra época; `getSession` com `refresh: false` não prolonga a sessão (sem ele, prolonga). `panels.test.ts`: o rollback da 016 antes dos outros |
| Custo medido | 2000 `UPDATE` numa transacção, dentro da base: 3 a 13 µs a mais por escrita com o aviso (ADR-038 §5) |
| Mutações | 13 novas, todas apanhadas: `live.backoff`, `live.idle-pause`, `live.wait-editing`, `live.select-default`, `live.typing-checkbox`, `live.signal-own-org`, `live.route-no-refresh`, `live.db-table-missing`, `live.db-delete`, `live.db-payload-org`, `live.db-hub-org`, `live.db-hub-epoch`, `live.db-session-refresh`. Catálogo das unitárias completo: 105/105. Na primeira passagem das da base, `live.db-hub-org` sobreviveu: o teste comparava uma organização que ainda não tinha contador. Reforçado (a outra organização muda primeiro); depois, as 6 da base apanhadas |
| e2e (desktop, tablet, telemóvel) | Execução completa: 68 passados, 0 falhados, 2 ignorados (os mesmos). Teste novo em `e2e/panels.spec.ts`, com o relógio do browser adiantado: o feed do Centro de Comando mostra uma escrita feita noutro lado sem recarregar a página; com «O que fez» a meio, o painel diz «Há novidades», não actualiza e o rascunho fica; apagado o rascunho e fora do campo, actualiza sozinho; aos 15 min sem actividade fica «Em pausa» e não actualiza, e volta com um scroll; «Actualizar» recarrega à mão; o sinal sem sessão dá 401 e `no-store`. 3/3 nos três tamanhos |
| Build de produção | OK (o aviso do `instrumentation.ts` sobre o Edge já existia) |
| Browser (`/dev/paineis`, secção «Fase 9», 1366 px e 375 px) | Os seis estados do indicador legíveis, botões de 44 px, sem scroll horizontal, sem erros na consola. `/api/painel/sinal` sem sessão: 401 e `no-store` |

**Corrigido durante a implementação:**

- `tests/db/live.test.ts`: um teste esperava os avisos do `seedTenant` acabarem antes de contar e às vezes não
  acabavam (cinco escritas, cinco avisos); passou a esperar pelo silêncio. 3/3 depois.
- O teste do custo comparava 200 escritas pela rede (ruído maior do que o custo); passou a medir dentro da base,
  com um limite absoluto.

**Fica para depois, sem inventar (D4):**

- SSE: o transporte está preparado (ADR-038 §2.7), mas só com medições de produção que o justifiquem.
- Com mais de um processo da aplicação, cada um teria a sua escuta (funciona, com um recarregamento a mais ao mudar
  de processo). Hoje há um.
- Atrás de um pooler em modo transacção, o `LISTEN` não funcionaria (modo lento). Hoje a ligação é directa.

## Painéis da equipa, Fase 10: verificação final (26/11)

Começada a 26/11 com a aprovação da Fase 9 («Aprovo, avançar»). Sem migração nova, sem permissões novas.
Instruções de deploy em [`release/paineis-equipa-deploy.md`](release/paineis-equipa-deploy.md) (não executadas).

**Revisão de segurança** (independente, só leitura, sobre `fb798f3..HEAD`: 28 acções em `actions.ts`, 18 em
`business-actions.ts`, a rota do sinal, os stores e as 6 migrações). Nada crítico nem alto. Confirmado limpo: cada
acção resolve a sessão no servidor e verifica a permissão no caso de uso antes de ler ou escrever; identificadores
validados e todas as consultas filtradas pela organização (sem IDOR entre organizações nem entre membros); o ADMIN
não recebe valores em nenhum caso de uso; `?membro=` sem supervisão dá sempre 403; acções em supervisão agem sempre
como quem está na sessão; tabelas novas com RLS activa e forçada; funções `SECURITY DEFINER` com `search_path` e sem
`EXECUTE` público; sem segredos no diff; `/dev/paineis` dá 404 em produção. Achados:

| # | Achado | Decisão |
|---|---|---|
| M2 | O comercial (`finance:amounts` 🔒) via o valor estimado dos **pedidos sem responsável**, que não são dele | **Corrigido** com teste que falhava antes: os pedidos sem responsável só levam valor com `finance:amounts` em toda a organização, e a tabela deixa de ter a coluna (`unassignedWithValues`). Mutações `sales.unassigned-values` e `sales.unassigned-column` apanhadas |
| M1 | A base da comissão do comercial soma os pagamentos de **todo o cliente** que ele converteu; um cliente partilhado com outro comercial (ou um pedido registado com o e-mail de um cliente grande) mostra-lhe pagamentos de negócios que não são dele | **Para decisão do responsável**: é a regra aprovada no ADR-036 («pagamentos dos clientes que converteu»); mudá-la para «pagamentos dos projectos dos seus negócios» exige ADR novo |
| L1 | O ADMIN pode supervisionar o painel do titular (tarefas, «O que fiz hoje», horas; nunca valores nem notificações) | **Para decisão do responsável**: segue a Fase 3 aprovada (supervisão pelo OWNER e pelo ADMIN), que não excluiu o titular |
| L2 | O Produtor vê orçamento e gasto aprovado por projecto | Decidido no ADR-035 («Permissão estreita»); sem facturas, contrato, saldo nem margem |
| L3 | `TeamReport`, `Payable`, `SalesTarget`, `Expense` e `Approval` só têm a política da organização na base; quem lê é decidido na aplicação | Defesa em profundidade, fica registado. Não há caminho pela web |
| L4 | A marca `app.stage_cause` da transacção pode ser posta por quem corre SQL como `versaostudio_app` | O mesmo modelo de confiança do `app.user_id`; exige ainda uma edição viva de uma sessão do projecto |
| L5 | Ligar um ficheiro a uma sessão ou fazê-lo versão não olha ao resultado do antivírus | Hoje os painéis não geram links de download nem pré-visualização; o download continua a exigir o resultado (ADR-022). A rever quando houver pré-visualização nos painéis |
| L6 | O `verify.sh` esperava 66/66 tabelas com RLS e 62 políticas (a base tem 78/78 e 83) e não verificava as tabelas das migrações 013 a 016 | **Corrigido**: contagens certas, privilégios e 20 guardas das migrações 013 a 015, os 33 avisos e nenhum na `AuditLog`. Novo teste em `tests/db/ops-queries.test.ts` compara estas linhas com uma base nova (falha com os números antigos) |
| L7 | A autorização dos painéis usa `scopeOf`/`all` em vez de `requirePermission` que lança; `actor.role === "OWNER"` em `work.ts` (só para negar: o titular não reporta a si próprio) | O mesmo padrão do resto do repositório; registado |

**Compatibilidade do deploy:** as 6 migrações passam no `migration-guard.sh` do `deploy.sh` (nenhuma instrução
destrutiva); nenhuma coluna `NOT NULL` nova sem valor por omissão; a versão em produção (`fb798f3`) não escreve em
`Activity` nem muda a fase de `Project`, e o `closedAt` dos pedidos é escrito pela base. A versão anterior funciona
com a base migrada (durante o deploy e num rollback).

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 61 ficheiros, 1018 passados, 1 ignorado (2 novos, da M2) |
| `npm run test:db` | 38 ficheiros, 681 passados, 1 ignorado. O teste novo do `verify.sh` (`ops-queries.test.ts`, 52/52) correu à parte; com os números antigos, 2 falham |
| e2e: teste novo «um utilizador de cada papel» | Um membro real de **cada um dos 9 papéis** além do titular (convite, palavra-passe e 2FA pelas páginas): `/admin` leva ao seu painel; os outros 9 painéis e o Mapa de Fluxo dão 403 (o ADMIN: escolha de membro, 200, e o mapa); `?membro=` do financeiro dá 403 e a resposta não traz o beneficiário; o sinal responde só `{ v, live }`; o valor de uma conta a pagar registada pelo financeiro não aparece no painel de mais ninguém; os painéis sem `finance:amounts` nem `production:budget` não têm valores; o ADMIN em supervisão do financeiro, do comercial e do titular vê a faixa «Os valores financeiros não aparecem.» e nenhum valor. **375 px** (projecto do telemóvel): o painel de cada um dos 10 papéis, cada vista e o Mapa de Fluxo, com dados reais, sem scroll horizontal. 3/3 (desktop, tablet, telemóvel) |
| e2e: execução completa | 69 passados, 2 ignorados (os mesmos), 2 falhados: o teste novo no tablet e no telemóvel, por um erro do próprio teste (esperava ver no resumo do financeiro o valor exacto da conta, que ali aparece somado às contas de outros testes). Corrigido o teste; depois, 3/3 |
| Mutações | Catálogo das unitárias completo: 107/107 (2 novas, da M2) |
| Build de produção | OK. A correr em modo de produção (servidor *standalone*, segredos por ficheiro): `/dev/paineis` 404, `/api/painel/sinal` 401 com `no-store`, `/admin/painel/*` redirige para a entrada |

**Corrigido durante a fase:**

- Na primeira execução do teste novo, um convite deu 500: o `next dev` dos e2e recompilou a meio porque o código
  foi editado durante a execução («Invalid Server Actions request»). Não é um erro da aplicação; regra em
  `docs/ESTADO.md`.
- A porta 3217 dos e2e estava ocupada pelos e2e de outro projecto (`vd-portal-cliente`); corrido com `E2E_PORT`.

**Fica em stub ou para depois (D4: nada inventado):**

- **VN INVOICE / AGT:** só a coluna `Invoice.vnInvoiceId` e o estado «Por ligar» na lista do financeiro e em
  «Prontos a facturar»; emitir facturas e validar na AGT é o módulo de facturação (ADR-006).
- **Propostas e contratos:** não há módulo; o «ganho» é a etapa do pedido, e o valor do contrato não passa ao
  projecto.
- **Publicar nas redes:** sem integração; as métricas das publicações são escritas à mão.
- **Mensagens:** não há módulo; as notificações fazem esse papel.
- **SSE:** o transporte está preparado (ADR-038 §2.7); só com medições de produção.
- **Fases do projecto:** só a passagem a Edição é automática; as outras mudam à mão (Produtor, Titular,
  Administrador), um passo de cada vez.
- **Decisões em aberto:** M1 (base da comissão) e L1 (o ADMIN supervisionar o titular), acima.
- **Em produção:** 0 projectos; o primeiro uso real valida os fluxos com dados reais.

## Painéis da equipa, ajustes à Fase 10: salários e supervisão do titular (27/11)

Pedidos pelo responsável ao rever a Fase 10 («Tenho ajustes»), decididos a 27/11 ([ADR-039](adr/ADR-039-salarios-e-supervisao-do-titular.md)):
fecham as decisões em aberto M1 e L1 da Fase 10.
**Aprovados pelo responsável a 27/11 («Aprovo»), com a Fase 10.** Sem push, merge nem deploy.

- **L1:** ninguém supervisiona o titular. O administrador recebe 403 no painel do titular, com ou sem `?membro=`; o
  titular não aparece para escolher nem em «Ver o painel de»; não se comenta ao titular.
- **M1:** sem comissões. A meta do comercial fica e a comissão sai.
- **Salários:** o titular define o valor a creditar de cada membro a partir de um mês e autoriza o mês. Isto cria um
  salário por membro em «Contas a pagar» e uma tarefa para o gestor financeiro, sem valores. O gestor financeiro
  credita, e já não regista salários à mão.
- Só o titular e o gestor financeiro vêem salários.
- Migração `20261129090000_salarios` (017), aplicada só na base local ([017](migrations/017-salarios.md)): passa no
  `migration-guard.sh` (nenhuma instrução destrutiva).
- Permissão nova `payroll:manage` (OWNER): 100 permissões.

| Verificação | Resultado |
|---|---|
| `npm run lint`, `tsc --noEmit` | Sem erros nem avisos |
| `npm test` (unitários) | 63 ficheiros, 1032 passados, 1 ignorado |
| `npm run test:db` | 39 ficheiros, 691 passados, 1 ignorado; inclui o `verify.sh` contra uma base nova (RLS 79/79, 84 políticas, 34 avisos, guardas dos salários) |
| Mutações novas | 14/14 apanhadas (11 unitárias, 3 da base): titular não supervisionado, nem escolhido, nem comentado; só o titular decide salários; vale o salário mais recente; um cancelado volta a «Por autorizar»; não duplica autorizados; um salário novo não muda meses passados; o financeiro não regista salários; a meta sem comissão; a base recusa quem não é titular e outro valor; a tarefa sem valores |
| Mutações: catálogo unitário completo | 116/116. Uma antiga (`panels.choose-without-supervise`) deixou de encontrar o texto original depois da mudança em `decidePanelAccess`; actualizada, apanhada |
| e2e | Execução completa: 65 passados, 2 ignorados (os mesmos de antes) e 6 falhados. Os 6 eram dois testes antigos que ainda esperavam que o administrador abrisse o painel do titular, nos três tamanhos: a aplicação dava 403, como pede o ADR-039. Corrigidos esses dois testes, os 6 passaram (mais a sessão, 7/7). O teste «um utilizador de cada papel» passa a cobrir os salários: o titular define dois salários e autoriza o mês; a tarefa do financeiro não tem valores; o financeiro credita; o titular vê «Creditado a»; os 9 papéis recebem 403 em «Salários»; ninguém mais vê o valor no seu painel, nem o próprio colaborador nem o administrador. Total: 71 passados, 2 ignorados |
| Build de produção | OK (`next build`) |
| Browser, desktop e 375 px | «Salários» em `/dev/paineis`, com um membro em cada estado: sem scroll horizontal nos dois tamanhos; a tabela passa a lista no telemóvel. Encontrado: chaves repetidas na lista «Últimas alterações» quando duas mudanças têm a mesma hora; corrigido. O painel comercial sem «Comissão» |

**Depois da aprovação, no CI (27/11):**
- **PR #3 juntado com o e2e a falhar.** O `rebuild/hetzner` não exige verificações, e o `gh pr merge --auto` juntou logo, antes do CI terminar. Não houve deploy.
- **Primeira falha (teste).** O teste dos salários procurava «colaborador desktop», e o filtro do Playwright não distingue maiúsculas, por isso encontrava também o «Colaborador desktop» de outro teste. Localmente passou porque só foram repetidos os testes filtrados. Corrigido no PR #4; `panels.spec.ts` completo 22/22.
- **Segunda falha (interface, real).** No telemóvel, um e-mail sem hífenes nem espaços (os do e2e, ou um e-mail real comprido) alargava a página em «Membros da equipa» do administrador, com as fontes do CI. Reproduzido localmente a 320 px com um e-mail no mesmo formato: 53 px a mais sem a correcção, 0 com ela. Teste de interface novo, que falhava antes. O e-mail passa a partir (`break-all`), aqui e nas duas listas de «Equipa».

## Papéis unificados (30/11, [ADR-040](adr/ADR-040-papeis-unificados.md), aprovado a 01/12)

Branch `feature/unificar-papeis`, só local. Migração `20261130090000_papeis_unificados` aplicada só na base local.

**Produção (anotado a 03/12):** PR n.º 6 junto a 01/12 (`2eb08b3`); às 18:08 UTC de 01/12 o servidor já estava nesse commit, com a migração aplicada. A hora do deploy e o `verify.sh` desse deploy não ficaram registados; o deploy seguinte (`d544294`, 18:13 UTC) deu `verify.sh` 195/0. O responsável confirmou a 02/12 os papéis novos no ecrã «Equipa».

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 63 ficheiros, 1002 passam, 1 ignorado (o mesmo de antes) |
| Base (`npm run test:db`) | 40 ficheiros, 695 passam, 1 ignorado |
| e2e (`npm run test:e2e`, completo) | 1.ª execução: 70 passam, 1 falha, 2 ignorados. 2.ª execução: 71 passam, 2 ignorados (os mesmos) |

- **Matriz:** 6 papéis activos × 100 permissões, iguais ao `rbac.md`. Cada papel unificado tem a união dos antigos,
  com o âmbito maior; comparado com a matriz anterior guardada em `tests/domain/fixtures/role-permissions-before-adr-040.json`.
- **Migração sobre dados antigos** (`tests/db/roles-unified.test.ts`): numa base nova, volta ao estado antes da 018
  com o rollback documentado, cria membros de cada papel retirado e convites abertos e revogados, corre a migração e
  confirma a troca, uma linha no `AuditLog` por membro (actor `SYSTEM`), só os convites abertos mudados, os dois
  triggers com o papel novo e os privilégios das funções iguais. Os `CHECK` recusam um papel retirado ao criar e ao
  mudar.
- **Rollback** (`tests/db/panels.test.ts`): o SQL da [migração 018](migrations/018-papeis-unificados.md) devolve o
  papel antigo a partir do `AuditLog` e repõe os triggers.
- **Encontrado ao testar:** o trigger diferido `Membership_keeps_owner` deixava eventos pendentes e o `ALTER TABLE`
  falhava («pending trigger events») quando o ficheiro corria numa só transacção. A migração passa a verificá-lo já
  (`SET CONSTRAINTS ... IMMEDIATE`); o teste da migração falhava antes da correcção.
- **Encontrado ao testar:** a lista de clientes da Fotografia e conteúdo (âmbito 🔒) mostraria todos os clientes;
  corrigido (`all()` em vez de `can()`), com teste.
- **Testes mudados pela unificação, sem nenhum apagado:** onde um teste usava um papel com âmbito «own» (ex-editor,
  ex-fotógrafo) passou a usar a Fotografia e conteúdo, que mantém o 🔒; onde o ex-comercial era recusado, o
  Financeiro e comercial passa a ter acesso, e o teste confirma-o. Os avisos vão agora a todos os membros do papel
  unificado (por exemplo, «Entrega» avisa os três do Financeiro e comercial).
- **Falha da 1.ª execução do e2e:** no telemóvel, o registo de uma conta a pagar deu HTTP 500 com
  `EINTR: process.cwd failed ... uv_cwd` no `next dev` (chamada de sistema interrompida no macOS), sem relação com o
  código. O mesmo passo passou no desktop e no tablet, e a suite completa passou à 2.ª execução.
- **Um teste corrigido por data:** o relatório mensal do conteúdo pedia o mês do agendamento (daqui a 2 dias) em vez
  do da publicação (hoje). A 30/11 os dois meses diferem.

### Depois da fusão com o Portal do Cliente (01/12)

O PR do portal (ADR-042 Área do Cliente) entrou em `rebuild/hetzner` antes deste. Juntei essa branch a
`feature/unificar-papeis` (merge normal, sem `--force`) e repeti tudo sobre o conjunto:

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` e `eslint` | OK |
| Unitários | 74 ficheiros, 1169 passam, 1 ignorado |
| Base | 45 ficheiros, 756 passam, 1 ignorado |
| Mutações | unitárias 117/117; base 49/49 |
| e2e completo | 99 passam, 4 ignorados (os que só correm noutro tamanho de ecrã) |

- **Matriz:** 6 papéis activos × 104 permissões (624 células). As 4 permissões novas do portal são só do `CLIENT`.
- **Conflitos:** `rbac.md` (as 4 linhas do portal passaram para as 6 colunas), `permissions.test.ts` e
  `schema.test.ts` (lista das migrações com as do portal e a 018 no fim).
- **Papéis retirados nos testes do portal:** `SALES`, `EDITOR` e `PHOTOGRAPHER` passaram ao papel unificado em 5
  ficheiros de teste e no seed de desenvolvimento do portal. O código do portal não usava nenhum.
- **Mutações que tinham deixado de valer:** a migração 018 volta a definir `project_guard()` e
  `sales_target_guard()`, por isso 5 mutações que mexiam nas migrações 014 e 015 já não mudavam a base. Passaram
  a aplicar-se na 018; a de `project:update` acrescenta agora `CONTENT_MANAGER` em vez de `EDITOR`.
- **Ordem das migrações em produção:** as do portal têm data anterior; a 018 é a última.

## Clientes e convites para a Área do Cliente (01/12, [ADR-041](adr/ADR-041-convites-de-clientes.md), aprovado a 01/12)

Branch `feature/convites-clientes`, só local. Proposta aprovada a 01/12 («Aprovo, avançar»). Migração
`20261201090000_convites_clientes` ([migração 019](migrations/019-convites-clientes.md)) aplicada só na base local.
Verificação repetida depois de juntar `rebuild/hetzner` com os papéis unificados (PR n.º 6, ADR-040).

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` e `eslint . --max-warnings=0` | OK |
| Unitários (`npm test`) | 77 ficheiros, 1190 passam, 1 ignorado (o mesmo de antes) |
| Base (`npm run test:db -- --coverage`) | 46 ficheiros, 770 passam, 1 ignorado; limiar de cobertura de `src/application` cumprido |
| Mutações | unitárias 120/120; base 53/53 (7 novas `clients.*`) |
| e2e completo (`npm run test:e2e`) | 104 passam, 4 ignorados (os de outro tamanho de ecrã), 1 falha intermitente (ver abaixo) |
| e2e `clientes.spec.ts` | 7/7 (sessão + 2 testes × desktop, tablet, telemóvel), também depois da correcção do «Lda..» |
| `next build` | OK (o aviso do `process.exit` no `instrumentation.ts` já existia) |
| Guarda das migrações | a 019 não tem nada destrutivo; `migration-guard-test.sh` 20 PASS |
| Ecrãs a 375 e 1440 px | lista, «Novo cliente», ficha com o código, convite revogado: sem scroll horizontal |

- **Base real** (`tests/db/client-invitations.test.ts`): índice `ClientInvitation_one_open` (3 convites em paralelo
  deixam 1 em aberto), trigger `ClientInvitation_guard` (só `acceptedAt` e `revokedAt` mudam, uma vez), rollback da
  019, o código nunca em claro no `ClientInvitation` nem no `AuditLog`, `client.created` sem nome, e-mail nem NIF,
  outra organização recebe «não encontrado».
- **Browser:** o titular cria o cliente, convida, copia a mensagem (área de transferência verificada) e a pessoa
  activa com o código e entra em `/cliente`; o convite passa a «Activado». Um membro real do «Financeiro e
  comercial» convida e revoga, e o código revogado é recusado. Um membro real de «Fotografia e conteúdo» não vê a
  entrada e recebe 403 na lista e na ficha.
- **Encontrado ao testar:** o aviso «Convite revogado» nunca aparecia (o formulário saía da página com a linha do
  convite). Passou a ir pelo endereço (`?feito=revogado`); o e2e falhava antes da correcção.
- **Encontrado nas capturas:** um nome legal que acaba em «Lda.» ficava «Lda..» na mensagem e no e-mail. Corrigido
  (`nameEndingSentence`), com os dois testes a falhar antes.
- **Papéis unificados:** convidam e criam OWNER, ADMIN e FINANCE_MANAGER; PRODUCER só vê; CONTENT_MANAGER recebe 403.
  É o que a matriz do ADR-040 dá, sem permissão nova. O ADR dos convites passou de 040 a 041 (o número ficou para os
  papéis unificados).
- **Produção (01/12, `d544294`):** CI do PR n.º 9 6/6; cópia manual antes do deploy, verificada e no R2; o `deploy.sh`
  aplicou só a migração 019; aplicação saudável; `verify.sh` 195 PASS, 0 FAIL, incluindo «convites de clientes: guarda
  e um em aberto».
- **Falha intermitente do e2e completo:** `panels.spec.ts` no tablet não encontrou o reporte «Bloqueio · urgente» na
  visão geral do titular. Passou no desktop e no telemóvel na mesma execução e passou sozinho a seguir. Não toca em
  nada desta branch.
## Testes dos painéis intermitentes (01/12)

O `e2e/panels.spec.ts` falhava de vez em quando, com o código certo. Eram dois defeitos dos testes, não do
produto. Nenhum limite nem tempo do produto mudou.

| Onde falhava | Causa | Correcção no teste |
|---|---|---|
| CI, a 01/12, em `rebuild/hetzner`: «tempo real: o painel actualiza-se sozinho» não via a actividade nova | O teste escrevia na base e adiantava logo o relógio. O aviso da base chega à aplicação por `LISTEN/NOTIFY` (ADR-038), de forma assíncrona. Numa máquina lenta, o painel perguntava antes de o aviso chegar, não via mudança e só voltava a perguntar 20 s depois, fora do tempo do teste | Cada escrita espera que o sinal da organização (`/api/painel/sinal`) já tenha mudado no servidor, e só então adianta o relógio |
| Máquina local rápida, a 01/12: entrada recusada com «Demasiados pedidos seguidos», ou o 2FA de um membro por activar | Todos os membros dos testes entram do mesmo `127.0.0.1`. Com os testes seguidos, passavam o limite de entradas (10 por minuto) e o de códigos 2FA (3 em 10 segundos) | O auxiliar `joinTeam` repõe esses dois contadores no Redis descartável antes de cada membro entrar, como já fazia para os links de uso único |

**Evidência:** antes da correcção, duas corridas completas locais falharam (1 e 3 testes dos painéis, diferentes de
cada vez). Depois da correcção dos limites, a corrida completa passou: 117 passam, 4 ignorados. Com as duas correcções,
voltou a passar: 117 passam, 4 ignorados. As corridas foram feitas com a média do site (ADR-043) por cima deste
ramo; este ramo sozinho só muda `e2e/panels.spec.ts` e `e2e/support/helpers.ts`. A corrida do «tempo real» só
aparece em máquinas lentas: fica provada quando o CI deixar de falhar nesse teste.

### «Tempo real» no PR n.º 13: a hidratação (01/12)

A corrida 46712698188 do PR n.º 13 (só docs) falhou duas vezes no «tempo real» (tablet e depois telemovel), em
`panels.spec.ts:599`. Essa corrida é das 18:15Z e testou o merge `24549f9` sobre `d544294`, **antes** do PR n.º 10
(fundido às 21:07Z); as novas tentativas reutilizam o mesmo merge. A linha 599 é a versão do teste sem a correcção
acima. Desde o PR n.º 10, nenhuma corrida da base falhou neste teste.

Mas havia uma segunda corrida, que o PR n.º 10 não cobria. O HTML do servidor já traz `data-live-status="live"` e
«Actualizado agora mesmo», antes de o React hidratar. O teste via isso, escrevia na base e adiantava o relógio 21 s;
se o `LiveRefresh` ainda não tinha montado, o adiantamento não disparava nada, e ao montar marcava a primeira pergunta
para daqui a 20 s reais, fora dos 10 s do teste.

| Corrida local (`--repeat-each`, desktop + tablet + telemovel) | Resultado |
|---|---|
| Base `587f926` (com o PR n.º 10), 20× | 60/60 passam |
| Base, CPU do browser 10× mais lento (CDP), 5× | **15/15 falham** na mesma asserção; em todas, o indicador ainda não estava hidratado no `fastForward` |
| Com a correcção, CPU 10× mais lento, 5× | 15/15 passam; sempre hidratado no `fastForward` |
| Com a correcção, 20× | 60/60 passam |

**Correcção:** o `LiveRefresh` põe `data-live-armed="true"` no indicador quando arma as perguntas (no efeito, depois do
`setInterval`); o HTML do servidor nunca a traz. O teste espera por essa marca depois de cada página nova, antes de
adiantar o relógio. Nenhum tempo nem regra do produto muda. Teste unitário novo em `tests/ui/panel-live.test.ts`.

### P2028 na visão geral do titular: a espera por uma transacção (02/12)

No CI do PR n.º 14 (corrida 46841400290, `1e0af73`) falhou 1 teste em 130: `[telemovel] e2e/panels.spec.ts`, «cada
membro abre o seu painel», sem o reporte «Bloqueio · urgente» na visão geral. O `GET /admin/painel/titular` deu 500
com «Transaction API error: Unable to start a transaction in the given time» (P2028), em `loadOverview`. Passou no
desktop e no tablet da mesma corrida e na corrida seguinte, sem mudar código. É o risco registado nas Fases 6 e 7 dos
painéis como «observado, não corrigido». **Ao contrário das duas correcções acima, esta muda um tempo do produto.**

| Pergunta | Resposta, com a origem |
|---|---|
| De onde vêm os 2 s | `maxWait` por omissão do Prisma 7.10.1 (`transactionOptions?.maxWait ?? 2e3` no runtime instalado; documentação v7: 2000 ms). Nem `prisma.ts` nem `tenant.ts` o definiam |
| O que os 2 s medem | Um temporizador à volta de `startTransaction()` do adaptador `pg`: `pool.connect()` mais `BEGIN`. Conta a espera por uma ligação livre, a abertura de uma ligação nova e qualquer paragem do processo Node nesse intervalo |
| Pool em uso | O do `pg`, por omissão: 10 ligações, fechadas ao fim de 10 s sem uso, sem limite de tempo para ligar |
| Quantas ligações a página usa | A visão geral lê em sequência (Fase 5). Medido com o pool instrumentado, com este mesmo teste no desktop, em local: pico de 3 em uso de 10, 0 pedidos em espera, 3 ligações abertas no total, espera mais longa 32 ms; a página levou 420 a 690 ms |
| Conclusão | O pool não estava cheio. Os 2 s gastaram-se com a máquina do CI ocupada (`next dev`, browser e pilha Docker no mesmo runner). O atraso exacto não se vê: o CI só guarda o relatório do Playwright, não o `.playwright/app.log` |

**Correcção (aprovada pelo responsável a 02/12):** `transactionOptions: { maxWait: 10_000 }` no `PrismaClient`
(`TRANSACTION_MAX_WAIT_MS` em `src/infra/db/prisma.ts`), para a aplicação e para as tarefas que usam `setDatabaseUrl`.
Cobre o `withTenant` e as transacções do adaptador do Better Auth.

**Efeito em produção:** um pedido que hoje falha com 500 aos 2 s passa a esperar até 10 s por uma ligação. Não muda o
tamanho do pool (10) nem as ligações ao Postgres (`max_connections` 60, [capacity.md](operations/capacity.md) §3), nem
o tempo máximo de uma transacção (5 s), nem o Nginx (60 s). Custo: com a base saturada de verdade, os pedidos ficam
à espera até 10 s, em vez de 2 s, antes de falharem. Reverter é retirar a linha.

| Verificação | Resultado |
|---|---|
| `tests/db/tenant-wait.test.ts` sem a correcção | 2 falham, com «Unable to start a transaction in the given time»: uma ligação nova que demora 2,6 s a abrir (intermediário TCP à frente do Postgres dos testes) e o pool todo ocupado durante 2,6 s (10 transacções abertas) |
| O mesmo, com a correcção | 2 passam |
| `tsc --noEmit`, `eslint src tests scripts e2e` | Sem erros |
| `npm test` | 81 ficheiros, 1274 passam, 1 ignorado |
| `npm run test:db` | 47 ficheiros, 772 passam, 1 ignorado |
| e2e completo | 126 passam, 4 ignorados, 0 falham (15,2 min) |
| Mutação `db.transaction-max-wait-default` | Apanhada |

**Fica em aberto:** o CI não guarda o registo da aplicação (`.playwright/app.log`) quando o e2e falha; guardá-lo como
artefacto deixaria ler a próxima falha destas no servidor. A proposta de correr o e2e contra `next build` +
`next start` (Fase 6) continua por fazer.

## Média do site público (01/12, [ADR-043](adr/ADR-043-media-publica-do-site.md), aprovado a 01/12)

**Produção:** em produção desde 02/12 às 07:52 UTC (`6d7af30`, deploy não registado na altura, lido no servidor a 04/12). A 04/12 (`933e539`) o `verify.sh` confirmou a CSP da média nas imagens e nos vídeos.

Fotografias e vídeos do site num bucket R2 próprio, com reprodução automática sem som. Primeira fase: o
catálogo, os componentes, a CSP, o script de preparação e a verificação. **O catálogo está vazio**: o site em
produção fica igual até o responsável entregar os originais e criar o bucket.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` e `npm run lint` | OK |
| Unitários | 75 ficheiros, 1203 passam, 1 ignorado |
| Mutações unitárias | 132/132 apanhadas, 15 delas novas (`media.*`) |
| `next build` | OK |
| e2e completo | 117 passam, 4 ignorados (os que só correm noutro tamanho de ecrã), em duas corridas seguidas depois de corrigidos os testes dos painéis. Duas corridas anteriores falharam nesses testes, por defeitos deles: ver «Testes dos painéis intermitentes» |
| Base (`test:db`) | Não corrida: a entrega não toca na base nem nos casos de uso |

**Depois de juntar a base** (convites de clientes, PR n.º 9) **e os ramos da correcção dos testes e da renumeração:**
tipos e lint OK; unitários 79 ficheiros, 1228 passam, 1 ignorado; mutações unitárias 135/135; e2e completo 123
passam, 4 ignorados. O ADR passou de 041 a 043 nessa junção, porque o 041 ficou com os convites.

**O que os testes provam:**

- **Catálogo (`tests/domain/site-media.test.ts`):** trabalho de cliente só com a referência da autorização;
  texto alternativo obrigatório; excerto até 30 segundos; pesos máximos; cada ficheiro na pasta da sua peça,
  com o nome da variante e o hash; o herói e o portefólio só apontam para peças que existem.
- **Que vídeo toca:** só com metade visível; um de cada vez; a escolha da pessoa ganha; um vídeo pausado pela
  pessoa não volta a tocar sozinho; com «reduzir animações» ou poupança de dados nada arranca sozinho.
- **HTML dos componentes:** vídeo sem som, em linha, sem `autoplay` e sem descarregar nada à partida; a
  versão de telemóvel primeiro; capa adiada; botões com nome acessível.
- **CSP:** no template e num Nginx real em Docker (`tests/tooling/nginx-csp.test.ts`), o site aceita a origem
  da média só em `img-src` e `media-src`; o backoffice e a API ficam como estavam.
- **Browser (`e2e/site-media.spec.ts`, em computador, tablet e telemóvel):** o vídeo não é pedido antes de
  aparecer; arranca sem som ao entrar no ecrã e pausa ao sair; só um toca; o som liga com um toque; tocar
  pausa e retoma; com «reduzir animações» fica a capa com o botão; o vídeo completo abre com controlos e som;
  a página inicial só pede ao subdomínio ficheiros do catálogo.
- **Script de preparação:** corrido numa fotografia e num vídeo gerados para o efeito. Saíram as três
  larguras em WebP e o vídeo em 480p (2,4 MB), 1080p (10,6 MB) e 720p completo, todos de arranque rápido e
  sem metadados.

**Política de privacidade, versão 2026-12-01:** acrescenta que as fotografias e os vídeos do site são servidos
pela Cloudflare. Texto aprovado pelo responsável a 01/12 («aprovo a politica»).

**Defeito encontrado e corrigido ao testar no browser:** um toque entre o botão do vídeo completo e o do som
não pausava o vídeo, porque a faixa dos botões apanhava o toque.

**O que não foi provado:**

- Nada foi testado contra o R2 real: o bucket e o subdomínio ainda não existem. As verificações de produção
  estão no `verify.sh` e só correm com peças no catálogo.
- H.264 no browser dos testes: o Chromium do Playwright não o lê, por isso os testes usam WebM. O MP4 gerado
  pelo script foi verificado com o `ffprobe`, não num browser.
- iPhone real, poupança de energia e orientação das fotografias de telemóvel: ficam para a primeira
  publicação ([site-media.md](operations/site-media.md) §4).

## Contactos da empresa, Fase A (01/12, [ADR-044](adr/ADR-044-contactos-da-empresa.md), aprovado a 01/12)

**Produção (04/12, `933e539`):** deploy às 17:45 UTC, com cópia manual antes (`versaostudio-20261204T174107Z-manual.dump`, verificada e no R2) e sem migrações; `verify.sh` 202 PASS, 0 FAIL. `/contacto` responde 200, com o geral@ em texto simples e os outros endereços escondidos, como previsto. Falta o roteiro manual (P-22).

Ramo `feature/emails-corporativos-fase-a` (PR n.º 14), com `origin/rebuild/hetzner` (`40cd3b6`) junto: convites
de clientes (PR n.º 9), correcção dos testes dos painéis (PR n.º 10 e 15), renumeração dos ADR e das migrações (PR
n.º 11), média do site (PR n.º 12) e os registos de publicação (PR n.º 13 e 5). Sem migração: a base não muda. A
tabela é deste conjunto.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 81 ficheiros, 1274 passam, 1 ignorado (o mesmo de antes) |
| Base (`npm run test:db`) | 46 ficheiros, 770 passam, 1 ignorado |
| Mutações | unitárias 147/147; base 53/53 |
| e2e completo (`E2E_PORT=3231 npm run test:e2e`) | 130 testes: 126 passam, 4 ignorados (os que só correm noutro tamanho de ecrã), 0 falham |
| Etapa `test` da imagem (`docker build --target test .`) | OK: lint, tipos e 80 ficheiros de testes, 1269 passam, sem Git |

- **Testes novos:** `tests/domain/contacts.test.ts` (24) e `tests/ui/contacts-ui.test.ts` (17); mais 2 em
  `tests/infra/resend.test.ts` e 2 em `tests/domain/leads.test.ts` (cópia e resposta do aviso). 12 mutações
  `contacts.*`, todas apanhadas.
- **Fonte única:** o teste percorre `src`, `deploy`, `prisma` e `scripts` (com os ficheiros ainda por registar no
  Git) e não encontra nenhum endereço do domínio escrito à mão, nem um `mailto:` da empresa montado fora de
  `contacts.ts`. Excepções escritas no teste: `SITE.email` (geral@) e, no backoffice, o e-mail de quem fez um
  pedido e o de um cliente.
- **HTML do servidor** (e2e, com `request.get`, que é o que um colhedor lê): `/contacto` e as 4 páginas de serviço
  só levam geral@; a Página Inicial leva geral@ e as 3 caixas do JSON-LD. A caixa da direcção não aparece em nenhum.
- **No browser, nos três tamanhos:** os 8 cartões com o `mailto:` e o assunto de cada um; a linha do rodapé; a
  equipa de cada serviço; «Reservar estúdio»; os dois cartões da equipa; os três `contactPoint`. Com o JavaScript
  desligado, `/contacto` mostra «suporte (arroba) versaodigitallda.com» e só o geral@ é ligação.
- **Área do Cliente (e2e):** «Ajuda / Suporte» no fim de cada uma das 6 páginas, com a empresa no corpo; a caixa
  certa em projectos, facturas e pedidos; o projecto no assunto na página do projecto; «Não consegue entrar?» na
  entrada. Sem deslocação horizontal.
- **Painéis (e2e, um utilizador real de cada papel):** cada um vê o remetente sugerido e o contacto para o cliente
  do seu papel; nenhum vê a caixa da direcção; o Titular vê a sua no próprio painel.
- **Política de privacidade:** o texto não mudou. Um teste compara o primeiro parágrafo com o aprovado e confirma
  que «Maianga» não entra; a mutação `contacts.privacy-address` é apanhada.
- **Visto à mão no browser** (1280 e 375 px): `/contacto`, Página Inicial e `/servicos/fotografia`, sem deslocação
  horizontal e com os endereços inteiros.
- **Encontrado ao ver no browser:** com 4 cartões por linha, um endereço de 30 caracteres partia a meio
  («operacoes@versaodigitallda.c / om»). Os cartões de departamento passaram a duas colunas, com o ícone ao lado; no
  cartão do Marketing da Página Inicial, o rótulo fica numa linha e o endereço por baixo.
- **Encontrado ao testar:** com `CI=1` o e2e escreve `playwright-report/`, e o `eslint .` apanha essa pasta (não
  está nos `globalIgnores`): 3064 problemas que não são do código. O lint acima corre sobre as pastas do código,
  como na entrada do ADR-040. A configuração não foi mudada nesta fase.
- **Uma falha do e2e antes da correcção dos painéis, já resolvida:** sobre `d544294` (sem o PR n.º 10), o e2e
  completo falhou 1 teste em 112, igual em duas execuções: `panels.spec.ts`, «um utilizador de cada papel», só no
  desktop. O rasto mostrava «Demasiados pedidos seguidos. Aguarde 1 segundos.» ao activar o 2FA do quarto membro:
  o defeito do teste descrito em «Testes dos painéis intermitentes (01/12)». A falha dava-se na linha anterior às
  verificações desta fase, que não toca em autenticação. Com a correcção junta (PR n.º 10), o mesmo teste passa nos
  três tamanhos e o e2e completo passa por inteiro (a tabela acima).
- **Antes de juntar a base** (sobre `73d6a19`): unitários 76 ficheiros e 1215 testes; mutações unitárias 129/129;
  e2e completo 102 passam, 4 ignorados, 0 falham. Uma 1.ª execução do e2e foi interrompida de propósito (16
  passaram, 89 por correr), porque o layout dos cartões foi mudado com ela a correr.
- **Falha no CI do PR n.º 14, corrigida:** o check «Imagem Docker» falhou em `tests/domain/contacts.test.ts` com
  `spawnSync git ENOENT`. A etapa de testes da imagem corre o `npm test` sem Git (o `.dockerignore` deixa o `.git`
  de fora) e o teste da fonte única chamava `git ls-files`. Os outros 5 checks passaram. Correcção: com Git, o teste
  lê os ficheiros registados e os novos, como antes; sem Git, percorre `src`, `deploy`, `prisma` e `scripts` (sem o
  cliente Prisma gerado). Assim a verificação corre também dentro da imagem, em vez de ser saltada. Visto com Git,
  sem Git no `PATH` e na etapa `test` da imagem. Não tinha sido apanhado em local porque a imagem não fazia parte
  das verificações desta fase: passou a fazer (a linha nova da tabela).
- **Falha na 2.ª corrida do CI do PR n.º 14 (`1e0af73`), que não é desta fase:** 5 checks passaram; «Testes no
  browser» falhou 1 teste em 130, `[telemovel] e2e/panels.spec.ts:64`, «cada membro abre o seu painel». O rasto do
  relatório Playwright da corrida mostra que o `GET /admin/painel/titular` deu 500 («Algo correu mal»), com
  `PrismaClientKnownRequestError: Transaction API error: Unable to start a transaction in the given time` em
  `loadOverview`, 46 ms depois do `POST` de «Marcar como lida». É o tempo de espera por uma transacção (o valor por
  omissão do Prisma, 2 s) esgotado numa máquina lenta. Esta fase não acrescenta nenhuma consulta à base: as caixas
  dos painéis são texto fixo. O mesmo teste passa em local nos três tamanhos, em todas as corridas. Fica por tratar
  fora deste ramo, porque pode repetir-se em qualquer PR.
- **Ao juntar a base, 4.ª vez (`40cd3b6`):** um conflito, em `EXECUTION-LOG.md`: a linha do site público fica como
  veio da base (PR n.º 5), a dos convites em produção também (PR n.º 13), e a dos contactos mantém-se. Tudo repetido
  sobre o conjunto: a tabela acima. O e2e esperou 40 minutos por outra pilha `vs-e2e` que estava de pé e correu
  depois, na sua própria porta e pilha: não há registo de que alguma das duas corridas tenha sido afectada.
- **Ao juntar a base, 3.ª vez (`6d7af30`, média do site):** três conflitos, resolvidos à mão. Em
  `src/app/(public)/page.tsx`, a linha de `import` (ficam o `SiteMediaView` da média e o `TeamMailLink` desta fase);
  o bloco da média no hero fica como veio. Em `EXECUTION-LOG.md`, a pendência dos contactos passou de P-19 a P-22
  (o P-19 é o da média). Em `QUALITY-ASSURANCE.md`, a secção da média fica antes desta. A política de privacidade
  fica na versão 2026-12-01 da base; esta fase não lhe toca. Tudo repetido sobre o conjunto: a tabela acima. Antes
  desta junção, sobre `587f926`: unitários 80 ficheiros e 1239 testes, mutações unitárias 132/132, e2e completo 108
  passam e 4 ignorados.
- **Ao juntar a base, 2.ª vez (`587f926`):** dois conflitos, resolvidos à mão. Em `e2e/panels.spec.ts`, a linha
  de `import` (ficam os dois: as caixas desta fase e o `resetSecondFactorLimit` da correcção). Em `site-chrome.tsx`,
  a linha do rodapé ao lado do comentário renumerado para ADR-042. A ligação ao ADR do portal dentro do ADR-044
  passou de 036 a 042. O teste dos números repetidos (`tests/tooling/doc-numbers.test.ts`) passa com o ADR-044.
- **Ao juntar a base, 1.ª vez (`d544294`):** o ADR passou de 043 a 044 (o 043 é o da média do site); `QUALITY-ASSURANCE.md` teve um
  conflito de posição (as duas secções novas no mesmo sítio), resolvido com a dos convites primeiro. O ecrã novo de
  clientes tem um `mailto:` para o e-mail do cliente: entrou nas excepções do teste da fonte única.
- **Não verificado aqui:** o envio real do aviso com cópia (não há Resend nesta máquina). Fica no
  [roteiro manual](release/contactos-fase-a-roteiro.md) §9, para depois de publicar.

## Termos de utilização publicados (02/12, [ADR-042](adr/ADR-042-portal-do-cliente.md))

**Produção (04/12, `933e539`):** deploy às 17:45 UTC, com cópia manual antes (`versaostudio-20261204T174107Z-manual.dump`, verificada e no R2) e sem migrações; `verify.sh` 202 PASS, 0 FAIL. No `verify.sh`: «termos: publicados só com o texto aprovado» (200), «sem o aviso de rascunho» e «rodapé liga aos termos». De fora, `/termos` dá 200.

O responsável aprovou a 02/12 o texto dos Termos da Área do Cliente (versão 2026-11-26.1). O texto não mudou; mudou
o interruptor.

| O quê | Como fica |
|---|---|
| `TERMS_APPROVED` em `src/domain/content/terms.ts` | `true`: `/termos` responde 200 em produção, sem a faixa «Rascunho», e pode ser indexada |
| Rodapé do site | Liga a «Termos de utilização», só com `TERMS_APPROVED` a `true` |
| Mapa do site | Não muda: continuam as 7 páginas. Os Termos não entram |
| `deploy/checks/verify.sh` | Lê `TERMS_APPROVED` do código e exige 200 (ou 404, se voltar a rascunho), sem a faixa, e a ligação no rodapé |

**Testes (02/12, em local):**

| Bateria | Resultado |
|---|---|
| `npx tsc --noEmit` | sem erros |
| `npm run lint` (sem `.claude/`, que é de outra sessão e o git ignora) | sem problemas |
| `npm test` | 79 ficheiros, 1231 passam, 1 ignorado |
| Mutações novas (`terms.approved-flag`, `terms.footer-gated`) | 2/2 apanhadas |
| `node scripts/qa/mutate.ts --check` | 190/190 com o texto original |
| `npm run build` | passa |
| e2e completo (`npx playwright test`, 3 projectos) | 123 passam, 4 ignorados (os que só correm noutro tamanho de ecrã), sem falhas nem repetições, numa corrida de 19,7 min |

**Não provado:** `/termos` em produção (só depois do deploy; o `verify.sh` passa a conferi-lo). A leitura do advogado
é a que o responsável comunicou a 02/12; o repositório não guarda o parecer.

**Em aberto:** a Política de privacidade continua sem descrever os dados da conta da Área do Cliente, e os Termos
remetem para ela (P-21).

**Ao juntar a base (02/12, `2a4bc76`, com os Contactos da Fase A):** três conflitos. No rodapé do site ficaram as
duas alterações: a lista das outras caixas de e-mail e a ligação aos Termos (o `TODO` da ligação saiu). Neste
ficheiro e no registo de execução, conflitos de posição, com as linhas dos dois lados. Repetido em local sobre a
junção: tipos e lint sem problemas; unitários 81 ficheiros, 1276 passam, 1 ignorado; `--check` 202/202; as duas
mutações dos Termos apanhadas; build passa. O e2e completo sobre a junção corre no CI do PR n.º 16.

## Preços da fotografia no site (02/12, [ADR-045](adr/ADR-045-precos-da-fotografia-no-site.md))

**Produção (04/12, `933e539`):** deploy às 17:45 UTC, com cópia manual antes (`versaostudio-20261204T174107Z-manual.dump`, verificada e no R2) e sem migrações; `verify.sh` 202 PASS, 0 FAIL. De fora, `/servicos/fotografia` mostra os seis valores (Kz 4.000, 14.500, 25.000, 120.000, 180.000 e 250.000).

Pedido do responsável a 02/12, com cinco imagens da tabela nova. Ramo `feature/precos-fotografia`, com
`origin/rebuild/hetzner` (`d780214`, já com os contactos do PR n.º 14 e os Termos do PR n.º 16) junto. Os números
são do conjunto. Sem migração: a base não muda.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 83 ficheiros, 1296 passam, 1 ignorado (o mesmo de antes) |
| Base (`npm run test:db`) | 46 ficheiros, 770 passam, 1 ignorado |
| Mutações unitárias | 157/157 apanhadas, 8 delas novas (`prices.*`) |
| e2e completo (`E2E_PORT=3233 npm run test:e2e`) | 133 testes: 129 passam, 4 ignorados (os que só correm noutro tamanho de ecrã), 0 falham |
| Etapa `test` da imagem (`docker build --target test .`) | OK: lint, tipos e 82 ficheiros de testes, 1291 passam |

- **O que o responsável respondeu a 02/12:** das duas tabelas de eventos, vale a de 120.000 / 180.000 / 250.000 Kz;
  os valores são «sem iva»; os três pacotes antigos sem preço são substituídos.
- **A tabela, valor a valor (`tests/domain/prices.test.ts`, 16 testes):** estúdio a Kz 4.000, 14.500 e 25.000, com
  a sessão e o prazo de cada pacote; eventos a Kz 120.000, 180.000 e 250.000, com o que cada um inclui; extras
  (vídeo desde Kz 90.000; álbum digital a Kz 80.000 e 110.000); taxa de urgência do estúdio de Kz 3.000. O teste
  repete os valores de propósito: um preço mudado por engano falha.
- **Dinheiro:** os valores guardam-se em cêntimos de kwanza, em BigInt, com a moeda; um valor que não é um inteiro
  positivo é recusado; todo o texto com preço sai do valor.
- **IVA:** «Valores sem IVA.» em cada bloco com preços; a validação do conteúdo recusa um bloco com preços sem
  nota; no JSON-LD, `valueAddedTaxIncluded: false`.
- **Pedido de orçamento:** o pacote vai com o nome do bloco («Estúdio Mini», «Eventos Premium») e sem o valor. No
  e2e, o pedido de «Eventos Essencial» chega ao backoffice como «Fotografia Profissional · Eventos Essencial».
- **HTML (`tests/ui/packages-view.test.ts`, 4 testes):** os dois blocos com os preços, os extras e as notas; um
  serviço sem preços fica igual, com «A Negociar» três vezes e sem «Kz».
- **Browser, nos três tamanhos (`e2e/site-publico.spec.ts`):** cada pacote com o seu preço; os extras; a taxa de
  urgência; a nota do IVA; nenhum «A Negociar» na fotografia; sem deslocação horizontal; as 6 ofertas no JSON-LD;
  o vídeo continua «A Negociar» e sem «Kz».
- **Só a fotografia tem preços:** os outros três serviços não têm `price`, `morePackages` nem `offers`; o JSON-LD
  continua sem `aggregateRating`, `review` e `priceRange`.
- **Visto à mão:** a secção de pacotes fotografada no browser, em computador e em telemóvel. Preços, extras e
  notas legíveis nos dois.
- **Testes antigos acertados:** `tests/domain/site-content.test.ts` (o conteúdo passa a texto com um conversor de
  BigInt; «sem preços» passou a «preços só na fotografia»); `tests/domain/leads.test.ts` (o botão de cada pacote);
  o e2e do pedido de orçamento (o pacote «Meia Jornada» já não existe).
- **Confirmado pelo responsável a 03/12 («Sim, estão certas»):** o prazo dos eventos (5 dias úteis; expressa em
  48h com custo adicional) e os 50% na reserva. Vêm do site antigo e as imagens não os diziam. Ficaram como
  estavam.
- **Não verificado aqui:** a página em produção e num telemóvel real. Os dados estruturados não foram passados
  pelo validador da Google.
- **Junção com os contactos (PR n.º 14, junto a 02/12 em `2a4bc76`):** quatro conflitos resolvidos à mão, ficando
  os dois lados: os imports de `sections.tsx`, o catálogo de mutações (`contacts.*` e `prices.*`), a pendência
  P-22 seguida da P-23 em `EXECUTION-LOG.md` e a ordem das secções deste documento. Todos os testes da tabela
  acima foram repetidos sobre o conjunto. As mutações da base não foram repetidas: esta entrega não toca na base.
- **Junção com os Termos (PR n.º 16, junto a 03/12 em `d780214`):** dois conflitos de posição, neste documento e
  em `EXECUTION-LOG.md`, resolvidos com as linhas dos dois lados (os Termos primeiro, as pendências P-18, P-19 e
  P-22 como vieram da base). O código juntou-se sozinho. Todos os testes da tabela foram repetidos outra vez sobre
  o conjunto, incluindo o e2e completo.

## Pagamentos por referência, Fase A: permissão, domínio e modelo de dados (03/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

ADR-046 aprovado pelo responsável a 03/12 («Aprovo, começa»). Ramo `feature/pagamentos-fase-a`, em cima de
`origin/rebuild/hetzner` (`b57370d`). Só existe no computador de trabalho: nada foi enviado para o GitHub e nada
correu fora da base local. Esta entrega não liga a nenhum gateway: é a permissão, o domínio, o modelo de dados e a
condição nova do download (D10). A camada de aplicação, o adaptador AppyPay e as páginas vêm a seguir.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 84 ficheiros, 1334 passam, 1 ignorado (o mesmo de antes) |
| Base (`npm run test:db`) | 47 ficheiros, 805 passam, 1 ignorado. A primeira execução completa teve 6 falhas, todas contagens à espera da tabela nova (número de tabelas, de políticas e de colunas de moeda, e a lista de migrações); acertadas, com a razão em comentário |
| Mutações unitárias novas (`payments.*`) | 11/11 apanhadas |
| Mutações da base novas e mexidas | 7/7 novas apanhadas (`download.request-not-a-charge`, `download.cancelled-request-counts` e cinco `payments.sql-*`); as 6 unitárias `download.*`, cujo texto mudou com o novo nome, 6/6 apanhadas. O catálogo tem 228 mutações e todas têm o texto original no sítio (`--check`). As outras não foram repetidas |
| e2e | Não corrido: esta entrega não tem páginas novas. O texto mudado no ecrã do entregável está coberto pelos testes de domínio |
| Etapa `test` da imagem (`docker build --target test .`) | Não corrida: fica para antes do PR |

- **Permissão (`tests/domain/permissions.test.ts`):** `payment:request` existe no `rbac.md` e no `permissions.ts`,
  com «total» para OWNER e Financeiro e comercial e nada para os outros. A matriz passa a 6 × 105 (630 células). O
  teste da união do ADR-040 passou a ter uma lista explícita do que entrou depois (`ADDED_AFTER_ADR_040`), só com
  esta permissão. Nenhum teste foi tirado.
- **Estados do pagamento (`tests/domain/payments.test.ts`, 38 testes no ficheiro):** a tabela tem 15 transições; o
  resto é recusado. Um pagamento falhado, expirado ou cancelado não volta a aberto. Repetir o mesmo estado não muda
  nada e não é erro, para um aviso repetido do gateway ser inofensivo.
- **Verificador único:** só confirma com o estado «success» do gateway, a mesma referência e o mesmo montante que o
  site guardou. Um estado desconhecido não confirma e gera alerta. Montante ou referência diferentes não confirmam
  e geram alerta. Um pagamento fechado que aparece pago no gateway não reabre sozinho: gera alerta. A expiração só
  vale 30 minutos depois da data do gateway.
- **Dinheiro:** a conversão entre cêntimos (BigInt) e o decimal do gateway faz-se por texto, sem vírgula flutuante;
  recusa negativos, mais de duas casas e notação científica.
- **Identificador da cobrança:** «VD» mais 13 caracteres, 15 no total, sem I nem O. Um identificador de outro
  sistema da mesma aplicação do EasyPay (por exemplo «VN…») não é reconhecido como do site.
- **Pedido de pagamento (domínio):** descrição de 3 a 200 caracteres, montante positivo, só AOA; só se cancela um
  pedido por pagar, com motivo de 10 a 500 caracteres; nova referência só sem pagamento em curso nem confirmado;
  dinheiro que entra num pedido cancelado ou já pago gera alerta e fica como crédito do cliente.
- **Base (`tests/db/payment-requests.test.ts`, 29 testes):** estrutura e RLS; o catálogo de permissões da base é
  igual ao do código; cria quem tem a permissão e é a pessoa da sessão; o pedido nasce por pagar; o projecto tem de
  ser do cliente; outra organização não vê nem mexe; cliente, montante, moeda, descrição e código não mudam depois;
  cancelar exige motivo e quem cancelou; «pago» só com um pagamento confirmado do pedido; pago e cancelado são
  finais; o pagamento tem o cliente, o montante e a moeda do pedido e não tem factura; um só pagamento em curso por
  pedido; identificador com 15 caracteres e único; um débito e um crédito por pedido no livro-razão; o movimento
  herda o projecto do pedido; o livro-razão continua só de acrescentar; o papel da aplicação não apaga pedidos.
- **Erro apanhado pelos testes da base:** a regra do cancelamento aceitava motivo vazio (`NULL`), porque uma
  comparação com `NULL` não chumba um `CHECK`. Corrigido na migração antes de sair do ramo, com `IS NOT NULL`
  explícito.
- **Download (D10; `tests/db/downloads.test.ts`, 2 testes novos; `tests/domain/download-policy.test.ts`):** um
  projecto sem factura mas com um pedido de pagamento por pagar fica bloqueado com o valor em dívida; pago o
  pedido, abre sozinho; um pedido cancelado não conta como cobrança. O nome no código passou de
  `hasIssuedInvoice` a `hasRegisteredCharge`, em todas as camadas. O ADR-016 §2.8 e o ADR-019 têm a nota da
  substituição.
- **Migrações:** `20261203090000_pagamentos_enums` e `20261203091000_pedido_pagamento`
  ([025](migrations/025-pedido-pagamento.md)), aplicadas só na base local, pela bateria de testes, numa base nova.
  A 025 só acrescenta: não apaga nem reescreve dados. Antes de correr fora da base local é preciso cópia de
  segurança (pendência P-24).
- **Verificação do servidor:** o `verify.sh` passa a conferir as guardas, os índices e os privilégios da 025. Os
  testes `tests/db/ops-queries.test.ts` correm essas consultas contra uma base nova.
- **Não verificado aqui:** nada contra o gateway verdadeiro nem o de testes (faltam as credenciais de teste); a
  migração sobre uma cópia dos dados de produção; qualquer ecrã novo, que ainda não existe.
- **Visto de passagem, sem mexer:** a regra `Deliverable_release_check` (migração `20261119180000_download_st6`,
  ADR-016) tem a mesma forma que a regra corrigida acima: lida a regra, uma libertação manual com motivo `NULL`
  passaria no `CHECK`. Não foi testado nem alterado; fica para decisão do responsável.

## Pagamentos por referência, Fase A: camada de aplicação e gateway falso (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Terceira entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`. Só
existe no computador de trabalho: nada foi enviado para o GitHub. Esta entrega não tem migrações, não toca na base e
não liga a nenhum gateway verdadeiro: são os casos de uso, as portas e o gateway falso. A implementação da base
(`PaymentsStore` em Prisma), o adaptador AppyPay e as páginas vêm a seguir.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 86 ficheiros, 1398 passaram, 1 saltado (antes: 84 ficheiros, 1334) |
| Mutações novas ou mexidas | 17/17 apanhadas (16 novas e a `payments.expiry-without-grace`, actualizada) |
| Catálogo de mutações (`--check`) | 244/244 com o texto original |
| Base (`npm run test:db`) | Não corrida de novo: esta entrega não muda migrações nem código que fale com a base. O último resultado é o de 03/12 (47 ficheiros, 805 passaram) |
| e2e | Não corrido: não há páginas novas |
| Etapa `test` da imagem (`docker build --target test .`) | Não corrida: fica para antes do PR |

- **O que entrou:** `src/application/billing/ports.ts` (portas `PaymentGateway`, `PaymentsStore`, `PayCodeFactory`,
  `PaymentAlerts`), `payment-requests.ts` (criar, cancelar, outra referência, ver e página pública) e
  `verify-payment.ts` (verificador único, pedido da cobrança e tarefa de reconciliação);
  `src/infra/payments/fake-gateway.ts`; e, no domínio, a regra da cobrança que o gateway não encontra
  (`decideMissingCharge`), a leitura do montante escrito pelo comercial e as regras da página pública.
- **Quem pode (`tests/application/payments.test.ts`, 49 testes):** criar, cancelar e gerar referência só com
  `payment:request` (titular e Financeiro e comercial, ou concessão pontual); ver a lista só com `payment:read` de
  âmbito total. O cliente do portal tem `payment:read` dos seus e não entra na lista do backoffice. Quem não pode é
  recusado antes de se tocar na base e no gateway.
- **Criar:** o pedido, a dívida no livro-razão e o primeiro pagamento ficam guardados antes de se falar com o
  gateway. O gateway recebe o montante guardado e a descrição sem acentos. O link só existe na primeira resposta;
  na base fica o SHA-256 do código. O montante escreve-se em kwanzas («6 500» ou «6.500,50»); o que não se lê com
  certeza é recusado, incluindo «6500.50». O cliente tem de ser da organização e o projecto tem de ser do cliente.
- **Gateway com problemas, sem pagamentos presos:** se o gateway recusa, o pagamento fica falhado e o pedido e a
  dívida ficam (D11). Se não se sabe se a cobrança ficou criada, o pagamento fica iniciado; a verificação encontra a
  cobrança e guarda a referência, ou dá o pagamento por falhado ao fim de 15 minutos sem cobrança. «Nova
  referência» retoma o mesmo pagamento com o mesmo identificador, sem criar outro.
- **Pedido repetido (`Idempotency-Key`):** a mesma chave com os mesmos dados devolve o mesmo pedido, sem segundo
  pedido, segunda dívida nem segunda cobrança, e sem link. A mesma chave com outros dados é recusada. Antes de
  repetir um pedido ao gateway, consulta-se pelo identificador.
- **Verificador único:** o aviso, a página aberta e a tarefa só dizem «verifica este pagamento». O estado só muda
  com o que o gateway responde à consulta. Um aviso forjado não confirma; um aviso repetido não duplica o crédito
  nem o evento; um identificador de outro sistema («VN…») é ignorado sem consulta. Montante diferente, estado
  desconhecido, cobrança de outro identificador e pagamento fechado que aparece pago: nada muda e sai alerta. Uma
  referência de outro montante nunca é guardada nem mostrada.
- **Cancelar:** só um pedido por pagar, com motivo de 10 a 500 caracteres; entra o estorno e a dívida desaparece.
  A referência já dada ao cliente continua a poder ser paga no banco até expirar. Se for paga, o crédito fica
  registado no livro-razão, o pedido continua cancelado e sai o alerta `PAID_AFTER_CANCEL`.
- **Outra referência (D11):** com a referência válida não se gera outra. Com a referência expirada, o pagamento em
  curso é verificado primeiro: se o cliente pagou entretanto, o pedido fica pago e não se gera nada; se não, a
  antiga fecha e entra outra, sem débito novo.
- **Página pública:** só o primeiro nome, a descrição, o montante e os dados para pagar. Um código mal formado nem
  chega à base. Os dados para pagar só aparecem num pedido por pagar com a referência dentro da validade, sem
  tolerância. Limite por endereço IP.
- **Tarefa de reconciliação:** verifica os pagamentos por confirmar; o erro de um não pára os outros; com o gateway
  em baixo pára à terceira falha seguida e não muda nada.
- **Gateway falso (`tests/infra/fake-gateway.test.ts`, 5 testes):** não se constrói com o ambiente de produção;
  usa a entidade «00000», que não existe; dá 24 horas mesmo pedindo 72, como o banco; recusa um identificador
  repetido.
- **Leitura do ADR-046 §3 a confirmar pelo responsável:** o limite de uma consulta ao gateway de 10 em 10 segundos
  por pagamento foi aplicado só ao gatilho público (a página aberta). O aviso do gateway e a tarefa consultam
  sempre. Se o limite valesse também para o aviso, um aviso chegado logo a seguir a uma pergunta da página podia
  ficar sem efeito até à tarefa seguinte (5 minutos), contra o critério de aceite 2.
- **Ponto em aberto para as páginas:** «só o primeiro nome» numa empresa dá a primeira palavra do nome («Grupo»).
  A regra do ADR foi cumprida à letra; a forma de mostrar empresas decide-se com o responsável antes da página.
- **Não verificado aqui:** os casos de uso contra a base real (a implementação Prisma da `PaymentsStore` ainda não
  existe; os testes usam uma base em memória com as mesmas regras da migração 025); nada contra o gateway
  verdadeiro nem o de testes; nenhum ecrã. *(A ligação à base entrou na entrega seguinte, descrita abaixo.)*

## Pagamentos por referência, Fase A: ligação à base (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Quarta entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`. Só
existe no computador de trabalho: nada foi enviado para o GitHub. Traz a migração
[026](migrations/026-pagamentos-consultas.md), **aplicada só na base local dos testes**. Não liga a nenhum gateway
verdadeiro e ainda não tem páginas nem rotas.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 86 ficheiros, 1400 passaram, 1 saltado (antes: 1398). Numa das corridas o teste do seed de demonstração (`tests/tooling/demo-seed.test.ts`) passou do tempo limite com a máquina ocupada pelas mutações; repetido, passou. Não tem relação com esta entrega |
| Base (`npm run test:db`) | 48 ficheiros, 835 passaram, 1 saltado (antes: 47 ficheiros, 805). O saltado é o do ficheiro de vários GB, que só corre a pedido |
| Mutações novas | 10/10 apanhadas (1 unitária e 9 de base) |
| Catálogo de mutações (`--check`) | 254/254 com o texto original |
| e2e | Não corrido: não há páginas novas |
| Etapa `test` da imagem (`docker build --target test .`) | Não corrida: fica para antes do PR |

- **O que entrou:** `src/infra/payments/store.ts` (`PrismaPaymentsStore` e os alertas de dinheiro no AuditLog),
  `src/infra/payments/pay-codes.ts` (código do link com 192 bits; na base fica o SHA-256), a migração 026 e o
  `EXECUTE` das três funções novas em `deploy/postgres/app-privileges.sql`.
- **Os casos de uso contra a base verdadeira (`tests/db/payments-store.test.ts`, 26 testes, numa base só deles):**
  criar grava o pedido, a dívida, o pagamento com a referência e a auditoria, e o código do link não fica em
  nenhuma coluna nem na auditoria. O cliente de outra organização e o projecto de outro cliente não criam nada.
- **Pedido repetido e ao mesmo tempo:** a mesma chave devolve o mesmo pedido, sem link e sem segunda cobrança; com
  outros dados é recusada; a chave é por organização. Três pedidos iguais em paralelo dão um só pedido, uma só
  cobrança e a mesma referência para os três.
- **Confirmar:** pago no banco e verificado, o pagamento fica confirmado com o líquido, entra o crédito, o pedido
  fica pago e saem a auditoria e o evento `PaymentCaptured`, tudo uma só vez, também com cinco verificações em
  paralelo. Outro montante não confirma nada e deixa um alerta crítico na auditoria.
- **Cancelar:** estorno, quem e quando, auditoria com o motivo. Outra organização não encontra o pedido. Um pedido
  pago não se cancela. Pago depois de cancelado: o crédito entra, o pedido fica cancelado e sai o alerta. Cancelar
  e confirmar ao mesmo tempo acaba num dos dois estados coerentes, nunca a meio.
- **Outra referência:** com a antiga expirada, fecha-a e gera outra no mesmo pedido, sem nova dívida. Três pedidos
  de nova referência em paralelo deixam um só pagamento em curso.
- **Consultas sem contexto (migração 026):** sem contexto, o papel da aplicação não lê pedidos nem pagamentos; só
  as três funções. A página pública recebe só o primeiro nome («Ana», de «Ana Paula Domingos») e nada sem o código.
  A tarefa de reconciliação percorre os pagamentos por confirmar das duas organizações, do mais antigo para o mais
  recente.
- **Guarda do estado do pagamento:** a tabela de transições da base é comparada com a do domínio nos 72 pares de
  estados. Um pagamento falhado não passa a pago nem para quem escreve directamente na base.
- **Falha encontrada e corrigida nesta entrega (com teste que falhava antes):** dois pedidos iguais ao mesmo tempo
  (duplo clique) pediam a mesma cobrança, o gateway recusava o identificador repetido ao segundo e a aplicação
  fechava o pagamento como «recusado» com a referência já criada no banco. Agora, perante uma recusa, consulta-se o
  gateway antes de fechar: se a cobrança existe, fica a referência. E um pagamento só se fecha no estado em que
  foi visto, para quem decidiu com dados velhos não mudar nada. O gateway falso passou a tirar a referência do
  identificador da cobrança, porque a base não aceita duas referências iguais e um contador recomeçava a cada
  arranque.
- **Guardar a referência deixa registo** (`payment.reference_attached`, pelo sistema, sem o número da referência),
  para cumprir a regra 16 do CLAUDE.md.
- **`deploy/checks/verify.sh`:** a aplicação executa só as 14 funções previstas (eram 11), as três consultas são
  `SECURITY DEFINER` e fechadas ao público, e a guarda `Payment_request_status` está activa. Sintaxe conferida com
  `bash -n`; as consultas correm em `tests/db/ops-queries.test.ts`. O script não foi corrido contra o servidor.
- **Risco a confirmar com o banco:** `EMISPaymentReference.reference` é única em toda a base (ADR-012). Se o banco
  reutilizar um número de referência depois de expirado, a segunda não se consegue guardar e o pagamento fica
  iniciado até falhar. A confirmar no ambiente de testes do AppyPay antes de produção.
- **Não verificado aqui:** nada contra o gateway verdadeiro nem o de testes; nenhum ecrã nem rota; a migração 026
  fora da base local (precisa de cópia de segurança antes, pendência P-24).

## Pagamentos por referência, Fase A: adaptador da AppyPay (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Quinta entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`. Só
existe no computador de trabalho: nada foi enviado para o GitHub. **Nenhum pedido saiu para a AppyPay**, nem para o
ambiente de testes: o adaptador correu só contra um servidor HTTP falso em `127.0.0.1`, com valores de teste. Não
há credenciais no repositório, não há migração e o adaptador ainda não está ligado à aplicação (falta a escolha
entre o gateway falso e o verdadeiro, que é a entrega seguinte).

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 87 ficheiros, 1454 passaram, 1 saltado (antes: 86 ficheiros, 1400) |
| Base, só os dois ficheiros dos pagamentos (`payments-store` e `payment-requests`) | 2 ficheiros, 55 passaram |
| Base, suite completa | Não corrida nesta entrega: não há migração nem mudança na camada da base |
| Mutações novas | 17/17 apanhadas (14 no adaptador e 3 no domínio) |
| Catálogo de mutações (`--check`) | 271/271 com o texto original |
| e2e | Não corrido: não há páginas novas |
| Etapa `test` da imagem (`docker build --target test .`) | Não corrida: fica para antes do PR |

- **O que entrou:** `src/infra/payments/appypay.ts` (`AppyPayGateway`, o único sítio que conhece a AppyPay, com os
  endereços dos dois ambientes), `src/domain/billing/gateway-date.ts` (datas do gateway) e dois estados novos na
  tradução do domínio: «Cancelled» conta como não pago e «Expired» como referência fora da validade. Antes, os
  dois davam «estado desconhecido» e um alerta a cada verificação.
- **Criar nunca confirma (`tests/infra/appypay.test.ts`, 48 testes):** a resposta de criação diz «Success» quando a
  referência fica criada. O adaptador devolve sempre «por confirmar» e sem montante, diga a resposta o que disser.
  Só a consulta confirma, e só com o montante guardado.
- **Consulta pelo identificador nosso:** só aceita a cobrança com o identificador exacto. Se a lista vier só com
  cobranças de outros, o filtro não foi aplicado e a resposta é «não se sabe», nunca «não existe». Duas cobranças
  diferentes com o mesmo identificador também são «não se sabe». Um 404 só quer dizer «não existe» quando vem com
  a estrutura do gateway.
- **Token:** pedido em formulário, guardado em memória e renovado um minuto antes de acabar; três chamadas ao mesmo
  tempo fazem um só pedido de token; um 401 da API deita o token fora e repete uma vez; sem `expires_in` legível o
  token vale quatro minutos, e nunca mais de uma hora. Uma falha a pedir o token não fica em cache.
- **Tempos limite e erros:** criar não se repete. Tempo limite, rede, 202, 408, 429, 5xx e corpo que não se lê
  ficam «por confirmar», e a aplicação consulta. Uma recusa do gateway traz o código dele, sem texto livre. As
  leituras repetem-se uma vez. O adaptador nunca lança por falha do gateway.
- **Dinheiro sem vírgula flutuante:** o montante sai escrito do texto («6500.00») e lê-se pelo mesmo conversor do
  domínio. Um montante que não se lê com certeza fica sem montante, e sem montante não há confirmação.
- **Datas:** o gateway escreve as datas sem fuso. Lêem-se como UTC: se a hora for a de Luanda, a validade guardada
  fica uma hora depois da verdadeira, e o site nunca fecha uma referência que ainda se pode pagar. O reverso é o
  cliente poder ver um prazo uma hora mais largo do que o do banco. A confirmar no ambiente de testes.
- **Segredos fora dos registos:** o registo leva só a operação, o desfecho, o estado HTTP e um código curto. O
  teste percorre recusas, erros e o gateway em baixo e confirma que nem o registo, nem o objecto (`JSON.stringify`
  e `inspect`), nem os erros de configuração mostram o segredo, o identificador de cliente, a chave da aplicação,
  o token ou o endereço. Fora da máquina local só se aceita HTTPS, e não se seguem redireccionamentos.
- **Os casos de uso com o adaptador verdadeiro e o servidor falso (6 testes):** pedido, referência, pagamento e
  confirmação com o crédito lançado uma só vez; pago com outro montante não confirma e alerta; a resposta de
  criação perde-se e a verificação encontra a referência, sem segunda cobrança; o gateway em baixo não deixa o
  pagamento preso (falha depois da tolerância e o pedido aceita outra referência); a recusa fecha logo o
  pagamento; «Expired» no gateway só fecha depois da validade guardada e da tolerância.
- **Riscos a confirmar no ambiente de testes do gateway, antes de produção:** (1) o exemplo da documentação mostra
  «SUCCESS» na consulta de uma referência; se a consulta disser «Success» antes de o cliente pagar, o adaptador
  confirmava pagamentos por pagar e **tem de mudar antes de se ligar**; (2) o fuso das datas; (3) se o banco
  aceita a validade de 72 horas (`requestDueDate` desliga o pedido, se recusar); (4) se a procura pelo
  identificador filtra mesmo; (5) o endereço de token do ambiente de testes, que é diferente do de produção.
- **Por tratar:** a comissão do gateway (`applicationFeeAmount`) ainda não passa pelo porto nem entra no
  livro-razão; a escolha do gateway por configuração, o aviso (webhook), as páginas e a tarefa de reconciliação.
- **Não verificado aqui:** nada contra o gateway verdadeiro nem o de testes; nenhum ecrã nem rota.

## Pagamentos por referência, Fase A: escolha do gateway e `configure-payments.sh` (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Sexta entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`. Só
existe no computador de trabalho: nada foi enviado para o GitHub. **Nenhum pedido saiu para a AppyPay nem para o
servidor.** Não há credenciais no repositório nem migração. Ainda não há páginas nem rotas: a escolha do gateway
está pronta, mas nada a usa por enquanto.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 89 ficheiros, 1487 passaram, 1 saltado (antes: 87 ficheiros, 1454) |
| Base, só `tests/db/ops-queries.test.ts` (lê o `verify.sh`) | 65 passaram |
| Base, suite completa | Não corrida nesta entrega: não há migração nem mudança na camada da base |
| Mutações novas | 17/17 apanhadas (10 na configuração e na composição, 7 nos scripts) |
| Catálogo de mutações (`--check`) | 288/288 com o texto original |
| `bash -n` nos scripts mexidos | OK (`configure-payments.sh`, `lib/appypay-token.sh`, `deploy.sh`, `setup-secrets.sh`, `checks/verify.sh`) |
| `configure-payments.sh`, `setup-secrets.sh`, `deploy.sh` e `verify.sh` no servidor | **Não corridos.** Só o pedido de token do script correu, contra o servidor falso |
| e2e | Não corrido: não há páginas novas |
| Etapa `test` da imagem (`docker build --target test .`) | Não corrida: fica para antes do PR |

- **O que entrou:** `PAYMENTS_GATEWAY` e os quatro valores `APPYPAY_*` em `src/infra/config/env.ts` (os quatro são
  segredos: em produção só por ficheiro), `src/infra/payments/container.ts` (a composição e a escolha do gateway),
  `deploy/configure-payments.sh` (`set`, `check`, `status`, `off`), `deploy/lib/appypay-token.sh` (o pedido de
  token do script) e os quatro ficheiros novos no Compose, no `setup-secrets.sh`, no `deploy.sh` e no `verify.sh`.
- **Decisão tomada nesta entrega, que o responsável pode mudar:** em produção só corre a AppyPay verdadeira, e a
  AppyPay verdadeira só corre em produção. O gateway falso e o ambiente de testes são recusados no servidor, para
  dinheiro de teste nunca pagar uma dívida verdadeira. Por isso o roteiro no ambiente de testes do gateway corre
  fora do servidor. O aviso (webhook) do ambiente de testes não chega a uma máquina local: lá, a confirmação
  faz-se pela página aberta e pela tarefa, que não dependem do aviso.
- **Configuração (`tests/infra/payments-config.test.ts`, 14 testes):** sem `PAYMENTS_GATEWAY` os pagamentos ficam
  desligados e a aplicação arranca. Os quatro valores vão juntos e com o gateway: um em falta, valores sem gateway
  ou gateway sem valores não arrancam. Fora do formato não arranca, e a mensagem nunca tem o valor.
- **Escolha do gateway:** desligado devolve «não há gateway», nunca um gateway falso por omissão. «appypay-test»
  fala com o endereço de token, a API e o `resource` de testes; «appypay» com os de produção. As duas recusas
  (testes em produção, verdadeira fora de produção) estão na validação do arranque e outra vez na composição.
- **Servidor (`tests/tooling/payments-config.test.ts`, 19 testes):** só a app e o `auth-tools` (sem Internet)
  montam os quatro ficheiros; o `deploy.sh` exige-os e recusa valores da AppyPay no `app.env`; o `verify.sh`
  confere donos e modos, o que a app monta, que nenhum valor está no ambiente dos contentores e que os valores e
  o gateway vão juntos.
- **`configure-payments.sh`:** lê os quatro valores sem os mostrar; nenhum vai na linha de comando de um programa
  (o `curl` lê o identificador e o segredo de ficheiros só do dono, apagados ao sair); confere as credenciais
  antes de mexer nos ficheiros e na app; grava os quatro e liga o gateway de uma vez; repõe tudo se a app não
  arrancar; liga só a produção, com o endereço de token e o `resource` iguais aos do código.
- **O pedido de token do script contra o servidor falso (5 testes, com `bash`, `curl` e `python3` verdadeiros):**
  credenciais certas dão «aceite», também com aspas, espaços, «&» e barras no segredo; segredo errado dá
  «recusado» só com o código (`AADSTS7000215`); sem resposta ou sem token dá «não se sabe»; nunca imprime o
  token, o segredo, o identificador nem a descrição do erro, e não deixa a resposta em disco.
- **A fazer no servidor antes do próximo deploy deste ramo:** `sudo deploy/setup-secrets.sh install`, para criar
  os quatro ficheiros vazios. Sem eles o `deploy.sh` pára antes de construir, com a mensagem a dizer o que falta.
  O `install` nunca substitui um ficheiro que já existe.
- **Limite conhecido:** a chave da aplicação de referências e o valor do cabeçalho do aviso não se conseguem
  conferir sem criar uma cobrança. Um engano neles só aparece no primeiro pagamento ou no primeiro aviso.
- **Não verificado aqui:** os scripts no servidor; nada contra a AppyPay; nenhum ecrã nem rota.

## Pagamentos por referência, Fase A: aviso do gateway e tarefa de reconciliação (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Sétima entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`, só
no computador de trabalho. **Nenhum pedido saiu para a AppyPay nem para o servidor.** Sem credenciais no
repositório e sem migração (a tabela `PaymentProviderEvent` já existia, com RLS).

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 91 ficheiros, 1533 passaram, 1 saltado (antes: 89 ficheiros, 1487) |
| Base: `payments-store`, `payment-requests`, `ops-queries` | 130 passaram (`payments-store`: 36, antes 23) |
| Base, suite completa | Não corrida nesta entrega |
| Mutações novas | 28/28 apanhadas (11 no aviso, 3 na base, 2 na rota, 4 na configuração da tarefa, 5 na tarefa e no cron, 3 no script de configuração) |
| Catálogo de mutações (`--check`) | 316/316 com o texto original |
| `bash -n` nos scripts mexidos | OK (`payments-reconcile.sh`, `configure-payments.sh`, `system/apply.sh`, `checks/verify.sh`, `monitor.sh`) |
| Rota no servidor de desenvolvimento | Não vista: a porta 3000 estava ocupada por outro projecto. A rota está coberta pelos testes do caso de uso e pelos estáticos da rota |
| Scripts no servidor, e2e, `docker build --target test .` | **Não corridos** |

- **Aviso do gateway** (`src/application/billing/receive-gateway-notice.ts`, rota
  `POST /api/payments/appypay/webhook`): limite por endereço (120 por minuto) → cabeçalho `X-Webhook-Secret`
  comparado em tempo constante (resumos SHA-256, `timingSafeEqual`) → corpo até 16 KB (em bytes) → forma (Zod,
  `merchantTransactionId`) → identificador do site? → pagamento conhecido? → guardar → verificar. Sem o cabeçalho
  certo responde 401 sem ler o corpo nem guardar nada; com os pagamentos desligados, 401 a tudo. Depois de
  aceite responde sempre 200. **O corpo nunca decide nada:** um aviso «Success» sem o gateway confirmar não muda
  o pagamento; um «Failed» com o gateway a confirmar dá confirmado (17 testes em `tests/application`).
- **Registo dos avisos** (`src/infra/payments/notices.ts`): na organização do pagamento, com o corpo como JSON, o
  endereço, o desfecho e o número de chegadas; identificador = SHA-256 do corpo. Um aviso igual não cria segunda
  linha (`ON CONFLICT DO NOTHING`); já tratado não volta a consultar o gateway; por tratar (gateway em baixo)
  volta a verificar. `signatureValid` fica `false`: a AppyPay não assina. Na base verdadeira: três avisos iguais
  ao mesmo tempo dão uma linha e um crédito; outra organização e o contexto vazio não vêem a linha (RLS).
- **Desvio ao texto da proposta:** identificadores de outro sistema e pagamentos desconhecidos não ficam
  guardados. A RLS não deixa associar mais tarde uma linha sem organização, e guardá-los seria aceitar escrita de
  quem só tem o cabeçalho. Ficam numa linha de registo (`payment.notice`) sem o corpo.
- **Um alerta por pagamento e por tipo** (`AuditPaymentAlerts`): a tarefa volta ao mesmo pagamento de 5 em 5
  minutos e não enche a auditoria de linhas iguais. Provado na base e com a tarefa a correr como processo.
- **Tarefa de reconciliação** (`scripts/ops/payments-reconcile.ts`, `deploy/payments-reconcile.sh`, serviço
  `payments-tools`, cron `*/5`): só a base e os três valores da consulta (não o do aviso); sem
  `PAYMENTS_GATEWAY=appypay` sai logo; `flock` contra sobreposição; 4 minutos no máximo; gateway em baixo não
  escreve a data, e o `monitor.sh` dá `CRITICO` aos 20 minutos. Corrida como processo contra a base: desligada
  sai 3; configuração incompleta sai 2 só com nomes; com o gateway falso percorre os pendentes, imprime só
  contagens e não repete alertas.
- **Correcção à etapa 6:** a proposta aprovada diz que o script gera o valor do cabeçalho do aviso e o mostra
  uma vez. O `configure-payments.sh` da etapa 6 pedia-o ao responsável. Agora o `set` pede só três valores, gera
  o quarto na primeira vez (só com a saída num terminal), mostra-o uma vez com o nome do cabeçalho e o endereço
  depois de a app arrancar, e mantém-no num `set` posterior. Novo `rotate-webhook` para o trocar.
- **`verify.sh`:** cron com 6 tarefas; `payments-tools` só com os seus segredos; o aviso sem cabeçalho dá 401;
  com os pagamentos ligados, última verificação há menos de 15 minutos.
- **Não verificado aqui:** nada contra a AppyPay (o formato real do aviso e se o portal manda mesmo o cabeçalho
  fixo); os scripts no servidor; o Nginx à frente da rota (usa o `limit_req` geral de `location /`).

## Pagamentos por referência, Fase A: páginas (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Oitava entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`, só
no computador de trabalho. **Nenhum pedido saiu para a AppyPay nem para o servidor.** Sem migração e sem
credenciais.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 94 ficheiros, 1565 passaram, 1 saltado (antes: 91 ficheiros, 1533) |
| Base: `payments-store`, `payment-requests`, `portal-data`, `portal-writes`, `portal-team-events` | 103 passaram (`payments-store`: 38, antes 36) |
| Base, suite completa | Não corrida nesta entrega |
| e2e `pagamentos.spec.ts` (`E2E_PORT=3241`, pilha descartável, gateway falso) | 4 passaram (sessão, computador, tablet, telemóvel) |
| e2e completo | Não corrido nesta entrega |
| Mutações novas | 16/16 apanhadas (13 unitárias, 3 na base) |
| Catálogo de mutações (`--check`) | 332/332 com o texto original |
| `docker build --target test .` | OK, 93 ficheiros na imagem. **Falhava antes desta entrega** (ver abaixo) |
| `next build` (produção) | OK, com as 5 rotas novas. Um aviso antigo de `src/instrumentation.ts` (Edge), sem relação |
| `bash -n deploy/checks/verify.sh` | OK |

- **Página pública** (`src/app/pagar/[codigo]/`): fora do layout do site (sem medição de visitas), `noindex`,
  `Referrer-Policy: no-referrer`, `/pagar` no `robots.txt`. Mostra o primeiro nome, quem recebe com o NIF (D5), a
  descrição, o montante e, só por pagar com a referência válida, a entidade, a referência e a validade. Um código
  desconhecido, mal formado ou com os pagamentos desligados dá o mesmo 404. No browser: a página pergunta o estado
  e recebe `{"state":"open","referenceState":"active"}`; cancelado o pedido, passa a «Cancelado» sem dados para
  pagar; sem deslocação horizontal a 412 px.
- **Rota do estado** (`GET /api/pagar/<código>/estado`): só os dois estados; `no-store` e `noindex`; 429 com
  `Retry-After`; erro inesperado 503, e o registo leva só o nome do erro (provado: o código não aparece). A página
  pergunta de 5 em 5 segundos só com o separador visível, logo que volta a ficar visível, pára quando fica pago ou
  cancelado e ao fim de 15 minutos sem mudanças.
- **Registos do Nginx:** o código do link vai no caminho; o registo passa a levar `/pagar/-` e
  `/api/pagar/-/estado`. Testado sobre o modelo; o Nginx verdadeiro não correu aqui.
- **Backoffice** (`/admin/pagamentos`): lista com filtro por estado, novo pedido em dois passos com a chave de
  idempotência gerada pelo servidor, resultado com a entidade, a referência, o link (uma vez) e «Copiar mensagem»,
  ficha com os pagamentos do pedido, referência nova e cancelar com motivo. «Pagamentos» no menu só para o titular
  e o Financeiro e comercial (teste por papel). Novo caso de uso `newRequestTargets` (clientes activos da
  organização e projectos não cancelados do cliente escolhido; outro cliente não abre projectos), provado na base.
- **Área do Cliente:** `listPortalPayments` com `payment:read` (âmbito «own»); a store põe a organização e o
  cliente no `where`; os cancelados não aparecem; a referência só vai com a validade dentro. Na base: o pedido de
  outro cliente, o cancelado e o de outra organização não aparecem; o contexto de outra organização é recusado pela
  base. Em «Facturas» e no projecto e nos entregáveis aparece o que falta pagar.
- **Encontrado e corrigido:** com `loading.tsx`, o Next enviava a página com HTTP 200 antes de saber que o código
  não existia (visto no e2e). Retirado; a página volta a dar 404.
- **Encontrado e corrigido, das etapas 5 a 7:** a imagem de testes do Docker exclui `tests/support`, e os testes
  unitários dos pagamentos importam `payments-memory.ts` e `appypay-server.ts` dessa pasta. O `typecheck` da imagem
  falhava. As duas excepções entram no `.dockerignore`; a imagem passa.
- **Não verificado aqui:** a Área do Cliente no browser (sem e2e próprio; coberta por testes da store na base e do
  componente); «pagar com o gateway falso e ver Pago» no browser (o gateway falso vive na memória da aplicação e
  não há forma de o mandar pagar de fora); o Nginx verdadeiro; nada contra a AppyPay.

## Pagamentos por referência, Fase A: comissão, comprovativo e «Pago» (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Nona entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`, só
no computador de trabalho. **Nenhum pedido saiu para a AppyPay, para o Resend nem para o servidor.** Migração
[027](migrations/027-pagamentos-comissao-comprovativo.md) aplicada só nas bases descartáveis dos testes.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários (`npm test`) | 98 ficheiros, 1591 passaram, 1 saltado (antes: 94 ficheiros, 1565) |
| Base, suite completa (`npm run test:db`) | 48 ficheiros, 856 passaram, 1 saltado (`payments-store`: 45, antes 38) |
| e2e `pagamentos.spec.ts` (`E2E_PORT=3241`, gateway falso) | 7 passaram (sessão e os dois testes em computador, tablet e telemóvel) |
| e2e completo (`E2E_PORT=3241`) | 135 passaram, 4 saltados (os dois testes do site que só correm num dispositivo), 20,3 min |
| Mutações novas | 20/20 apanhadas (14 unitárias, 6 na base); duas antigas actualizadas ao texto novo e apanhadas |
| Catálogo de mutações (`--check`) | 352/352 com o texto original |
| `docker build --target test .` | OK (na imagem: 97 ficheiros, 1581 passaram, 11 saltados) |
| `next build` (produção) | OK, com a rota de controlo (que responde 404 em produção). O aviso antigo de `src/instrumentation.ts` (Edge), sem relação |
| `bash -n deploy/checks/verify.sh` | OK |

- **Comissão** (§5): a consulta ao gateway traz a comissão (`applicationFeeAmount` na AppyPay). Fica no pagamento
  (`feeMinor`, `netMinor`) e entra no livro-razão como `FEE_CHARGED`, um débito sem projecto: o saldo do projecto,
  que decide o download, não muda (provado na base: saldo zero depois de pago com comissão). Sem comissão na
  resposta não há lançamento. Uma comissão negativa ou maior do que o pagamento não entra, dá o alerta
  `FEE_OUT_OF_RANGE` uma só vez, e o pagamento confirma-se na mesma. Na base, a CHECK, o índice e a guarda recusam
  uma comissão com projecto, uma segunda comissão, uma diferente da do pagamento, uma a crédito e uma sem
  pagamento; o estorno de uma comissão também fica sem projecto.
- **Aviso ao Financeiro** (D6): «Pago, por facturar: cliente · montante», sem autor, aos membros activos com o
  papel Financeiro e comercial; sem nenhum, aos titulares. Uma só vez, mesmo com verificações repetidas. Num
  pedido já cancelado ou pago, o aviso pede para rever e tratar do reembolso manual.
- **Comprovativo** (D6): entra na fila (`NotificationEvent`) na mesma transacção da confirmação, um por pagamento,
  para o e-mail do cliente. A tarefa de 5 em 5 minutos envia-o pelo Resend: quem recebe (com o NIF), o quê, quanto,
  quando (hora de Luanda), a entidade e a referência, e «Não é uma factura». O HTML escapa o que vem da base.
  Cinco tentativas e depois alerta crítico na auditoria; um endereço sem forma de e-mail fica suprimido; sem
  e-mail configurado nada se reserva e a tarefa diz quantos esperam e sai com 1. A função `app_queued_emails` só
  devolve o identificador e a organização; cada comprovativo lê-se dentro da sua organização (RLS provada).
- **e2e de «Pago»**: o titular cria o pedido com projecto; o cliente vê «Por pagar», o montante e a referência em
  «Facturas» e o aviso no projecto; o pagador abre o link; o teste manda pagar o gateway falso com comissão; a
  página passa a «Pago» sozinha; o backoffice e a Área do Cliente mostram «Pago» e o aviso do projecto sai; na base,
  a comissão sem projecto, o aviso ao Financeiro e o comprovativo na fila. Capturas vistas a 412 px.
- **Rota de controlo do gateway falso** (`POST /api/dev/gateway-falso/pagar`): só para o e2e. Em produção responde
  404 antes de ler o pedido (teste unitário, mutação e `verify.sh`); com a AppyPay também 404. Não muda a base: a
  confirmação continua a ser do verificador, que consulta o gateway.
- **Encontrado e corrigido:** o Next carrega o módulo do gateway falso mais do que uma vez, e o `instanceof`
  falhava entre cópias; o gateway passa a ser um por processo (`globalThis`) com uma marca `Symbol.for`.
- **Não verificado aqui:** o significado de `applicationFeeAmount` (se é a comissão cobrada à Versão Digital, e
  em que unidade) e o resto da linha 6 do §12 da proposta, no ambiente de testes do gateway; o envio real pelo
  Resend (testado com um envio falso); nada contra a AppyPay. O e2e do download ficou na entrega seguinte.

## Pagamentos por referência, Fase A: download depois de pago e revisão do ramo (04/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md))

Décima entrega da Fase A, aprovada pelo responsável a 04/12 («Sim, avança»). Ramo `feature/pagamentos-fase-a`, só
no computador de trabalho. Sem migração e sem credenciais.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit`, `eslint src tests scripts e2e --max-warnings=0` | OK |
| Unitários com cobertura (`npm test -- --coverage`, como no CI) | 98 ficheiros, 1591 passaram; limiares cumpridos |
| Base com cobertura (`npm run test:db -- --coverage`, como no CI) | 48 ficheiros, 856 passaram, 1 saltado; limiar da aplicação (80 %) cumprido |
| e2e `pagamentos.spec.ts` e `portal-cliente.spec.ts` | 25 passaram (o teste novo nos três tamanhos) |
| Detector de migrações destrutivas (`migration-guard-test.sh`) | 20 PASS, 0 FAIL |
| Auditoria de dependências (`audit-gate.ts`) | Falha neste ramo com o aviso alto GHSA-m6qr-m48x-3xhh do `cross-spawn`; a excepção até 08/12 já está no `rebuild/hetzner` (PR n.º 20) e entra quando o ramo o receber |
| `gitleaks` | Não instalado neste computador; corre no CI. O `.env.example` só ganhou nomes e comentários |

- **e2e do download (D10):** entregável protegido e publicado num projecto da empresa do cliente. Sem cobrança
  nenhuma (saldo 0), `/cliente/ficheiros/<id>` dá 402 com a página «Pagamento em falta». Com o pedido criado e por
  pagar, continua 402, e o entregável mostra o que falta pagar com a entidade e a referência. Pago pelo gateway
  falso, o download dá 302 (`no-store`) sem a equipa libertar nada (`releasedAt` fica vazio), e o aviso sai. No
  registo de acessos: duas recusas e um download, por esta ordem.
- **Corrigido:** a página do 402 dizia «quando as facturas do projecto estiverem pagas», o que deixou de ser a
  regra desde a D10 (um pedido de pagamento também é cobrança). Passa a «quando o pagamento do projecto estiver
  confirmado. Veja o que falta pagar em Facturas.» O e2e novo falhava com o texto antigo.
- **Visto e corrigido a seguir, a pedido do responsável («Sim, corrige»):** com o projecto por pagar, o cartão do
  entregável protegido dizia «Disponível» e mostrava «Descarregar»; o clique levava à página do 402. A regra do
  fecho de caixa passou a uma função do domínio (`awaitingPayment`), usada pelo download e pelo store do portal,
  que entrega ao cartão só o resultado (o saldo não sai da base). Por pagar, o cartão diz «A aguardar pagamento» e
  mostra «Depois de pago», que leva a «Facturas»; pago, volta a «Disponível» e «Descarregar». Um teste percorre
  todas as combinações e prova que o cartão e o download dizem o mesmo. Unitários: 99 ficheiros, 1596 passaram;
  base completa: 48 ficheiros, 857 passaram; e2e dos pagamentos e da Área do Cliente: 25 passaram; mutações: 3 novas e 2 antigas
  actualizadas à função nova, todas apanhadas; catálogo 355/355.
- **O ramo e a base:** o `rebuild/hetzner` remoto avançou (até d835b89). Juntá-lo ao ramo dá um conflito, só no
  `EXECUTION-LOG.md`. Não foi juntado.


## Convite por e-mail ao criar o cliente (04/12, [ADR-047](adr/ADR-047-convite-ao-criar-cliente.md), aprovado a 04/12)

Pedido do responsável a 04/12; proposta em `docs/roadmap/convite-ao-criar-cliente-proposta.md`, aprovada no mesmo
dia («Aprovo, avançar», D1 a D4 como recomendado). Ramo `feature/convite-ao-criar-cliente`, a partir de
`rebuild/hetzner` em `d835b89`. Sem migração, sem dependência nova, sem segredo. Só local: sem PR nem deploy.

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | OK |
| `npm run lint` (`eslint . --max-warnings=0`) | OK |
| Unitários (`npm test`) | 83 ficheiros, 1311 passam, 1 ignorado (o mesmo de antes) |
| Base (`npm run test:db`) | 46 ficheiros, 772 passam, 1 ignorado |
| Mutações unitárias (`node scripts/qa/mutate.ts --kind unit`) | 160/160 apanhadas, 3 delas novas |
| e2e completo (`npm run test:e2e`) | 136 testes: 132 passam, 4 ignorados (os que só correm noutro tamanho de ecrã), 0 falham |
| `next build` | OK |

- **O link do e-mail (`tests/domain/clients.test.ts`):** o botão leva `…/cliente/entrar?separador=convite#codigo=XXXX-XXXX-XXXX`.
  O caminho e a query, que são a parte que chega ao servidor, ficam iguais aos de antes. Um código inválido não
  gera link. A mensagem do WhatsApp continua sem `#codigo=` (D3). A leitura do fragmento aceita o código com ou
  sem hífenes e recusa o resto. A página tira o fragmento da barra antes de devolver o código, também quando o
  código é inválido; sem `#codigo=`, não mexe no endereço.
- **O e-mail (`tests/infra/client-invitation-email.test.ts`):** o botão «Activar o meu acesso» leva o código no
  fragmento; nenhum link leva o código antes do «#». Por baixo vão o código em destaque e o link sem o código,
  para quem o escreve noutro aparelho. Sem termos técnicos.
- **Criar e convidar (`tests/application/clients.test.ts`, 6 testes novos):**
  - Com a caixa: o cliente, o convite para o e-mail do cliente e o e-mail com o link.
  - Sem a caixa: só o cliente, como antes.
  - E-mail a falhar: o cliente e o convite ficam e o código volta para o ecrã.
  - Quem tem `client:create` sem `client:update` total: o cliente é criado e o convite é recusado.
  - E-mail que já tem conta: o cliente fica e o convite diz porquê.
  - Dados errados: nem cliente nem convite.
- **Base real (`tests/db/client-invitations.test.ts`, 2 testes novos):**
  - O cliente, o convite (com o código só em hash) e os dois `AuditLog` (`client.created` e
    `client.portal_invite_created`).
  - O código em claro não aparece em `Client`, `ClientInvitation` nem `AuditLog`.
  - O e-mail sai com o link com o fragmento e com o link manual.
  - Com o envio a falhar, o cliente e o convite em aberto ficam.
- **Browser, nos três tamanhos (`e2e/clientes.spec.ts`):**
  - A caixa vem marcada e a frase por baixo diz para onde vai o convite.
  - Ao criar, o código aparece uma vez. No e2e o envio de e-mails não está configurado, como em qualquer
    ambiente sem Resend.
  - A ficha mostra o convite «À espera de activação». O endereço da equipa não leva o e-mail.
  - Uma pessoa sem sessão abre o link com um código errado no fragmento: vê o erro e o fragmento sai da barra.
  - Abre depois o link com o código certo: aparece «Código validado» com a empresa, sem escrever nada, e a barra
    fica em `/cliente/entrar?separador=convite`.
  - Activa e entra no portal; o convite passa a «Activado».
  - Nenhum pedido do browser leva o código no endereço nem no `Referer`; vai só no corpo da validação, como
    quando se escreve.
  - O teste de antes (criar sem convite e convidar na ficha, código escrito à mão) passa com a caixa desmarcada.
- **Falha apanhada pelo e2e e corrigida (`806f676`):** com a página já aberta, um link novo só muda o fragmento e
  o browser não recarrega; o código não era lido. A página passa a ler também em cada `hashchange`.
- **Mutações novas:**
  - `clients.fragment-not-query`: o código passa do fragmento para a query.
  - `clients.fragment-erased`: a página deixa de tirar o código da barra.
  - `clients.create-invite-only-when-checked`: convida sem a caixa marcada.
  - **Sem mutação própria, a mutação «a caixa ignora a permissão» da proposta:** a permissão é verificada duas vezes
    (`inviteClientContact` e `requirePermission` no `createClientInvitation`), por isso tirar uma só é uma mutação
    equivalente (sobreviveu). Fica coberta pelo teste «quem cria mas não pode convidar».
- **Não verificado aqui:**
  - O e-mail real pelo Resend: o envio no e2e não está configurado, por isso o botão não foi aberto a partir de
    uma caixa de correio. O link foi construído no teste com o código do ecrã, tal como o e-mail o constrói.
  - O registo de acessos do Nginx: o e2e não passa pelo Nginx. A prova é a lista de pedidos do browser.
  - Filtros de correio que abrem os links antes da pessoa: não foram testados. Abrir o link não gasta o convite,
    porque só «Activar e entrar» o gasta, e isso está coberto.
  - A CI no GitHub (6/6): não corre sem PR.

## Deploy de `3783330` em produção (05/12): pagamentos desligados e convites

Corrido pelo responsável no servidor, com as saídas lidas em conjunto, pelas instruções de
[`release/pagamentos-fase-a-deploy.md`](release/pagamentos-fase-a-deploy.md). Entraram os PRs n.º 21, 22
(ADR-046), 24 (excepção do `cross-spawn`) e 25 (ADR-047), sobre `933e539`.

- **CI de `3783330`:** 6/6 na segunda tentativa dos testes no browser (corrida 47445849325). Na primeira,
  `e2e/pagamentos.spec.ts:181` (tablet) falhou com `read ECONNRESET` num pedido ao gateway falso. Passou nos PRs
  n.º 22, 23 e 24. A hipótese de o Playwright reaproveitar uma ligação fechada foi afastada: num servidor local
  que fecha as ligações paradas, abriu uma ligação nova em cada um de 120 pedidos, sem erros. A causa fica por
  saber; desde o PR n.º 26 o artefacto do CI traz o `.playwright/app.log` numa próxima falha. *(Corrigido a
  07/12: a hipótese estava certa e a prova falhou por não esperar os 6 s; ver o deploy de `58dc192`.)*
- **Antes do deploy:** `DEPLOY_BRANCH=rebuild/hetzner`; cópia manual
  `versaostudio-20261205T121513Z-manual.dump` com saída 0 (local, e cifrada no R2 com o SHA-256 confirmado).
- **Regra D10:** 2 entregáveis protegidos e não libertados em produção. A regra em `933e539` já pedia projecto
  pago **e** factura emitida; a nova aceita também um pedido de pagamento não cancelado. Com os pagamentos
  desligados não há pedidos, por isso o resultado para estes dois é o mesmo. Muda só o cartão, que deixa de
  dizer «Disponível» quando o download está fechado.
- **Ficheiros da AppyPay:** o `setup-secrets.sh install` de `3783330` criou os 4 `appypay_*` vazios
  (`root:1000 440`) e manteve os outros 11, incluindo o `better_auth_secret`.
- **Deploy:** `deploy/deploy.sh 3783330`, com as migrações 025 a 027, e depois o segundo deploy com o
  `current_tag`, como o `deploy.sh` antigo pede. A app ficou na imagem `versaostudio-app:37833308a653`,
  `healthy`; Nginx e verificador recriados; Postgres e Redis só com as portas internas.
- **`verify.sh`:** **214 PASS, 1 FAIL**. A falha é «cache de build até 5 GB»: `docker system df` dá 5,144 GB de
  cache, dos quais 3,028 GB recuperáveis. Não é da aplicação. O corte do `deploy.sh`
  (`docker builder prune --keep-storage 3GB`) não reduz nada no Docker 29.10.1 com o buildx 0.39.1, e à mão
  `--max-used-space 3GB`, com e sem `--all`, também libertou 0 B. Por investigar fora de produção (P-25).
- **ADR-047 visto de fora (05/12, pela sessão do ADR-047, sem acesso ao servidor):** `/cliente/entrar?separador=convite`
  com um código fictício no fragmento (`#codigo=…`) mostrou «Este código de convite é inválido…», com o campo
  preenchido, e a barra ficou sem o fragmento. Uma só tentativa, dentro do limite de 10 por hora por endereço.
- **Não verificado aqui:** as páginas no browser em produção com sessão (`/admin/pagamentos` com «Pagamentos
  desligados», a Área do Cliente, a caixa do convite em «Novo cliente») e o resto do roteiro do ADR-047 em produção.

## Deploy de `58dc192` em produção (07/12): espera das transacções e cache de build

Corrido pelo responsável no servidor, pelos passos dados na sessão (os mesmos de
[`release/pagamentos-fase-a-deploy.md`](release/pagamentos-fase-a-deploy.md), sem migrações nem segredos novos).
Sobre `3783330` entraram os PRs n.º 26 (registo da app no artefacto do e2e), 27 (roteiro do ADR-047), 28 (cache
de build, P-25), 23 (documentos do deploy de 05/12), 18 (espera de 10 s por uma transacção), 29 (ECONNRESET no
e2e) e 30 (renovação das excepções do `cross-spawn` até 14/12). Do código da aplicação muda só
`src/infra/db/prisma.ts` (PR n.º 18).

- **CI de `58dc192`:** 6/6 (corrida 47816721065). Na primeira tentativa, «Testes da base de dados» foi cancelado
  ao fim dos 20 minutos sem passos nem registo guardado pelo GitHub; repetido só esse job, passou em 5 minutos.
  O código de `58dc192` é igual ao de `037d3ae` (PR n.º 30), que passou 6/6.
- **ECONNRESET no e2e (`e2e/pagamentos.spec.ts:181`):** causa encontrada com o trace e o `app.log` da corrida
  47646943910 (tentativa 2, telemóvel). O segundo POST ao gateway falso saiu 5 999 ms depois do primeiro, pela
  mesma ligação, e o Node fecha uma ligação parada aos 6 003 ms (5 s de keep-alive mais 1 s de folga; medido à
  parte). O `next dev` não aceita `--keepAliveTimeout`. Corrigido no teste (PR n.º 29): os dois POST pedem
  `Connection: close`; com o contexto do Playwright, 3 POST abrem 1 ligação sem o cabeçalho e 3 com ele. A prova
  de 05/12 com 120 pedidos não esperava os 6 s, por isso não apanhou a corrida.
- **Antes do deploy:** `current_tag` `37833308a653`; `DEPLOY_BRANCH=rebuild/hetzner`; cópia manual
  `versaostudio-20261207T175824Z-manual.dump` (756 KB) com saída 0, local e cifrada no R2 com o SHA-256
  confirmado.
- **Deploy:** `deploy/deploy.sh 58dc192` e o segundo deploy com o `current_tag`. Depois: `current_tag`
  `58dc192c36cf`, `previous_tag` `37833308a653`.
- **`verify.sh`:** **215 PASS, 0 FAIL**. A linha «cache de build própria até 5 GB», que falhava a 05/12, passa (P-25
  resolvida).
- **Não visto aqui:** as saídas do `deploy.sh` (só o `verify.sh` e as duas tags), e as páginas no browser em produção
  com sessão (`/admin/pagamentos` com «Pagamentos desligados», a Área do Cliente, a caixa do convite em «Novo
  cliente»), que continuam do lado do responsável.

## Roteiro do convite ao criar o cliente em produção (07/12, [ADR-047](adr/ADR-047-convite-ao-criar-cliente.md))

Feito pelo responsável, sozinho, em produção (`58dc192`), pelo
[roteiro](release/convite-ao-criar-cliente-roteiro.md). Não há evidência por passo: o que fica é o relato dele, dado à
sessão do deploy a 07/12: «teste feito com sucesso, conta criada para aria do cliente, email enviado e funciona,
ativação de conta funciona».

- **Passou, segundo o relato:** criar o cliente com o convite (secção 2), receber o e-mail do convite (secção 3) e
  activar a conta e entrar na Área do Cliente (secção 4).
- **Passou antes, com evidência:** a secção 1, vista de fora a 05/12 (ver o deploy de `3783330`).
- **Não verificado:** os pormenores de cada passo (a barra sem `#codigo=` depois do botão, a seta «Voltar», o
  convite recusado à segunda vez, o estado «Activado» na ficha), o aparelho, a aplicação de correio e o browser
  usados, o registo de auditoria, o caso do e-mail já em uso, e a secção 5 (o código fora dos registos do Nginx e da
  app), que pede acesso ao servidor no dia do teste.
- **Fora do ADR-047:** no mesmo teste, um pedido feito na Área do Cliente não chegou à equipa. É a P-26 (PR n.º 32).
- **Fica:** o cliente de teste e a conta da pessoa, até haver «retirar o acesso» (D5 do ADR-041).

## Deploy de `0f8ed8d` em produção (08/12): avisos do cliente à equipa

Corrido pelo responsável no servidor, dentro de `/opt/versaostudio/app`, pelos passos dados na sessão: cópia
manual, `deploy/deploy.sh 0f8ed8de766518b4afd0016fe9a80d5615097a41`, `deploy/checks/verify.sh`. Sobre `58dc192`
entraram os PRs n.º 31 (documentos do deploy de 07/12), 32 (avisos do cliente à equipa, P-26, com a
[migração 028](migrations/028-avisos-do-cliente.md)) e 33 (roteiro do ADR-047). Do código da aplicação muda só o
PR n.º 32: `src/domain/portal/team-events.ts`, `src/infra/portal/team-events.ts`, `src/infra/portal/store.ts` e o
`prisma/schema.prisma`.

- **CI:** PR n.º 32, 6/6 no head `d05e2d5`; PR n.º 33, 6/6 no head `f28f14f`. Juntados com
  `--match-head-commit`.
- **Antes do deploy:** `current_tag` `58dc192c36cf`, `previous_tag` `37833308a653` (vistos no servidor a 08/12).
  O primeiro pedido da cópia falhou porque o comando dado trazia `ssh deploy@<IP>` com o `<IP>` de exemplo e foi
  corrido já dentro do servidor (`-bash: IP: No such file or directory`); os passos foram repetidos sem `ssh`.
- **Deploy:** `current_tag` `0f8ed8de7665` depois do deploy. A migração 028 (parte 1, os três valores de
  `TeamNotificationKind`; parte 2, a guarda `team_notification_guard`) foi aplicada pelo `deploy.sh`: o script pára
  no primeiro erro (`set -e`) e só grava o `current_tag` no fim. A tabela `_prisma_migrations` não foi consultada.
- **`verify.sh`:** **215 PASS, 0 FAIL**, como no deploy de `58dc192`.
- **Cópia antes da migração:** `versaostudio-20261208T084242Z-pre-deploy.dump` (775 902 bytes) e o manifesto
  (430 bytes), em `/opt/versaostudio/backups`, às 08:42 UTC de 08/12. É a que o `deploy.sh` faz sozinho quando há
  migrações novas (`backup.sh pre-deploy`, antes de `migrate`), por isso é de antes da 028. A cópia manual não
  aparece entre as duas mais recentes: o comando dado na sessão foi `deploy/backup.sh` sem rótulo, que a gravaria
  como `daily`, e não `deploy/backup.sh manual` como nos deploys de 05/12 e 07/12. Erro de quem deu as instruções.
- **Cópia manual, depois do deploy:** `deploy/backup.sh manual` às 09:15 UTC, saída 0:
  `versaostudio-20261208T091512Z-manual.dump` (760 KB) local, e no R2 em `manual/` cifrada (777 231 bytes), com o
  SHA-256 confirmado a partir do R2. Já tem a migração 028.
- **Não visto aqui:** a cópia `daily` que o comando sem rótulo teria feito, o envio da `pre-deploy` para o R2 (numa `pre-deploy` uma falha no R2 só
  avisa e o deploy segue), as saídas do `deploy.sh`, o
  `previous_tag` depois do deploy, e o teste de aceitação em produção: um pedido feito na Área do Cliente tem de
  aparecer em «Trabalho» do gestor de conta (ou do Financeiro e comercial) e do titular.

## Caixa de atendimento da equipa (10/12, [ADR-048](adr/ADR-048-conversa-cliente-equipa.md) Etapa 1)

Branch `feat/atendimento-etapa1`, sobre o ADR-048 aprovado («Aprovo, avança», 10/12). Corrido na máquina de
desenvolvimento, sem tocar na produção.

- **O que entra:**
  - a caixa `/admin/atendimento`, com as conversas por ler primeiro e «Só leitura» onde a pessoa não responde;
  - a conversa, com os pedidos do projecto, a resposta e o «Visto às HH:MM»;
  - a lista de pedidos com filtro por estado e a ficha do pedido, com a mudança de estado;
  - o link dos avisos de mensagem;
  - «Atendimento» no menu de toda a equipa, com o número das conversas por ler em que a pessoa responde;
  - o link «Abrir e responder» nos avisos da P-26;
  - o «Visto» na Área do Cliente (substitui «lida pela equipa»);
  - as permissões `conversation:read`, `conversation:reply` e `service_request:review` (108 permissões, 648 células);
  - a [migração 029](migrations/029-conversa-atendimento.md);
  - mais duas verificações e a contagem 36 no `deploy/checks/verify.sh`.
- **Unidade:** `vitest run`, **1664 passaram, 1 ignorado** (103 ficheiros). Novos:
  - `tests/domain/conversations.test.ts`: a regra do §3.2, papel a papel, com o gestor, o Financeiro e comercial sem gestor, a equipa do projecto, quem saiu e as concessões; o «Visto», a ordem da caixa, os estados e os links;
  - `tests/application/conversations.test.ts`: os casos de uso com uma camada falsa (404 a quem não lê, leitura só por quem responde, validação);
  - `tests/ui/atendimento-ui.test.ts`;
  - o menu em `tests/ui/panel-shell.test.ts`.
  Cobertura sem erros de limiar: linhas 80,82 %, instruções 77,5 %.
- **Base (Postgres real, RLS):** 50 ficheiros, **887 passaram, 1 ignorado**, e um falhou na primeira corrida.
  - **A falha:** `ops-queries` (o `verify.sh` esperava 34 avisos panel_change e a 029 traz 36). Corrigido o
    `verify.sh` (36, mais as guardas e as funções da 029); o ficheiro voltou a correr: 71 passaram.
  - **Novo `tests/db/conversations.test.ts` (15):**
    - cada pessoa vê só as suas conversas e os seus pedidos;
    - o administrador lê sem marcar como lido;
    - a leitura e a resposta gravam AuditLog sem o texto;
    - o aviso da P-26 traz o link;
    - a base recusa a resposta a quem não pode, em nome de outro ou sem sessão; recusa a leitura ao administrador e ao cliente nas mensagens do cliente; recusa a mudança de estado ao outro comercial, à produção, ao cliente e sem sessão;
    - IDOR: o titular de outra organização recebe 404 em tudo;
    - panel_change sem o texto;
    - o rollback documentado numa base descartável.
- **Defeito apanhado pelo teste do rollback:** o bloco da 029 muda `Membership` (tira as concessões novas) e
  depois faz `ALTER TABLE "Membership"`. Isso falhava com «pending trigger events», porque o
  `Membership_keeps_owner` é diferido. Corrigido com `SET CONSTRAINTS "Membership_keeps_owner" IMMEDIATE`, como
  na 018. Registado nas armadilhas do ESTADO.
- **e2e:** `e2e/atendimento.spec.ts` e `e2e/pagamentos.spec.ts` (os auxiliares da empresa passaram para
  `e2e/support/company.ts`), nos três tamanhos, com os membros a 375 px no telemóvel: **13 passaram** (5,0 min).
  - O cliente escreve e faz um pedido no projecto.
  - A gestora de conta (Financeiro e comercial) vê «1 por ler», responde e passa o pedido a «Em análise».
  - O cliente vê a resposta, o estado e «Visto às HH:MM»; a gestora vê o «Visto» na resposta.
  - O administrador vê «Só leitura» e não tem caixa de resposta.
  - Um produtor de fora recebe 404 na conversa e no pedido.
  - O titular responde.
  - Sem scroll horizontal.
- **Lint e tipos:** `eslint src tests scripts e2e --max-warnings=0` e `tsc --noEmit` sem erros.
- **Imagem de teste:** a primeira `docker build --target test .` falhou no `typecheck`. Em
  `tests/ui/atendimento-ui.test.ts`, o `markRead` falso devolvia `void` em vez de um `FormState`; o ficheiro tinha
  sido escrito depois do último `tsc` local. Corrigido; a segunda passou: **1654 passaram, 11 ignorados** (102
  ficheiros; a imagem não tem os documentos que alguns testes lêem).
- **Não visto aqui:** o CI do PR, o deploy, a 029 em produção, o `verify.sh` no servidor e o teste de aceitação
  do §13 em produção.

### PR, CI e deploy de `feba643` (10–11/12)

- **CI:** PR n.º 36, 6/6 no head `ddcc79f`. Entretanto entrou o PR n.º 35 (Política de privacidade `2026-12-10`,
  P-21, merge `b5b3cae`). A base foi juntada na branch sem force (`5201083`); localmente, `tsc` sem erros e
  **1670 testes de unidade passaram, 1 ignorado** (104 ficheiros). CI de novo **6/6** no head `5201083`, com os
  testes no browser em 25m8s. Juntado com `--match-head-commit 5201083…` no merge `feba643`.
- **Antes do deploy:** confirmado na máquina de desenvolvimento que `migration_destructive_statements`
  (`deploy/lib/migration-guard.sh`) não pára na 029, apesar do `DROP CONSTRAINT` que recria a regra das
  permissões dadas a mais.
- **Cópia manual:** o primeiro `deploy/backup.sh manual` falhou com `No such file or directory` porque foi corrido
  na pasta inicial do utilizador `deploy`; as instruções dadas não traziam `cd /opt/versaostudio/app`. Erro de
  quem deu as instruções. Novas instruções dadas com o `cd`; não se viu aqui se a cópia foi repetida antes
  do deploy. Se não foi, a cópia `pre-deploy` que o `deploy.sh` faz antes das migrações é a de antes da 029.
- **`verify.sh`:** **217 PASS, 0 FAIL**, visto pelo responsável a 11/12. Como o `verify.sh` conta 36 avisos de
  tempo real e confirma as guardas `ClientProjectMessage_guard` e `ClientServiceRequest_review_guard`, a 029 está
  aplicada.
- **Não visto aqui:** a saída da cópia manual (nome do ficheiro e envio para o R2), as saídas do `deploy.sh`, o
  `current_tag` depois do deploy e o teste de aceitação do §13 em produção.

## Conversa de atendimento e e-mails de aviso (11/12, [ADR-048](adr/ADR-048-conversa-cliente-equipa.md) Etapa 2)

Branch `feat/atendimento-etapa2`, sobre `rebuild/hetzner` em `7ccb5df` («avança com a Etapa 2», 11/12). Corrido na
máquina de desenvolvimento, sem tocar na produção.

- **O que entra:**
  - a conversa de atendimento da empresa, sem projecto (D2): no topo de «Mensagens» na Área do Cliente
    (`/cliente/mensagens/atendimento`) e em `/admin/atendimento/empresa/[id]` na equipa, com o mesmo ecrã da
    conversa de projecto;
  - o pedido entra como primeira mensagem do cliente na conversa certa (§3.1): a do projecto, ou a de atendimento
    quando não há projecto; a mensagem liga ao pedido e a confirmação diz onde vem a resposta;
  - o horário de atendimento fora de horas (§3.4) e o WhatsApp sempre à vista (D6);
  - os e-mails de aviso (D3 ao cliente aos 15 minutos, D4 ao gestor de conta, ou ao Financeiro e comercial sem
    gestor, aos 30 minutos), no máximo um por conversa, por pessoa, por hora, nunca duas vezes pela mesma
    mensagem e nunca com o texto;
  - a tarefa `deploy/conversation-notify.sh` (cron de 5 em 5 minutos, contentor `conversation-tools` com só a
    base e a chave do e-mail, `flock`, `last_conversation_notify`), o alerta do `monitor.sh` aos 20 minutos e
    cinco verificações novas no `verify.sh`;
  - a [migração 030](migrations/030-conversa-atendimento-empresa.md).
- **Unidade:** `vitest run`, **1706 passaram, 1 ignorado** (107 ficheiros). Novos:
  - `tests/domain/conversation-service.test.ts` (15): as chaves e os links da conversa, o horário com as horas
    de fronteira, a primeira mensagem do pedido, quando sai o e-mail (prazos, hora, mensagem já avisada, 7 dias)
    e o que diz (sem o texto);
  - `tests/application/conversation-notify.test.ts` (7): a tarefa com a base e o envio a fingir;
  - `tests/tooling/conversation-notify.test.ts`: o comando, o contentor, o script do cron, o monitor e o
    `verify.sh`;
  - casos novos em `tests/application/conversations.test.ts` e `tests/application/portal-write.test.ts`.
- **Base (Postgres real, RLS):** 51 ficheiros, **911 passaram, 1 ignorado**. Novo `tests/db/conversation-service.test.ts` (19):
  - o pedido sem projecto abre a conversa de atendimento, com AuditLog sem o texto; o de um projecto entra na
    conversa do projecto;
  - o gestor de conta e o titular vêem-na; a produtora e o outro comercial não; o administrador só lê;
  - a base recusa a produtora na conversa de atendimento e a mensagem de um pedido escrita por outra pessoa,
    noutra conversa ou duas vezes;
  - os e-mails com a camada de dados verdadeira: nada antes do prazo, um a cada pessoa da empresa, ao gestor de
    conta só a ele, nada dentro da hora, nada pela mesma mensagem, nada sem e-mail configurado; o texto nunca vai
    no e-mail;
  - a base recusa o segundo e-mail na hora, a mensagem do lado errado e o destinatário de fora; o registo só
    acrescenta; a outra organização não o vê;
  - IDOR: o titular da outra organização recebe 404;
  - o rollback documentado numa base descartável, e a recusa do rollback quando já há mensagens sem projecto.
  As contagens mudadas pela 030 (92 políticas, 87 tabelas com RLS, 16 funções da aplicação, 7 tarefas no cron)
  foram corrigidas no `verify.sh` e nos testes que o espelham.
- **e2e:** `e2e/atendimento.spec.ts` nos três tamanhos, com os membros a 375 px no telemóvel: **7 passaram**
  (4,1 min), com o teste novo:
  - o cliente pede um serviço sem projecto e a confirmação diz que a resposta vem na conversa de atendimento;
  - em «Mensagens», o Atendimento está no topo; o pedido é a primeira mensagem, com o WhatsApp à vista e o horário
    só fora de horas;
  - a gestora de conta vê «Atendimento» e «1 por ler» na caixa, abre `/admin/atendimento/empresa/[id]`, vê o
    pedido e responde; a ficha do pedido leva à mesma conversa;
  - o cliente vê a resposta e o «Visto»; um produtor recebe 404; sem scroll horizontal.
  O teste da Etapa 1 passou a esperar «2 por ler» (a mensagem e o pedido, que agora entra na conversa). Depois,
  `e2e/portal-cliente.spec.ts` e `e2e/site-publico.spec.ts`: **57 passaram, 4 ignorados** (3,4 min). O número
  do WhatsApp na conversa passou a usar o formato do site (`+244 939 183 513`) depois destas corridas; o teste
  confere o link, não o texto.
- **Lint e tipos:** `eslint src tests scripts e2e --max-warnings=0` e `tsc --noEmit` sem erros.
- **Imagem de teste:** `docker build --target test .` passou: **1696 passaram, 11 ignorados** (107 ficheiros; a
  imagem não tem os documentos que alguns testes lêem).
- **Não visto aqui:** o CI do PR, o deploy, a 030 em produção, o envio real pelo Resend, o `verify.sh` no servidor
  e o teste de aceitação do §13 em produção.

### PR, CI e deploy de `b36f622` (12/12)

- **CI:** PR n.º 40, **6/6** no head `4afb765` (testes no browser em 19m12s). Entretanto entrou o PR n.º 39 (roteiro
  da P-26, `843c63f`); o PR n.º 40 juntava sem conflitos (`git merge-tree` limpo, GitHub `CLEAN`) e não foi
  actualizado, para não reiniciar o CI. Juntado com `--match-head-commit 4afb765…` no merge `b36f622`.
- **Antes do deploy:** `migration_destructive_statements` não encontra nada na 030. O `deploy.sh` não mudou desde
  `feba643`: um só deploy chega.
- **Instruções dadas:** `deploy/backup.sh manual`, `deploy/deploy.sh b36f622` e, uns 5 minutos depois (a primeira
  execução da tarefa dos e-mails), `deploy/checks/verify.sh`, todos com `cd /opt/versaostudio/app`; esperado
  **221 PASS, 0 FAIL** (217 mais a guarda dos e-mails, o registo que só acrescenta, os segredos do contentor
  `conversation-tools` e a última execução da tarefa). Depois, `tail -5 monitoring/conversation-notify.log`.
- **Deploy:** feito, segundo o responsável a 12/12 («deploy feito»). **Não visto aqui:** a saída da cópia manual,
  do `deploy.sh` e do `verify.sh`, o registo da tarefa e o primeiro e-mail real.
- **Correcção a 14/12: este deploy não chegou a correr.** Antes do deploy de `27010b0` o `current_tag` era
  `feba643`, e não há cópia `pre-deploy` de 12 nem de 13/12 (o `deploy.sh` fá-la sempre que há migrações, e a 030
  era nova). Houve só as cópias manuais de 11/12 às 23:06 e 23:07 UTC; a ligação caiu antes do `deploy.sh`. O
  registo da tarefa está em `/opt/versaostudio/monitoring/conversation-notify.log`, não em `monitoring/` dentro da
  pasta `app`. Ver «Deploy de `27010b0` em produção (14/12)».

## cross-spawn 7.1.2 forçado e excepções retiradas (13/12, P-20)

Ramo `fix/cross-spawn-7-1-2`, sobre `b36f622` (PR n.º 42). Plano aprovado de antemão a 02/12 («aprovado»).

- **Versão:** `npm view cross-spawn time` a 13/12: 7.1.2 (29/11 às 03:57 UTC) continua a última da série 7; a
  8.0.0 é outra major. As duas semanas do ADR-011 fecharam a 13/12 às 03:57 UTC.
- **Override:** `"cross-spawn": "7.1.2"` em `overrides`. `npm ls cross-spawn`: só a 7.1.2, pelo `eslint` e pelo
  `prisma` → `@prisma/dev` → `foreground-child`.
- **Auditoria:** `node scripts/audit-gate.ts` passa e deixou de mostrar o GHSA-ghv9, o GHSA-m6qr e o GHSA-w3gc. As
  três excepções saíram; o teste do ficheiro passa a exigir a lista vazia e o override.
- **Local:** `prisma validate` e `prisma generate` OK; `tsc --noEmit` e `npm run lint` com saída 0; unitários 107
  ficheiros, 1706 passam e 1 ignorado; `test:db` 51 ficheiros, 911 passam e 1 ignorado.
- **Não verificado aqui:** o e2e completo e a imagem Docker (`docker build --target test`), que o CI corre.

## Tempo real nos dois lados (14/12, [ADR-048](adr/ADR-048-conversa-cliente-equipa.md) Etapa 3)

Branch `feat/atendimento-etapa3` («avança com a Etapa 3», 14/12), feita sobre `359546c` e posta por cima de
`54419a6` (PR n.º 42, cross-spawn) antes do push. Corrido na máquina de desenvolvimento, sem tocar na produção.

- **O que entra:**
  - o sinal da Área do Cliente (§3.5): `GET /api/cliente/sinal`, com a sessão do portal lida sem a prolongar, sem
    parâmetros (a empresa é a da sessão) e sem dados (um texto opaco que muda);
  - a [migração 031](migrations/031-sinal-do-cliente.md): as mensagens e os pedidos avisam
    `client_conversation_change` com `organizationId:clientId`; o ouvinte da aplicação ouve-o na ligação que já
    tinha e guarda um contador por empresa;
  - os ritmos: com uma conversa aberta e o separador visível, 5 s nos dois lados; os outros ecrãs da Área do Cliente,
    30 s; os painéis e a caixa de atendimento ficam nos 20 s;
  - sem rede, «A reconectar…», com novas tentativas aos 10, 20, 40 e 60 s, e os dados pedidos uma vez ao voltar;
    a pausa aos 15 minutos sem actividade, como nos painéis;
  - o campo de resposta (`data-live-keep`) não trava a actualização e não perde o texto a meio;
  - a lógica do browser passou do `LiveRefresh` para `src/app/_live/useLiveSignal.ts`, partilhada pelos dois lados;
  - a medição de carga do §9 (`e2e/carga-sinal.spec.ts`, só com `E2E_LOAD=1`).
- **Unidade:** `vitest run`, **1717 passaram, 1 ignorado** (107 ficheiros). Novos (11):
  - `tests/domain/panel-live.test.ts`: os três ritmos e as esperas sem rede, «A reconectar…», os anúncios para os
    leitores de ecrã, o recarregamento ao voltar a ligação, e o sinal do cliente só com a empresa da sessão;
  - `tests/ui/panel-live.test.ts`: a rota do cliente (sem prolongar, sem parâmetros, 401 sem empresa), o sinal lido
    antes de qualquer dado, os 5 s na conversa da equipa e os campos `data-live-keep`.
- **Base (Postgres real):** `tests/db/client-live.test.ts` (6), `live.test.ts`, `ops-queries.test.ts` e
  `schema.test.ts`: **113 passaram**. O novo prova:
  - os dois avisos e só eles, depois de criar, mudar e apagar; a função fechada à aplicação e ao público;
  - pela aplicação verdadeira: o pedido, a mensagem e a leitura avisam só com «organização:empresa», nunca com o
    texto; o pedido e a sua mensagem dão um aviso;
  - a escrita de uma empresa não avisa a outra empresa da mesma organização nem a outra organização; a transacção
    revertida não avisa;
  - o ouvinte: o contador de uma empresa muda, o da outra empresa não; os avisos mal formados são ignorados;
  - o rollback documentado numa base descartável.
  O `verify.sh` ganha uma verificação («Área do Cliente: 2 avisos por empresa»). A base inteira: 52 ficheiros,
  **919 passaram, 1 ignorado**.
- **e2e:** `e2e/atendimento.spec.ts` nos três tamanhos, com os membros a 375 px no telemóvel: **10 passaram**
  (4,7 min). O teste novo, sem recarregar a página (uma marca na janela confirma-o):
  - a gestora escreve uma resposta a meio; o cliente envia uma pergunta; a gestora vê-a em menos de 10 s, e o
    texto a meio continua no campo;
  - o cliente vê o «Visto» na pergunta em menos de 10 s; a gestora responde; o cliente vê a resposta e a gestora o
    «Visto», em menos de 10 s;
  - a rede do cliente cai: «A reconectar…»; a gestora escreve; com a rede de volta, a mensagem aparece em menos de
    10 s e o estado volta a «Actualizado»;
  - o sinal do cliente dá 401 sem sessão e com a sessão da equipa, e ignora parâmetros.
  Depois, o e2e completo: **150 passaram, 7 ignorados** (22,5 min; os 4 de sempre e a medição de carga nos três
  tamanhos, que só corre com `E2E_LOAD=1`). Os painéis passaram com a lógica movida para o hook.
- **Carga (§9):** `E2E_LOAD=1 … e2e/carga-sinal.spec.ts`, contra o `next dev` (mais lento que a imagem de
  produção), 50 browsers do cliente e 50 da equipa de 5 em 5 s durante 60 s (20 perguntas por segundo):
  - cliente: 600 perguntas, p50 23,4 ms, **p95 35,0 ms**, máximo 234,8 ms;
  - equipa: 600 perguntas, p50 23,2 ms, **p95 34,5 ms**, máximo 231,6 ms;
  - sem falhas. Abaixo do limite de 50 ms do ADR; os máximos são picos isolados do `next dev`.
- **Lint e tipos:** `eslint src tests scripts e2e --max-warnings=0` e `tsc --noEmit` sem erros.
- **Imagem de teste:** `docker build --target test .` passou: **1707 passaram, 11 ignorados** (107 ficheiros).
- **Primeiro CI do PR n.º 43 (head `aa0e94d`): duas falhas, corrigidas.**
  - Catálogo de mutações: `live.backoff` e `live.db-hub-org` procuravam texto que a Etapa 3 mudou de sítio (o
    ritmo por ecrã e o contador por chave). Passaram a apontar para o texto novo e continuam a ser apanhadas.
    Entraram sete mutações da Etapa 3 (5 s na conversa, teto de 60 s, recarregar ao voltar, sinal da empresa, rota
    sem prolongar a sessão, aviso da 031 só com os identificadores, contador por empresa): todas apanhadas.
  - Testes no browser, 149/150: no `joinTeamAs` (e2e/support), o membro novo ficou em «Verificação em dois passos»
    com «Demasiados pedidos seguidos». O limite de 3 códigos 2FA em 10 s por IP apanhou o membro logo depois da
    sessão do titular. Não vem da Etapa 3: o helper passou a zerar esse contador antes de gerar a chave, como o
    `joinTeam` dos painéis já fazia. `e2e/atendimento.spec.ts` no computador: 4 passaram.
- **Não visto aqui:** o CI do PR com as correcções, o deploy, a 031 em produção, os tempos com o Nginx e a rede
  móvel reais, e o teste de aceitação do §13 em produção.

## Deploy de `27010b0` em produção (14/12): Etapas 2 e 3 do ADR-048 e cross-spawn 7.1.2

Corrido pelo responsável no servidor, a pedido dele («27010b0 com Etapa 3»), com os passos dados na sessão. As
saídas foram mostradas aqui em imagens do terminal.

- **O que entrou sobre `feba643`:** PR n.º 39 (roteiro da P-26), 40 (ADR-048 Etapa 2, migração 030, tarefa dos
  e-mails), 41 (documentos), 42 (`cross-spawn` 7.1.2, P-20) e 43 (ADR-048 Etapa 3, migração 031). CI 6/6 nos PR n.º
  42 e 43. O `deploy.sh` não mudou desde `b36f622`: um só deploy.
- **Cópia manual:** `versaostudio-20261214T125607Z-manual.dump` (768K), cifrada no R2 (786 639 bytes) com o SHA-256
  confirmado, saída 0. Uma primeira tentativa falhou por um carácter invisível (U+2028) colado no `ssh`.
- **Deploy:** `deploy/deploy.sh 27010b0`. Cópia `pre-deploy` `versaostudio-20261214T130346Z-pre-deploy.dump`
  antes das migrações 030 e 031. Depois: `current_tag` `27010b00b0f7`, `previous_tag` `feba6430f212`.
- **`verify.sh`:** **222 PASS, 0 FAIL** (os 221 esperados para `b36f622` mais «Área do Cliente: 2 avisos por
  empresa», da 031).
- **Tarefa dos e-mails:** `/opt/versaostudio/monitoring/conversation-notify.log` acaba em «conversas: vistas 0,
  e-mails enviados 0, falhados 0, recusados pela base 0, erros 0».
- **Etapa 3 em produção (§13), pelo responsável:** a mensagem aparece do outro lado em menos de 10 s, sem recarregar.
- **O deploy de `b36f622` não tinha corrido:** ver a correcção na secção «PR, CI e deploy de `b36f622`». A Etapa 2
  entrou em produção a 14/12, não a 12/12. Um rollback com o `previous_tag` volta a `feba643`, antes das Etapas 2 e 3;
  as migrações 030 e 031 só acrescentam e a imagem antiga funciona com elas.
- **Não visto aqui:** a saída do `deploy.sh`; na Etapa 3, «A reconectar…» com a rede cortada; o teste de aceitação da
  Etapa 2 (conversa de atendimento sem projecto, e-mails de D3 e D4).
- **Servidor:** mostra «System restart required» (actualizações do Ubuntu à espera). Não reiniciado; fica para uma
  hora calma, com `verify.sh` depois.

## Ligar os pagamentos por referência: correcções do adaptador da AppyPay (14/12, [ADR-046](adr/ADR-046-pagamentos-por-referencia-easypay.md), P-24)

Ramo `fix/pagamentos-appypay-ligar`, sobre `54419a6`. Pedido do responsável: «vamos ativar pagamentos por
referencias, com easypay». Plano e comissão aprovados a 14/12 («Sim, aprovo»). Sem migração, sem variável nova, sem
segredo e sem fornecedor novo.

- **Porquê:** comparado com o VN INVOICE, que cobra pela mesma aplicação «VERSAO REF BCS» desde 03/12, o site
  tinha dois caminhos nunca provados em produção: enviava a validade em `paymentInfo.dueDate` (a AppyPay define-a
  no portal) e só consultava pela procura `GET /charges?merchantTransactionId=` (o VN INVOICE confirma por
  `GET /charges/{id}`).
- **Mudança:** `src/infra/payments/appypay.ts` lê primeiro pelo identificador da cobrança (o `providerRef`
  guardado ao criar a referência) e só aceita a cobrança com os dois identificadores certos; um 404, um corpo que
  não se lê ou outra cobrança levam à procura e a uma linha `"outcome":"fallback"` no registo, sem segredos; com o
  gateway em baixo repete uma vez e fica indisponível, sem procurar. `requestDueDate` passa a desligado por omissão.
  `PaymentsStore.findProviderRef` lê o `providerRef` no contexto da organização do pagamento; o verificador usa-o
  só nos pagamentos pendentes.
- **Testes novos:** cinco unitários do adaptador (leitura directa, recurso com o motivo registado, cobrança que já
  não existe, gateway em baixo, identificador estranho fora do caminho), a validade só a pedido, o caso de uso
  completo a confirmar pela leitura directa, e um teste de base de dados de `findProviderRef` com a organização
  errada. Com o adaptador antigo, 10 dos 54 testes do ficheiro falham.
- **Mutações:** quatro novas (`payments.appypay-by-id-other-ref`, `payments.appypay-by-id-down-searches`,
  `payments.appypay-due-date-sent`, `payments.verify-without-provider-ref`) e a `payments.appypay-read-not-retried`
  passada para o código novo; todas apanhadas, e as do adaptador que já existiam também. `--check`: 363/363 com o
  texto original.
- **Local:** `tsc --noEmit` e `eslint src tests scripts e2e` com saída 0; unitários 107 ficheiros, 1712 passam e 1
  ignorado; `test:db` 51 ficheiros, 912 passam e 1 ignorado; e2e completo 147 passam e 4 ignorados (`E2E_PORT=3157`);
  etapa `test` da imagem Docker (`docker build --target test`) passa: 106 ficheiros, 1702 passam e 11 ignorados (os que precisam de Git ou de `docs/`).
- **Depois de juntar a base `27010b0` (PR n.º 43):** `tsc` e lint com saída 0; `--check` 370/370; as cinco mutações
  dos pagamentos apanhadas; unitários 1723 passam e 1 ignorado; `test:db` 920 passam e 1 ignorado; e2e completo 150
  passam e 7 ignorados; etapa `test` da imagem Docker passa (1713 passam e 11 ignorados).
- **Não verificado aqui:** o comportamento real da AppyPay. Fica para o ensaio de 100,00 Kz do
  [roteiro](release/pagamentos-ligar-roteiro.md) §5, depois do deploy e do `configure-payments.sh set`.

## Pagamento em cash e por TPA num pedido de pagamento (17/12, [ADR-049](adr/ADR-049-pagamento-em-cash-e-tpa.md), P-28)

Ramo `feat/pagamentos-cash-tpa`, sobre `cba5678`. Pedido do responsável: três formas de pagamento no pedido, cash, TPA
e referência. Plano aprovado a 17/12 («Sim, aprovo»). Sem fornecedor novo, sem custo novo e sem segredo.

- **Mudança:** [migração 032](migrations/032-pagamento-cash-tpa.md) (`POS_TERMINAL`, `Payment.confirmedById` e o guarda
  `Payment_request_method`); `manual-payments.ts` (`createPaidRequest`, `recordManualPayment`); no store,
  `openPaidRequest` e `recordManualPayment` partilham com `capturePayment` o que se segue a um pagamento confirmado;
  o comprovativo e o aviso ao Financeiro dizem a forma de pagamento; no backoffice, a escolha no «Novo pedido» e o
  cartão «Pago em cash ou TPA» na ficha. `verify.sh` passa a esperar três guardas nos pedidos.
- **Testes novos:** unitários do domínio (talão, método, comprovativo, aviso) e dos casos de uso (permissão, validação,
  idempotência, talão repetido, referência pendente que depois é paga com o alerta `PAID_TWICE`); base: o guarda,
  regra a regra, e o caminho completo no store (livro-razão, auditoria CRITICAL, evento, aviso, comprovativo, dois
  registos ao mesmo tempo); e2e nos três ecrãs: pedido novo em cash e pedido por referência pago no TPA, com a página
  do cliente a dizer «Pago».
- **Mutações:** 15 novas (`manual.*`), todas apanhadas; quatro antigas com o texto actualizado ao código novo, também
  apanhadas. `--check`: 385/385.
- **Local:** `tsc --noEmit` e `eslint src tests scripts e2e` com saída 0; unitários 107 ficheiros, 1737 passam e 1
  ignorado; `test:db` 52 ficheiros, 935 passam e 1 ignorado; e2e completo 149 passam e 7 ignorados, com 4 falhas na
  primeira volta: as três do teste novo (localizadores que apanhavam a tabela e a lista do telemóvel ao mesmo tempo,
  corrigidos) e uma ocasional em `panels.spec.ts` no telemóvel; repetidas, as 7 passam (`E2E_PORT=3163`); etapa
  `test` da imagem Docker passa (1727 passam e 11 ignorados).
- **Não verificado aqui:** a migração 032 numa cópia da base de produção e o ensaio no servidor (P-28).

## Pagamentos por referência ligados e cash e TPA em produção (16–19/12, P-24 e P-28)

Corrido pelo responsável no servidor e no portal do EasyPay, a pedido dele, com os passos dados nas sessões. As
saídas foram mostradas no chat em imagens. Nenhum valor de segredo fica neste registo.

- **Deploy de `85d4481` (16/12):** PR n.º 46 juntado com o CI 6/6. Em produção com `current_tag` `85d4481da7cd`
  e `verify.sh` 222 PASS, 0 FAIL. Sem migração.
- **Ligação (17/12):** `deploy/configure-payments.sh set` pelo responsável (token aceite, app saudável); `status`
  «ligados (AppyPay, produção)», `check` aceite, `verify.sh` 223 PASS, 0 FAIL. Depois `rotate-webhook`, porque o valor
  do cabeçalho apareceu numa captura no chat.
- **1.º ensaio real (17/12):** 100,00 Kz pagos no Multicaixa Express às 13:21. A página `/pagar` e o backoffice
  mostraram «Pago»; identificador «VD» com 15 caracteres; referência válida 24 h. No portal, transacção «Sucesso»
  na aplicação «VERSAO REF BCS». O campo «Pago em» do portal fica «—» mesmo com sucesso: não confiar nele.
- **2.º ensaio real (17/12):** 4.000,00 Kz, outro cartão e outro banco, pago às 20:56 e confirmado no mesmo minuto
  pela página `/pagar`. Os dois avisos do portal levaram 401.
- **Os 401 do webhook:** um autoteste no servidor mostrou que o site aceita o cabeçalho certo. O erro estava no
  portal: o webhook do site ficou com o parâmetro `X-Webhook-Secret` repetido três vezes, e o cabeçalho chega com o
  valor repetido. Num webhook novo, com um só parâmetro, o «Reenviar» deu 200 OK. O portal não deixa editar nem apagar
  os webhooks e os parâmetros antigos, que continuam a dar 401 sem efeito. Até o suporte do EasyPay os apagar, a
  confirmação vem da página `/pagar` ou da tarefa de 5 em 5 minutos. Sem mudança no código.
- **Deploy de `fc4ffd4` (19/12):** PR n.º 48 juntado com o CI 6/6 («Sim, junta»). Duas cópias manuais antes
  (`20261219T151927Z` e `20261219T152119Z`), as duas com saída 0 e cifradas no R2 com o SHA-256 confirmado, com
  `current_tag` `85d4481da7cd`. Depois de `deploy/deploy.sh fc4ffd4` (com a migração 032): `current_tag`
  `fc4ffd4eb603`, `previous_tag` `85d4481da7cd`, `verify.sh` **223 PASS, 0 FAIL**. A linha das guardas dos pedidos
  passou com `PaymentRequest_guard,Payment_request_link,Payment_request_method`: o `verify.sh` mudou uma verificação
  e não juntou nenhuma, por isso o total fica 223.
- **Ensaio do cash e TPA (19/12), pelo responsável:** um pedido novo em cash e um pedido por referência pago por TPA,
  com o n.º do talão. Diz que os dois comprovativos chegaram por e-mail.
- **Não visto aqui:** a saída do `deploy.sh` de `fc4ffd4`; capturas do ensaio do cash e TPA; o gatilho que confirmou
  o 1.º ensaio (webhook, página ou tarefa); a comissão da referência, que o portal não mostra e o responsável vê no
  extracto da conta; que o VN INVOICE continua igual.

## Referência mais rápida, fase 1: medir e token sempre pronto (22/12, P-29)

Ramo `perf/pagamentos-referencia-rapida`, sobre `fc4ffd4`. Pedido do responsável: criar uma referência demora cerca de
10 s. Plano aprovado a 22/12 («Sim, aprovo»). Sem fornecedor novo, sem custo novo, sem migração e sem segredo.

- **Mudança:** em `src/infra/payments/appypay.ts`, cada pedido ao gateway (token, criação, consulta) escreve uma linha
  `info` com `"event":"appypay_timing"`, a operação, os milissegundos e o estado HTTP (ou o motivo, sem resposta);
  nada mais. `keepTokenWarm()` pede o token já e marca a renovação para cinco minutos antes de o guardado deixar de
  se usar (um minuto antes da hora); sem token, tenta outra vez daqui a um minuto; o temporizador não segura o
  processo. `src/instrumentation.ts` chama-o ao arrancar o servidor, por `keepPaymentsGatewayWarm()` no
  `container.ts`, só com a AppyPay; uma falha aí não pára o servidor. A tarefa periódica não renova.
- **Porquê:** antes, o token só se pedia quando uma referência precisava dele, e durava uma hora; com poucas
  referências por hora, e depois de cada deploy, quase todas esperavam pelo pedido de token antes do pedido à AppyPay.
- **Testes novos (9):** o tempo de cada pedido, com e sem resposta; a linha por omissão só com os campos permitidos e
  sem segredos; o token pedido sem pedidos à API e a primeira referência sem esperar por ele; a renovação cinco
  minutos antes, com o guardado ainda válido, e nenhum pedido à espera de token passada a hora; sem token, nova
  tentativa num minuto; tokens curtos no máximo uma renovação por minuto; duas chamadas, uma só renovação, e parar
  desmarca; a renovação partilha o pedido de token em curso.
- **Mutações:** 5 novas (`payments.appypay-timing-silent`, `-warm-not-ahead`, `-warm-uses-cached`, `-warm-no-retry`,
  `-warm-twice`), todas apanhadas. `--check`: 390/390.
- **Local:** `tsc --noEmit` e `eslint src tests scripts e2e` com saída 0; unitários 107 ficheiros, 1746 passam e 1
  ignorado; `npm run build` com saída 0 (o único aviso, `process.exit` no Edge em `instrumentation.ts`, já vinha de
  antes); etapa `test` da imagem Docker passa (1736 passam e 11 ignorados). Sem `test:db` nem e2e locais: a mudança não
  toca na base nem nos ecrãs, e o e2e usa o gateway falso; correm no CI.
- **Não verificado aqui:** os tempos reais em produção (a medir depois do deploy, roteiro §6) e o token pedido ao
  arrancar com a AppyPay verdadeira (só corre em produção).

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
- [x] Na VPS: UFW só 22/80/443, fail2ban activo, SSH só com chave
- [x] HTTPS com Let's Encrypt, `www` redireccionado, TLS ≥ 1.2
- [x] Rollback manual e automático testados na VPS
- [x] Cópia de segurança diária com restauro testado
- [x] Cópia cifrada fora do servidor: lógica, cifra e decifragem testadas
- [x] Envio real para o Cloudflare R2: configuração, envio (simples e multipart), falhas e recuperação testados
- [x] Credenciais do Neon fora do projecto; nunca entraram no histórico Git
- [x] Branch de produção fixa e obrigatória no deploy
- [x] Política de reinício provada (processo morto → reinício automático)
- [x] Recuperação isolada: esquema igual à produção; conteúdo sintético íntegro

### Base de dados (Etapa 5)
- [x] Repetir `deploy/checks/restore-test.sh` com as tabelas reais (30/30, incluindo privilégios)
- [x] Migrações aplicadas do zero numa base vazia (contentor de teste e produção)
- [x] Constraint de exclusão das reservas: sobreposição recusada; 12:00→12:00 aceite; concorrência
- [x] `UPDATE`/`DELETE`/`TRUNCATE` recusados ao papel da aplicação no livro-razão e na auditoria (e ao dono, por trigger)
- [x] Todas as colunas de data `timestamptz`; dinheiro em `bigint`
- [x] Isolamento na base: referências a outra organização recusadas (FK compostas); consulta filtrada só devolve a própria organização. O filtro em cada consulta da aplicação é verificado na Etapa 8
- [x] Recuperação num servidor novo mantém os privilégios (falha encontrada e corrigida)

### Fundação segura (revisão antes da Etapa 6)
- [x] Isolamento entre organizações na base (RLS forçada, contexto validado, duas organizações, sem contexto = nada)
- [x] Credenciais que contornam a RLS identificadas e verificadas em produção
- [x] Pelo menos um OWNER activo, no domínio e na base, incluindo concorrência
- [x] Fatura = linhas = livro-razão; emitida imutável; correcções só por acréscimo; concorrência
- [x] Recuperação completa mantém privilégios, RLS, políticas e triggers (`app-privileges.sql` após `pg_restore`)
- [x] Credenciais antigas sem exposição encontrada; rotação documentada
- [ ] Rotação do Neon e verificação da Vercel (responsável — P-4)
- [ ] Chave `age` guardada fora do Mac (responsável — P-7)

### Autenticação (Etapa 6)
- [x] Registo (só por convite ou bootstrap), login, logout, recuperação de senha (link de uso único; sem e-mail por agora)
- [x] MFA obrigatório para `/admin`
- [x] Sessão revogada deixa de funcionar no pedido seguinte
- [x] Limite de tentativas e bloqueio progressivo
- [x] Matriz de permissões igual a `docs/security/rbac.md` (teste das 803 células)
- [x] Nenhum segredo no bundle do cliente
- [ ] Primeiro OWNER criado e cookie `__Host-` confirmado em HTTPS (responsável)
