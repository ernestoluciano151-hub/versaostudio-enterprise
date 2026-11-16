# ADR-014 — Autenticação da equipa com Better Auth, MFA obrigatório e RBAC

**Data:** 2026-11-16 · **Estado:** proposto (Etapa 6)
**Complementa:** ADR-007 (autenticação), ADR-008/009 (RBAC), ADR-011 §2.3 (Better Auth), ADR-013 (RLS).
**Fonte:** `src/infra/auth/` · `src/domain/identity/` · `src/application/identity/` · `src/app/(admin)/` ·
migração `20261117090000_auth_etapa6` · testes em `tests/domain/`, `tests/db/` e `tests/e2e/`.

---

## 1. Âmbito desta etapa

**Entra:** login da equipa (e-mail + palavra-passe + TOTP obrigatório), sessões em base de dados
revogáveis, bloqueio progressivo e limites de tentativas, recuperação e alteração de palavra-passe,
convites (é o único «registo»: não há registo aberto), primeiro OWNER, matriz de permissões
(11 papéis × 73 permissões) com `requirePermission`, mudança de papel e desactivação com efeito
imediato, auditoria (`AuthEvent` e `AuditLog`).

**Fica para depois, com motivo:**

| O quê | Porquê | Quando |
|---|---|---|
| Login de clientes por magic link e portal `/cliente` | O portal não existe ainda. O envio depende do Resend e de SPF/DKIM/DMARC (VOL01 §12). Activá-lo antes abriria uma via de sessão sem TOTP que não é precisa | Etapa do portal |
| Envio real de e-mails (recuperação, avisos ao titular) | Sem chave do Resend nem domínio de envio verificado (pendência do responsável). O código usa uma porta de e-mail; sem fornecedor configurado, a recuperação recusa e diz porquê, em vez de fingir que enviou | Quando o Resend estiver configurado |
| Cloudflare Turnstile | Não há conta configurada; o bloqueio progressivo e os limites cobrem o risco nesta fase | Antes de abrir o portal ao público |
| Concessões pontuais na interface | O modelo e a regra existem (coluna, domínio, testes); falta só o ecrã | Backoffice (Etapa 7/8) |

## 2. Decisões

### 2.1 Better Auth 1.7.15, versão exacta
- É a versão validada no ADR-011; a mais recente tinha 2 dias à data desta etapa.
- Adaptador Prisma sobre o cliente da aplicação (`versaostudio_app`). As tabelas de identidade
  não têm RLS (ADR-013 §2.1).
- **Sem registo aberto** (`disableSignUp`). As contas nascem de convites ou do arranque do
  primeiro OWNER.

### 2.2 Palavras-passe
- argon2id com os parâmetros OWASP de `authentication.md` §2: 19 MiB, 2 iterações, paralelismo 1,
  saída de 32 bytes.
- Implementação em `@node-rs/argon2` (binário pré-compilado, sem `node-gyp`), ligada ao Better Auth
  por `emailAndPassword.password.hash/verify`. O *scrypt* por omissão da biblioteca não é usado.
- **Política:** 12 a 128 caracteres e sem regras de composição. Recusa senhas comuns depois de
  normalizar: minúsculas, sem dígitos nem símbolos finais, `@→a`, `0→o`, `1→i`, `3→e`, `$→s`.
- A lista desta etapa é reduzida. A lista de 10 000 continua por carregar (§5).

### 2.3 Sessões e cookies
- **Sessões em base de dados.** O cookie leva só o token assinado.
  - Inactividade de 8 h: `expiresIn` = 8 h, renovado a cada hora de uso.
  - Duração absoluta de 12 h: verificada pela aplicação em cada pedido a partir de `createdAt`,
    porque a biblioteca não tem limite absoluto.
- **Nomes dos cookies:** `__Host-versaostudio.*` em HTTPS, com `Secure`, `HttpOnly`,
  `SameSite=Lax`, `Path=/` e sem `Domain`. Para isso desliga-se o prefixo `__Secure-` da biblioteca
  e o nome é fixado. Em `http://localhost` o nome fica sem prefixo.
- **Sem cache de sessão no cookie.** Cada pedido consulta a base, para que uma revogação conte no
  pedido seguinte (authentication.md §4).
- **Tokens de verificação** (recuperação, 2FA pendente) guardados com hash
  (`verification.storeIdentifier = "hashed"`).

### 2.4 MFA obrigatório para a equipa
- **Plugin `twoFactor`:**
  - TOTP de 6 dígitos, 30 s, emissor «Versao Digital»;
  - 10 códigos de recuperação de 10 caracteres;
  - bloqueio após 5 falhas durante 15 min.
- **Quem tem 2FA activo** não recebe sessão ao entrar com palavra-passe. Recebe um desafio de
  10 min, e só a verificação TOTP cria a sessão, que é nova e portanto já rodada.
- **Quem ainda não tem 2FA** (primeiro acesso) recebe uma sessão que só abre
  `/admin/configurar-mfa`. Activar exige a palavra-passe e um código válido.
- **Invariante, verificada em cada pedido ao `/admin`:** utilizador da equipa ⇒
  `twoFactorEnabled`. Se não, só a página de configuração.
- **«Confiar neste dispositivo» é recusado:** um hook rejeita `trustDevice`. O MFA não se salta
  durante 30 dias.
- **Desvio ao `authentication.md`:**
  - os códigos de recuperação ficam **cifrados** (AES-256-GCM, chave derivada de
    `BETTER_AUTH_SECRET`), não com hash argon2id, porque é o formato da biblioteca;
  - o segredo TOTP também fica cifrado.
  - **Perder `BETTER_AUTH_SECRET` invalida todos os TOTP (risco A5):** a chave tem de ser guardada
    como a chave `age` (P-7).

### 2.5 Bloqueio e limites de tentativas
- **Bloqueio progressivo por IP + conta** (authentication.md §8):
  - 5 falhas = 1 min; 6 = 5 min; 7 = 15 min; 8 ou mais = 60 min. Um sucesso repõe o contador.
  - Política no domínio (`lockout-policy.ts`), contadores no Redis.
  - Durante o bloqueio, mesmo a senha certa é recusada.
- **Limites da biblioteca, no Redis:**
  - entrar: 10/min por IP;
  - pedir recuperação: 3/h por IP;
  - 2FA: 3 por 10 s.
  - O Nginx mantém 5/min com rajada de 10 em `/api/auth/` (Etapa 4).
- **Limite por e-mail na recuperação:** 3/h, no hook.
- **IP do cliente:** só de `X-Real-IP`, que o Nginx escreve. A app não está exposta directamente.

### 2.6 Autorização (RBAC)
- **Matriz:** `src/domain/identity/permissions.ts` é a matriz de `docs/security/rbac.md`.
  - Valores: `all` (✅), `own` (🔒, apenas registos próprios ou atribuídos) ou ausente (—).
  - Um teste lê a tabela do documento e compara as 803 células. Uma diferença faz falhar o CI.
- **`requirePermission(actor, permission)`** é a única função que autoriza.
  - Lança `ForbiddenError` (403).
  - Devolve o âmbito; com `own`, o caso de uso tem de filtrar por posse.
- **Concessões pontuais:** `Membership.grantedPermissions`.
  - Só acrescentam, nunca retiram.
  - Valores validados contra o catálogo, também na base (CHECK).
- **Actor** = sessão válida + utilizador activo + membership activa na organização da sessão. Tudo é
  resolvido no servidor em cada pedido, pela função `app_user_memberships`. Nada vem do cookie.
- **Organização activa:** `Session.activeOrganizationId`. Com uma só organização, escolhe-se
  sozinha.
- **Três camadas:**
  1. o `proxy.ts` (o antigo middleware) só redirecciona quem não tem cookie;
  2. o layout `/admin` exige actor, papel da equipa e MFA;
  3. os casos de uso chamam `requirePermission`.
  - Um teste prova que um cookie forjado passa o `proxy.ts` e é recusado no layout.

### 2.7 Mudanças de papel, desactivação e revogação
- **Mudar papel, desactivar membro ou desactivar utilizador:** apaga as sessões desse utilizador na
  mesma transacção e regista `AuditLog` (CRITICAL nas mudanças de papel).
- **Limites ao que cada um pode fazer:**
  - só o OWNER atribui ou retira OWNER;
  - um ADMIN não altera um OWNER;
  - ninguém altera o próprio papel;
  - a regra «pelo menos um OWNER» continua na base (ADR-013 §3).
- **Revogar sessões:** o titular revoga uma sessão ou todas as outras; quem tem `session:revoke_any`
  revoga as de outro membro da mesma organização.

### 2.8 Convites e primeiro OWNER
- **O convite:**
  - token de 32 bytes; na base só o SHA-256;
  - válido 7 dias, uso único, revogável;
  - o papel convidado não pode exceder o de quem convida.
- **O link é mostrado uma vez a quem convida,** para o enviar pelo canal habitual (WhatsApp). Não
  depende de e-mail.
- **A aceitação é uma transacção só:** utilizador, conta com hash argon2id, membership e convite
  marcado como aceite.
- **Procurar o convite pelo hash, antes de haver contexto,** exige uma função SECURITY DEFINER
  (`app_find_invitation`). Era o risco 4 do ADR-013.
- **Primeiro OWNER:** `scripts/bootstrap-owner.mjs`, corrido pelo responsável no servidor.
  - Cria o utilizador, a organização e a membership OWNER.
  - Imprime **só no terminal de quem corre** um link de definição de palavra-passe válido 60 min.
  - Não há palavras-passe temporárias.

### 2.9 Auditoria
- **`AuthEvent`** (só de acrescentar), escrito pelos hooks:
  - login com sucesso e falhado;
  - bloqueio;
  - logout;
  - 2FA verificado, falhado, activado e desactivado;
  - código de recuperação usado;
  - pedido e conclusão da recuperação;
  - alteração de palavra-passe;
  - sessões revogadas;
  - mudança de papel;
  - acesso negado.
- **Nunca regista** senhas, hashes, segredos, códigos ou tokens.
- **`AuditLog`** fica para as acções administrativas.

## 3. Alternativas rejeitadas
- **Plugin `organization` do Better Auth:** o nosso modelo já tem `Membership`, com RLS, a regra do
  OWNER e 11 papéis próprios. Duplicaria a fonte de verdade.
- **Plugin `admin` do Better Auth:** tem papéis próprios (`admin`/`user`) e operações sem
  `requirePermission`.
- **Cache de sessão em cookie:** poupa uma consulta, mas a revogação deixaria de ser imediata.

## 4. Consequências
- **Positivas:**
  - nenhuma criptografia caseira; a biblioteca trata tokens, cookies, TOTP e os desafios;
  - a regra de negócio (papéis, organizações, posse) fica no nosso domínio e na base.
- **Negativas:**
  - uma consulta à base por pedido autenticado;
  - `BETTER_AUTH_SECRET` passa a ser crítica (cifra os TOTP) e entra no procedimento de cópia de
    segredos.

## 5. Riscos remanescentes
- **Sem envio de e-mail:**
  - um utilizador da equipa que perca a senha precisa de um novo link gerado por um OWNER;
  - o titular não é avisado por e-mail de alterações sensíveis.
- **Lista de senhas comuns reduzida.**
- **Sem CSP** no Nginx (Etapa 7, com o frontend).
