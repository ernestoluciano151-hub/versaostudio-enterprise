# ST-9.2 — Mapa «regra crítica → teste» do módulo de armazenamento

**Critério de aceite:** cada regra crítica dos ADR do armazenamento tem pelo menos um teste com nome que a prova.
**Fontes:** ADR-016, 019, 021, 022, 023, 024, 025, 026, 027 e 028; testes em `tests/domain`, `tests/db`,
`tests/ui`, `tests/r2`, `tests/tooling`, `e2e` e o catálogo de mutações `tests/mutations/catalog.ts`.

**Como ler:**
- **Teste:** `ficheiro` › «título exacto», copiado do código-fonte. «(describe)» marca o título de um bloco
  `describe`, e não de um `it`. Os títulos com `%s`, `%o` ou `%#` são de um `it.each`.
- **Mutação:** o `id` da entrada do catálogo cuja mutação esses testes têm de apanhar. «—» quer dizer que o
  catálogo não tem nenhuma entrada para a regra.
- **Produção:** verificações dos scripts `deploy/checks/verify.sh`, `deploy/checks/r2-real-proof.sh` e
  `deploy/checks/restore-test.sh`. Ficam a seguir a cada tabela.
- **Fora dos directórios pedidos:** os testes em `tests/tooling/*` e `tests/r2/*` são citados quando são a
  prova mais directa da regra. É o caso da CSP, do rollback e da configuração do ClamAV. Os `tests/r2/*` só
  correm no servidor, pelo `r2-real-proof.sh`.

---

## ADR-016 — Armazenamento no R2: envios directos, quotas, integridade

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 16.1 | O bucket é privado: um GET sem assinatura, com assinatura expirada ou com a chave trocada é recusado | `tests/db/abuse.test.ts` › «GET sem assinatura → 403»<br>`tests/db/abuse.test.ts` › «URL expirado → 403; URL com a chave trocada → 403; o URL válido → 200» | — |
| 16.2 | O bucket e o token dos ficheiros são separados dos das cópias | `tests/r2/real-bucket.test.ts` › «o token dos ficheiros não lê nem escreve no bucket das cópias» | — |
| 16.3 | As rotas `/api/files/*` verificam `Origin`/`Sec-Fetch-Site`; um pedido de outro site é recusado | `tests/domain/uploads.test.ts` › «GET sem Origin passa; GET de outro site não»<br>`tests/domain/uploads.test.ts` › «POST com %o → recusado»<br>`tests/domain/download-route.test.ts` › «link de outro site (ou subdomínio): recusado» | — |
| 16.4 | Os envios têm limite de frequência no Redis | `tests/db/uploads.test.ts` › «limites de frequência: acima do limite → rate_limited, sem tocar na base»<br>`tests/db/uploads.test.ts` › «limites no Redis real: o 31.º início no mesmo minuto é recusado» | — |
| 16.5 | A chave é opaca, `org/{org}/files/{id}`, e nunca vem do browser | `tests/domain/storage.test.ts` › «recusa ids que permitiriam escolher outro caminho»<br>`tests/db/files-model.test.ts` › «a chave é sempre org/{organização}/files/{id}: outra forma, outro id ou outra organização são recusados»<br>`tests/db/abuse.test.ts` › «contrato do envio: o browser não escolhe a chave, o bucket nem nomes enormes» (describe) | — |
| 16.6 | O tamanho vai assinado no URL e é confirmado com `HeadObject`; se não bater, o objecto é apagado | `tests/db/storage.test.ts` › «um corpo de outro tamanho é recusado (Content-Length assinado)»<br>`tests/db/uploads.test.ts` › «tamanho no R2 diferente do declarado: recusado, objecto apagado, reserva libertada, AuditLog WARNING»<br>`tests/r2/real-bucket.test.ts` › «um corpo maior do que o assinado é recusado e nada fica guardado» | — |
| 16.7 | Cada parte leva o seu MD5 (o R2 responde `BadDigest`) e a conclusão confere o ETag composto | `tests/db/uploads.test.ts` › «parte corrompida em trânsito: o R2 recusa-a (BadDigest) e nada fica como recebido»<br>`tests/db/uploads.test.ts` › «ETag do objecto concluído diferente do composto das partes: recusado e apagado»<br>`tests/r2/real-bucket.test.ts` › «mesmo tamanho, MD5 assinado, conteúdo diferente → 400 BadDigest» | — |
| 16.8 | O tipo real é confirmado pelos primeiros 64 KiB; se não bater, o envio fica FAILED e o objecto é apagado | `tests/domain/uploads.test.ts` › «um executável com extensão de imagem ou de vídeo nunca passa»<br>`tests/db/uploads.test.ts` › «conteúdo que não corresponde à extensão (.mp4 com bytes aleatórios): FAILED e apagado» | — |
| 16.9 | O MIME guardado é o da extensão confirmada, nunca o que o browser declara | `tests/db/uploads.test.ts` › «o MIME guardado é o da extensão confirmada, não o declarado (jpeg declarado como image/jpg)» | — |
| 16.10 | O administrador só pode reduzir a lista de tipos; um tipo retirado é recusado | `tests/db/storage-quotas.test.ts` › «os limites ficam nos intervalos da arquitectura e os tipos só podem ser reduzidos»<br>`tests/db/uploads.test.ts` › «um tipo retirado da política é recusado» | — |
| 16.11 | Cada ficheiro tem no máximo 5 GB e não pode estar vazio | `tests/db/storage-quotas.test.ts` › «acima do máximo por ficheiro (5 GB) é recusado»<br>`tests/db/uploads.test.ts` › «acima do máximo por ficheiro (5 GB) → too_large; vazio → invalid_input» | — |
| 16.12 | O espaço é reservado no início nos três âmbitos e passa a uso na conclusão; as quotas de projecto e de cliente são respeitadas | `tests/db/storage-quotas.test.ts` › «o ficheiro PENDING reserva o tamanho no projecto, no cliente e na organização»<br>`tests/db/storage-quotas.test.ts` › «acima da quota do projecto (20 GB) o ficheiro é recusado e nada fica reservado»<br>`tests/db/storage-quotas.test.ts` › «ST-4.2: a quota do cliente soma os projectos do cliente» | — |
| 16.13 | As quotas resistem a envios simultâneos, porque as linhas são bloqueadas por ordem fixa | `tests/db/storage-quotas.test.ts` › «8 reservas de 3 GB ao mesmo tempo numa quota de 20 GB: passam exactamente 6»<br>`tests/db/storage-quotas.test.ts` › «uma verificação sem bloqueio (soma lida antes de escrever) deixa passar as 8 reservas de 3 GB» | — (mutação dentro do próprio ficheiro de teste) |
| 16.14 | A reserva é libertada em falha, cancelamento ou abandono (24 h) | `tests/db/storage-quotas.test.ts` › «%s liberta a reserva»<br>`tests/db/uploads.test.ts` › «passadas 24 h: sem URLs novos; a limpeza aborta no R2, marca ABORTED e liberta a reserva» | — |
| 16.15 | Os contadores só mudam pelo trigger (a aplicação não os escreve) | `tests/db/storage-quotas.test.ts` › «a aplicação não escreve nos contadores»<br>`tests/db/storage-quotas.test.ts` › «um contador alterado por fora aparece no detector de divergências» | — |
| 16.16 | A política só se altera com `org:update` e fica no `AuditLog` | `tests/db/storage-admin.test.ts` › «sem org:update é recusado e nada muda»<br>`tests/db/storage-admin.test.ts` › «uma alteração válida fica gravada e auditada com o antes e o depois (só o que mudou)» | — |
| 16.17 | O alerta dos 8 GB avisa mas não bloqueia (não há tecto global) | `tests/domain/storage-quotas.test.ts` › «o aviso da conta dispara no limite (8 GB) e não antes»<br>`tests/db/storage-admin.test.ts` › «o aviso aparece quando a organização passa o limite configurado» | — |
| 16.18 | Um ficheiro eliminado logicamente continua a contar na quota; deixa de contar quando sai do R2 (`purgedAt`) | `tests/db/storage-quotas.test.ts` › «a eliminação lógica continua a contar; a eliminação do R2 (purgedAt) deixa de contar» | — |
| 16.19 | Isolamento por organização (RLS) nos ficheiros, nas categorias e no consumo | `tests/db/files-model.test.ts` › «cada organização só vê o seu, mesmo sem filtro; pedir um id de B a partir de A devolve vazio»<br>`tests/db/files-model.test.ts` › «A não escreve linhas de B: INSERT recusado; UPDATE e DELETE não tocam em nada; mudar de organização recusado»<br>`tests/db/storage-quotas.test.ts` › «outra organização não vê o consumo, a política nem as reconciliações de A» | — |
| 16.20 | O cliente de um ficheiro é sempre o do projecto; nenhuma referência aponta para outra organização | `tests/db/files-model.test.ts` › «o cliente é sempre o do projecto, mesmo dentro da organização»<br>`tests/db/files-model.test.ts` › «projecto de outra organização: recusado» | — |
| 16.21 | O `FileAccessLog` é só de acrescentar | `tests/db/invariants.test.ts` › «%s: a aplicação insere e lê; UPDATE, DELETE e TRUNCATE recusados»<br>`tests/db/invariants.test.ts` › «%s: nem o dono do esquema altera ou apaga (trigger)» | — |
| 16.22 | Nenhum registo guarda um URL assinado ou uma credencial | `tests/db/uploads.test.ts` › «nenhum FileAccessLog nem AuditLog contém um URL assinado ou a chave secreta»<br>`tests/db/no-secrets.test.ts` › «envio, verificação (limpo e EICAR), download, eliminação e eliminação definitiva» | — |
| 16.23 | Enviar exige `file:upload` e a posse do projecto; um projecto sem posse dá `not_found` | `tests/db/uploads.test.ts` › «permissões e posse: sem file:upload → forbidden; projecto de outra organização ou não atribuído → not_found» | — |

**Em produção:**
- `verify.sh`:
  - 16.2: o bucket e a chave dos ficheiros são diferentes dos das cópias;
  - 16.3: um envio de outra origem dá 403 e um download aberto a partir de outra origem dá 403;
  - 16.15: a app só tem SELECT em `StorageUsage`, os contadores batem com a soma dos ficheiros e a última
    reconciliação não tem divergências;
  - 16.19: a RLS está activa e forçada em 58/58 tabelas;
  - 16.21: a app só tem SELECT e INSERT em `FileAccessLog`;
  - 16.22: não há URLs assinados nos registos das últimas 24 h.
- `r2-real-proof.sh` corre os `tests/r2/*` no bucket real (16.2, 16.6, 16.7).
- `restore-test.sh` confirma que a RLS e o histórico só de acrescentar (16.19, 16.21) continuam válidos
  depois de um restauro.

## ADR-019 — Download condicionado ao livro-razão, libertação administrativa e CSP

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 19.1 | `LedgerEntry.projectId` herda o projecto da factura; um projecto diferente é recusado; um estorno herda o do original | `tests/db/downloads.test.ts` › «o movimento herda o projecto da factura; um projecto diferente é recusado»<br>`tests/db/downloads.test.ts` › «pagamento e reembolso herdam o projecto pela factura; o estorno mantém-no» | — |
| 19.2 | O saldo vem só de `app_project_balance`, por moeda e com o RLS de quem chama | `tests/db/downloads.test.ts` › «saldo do download = soma do livro-razão: factura, pagamento, reembolso, nota de crédito, por moeda»<br>`tests/db/downloads.test.ts` › «o saldo só se vê na organização do contexto; sem contexto, nada» | — |
| 19.3 | `Project.balanceMinor` e `financialStatus` estão congelados e não decidem nenhum download | `tests/db/downloads.test.ts` › «Project.balanceMinor e Project.financialStatus: a aplicação não os escreve; o resto do projecto sim»<br>`tests/db/downloads.test.ts` › «o estado guardado no projecto não conta: PAGO e saldo 0 em Project não libertam com dívida no livro-razão» | — |
| 19.4 | Para um cliente, um entregável protegido exige saldo ≤ 0 em todas as moedas e pelo menos uma factura emitida e não anulada; senão, 402 | `tests/domain/download-policy.test.ts` › «projecto sem factura emitida: bloqueado mesmo com saldo 0 (a brecha do ADR-016 §2.8)»<br>`tests/domain/download-policy.test.ts` › «várias moedas: basta uma em dívida para bloquear»<br>`tests/db/downloads.test.ts` › «sem factura → 402; factura em dívida → 402; pago → libertado; reembolso → 402; nota de crédito → libertado»<br>`tests/db/downloads.test.ts` › «uma pró-forma não conta como factura emitida» | `download.invoice-not-required`, `download.settled-threshold` |
| 19.5 | Um entregável não protegido é libertado sem olhar ao saldo | `tests/domain/download-policy.test.ts` › «entregável não protegido (pré-visualização): libertado sem olhar ao saldo»<br>`tests/db/downloads.test.ts` › «pré-visualização não protegida: libertada mesmo com dívida» | — |
| 19.6 | A equipa não é bloqueada pelo saldo, mas precisa de `file:download` (o FINANCE_MANAGER não a tem; no âmbito `own`, só os projectos atribuídos) | `tests/domain/download-policy.test.ts` › «não é bloqueada pelo saldo, nem precisa de entregável; não conta para o limite»<br>`tests/db/downloads.test.ts` › «EDITOR só nos projectos atribuídos; FINANCE_MANAGER não tem file:download» | — |
| 19.7 | `delivery:download` saiu do catálogo de permissões | `tests/domain/permissions.test.ts` › «isPermission recusa valores fora do catálogo»<br>`tests/db/auth-schema.test.ts` › «recusa permissões fora do catálogo e NULL» | — |
| 19.8 | O ficheiro tem de estar COMPLETED, não eliminado e na posse do actor; senão 404, sem dizer porquê | `tests/db/downloads.test.ts` › «outra organização, ficheiro por concluir ou eliminado, id inexistente: 404 igual»<br>`tests/db/downloads.test.ts` › «cliente de outro cliente da mesma organização, ou de outra organização: 404»<br>`tests/db/abuse.test.ts` › «download: outra organização → not_found; outro cliente da mesma organização → not_found» | — |
| 19.9 | Para um cliente: só ficheiros de um entregável publicado `CLIENT_ONLY`, dentro do prazo e do limite de downloads | `tests/domain/download-policy.test.ts` › «ficheiro fora de um entregável, não publicado, purgado ou com outro tipo de acesso: 404»<br>`tests/domain/download-policy.test.ts` › «prazo: expira no instante indicado»<br>`tests/domain/download-policy.test.ts` › «limite de downloads: o último permitido passa, o seguinte não»<br>`tests/db/downloads.test.ts` › «fora de um entregável, ou num entregável por publicar: 404; prazo terminado: expirado» | `download.unpublished-visible`, `download.expiry-inclusive`, `download.limit-inclusive` |
| 19.10 | A contagem dos downloads é atómica: no último, só um de dois pedidos simultâneos passa | `tests/db/downloads.test.ts` › «limite de downloads: o último passa uma só vez, mesmo com dois pedidos ao mesmo tempo»<br>`tests/db/downloads.test.ts` › «dois pedidos que leram o limite livre ao mesmo tempo: só um URL»<br>`tests/db/invariants.test.ts` › «entregável: contagem de downloads nunca passa o limite» | — |
| 19.11 | O URL GET só é emitido depois das verificações: vale no máximo 5 min, leva `attachment` com o nome original, e o `DOWNLOAD` fica registado sem o URL | `tests/db/downloads.test.ts` › «OWNER: URL do armazenamento de 5 min, anexo com o nome original, conteúdo certo; DOWNLOAD registado sem o URL»<br>`tests/db/storage.test.ts` › «o URL de download devolve o ficheiro com o nome e o tipo pedidos» (recusa 301 s)<br>`tests/domain/storage.test.ts` › «não deixa injectar parâmetros, quebras de linha nem caminhos» | — |
| 19.12 | Um URL expirado é recusado (retomar obriga a pedir um URL novo) | `tests/db/downloads.test.ts` › «um URL de download expirado é recusado pelo armazenamento»<br>`tests/r2/real-bucket.test.ts` › «um URL expirado é recusado» | — |
| 19.13 | Cada recusa depois da verificação de posse fica em `FileAccessLog` ACCESS_DENIED, com o motivo | `tests/db/downloads.test.ts` › «sem factura → 402; factura em dívida → 402; pago → libertado; reembolso → 402; nota de crédito → libertado»<br>`tests/db/downloads.test.ts` › «por verificar ou em erro: 409 «em verificação» para a equipa e para o cliente, ACCESS_DENIED SCAN_PENDING» | — |
| 19.14 | Limite de 60 pedidos por minuto e por utilizador, verificado antes de chegar à base | `tests/db/downloads.test.ts` › «limite de frequência: recusado com o tempo de espera, sem chegar à base» | — (a falha fechada está em «Sem teste») |
| 19.15 | A libertação administrativa exige `deliverable:release` (OWNER e FINANCE_MANAGER) e uma justificação de 10 a 500 caracteres (CHECK); gera `AuditLog` CRITICAL; não mexe em nada financeiro; é revogável | `tests/db/downloads.test.ts` › «só OWNER e FINANCE_MANAGER; liberta com dívida, AuditLog CRITICAL, nada financeiro mexe; revogar volta a bloquear»<br>`tests/db/downloads.test.ts` › «CHECK: libertado sem quem nem porquê, ou com justificação curta, é recusado pela base»<br>`tests/domain/download-policy.test.ts` › «libertação administrativa: libertado com dívida» | `download.release-ignored`, `release.permission`, `release.reason-length` |
| 19.16 | A libertação não passa por cima do prazo, do limite nem da publicação | `tests/domain/download-policy.test.ts` › «a libertação não passa por cima do prazo, do limite nem da publicação»<br>`tests/db/downloads.test.ts` › «a libertação não passa por cima do prazo nem do limite» | — |
| 19.17 | O prazo é verificado antes do saldo, para não revelar uma dívida a quem tem o prazo expirado | `tests/domain/download-policy.test.ts` › «a verificação do prazo vem antes do saldo: não diz a quem tem o prazo expirado se deve» | — |
| 19.18 | CSP: `connect-src` só aceita `'self'` e a origem do R2; sem endpoint, fecha; o cabeçalho vai em todas as respostas | `tests/tooling/nginx-csp.test.ts` › «com a origem do R2: connect-src deixa os envios irem para lá, e só para lá»<br>`tests/tooling/nginx-csp.test.ts` › «sem a origem do R2: connect-src só 'self' (fecha os envios em vez de abrir)»<br>`tests/tooling/nginx-csp.test.ts` › «fora do formato do R2, ou sem a variável: vazio (a CSP fecha os envios)» | — |
| 19.19 | O `CLIENT` não tem `file:upload` (o teste-guarda do §4) | `tests/domain/permissions.test.ts` › «CLIENT não envia ficheiros enquanto faltar o SHA-256 no servidor e o antivírus (ADR-019 §4)» | — |

**Em produção:**
- `verify.sh`:
  - 19.1: não há movimentos sem o projecto da sua factura;
  - 19.3: a app não escreve em `Project.balanceMinor`/`financialStatus`;
  - 19.6: um download sem sessão dá 401;
  - 19.18: `connect-src` é `'self'` mais o R2, `frame-ancestors` e `object-src` são `'none'`, e a CSP vai
    também nas respostas de erro.
- `restore-test.sh` confirma que, depois de um restauro, a app continua sem UPDATE em
  `Project.balanceMinor` (19.3).

## ADR-021 — Biblioteca: versões, eliminação em dois passos, categorias

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 21.1 | O servidor numera as versões; o número é único no grupo e nunca se reutiliza (um envio cancelado gasta-o); cada versão conta na quota | `tests/db/uploads.test.ts` › «aponta para a primeira, numera em sequência, herda a categoria e regista VERSION_ADDED; cada versão conta na quota»<br>`tests/db/library-model.test.ts` › «o número é único no grupo» | — |
| 21.2 | A versão e o grupo são imutáveis; uma versão aponta para a primeira, no mesmo projecto e na mesma organização | `tests/db/library-model.test.ts` › «a versão e o grupo não mudam»<br>`tests/db/library-model.test.ts` › «uma versão aponta para a primeira (não para outra versão) e fica no mesmo projecto»<br>`tests/db/library-model.test.ts` › «uma versão não aponta para um ficheiro de outra organização» | — |
| 21.3 | Uma versão nova exige `file:update` e não entra num entregável no envio | `tests/db/uploads.test.ts` › «recusas: sem file:update → forbidden; outro projecto, outra organização, eliminado ou pendente → not_found; com entregável → invalid_input» | — |
| 21.4 | Todas as versões ficam no mesmo projecto, imposto no fim da transacção (trigger diferido) | `tests/db/library-model.test.ts` › «mover só uma versão é recusado no fim da transacção; mover o grupo inteiro passa» | — |
| 21.5 | Eliminar a versão mais recente repõe a anterior como actual | `tests/db/library.test.ts` › «a versão mais recente eliminada devolve a anterior à lista (eliminar a v2 repõe a v1)» | — |
| 21.6 | Mover só para um projecto do mesmo cliente; um ficheiro num entregável não se move; sem espaço na quota, recusa | `tests/db/library.test.ts` › «recusa outro cliente, outra organização, entregáveis e quota cheia, sem mudar nada»<br>`tests/db/library.test.ts` › «move o grupo inteiro e a quota passa de um projecto para o outro» | — |
| 21.7 | Eliminar (`file:delete`) marca `deletedAt` e `purgeAt` a +30 dias; o ficheiro continua a contar na quota e restaura-se até lá | `tests/db/library.test.ts` › «elimina logicamente com prazo de 30 dias; continua a contar na quota; restaura»<br>`tests/domain/library.test.ts` › «30 dias depois da eliminação» | `library.restore-window` |
| 21.8 | Um ficheiro de um entregável publicado não se elimina | `tests/db/library.test.ts` › «um ficheiro de um entregável publicado não se elimina» | — |
| 21.9 | A eliminação definitiva à mão (`file:purge`) é só do OWNER, só de um ficheiro já eliminado e com o nome escrito | `tests/db/library.test.ts` › «ADMIN não pode; tem de estar eliminado; o nome escrito tem de bater»<br>`tests/domain/library.test.ts` › «o nome exacto (espaços nas pontas não contam); vazio nunca confirma»<br>`tests/domain/permissions.test.ts` › «biblioteca (fase 7, decisão D4): eliminação definitiva só OWNER; clientes e financeiro sem biblioteca» | — |
| 21.10 | A eliminação definitiva começa pela base (`purgeRequestedAt` irreversível, CRITICAL), segue para o R2 e acaba em `purgedAt`; se o R2 falhar, o ficheiro já não se restaura | `tests/db/library-model.test.ts` › «depois do pedido, não se restaura nem se desfaz o pedido; o objecto fora do R2 não volta»<br>`tests/db/library.test.ts` › «tira o objecto do R2, liberta a quota, regista CRITICAL e já não se restaura»<br>`tests/db/library.test.ts` › «se o R2 falhar, o pedido fica (não se restaura) e a tarefa horária conclui» | — |
| 21.11 | A eliminação é automática quando `purgeAt` passa: tarefa horária, por organização, com aviso se falhar | `tests/db/library.test.ts` › «só o que passou os 30 dias; os outros ficam; cada organização com o seu contexto»<br>`tests/r2/real-purge.test.ts` › «só o que passou o prazo sai do bucket; repetir não é erro»<br>`tests/tooling/storage-cleanup.test.ts` › «avisa se a limpeza horária ficar 3 h sem concluir (só com os ficheiros configurados)» | — |
| 21.12 | A app não apaga nem trunca `FileObject` e `FileCategory` | `tests/db/library-model.test.ts` › «a aplicação nunca apaga linhas de ficheiros nem de categorias»<br>`tests/db/storage-quotas.test.ts` › «TRUNCATE de FileObject é recusado (saltaria os contadores)» | — |
| 21.13 | No âmbito `own`, só os projectos atribuídos; o resto dá 404; o `CLIENT` não entra na biblioteca | `tests/db/library.test.ts` › «D4: com âmbito «own» só os projectos atribuídos; CLIENT não entra»<br>`tests/db/abuse.test.ts` › «biblioteca: detalhe, renomear, categoria, mover, eliminar, restaurar, repetir a verificação» | — |
| 21.14 | As permissões D4 da biblioteca (`file:update` só OWN/ADM/PRD) são iguais às do `rbac.md` | `tests/db/library.test.ts` › «D4: PHOTOGRAPHER, VIDEOGRAPHER, EDITOR e STAFF não alteram; outra organização recebe not_found»<br>`tests/domain/permissions.test.ts` › «as 869 células coincidem» | — |
| 21.15 | Há 11 categorias iniciais; geri-las exige `file_category:manage`; nunca se apagam; uma desactivada é recusada | `tests/db/library.test.ts` › «as 11 iniciais aparecem; cria, recusa o repetido, renomeia e desactiva; PRODUCER não gere»<br>`tests/db/library-model.test.ts` › «cada organização nova nasce com as 11, activas»<br>`tests/db/library.test.ts` › «a categoria muda em todas as versões; inactiva ou de outra organização é recusada» | — |

**Em produção:**
- `verify.sh`:
  - 21.4: há 9 triggers diferidos, incluindo o das versões;
  - 21.11: a limpeza correu há menos de 2 h e não há eliminações definitivas em atraso há mais de 2 h;
  - 21.12: a app não tem DELETE nem TRUNCATE em `FileObject`/`FileCategory`;
  - 21.15: há 11 categorias iniciais em cada organização;
  - `/admin/ficheiros` sem sessão vai para a página de entrada.
- `r2-real-proof.sh` corre `tests/r2/real-purge.test.ts` (21.11).

## ADR-022 — Verificação no servidor: SHA-256 e ClamAV

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 22.1 | Um ficheiro novo nasce PENDING, sem resultado; o trigger obriga-o, mesmo ao dono do esquema | `tests/db/scan-model.test.ts` › «um ficheiro novo nasce PENDING, sem resultado»<br>`tests/db/scan-model.test.ts` › «nem o dono do esquema insere um ficheiro já verificado (trigger)» | — |
| 22.2 | O resultado é gravado uma só vez; os estados finais não mudam | `tests/db/scan-model.test.ts` › «o resultado é gravado uma só vez; outro estado não é resultado»<br>`tests/db/scan-model.test.ts` › «%s não volta a PENDING nem muda para outro» | — |
| 22.3 | ERROR → PENDING só por pedido («Repetir a verificação», `file:update`) | `tests/db/library.test.ts` › «repetir a verificação: só de ERROR, com file:update; volta a PENDING com registo e auditoria»<br>`tests/db/scan-model.test.ts` › «ERROR → PENDING só pela aplicação, limpo, na organização do contexto» | — |
| 22.4 | O SHA-256 é calculado no servidor, em fluxo; um SHA-256 ou um tamanho diferentes dão CHECKSUM_MISMATCH | `tests/domain/scan.test.ts` › «vários blocos: o SHA-256 em fluxo é igual ao do node:crypto sobre o ficheiro inteiro»<br>`tests/domain/scan.test.ts` › «bytes a menos ou a mais → CHECKSUM_MISMATCH, mesmo que o hash coincidisse»<br>`tests/db/scanner.test.ts` › «SHA-256 declarado errado → CHECKSUM_MISMATCH (o objecto não é o que o browser disse)» | `scan.size-not-checked` |
| 22.5 | Ordem da decisão: o vírus ganha; um erro do clamd repete; até 2 GB sem veredicto repete, nunca NOT_SCANNED | `tests/domain/scan.test.ts` › «vírus → BLOCKED, mesmo com o SHA-256 diferente (o vírus ganha)»<br>`tests/domain/scan.test.ts` › «erro do clamd → repetir, nunca SHA-256 diferente (a leitura parou a meio)»<br>`tests/domain/scan.test.ts` › «até 2 GB sem resposta do antivírus → repetir (nunca NOT_SCANNED)»<br>`tests/db/scanner.test.ts` › «acima do StreamMaxLength do clamd (e abaixo de 2 GB) → repetir, nunca CLEAN» | — |
| 22.6 | Acima de 2 GB (só a equipa), o clamd não é chamado; o SHA-256 é verificado e o ficheiro fica NOT_SCANNED | `tests/domain/scan.test.ts` › «acima de 2 GB: o clamd não é chamado; só o SHA-256 (NOT_SCANNED)»<br>`tests/db/scanner.test.ts` › «ficheiro da equipa acima de 2 GB → NOT_SCANNED com o SHA-256 verificado, sem passar pelo clamd» | — |
| 22.7 | Os limites do antivírus (MaxFiles, MaxRecursion…) dão BLOCKED | `tests/domain/scan.test.ts` › «limites do antivírus excedidos → BLOCKED com a heurística»<br>`tests/db/scanner.test.ts` › «ZIP acima dos limites do antivírus (MaxFiles) → BLOCKED «Heuristics.Limits.Exceeded»» | — |
| 22.8 | Um BLOCKED é eliminado logicamente no mesmo instante, com auditoria CRITICAL | `tests/db/scan-model.test.ts` › «BLOCKED elimina logicamente no mesmo momento (30 dias), CRITICAL»<br>`tests/db/scanner.test.ts` › «EICAR → BLOCKED com a assinatura, eliminado logicamente, AuditLog CRITICAL»<br>`tests/r2/real-scan.test.ts` › «limpo → CLEAN; EICAR → BLOCKED; SHA-256 errado → CHECKSUM_MISMATCH» | — |
| 22.9 | BLOCKED e CHECKSUM_MISMATCH nunca se restauram; um CHECKSUM_MISMATCH não é eliminado automaticamente | `tests/db/scan-model.test.ts` › «BLOCKED e CHECKSUM_MISMATCH eliminados não se restauram (D4)»<br>`tests/db/scan-model.test.ts` › «CHECKSUM_MISMATCH fica bloqueado sem eliminação automática (D4)»<br>`tests/db/library.test.ts` › «D4: BLOCKED e CHECKSUM_MISMATCH não se restauram (blocked, sem erro da base); CLEAN restaura» | `scan.restore-mismatch` |
| 22.10 | O nome da assinatura nunca aparece numa recusa nem a um cliente | `tests/domain/scan.test.ts` › «cada estado tem rótulo; a mensagem de recusa nunca leva a assinatura»<br>`tests/domain/download-route.test.ts` › «409 com texto em pt-AO, sem o nome da ameaça» | — |
| 22.11 | O papel `versaostudio_scanner` só tem EXECUTE nas três funções e não toca em nenhuma tabela; a app não executa essas funções | `tests/db/scan-model.test.ts` › «privilégios no catálogo: o verificador só tem EXECUTE nas três funções»<br>`tests/db/scan-model.test.ts` › «o verificador não lê nem escreve nenhuma tabela directamente»<br>`tests/db/scan-model.test.ts` › «a aplicação não executa as funções do verificador» | — |
| 22.12 | As funções do verificador filtram a posse | `tests/db/scan-model.test.ts` › «organização errada: não grava (filtro de posse dentro da função)» | — |
| 22.13 | A app não tem UPDATE nas colunas da verificação; um INSERT só nasce PENDING | `tests/db/scan-model.test.ts` › «UPDATE das colunas da verificação pelo papel da aplicação: 42501»<br>`tests/db/scan-model.test.ts` › «INSERT pela aplicação: só PENDING e sem resultado (o trigger recusa o resto)» | — |
| 22.14 | Fila: `SKIP LOCKED`; 3 tentativas a 5 min umas das outras; uma reserva expirada na 3.ª tentativa dá ERROR com WARNING | `tests/db/scan-model.test.ts` › «dois verificadores ao mesmo tempo nunca reservam o mesmo ficheiro (SKIP LOCKED)»<br>`tests/db/scan-model.test.ts` › «1.ª e 2.ª falha: volta à fila daqui a 5 min; 3.ª: ERROR com WARNING»<br>`tests/db/scan-model.test.ts` › «um verificador que parou a meio da 3.ª tentativa: a reserva expira e o ficheiro passa a ERROR» | — |
| 22.15 | Com o clamd em baixo, o verificador não reserva ficheiros; com o R2 em baixo, o ficheiro volta à fila sem decisão | `tests/db/file-scanner-process.test.ts` › «com o clamd em baixo não reserva ficheiros; SIGTERM pára em menos de 5 s»<br>`tests/domain/scan.test.ts` › «R2 indisponível → volta à fila com o motivo, sem decidir» | — |
| 22.16 | O verificador só arranca com o seu próprio papel e só monta os seus segredos; o contentor é fechado | `tests/db/file-scanner-process.test.ts` › «recusa arrancar com outro papel da base, sem mostrar a ligação»<br>`tests/tooling/scan-config.test.ts` › «verificador: só a ligação do papel versaostudio_scanner e o token dele, só de leitura; contentor fechado»<br>`tests/tooling/scan-config.test.ts` › «scanner-login.sh: a palavra-passe segue pelo stdin do psql, numa sessão sem registo de instruções» | — |
| 22.17 | Os bytes nunca ficam no disco da VPS; os temporários do clamd são apagados | `tests/db/scanner.test.ts` › «nenhum ficheiro temporário fica no clamd depois das análises»<br>`tests/tooling/scan-config.test.ts` › «os pontos de montagem dos segredos não contam (docker diff real da app e do verificador)» | — |
| 22.18 | Os registos do verificador não têm nomes, chaves, URLs nem credenciais | `tests/db/no-secrets.test.ts` › «o verificador empacotado (processo): stdout e stderr sem segredos, com R2 em falha incluída»<br>`tests/db/scan-model.test.ts` › «um resultado nunca guarda um URL nem uma assinatura de pedido» | — |
| 22.19 | O ClamAV não publica portas, está só na rede interna e a imagem está fixa por digest | `tests/tooling/scan-config.test.ts` › «nenhum dos dois publica portas; o clamd só está na rede interna «scan» (e na de actualizações)»<br>`tests/tooling/scan-config.test.ts` › «a imagem do ClamAV está fixa por digest (os testes da base lêem-na daqui: tests/db/global-setup.ts)» | — |
| 22.20 | O download confere o estado antes da regra financeira; PENDING, ERROR e CHECKSUM_MISMATCH dão 409; só CLEAN e NOT_SCANNED se descarregam | `tests/db/downloads.test.ts` › «a verificação vem antes da regra financeira: um ficheiro por verificar não gasta o limite do cliente»<br>`tests/db/downloads.test.ts` › «SHA-256 diferente: 409 «bloqueado», sem URL»<br>`tests/domain/scan.test.ts` › «só CLEAN e NOT_SCANNED se descarregam ou entregam (D2, D3)» | — |
| 22.21 | A base recusa publicar um entregável, ou associar-lhe um ficheiro, que não seja CLEAN nem NOT_SCANNED | `tests/db/scan-model.test.ts` › «publicar com um ficheiro por verificar: recusado; depois de CLEAN: aceite»<br>`tests/db/scan-model.test.ts` › «associar um ficheiro por verificar a um entregável já publicado: recusado» | — |
| 22.22 | Um cliente com `file:upload` envia no máximo 2 GB por ficheiro; a equipa mantém os 5 GB | `tests/db/uploads.test.ts` › «D2: um cliente com file:upload envia no máximo 2 GB por ficheiro; a equipa mantém 5 GB»<br>`tests/domain/scan.test.ts` › «cliente: nunca acima do limite do antivírus; equipa: o da política» | `scan.client-size-cap` |
| 22.23 | As alterações na biblioteca têm limite de 60 por minuto e por utilizador; uma recusa por permissão não gasta o limite | `tests/db/abuse.test.ts` › «a 61.ª alteração no mesmo minuto é recusada, e as categorias partilham o mesmo limite»<br>`tests/db/abuse.test.ts` › «um pedido recusado por permissão não gasta o limite» | — |
| 22.24 | Depois do fim do envio, o verificador espera pela resposta do clamd em proporção ao tamanho enviado (falha de 22/11: 127 s para 1 GB contra 120 s); 1 GB tem pelo menos o dobro do medido e 2 GB esperam no máximo 15 min | `tests/infra/clamd.test.ts` › «resposta depois do tempo sem actividade, mas dentro do tempo do tamanho enviado → a resposta conta»<br>`tests/infra/clamd.test.ts` › «um clamd que nunca responde → clamd_timeout, ao fim do tempo do tamanho enviado»<br>`tests/infra/clamd.test.ts` › «com os valores de produção, 1 GB tem margem sobre os 127 s medidos (pelo menos o dobro)» | `clamd.reply-timeout-idle-only`<br>`clamd.reply-timeout-size-ignored`<br>`clamd.reply-margin` |

**Em produção:**
- `verify.sh`:
  - 22.8: o clamd responde a PING, detecta o EICAR e tem assinaturas com menos de 3 dias;
  - 22.11: o papel do verificador tem login, não é super nem tem `bypassrls`, não tem privilégios em
    tabelas e só executa as 3 funções;
  - 22.13: a app não escreve nas colunas da verificação;
  - 22.14: não há ficheiros por verificar há mais de 1 h nem em ERROR;
  - 22.16: o `file-scanner` monta só os seus segredos;
  - 22.17: protecção da VPS (ST-8.4) — camada gravável vazia, `/tmp` sem ficheiros grandes, temporários do
    clamd vazios.
- `r2-real-proof.sh` envia o EICAR ao clamd de produção (`tests/r2/real-scan.test.ts`).
- `restore-test.sh`, depois de um restauro:
  - 22.11: o papel do verificador é criado sem login e só ele executa `scanner_claim`;
  - 22.13: a app continua sem UPDATE em `scanStatus` e o estado da verificação não se marca à mão.

## ADR-023 — «Não analisado» nos arquivos, token só de leitura, rollback dos scripts da base

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 23.1 | No rollback, os scripts da base vêm das migrações aplicadas (cópia em `shared/db-scripts`); a app continua sem UPDATE nas colunas da verificação | `tests/db/rollback-privileges.test.ts` › «rollback para f2b87b3: usa a cópia guardada; a app continua sem UPDATE nas colunas da verificação»<br>`tests/db/rollback-privileges.test.ts` › «deploy normal: os scripts do código, e a cópia guardada com a última migração aplicada» | — |
| 23.2 | Sem uma cópia válida, o deploy pára antes de tocar na app | `tests/db/rollback-privileges.test.ts` › «rollback sem cópia, ou com a cópia de outra migração: recusa (o deploy pára antes de tocar na app)»<br>`tests/tooling/scan-config.test.ts` › «rollback: os scripts da base vêm das migrações aplicadas (deploy/lib/db-scripts.sh), nunca do código instalado» | — |
| 23.3 | O token do R2 do verificador é próprio e só de leitura: se conseguir escrever ou apagar, a prova falha e a chave de prova é apagada | `tests/domain/token-check.test.ts` › «escreve → falha, e a prova é apagada logo»<br>`tests/domain/token-check.test.ts` › «não escreve mas apaga → falha»<br>`tests/db/file-scanner-process.test.ts` › «um token que escreve → saída 1 com o motivo; a chave de prova é apagada; nenhum segredo na saída» | — |
| 23.4 | `configure-r2-scanner.sh` recusa o token da app e repõe o anterior se a prova falhar; sem token, o deploy pára | `tests/tooling/scan-config.test.ts` › «configure-r2-scanner.sh: lê o token escondido (nunca da linha de comandos), recusa o da aplicação e repõe o anterior se a prova falhar»<br>`tests/tooling/scan-config.test.ts` › «token só de leitura do verificador: exigido antes de construir, criado vazio pelo setup-secrets, provado pelo verify.sh» | — |
| 23.5 | `MaxScanSize` = `MaxFileSize` (2000 MiB): um ficheiro grande dentro de um ZIP dá sempre alerta, nunca «OK» | `tests/tooling/scan-config.test.ts` › «MaxFileSize ≥ MaxScanSize, em produção e nos testes: um ficheiro grande dentro de um ZIP dá alerta, nunca «OK»»<br>`tests/db/scanner.test.ts` › «prova dos limites do clamd em uso: ZIP com um ficheiro interno acima do limite → alerta de tamanho; abaixo → OK» | — |
| 23.6 | Os alertas de tamanho dão NOT_SCANNED, com o motivo e o SHA-256 verificado (`SCAN_SKIPPED`, `file.scan.not_scanned`) | `tests/domain/scan.test.ts` › «arquivo com conteúdo acima do limite → NOT_SCANNED com o motivo, nunca CLEAN»<br>`tests/db/scanner.test.ts` › «ZIP com um ficheiro interno acima do limite → NOT_SCANNED com o motivo (antes: CLEAN)»<br>`tests/db/scanner.test.ts` › «ZIP dentro de ZIP, com o ficheiro grande no de dentro → NOT_SCANNED» | — |
| 23.7 | Um vírus encontrado antes do limite ganha (BLOCKED); um SHA-256 diferente é decidido antes | `tests/db/scanner.test.ts` › «um vírus encontrado antes do limite ganha ao «não analisado» → BLOCKED»<br>`tests/domain/scan.test.ts` › «arquivo acima do limite com o SHA-256 diferente → CHECKSUM_MISMATCH (o SHA-256 decide antes)» | — |
| 23.8 | Um ficheiro NOT_SCANNED nunca aparece como «Verificado» | `tests/domain/scan.test.ts` › «não analisado diz sempre «Não analisado», com o motivo, e nunca «Verificado» (ficheiro > 2 GB, arquivo, desconhecido)»<br>`tests/db/library.test.ts` › «não analisado (ajuste de 20/11): a lista e o detalhe levam o motivo; o rótulo diz «Não analisado», nunca «Verificado»»<br>`tests/ui/library-scan-tag.test.ts` › «a lista desenha a etiqueta em todas as linhas, sem condição sobre o estado» | — |

**Em produção:**
- `verify.sh`:
  - 23.1: a cópia dos scripts é da última migração e igual à desta versão;
  - 23.3: o token do verificador é diferente do da app e só lê;
  - 23.5: o ClamAV usa a configuração do clone e, no clamd em uso, um arquivo acima do limite dá «não
    analisado».

## ADR-024 — «Não analisado» conforme quem enviou; libertação pelo OWNER

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 24.1 | A base calcula `uploadedByClient` no INSERT e ignora o valor da app; um membro desactivado conta como de fora | `tests/db/not-scanned-origin.test.ts` › «membro da equipa → false; cliente (ClientUser) → true; desconhecido → true; o valor enviado é ignorado»<br>`tests/db/not-scanned-origin.test.ts` › «um membro desactivado conta como de fora da equipa (fica bloqueado, o lado seguro)» | — |
| 24.2 | `uploadedByClient` é imutável: a app não tem o privilégio e a guarda recusa até o dono do esquema | `tests/db/not-scanned-origin.test.ts` › «depois do envio não muda: a app nem tem o privilégio, e o dono do esquema é recusado pela guarda» | — |
| 24.3 | O NOT_SCANNED de um cliente dá 409 à equipa (até ao OWNER) e ao cliente, com `SCAN_NOT_RELEASED` e sem URL | `tests/db/not-scanned-origin.test.ts` › «a equipa (até o OWNER) e o cliente recebem not_released; ACCESS_DENIED com o motivo; nenhum URL»<br>`tests/domain/scan.test.ts` › «1. de um cliente: bloqueado por omissão» | `scan.client-upload-unreleased` |
| 24.4 | O NOT_SCANNED da equipa descarrega-se pela equipa, com o aviso «Não analisado» | `tests/db/not-scanned-origin.test.ts` › «a equipa descarrega; o cliente só com a partilha confirmada; o rótulo e o aviso dizem «Não analisado»»<br>`tests/domain/scan.test.ts` › «2. da equipa: descarrega-se, com o aviso «Não analisado»» | — |
| 24.5 | Libertar exige `file:release_unscanned` (só o OWNER) e uma justificação de 10 a 500 caracteres | `tests/db/not-scanned-origin.test.ts` › «só o OWNER: ADMIN, PRODUCER e o cliente recebem forbidden, sem mudar nada»<br>`tests/db/not-scanned-origin.test.ts` › «justificação de 10 a 500 caracteres» | — |
| 24.6 | A libertação gera `AuditLog` CRITICAL (quem, quando, porquê) e `SCAN_RELEASED`; o ficheiro continua «Não analisado» | `tests/db/not-scanned-origin.test.ts` › «liberta: AuditLog CRITICAL com quem, quando e porquê; SCAN_RELEASED; depois descarrega-se, e continua «Não analisado»»<br>`tests/domain/scan.test.ts` › «3. libertado por um OWNER: descarrega-se, e continua «Não analisado»» | — |
| 24.7 | A libertação é única e não se retira; a base exige um OWNER activo e um NOT_SCANNED de cliente não eliminado | `tests/db/not-scanned-origin.test.ts` › «uma vez só: a segunda vez not_releasable, sem segundo registo»<br>`tests/db/not-scanned-origin.test.ts` › «a base também guarda: só um OWNER activo, só um NOT_SCANNED de cliente, a libertação não muda nem se retira»<br>`tests/db/not-scanned-origin.test.ts` › «um ficheiro eliminado ou um CLEAN não se libertam» | — |
| 24.8 | BLOCKED e CHECKSUM_MISMATCH nunca se libertam | `tests/domain/scan.test.ts` › «os outros estados não dependem de quem enviou; só um NOT_SCANNED de cliente se liberta» | — |

**Em produção:**
- `verify.sh`:
  - 24.2: a app não escreve em «enviado por cliente»;
  - 24.7: a guarda da origem e da libertação (`FileObject_origin_guard`) está activa.
- `restore-test.sh` confirma que, depois de um restauro, a app continua sem UPDATE em `uploadedByClient`
  (24.2).

## ADR-025 — Partilha com o cliente de um «não analisado» da equipa; guarda do rollback

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 25.1 | O cliente só descarrega um NOT_SCANNED da equipa depois da confirmação, mesmo num entregável já publicado | `tests/db/not-scanned-origin.test.ts` › «por confirmar: a equipa descarrega, o cliente recebe not_confirmed (ACCESS_DENIED SCAN_SHARE_NOT_CONFIRMED), mesmo num entregável já publicado»<br>`tests/db/downloads.test.ts` › «NOT_SCANNED enviado pela equipa (acima de 2 GB, SHA-256 verificado): a equipa descarrega; o cliente só com a partilha confirmada (D2; ADR-024 caso 2; ADR-025)» | `scan.share-without-confirmation` |
| 25.2 | Confirmar exige `deliverable:publish` e a caixa marcada | `tests/db/not-scanned-origin.test.ts` › «só quem partilha (deliverable:publish): EDITOR, STAFF e o cliente recebem forbidden; sem a caixa marcada, nada muda»<br>`e2e/files.spec.ts` › «um ZIP64 fica «Não analisado» e a partilha com o cliente pede confirmação» | — |
| 25.3 | A confirmação gera `AuditLog` WARNING (quem, quando) e `SCAN_SHARE_CONFIRMED`; faz-se uma só vez | `tests/db/not-scanned-origin.test.ts` › «confirma (PRODUCER): AuditLog WARNING com quem e quando; SCAN_SHARE_CONFIRMED; o cliente descarrega; uma vez só» | — |
| 25.4 | Só se confirma um NOT_SCANNED da equipa, activo; nunca o de um cliente, um CLEAN ou um eliminado | `tests/db/not-scanned-origin.test.ts` › «não se confirma: um não analisado de um cliente (ADR-024), um CLEAN, um eliminado»<br>`tests/domain/scan.test.ts` › «um não analisado de um cliente não se confirma (liberta-o um OWNER, ADR-024)» | — |
| 25.5 | Na base: um membro activo, o «quando» da base, imutável; nenhum ficheiro nasce confirmado | `tests/db/not-scanned-origin.test.ts` › «a base também guarda: só um membro activo; o «quando» é o da base; não muda nem se retira; não nasce confirmado; nunca num ficheiro de cliente» | — |
| 25.6 | A base recusa publicar ou associar com um NOT_SCANNED da equipa por confirmar | `tests/db/not-scanned-origin.test.ts` › «entregáveis: publicar com um não analisado da equipa por confirmar é recusado; depois da confirmação, publica-se»<br>`tests/db/not-scanned-origin.test.ts` › «entregáveis: associar a um entregável publicado um não analisado da equipa por confirmar é recusado» | — |
| 25.7 | O aviso do portal do cliente (`clientNotScannedNotice`) diz «não analisado», sem assinaturas | `tests/domain/scan.test.ts` › «o texto da confirmação e o aviso do portal do cliente: «não analisado», sem assinaturas» | — |
| 25.8 | Um rollback para antes da 008/009 mostra as regras perdidas e pede o nome da migração; sem confirmação, o clone volta e o deploy pára | `tests/tooling/rollback-guard.test.ts` › «rollback para antes da 008: perde a 008 e a 009, com a regra de cada uma»<br>`tests/tooling/rollback-guard.test.ts` › «CONFIRMAR_ROLLBACK com a migração mais antiga perdida: confirma; outro valor: recusa»<br>`tests/tooling/rollback-guard.test.ts` › «sem confirmação: o clone volta à versão em funcionamento e o deploy pára» | — |
| 25.9 | A guarda corre depois do checkout e antes de construir; o rollback automático não pede confirmação, mas avisa | `tests/tooling/rollback-guard.test.ts` › «verifica depois do checkout e antes de construir, e outra vez, obrigatória, antes das migrações»<br>`tests/tooling/rollback-guard.test.ts` › «o rollback automático não pede confirmação mas avisa as regras perdidas» | — |

**Em produção:**
- `verify.sh` confirma que a guarda da partilha com o cliente (`FileObject_share_guard`) está activa
  (25.5, 25.6).

## ADR-026 — Arquivos que o antivírus não abre por inteiro

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 26.1 | Um «OK» do clamd num ZIP que ele não abre por inteiro dá NOT_SCANNED, nunca CLEAN | `tests/domain/zip-index.test.ts` › ««OK» do clamd num arquivo que ele não abre → NOT_SCANNED com o motivo; sem problema → CLEAN»<br>`tests/db/scanner.test.ts` › «ZIP64 com o EICAR → NOT_SCANNED, nunca CLEAN (antes: CLEAN)»<br>`tests/r2/real-scan.test.ts` › «ADR-026: EICAR num ZIP → BLOCKED; num ZIP64 o clamd de produção não o vê, e o verificador → NOT_SCANNED» | — |
| 26.2 | O ZIP64 é detectado em qualquer marcador, num ZIP interno e com bytes à frente | `tests/domain/zip-index.test.ts` › «marcador ZIP64 %s → zip64»<br>`tests/db/scanner.test.ts` › «marcador ZIP64 %s → NOT_SCANNED»<br>`tests/db/scanner.test.ts` › «ZIP64 dentro de um ZIP normal, com outro nome → NOT_SCANNED»<br>`tests/db/scanner.test.ts` › «ZIP64 com bytes à frente (auto-extraível) → NOT_SCANNED» | — |
| 26.3 | Um ficheiro interno cifrado (bit 0/6 ou AES) dá NOT_SCANNED | `tests/domain/zip-index.test.ts` › «cifrado no índice, ou só no cabeçalho local → encrypted; AES (método 99) também»<br>`tests/db/scanner.test.ts` › «ZIP cifrado (o antivírus não o decifra) → NOT_SCANNED» | — |
| 26.4 | Um método de compressão que não seja stored nem deflate dá NOT_SCANNED | `tests/domain/zip-index.test.ts` › «compressão que o verificador não lê (bzip2) → unsupported_method» | — |
| 26.5 | Limites contados pelo verificador: ficheiro interno, total, número de ficheiros, níveis, ZIP interno grande, índice grande | `tests/domain/zip-index.test.ts` › «ficheiro interno acima do limite: declarado, ou escondido por um tamanho declarado menor»<br>`tests/domain/zip-index.test.ts` › «total acima do limite, contando os ZIPs internos → total_too_large»<br>`tests/domain/zip-index.test.ts` › «ficheiros internos a mais (contando os de dentro) → too_many_entries»<br>`tests/domain/zip-index.test.ts` › «ZIP dentro de ZIP: ZIP64 lá dentro → zip64; níveis a mais → too_deep; grande demais → nested_too_large»<br>`tests/domain/zip-index.test.ts` › «índice maior que o fim guardado → index_too_large (nunca «ok» por não o ver)» | — |
| 26.6 | Uma estrutura ilegível (truncada, entradas sobrepostas, tamanho falso, dados inválidos) dá NOT_SCANNED | `tests/domain/zip-index.test.ts` › «entradas sobrepostas (zip bomb) → unreadable»<br>`tests/domain/zip-index.test.ts` › «truncado (começa como ZIP, sem índice) ou com dados comprimidos inválidos → unreadable»<br>`tests/domain/zip-index.test.ts` › «tamanho declarado diferente do real (abaixo do limite) → unreadable»<br>`tests/db/scanner.test.ts` › «ZIP truncado (começa como ZIP, sem índice) → NOT_SCANNED» | — |
| 26.7 | Os limites do verificador são os do `clamd.conf` | `tests/domain/zip-index.test.ts` › «os limites de produção são os do clamd.conf, com folga para o contentor de 256 MiB»<br>`tests/tooling/scan-config.test.ts` › «ADR-026: o verificador aplica os mesmos limites que o clamd.conf ao que o clamd não abre» | — |
| 26.8 | Um vírus e um SHA-256 diferente ganham ao «não analisado» | `tests/domain/zip-index.test.ts` › «um SHA-256 diferente ganha ao «não analisado»»<br>`tests/db/scanner.test.ts` › «ZIP normal com bytes à frente → CLEAN; com o EICAR → BLOCKED» | — |
| 26.9 | Uma falha do R2 na segunda leitura não decide nada: o ficheiro volta à fila | `tests/domain/zip-index.test.ts` › «uma falha na segunda leitura sobe (o ficheiro volta à fila), não decide» | — |
| 26.10 | O motivo cabe no resultado (≤ 200, sem URL) e tem rótulo, aviso e aviso do cliente; um ZIP normal (Office) continua CLEAN | `tests/domain/zip-index.test.ts` › «todos os motivos cabem no resultado gravado (≤ 200, sem URL) e têm rótulo, aviso e aviso do cliente»<br>`tests/db/scanner.test.ts` › «documento do Office limpo (é um ZIP) → CLEAN; ZIP dentro de ZIP limpo → CLEAN» | — |

**Em produção:**
- `r2-real-proof.sh` corre a prova do ZIP64 no clamd de produção (`tests/r2/real-scan.test.ts`) (26.1).
- `verify.sh` confirma, no clamd em uso, que um arquivo acima do limite dá «não analisado».

## ADR-027 — Entregáveis no backoffice: retirar do cliente, tirar ficheiros, eliminar

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 27.1 | A lista e o detalhe exigem `deliverable:read`, mostram só a organização e, no âmbito `own`, só os projectos atribuídos | `tests/db/deliverables-admin.test.ts` › «lista só os da organização; os eliminados só com o estado «Eliminado»; filtros por projecto e cliente»<br>`tests/db/deliverables-admin.test.ts` › ««own»: um fotógrafo só vê os entregáveis dos projectos atribuídos» | `deliverables.list-without-own` |
| 27.2 | O menu e o link para o entregável só aparecem com `deliverable:read` | `tests/ui/deliverables-ui.test.ts` › «o menu mostra «Entregáveis» só com deliverable:read, entre Ficheiros e Armazenamento»<br>`tests/ui/deliverables-ui.test.ts` › «sem deliverable:read, o título fica sem link» | — |
| 27.3 | Cada acção exige a sua permissão (`deliverable:publish` para retirar e tirar, `deliverable:delete` para eliminar) | `tests/domain/deliverable-admin.test.ts` › «cada acção exige a sua permissão e nada chega à porta sem ela» | — |
| 27.4 | D1: só se retira um entregável num dos 4 estados de entrega, com `publishedAt`; passa a ARCHIVED e mantém a data; o cliente perde o acesso; WARNING | `tests/domain/deliverable-admin.test.ts` › «só com o cliente: os quatro estados de entrega com data de publicação»<br>`tests/db/deliverables-admin.test.ts` › «o cliente perde o download logo a seguir; ARCHIVED com publishedAt; AuditLog WARNING» | `deliverables.withdraw-clears-published` |
| 27.5 | Retirar, eliminar, libertar e revogar exigem uma confirmação explícita (a caixa marcada ou o título escrito) | `tests/domain/deliverable-admin.test.ts` › «confirmações: sem a caixa marcada ou com outro título, nada chega à porta» | — |
| 27.6 | Só se tira um ficheiro com o entregável fora do cliente; o ficheiro fica na biblioteca (MOVED + WARNING) e o registo não conta como acesso | `tests/domain/deliverable-admin.test.ts` › «tirar um ficheiro só fora do cliente e não eliminado»<br>`tests/db/deliverables-admin.test.ts` › «recusado com o entregável com o cliente; depois de retirado, sai e fica na biblioteca» | `deliverables.detach-while-published`, `deliverables.detach-log-counts-as-access` |
| 27.7 | D2: eliminar exige o título escrito (vazio nunca confirma) e gera `AuditLog` CRITICAL | `tests/domain/deliverable-admin.test.ts` › «o título escrito tem de ser igual (sem contar espaços nas pontas); vazio nunca confirma»<br>`tests/db/deliverables-admin.test.ts` › «nunca publicado e sem registos: apaga a linha; o ficheiro fica na biblioteca, sem eliminar» | `deliverables.empty-confirmation` |
| 27.8 | A linha só se apaga se o entregável nunca foi publicado e não tem registos; senão fica PURGED, e os ficheiros ficam eliminados com 30 dias de restauro | `tests/domain/deliverable-admin.test.ts` › «apaga só o que nunca foi publicado e não tem registos; o resto passa a PURGED»<br>`tests/db/deliverables-admin.test.ts` › «publicado e com registos: PURGED; os ficheiros saem e ficam eliminados com 30 dias; nada se apaga»<br>`tests/db/deliverables-admin.test.ts` › «rascunho com registos (envio directo para o entregável): PURGED, porque a base não deixa apagar» | `deliverables.hard-delete-with-logs` |
| 27.9 | D3: toda a equipa vê só «Bloqueado: pagamento pendente», sem valores; o saldo e a factura só saem com `ledger:read`, decididos no caso de uso | `tests/db/deliverables-admin.test.ts` › «D3: todos vêem «Bloqueado: pagamento pendente»; o saldo e a factura só quem tem ledger:read»<br>`tests/domain/deliverable-admin.test.ts` › «D3: o saldo só sai para ledger:read; a etiqueta é a mesma para todos»<br>`tests/ui/deliverables-ui.test.ts` › «D3: o detalhe só desenha o saldo quando o caso de uso o devolve (ledger:read)» | `deliverables.finance-to-everyone`, `deliverables.payment-label` |
| 27.10 | O texto «o que o cliente vê» vem da mesma decisão do download (`decideDownload`) | `tests/domain/deliverable-admin.test.ts` › «a mesma decisão do download do cliente» | — |
| 27.11 | As alterações têm limite de 30 por minuto e por utilizador | `tests/domain/deliverable-admin.test.ts` › «limite por utilizador nas alterações» | — (a falha fechada está em «Sem teste») |

**Em produção:** os scripts não fazem nenhuma verificação específica do ADR-027. O percurso completo está
coberto pelo teste de ponta a ponta:
- `e2e/deliverables.spec.ts` › «retirar do cliente, data de retenção, retenção vencida e eliminar»

## ADR-028 — Libertação ao cliente e data de retenção na página do entregável

| # | Regra | Teste | Mutação |
|---|---|---|---|
| 28.1 | Só se liberta um entregável protegido, não eliminado e ainda por libertar; só se revoga uma libertação em vigor, com a caixa marcada | `tests/domain/deliverable-admin.test.ts` › «libertar só um protegido, não eliminado e por libertar; revogar só uma libertação em vigor»<br>`tests/db/deliverables-admin.test.ts` › «libertar: não protegido, eliminado ou de outra organização é recusado» | `release.unprotected`, `release.revoke-purged`, `release.revoke-unconfirmed` |
| 28.2 | Libertar exige `deliverable:release` (o ADMIN e o PRODUCER não a têm); justificação, confirmação e limite por utilizador são verificados antes da porta | `tests/domain/deliverable-admin.test.ts` › «ADR-028 libertação: só deliverable:release (OWNER, FINANCE_MANAGER); justificação e confirmação antes da porta»<br>`tests/ui/deliverables-ui.test.ts` › «ADR-028: libertar e revogar só com deliverable:release; retenção só com deliverable:delete e fora dos eliminados» | `release.permission` |
| 28.3 | Libertado, o cliente em dívida descarrega; revogado, volta a bloquear; nada financeiro muda; CRITICAL com o saldo | `tests/db/deliverables-admin.test.ts` › «libertar: o cliente em dívida passa a descarregar; revogar volta a bloquear; nada financeiro muda»<br>`e2e/deliverables.spec.ts` › «libertar ao cliente sem o pagamento e revogar» | `release.reason-length` |
| 28.4 | O store nunca liberta um entregável PURGED (regressão da corrida com a eliminação) | `tests/db/deliverables-admin.test.ts` › «regressão: o store da libertação nunca liberta um entregável eliminado (corrida com a eliminação)» | `release.store-purged` |
| 28.5 | A data de retenção não elimina nada; vencida, aparece na lista e no filtro; um entregável eliminado ou sem data nunca está vencido | `tests/db/deliverables-admin.test.ts` › «retenção vencida: aparece no filtro e na página; nada é eliminado sozinho»<br>`tests/domain/deliverable-admin.test.ts` › «vencida quando a data passou; um eliminado ou sem data nunca está vencido»<br>`tests/ui/deliverables-ui.test.ts` › «ADR-028: a lista filtra «Retenção vencida» e marca-a a vermelho» | `retention.filter-ignored` |
| 28.6 | A data é um dia de Luanda (UTC+1) que existe, depois de hoje e até 10 anos; guarda-se a meia-noite de Luanda | `tests/domain/deliverable-admin.test.ts` › «a data de retenção: dia que existe, depois de hoje (Luanda), até 10 anos; meia-noite de Luanda»<br>`tests/domain/deliverable-admin.test.ts` › «o dia de Luanda é UTC+1» | `retention.invalid-day`, `retention.today-allowed`, `retention.utc-day` |
| 28.7 | Marcar a retenção exige `deliverable:delete` (OWNER e ADMIN), só num entregável não eliminado, com `AuditLog` WARNING (antes e depois) | `tests/domain/deliverable-admin.test.ts` › «ADR-028 retenção: só deliverable:delete; uma data inválida não chega à porta»<br>`tests/db/deliverables-admin.test.ts` › «retenção: OWNER e ADMIN marcam e tiram a data, com auditoria; PRODUCER não; eliminado e outra organização não»<br>`e2e/deliverables.spec.ts` › «retirar do cliente, data de retenção, retenção vencida e eliminar» | `retention.permission`, `retention.audit-severity` |

**Em produção:** os scripts não fazem nenhuma verificação específica do ADR-028.

---

## Sem teste quando o mapa foi feito, fechadas na fase 9 (21/11)

O primeiro levantamento encontrou três regras sem teste e duas só em parte. Os testes abaixo foram escritos
a seguir, correm no `test:db` ou no Playwright, e foram vistos a falhar com a regra partida.

| Regra | ADR, secção | Teste novo | Mutação |
|---|---|---|---|
| Com o Redis em baixo, os limites falham fechados: o pedido não continua | ADR-016 §2.2; ADR-019 §2.2 (passo 1); ADR-027 §1.6; ADR-028 §1.1 | `tests/db/uploads.test.ts` › «o limitador lança em vez de deixar passar»<br>`tests/db/uploads.test.ts` › «iniciar um envio com o Redis em baixo: lança e não cria nada na base»<br>`tests/db/downloads.test.ts` › «Redis em baixo: o download lança antes do URL e não fica registo (falha fechado → 503 na rota)» | `ratelimit.fail-open` |
| O download é um `302` para o R2 (o URL nunca vai em JSON), com `Referrer-Policy: no-referrer` e `no-store`; URL de 5 min | ADR-019 §2.2 (passo 6) e §5 | `e2e/files.spec.ts` › «enviar, verificar, nova versão, mover, eliminar e restaurar» (desktop, tablet e telemóvel) | — (o teste falha se a rota devolver outro código ou cabeçalho) |
| Concorrência no store dos entregáveis: bloqueio da linha e escrita condicional ao estado lido | ADR-027 §1.6 | `tests/db/deliverables-admin.test.ts` › «dois «Retirar do cliente» ao mesmo tempo: um passa, o outro é recusado, uma só auditoria»<br>› «tirar o mesmo ficheiro duas vezes ao mesmo tempo: um passa, um só registo MOVED»<br>› «duas eliminações ao mesmo tempo: um PURGED, os ficheiros eliminados uma vez, uma só auditoria»<br>› «eliminar e retirar ao mesmo tempo: termina PURGED, nunca ARCHIVED depois de eliminado» | Manual: tirar só o bloqueio ou só a escrita condicional é equivalente (o outro segura); tirar os dois deu `['ok','ok']` e o teste falhou |
| Um envio novo para um entregável já publicado é aceite e só se descarrega depois de verificado | ADR-022 §2.6 | `tests/db/scan-model.test.ts` › «um envio novo para um entregável já publicado: aceite por verificar; o entregável continua publicado» (o download por verificar já era recusado: `tests/db/downloads.test.ts` › «por verificar ou em erro: 409 «em verificação» para a equipa e para o cliente, ACCESS_DENIED SCAN_PENDING») | — |
| O aviso dos 8 GB não bloqueia | ADR-016 §2.7 | `tests/db/storage-quotas.test.ts` › «acima do aviso da conta, um envio que cabe nas quotas é aceite (o aviso não bloqueia)» | — |

**Sem teste hoje:** nenhuma regra crítica do levantamento.

---

## Totais

- **Regras:** 134 nas tabelas (ADR-016: 23 · 019: 19 · 021: 15 · 022: 24 · 023: 8 · 024: 8 · 025: 9 ·
  026: 10 · 027: 11 · 028: 7) e as 5 da secção anterior. Todas com pelo menos um teste com nome.
- **Catálogo de mutações:** 36 entradas em `tests/mutations/catalog.ts` (28 unitárias, 8 da base), todas
  ligadas a uma regra; corre com `node scripts/qa/mutate.ts`.
- **Títulos:** os títulos citados foram conferidos por script contra o código-fonte: cada um aparece,
  literalmente, no ficheiro citado.
