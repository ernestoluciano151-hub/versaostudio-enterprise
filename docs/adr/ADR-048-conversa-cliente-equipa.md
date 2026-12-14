# ADR-048: Conversa entre o cliente e a equipa (atendimento)

**Data:** 2026-12-09 · **Estado:** **aprovado a 10/12** («Aprovo, avança»). As decisões D1 a D6 foram aprovadas
pelo responsável a 09/12 («D1 a D6 aprovadas, avança com o ADR-048»), tal como recomendadas na
[proposta](../roadmap/conversa-cliente-proposta.md). Cada etapa (§6) tem o seu PR e o seu deploy, pedido pelo
responsável. Etapa 1 em produção a 11/12 (`feba643`), Etapa 2 a 12/12 (`b36f622`). Etapa 3 feita no código a 14/12
(migração 031); o estado de cada etapa está no [EXECUTION-LOG](../EXECUTION-LOG.md).

**Complementa:** [ADR-042](ADR-042-portal-do-cliente.md) (Área do Cliente: pedidos e mensagens por projecto),
[ADR-038](ADR-038-actualizacao-automatica.md) (sinal de mudança dos painéis) e a migração
[028](../migrations/028-avisos-do-cliente.md) (avisos do cliente à equipa, P-26). **Muda** a matriz do
[rbac.md](../security/rbac.md): três permissões novas (§4), que entram no rbac.md e no `permissions.ts` no PR da
Etapa 1, com o teste que os compara.

---

## 1. Contexto

Pedido do responsável a 07/12: «quero que tenha uma área de bate-papo, entre clientes que solicitam serviços por meio
da sua conta dedicada, onde pode se interagir de forma imediata».

Hoje (produção `0f8ed8d`):

- O cliente faz pedidos de serviço (`ClientServiceRequest`) e escreve nas mensagens de cada projecto
  (`ClientProjectMessage`).
- Desde a P-26, cada pedido, mensagem ou resposta a uma proposta dá um aviso no painel de quem tem de saber, com um
  excerto do texto.
- A equipa **não tem ecrã** para ler os pedidos nem as mensagens, e não consegue responder dentro do site.
- Um pedido de um serviço novo, sem projecto, não tem onde continuar a conversa.
- A Área do Cliente não se actualiza sozinha. Os painéis da equipa sim, de 20 em 20 s (ADR-038), mas as tabelas do
  portal não estão na lista de avisos da migração 016.

## 2. Decisões do responsável (aprovadas a 09/12)

| N.º | Decisão |
|---|---|
| D1 | Lêem e respondem numa conversa: o gestor de conta da empresa, a equipa do projecto e o titular. O administrador lê todas |
| D2 | Cada empresa tem uma conversa de atendimento, além das conversas de cada projecto |
| D3 | O cliente recebe um e-mail quando a equipa responde e ele não lê em 15 minutos; no máximo um e-mail por conversa por hora |
| D4 | O gestor de conta recebe um e-mail quando uma mensagem do cliente fica 30 minutos por ler |
| D5 | As mensagens guardam-se enquanto a empresa for cliente e mais 5 anos, como as facturas; a Política de privacidade (P-21) passa a dizê-lo |
| D6 | O WhatsApp continua como canal paralelo, sem integração nesta fase |

## 3. O que se decide aqui

### 3.1 Uma conversa é a de um projecto ou a de atendimento da empresa

- **Conversa de projecto:** a que já existe, as mensagens com `projectId`.
- **Conversa de atendimento (D2):** as mensagens da empresa com `projectId` vazio. Há uma por empresa. Não é uma
  tabela nova: é a mesma `ClientProjectMessage`, com o projecto opcional (§5, migração 030).
- **Um pedido de serviço abre ou continua uma conversa.** Sem projecto, vai para a de atendimento. Com projecto, vai
  para a do projecto. A primeira mensagem é o próprio pedido: serviço, data pretendida e descrição, escritos em nome
  do cliente, ligados ao pedido (`requestId`). O estado do pedido aparece por cima da conversa.

### 3.2 Quem lê e quem responde (D1)

Para cada conversa, a equipa divide-se assim:

| Quem | Conversa de atendimento | Conversa de projecto |
|---|---|---|
| Titular (`OWNER`) | Lê e responde | Lê e responde |
| Administrador (`ADMIN`) | Lê | Lê |
| Gestor de conta da empresa (`ClientAccountManager`) | Lê e responde | Lê e responde |
| Sem gestor de conta: o Financeiro e comercial (`FINANCE_MANAGER`) | Lê e responde | Lê e responde |
| Equipa do projecto (`ProjectAssignment`, membro activo) | — | Lê e responde |
| Outros membros | — | — |

- É a mesma regra dos avisos da P-26 (`teamNoticeRecipients`): quem recebe o aviso consegue abrir e responder.
- O administrador que também for gestor de conta ou estiver na equipa do projecto responde por essa via.
- Quem deixa de ser gestor de conta ou sai da equipa do projecto deixa de ver a conversa no pedido seguinte. As
  mensagens que escreveu ficam.
- O cliente vê as conversas da sua empresa: a de atendimento e as dos projectos dela. Nada muda nas permissões do
  cliente: `project_message:send` passa a cobrir também a conversa de atendimento.

### 3.3 «Visto» e não lidas

- `readAt` já existe: é quando o outro lado leu. Abrir uma conversa marca como lidas as mensagens do outro lado.
- Do lado da equipa, a leitura conta para toda a equipa: se o gestor de conta leu, a mensagem deixa de contar como
  por ler para o titular. É o que o cliente vê como «Visto».
- Ler uma conversa sem poder responder (o administrador) **não** a marca como lida. Assim o «Visto» quer dizer que
  alguém que pode responder já leu.
- O autor vê «Visto às 14:32» por baixo da última mensagem dele que já foi lida.

### 3.4 Horário de atendimento

- Fora do horário publicado do site (`SITE.hours`: segunda a sexta, das 8h às 18h, hora de Luanda), a conversa
  mostra «A equipa responde de segunda a sexta, das 8h às 18h. A sua mensagem fica registada.» Sem feriados nesta
  fase.
- O WhatsApp continua à vista no mesmo sítio (D6), com o número de sempre.

### 3.5 Tempo real

O mecanismo é o do ADR-038, sem servidor novo, sem WebSockets e sem fornecedor novo: a base avisa a aplicação com
`pg_notify`, a aplicação guarda um contador em memória, e o browser pergunta só «mudou?». Quando muda, pede os dados.

- **Equipa:** o sinal dos painéis (`/api/painel/sinal`). As tabelas `ClientProjectMessage` e
  `ClientServiceRequest` entram na lista de avisos `panel_change` (migração 029). Com uma conversa aberta e o
  separador visível, o browser pergunta de **5 em 5 s**. Nos outros ecrãs, de 20 em 20 s, como hoje.
- **Cliente:** um sinal próprio, `/api/cliente/sinal`. O sinal da organização não serve, porque todas as empresas
  clientes estão na mesma organização: daria a uma empresa a indicação de que outra escreveu. A base avisa num canal
  novo, `client_conversation_change`, com o texto `organizationId:clientId` (migração 031). A aplicação guarda um
  contador por empresa. Com a conversa aberta e visível, 5 s; noutros ecrãs da Área do Cliente, 30 s.
- **Rede 3G instável:** se uma pergunta falhar, «A reconectar…», e o browser volta a tentar de 10 em 10 s, até 60 s
  entre tentativas. Ao voltar, pede os dados uma vez.
- **A sessão não se prolonga com as perguntas** (ADR-038 §2.5): o sinal lê a sessão sem a renovar, e ao fim de
  15 minutos sem interacção o browser deixa de perguntar («Em pausa»).
- **Escrever não se perde:** o campo de resposta não é recarregado enquanto tem texto (ADR-038 §2.3).
- SSE fica para depois, só com as medições do §9 a pedi-lo. A troca muda só o transporte.

### 3.6 E-mails (D3 e D4)

- Uma tarefa nova, `deploy/conversation-notify.sh`, corre pelo cron de 5 em 5 minutos num contentor descartável,
  como a verificação dos pagamentos (`payments-tools`). Uma só de cada vez (`flock`).
- **Ao cliente (D3):** se há uma resposta da equipa por ler há mais de 15 minutos, envia um e-mail às contas da
  empresa na Área do Cliente. Na prática chega entre 15 e 20 minutos depois.
- **À equipa (D4):** se há uma mensagem do cliente por ler há mais de 30 minutos, envia um e-mail ao gestor de conta.
  Sem gestor, a quem tem o papel Financeiro e comercial. Chega entre 30 e 35 minutos depois.
- **Limite:** no máximo um e-mail por conversa, por pessoa, por hora. Cada envio fica gravado (§5, tabela
  `ClientConversationEmail`). Uma mensagem já avisada não volta a dar e-mail.
- **O e-mail não leva o texto da mensagem.** Diz só que há uma mensagem nova, de quem e em que conversa, com o link
  para a Área do Cliente ou para o backoffice. O texto fica atrás da autenticação.
- Pelo Resend, como os e-mails de convite e de recuperação. Sem `RESEND_API_KEY`, a tarefa regista e não envia.
- O e-mail ao cliente é uma mensagem de serviço sobre um pedido dele, não publicidade. Não se pede consentimento
  separado; a Política (P-21) descreve-o.

### 3.7 Guardar as mensagens (D5)

- As mensagens continuam a só acrescentar: a aplicação não as altera nem apaga (só `readAt` muda, uma vez).
- A regra é guardar enquanto a empresa for cliente e mais 5 anos. Hoje não se apaga nada, e não há ainda a data em
  que uma empresa deixa de ser cliente. O apagamento ao fim do prazo é uma tarefa futura, com a sua migração e a
  sua cópia de segurança antes. Fica como pendência no EXECUTION-LOG; não entra nestas três etapas.
- A Política de privacidade (P-21) passa a descrever as mensagens, os anexos dos pedidos, os e-mails de aviso e este
  prazo.

## 4. Permissões (rbac.md)

Três permissões novas, todas de equipa. 🔒 quer dizer «só nas conversas da §3.2».

| Permissão | OWN | ADM | FIN | PRD | CNT | CLI |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| `conversation:read` | ✅ | ✅ | 🔒 | 🔒 | 🔒 | — |
| `conversation:reply` | ✅ | 🔒 | 🔒 | 🔒 | 🔒 | — |
| `service_request:review` | ✅ | ✅ | 🔒 | — | — | — |

- **`conversation:read`:** abrir a caixa de atendimento e as conversas. Com 🔒, só as da §3.2.
- **`conversation:reply`:** responder e marcar como lidas. Com 🔒, só as da §3.2. O administrador só responde
  quando for gestor de conta ou estiver na equipa do projecto.
- **`service_request:review`:** mudar o estado de um pedido (Recebido, Em análise, Aceite, Recusado). O comercial
  só nas empresas de que é gestor de conta, ou em todas quando a empresa não tem gestor. Cada mudança vai para a
  `AuditLog`.
- O cliente mantém `project_message:send` (🔒, a empresa dele).
- **Defesa em profundidade:** a guarda da base (migração 029) repete a regra da §3.2 para quem escreve da equipa,
  com a função `business_can` que as despesas e os salários já usam. Quem passar à frente da aplicação é recusado
  pela base.

## 5. Modelo de dados

Três migrações, uma por etapa. Nenhuma apaga dados, colunas ou tabelas. Antes de cada uma em produção, cópia manual
(`deploy/backup.sh manual`).

**029 (Etapa 1): avisos e guarda.**

- `ClientProjectMessage` e `ClientServiceRequest` passam a avisar `panel_change` (migração 016), para a caixa de
  atendimento e o contador se actualizarem.
- A guarda `client_project_message_guard` passa a recusar uma mensagem da equipa de quem não pode responder nessa
  conversa (§3.2). As mensagens do cliente seguem a regra de hoje.

**030 (Etapa 2): conversa de atendimento e e-mails.**

- `ClientProjectMessage.projectId` passa a opcional. Vazio quer dizer «conversa de atendimento». A chave estrangeira
  para o projecto continua para as mensagens com projecto. Uma chave nova, `(organizationId, clientId)` para
  `Client`, garante a empresa quando não há projecto.
- `ClientProjectMessage.requestId`, opcional: o pedido que abriu a mensagem, com chave estrangeira para
  `ClientServiceRequest` e no máximo uma mensagem por pedido.
- Índice `(organizationId, clientId, createdAt)` só das mensagens sem projecto.
- Tabela `ClientConversationEmail`: `organizationId`, `clientId`, `projectId` (opcional), `recipientId`, `audience`
  (`CLIENT` ou `TEAM`), `lastMessageId`, `sentAt`. Só acrescenta, com RLS da organização. Serve o limite de um
  e-mail por hora e impede o segundo e-mail pela mesma mensagem.
- O nome `ClientProjectMessage` fica: mudar o nome de uma tabela em produção não traz nada ao cliente e pede mexer
  em todo o código e nas regras da base.

**031 (Etapa 3): sinal do cliente.**

- Trigger em `ClientProjectMessage` e `ClientServiceRequest` que chama `pg_notify('client_conversation_change',
  organizationId || ':' || clientId)`. Só identificadores, nunca o texto.

## 6. Etapas

Cada etapa tem o seu PR, o seu deploy pedido pelo responsável, a cópia manual antes e o e2e no telemóvel.

**Etapa 1. A caixa de atendimento da equipa** (`/admin/atendimento`, migração 029).

- Lista das conversas que a pessoa pode ver, as que têm mensagens por ler primeiro, com a empresa, o projecto ou
  «Atendimento», o gestor de conta e o último movimento.
- Abrir uma conversa: o histórico, «Visto», o campo para responder e, se veio de um pedido, o pedido com o estado e
  o botão para o mudar.
- Lista dos pedidos de serviço, com filtro por estado.
- O aviso da P-26 passa a abrir a conversa certa. Contador de não lidas no menu.
- As três permissões entram no rbac.md e no `permissions.ts`.

**Etapa 2. A conversa de atendimento e os e-mails** (migração 030).

- Na Área do Cliente, «Mensagens» mostra a conversa de atendimento no topo e as dos projectos por baixo.
- Um pedido novo entra na conversa certa como primeira mensagem (§3.1).
- O horário de atendimento (§3.4).
- A tarefa dos e-mails (D3, D4) e o seu lugar no `deploy/system/apply.sh` e no `monitor.sh`.

**Etapa 3. Tempo real nos dois lados** (migração 031).

- O sinal do cliente e as perguntas de 5 em 5 s com a conversa aberta, nos dois lados (§3.5).
- «A reconectar…», a pausa por inactividade e o campo de resposta que não se perde.

## 7. Segurança e privacidade

- **Isolamento entre empresas:** a RLS separa organizações. Dentro da organização, cada consulta do cliente filtra
  por `organizationId` e `clientId` (regra 8). Um teste por rota tenta ler e escrever na conversa de outra empresa e
  tem de falhar (IDOR).
- **Do lado da equipa:** a regra da §3.2 corre no use case (`requirePermission` e a verificação do âmbito) e na
  guarda da base. Esconder a conversa no ecrã não é a protecção.
- **Os sinais não levam dados.** O do cliente só responde sobre a empresa da sessão; não aceita parâmetros.
- **Os e-mails não levam o texto** (§3.6). Os registos da tarefa levam só identificadores e contagens.
- **Auditoria:** cada mensagem, marcação de leitura e mudança de estado de um pedido escreve na `AuditLog`, como as
  mensagens do cliente já fazem (`portal.message_posted`, `portal.messages_read`).
- **Limites:** mensagem de 1 a 2000 caracteres (o CHECK que já existe). Sem anexos na conversa nesta fase.
- Sem dependências novas.

## 8. Testes

- **Domínio:** quem lê e quem responde em cada conversa (§3.2), incluindo o administrador, a empresa sem gestor, o
  membro inactivo e quem saiu da equipa do projecto; as regras do horário; as regras dos e-mails (15 min, 30 min, um
  por hora, nunca duas vezes pela mesma mensagem).
- **Base de dados:** a guarda recusa a resposta de quem não pode; a conversa de atendimento sem projecto; um pedido
  dá no máximo uma mensagem; a RLS; os avisos `panel_change` e `client_conversation_change` com só identificadores;
  as migrações aplicam-se do zero (`schema.test.ts`).
- **Permissões:** o teste que compara o rbac.md com o `permissions.ts`.
- **IDOR:** para cada rota nova, a sessão de uma empresa não lê nem escreve na conversa de outra.
- **e2e no telemóvel (375 px), em cada etapa:** o cliente faz um pedido; o gestor de conta vê-o na caixa, responde e
  muda o estado; o cliente vê a resposta e o «Visto». Na Etapa 3, sem recarregar a página.
- Nenhum teste existente é retirado.

## 9. Observabilidade e custos

- **Tarefa dos e-mails:** escreve em `monitoring/conversation-notify.log` quantas conversas viu e quantos e-mails
  enviou. O `monitor.sh` avisa se a última execução boa tiver mais de 20 minutos.
- **Sinal:** o tempo de resposta de `/api/painel/sinal` e `/api/cliente/sinal`, e o número de perguntas por minuto,
  pelos registos do Nginx.
- **Custo estimado:** com 20 conversas abertas ao mesmo tempo, 4 perguntas por segundo, cada uma só com a leitura
  da sessão. Antes do deploy da Etapa 3, medir numa base local com 50 browsers simulados; se a resposta passar de
  50 ms, o ADR volta ao responsável antes de publicar. Sem custos novos de alojamento.

## 10. Alternativas

| Alternativa | Porque não |
|---|---|
| Tabelas novas `Conversation` e `ConversationMessage`, com as mensagens copiadas | Copiar dados em produção, mexer em todo o código das mensagens e nas regras da base, sem ganho para o cliente |
| Usar o sinal da organização também no cliente | Todas as empresas clientes estão na mesma organização: uma empresa saberia que outra escreveu |
| SSE ou WebSockets já | Uma ligação aberta por browser no Nginx e no Node, e configuração nova no proxy. Perguntar de 5 em 5 s dá 2,5 s de espera média, sem nada disso. Fica preparado (ADR-038 §2.7) |
| E-mail a cada mensagem | Muitos e-mails numa conversa activa; o D3 pede um por hora |
| Levar o texto no e-mail | Dados pessoais fora da autenticação, guardados em caixas de correio de terceiros |
| Integração com o WhatsApp | Fora desta fase (D6) |

## 11. Riscos

- **Expectativa de resposta imediata:** «tempo real» quer dizer que a mensagem chega logo, não que alguém responde
  logo. O horário fica à vista (§3.4).
- **Carga do servidor:** medida antes da Etapa 3 (§9).
- **E-mails a mais ou em falta:** o limite fica gravado na base (§5) e testado. Se o Resend falhar, a tarefa tenta
  de novo na execução seguinte, sem passar o limite.
- **Privacidade:** as mensagens são dados pessoais. A Política tem de as descrever antes da Etapa 2 (P-21).
- **Conversas antigas sem dono:** se a empresa não tiver gestor de conta, todo o Financeiro e comercial vê e
  responde. Convém atribuir um gestor a cada empresa com conta na Área do Cliente.

## 12. Rollback

- Cada etapa volta à imagem anterior com `deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)`.
- As migrações só acrescentam. A imagem anterior funciona com elas aplicadas, com uma excepção: depois da 030, uma
  mensagem de atendimento (sem projecto) não aparece na Área do Cliente da imagem anterior, que só lê mensagens com
  projecto. Não se perde: volta a aparecer com a imagem nova.
- A tarefa dos e-mails pára retirando a linha do cron (`deploy/system/apply.sh` da versão anterior).
- Cada migração tem o seu documento em `docs/migrations/` com o SQL para desfazer a guarda e os avisos.

## 13. Critérios de aceite

- **Etapa 1:** um pedido feito na Área do Cliente aparece na caixa do gestor de conta e do titular (e não na de um
  membro de fora); o gestor responde e muda o estado; o cliente vê a resposta e o «Visto»; o administrador lê mas
  não responde numa conversa que não é dele; o `verify.sh` passa.
- **Etapa 2:** um pedido sem projecto abre a conversa de atendimento; os e-mails de D3 e D4 chegam no prazo e não
  passam de um por hora; o e-mail não leva o texto.
- **Etapa 3:** uma mensagem aparece do outro lado em menos de 10 s, sem recarregar, no telemóvel; com a rede
  cortada, aparece «A reconectar…» e a conversa volta sozinha.
