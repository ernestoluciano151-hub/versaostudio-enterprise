# Segredos e bootstrap do primeiro OWNER (P-7, P-10)

**Data:** 2026-11-18 · **Estado:** aprovada a 18/11 («Aprovo os dois») e implementada ([ADR-018](../adr/ADR-018-segredos-em-ficheiros-e-bootstrap-owner.md)); evidência em [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md) · **Origem:** adenda de segurança do responsável (18/11)
**Relacionados:** [ADR-014](../adr/ADR-014-autenticacao-better-auth.md) §2.8 · [environment-variables.md](../operations/environment-variables.md) · [deploy/README.md](../../deploy/README.md)

Este documento cobre os passos 1 e 2 da adenda: a auditoria do que existia (§2–3, estado de 18/11
antes da implementação) e a arquitectura (§4). Desvios na implementação, com o porquê:

- **Bootstrap (§4.3):**
  - **Criação do utilizador:** é por SQL na mesma transacção da organização, com o `hashPassword` que
    o Better Auth usa, e não pelo adaptador interno. O adaptador não partilha a transacção (ADR-018 §2.3).
  - **Política de palavra-passe:** é o `checkPassword` da aplicação, não «12 a 128 caracteres»
    apenas: recusa também palavras óbvias e o e-mail.
- **Rotação (§4.2):** o segredo legado é o da versão mais antiga do ficheiro (dados `hex` sem
  envelope). Os testes provam a rotação de 1 para 2 com o Better Auth real.
- **Cópias (§4.4):** o tamanho e o SHA-256 do cifrado são confirmados lendo o objecto do R2.
Nenhum valor de segredo foi lido para o relatório: só nomes, caminhos, permissões e impressões digitais (SHA-256, 12 caracteres).

---

## 1. Estado em produção (18/11)

- **Base de dados:** 0 utilizadores, 0 sessões, 0 segredos 2FA, 0 organizações. Rodar o `BETTER_AUTH_SECRET` agora não termina sessões nem invalida 2FA de ninguém; depois do primeiro OWNER já custa.
- **Cópias externas:** voltaram a funcionar a 18/11 às 08:40 UTC (P-11).
- **Armazenamento da app:** sem `R2_FILES_*`. O token da app perdeu-se ao ser substituído no `app.env`.

## 2. Auditoria — P-10 (primeiro OWNER)

**O que existe:** `scripts/bootstrap-owner.mjs`, executado no contentor `migrate` com o URL do dono da base (`shared/migrate.env`, 600).

Numa transacção, o script:
1. recusa se já houver organizações;
2. insere o `User`;
3. cria a organização e a membership OWNER (`app_create_organization`);
4. grava um token de redefinição e um `AuditLog` CRITICAL;
5. só depois do COMMIT imprime um link de 60 min, onde a palavra-passe é definida pelo Better Auth (`resetPassword`, argon2id).

O 2FA é obrigatório para toda a equipa (`resolve-actor.ts`, `admin/_lib/guard.ts`), o registo público está desligado (`disableSignUp`) e o handler HTTP do Better Auth não está montado.

| Requisito da adenda | Estado | Lacuna |
|---|---|---|
| CLI só por administrador com SSH | Cumprido pelo ambiente | O script não verifica que corre num terminal nem regista quem o correu |
| Nome, e-mail e palavra-passe pedidos no terminal; palavra-passe nunca em argumento | Parcial | Nome e e-mail vêm em argumentos; a palavra-passe é definida por link. **O token do link fica no log de acessos do Nginx** (sem `log_format` próprio, regista `?token=`) |
| Conta criada pelas APIs oficiais do Better Auth | Parcial | `User` e token de redefinição inseridos à mão, copiando o formato interno do Better Auth (protegido por um teste). O hash é do Better Auth |
| Organização inicial e OWNER | Cumprido | — |
| Atomicidade | Parcial | Uma transacção, mas sem bloqueio: duas execuções simultâneas podem passar ambas a verificação «0 organizações». Sem teste de falha a meio |
| Segunda execução recusada e explicada | Cumprido, com excepção | `--allow-additional` permite mais organizações sem justificação no `AuditLog` |
| Sem promoção pública ou automática a OWNER | Quase | **O papel da app (`versaostudio_app`) pode executar `app_create_organization`**, que cria uma organização com qualquer OWNER. Nenhum código o usa. Sem teste de que não há rota de registo |
| MFA obrigatório | Cumprido | Na aplicação, não na base |
| Registo na auditoria | Cumprido, pobre | Actor `SYSTEM`, sem utilizador do sistema, máquina ou opções usadas |
| Testes: primeira execução, repetição, falha, privilégio indevido | Parcial | Faltam: falha a meio sem restos, concorrência, papel da app sem `app_create_organization`, ausência de registo público |
| OWNER de organização vs administrador da plataforma | Não existe distinção | O OWNER é por organização. A administração da plataforma é, de facto, quem tem SSH |
| Documentação coerente | Não | `docs/01-auth/README.md` ainda descreve uma palavra-passe temporária criada pelo seed |

## 3. Auditoria — P-7 (segredos)

| Segredo | Onde está | Como chega ao contentor | Quem o lê | Validação no arranque |
|---|---|---|---|---|
| `BETTER_AUTH_SECRET` | `shared/app.env` **e** `shared/secrets/auth_secret` (duas cópias) | Variável de ambiente | `app` (e quem corre `docker inspect`) | Obrigatório, ≥ 32 caracteres. Não recusa valores de exemplo nem de baixa entropia |
| Palavra-passe do dono da base | `secrets/pg_owner_password` (640, grupo 70) e dentro do `MIGRATION_DATABASE_URL` em `migrate.env` | Compose secret (postgres), variável (migrate) | `postgres`, `migrate` | Só o bootstrap verifica |
| Palavra-passe da app na base | `secrets/pg_app_password` e dentro do `DATABASE_URL` em `app.env` | Compose secret (postgres), variável (app) | `postgres`, `app` | Formato do URL |
| Chaves R2 dos ficheiros | `app.env` | Variável | `app` | Todas ou nenhuma; https em produção |
| Chaves R2 das cópias | `secrets/r2_backup.env` (600) | Só no anfitrião; passadas pelo nome a um contentor `rclone` descartável | `deploy`, `rclone` | `verify.sh`: bucket e chave diferentes dos ficheiros |
| Chave pública age | `shared/backup_age_recipient` (644) | Só no anfitrião | `deploy` | `backup.sh` recusa o envio sem ela |
| Chave privada age | Só no Mac (`~/.config/versaostudio/backup-age-key.txt`, 600). Falta guardá-la no gestor de palavras-passe e numa segunda cópia física (P-7) | — | — | — |
| Deploy Key do GitHub (só leitura) | `~deploy/.ssh/github_deploy` (600) | — | `deploy` | — |
| Chaves TLS | Volume `certbot_conf` | Volume | `nginx` (só leitura), `certbot` | — |

| Requisito da adenda | Estado | Lacuna |
|---|---|---|
| Segredo forte, fora do repositório | Cumprido | Duas cópias no servidor |
| Docker Compose secrets para a app | Em falta | A app recebe tudo por variáveis, visíveis em `docker inspect` |
| Recusar arranque sem segredo ou com valor por omissão | Parcial | Falta recusar valores de exemplo e de baixa entropia, e o `BETTER_AUTH_SECRETS` lido directamente pelo Better Auth, fora do `env.ts` |
| Rotação compatível com o Better Auth instalado | **Documentação errada** | O 1.7.15 suporta segredos com versão (`secrets: [{version, value}]`): os dados cifrados ficam `$ba$<versão>$…` e os antigos decifram com o segredo legado. As sessões terminam sempre; os 2FA não têm de ser invalidados se o segredo antigo ficar como versão anterior. Hoje os docs dizem que a rotação invalida todos os 2FA |
| Estrutura em `/etc/versao-studio/secrets/` | Em falta | Hoje em `/opt/versaostudio/shared/secrets` (700) |
| Fugas por git, imagens e CI | Parcial | Sem gitleaks no CI (a documentação diz que há); `.dockerignore` sem `*.pem` e `*.key` |
| Fugas por logs | Parcial | Tokens de redefinição e de convite no log do Nginx |
| Cópias cifradas com age antes do envio | Cumprido | — |
| Chave privada só offline, com segunda cópia física | Parcial | Só no Mac (P-7, do responsável) |
| O backup automático não tem a chave privada | Cumprido | — |
| Integridade dos ficheiros cifrados | Parcial | MD5 do envio e tamanho; sem manifesto SHA-256 do claro e do cifrado |
| Versão da chave em cada cópia | Em falta | O nome do objecto não diz com que chave foi cifrado |
| Recuperação testada com a chave offline | Parcial | Feita uma vez à mão (16/11). O `restore-test.sh` só restaura a cópia local em claro |
| Rotação das chaves age | Em falta | Sem procedimento |
| Cópias protegidas contra quem controle o servidor | Em falta | O token das cópias pode apagá-las (`backup.sh` apaga as antigas). Sem bloqueio no bucket |

## 4. Arquitectura proposta

### 4.1 Segredos no servidor

- **`/etc/versao-studio/secrets/`**: `root:root`, 711 (atravessável, não listável). Um ficheiro por segredo, sem quebra de linha.

| Ficheiro | Dono:grupo e modo | Montado em |
|---|---|---|
| `better_auth_secret` | `root:1000` 440 (o `node` da imagem) | `app` |
| `database_url_app` | `root:1000` 440 | `app` |
| `r2_files_secret_access_key` | `root:1000` 440 | `app` |
| `resend_api_key` | `root:1000` 440 (vazio = sem e-mail; ADR-020) | `app` |
| `turnstile_secret_key` | `root:1000` 440 (vazio = o servidor não confirma o Turnstile; ADR-032 §2.3) | `app` (e `auth-tools`, sem Internet, que valida a mesma configuração) |
| `appypay_client_id`, `appypay_client_secret`, `appypay_reference_key`, `appypay_webhook_secret` | `root:1000` 440 (vazios = pagamentos desligados; ADR-046 §3; postos pelo `deploy/configure-payments.sh`, os quatro de uma vez; o do aviso é gerado pelo script e mostrado uma vez) | `app` (e `auth-tools`, sem Internet, que valida a mesma configuração). `payments-tools` (tarefa de reconciliação) monta só os três primeiros, sem o do aviso |
| `pg_owner_password`, `pg_app_password` | `root:70` 440 (o `postgres` da imagem) | `postgres` |
| `migration_database_url` | `root:1000` 440 | `migrate` |
| `pg_scanner_password` | `root:1000` 440 (fase 8, ADR-022) | Nenhum: lido pelo `deploy/postgres/scanner-login.sh` no anfitrião, que activa o login do papel `versaostudio_scanner` pelo stdin do `psql` |
| `database_url_scanner` | `root:1000` 440 (mesmo valor que `pg_scanner_password`) | `file-scanner` |
| `r2_scanner_secret_access_key` | `root:1000` 440 (ADR-023: token próprio, só de leitura; vazio até `deploy/configure-r2-scanner.sh set`; o ID vai no `compose.env`) | `file-scanner` |
| `r2_backup.env` | `root:deploy` 440 | Nenhum contentor permanente: lido pelo `backup.sh` no anfitrião |
| `backup_age_recipient` | `root:deploy` 444 (é pública) | Nenhum |

- **Compose `secrets:`** por serviço: cada contentor só monta os seus. A app recebe `BETTER_AUTH_SECRET_FILE=/run/secrets/better_auth_secret` (e o mesmo para os outros), nunca o valor.
- **`env.ts`**:
  - lê `X_FILE` quando existe; em produção recusa arrancar se faltar um obrigatório;
  - recusa um segredo com menos de 32 caracteres, com valor de exemplo (`changeme`, o do `.env.example`, só um carácter repetido) ou com pouca entropia;
  - recusa `BETTER_AUTH_SECRETS` no ambiente: as versões vêm só do ficheiro.
- **Deixam de existir:** o `BETTER_AUTH_SECRET` em `app.env` e a cópia `shared/secrets/auth_secret`. O `app.env` fica só com configuração não secreta.
- **Valores:** os actuais são copiados para os ficheiros novos sem serem lidos, com uma excepção. O `BETTER_AUTH_SECRET` deve ser **gerado de novo** (`openssl rand`, 64 hex), porque a adenda o pede e hoje não há sessões nem 2FA. Isto altera uma credencial de produção e precisa da tua autorização.

### 4.2 Rotação do `BETTER_AUTH_SECRET`

- **O ficheiro** passa a ter versões, uma por linha `<versão>:<segredo>`, a primeira a actual. O `auth.ts` usa `secrets: [...]`, e o segredo legado é o da versão mais antiga.
- **Para rodar:**
  1. acrescentar a versão nova no topo e recriar a app;
  2. as sessões terminam e os 2FA continuam;
  3. um comando reescreve os segredos TOTP com a versão nova;
  4. retira-se a versão antiga.
- **Testes na base:** sessão e TOTP antes; rotação; sessão recusada; TOTP aceite; recifra; a versão antiga retirada não parte nada; um ficheiro mal formado impede o arranque.

### 4.3 Bootstrap do primeiro OWNER

- **Comando:** `deploy/bootstrap-owner.sh` no servidor. Exige um terminal, regista o utilizador do sistema e corre um contentor descartável da imagem `migrate`, com o segredo do Better Auth e o URL do dono montados só nesse contentor.
- **Perguntas no terminal:**
  - nome, e-mail, nome e slug da organização;
  - a palavra-passe duas vezes, sem eco, lida só do terminal. Nunca vem em argumento, ambiente ou ficheiro.
  - A política é a mesma da aplicação: 12 a 128 caracteres.
- **Criação:** pela instância do Better Auth da aplicação, com o mesmo `auth.ts`: hash com a função de palavra-passe do Better Auth (argon2id) e criação do utilizador e da conta pelo adaptador interno, que é o que o registo por e-mail usa. Deixa de haver inserções à mão no formato interno e o link com token.
- **Uma só transacção:**
  - bloqueio `pg_advisory_xact_lock`;
  - recusa se já houver organizações ou se o e-mail existir;
  - cria o utilizador, a conta, a organização e o OWNER;
  - grava no `AuditLog` (CRITICAL) o utilizador do sistema, a máquina e as opções, sem palavra-passe.
  - Se algo falhar, nada fica. A segunda execução recusa e explica que a inicialização está concluída.
- **Excepções que saem:**
  - `--allow-additional` desaparece: novas organizações não nascem pelo bootstrap;
  - `--reissue` passa a «redefinir a palavra-passe do OWNER» pelo mesmo terminal, e também fica auditado.
- **Na base:** retira-se ao papel da app o `EXECUTE` em `app_create_organization`.
- **No primeiro login:** o 2FA continua obrigatório. Sem TOTP configurado, a conta só chega à página de configuração.
- **Administrador da plataforma:** continua a não existir como papel. É quem tem SSH, e cada acção dele é auditada. Fica escrito no ADR-018.
- **Testes:** primeira execução, repetição, e-mail repetido, falha a meio sem restos, duas execuções em simultâneo, palavra-passe fraca recusada, sem terminal recusado, papel da app sem `app_create_organization`, nenhuma rota de registo, login com a palavra-passe definida e 2FA exigido.

### 4.4 Cópias cifradas e recuperação

- **Cada cópia leva um manifesto** `…dump.age.sha256` com:
  - SHA-256 do claro e do cifrado;
  - impressão da chave pública (`age1…`, SHA-256 12 caracteres) e a data.
- **Depois do envio,** o `backup.sh` confirma o tamanho e o SHA-256 do cifrado no R2.
- **Prova de recuperação repetível, `deploy/checks/offsite-restore-drill.sh`, a correr no Mac:**
  1. o servidor descarrega do R2 a cópia mais recente e envia só o ficheiro cifrado pelo SSH;
  2. o Mac decifra com a chave offline;
  3. confere o SHA-256 do manifesto e a versão da chave;
  4. restaura num Postgres descartável e corre as verificações do `restore-test.sh` (RLS, políticas, triggers, privilégios).
  - A chave privada nunca sai do Mac.
- **Rotação da chave age:** gerar o par novo no Mac e pôr a pública no servidor; a cópia seguinte já usa a nova. A privada antiga fica pelo menos 35 dias (a retenção no R2). A prova de recuperação corre com cada uma.
- **Protecção contra apagar (no Cloudflare, por ti):** uma regra de bloqueio no bucket `versaostudio-backups`, por exemplo 30 dias. As cópias ficam imunes mesmo que o servidor seja comprometido, e a limpeza das de mais de 35 dias continua a funcionar. Não tem custo.

### 4.5 Fugas

- **Nginx:** formato de log sem a query string (`$uri` em vez de `$request_uri`).
- **Nginx, link de pagamento (ADR-046, 04/12):** o código de `/pagar/<código>` vai no caminho e dá acesso ao pedido; o
  registo leva `/pagar/-` e `/api/pagar/-/estado` (`map $uri $log_uri`). A página também não tem medição de visitas e
  envia `Referrer-Policy: no-referrer`.
- **gitleaks no CI**, com a versão fixa e o histórico completo.
- **`.dockerignore`** passa a excluir `*.pem`, `*.key` e `.claude`.
- **`verify.sh`:**
  - permissões de `/etc/versao-studio/secrets`;
  - nenhum segredo no `docker inspect` da app;
  - cada contentor só com os seus segredos;
  - nenhum segredo na imagem.

## 5. Ordem de execução proposta

1. **Gestão de segredos (4.1, 4.2, 4.5):** código, testes, CI. Depois, com autorização: criar `/etc/versao-studio/secrets`, gerar o `BETTER_AUTH_SECRET` novo, copiar os restantes sem os ler, deploy e `verify.sh`.
2. **Bootstrap (4.3):** código e testes. Depois tu crias o primeiro OWNER no servidor e configuras o 2FA.
3. **Cópias (4.4):** manifesto, prova de recuperação no Mac e procedimento de rotação.
4. **Relatório da fase** com evidência e pedido de aprovação.

## 6. Decisões pedidas ao responsável

1. **Aprovar esta arquitectura,** incluindo a mudança da palavra-passe do OWNER do link para o terminal, que é o que a adenda pede e acaba com o token no log.
2. **Autorizar gerar um `BETTER_AUTH_SECRET` novo em produção.** Hoje não há utilizadores, sessões nem 2FA.
3. **Criar a regra de bloqueio no bucket das cópias**, no painel do Cloudflare.
4. **Do teu lado (P-7):** guardar a chave privada age no gestor de palavras-passe e numa segunda cópia física.
