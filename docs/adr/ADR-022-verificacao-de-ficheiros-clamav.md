# ADR-022 — Verificação de cada ficheiro no servidor: SHA-256 e antivírus (ClamAV)

**Data:** 2026-11-20 · **Estado:** aceite (fase 8 aprovada pelo responsável a 2026-11-20, decisões
D1 a D6 da [proposta](../roadmap/storage-fase-8-proposta.md))
**Substitui:** [ADR-016](ADR-016-armazenamento-r2.md) §2.5 (o SHA-256 deixa de ser só declarado).
**Cumpre:** [ADR-019](ADR-019-download-livro-razao-e-csp.md) §4 (os dois pendentes antes de um
cliente poder enviar ficheiros).
**Complementa:** ADR-018 (segredos em ficheiros), ADR-021 (eliminação em dois passos), ADR-011
(imagens fixas).
**Parcialmente substituído por:** [ADR-023](ADR-023-ajustes-verificacao-rollback-token.md)
(20/11: §2.4 nos limites de tamanho, §2.5 no token do R2, riscos 1 e 3 do §3) e por
[ADR-024](ADR-024-nao-analisado-por-origem.md) (20/11: D2, um `NOT_SCANNED` de um cliente já não se
descarrega como um `CLEAN`).
**Migração:** [`007-seguranca-st8.md`](../migrations/007-seguranca-st8.md) ·
**Plano:** [`storage-r2-tasks.md`](../roadmap/storage-r2-tasks.md), fase 8

---

## 1. Contexto

- O browser envia directamente para o R2 (ADR-016). O servidor confirmava o MD5 de cada parte e o
  tipo pelos primeiros 64 KiB, mas o **SHA-256 era o que o browser dizia** e **ninguém procurava
  vírus**. Um master enviado por um cliente chegaria à equipa sem verificação (ADR-019 §4).
- O ADR-016 §2.5 rejeitou o SHA-256 no servidor para não passar 5 GB pela VPS. Lido **em fluxo**,
  o ficheiro passa pela memória do verificador em blocos e nunca fica no disco do servidor; o
  único disco usado é o temporário do clamd (§2.4), apagado a cada análise.
- O responsável aprovou a 20/11: ClamAV na CPX32 com as assinaturas oficiais (D1), 2 GB por
  ficheiro para clientes (D2), ninguém descarrega antes do resultado (D3), ficheiro bloqueado
  eliminado logo e sem restauro (D4), papel da base próprio do verificador (D5), sem Infrequent
  Access (D6).

## 2. Decisões

### 2.1 Estado da verificação em cada ficheiro

| `scanStatus` | Quando | Download e entregável | Restaurar |
|---|---|---|---|
| `PENDING` | Depois da conclusão do envio (o trigger obriga) | Não (D3) | — |
| `CLEAN` | SHA-256 igual ao declarado e sem vírus | Sim, com as regras da fase 6 | Sim |
| `NOT_SCANNED` | Acima de 2 GB (só a equipa, D2); SHA-256 verificado | Sim | Sim |
| `BLOCKED` | Vírus, ou limites do antivírus excedidos | **Nunca** | **Nunca** |
| `CHECKSUM_MISMATCH` | SHA-256 diferente do declarado | **Nunca** | **Nunca** |
| `ERROR` | 3 tentativas falhadas (R2 ou clamd) | Não | — |

- `PENDING` sai uma só vez; `ERROR` → `PENDING` só por pedido («Repetir a verificação»,
  `file:update`, função `app_request_rescan`).
- `BLOCKED` → eliminação lógica no mesmo instante, prazo normal de 30 dias (ADR-021), auditoria
  CRITICAL. `CHECKSUM_MISMATCH` fica visível e sem eliminação automática (quem enviou volta a enviar).
- O nome da assinatura só aparece à equipa (biblioteca). Um cliente vê «Este ficheiro ainda está em
  verificação» ou «Este ficheiro está bloqueado», sem o nome do vírus.
- A ordem da decisão (`decideScan`, domínio): vírus → BLOCKED; erro do clamd → nova tentativa;
  SHA-256 ou número de bytes diferentes → CHECKSUM_MISMATCH; sem veredicto e acima de 2 GB →
  NOT_SCANNED; limites → BLOCKED; senão CLEAN. Um vírus num ficheiro com SHA-256 errado é BLOCKED
  (o mais grave ganha).

### 2.2 Quem escreve o resultado (D5)

- **Papel `versaostudio_scanner`**, sem privilégios em tabelas. Só `EXECUTE` em três funções
  `SECURITY DEFINER`: `scanner_claim()`, `scanner_record(...)` e `scanner_fail(...)`. Cada uma toca
  só o que precisa, regista `FileAccessLog` e `AuditLog` (`actorType` SYSTEM) e recusa estados que
  não conhece (`22023`).
  - **Desvio da proposta:** a proposta dava ao papel `SELECT`/`UPDATE` por coluna e `INSERT` nos
    registos. Com funções, o papel não lê nomes de ficheiros nem dados de clientes, e a regra de
    «uma vez só» fica num sítio.
- **A app perde o `UPDATE` das seis colunas da verificação** (privilégio por coluna), mas mantém o
  `INSERT` na tabela: o Prisma envia todas as colunas com valor por omissão num `create`, e um
  `INSERT` por coluna partia o envio. O trigger `file_object_scan_guard` obriga um `INSERT` a nascer
  `PENDING` e sem resultado.
- **A palavra-passe** é um segredo novo (`pg_scanner_password` e `database_url_scanner`, com o mesmo
  valor), criado no servidor por `sudo deploy/setup-secrets.sh install` (ADR-018). A migração cria o
  papel sem login; o `deploy.sh` activa-o em cada deploy com `deploy/postgres/scanner-login.sh`, que
  passa o valor pelo stdin do `psql`, numa sessão sem registo de instruções.

### 2.3 Fila na base

- `scanner_claim()` reserva um ficheiro (`FOR UPDATE SKIP LOCKED`, o mais antigo primeiro) e conta a
  tentativa. Reserva de 2 h: um verificador que morra a meio deixa o ficheiro voltar à fila.
- Até 3 tentativas, a 5 minutos umas das outras; à 3.ª falha, ou com a reserva expirada na 3.ª,
  `ERROR` com auditoria WARNING.
- Dois verificadores ao mesmo tempo nunca tratam o mesmo ficheiro (provado em teste).

### 2.4 Antivírus na CPX32 (D1)

- **Contentor `clamav`**: imagem oficial `clamav/clamav:1.4.7_base-debian13-slim`, fixa por digest
  (a mesma no CI). `clamd` e `freshclam` no `/init` da imagem, a baixar para o utilizador `clamav`.
  Capacidades só para o arranque: `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETUID`, `SETGID`.
- **Redes:** `scan` (interna, sem saída) com o verificador; `clamav_updates` só para o `freshclam`
  descarregar de `database.clamav.net` (ficheiros `.cvd` assinados, a assinatura verificada pelo
  próprio `freshclam`). Nenhuma porta publicada.
- **`clamd.conf`** (em `deploy/clamav/`, montado só de leitura; invariantes em
  `tests/tooling/scan-config.test.ts`): `StreamMaxLength` e `MaxFileSize` 2000 MiB (≥ 2 GB),
  `MaxScanSize` 4000 MiB (**substituído pelo ADR-023 §2.3: 2000 MiB, e os alertas de tamanho dão
  `NOT_SCANNED`**), recursão 16, 10 000 ficheiros por arquivo, 30 min por análise,
  `AlertExceedsMax yes` (passar um limite dá `Heuristics.Limits.Exceeded.*` → BLOCKED),
  `ConcurrentDatabaseReload no` (sem segunda base em memória ao actualizar),
  `TemporaryDirectory /scantmp`. O `freshclam` tem `TestDatabases no` (testar carregaria a base
  outra vez, ~1 GB a mais).
- **Temporários:** o clamd escreve cada stream do `INSTREAM` num ficheiro temporário e apaga-o no
  fim (provado: `/scantmp` vazio depois de cada análise nos testes). Volume `clamav_tmp` em disco,
  porque um tmpfs de 2 GB contaria na RAM do contentor. O arranque do contentor esvazia-o.
- **Memória medida (local, 20/11, assinaturas oficiais completas):** 962 MiB com o clamd parado
  à espera; limite de 1750 MiB.

### 2.5 Verificador (`file-scanner`)

- Processo contínuo (`scripts/ops/file-scanner.ts`, na imagem `migrate`), um ficheiro de cada vez.
  Lê do R2 com o token dos ficheiros que já existe (D5; **substituído pelo ADR-023 §2.2: token próprio,
  só de leitura**), em blocos; calcula o SHA-256 enquanto envia
  ao clamd. Acima de 2 GB não envia ao clamd: só lê para o SHA-256 (`NOT_SCANNED`).
- Contentor só de leitura, `/tmp` em tmpfs, sem capacidades, 256 MiB. Monta só
  `database_url_scanner` e `r2_files_secret_access_key`.
- Com o clamd em baixo **não reserva** ficheiros: cada reserva gasta uma tentativa, e uma paragem de
  15 minutos punha tudo em `ERROR`. Com o R2 em baixo gasta tentativas (é raro e fica visível).
- Batimento em `/tmp/heartbeat` a cada 15 s (healthcheck do contentor); o progresso vê-se na base
  (`monitor.sh`: `PENDING` há mais de 30 min). **Desvio da proposta:** sem o ficheiro
  `shared/last_file_scan`; o contentor é só de leitura e o healthcheck chega.
- Registos: uma linha por ficheiro (id abreviado, estado, duração, tamanho, tentativa). Nunca o nome
  do ficheiro, a chave, URLs ou credenciais; o motivo de uma falha é um código («R2 ou antivírus
  indisponível (ECONNREFUSED)»), nunca a mensagem do SDK.

### 2.6 Downloads, entregáveis e biblioteca

- O download verifica o estado **antes** da regra financeira (um ficheiro por verificar não gasta
  downloads do limite). `409` com `not_verified` ou `blocked`; `SCAN_PENDING`/`SCAN_BLOCKED` no
  `FileAccessLog`.
- A base recusa publicar um entregável, ou associar-lhe um ficheiro, que não seja `CLEAN` nem
  `NOT_SCANNED` (`file_not_verified`). Um envio novo para um entregável já publicado é aceite e só
  se descarrega depois de verificado.
- **D2:** um cliente com `file:upload` envia no máximo 2 GB por ficheiro (`maxUploadBytes`); a
  equipa mantém o máximo da política (5 GB).
- **Limites de frequência na biblioteca** (renomear, categoria, mover, eliminar, restaurar,
  eliminação definitiva, categorias): 60 por minuto por utilizador, chave
  `files:library:<utilizador>`, no Redis. Um pedido recusado por permissão não gasta o limite.

### 2.7 Retenção (D6)

Sem Infrequent Access por agora (reavaliar com 3 meses de uso real). Multipart como está (tarefa
horária e regra de 7 dias). `Deliverable.purgeAt` passa para a página dos entregáveis.

## 3. Riscos aceites

| Risco | Porquê se aceita | O que o limita |
|---|---|---|
| ~~**Um membro de um arquivo acima do `MaxFileSize` é saltado em silêncio**~~ (**fechado pelo ADR-023 §2.3**: era só o ZIP, e de 2000 a 4000 MiB) | O membro tem de ter mais de 2000 MiB dentro de um arquivo; não há forma de o ClamAV o analisar | O arquivo inteiro acima do limite já é `NOT_SCANNED` ou BLOCKED; `MaxScanSize` e `MaxFiles` dão BLOCKED |
| Ficheiros da equipa acima de 2 GB não são analisados (D2) | Limite do próprio ClamAV | Só a equipa; o SHA-256 é verificado; o estado diz «Não analisado» |
| ~~O token do R2 do verificador também escreve (D5)~~ (**fechado pelo ADR-023 §2.2**) | Um token só de leitura obriga a criar outro na Cloudflare | O verificador só chama `GetObject`; contentor fechado |
| O stream acima do `StreamMaxLength` às vezes chega como «indisponível» e não como «limite» | O clamd fecha a ligação com dados por ler | Nunca acontece em produção: o verificador não envia mais de 2 GB (< 2000 MiB) |
| ClamAV 1.4.7 publicado a 18/11, antes das duas semanas do ADR-011 | Corrige 4 CVE do 1.4.6 | **Excepção aprovada pelo responsável a 20/11** («Allow 1.4.7 now»), só para esta versão e o digest fixado; a próxima versão volta a cumprir as duas semanas |

## 4. Alternativas rejeitadas

| Alternativa | Porquê não |
|---|---|
| Serviço externo de análise | Enviaria ficheiros de clientes a terceiros; custo (D1) |
| Outra VPS para o antivírus | Custo; ADR-015 |
| Copiar o ficheiro para o disco da VPS e analisar | O princípio de os bytes não ficarem no servidor (ST-8.4) |
| Dar ao papel do verificador `UPDATE` nas colunas | Leria e escreveria mais do que precisa; as funções guardam a regra «uma vez só» |
| Restringir o `INSERT` da app por coluna | Partia o `create` do Prisma; o trigger faz o mesmo |
| Deixar a equipa descarregar antes do resultado | Contra D3 |

## 5. Consequências

- Antes de conceder `file:upload` a `CLIENT` já não falta nada do ADR-019 §4; continua a ser uma
  decisão do responsável (o teste em `tests/domain/permissions.test.ts` mantém-se).
- Memória reservada na CPX32: +2 GiB em limites (`clamav` 1750 MiB, `file-scanner` 256 MiB). Ver
  [capacity.md](../operations/capacity.md).
- Saída nova do servidor: `database.clamav.net` (HTTPS), só do contentor `clamav`.
