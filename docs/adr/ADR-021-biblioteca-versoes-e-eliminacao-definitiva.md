# ADR-021 — Biblioteca de ficheiros: versões, eliminação em dois passos e categorias

**Data:** 2026-11-20 · **Estado:** aceite (fase 7 aprovada pelo responsável a 2026-11-20, «Approve
phase 7», com as decisões D1–D5 como propostas)
**Complementa:** ADR-016 (armazenamento R2, quotas), ADR-019 (download), ADR-013 (RLS),
ADR-008/ADR-014 (`requirePermission`). **Não substitui nada.**
**Proposta:** [`storage-fase-7-proposta.md`](../roadmap/storage-fase-7-proposta.md) ·
**Migração:** [`006-biblioteca-st7.md`](../migrations/006-biblioteca-st7.md) ·
**Plano:** [`storage-r2-tasks.md`](../roadmap/storage-r2-tasks.md), fase 7

---

## 1. Contexto

As fases 3 a 6 deixaram ficheiros no R2 com quota, envio e download, mas sem forma de os encontrar,
organizar, substituir ou eliminar. A fase 7 acrescenta a biblioteca (ST-7.1), as categorias
(ST-7.2) e as versões (ST-7.3). Decisões do responsável (20/11):

| | Decisão |
|---|---|
| D1 | Um ficheiro eliminado restaura-se durante **30 dias**; depois sai do R2 automaticamente |
| D2 | Mover só entre projectos **do mesmo cliente** |
| D3 | Guardar **todas** as versões; cada uma conta na quota |
| D4 | `file:read` OWN/ADM/PRD (🔒 PHO/VID/EDT/STF), `file:update` OWN/ADM/PRD, `file:purge` só OWNER, `file_category:manage` OWN/ADM; `file:delete` mantém-se OWN/ADM |
| D5 | 11 categorias iniciais |

## 2. Decisões

### 2.1 Versões: cada versão é um ficheiro, ligado à primeira
- Cada versão é um `FileObject` com os seus bytes, chave, quota e registos. A primeira tem
  `versionOfId` nulo; as outras apontam para ela (`versionOfId` = id da primeira) e numeram-se 2, 3…
- O número calcula-o o servidor, com a primeira versão bloqueada (`FOR UPDATE`) até ao fim da
  transacção; conta também os envios cancelados, por isso um número nunca se reutiliza.
- Uma nova versão é um envio normal da fase 5 com `replacesFileId`: o mesmo contrato, as mesmas
  verificações, mais `file:update`. Fica no projecto do ficheiro, herda a categoria e não entra num
  entregável no envio.
- A biblioteca mostra a versão mais recente que não esteja eliminada. **Eliminar a versão mais
  recente repõe a anterior** como actual (cada versão elimina-se e restaura-se sozinha).
- **Desvio à proposta:** a proposta dizia `versionGroupId` obrigatório com backfill. Com
  `versionOfId` opcional, um ficheiro sem versões não muda, não há backfill, e o grupo é
  `coalesce(versionOfId, id)`. As garantias são as mesmas (único, imutável, mesmo projecto).

### 2.2 Unidades das alterações
- **Da versão:** nome, eliminar, restaurar, eliminação definitiva.
- **Do ficheiro inteiro (todas as versões):** categoria e projecto. A base impõe o projecto comum no
  fim da transacção (trigger diferido).

### 2.3 Mover (D2)
- Só para um projecto do mesmo cliente, visível para quem move. O grupo inteiro muda; a chave no
  R2 não. A quota passa de um projecto para o outro pelo trigger da fase 4 e recusa acima do limite.
- **Desvio à proposta:** a proposta dizia que mover «tira o ficheiro do entregável». Ficou ao
  contrário: um ficheiro num entregável **não se move** (`in_deliverable`; publicado:
  `in_published_deliverable`). Tirar um ficheiro de um entregável é uma decisão sobre o entregável,
  não um efeito secundário de arrumar a biblioteca.

### 2.4 Eliminação em dois passos (D1)
1. **Eliminar** (`file:delete`): `deletedAt` e `purgeAt` = +30 dias. Continua a contar na quota e no
   custo. Restaura-se até lá. Um ficheiro de um entregável publicado não se elimina.
2. **Eliminação definitiva:**
   - **à mão** (`file:purge`, só OWNER): só de um ficheiro já eliminado, com o nome escrito para
     confirmar; ou
   - **automática**, quando `purgeAt` passa.

   Em ambos os casos: primeiro a base (`purgeRequestedAt`, irreversível pelo trigger; AuditLog
   CRITICAL à mão, CRON na automática), depois o `DeleteObject` no R2, depois `purgedAt` (a quota
   liberta-se). Se o R2 falhar, o pedido fica, o ficheiro já não se restaura e a tarefa horária
   conclui. A linha nunca se apaga: a aplicação perdeu `DELETE` e `TRUNCATE` em `FileObject` e
   `FileCategory`.
- **Desvio à proposta:** a proposta previa uma tarefa diária nova. A eliminação automática entrou na
  **tarefa horária de limpeza** que já existia (`deploy/storage-cleanup.sh`, contentor
  `storage-tools`): menos uma entrada no cron, o mesmo contentor com só a base e o token dos
  ficheiros, e o atraso máximo desce de 24 h para 1 h. O `monitor.sh` avisa se a tarefa ficar 3 h
  sem concluir; o `verify.sh` confirma que nenhuma eliminação está em atraso há mais de 2 h.

### 2.5 Permissões (D4)
- Quatro permissões novas no `rbac.md` e no `permissions.ts`, com o teste que os compara. O nome
  ficou `file_category:manage` (a proposta escrevia `file-category:manage`; o formato das permissões
  não aceita hífenes).
- Com âmbito «own», todas as leituras e escritas filtram pelos projectos atribuídos; o que não é do
  actor responde 404, sem dizer porquê.

### 2.6 Categorias (D5)
- 11 iniciais em cada organização (existentes pela migração, novas por trigger). Criar, renomear,
  desactivar e activar com `file_category:manage`. Nunca se apagam: desactivadas, deixam de aparecer
  nos envios e os ficheiros que as têm mantêm-nas.

## 3. Consequências

- **Positivas:** histórico completo por ficheiro (FileAccessLog) e por organização (AuditLog);
  nenhuma operação da biblioteca apaga dados sem dois passos; a quota está sempre certa, porque é o
  trigger que a acerta.
- **Negativas:** eliminar uma versão antiga não poupa nada durante 30 dias (D1, D3). Um ficheiro num
  entregável tem de sair dele antes de se mover.
- **Fora desta fase:** acesso do CLIENT à biblioteca (depende de ST-8.5/8.6), miniaturas e
  armazenamento de acesso infrequente.

## 4. Verificação

- Testes: `tests/db/library-model.test.ts`, `tests/db/library.test.ts`, `tests/db/uploads.test.ts`
  (versões), `tests/domain/library.test.ts`, `tests/tooling/storage-cleanup.test.ts`,
  `tests/r2/real-purge.test.ts` (bucket real, pelo `r2-real-proof.sh`).
- Mutação: 11 alterações, 11 apanhadas (uma só depois de um teste novo).
- `verify.sh`: privilégios em `FileObject`/`FileCategory`, categorias iniciais, trigger diferido,
  limpeza < 2 h, nenhuma eliminação em atraso, `/admin/ficheiros` sem sessão → entrada.
