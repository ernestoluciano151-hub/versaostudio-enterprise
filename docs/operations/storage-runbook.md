# Armazenamento de ficheiros — procedimentos de operação

Para quem opera o servidor. Um procedimento por situação: o sintoma, o que verificar, o que fazer e como
confirmar. O desenho está em [`STORAGE-ARCHITECTURE.md`](../STORAGE-ARCHITECTURE.md); o manual geral do
servidor em [`deploy/README.md`](../../deploy/README.md).

**Regras deste documento:**
- Tudo como `deploy`, em `/opt/versaostudio/app`, salvo indicação.
- Nenhum comando aqui mostra um segredo. Nunca copiar chaves, URLs assinados ou o conteúdo de
  `/etc/versao-studio/secrets` para o chat, um ticket ou um registo.
- Nada aqui apaga dados sem o dizer. Antes de uma eliminação definitiva, ler §8.
- Consultas à base só de leitura, com o papel do dono do esquema:

  ```bash
  docker exec -i versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio
  ```

## 0. Onde olhar primeiro

| O quê | Comando ou ficheiro |
|---|---|
| Estado geral (135 verificações) | `deploy/checks/verify.sh` |
| Alertas dos últimos 5 min a semanas | `/opt/versaostudio/monitoring/alerts.log` |
| Verificador (um ficheiro por linha: id abreviado, estado, duração, tamanho) | `docker logs --since 1h versaostudio-file-scanner-1` |
| Antivírus | `docker logs --since 1h versaostudio-clamav-1` |
| Limpeza horária | `/opt/versaostudio/monitoring/storage-cleanup.log` |
| Reconciliação diária | `/opt/versaostudio/monitoring/storage-reconcile.log` e o painel `/admin/armazenamento` |
| Prova no bucket real | `deploy/checks/r2-real-proof.sh` ([r2-real-bucket-proof.md](r2-real-bucket-proof.md)) |

## 1. Ficheiro em «Erro na verificação» (ERROR)

**Sintoma:** etiqueta «Erro na verificação» na biblioteca; alerta `AVISO … ficheiro(s) em ERROR por repetir`.

**Porquê:** 3 tentativas falhadas, a 5 min umas das outras, por o clamd ou o R2 não responderem. Nunca é
um vírus (esse dá «Bloqueado»).

1. Ver o motivo (sem nomes nem chaves):

   ```sql
   SELECT left(id, 8), "scanResult", "scanAttempts", "sizeBytes" FROM "FileObject"
   WHERE "scanStatus" = 'ERROR' AND "deletedAt" IS NULL;
   ```

2. Se o motivo for `clamd_timeout` num ficheiro grande, confirmar que corre a versão com a espera
   proporcional ao tamanho (`e5ee27c` ou posterior: `cat /opt/versaostudio/shared/current_tag`).
3. Confirmar que o antivírus e o R2 respondem: `verify.sh`, secção do armazenamento e do antivírus.
4. Na página do ficheiro, **«Repetir a verificação»** (`file:update`: OWNER, ADMIN, PRODUCER). Volta à
   fila e fica registado.

**Confirmar:** nos registos do verificador, o ficheiro passa a `CLEAN`, `NOT_SCANNED` ou `BLOCKED`.

## 2. Antivírus em baixo ou assinaturas antigas

**Sintoma:** `AVISO antivírus: …` no `alerts.log`; o verificador escreve «clamd indisponível: à espera,
sem reservar ficheiros»; `verify.sh` falha no PING, no EICAR ou nas assinaturas com mais de 3 dias.

Com o clamd em baixo, nenhum ficheiro gasta tentativas: os ficheiros ficam «Em verificação» e ninguém os
descarrega. Não há risco de segurança, só atraso.

1. `docker ps --filter name=versaostudio-clamav` — está `healthy`? Ao arrancar, carrega as assinaturas
   durante 1 a 2 minutos.
2. `docker logs --since 2h versaostudio-clamav-1` — falta de memória (o limite é `CLAMAV_MEM_LIMIT`,
   1750 MiB) ou falha do `freshclam`.
3. Reiniciar só o antivírus: `docker restart versaostudio-clamav-1`. O verificador retoma sozinho
   («clamd disponível de novo»).
4. Assinaturas antigas com o clamd a responder: o `freshclam` não chega à Internet. Ver os registos do
   contentor; o servidor precisa de acesso de saída ao `database.clamav.net`.

**Confirmar:** `verify.sh` todo em PASS na secção do antivírus.

## 3. Ficheiros «Em verificação» há mais de 30 min

**Sintoma:** `AVISO … ficheiro(s) por verificar há mais de 30 min`.

1. `docker ps --filter name=versaostudio-file-scanner` — `healthy`? O healthcheck lê o batimento a cada 15 s.
2. `docker logs --since 1h versaostudio-file-scanner-1` — está a analisar um ficheiro grande? Um ficheiro
   de 2 GB pode levar até ~5 min no clamd; o verificador analisa um de cada vez, por isso os outros esperam.
3. Se o contentor estiver parado ou sem batimento: `docker restart versaostudio-file-scanner-1`. Uma reserva
   a meio expira ao fim de 2 h e o ficheiro volta à fila sozinho.
4. Se o problema for o antivírus, §2.

## 4. Reconciliação com diferenças

**Sintoma:** `AVISO armazenamento` no `alerts.log`; o painel mostra a última reconciliação com diferenças.

A reconciliação **só reporta**. Correr à mão para ver o detalhe:

```bash
deploy/storage-reconcile.sh
```

| Diferença | O que é | O que fazer |
|---|---|---|
| Órfãos | Objecto no R2 sem registo na base | Não apagar sem perceber. Ver a data do objecto: um envio que falhou entre o R2 e a base? Abrir um registo de incidente e decidir com o responsável |
| Em falta | Registo `COMPLETED` sem objecto no R2 | **Grave**: perda de um ficheiro. Não alterar a base. Confirmar com `HeadObject` (como no `r2-real-proof.sh`), procurar a chave nas cópias e avisar o responsável |
| Tamanho diferente | Objecto com outro tamanho | Grave; igual a «em falta» |
| Abandonados | Envios por concluir há mais de 24 h | Normal; a limpeza horária trata-os. Só preocupa se persistirem depois de duas limpezas |
| Contadores | `StorageUsage` diferente da soma dos ficheiros | Indica um caminho que escapou ao trigger. Não corrigir à mão; abrir incidente |

## 5. Limpeza horária atrasada

**Sintoma:** `AVISO limpeza do armazenamento sem concluir há N h`.

1. `tail -50 /opt/versaostudio/monitoring/storage-cleanup.log` — R2 indisponível (repete na hora
   seguinte) ou falha da tarefa?
2. Correr à mão: `deploy/storage-cleanup.sh`. Diz quantos eliminou do R2 e quantos ficaram por eliminar.
3. Uma eliminação definitiva pedida e ainda não feita **já não se restaura** (a base decide primeiro): a
   limpeza só conclui.

## 6. Quota e ocupação

**Sintoma:** `AVISO armazenamento R2 ≥ 8 GB`; um envio recusado com «quota» (507).

- **8 GB da conta:** só aviso; nada é bloqueado. Acima de 10 GB o R2 cobra cerca de 0,015 USD por GB e
  mês (o custo foi aceite a 17/11). Ver a ocupação por organização em `/admin/armazenamento`.
- **Quota de um projecto (20 GB):** um envio que não cabe é recusado com o espaço livre. Opções, todas do
  responsável ou de um ADMIN: eliminar versões antigas (continuam a ocupar até à eliminação definitiva,
  30 dias depois), ou subir a quota em `StoragePolicy` (`org:update`, fica na auditoria).
- Nunca editar `StorageUsage` à mão: é mantido por trigger.

## 7. Tokens do R2

| Token | Procedimento |
|---|---|
| Da aplicação (`versaostudio-app-rw`, ler e escrever) | [environment-variables.md §4.1](environment-variables.md): token novo, ficheiro da chave escrito sem eco, app recriada, `verify.sh`, `r2-real-proof.sh`, e só 15 min depois revogar o antigo |
| Do verificador (só leitura) | `deploy/configure-r2-scanner.sh set` pede o ID e a chave sem eco, recusa o token da aplicação, recria o verificador e prova que só lê; se a prova falhar, repõe o anterior. `… check` e `… status` não mudam nada |

Em caso de exposição: revogar primeiro no Cloudflare e depois seguir o procedimento. Registar a rotação
(data, quem, motivo) na tabela do §4 de `environment-variables.md`.

## 8. Eliminações: o que se recupera e o que não

| Situação | Recupera-se? |
|---|---|
| Ficheiro eliminado na biblioteca | Sim, «Restaurar», até 30 dias depois (`purgeAt`) |
| Ficheiro com «Eliminar definitivamente» (OWNER) ou com os 30 dias passados | **Não.** A base marca primeiro, o R2 apaga depois. Só uma cópia de segurança da base traz a linha; o ficheiro não está nas cópias |
| Ficheiro «Bloqueado» (vírus ou SHA-256 diferente) | Não se restaura, por regra |
| Entregável «Eliminado» (`PURGED`) | O entregável não volta. Os ficheiros dele ficam eliminados na biblioteca e restauram-se durante 30 dias |
| Entregável nunca publicado, apagado | A linha sai; os ficheiros continuam na biblioteca como estavam |

As linhas de `FileAccessLog` e `AuditLog` nunca se apagam (trigger), por isso as linhas a que apontam
também ficam, marcadas como eliminadas.

## 9. «O cliente diz que não consegue descarregar»

A rota decide por esta ordem; a primeira que falha é a resposta:

| Ordem | Verificação | O cliente vê |
|---|---|---|
| 1 | Sessão e `file:download` | Entrar / sem permissão (403) |
| 2 | Limite de 60 pedidos por minuto | 429 |
| 3 | O ficheiro existe, é do cliente, está concluído e não eliminado | 404 |
| 4 | Verificação: só «Verificado», ou «Não analisado» libertado (do cliente) ou com a partilha confirmada (da equipa) | 409 «Em verificação», «Ainda não disponível», «Não analisado» ou «Ficheiro bloqueado» |
| 5 | Entregável publicado ao cliente, `CLIENT_ONLY`, não eliminado | 404 |
| 6 | Prazo do entregável | 410 |
| 7 | Limite de downloads | 403 |
| 8 | Entregável protegido: saldo ≤ 0 em todas as moedas e factura emitida, ou libertado | 402 |

Cada recusa a partir do passo 4 fica no histórico do ficheiro (`ACCESS_DENIED`, com o motivo).

No topo da página do entregável, a equipa vê o mesmo texto que decide o download («Disponível ao cliente»,
«Bloqueado: pagamento pendente», «Prazo terminado», «Limite de downloads atingido», «O cliente não o vê»).
Quem tem `ledger:read` vê o saldo e a factura. Para libertar sem o pagamento: «Libertar ao cliente»
(`deliverable:release`), com justificação; fica na auditoria como CRITICAL.

## 10. Depois de um deploy

`deploy.sh` já corre os testes obrigatórios e o health check. Para o armazenamento, a seguir:
1. `deploy/checks/verify.sh` — 135 PASS, 0 FAIL;
2. `deploy/checks/r2-real-proof.sh` — envia o EICAR ao clamd de produção e prova o bucket real;
3. `docker logs --since 10m versaostudio-file-scanner-1` — «verificador a arrancar» e nenhum erro.
