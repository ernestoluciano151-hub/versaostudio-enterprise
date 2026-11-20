# Fase 7 do armazenamento — Biblioteca de ficheiros (proposta)

> **Estado:** **aprovada pelo responsável a 20/11/2026** («Approve phase 7»), com as decisões D1–D5 como propostas.
> Tarefas: ST-7.1, ST-7.2 e ST-7.3 em [`storage-r2-tasks.md`](storage-r2-tasks.md).
> Base: [STORAGE-ARCHITECTURE.md](../STORAGE-ARCHITECTURE.md), [ADR-016](../adr/ADR-016-armazenamento-r2.md),
> [ADR-019](../adr/ADR-019-download-livro-razao-e-csp.md), [rbac.md](../security/rbac.md).

## 1. Requisitos

| Tarefa | O que entrega | Critério de aceite (do plano) |
|---|---|---|
| ST-7.1 | Biblioteca no backoffice. Filtros por cliente, projecto, categoria, data, tipo e tamanho. Pesquisa pelo nome. Detalhe do ficheiro com o histórico (quem enviou, descarregou, mudou ou apagou, e quando) | Testes funcionais e de isolamento |
| ST-7.2 | Categorias configuráveis por organização, com uma lista inicial: 4K, 6K, 8K, ProRes, RAW, MP4, verticais, WAV, podcasts, documentos, arquivo | Categorias validadas no servidor |
| ST-7.3 | Renomear, mover entre projectos, versões, eliminação lógica com restauro, e eliminação definitiva autorizada | A eliminação definitiva só acontece com permissão e confirmação, e o histórico fica completo |

**Fora desta fase:**
- **Acesso dos clientes à biblioteca.** O `CLIENT` só recebe `file:upload` depois da verificação SHA-256 e do antivírus (ST-8.5, ST-8.6; ADR-019 §4).
- **Miniaturas e pré-visualização** de vídeo e imagem.
- **Classe Infrequent Access** (ST-8.3).

**Também nesta fase:** a validação da interface com sessão em computador, tablet e telemóvel. Ficou pendente da fase 5 e passa a abranger as páginas `/admin/ficheiros` e as novas.

## 2. Riscos

| Risco | Mitigação |
|---|---|
| Um ficheiro de um cliente ser visto por outro, ou por um membro sem acesso ao projecto | Filtro de organização em todas as consultas, RLS já forçada. Os papéis com 🔒 (PHO, VID, EDT, STF) só vêem projectos onde estão atribuídos. Testes de isolamento entre dois clientes e entre membros com e sem atribuição |
| Mover um ficheiro de um cliente para outro (fuga de dados com aspecto de arrumação) | Por omissão, mover só entre projectos **do mesmo cliente**. Ver a decisão D2 |
| Mover rebentar a quota do projecto de destino | O trigger `FileObject_storage_usage` já recusa (`storage_quota_exceeded`); a interface mostra o espaço livre antes de mover |
| Ficheiro num entregável publicado mudar de projecto ou desaparecer | Mover tira-o do entregável, que é do projecto antigo (a chave estrangeira exige-o). Ficheiros de um entregável **publicado** não se movem nem se eliminam sem primeiro sair do entregável |
| Eliminação definitiva por engano, ou por uma sessão roubada | Permissão própria (só OWNER), 2FA já obrigatório, confirmação escrevendo o nome do ficheiro, `AuditLog` CRITICAL. O objecto só sai do R2 depois de a linha ficar marcada |
| O objecto sair do R2 e a base dizer que existe, ou o contrário | Ordem fixa: marcar `purgeRequestedAt`, apagar no R2, depois `purgedAt`. A reconciliação diária (ST-4.4) apanha as diferenças |
| Pesquisa lenta com muitos ficheiros | Índice trigram (`pg_trgm`, já instalado) em `fileName`, paginação por cursor, 50 por página |
| Renomear para um nome perigoso (caminhos, controlo, extensão trocada) | O nome é só metadado (a chave no R2 não muda). Sem `/`, `\` nem caracteres de controlo, até 255, e a extensão fica a original, porque o tipo foi decidido pelo servidor |
| Custos | As versões e os ficheiros eliminados logicamente continuam no R2 e contam na quota até à eliminação definitiva. Sem fornecedor novo e sem custo fixo; ao preço de 0,015 USD por GB e por mês, 100 GB de versões custam cerca de 1,5 USD por mês |

## 3. Arquitectura

O módulo é o mesmo, sem serviços novos:

- **Casos de uso novos** em `src/application/storage/library.ts`:
  - `listFiles`, `getFile` e `fileHistory`;
  - `renameFile`, `moveFile`, `setCategory`;
  - `deleteFile`, `restoreFile`, `purgeFile`;
  - `addVersion`, que reutiliza o envio da fase 5 com `replacesFileId`.
- **Categorias** em `src/application/storage/categories.ts`.
- **Autorização:** sempre por `requirePermission`, mais a posse do projecto (atribuição) para os papéis com 🔒.
- **Páginas:**
  - `/admin/ficheiros` passa a ser a biblioteca: filtros na barra e a lista;
  - `/admin/ficheiros/[id]`: detalhe, histórico e acções;
  - `/admin/ficheiros/categorias`: gestão das categorias.
  - O envio actual continua acessível a partir da biblioteca.
- **Eliminação definitiva automática:** uma tarefa diária (cron do `deploy`, como a reconciliação) apaga do R2 os ficheiros cujo `purgeAt` passou. Usa o contentor `storage-tools`, que já tem só a base e o token dos ficheiros.

### 3.1 Permissões (alteração ao `rbac.md` e ao `permissions.ts`, com o teste que os compara)

| Permissão | Para quê | OWN | ADM | PRD | PHO/VID/EDT/STF | CNT/SAL/FIN/CLI |
|---|---|---|---|---|---|---|
| `file:read` (nova) | Biblioteca, detalhe, histórico | ✅ | ✅ | ✅ | 🔒 projectos atribuídos | — |
| `file:update` (nova) | Renomear, mudar a categoria, mover, nova versão | ✅ | ✅ | ✅ | — | — |
| `file:delete` (existe) | Eliminação lógica e restauro | ✅ | ✅ | — | — | — |
| `file:purge` (nova) | Eliminação definitiva | ✅ | — | — | — | — |
| `file-category:manage` (nova) | Criar, renomear, desactivar categorias | ✅ | ✅ | — | — | — |

## 4. Domínio

- **Estados de vida:**
  - activo (`deletedAt` nulo);
  - eliminado logicamente (`deletedAt` e `purgeAt` preenchidos; restaurável até `purgeAt`);
  - eliminado definitivamente (`purgedAt`; o objecto já não existe no R2; a linha fica para o histórico e nunca volta, o que o trigger já garante).
- **Versões:**
  - cada versão é um `FileObject` próprio, com os seus bytes, chave e quota;
  - as versões do mesmo ficheiro partilham `versionGroupId` e têm `version` 1, 2, 3…;
  - a biblioteca mostra a versão mais recente e o detalhe lista as anteriores;
  - descarregar uma versão antiga segue as mesmas regras do download (ADR-019).
- **Mover:** muda `projectId` (e `clientId`, que é o do projecto), tira o ficheiro do entregável, mantém a chave.
- **Categoria:** opcional, activa e da mesma organização. Uma categoria desactivada deixa de ser escolhida, mas não sai dos ficheiros que já a têm.

## 5. Modelo de dados (migração `006-biblioteca-st7`)

- **`FileObject`:**
  - `versionGroupId` (texto, obrigatório; o id da primeira versão), único com `version` dentro da organização, com backfill (cada ficheiro existente é o seu próprio grupo, versão 1);
  - `purgeRequestedAt`.
- **CHECK:**
  - `purgeAt` só com `deletedAt`;
  - `purgedAt` só com `deletedAt`;
  - `fileName` sem `/`, `\` nem caracteres de controlo, até 255.
- **Guarda (trigger `file_object_guard`):**
  - `versionGroupId` e `version` não mudam;
  - restaurar (`deletedAt` → nulo) é recusado depois de `purgeRequestedAt`.
- **Índices:**
  - trigram em `fileName`;
  - `(organizationId, versionGroupId, version)`;
  - `(organizationId, kind, uploadedAt)`.
- **`FileCategory`:** a lista inicial é criada para cada organização existente e, por trigger, para as novas (como a `StoragePolicy`).
- **`FileAction`** (enum, só acrescentar): `RENAMED`, `MOVED`, `CATEGORY_CHANGED`, `VERSION_ADDED`, `RESTORED`, `PURGED`.
- **Registos:** cada alteração grava no `FileAccessLog` (histórico do ficheiro) e no `AuditLog`. A eliminação definitiva grava como CRITICAL; as outras alterações, como INFO.
- **Privilégios:** a app ganha `UPDATE` só nas colunas novas. Não ganha `DELETE` em `FileObject`.
- **Sem migração destrutiva:** só se acrescentam colunas, índices e valores ao enum.

## 6. Contratos

Server actions do backoffice, com Zod à entrada e à saída. Os erros devolvem só um código: `forbidden`, `not_found`, `quota_exceeded`, `in_published_deliverable`, `confirmation_mismatch`, `invalid_name` e `category_inactive`.

| Acção | Entrada | Resultado |
|---|---|---|
| `listFiles` | filtros (cliente, projecto, categoria, `kind`, intervalo de datas, tamanho mínimo e máximo, texto, incluir eliminados), cursor | 50 ficheiros (nome, tamanho, tipo, projecto, cliente, categoria, versão, estado, data) e o cursor seguinte |
| `getFile` / `fileHistory` | id | detalhe, versões; eventos por ordem (quem, o quê, quando; nunca URLs assinados nem IP completo de outros membros) |
| `renameFile` | id, nome | ficheiro |
| `moveFile` | id, projecto de destino | ficheiro, ou `quota_exceeded` com o espaço livre |
| `setCategory` | id, categoria ou nada | ficheiro |
| `deleteFile` / `restoreFile` | id | ficheiro |
| `purgeFile` | id, nome escrito para confirmar | `purged` |
| `addVersion` | id do ficheiro actual, mais o mesmo pedido do envio da fase 5 | o mesmo contrato do envio |

## 7. Testes

- **Unitários:**
  - validação dos nomes;
  - filtros e cursor;
  - matriz `rbac.md` ↔ `permissions.ts` (o teste existente, com as permissões novas);
  - códigos de erro.
- **Base de dados (Postgres e Better Auth reais):**
  - isolamento entre organizações e entre clientes;
  - membros 🔒 sem atribuição não vêem nada;
  - mover dentro da quota e acima dela;
  - mover para outro cliente recusado;
  - ficheiro de um entregável publicado não se move nem se elimina;
  - versões: grupo, número seguido, guarda;
  - eliminação lógica, restauro, restauro recusado depois do pedido de eliminação definitiva;
  - eliminação definitiva sem permissão, com confirmação errada, e a certa;
  - quota libertada só com `purgedAt`;
  - histórico completo, sem URLs nem credenciais.
- **R2 descartável (S3 local):** a eliminação definitiva apaga o objecto. Uma falha a meio deixa o ficheiro marcado e a repetição conclui.
- **Bucket real** (`r2-real-proof.sh`): um passo novo envia, elimina definitivamente e confirma 404 no `HeadObject`.
- **Mutação:** retirar o filtro de posse, o filtro do cliente ao mover ou a confirmação da eliminação definitiva tem de partir testes.
- **Interface:** a validação com sessão em computador, tablet e telemóvel é feita pelo responsável, guiado por uma lista curta. Eu não entro em contas.

## 8. Observabilidade

- **Por ficheiro:** o histórico na página de detalhe.
- **Na organização:** o `AuditLog`.
- **Eliminação definitiva automática:**
  - a tarefa diária escreve a contagem no journald;
  - o `monitor.sh` avisa se ficar mais de 24 h sem correr ou se falhar;
  - o `verify.sh` confirma a tarefa agendada e os privilégios por coluna.

## 9. Decisões pedidas ao responsável

| # | Decisão | Proposta |
|---|---|---|
| D1 | Quanto tempo um ficheiro eliminado logicamente fica restaurável antes da eliminação definitiva automática | **30 dias** (continua a contar na quota e no custo durante esse tempo) |
| D2 | Mover ficheiros entre clientes | **Proibido.** Só entre projectos do mesmo cliente. Para outro cliente, envia-se de novo |
| D3 | Versões antigas | **Guardar todas**. Cada uma conta na quota; a eliminação de uma versão antiga é uma eliminação normal |
| D4 | Permissões novas (§3.1) | Como na tabela: `file:read`, `file:update`, `file:purge` só OWNER, `file-category:manage` |
| D5 | Categorias iniciais | As 11 do plano. O responsável pode acrescentar e desactivar depois, na página das categorias |

## 10. Entrega

- Ordem: migração e testes da base → casos de uso → páginas → deploy → `verify.sh` → `r2-real-proof.sh` → validação da interface pelo responsável.
- No fim: relatório, testes, documentos (incluindo um ADR novo para as versões e a eliminação definitiva) e pedido de aprovação.
