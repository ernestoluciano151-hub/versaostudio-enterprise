# Fase 8 do armazenamento — Segurança, auditoria e retenção (proposta)

> **Estado:** **aprovada pelo responsável a 20/11/2026** («Aprovo D1–D6»: as seis decisões da §10
> como propostas). Decisões registadas no [ADR-022](../adr/ADR-022-verificacao-de-ficheiros-clamav.md).
> Implementada e testada localmente a 20/11; deploy, prova no bucket real e validação da interface
> por fazer. Desvios da proposta: ADR-022 §2.2 (funções em vez de privilégios por coluna para o
> verificador; `INSERT` de tabela para a app) e §2.5 (healthcheck em vez de `shared/last_file_scan`).
> Tarefas: ST-8.1 a ST-8.6 em [`storage-r2-tasks.md`](storage-r2-tasks.md).
> Base: [STORAGE-ARCHITECTURE.md](../STORAGE-ARCHITECTURE.md), [ADR-016](../adr/ADR-016-armazenamento-r2.md),
> [ADR-018](../adr/ADR-018-segredos-em-ficheiros-e-bootstrap-owner.md), [ADR-019](../adr/ADR-019-download-livro-razao-e-csp.md) §4,
> [ADR-021](../adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md), [capacity.md](../operations/capacity.md).

## 1. Requisitos

| Tarefa | O que entrega | Critério de aceite (do plano) |
|---|---|---|
| ST-8.5 | **SHA-256 calculado no servidor.** O objecto é lido do R2 em fluxo, sem ficar guardado na VPS, e comparado com o SHA-256 declarado pelo browser | Um SHA-256 declarado errado é detectado e o ficheiro fica bloqueado; custos aprovados |
| ST-8.6 | **Antivírus** de cada ficheiro enviado, antes de chegar à equipa ou a um cliente | O ficheiro de teste EICAR fica bloqueado; nenhum fornecedor novo sem autorização; custos aprovados |
| ST-8.1 | Bucket privado, chaves opacas, tipo e tamanho validados e limites de frequência, provados por uma bateria de testes de abuso | Testes de abuso e de ficheiros inválidos |
| ST-8.2 | Auditoria de envios, downloads, eliminações, quotas e permissões. **Nunca URLs assinados nem credenciais** nos registos | Teste que procura assinaturas e credenciais nos logs e na auditoria |
| ST-8.4 | Protecção da VPS: nenhum ficheiro pesado em contentores ou volumes | Verificação no `verify.sh` e em `capacity.md` |
| ST-8.3 | Retenção: multipart incompletos, arquivo, `purgeAt`; classe Infrequent Access avaliada com custos | Proposta de custos aprovada (D6) |

**O que já existe e só se prova melhor:** bucket sem acesso público, chaves `org/{org}/files/{id}`
geradas no servidor, extensão, assinatura do formato e tamanho verificados na conclusão (fase 5),
limites por utilizador nas rotas de envio e download, `FileAccessLog` com CHECK que recusa URLs
assinados, Nginx sem query string nos registos, multipart abortado pela tarefa horária e pela regra
de 7 dias do bucket.

**Fora desta fase:**
- **Dar `file:upload` ao `CLIENT`.** Esta fase cumpre as duas condições do ADR-019 §4. Conceder a
  permissão fica para quando houver portal de cliente, com decisão própria.
- **Retenção dos entregáveis** (`Deliverable.purgeAt`): ainda não há página de entregáveis nem
  entregáveis em produção (D6).
- Miniaturas e pré-visualização.

## 2. Riscos

| Risco | Mitigação |
|---|---|
| **Um ficheiro malicioso chegar à equipa ou a um cliente** | Nenhum download (equipa incluída) antes de o resultado da verificação sair (D3). Um ficheiro bloqueado não se descarrega, não entra num entregável e não se restaura |
| **O ClamAV não analisa ficheiros acima de 2 GB** (limitação do próprio ClamAV, no manual do `clamd.conf`); o máximo actual por ficheiro é 5 GB | Decisão D2. Proposta: limite de 2 GB por ficheiro para clientes; ficheiros da equipa acima de 2 GB ficam «não analisado (tamanho)», com o SHA-256 verificado |
| **Os bytes passarem pela VPS** (contra o ADR-016 §2.5, que rejeitou o SHA-256 no servidor por isso) | Leitura em fluxo, nunca para o disco da app. O antivírus pode precisar de um ficheiro temporário enquanto analisa (o manual não o diz; prova-se na implementação). Se precisar, fica num volume próprio, só com um ficheiro de cada vez (até 2 GB), apagado no fim; o `verify.sh` confirma que está vazio. Um ADR novo (ADR-022) substitui o §2.5 |
| **Memória da CPX32:** o ClamAV carrega as assinaturas em memória (cerca de 1,2 a 1,5 GiB) | Limite de 1,75 GiB no contentor; `ConcurrentDatabaseReload no` (o manual: o recarregamento simultâneo carrega um segundo motor e precisa de mais RAM; sem ele, as análises esperam durante o recarregamento). Uso actual 1,6 GiB de 7,7; fica perto de 3,1 GiB. O `monitor.sh` já avisa abaixo de 15 % livre |
| **A app comprometida marcar um ficheiro infectado como limpo** | O resultado só é escrito por um papel da base próprio do verificador (D5); a app perde a escrita nessas colunas. O trigger só deixa sair de «por verificar» uma vez |
| **Um ZIP-bomba ou um arquivo enorme por dentro** | Limites de recursão e de tamanho analisado no `clamd.conf`, com `AlertExceedsMax`: passar os limites dá um resultado «Heuristics.Limits.Exceeded», tratado como bloqueado |
| **Assinaturas desactualizadas** | O `freshclam` actualiza várias vezes por dia; o `monitor.sh` avisa se as assinaturas tiverem mais de 3 dias e o `verify.sh` falha |
| **A verificação parar e os ficheiros ficarem presos em «por verificar»** | Tarefa contínua com batimento; aviso aos 30 min de fila, até 3 tentativas por ficheiro e depois «erro» com alerta; a equipa vê o estado na biblioteca |
| **URLs assinados ou credenciais em registos** | Teste que corre os fluxos e procura `X-Amz-Signature`, `X-Amz-Credential` e as chaves nos registos e na base; o `verify.sh` faz o mesmo nos registos de produção das últimas 24 h |
| **Ficheiros pesados escondidos em volumes ou camadas de contentores** | O `verify.sh` mede cada volume, a camada gravável de cada contentor e o `/tmp` |

## 3. Arquitectura

```
browser ──PUT──▶ R2          (como hoje: os bytes do envio não passam pela VPS)
   │
   └─ conclusão (fase 5) ──▶ FileObject COMPLETED, scanStatus = PENDING
                                  │
file-scanner (Node, contentor novo, sem portas)
   1. reserva um ficheiro (FOR UPDATE SKIP LOCKED)
   2. GetObject do R2, em fluxo ──┬──▶ SHA-256 (em memória, por blocos)
                                  └──▶ clamd INSTREAM (rede interna do Docker)
   3. compara o SHA-256; lê a resposta do clamd
   4. grava o resultado com o papel versaostudio_scanner (D5)
```

- **`clamav`** (contentor novo): imagem oficial `clamav/clamav`, versão LTS fixada com pelo menos
  duas semanas (ADR-011). Corre o `clamd` e o `freshclam`. Sem portas publicadas; só a rede interna
  com o `file-scanner`. As assinaturas ficam num volume próprio (cerca de 0,4 GB).
- **`file-scanner`** (contentor novo, a partir da imagem do `storage-tools`): um processo contínuo
  que trata um ficheiro de cada vez. Monta só dois segredos: a ligação à base do papel novo e o token
  dos ficheiros (só leitura chega; o token actual também escreve, ver D5).
- **Downloads e entregáveis:** o caso de uso do download (fase 6) passa a exigir `CLEAN` (ou
  `NOT_SCANNED` conforme D2). Publicar um entregável com um ficheiro não verificado é recusado.
- **Biblioteca:** um estado por ficheiro («Em verificação», «Verificado», «Bloqueado: vírus»,
  «Bloqueado: SHA-256 diferente», «Não analisado: maior que 2 GB», «Erro na verificação»). Repetir a
  verificação depois de um erro: `file:update`.
- **Limites de frequência nas acções da biblioteca** (renomear, mover, eliminar, categorias): 60 por
  minuto por utilizador, no Redis, a falhar fechado, como nas rotas.
- **Sem permissões novas.**

## 4. Domínio

| Estado (`scanStatus`) | Quando | Download | Restaurar |
|---|---|---|---|
| `PENDING` | Depois da conclusão do envio | Não (D3) | — |
| `CLEAN` | SHA-256 igual ao declarado e nenhum vírus | Sim (regras da fase 6) | Sim |
| `BLOCKED` | Vírus, ou limites do antivírus excedidos (arquivo) | **Nunca** | **Nunca** |
| `CHECKSUM_MISMATCH` | SHA-256 diferente do declarado | **Nunca** | **Nunca** |
| `NOT_SCANNED` | Maior que o limite do antivírus (D2); o SHA-256 foi verificado | Conforme D2 | Sim |
| `ERROR` | 3 tentativas falhadas (R2 ou `clamd` indisponível) | Não | — |

- `PENDING` → qualquer outro, uma só vez; `ERROR` → `PENDING` só por pedido explícito (repetir).
- `BLOCKED` → eliminação lógica no mesmo momento (D4).
- A resposta do `clamd` traduz-se numa função pura do domínio, testada com as respostas reais
  (`stream: OK`, `stream: <nome> FOUND`, `INSTREAM size limit exceeded`, erros).

## 5. Modelo de dados (migração `007-seguranca-st8`)

- **`FileScanStatus`** (enum novo): `PENDING`, `CLEAN`, `BLOCKED`, `CHECKSUM_MISMATCH`,
  `NOT_SCANNED`, `ERROR`.
- **`FileObject`:** `scanStatus` (por omissão `PENDING`), `scanAttempts`, `scanStartedAt`,
  `scannedAt`, `scanResult` (nome da assinatura ou razão, até 200 caracteres, nunca um URL),
  `sha256VerifiedAt`.
- **Backfill:** os ficheiros `COMPLETED` existentes ficam `PENDING` e o verificador trata-os
  depois do deploy. Em produção há 0 ficheiros.
- **Guarda (trigger):** as transições da §4; `deletedAt` não volta a nulo com `BLOCKED` ou
  `CHECKSUM_MISMATCH`; `BLOCKED` só com `deletedAt` preenchido.
- **Papel `versaostudio_scanner` (D5):** `SELECT` nas colunas que precisa, `UPDATE` só nas colunas
  da verificação, `INSERT` em `FileAccessLog` e `AuditLog`. A app (`versaostudio_app`) perde
  `UPDATE` nessas colunas. A palavra-passe é um segredo novo, criado no servidor pelo
  `setup-secrets.sh` (nunca impresso, nunca substitui um existente; ADR-018).
- **`FileAction`** (só acrescentar): `SCAN_CLEAN`, `SCAN_BLOCKED`, `SCAN_CHECKSUM_MISMATCH`,
  `SCAN_SKIPPED`, `SCAN_ERROR`.
- **Sem instruções destrutivas.**

## 6. Contratos

- **Download** (`GET /api/files/{id}/download`): um ficheiro não verificado ou bloqueado responde
  `409` com uma página curta em pt-AO («Este ficheiro ainda está em verificação» / «Este ficheiro
  está bloqueado»). Nunca diz o nome do vírus a um cliente.
- **Server action `rescanFile(id)`:** `file:update`; só a partir de `ERROR`.
- **Entregáveis:** `file_not_verified` ao associar ou publicar um ficheiro que não esteja `CLEAN`
  (ou `NOT_SCANNED`, conforme D2).
- **Limite de frequência das acções da biblioteca:** `rate_limited`, com a mensagem «Demasiadas
  alterações seguidas. Tente daqui a um minuto.»

## 7. Testes

- **Unitários:** tradução das respostas do `clamd`; SHA-256 em fluxo contra o `node:crypto` (incluindo
  um ficheiro de vários blocos e um vazio); transições de estado; mensagens.
- **Base de dados (Postgres real):**
  - transições permitidas e recusadas, pelo papel da app e pelo do verificador;
  - a app não escreve o resultado (`42501`);
  - download recusado em cada estado que não seja o permitido; entregável recusado;
  - restaurar um `BLOCKED` ou `CHECKSUM_MISMATCH` recusado;
  - dois verificadores ao mesmo tempo nunca tratam o mesmo ficheiro (`SKIP LOCKED`);
  - tentativas e passagem a `ERROR`.
- **Integração com um `clamd` real no CI** (contentor descartável, com uma base de assinaturas
  mínima feita para o teste, para não descarregar as oficiais em cada execução) e o S3 local: um
  ficheiro limpo passa; o EICAR fica bloqueado; um SHA-256 declarado errado fica bloqueado; um ZIP
  acima dos limites fica bloqueado; nenhum ficheiro fica no disco do contentor da app no fim.
- **Abuso (ST-8.1),** num ficheiro próprio: ids de outra organização e de outro cliente, cursor
  manipulado, nome e JSON acima do limite, extensão trocada, tipo falso, acima da quota, pedidos
  acima do limite de frequência, URL expirado, GET sem assinatura ao bucket (403).
- **Registos sem segredos (ST-8.2):** corre envio, download, eliminação definitiva e verificação,
  captura a saída dos processos e lê `AuditLog` e `FileAccessLog`; falha se encontrar
  `X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token` ou o valor de uma chave.
- **Bucket real** (`r2-real-proof.sh`): envia o EICAR para o prefixo de prova, o verificador
  bloqueia-o, e apaga-se; GET sem assinatura → 403.
- **Mutação:** tirar a verificação do estado no download, a guarda do restauro, a comparação do
  SHA-256 ou o papel do verificador tem de partir testes.
- **Interface:** os estados na biblioteca validados pelo responsável. **O primeiro envio real com
  sessão continua por fazer** (fase 5): em produção há 0 clientes, 0 projectos e 0 ficheiros.

## 8. Observabilidade

- `shared/last_file_scan` (batimento do verificador) e uma linha por ficheiro no journald (id,
  estado, duração, tamanho; nunca o nome do ficheiro nem URLs).
- `monitor.sh`:
  - AVISO com ficheiros `PENDING` há mais de 30 min, assinaturas com mais de 3 dias, ou batimento
    com mais de 10 min;
  - CRITICO com um ficheiro `BLOCKED` ou `CHECKSUM_MISMATCH` novo, ou com `ERROR`.
- `verify.sh`:
  - `clamd` responde (`PING`) e detecta o EICAR enviado só ao `clamd`, sem passar pelo R2;
  - privilégios do papel novo, e a app sem escrita no resultado;
  - nenhum `PENDING` com mais de 1 h;
  - 0 ocorrências de `X-Amz-Signature`/`X-Amz-Credential` nos registos das últimas 24 h (app,
    `storage-tools`, verificador, Nginx);
  - tamanho de cada volume, da camada gravável de cada contentor e do `/tmp` abaixo dos limites, e
    o volume temporário do antivírus vazio entre análises.
- `capacity.md`: o `clamav` e o `file-scanner` na tabela da memória, com o uso medido.

## 9. Custos

| O quê | Custo |
|---|---|
| ClamAV (software e assinaturas) | 0 USD. Código aberto; assinaturas descarregadas de `database.clamav.net` (D1) |
| Leitura de cada ficheiro do R2 | Saída do R2 gratuita; 1 `GetObject` por ficheiro (classe B, 0,36 USD por milhão, com 10 milhões grátis por mês): na prática 0 USD |
| Tráfego para a Hetzner | Entrada gratuita na Hetzner (só a saída conta) |
| Memória | +1,4 a 1,9 GiB na CPX32 (clamd até 1,75 GiB, verificador até 256 MiB). Sem upgrade |
| Disco | ~0,4 GB de assinaturas; até 2 GB temporários durante uma análise, se o `clamd` precisar |
| CPU | Uma análise de cada vez; um ficheiro de 2 GB deve levar alguns minutos (a medir na implementação) |
| **Total novo por mês** | **0 USD** |

## 10. Decisões pedidas ao responsável

| # | Decisão | Proposta |
|---|---|---|
| D1 | Motor do antivírus e origem das assinaturas | **ClamAV num contentor na CPX32**, imagem oficial `clamav/clamav`, assinaturas de `database.clamav.net` (ligação de saída nova do servidor). Rejeitados: serviços externos de análise (enviariam ficheiros de clientes a terceiros, e têm custo) e outra VPS (custo; ADR-015) |
| D2 | Ficheiros acima de 2 GB, que o ClamAV não analisa | **Clientes: máximo de 2 GB por ficheiro** quando receberem `file:upload`. **Equipa:** os ficheiros acima de 2 GB ficam `NOT_SCANNED`, com o SHA-256 verificado, e podem ser descarregados e entregues. Alternativa: clientes mantêm 5 GB, e os ficheiros deles acima de 2 GB ficam bloqueados até o OWNER os libertar à mão |
| D3 | Antes de sair o resultado | **Ninguém descarrega**, nem a equipa. A espera normal é de segundos a minutos |
| D4 | Ficheiro bloqueado | **Vírus ou limites excedidos:** eliminação lógica no mesmo momento (prazo normal de 30 dias, depois sai do R2), restauro recusado, `AuditLog` CRITICAL e alerta; o OWNER pode fazer a eliminação definitiva antes. **SHA-256 diferente:** bloqueado, sem eliminação automática; quem enviou volta a enviar |
| D5 | Quem escreve o resultado | **Um papel da base só para o verificador**, com um segredo novo criado no servidor pelo `setup-secrets.sh` (corrido por si, como os outros). Token do R2: usar o token dos ficheiros que já existe (lê e escreve); um token só de leitura seria mais estreito, mas obriga a criar um token novo no painel da Cloudflare |
| D6 | Retenção (ST-8.3) | **Sem Infrequent Access por agora:** custa 0,010 USD por GB e por mês contra 0,015, mas cobra 0,010 USD por GB lido e um mínimo de 30 dias; 100 GB poupariam cerca de 0,50 USD por mês, e um único download desses GB come dois meses de poupança. Reavaliar com 3 meses de uso real. **Multipart:** fica como está (tarefa horária e regra de 7 dias). **`Deliverable.purgeAt`:** passa para a página dos entregáveis |

## 11. Entrega

- Ordem: ADR-022 e migração com testes da base → verificador e `clamd` no CI → download,
  entregáveis e biblioteca → testes de abuso e de registos → `verify.sh`, `monitor.sh` e
  `capacity.md` → deploy (com o segredo novo colocado antes por si) → `verify.sh` →
  `r2-real-proof.sh` com o EICAR → validação dos estados na interface.
- No fim: relatório, testes, documentos (ADR-022, que substitui o ADR-016 §2.5, e o ADR-019 §4
  marcado como cumprido) e pedido de aprovação.
