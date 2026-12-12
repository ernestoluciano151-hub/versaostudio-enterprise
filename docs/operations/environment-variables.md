# 11 — Variáveis de ambiente e gestão de segredos

Ficheiro de referência: [`.env.example`](../../.env.example)

---

## 1. Regra fundamental

**Tudo o que tem prefixo `NEXT_PUBLIC_` fica visível no browser.** Não é uma configuração de
privacidade — é código-fonte enviado ao cliente. Chaves secretas com esse prefixo estão
comprometidas no momento do deploy.

| Tipo | Prefixo | Exemplo |
|---|---|---|
| Público (browser) | `NEXT_PUBLIC_` | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |
| Secreto (servidor) | sem prefixo | `STRIPE_SECRET_KEY`, `EMIS_GPO_FRAME_TOKEN` |

---

## 2. Validação no arranque

A aplicação **não arranca** com configuração inválida. Falhar cedo e alto é preferível a
descobrir a meio de um pagamento que uma variável estava em falta.

> **Estado actual (P-7, 18/11):** o esquema em vigor está em `src/infra/config/env.ts` e valida
> `APP_URL`, `DATABASE_URL`, `REDIS_URL`, `BETTER_AUTH_SECRET` e as quatro `R2_FILES_*` (§2.1).
> Os segredos (`BETTER_AUTH_SECRET`, `DATABASE_URL`, `R2_FILES_SECRET_ACCESS_KEY`) chegam em produção
> **só por ficheiro** (`<NOME>_FILE=/run/secrets/…`, Docker secrets montados de
> `/etc/versao-studio/secrets`, `src/infra/config/secrets.ts`): a app recusa arrancar se vierem do
> ambiente, se `<NOME>` e `<NOME>_FILE` vierem os dois, se o ficheiro não se ler, ou se o
> `BETTER_AUTH_SECRET` for curto (< 32), de exemplo (`changeme`, `example`…) ou de baixa entropia.
> `BETTER_AUTH_SECRETS` e `AUTH_SECRET` (que o Better Auth também leria) são recusadas sempre.
> O `BETTER_AUTH_SECRET` tem versões, uma por linha `<versão>:<segredo>`, a actual primeiro
> (§4.2). Fora de produção continua a aceitar o valor directo no `.env.local`. A validação corre **no arranque do servidor** (`src/instrumentation.ts`), não no
> build: com uma variável em falta ou mal formada o processo termina com código 1 e o log diz só o
> **nome** da variável, nunca o valor; o health check falha e o deploy volta à versão anterior. O bloco
> abaixo é o alvo para quando os pagamentos e o e-mail entrarem; as restantes variáveis só passam a
> obrigatórias na etapa que as usa.

### 2.0 Envio de e-mail (`RESEND_API_KEY`, `EMAIL_FROM`, ADR-020)

| Variável | Onde | Regra |
|---|---|---|
| `RESEND_API_KEY` | `/etc/versao-studio/secrets/resend_api_key` (`RESEND_API_KEY_FILE`); vazio = desligado | `re_` + 16–200 caracteres; em produção só por ficheiro |
| `EMAIL_FROM` | `shared/app.env` | `Nome <endereço>` ou só o endereço, sem quebras de linha (ex.: `Versão Digital <nao-responder@mail.versaodigitallda.com>`) |

- **As duas ou nenhuma.** Sem nenhuma, a recuperação por e-mail diz que o envio não está configurado.
- Colocar, testar e desligar: `deploy/configure-email.sh set | test <e-mail> | status | off`
  (corre como `deploy`; a chave é lida sem eco e a app é recriada; se não arrancar, a configuração anterior é reposta).

### 2.0.0.1 Pedidos de orçamento (`SITE_ORGANIZATION_ID`, `LEADS_NOTIFY_TO`, ADR-032)

| Variável | Onde | Regra |
|---|---|---|
| `SITE_ORGANIZATION_ID` | `shared/app.env`; ausente = o formulário manda para o WhatsApp | O id da organização que recebe os pedidos (lido da base pelo script); a base confirma que existe em cada escrita |
| `LEADS_NOTIFY_TO` | `shared/app.env`; ausente = sem aviso | Endereço que recebe o aviso de cada pedido. Só com o envio de e-mail ligado (`RESEND_API_KEY` e `EMAIL_FROM`), senão a app não arranca |

- **Cópia e resposta ([ADR-044](../adr/ADR-044-contactos-da-empresa.md) D8):** o aviso leva cópia para a caixa
  comercial e, quando o pedido traz e-mail, responde-se a quem pediu. A cópia está no código (`QUOTE_COPY_TO`, em
  `src/domain/content/contacts.ts`), não numa variável: não há nada a pôr no servidor.
- Sem segredos. Colocar, ver e desligar: `deploy/configure-leads.sh set [<e-mail>] | status | off` (corre como
  `deploy`; com mais de uma organização, `SLUG=<slug>`). Se a app não ficar saudável, o `app.env` anterior é reposto.

### 2.0.0.2 Turnstile do formulário (`TURNSTILE_SECRET_KEY`, ADR-032 §2.3)

| Variável | Onde | Regra |
|---|---|---|
| `TURNSTILE_SECRET_KEY` | `/etc/versao-studio/secrets/turnstile_secret_key` (`TURNSTILE_SECRET_KEY_FILE`); vazio = o servidor não confirma o widget | `0x` + 16–128 caracteres; em produção só por ficheiro |

- A chave do site é pública e está no código (`src/domain/content/turnstile.ts`), como o token do Web Analytics.
  O segredo sem a chave do site no código não liga nada.
- Colocar, ver e desligar: `deploy/configure-turnstile.sh set | status | off` (corre como `deploy`). O `set` pede o
  segredo sem o mostrar, confirma-o na Cloudflare antes de gravar e repõe o anterior se a app não arrancar.
- Primeira vez num servidor: o ficheiro vazio tem de existir antes do deploy (`sudo deploy/setup-secrets.sh install`).

### 2.0.0.3 Pagamentos por referência (`PAYMENTS_GATEWAY` e `APPYPAY_*`, ADR-046 §3)

| Variável | Onde | Regra |
|---|---|---|
| `PAYMENTS_GATEWAY` | `shared/app.env`; ausente = pagamentos desligados | `appypay` em produção. Fora de produção, `fake` (gateway falso) ou `appypay-test` (ambiente de testes da AppyPay) |
| `APPYPAY_CLIENT_ID` | `/etc/versao-studio/secrets/appypay_client_id` (`APPYPAY_CLIENT_ID_FILE`) | 8 a 64 letras, algarismos ou «-» |
| `APPYPAY_CLIENT_SECRET` | `/etc/versao-studio/secrets/appypay_client_secret` (`APPYPAY_CLIENT_SECRET_FILE`) | 16 a 256 caracteres visíveis, sem espaços |
| `APPYPAY_REFERENCE_KEY` | `/etc/versao-studio/secrets/appypay_reference_key` (`APPYPAY_REFERENCE_KEY_FILE`) | 8 a 64 letras, algarismos ou «-». A chave da aplicação de referências; o método da cobrança é `REF_<chave>` |
| `APPYPAY_WEBHOOK_SECRET` | `/etc/versao-studio/secrets/appypay_webhook_secret` (`APPYPAY_WEBHOOK_SECRET_FILE`) | 32 a 128 letras, algarismos, «_» ou «-». O valor do cabeçalho `X-Webhook-Secret` que o aviso (webhook) traz. Gerado pelo `configure-payments.sh` e escrito no portal pelo responsável. Só a app o recebe: a tarefa de reconciliação não |

- **Os quatro valores vão juntos, e com `PAYMENTS_GATEWAY`.** Com um em falta, com valores sem gateway ou com
  gateway sem valores, a aplicação não arranca. Em produção os quatro só chegam por ficheiro.
- **Em produção só `appypay`; `appypay` só em produção.** O gateway falso e o ambiente de testes são recusados em
  produção, para dinheiro de teste nunca pagar uma dívida verdadeira. A AppyPay verdadeira é recusada fora de
  produção, para uma base de desenvolvimento nunca criar referências no banco. A regra está na validação do
  arranque (`src/infra/config/env.ts`) e outra vez na composição (`src/infra/payments/container.ts`).
- Colocar, conferir, ver, trocar o valor do aviso e desligar:
  `deploy/configure-payments.sh set | check | status | rotate-webhook | off` (corre como `deploy`). O `set` pede
  os três valores do portal sem os mostrar, pede um token à AppyPay com o identificador e o segredo antes de
  gravar (pedir um token não cria cobranças) e repõe os valores anteriores se a app não arrancar.
- **O valor do cabeçalho do aviso é gerado pelo script** (`openssl rand -hex 32`), na primeira vez que o `set`
  liga os pagamentos, e mostrado uma única vez no terminal, com o nome do cabeçalho (`X-Webhook-Secret`) e o
  endereço (`https://<domínio>/api/payments/appypay/webhook`), depois de a app arrancar com ele. O responsável
  escreve-o no portal, na aplicação de referências. Um `set` posterior mantém o valor que já existe; o
  `rotate-webhook` gera outro (para quando se perde ou se suspeita que foi visto). O script recusa gerá-lo se a
  saída não for um terminal, para nunca ir parar a um ficheiro ou a um registo.
- A chave da aplicação não se consegue conferir sem criar uma cobrança: um engano nela só aparece no primeiro
  pagamento. Um valor do aviso diferente do portal faz os avisos darem 401; os pagamentos confirmam-se na mesma
  pela tarefa de 5 em 5 minutos.
- **Tarefa de reconciliação** (`deploy/payments-reconcile.sh`, cron de 5 em 5 minutos, contentor `payments-tools`):
  recebe só `DATABASE_URL` e os três valores da consulta (`APPYPAY_CLIENT_ID`, `APPYPAY_CLIENT_SECRET`,
  `APPYPAY_REFERENCE_KEY`), lidos de ficheiro, e `PAYMENTS_GATEWAY` do `app.env`. Sem `PAYMENTS_GATEWAY=appypay`
  sai logo, sem arrancar nada. Também envia o comprovativo de pagamento ao cliente (ADR-046 D6, migração 027), por
  isso recebe `RESEND_API_KEY` (ficheiro `resend_api_key`, o mesmo do site) e `EMAIL_FROM` do `app.env`. Os dois vão
  juntos; sem nenhum, os comprovativos ficam na fila e a tarefa diz quantos esperam.
- **Avisos por e-mail das conversas** (ADR-048 Etapa 2; `deploy/conversation-notify.sh`, cron de 5 em 5 minutos,
  contentor `conversation-tools`): recebe só `DATABASE_URL` (ficheiro `database_url_app`) e `RESEND_API_KEY`
  (ficheiro `resend_api_key`, o mesmo do site), e `APP_URL` e `EMAIL_FROM` do `app.env`. Sem a chave e o remetente,
  a tarefa corre, não envia nem grava nada e diz quantos e-mails esperam. Não precisa de ficheiros novos.
- O segredo da API tem data de expiração no portal. O `check` pede um token com os valores guardados e diz só
  «aceites» ou o código do erro (`AADSTS7000215` é o segredo errado ou expirado).
- Primeira vez num servidor: os quatro ficheiros vazios têm de existir antes do deploy
  (`sudo deploy/setup-secrets.sh install`, que nunca substitui um ficheiro que já existe).
- Para desenvolver, `PAYMENTS_GATEWAY=fake` no `.env.local`. O roteiro no ambiente de testes do gateway corre
  fora do servidor, com `PAYMENTS_GATEWAY=appypay-test` e as credenciais de teste no `.env.local` de quem o faz.

### 2.0.1 IndexNow (`INDEXNOW_KEY`, ADR-030)

| Variável | Onde | Regra |
|---|---|---|
| `INDEXNOW_KEY` | `shared/app.env`; ausente = desligado | 32 caracteres hexadecimais minúsculos (`openssl rand -hex 16`) |

- **Não é um segredo:** fica publicada em `https://versaodigitallda.com/<chave>.txt`, como o protocolo exige. Mesmo
  assim fica fora do código e nunca em `NEXT_PUBLIC_*`.
- Colocar, ver e enviar à mão: `deploy/configure-indexnow.sh set | status | submit [caminhos…]` (corre como `deploy`;
  o `set` gera a chave, recria a app e confirma o ficheiro da chave; recusa substituir uma chave existente).
- O contentor `indexnow-tools` recebe só esta variável (exportada por quem o corre), nada mais do `app.env`.

### 2.1 Armazenamento de ficheiros (`R2_FILES_*`, ADR-016)

| Variável | Regra | Exemplo (fictício) |
|---|---|---|
| `R2_FILES_ENDPOINT` | URL `https://`; `http://127.0.0.1` ou `localhost` só fora de produção (S3 de teste) | `https://<id-da-conta>.r2.cloudflarestorage.com` |
| `R2_FILES_BUCKET` | Nome S3 em minúsculas (3–63) | `versaostudio-app` |
| `R2_FILES_ACCESS_KEY_ID` | 16–128 caracteres | do token `versaostudio-app-rw` |
| `R2_FILES_SECRET_ACCESS_KEY` | 32–256 caracteres | do token `versaostudio-app-rw` |

- **Todas ou nenhuma.** Sem nenhuma, a aplicação arranca sem armazenamento de ficheiros (quem precisar
  dele recebe «indisponível»). Só com algumas, não arranca.
- Ficam **só** em `/opt/versaostudio/shared/app.env` (600, `deploy`), colocadas pelo responsável. Nunca
  `NEXT_PUBLIC_*`, nunca no repositório, nunca no chat.
- Token e bucket **diferentes** dos das cópias (`secrets/r2_backup.env`, bucket `versaostudio-backups`).
  O `verify.sh` confirma, sem mostrar valores: 600 `deploy`, todas ou nenhuma, bucket e chave
  diferentes dos das cópias, endpoint `https://`.
- O CI constrói a aplicação com valores-canário nestas variáveis e falha se aparecerem no código do
  browser (`deploy/checks/bundle-secrets.sh`).
- Depois de as colocar ou mudar: `docker compose … up -d app` (ou o próximo `deploy.sh`) e confirmar
  `healthy`. Se a app não arrancar, `docker compose logs app` diz que variável está mal.
- **A chave chega à app como segredo Docker:** `/etc/versao-studio/secrets/r2_files_secret_access_key`
  (440), montado na app e no `storage-tools` (`R2_FILES_SECRET_ACCESS_KEY_FILE`). Foi criado uma vez pelo
  `setup-secrets.sh install` a partir do `app.env`. **Para mudar a chave, seguir o §4.1**, que escreve o
  ficheiro directamente; não voltar a correr o `setup-secrets.sh install`, que também gera um
  `BETTER_AUTH_SECRET` novo e termina todas as sessões.
- **`R2_FILES_ORIGIN`** (só o Nginx): não se escreve à mão. O `deploy.sh` deriva-a do `R2_FILES_ENDPOINT`
  e põe-na no `connect-src` da CSP; o Nginx é recriado quando muda (fase 6, ADR-019 §3).

### 2.2 Verificador de ficheiros (`file-scanner`, fase 8, ADR-022)

| Variável | Onde | Regra |
|---|---|---|
| `DATABASE_URL` | `/etc/versao-studio/secrets/database_url_scanner` (`DATABASE_URL_FILE`) | Tem de começar por `postgresql://versaostudio_scanner:`; criado por `sudo deploy/setup-secrets.sh install` com o mesmo valor de `pg_scanner_password` |
| `R2_FILES_ENDPOINT` / `R2_FILES_BUCKET` | as mesmas da app (`shared/app.env`) | Obrigatórias |
| `R2_FILES_ACCESS_KEY_ID` | `R2_SCANNER_ACCESS_KEY_ID` no `shared/compose.env` (o Compose substitui o da app) | **Token próprio, só de leitura** (ADR-023 §2.2): «Object Read only» só no bucket `versaostudio-app` (sugestão de nome: `versaostudio-app-scanner-ro`). 32 caracteres hexadecimais |
| `R2_FILES_SECRET_ACCESS_KEY` | `/etc/versao-studio/secrets/r2_scanner_secret_access_key` (`R2_FILES_SECRET_ACCESS_KEY_FILE`) | Do mesmo token; colocado por `deploy/configure-r2-scanner.sh set`, que lê os dois escondidos, recusa o token da aplicação e prova que só lê |
| `CLAMD_HOST` / `CLAMD_PORT` | `docker-compose.yml` | `clamav` e `3310` (rede interna `scan`) |
| `FRESHCLAM_CHECKS` | `docker-compose.yml` (contentor `clamav`) | `12`: actualizações das assinaturas por dia |
| `CLAMAV_MEM_LIMIT` | `shared/compose.env` (opcional) | Memória do `clamav`; por omissão `1750m` ([capacity.md](capacity.md)) |

Os limites do antivírus estão no `deploy/clamav/clamd.conf` (versionado), não em variáveis:
`StreamMaxLength`, `MaxFileSize` e `MaxScanSize` de 2000M, `MaxScanTime` de 30 min. O `deploy.sh` recria
o `clamav` quando o ficheiro muda. Os tempos de espera do verificador pelo clamd (120 s sem actividade;
depois do fim do envio, mais 250 ms por MiB) estão no código (`src/infra/storage/clamd.ts`).

O verificador não arranca (saída 2, sem mostrar valores) com outro papel da base ou sem as
`R2_FILES_*`. Nunca usa o token da aplicação: sem o token dele, não arranca, e o `deploy.sh` pára
antes de construir. A prova de só leitura (`dist/ops/r2-token-check.mjs`, no contentor) corre no
`verify.sh`.
- **Reconciliação diária (`storage-tools`, fase 4):** o contentor da tarefa usa as mesmas
  `R2_FILES_ENDPOINT`, `R2_FILES_BUCKET` e `R2_FILES_ACCESS_KEY_ID` do `app.env` e recebe só dois
  segredos: `database_url_app` (papel da aplicação, com RLS) e `r2_files_secret_access_key`. É
  validado por `parseStorageToolsEnv` (`src/infra/config/env.ts`), que não pede o
  `BETTER_AUTH_SECRET`, a cache nem o e-mail. Sem as `R2_FILES_*`, termina com o código 3 e não
  faz nada.

```ts
// lib/env.ts
import { z } from 'zod';

const server = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  DATABASE_URL: z.string().url(),
  DIRECT_DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  STRIPE_SECRET_KEY: z.string().startsWith('sk_'),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_'),
  EMIS_GPO_BASE_URL: z.string().url(),
  EMIS_GPO_FRAME_TOKEN: z.string().min(1),
  EMIS_GPO_POS_ID: z.string().min(1),
  EMIS_ALLOWED_IPS: z.string().transform((s) => s.split(',').map((x) => x.trim())),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  RESEND_API_KEY: z.string().startsWith('re_'),
  CRON_SECRET: z.string().min(32),
  DEFAULT_VAT_RATE_BPS: z.coerce.number().int().min(0).max(10_000),
});

const client = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url(),
  NEXT_PUBLIC_SITE_URL: z.string().url(),
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().startsWith('pk_'),
});

const parsed = server.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Variáveis de ambiente inválidas:',
    parsed.error.flatten().fieldErrors);
  throw new Error('Configuração inválida — a aplicação não arranca.');
}
export const env = parsed.data;
```

Regra adicional em produção: se `FEATURE_EMIS_ENABLED=true`, todas as variáveis `EMIS_*`
tornam-se obrigatórias. Um flag ligado com credenciais em falta é um erro de arranque.

---

## 3. Ambientes

| Variável | Local | Preview | Produção |
|---|---|---|---|
| `DATABASE_URL` | Postgres em Docker | BD de preview (dados anonimizados) | Postgres gerido com PITR |
| `STRIPE_*` | Chaves de teste | Chaves de teste | **Chaves live** |
| `EMIS_GPO_*` | Sandbox/mock | Sandbox | **Produção do adquirente** |
| `R2_FILES_*` | vazio, ou S3 de teste em `127.0.0.1` | — | bucket `versaostudio-app` (§2.1) |
| `SENTRY_DSN` | vazio | preenchido | preenchido |
| `LOG_LEVEL` | `debug` | `debug` | `info` |
| `FEATURE_MAINTENANCE_MODE` | `false` | `false` | comutável |

**Nunca** apontar preview para a base de dados de produção. Um `DELETE` sem `WHERE` num
ambiente de teste não deve poder destruir dados reais.

---

## 4. Rotação de segredos

| Segredo | Periodicidade | Procedimento |
|---|---|---|
| `BETTER_AUTH_SECRET` | 12 meses, ou já após suspeita | Assina as sessões e cifra os segredos TOTP e os códigos de recuperação. Rotação com versões em três passos (§4.2): termina todas as sessões, mas **os 2FA continuam válidos** (são recifrados com a versão nova). Não precisa de cópia fora do servidor |
| `STRIPE_SECRET_KEY` | Após incidente | Criar chave nova no dashboard, atualizar, revogar antiga |
| `STRIPE_WEBHOOK_SECRET` | Ao recriar o endpoint | Aceitar ambas durante a transição |
| `EMIS_GPO_FRAME_TOKEN` | Conforme o adquirente | Pedir ao banco; testar em sandbox antes |
| `R2_FILES_ACCESS_KEY_ID` / `R2_FILES_SECRET_ACCESS_KEY` | 12 meses, ou já após suspeita | §4.1 |
| `R2_SCANNER_ACCESS_KEY_ID` / `r2_scanner_secret_access_key` (verificador, só leitura) | 12 meses, ou já após suspeita | Criar um token novo «Object Read only» só em `versaostudio-app`; `deploy/configure-r2-scanner.sh set` (recria o verificador, prova que só lê e repõe o anterior se falhar); `deploy/checks/verify.sh`; revogar o antigo na Cloudflare |
| `r2_backup.env` (cópias) | 12 meses | Novo token só para `versaostudio-backups`; `deploy/configure-offsite-backup.sh` (testa o bucket e instala em `/etc/versao-studio/secrets`, root:deploy 440); correr `backup.sh` e confirmar a cópia no R2; revogar o antigo |
| Palavras-passe do Postgres | Após suspeita | `ALTER ROLE … PASSWORD` dentro do contentor e, em seguida, os ficheiros `pg_*_password` e os URLs (`database_url_app`, `migration_database_url`) com `sudo`; recriar `app`. Ensaiar fora de produção antes. **Verificador (`versaostudio_scanner`):** apagar `pg_scanner_password` e `database_url_scanner`, `sudo deploy/setup-secrets.sh install` (cria valores novos) e `deploy/deploy.sh` (o `scanner-login.sh` aplica a palavra-passe nova); depois recriar o verificador, que monta o ficheiro antigo até ser recriado: `docker compose … up -d --force-recreate file-scanner` |
| `CRON_SECRET` | 6 meses | Atualizar em `/opt/versaostudio/shared/` no servidor e reiniciar o contentor |

**Após qualquer suspeita de exposição:** rodar imediatamente, sem esperar pelo calendário.

### 4.1 Rotação do token dos ficheiros (`versaostudio-app-rw`)

Os URLs assinados já entregues ao browser usam a chave antiga e valem até 15 min (envio) ou 5 min
(download). Por isso a chave antiga só se revoga **depois** de 15 min com a nova em uso.

1. No Cloudflare (R2 → Manage API tokens): criar um token novo, **Object Read & Write só no bucket
   `versaostudio-app`**. O segredo só aparece uma vez: guardar no gestor de palavras-passe.
2. No servidor: em `/opt/versaostudio/shared/app.env` substituir **só** `R2_FILES_ACCESS_KEY_ID`
   (`R2_FILES_BUCKET` fica `versaostudio-app`); a chave secreta vai para
   `/etc/versao-studio/secrets/r2_files_secret_access_key`, escrita sem eco e sem a mostrar:
   `read -rs K && printf '%s\n' "$K" | sudo tee …/r2_files_secret_access_key.novo >/dev/null`, depois
   `sudo chown root:deploy`, `sudo chmod 440` e `sudo mv` para o nome final.
3. Recriar a app (`docker compose … up -d --force-recreate app`: o ficheiro montado só muda num
   contentor novo) e esperar `healthy`.
4. `deploy/checks/verify.sh`: secção «Armazenamento de ficheiros» toda em PASS. Se falhar
   «bucket dos ficheiros ≠ bucket das cópias» ou «chave dos ficheiros ≠ chave das cópias», foi usado
   o token das cópias: repor antes de continuar.
5. Prova funcional: `deploy/checks/r2-real-proof.sh` ([r2-real-bucket-proof.md](r2-real-bucket-proof.md));
   a partir da ST-5.1/ST-6.2, também um envio e um download pela aplicação.
6. Esperar 15 min e revogar o token antigo no Cloudflare. Repetir o passo 5. Registar a rotação
   (data, quem, motivo) na tabela abaixo.

Em caso de exposição, inverter: revogar primeiro (envios e downloads em curso falham e o browser
repete com URLs novos), depois passos 1–5.

Para comparar chaves sem as mostrar: `printf %s "$VALOR" | sha256sum | cut -c1-12` (impressão
digital curta, irreversível; nunca registar o valor).

| Data | Quem | Motivo | Token novo | Evidência |
|---|---|---|---|---|
| 17/11/2026 | Responsável (Cloudflare e `app.env`); verificação pelo agente | Ensaio da ST-2.2 | `versaostudio-app-rw-2026-11` | Chave mudou (impressão digital ≠ anterior); `verify.sh` 68/0; prova real 12/12 antes e depois de revogar o antigo ([QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md)) |


### 4.2 Rotação do `BETTER_AUTH_SECRET`

Comandos: [`deploy/README.md`](../../deploy/README.md) §4 (`deploy/rotate-auth-secret.sh add →
reencrypt → retire`). O ficheiro passa de `1:<a>` para `2:<b>\n1:<a>` (a versão 2 assina e cifra; a 1
ainda decifra), os 2FA são recifrados para a 2, e só então fica `2:<b>`. Provado em
`tests/db/auth-secret-rotation.test.ts` com o Better Auth real: sessão anterior recusada,
TOTP e código de recuperação válidos depois de retirar a versão 1, e falha do 2FA se a versão 1 for
retirada sem recifra.

---

## 5. Se um segredo for exposto

1. **Revogar primeiro, investigar depois.** A chave antiga deixa de servir em minutos.
2. Emitir nova credencial e fazer deploy.
3. Verificar registos de uso no provedor (Stripe, banco, Cloudflare) à procura de atividade
   não autorizada.
4. Se estava no Git: reescrever o histórico (`git filter-repo`) **e** assumir que continua
   comprometida — o histórico pode ter sido clonado.
5. Registar o incidente em `AuditLog` e escrever um post-mortem.

---

## 6. Prevenção

- `.env*` no `.gitignore` (exceto `.env.example`)
- `gitleaks` 8.30.1 no CI (job «Segredos»), em **todo o histórico** de todas as branches, com achados
  revistos em `.gitleaksignore` (um por impressão digital, com o motivo)
- Revisão de PR verifica variáveis novas em `.env.example` e em `lib/env.ts`
- Nenhum segredo em Slack, WhatsApp ou e-mail — no servidor só em `/etc/versao-studio/secrets/` (root,
  um ficheiro por segredo, montado só no contentor que o usa); nunca em `app.env`, variáveis de
  ambiente, argumentos de comandos ou registos
- Registos do Nginx sem query string (tokens de convite, reposição e descarga vão na query)
- `.dockerignore` exclui `.env*`, `*.pem`, `*.key`, `.claude/` e `dist/` do contexto de build
- Acesso às variáveis de produção limitado ao mínimo de pessoas, com registo

---

## 7. Notas por serviço

**EMIS GPO** — o `frameToken` de produção é emitido pelo banco adquirente após validação do
comerciante. **Pedir na Fase 0 do roadmap**, não quando o código estiver pronto: o prazo de
emissão é a dependência externa mais provável de atrasar o projeto. Os nomes exatos dos
parâmetros variam por adquirente — confirmar contra a documentação recebida.

**Stripe** — testar o webhook localmente com `stripe listen --forward-to
localhost:3000/api/payments/stripe/webhook`. O `whsec_` do CLI é diferente do de produção.

**R2** — buckets separados, cada um com o seu token: `versaostudio-app` (privado, ficheiros dos
clientes, ADR-016) e `versaostudio-backups` (só cópias cifradas). Ativos públicos do site, quando
existirem, terão bucket próprio. Nunca misturar.

**Resend** — verificar o domínio com SPF, DKIM e DMARC antes do lançamento. Sem isso, os
e-mails de confirmação vão para spam e o cliente pensa que a reserva falhou.
