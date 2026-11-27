# ADR-038: Actualização automática dos painéis (sinal de mudança, preparado para SSE)

**Data:** 2026-11-26 · **Estado:** **aceite.** As quatro escolhas abaixo foram feitas pelo responsável a 26/11, ao
arrancar a Fase 9 do [ADR-034](ADR-034-paineis-da-equipa.md): «Sinal leve», «Todos os painéis», «Esperar»,
«Discreto».

**Complementa:** [ADR-034](ADR-034-paineis-da-equipa.md) (Fase 9; risco «actualização a cada 20 s pesa na CPX32») e
[ADR-014](ADR-014-autenticacao-better-auth.md) (sessões: 8 h de inactividade, 12 h no máximo). **Não muda** a matriz de
permissões nem nenhum dado.

---

## 1. Contexto

O prompt pede que o Centro de Comando e os feeds se actualizem em tempo real, «com o que a stack já suportar
(WebSockets ou SSE); se não houver nada, polling a cada 15–30 s, com a troca preparada». O plano aprovado (ADR-034)
diz: primeiro de 20 em 20 s, medir, e só depois passar a SSE.

O que existe: nada de tempo real (nem WebSockets, nem SSE, nem polling). Os painéis são componentes de servidor que
fazem várias consultas por página. A aplicação corre num só contentor Node na CPX32, ligada directamente ao Postgres
16 (sem pooler). Muitas escritas dos painéis não deixam rasto na auditoria (versões, comentários, favoritos, horas,
seguimentos), por isso «a última linha da `AuditLog`» não chega para saber se algo mudou.

## 2. Decisões

### 2.1 Sinal leve (escolha: «Sinal leve»)

- O browser pergunta `GET /api/painel/sinal` de 20 em 20 s. A resposta é `{ v, live }`: `v` é um texto opaco que
  muda quando a organização de quem pergunta mudou. Sem dados, sem nomes, sem a tabela que mudou.
- Só quando `v` muda é que a página pede os dados de novo (`router.refresh()`: os componentes de servidor voltam a
  correr; o scroll, o estado dos componentes e os campos não controlados ficam).
- **Responder não consulta a base** além da sessão. A aplicação mantém, em memória, um contador por organização
  (`PanelSignalHub`, `src/infra/realtime/panel-signal.ts`), alimentado pelos avisos da base (§2.2). `v` é
  «época.contador»; a época é aleatória e muda a cada (re)ligação.
- Cada página lê o sinal **antes** dos dados e entrega-o ao browser. Uma mudança enquanto a página se desenha aparece
  na pergunta seguinte, nunca se perde.

### 2.2 Os avisos vêm da base (migração 016)

- Um trigger `AFTER INSERT OR UPDATE OR DELETE … FOR EACH ROW` em 33 tabelas chama `pg_notify('panel_change',
  organizationId)` ([016](../migrations/016-tempo-real.md)). Qualquer escrita conta, venha da aplicação, de um
  trigger (a passagem automática a Edição, ADR-037) ou de uma tarefa de sistema.
- O Postgres só entrega o aviso no `COMMIT` e junta os avisos iguais da mesma transacção: 200 linhas mudadas da
  mesma organização dão um aviso.
- Ficam de fora a `AuditLog` (abrir o painel de outro membro escreve nela: avisar daria actualizações em ciclo), a
  `StorageUsage` (segue a `FileObject`) e a `User` (sem organização).
- Um teste lê os stores dos painéis e falha se uma tabela que eles lêem, com `organizationId`, não avisar.

### 2.3 Todos os painéis; quem está a escrever não perde nada (escolhas: «Todos os painéis», «Esperar»)

- O indicador e a actualização estão nos painéis de cada papel (incluindo o Centro de Comando e a supervisão) e no
  Mapa de Fluxo. O contador de notificações actualiza-se com o painel.
- Antes de recarregar, o browser vê se alguém está a preencher: foco num campo de escrita (texto, data, número,
  lista, área de texto), ou um formulário **visível** com campos diferentes do que a página trouxe. Se sim, mostra
  «Há novidades» e espera. Recarrega quando a pessoa sai do campo e o formulário volta ao que era, ou quando carrega
  em «Actualizar». Um formulário dentro de um «details» fechado não conta: quem o deixou a meio já saiu dele.

### 2.4 Falhas e modo lento

- Sem rede, ou com o servidor a falhar: «Sem ligação», e a espera dobra a cada falha seguida (40, 80, 160 s). Volta
  aos 20 s à primeira resposta boa. Com o separador escondido, não pergunta; ao voltar, pergunta logo.
- Escuta da base em baixo: a aplicação tenta voltar a ligar (1, 5, 15, 30 s…). Entretanto o sinal muda uma vez por
  minuto (`live: false`): os painéis recarregam de minuto a minuto («a cada minuto» no indicador) em vez de pararem.
  Ao voltar a ligar, a época muda, e todos os painéis recarregam uma vez (apanham o que se perdeu).
- Com vários processos da aplicação, cada um teria a sua escuta e a sua época. Funciona, mas um browser que mude de
  processo entre perguntas recarrega uma vez a mais. Hoje há um só processo (`docker-compose.yml`).

### 2.5 A sessão continua a expirar por inactividade

- A sessão da equipa acaba ao fim de 8 h sem actividade, e cada pedido normal prolonga-a (de hora a hora). Perguntar
  de 20 em 20 s não pode contar como actividade: um painel esquecido aberto manteria a sessão viva.
- **A rota do sinal lê a sessão sem a prolongar** (`disableRefresh` do Better Auth; `resolveActor(…, { refresh:
  false })`). A sessão é verificada na mesma a cada pergunta: revogada ou expirada, a resposta é 401 e o painel mostra
  «Sessão terminada», com «Entrar de novo».
- O recarregamento (`router.refresh`) é um pedido normal e prolonga a sessão. Por isso, **ao fim de 15 min sem
  teclado, rato, toque ou scroll, o painel deixa de perguntar** («Em pausa (sem actividade)»). Volta à primeira
  interacção. Assim, uma sessão esquecida fica no máximo 15 min (mais a hora do Better Auth) além da última
  actividade real.

### 2.6 Indicador discreto (escolha: «Discreto»)

- Por cima de cada painel: «Actualizado há 15 s» e o botão «Actualizar» (44 px). Os estados vão sempre por
  escrito: «Há novidades», «Sem ligação», «Em pausa (sem actividade)», «Sessão terminada», «… · a cada minuto».
- Os leitores de ecrã ouvem só as mudanças de estado (ficou sem ligação, voltou, há novidades), não cada
  actualização.

### 2.7 Preparado para SSE

A passagem a SSE muda só o transporte: a mesma rota (ou `/api/painel/eventos`) passa a manter o pedido aberto e a
enviar `v` quando o contador da organização muda (o `PanelSignalHub` já sabe quando: `onChange`). O browser troca o
`setInterval` por um `EventSource` e mantém as regras de §2.3 a §2.5. Não muda nada na base. Só vale a pena com
medições que o justifiquem (§5): com 20 s, a latência média é 10 s e o custo é quase só a leitura da sessão.

## 3. Alternativas

| Alternativa | Porque não |
|---|---|
| Recarregar a página inteira de 20 em 20 s | Todas as consultas de cada painel, a cada 20 s, por pessoa (rejeitada pelo responsável) |
| Sinal = última linha da `AuditLog` / `TeamActivity` | Muitas escritas não deixam rasto nelas; mudanças ficariam por mostrar |
| Tabela com um carimbo por organização, actualizada por trigger | Todas as escritas da organização passariam a disputar a mesma linha até ao `COMMIT` (bloqueios, risco de deadlock) |
| `MAX(updatedAt)` de cada tabela | ~30 consultas por pergunta, sem índices; não vê o que se apaga |
| SSE ou WebSockets já | Uma ligação aberta por browser no Nginx e no Node; sem medições que o peçam (plano do ADR-034) |
| Redis pub/sub | Seria a aplicação a publicar, e esqueceria as escritas da base (triggers) e das tarefas de sistema |

## 4. Segurança

- A rota exige sessão de equipa com 2FA (a camada 2 das páginas). Só responde sobre a organização de quem pergunta.
  Não aceita parâmetros.
- O sinal não traz dados. Diz só que algo mudou na organização, com uma resolução de 20 s, a quem já vê os painéis
  dela.
- O texto do aviso da base é só o id da organização. A escuta usa a ligação da aplicação (sem privilégios novos). A
  função do trigger não é `SECURITY DEFINER` e ninguém a executa directamente.
- Respostas com `Cache-Control: no-store`. Erros sem detalhes: os registos levam só o nome do erro.
- Sem dependências novas: `pg` já estava instalado (o adaptador do Prisma usa-o) e passa de dependência de
  desenvolvimento a dependência da aplicação, na mesma versão.

## 5. Custos medidos (máquina de desenvolvimento, 26/11)

- **Escritas:** 2000 `UPDATE` numa transacção, dentro da base: 3 a 13 µs a mais por escrita com o aviso
  (`tests/db/live.test.ts`; o teste falha acima de 0,5 ms).
- **Perguntas:** sem consulta além da sessão (a mesma leitura que cada página já faz). Com 10 pessoas com o painel
  aberto: 0,5 pedidos por segundo.
- **Recarregamentos:** só quando a organização muda, no máximo um por pessoa a cada 20 s.
- **Ligações:** mais uma ligação ao Postgres por processo da aplicação (a da escuta), dentro das 60 configuradas.
- Medir na produção antes de passar a SSE: tempo de resposta de `/api/painel/sinal` e número de recarregamentos por
  hora (registos do Nginx).

## 6. Consequências

- Os painéis mostram o que os outros fizeram até 20 s depois, sem recarregar a página nem perder o que se está a
  escrever.
- Uma tabela nova que os painéis passem a ler tem de entrar na lista de avisos (o teste de cobertura lembra-o).
- Uma escrita feita ao desenhar uma página, numa tabela com aviso, daria recarregamentos em ciclo. Hoje só a
  supervisão escreve ao desenhar, e escreve na `AuditLog`, que não avisa.
