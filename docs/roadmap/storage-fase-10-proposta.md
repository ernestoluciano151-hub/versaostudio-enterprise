# Fase 10 do armazenamento — Documentação e entrega (proposta)

> **Estado:** aprovada a 23/11 («Aprovo D1–D5») e executada a 23/11. Resultados em
> [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md) (secção «Fase 10») e no
> [relatório de entrega](../release/storage-r2-entrega.md); fecho do módulo aprovado pelo responsável a 23/11 («Approve both»).
> Tarefas: ST-10.1 e ST-10.2 em [`storage-r2-tasks.md`](storage-r2-tasks.md).
> Base:
> - [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), secção «Fase 9» (resultados e riscos que ficaram);
> - [STORAGE-ARCHITECTURE.md](../STORAGE-ARCHITECTURE.md) (aprovada a 17/11, acrescentada fase a fase);
> - [ADR-016](../adr/ADR-016-armazenamento-r2.md) a [ADR-028](../adr/ADR-028-libertacao-e-retencao-dos-entregaveis.md).

As fases 1 a 9 construíram e provaram o módulo. Esta fase não acrescenta funcionalidades. Deixa a
documentação igual ao que está em produção, dá à equipa e a quem opera o servidor o que precisam para o
usar sem mim, e fecha o módulo com um relatório de entrega.

## 1. O que existe hoje (23/11)

| Documento | Estado | O que falta |
|---|---|---|
| [`STORAGE-ARCHITECTURE.md`](../STORAGE-ARCHITECTURE.md) | O desenho de 17/11, com secções «Implementado» acrescentadas nas fases 5 a 8 | Não tem os ADR-026, 027 e 028 nem a falha 21. O §5.10 ainda diz «ajustes do ADR-023 por pôr em produção». Lê-se como um diário, não como a descrição do que corre hoje |
| [`environment-variables.md`](../operations/environment-variables.md) | Tem as `R2_FILES_*` da app e do verificador, sem valores | Conferir contra o `env.ts` e o `docker-compose.yml` de hoje (`CLAMD_*`, limites do verificador) |
| [ADR-005](../adr/ADR-005-cloudflare-r2.md) | «Aceite», com os dois buckets de 2026-08 | O ADR-016 já o substitui em parte, mas o ADR-005 não o diz: quem o lê primeiro fica com o desenho antigo |
| [`deploy/README.md`](../../deploy/README.md) | Manual do servidor: deploy, cópias, certificados, monitorização | Não tem procedimentos do armazenamento: ficheiro em ERROR, clamd em baixo, assinaturas antigas, reconciliação com diferenças, rotação dos tokens do R2, eliminação definitiva |
| [`capacity.md`](../operations/capacity.md) | Recursos e dimensionamento de 16/11 | Sem as medições da fase 9: 4,9 GB e 3 × 1 GB sem bytes pela VPS, SHA-256 de 4,9 GB em 121 s, clamd a 1 GB em ~125 s |
| §8 «Custos» da arquitectura | Estimativa de 17/11 | Sem o uso real: hoje 0 B no bucket da aplicação depois da limpeza |
| Guia para a equipa | **Não existe** | Ninguém da equipa, além do responsável, sabe o que é «Não analisado», quando um entregável está «Bloqueado» ou como restaurar um ficheiro |
| [`storage-r2-tasks.md`](storage-r2-tasks.md) | Plano das 30 tarefas | As tarefas da fase 9 ainda dizem PENDENTE e o cabeçalho da fase 8 diz «deploy por fazer» |
| [`docs/README.md`](../README.md) (índice) | Índice geral | Não aponta para os documentos do armazenamento |
| `EXECUTION-LOG.md` e `QUALITY-ASSURANCE.md` (ST-10.2) | **Feitos na fase 9**, com testes, falhas, correcções, decisões e riscos | Só a linha do módulo passar a CONCLUÍDO no fim |

**Encontrado ao preparar esta proposta:**
- a excepção da auditoria de dependências (`picomatch`, GHSA-fc5q-39xc-vjpf) venceu hoje. O alerta já não
  existe, por isso o CI só avisa que a excepção pode ser removida; não falha;
- a auditoria mostra 8 alertas moderados (nenhum alto): 3 do Next.js (`<= 16.4.4`, corrigidos no 16.4.6, de
  9/11) e 5 do `typescript-eslint`/`minimatch` (só ferramentas de desenvolvimento). Ver D4.

## 2. Requisitos

| Tarefa | Entrega | Critério de aceite |
|---|---|---|
| ST-10.1 | Arquitectura reescrita como «o que corre hoje»; variáveis, capacidade e custos actualizados; nota no ADR-005; procedimentos de operação; guia da equipa (D2); índice | Cada afirmação confere com o código, a configuração ou uma medição citada. Nenhum segredo nem valor real. Revisto pelo responsável |
| ST-10.2 | Linhas do módulo no `EXECUTION-LOG.md`, tarefas do plano com o estado real, relatório de entrega | Gate 9 aprovado (feito a 23/11); relatório aprovado pelo responsável |

## 3. Riscos

| Risco | Mitigação |
|---|---|
| A documentação dizer o que o código não faz | Cada número, limite e regra é conferido contra o ficheiro que o impõe, com a referência ao lado (ficheiro, ADR ou teste). Um script confere que os caminhos citados existem |
| Um documento expor um segredo, um id de conta ou um URL assinado | Só nomes de variáveis e exemplos falsos. Antes do commit, procura de `X-Amz-`, chaves e ids de conta, como no `no-secrets.test.ts` |
| O guia da equipa ficar técnico demais | Português de Angola, sem jargão, com os textos que aparecem nos ecrãs. O responsável lê e diz se a equipa o percebe |
| Reescrever a arquitectura apagar decisões | O histórico fica no git e nos ADR. A arquitectura passa a remeter para o ADR de cada regra em vez de a repetir |

## 4. O que se escreve

1. **[`STORAGE-ARCHITECTURE.md`](../STORAGE-ARCHITECTURE.md), reescrito (D1):** princípios, componentes,
   fluxos (envio, verificação, download, biblioteca, entregáveis, eliminação), quotas, autorização,
   segurança, custos e limites conhecidos. Cada regra com o ADR e o teste (mapa da fase 9).
2. **`docs/operations/storage-runbook.md`, novo:** um procedimento por situação, com o sintoma, o que
   verificar (`verify.sh`, `monitor.sh`, registos do verificador), o que fazer e como confirmar:
   - ficheiro em ERROR e «Repetir a verificação»;
   - clamd em baixo ou assinaturas com mais de 3 dias;
   - fila parada ou ficheiro «A verificar» há mais de 1 h;
   - reconciliação com órfãos, em falta ou contadores diferentes;
   - quota a encher (o aviso dos 8 GB);
   - rotação dos tokens do R2 (app e verificador), já ensaiada na fase 2;
   - eliminação definitiva e o que não se recupera;
   - um cliente diz que não consegue descarregar (as razões, pela ordem da regra).
3. **Guia da equipa (D2):** `docs/operations/guia-ficheiros-equipa.md`.
4. **Actualizações:** `environment-variables.md`, `capacity.md` (medições da fase 9), nota no topo do
   ADR-005 a apontar para o ADR-016, `deploy/README.md` com o link para o runbook, `docs/README.md` com
   os documentos do armazenamento, `storage-r2-tasks.md` com o estado real das 30 tarefas.
5. **Relatório de entrega:** `docs/release/storage-r2-entrega.md`. O que o módulo faz, o que ficou de fora,
   os números finais (testes, mutações, regras, medições), os riscos com dono e a lista do que precisa de
   decisão do responsável.

## 5. Observabilidade

Nada novo em produção. O runbook só usa o que já existe: `verify.sh` (135 verificações), `monitor.sh`,
`storage-reconcile.sh`, os registos do verificador e a consola da Hetzner.

## 6. Custos

| O quê | Custo |
|---|---|
| Documentação | 0 USD |
| D4 (Next.js 16.4.6), se aprovada | 0 USD |
| **Total novo por mês** | **0 USD** |

O bucket da aplicação está hoje em 0 B, dentro dos 10 GB grátis por mês.

## 7. Decisões pedidas ao responsável

| # | Decisão | Proposta |
|---|---|---|
| D1 | Arquitectura | **Reescrever o `STORAGE-ARCHITECTURE.md` como «o que corre hoje»**, com o ADR e o teste de cada regra, e o diário das fases só no git e no QA. Alternativa: manter o documento e acrescentar uma secção «Fase 9», como nas fases anteriores |
| D2 | Guia da equipa | **Um guia curto em português de Angola**, com os estados e os botões como aparecem nos ecrãs: enviar, «Verificado» e «Não analisado», versões, mover, eliminar e restaurar, entregáveis («Retirar do cliente», «Libertar ao cliente», retenção, «Eliminar»), e o que fazer quando algo falha. Alternativa: só o runbook técnico, e a equipa aprende consigo |
| D3 | Riscos que ficam da fase 9 | **Registá-los no relatório de entrega com dono e fase**, sem os resolver aqui:<br>• FINANCE_MANAGER sem acesso aos entregáveis → decisão sua sobre a matriz de permissões (muda o `rbac.md`, que é a fonte única);<br>• retenção vencida sem e-mail → fase do portal ou das notificações;<br>• associar ficheiros e criar entregáveis → fase do portal;<br>• `?feito=` que fica no endereço e «purgado» no endereço → correcção pequena numa próxima fase;<br>• CPU e RAM durante envios e concorrência real → medir quando houver uso real |
| D4 | Next.js 16.4.6 | **Actualizar de 16.4.3 para 16.4.6 nesta fase** (versão de correcção, publicada a 9/11, fecha 3 alertas moderados) e remover a excepção vencida do `picomatch`. Com a regressão completa (unitários, `test:db`, Playwright, mutações, CI) e prova em produção (`verify.sh`, `r2-real-proof.sh`) antes do fecho. Alternativa: deixar para a próxima fase; os alertas são moderados |
| D5 | Entregável «[TESTE]» de 20/11 | **Passá-lo a «Eliminado» por SQL, com auditoria**, como os da fase 9 (não tem ficheiros nem nada no R2). Alternativa: deixá-lo arquivado |

## 8. Entrega

- **Ordem:**
  1. D4 e D5, se aprovadas (são as únicas que mexem em código ou dados);
  2. arquitectura, variáveis, capacidade, custos e ADR-005;
  3. runbook e guia da equipa;
  4. plano das tarefas, índice e relatório de entrega;
  5. conferência dos caminhos e da ausência de segredos.
- **No fim:**
  - o relatório de entrega;
  - os testes de D4, com os resultados, se aprovada;
  - os documentos para rever;
  - os riscos com dono;
  - o pedido de aprovação do fecho do módulo de armazenamento.
