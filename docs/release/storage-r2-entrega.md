# Relatório de entrega — Módulo de armazenamento de ficheiros (Cloudflare R2)

**Data:** 23/11/2026 · **Fases:** 1 a 10 do [plano](../roadmap/storage-r2-tasks.md) (16/11 a 23/11)
**Estado:** em produção; **fecho do módulo aprovado pelo responsável a 23/11 («Approve both»).**
**Política:** secção 13 das instruções do responsável (16/11) · ADR-005, ADR-015, ADR-016 a ADR-028.

## 1. O que o módulo faz

- **Envio directo do browser para o R2**, até 5 GB por ficheiro, em partes de 8 MiB, com retoma depois de
  uma falha de rede ou de fechar a página. Os bytes não passam pela VPS.
- **Quotas** por projecto, cliente e organização, impostas na base por trigger; aviso de ocupação aos 8 GB.
- **Verificação no servidor** de cada ficheiro: SHA-256 e ClamAV. Nada se descarrega nem se entrega antes
  do resultado. O que o antivírus não analisa por inteiro fica «Não analisado», nunca «Verificado».
- **Biblioteca** com versões, categorias, mover, eliminar com 30 dias de restauro e eliminação definitiva.
- **Download condicionado ao livro-razão:** o cliente só descarrega um entregável protegido com o saldo
  liquidado e uma factura emitida, ou com uma libertação justificada e auditada.
- **Entregáveis no backoffice:** retirar do cliente, tirar ficheiros, libertar e revogar, data de retenção,
  eliminar.
- **Operação:** limpeza horária, reconciliação diária base ↔ R2, alertas no `monitor.sh`, 135 verificações
  no `verify.sh`, prova no bucket real, teste de restauro.

Desenho: [`STORAGE-ARCHITECTURE.md`](../STORAGE-ARCHITECTURE.md). Operação:
[`storage-runbook.md`](../operations/storage-runbook.md). Equipa:
[`guia-ficheiros-equipa.md`](../operations/guia-ficheiros-equipa.md).

## 2. Números finais

| Prova | Resultado |
|---|---|
| Testes unitários | 524 passados (1 ignorado) |
| Testes com a base (Postgres, Redis, S3 local, clamd real) | 547 passados (1 ignorado), 28 ficheiros |
| Testes no browser com sessão (desktop, tablet, telemóvel) | 13/13 |
| Catálogo de mutações das regras críticas | 36/36 apanhadas (28 unitárias, 8 da base) |
| Cobertura | Domínio 99 % (mínimo 90 % no CI); aplicação 83 % |
| Regras críticas com teste nomeado | 134 de 134 ([mapa](../quality/storage-rules-map.md)) |
| `verify.sh` em produção | 135 PASS, 0 FAIL |
| Prova no bucket real (`r2-real-proof.sh`) | 19 passados, com o EICAR no clamd de produção |
| Teste de restauro em produção | 58/0 |
| Envios reais em produção | 4,9 GB e 3 × 1 GB; saída da VPS +25 MB; disco igual |
| Custo novo por mês | 0 USD (bucket a 0 B; plano gratuito até 10 GB) |

Os números de D4 da fase 10 (Next.js 16.4.6) estão no [QA](../QUALITY-ASSURANCE.md), secção «Fase 10».

## 3. Falhas encontradas e corrigidas

21 falhas registadas no [QA](../QUALITY-ASSURANCE.md) ao longo do projecto; as do armazenamento incluem:
- **18:** o clamd de produção corria com o `clamd.conf` antigo (20/11);
- **19:** um vírus de teste dentro de um ZIP64 ficava «Verificado» (ADR-026, 21/11);
- **20:** a mensagem de sucesso desaparecia com a secção em 6 acções (21/11);
- **21:** a primeira verificação de cada ficheiro de 1 GB falhava por esperar só 120 s pelo clamd (22/11).

Cada uma com um teste que falhou antes da correcção.

## 4. O que ficou de fora (decidido)

| O quê | Para quando |
|---|---|
| Criar entregáveis e associar-lhes ficheiros pelo ecrã | Fase do portal do cliente |
| Portal do cliente: o download do cliente existe e está testado, mas não há sessão de cliente em produção | Fase do portal |
| Envio de ficheiros por clientes (`file:upload` do CLIENT; as regras de 2 GB e «Não analisado» já existem) | Fase do portal |
| Infrequent Access do R2 | Reavaliar com 3 meses de uso real (fase 8, D6) |
| Eliminação automática pela data de retenção | Só com uma política de retenção aprovada e um ADR próprio (ADR-028) |

## 5. Riscos que ficam, com dono

| Risco | Impacto | Dono | Quando |
|---|---|---|---|
| O FINANCE_MANAGER não vê o ecrã de entregáveis (não tem `deliverable:read`); na prática só o OWNER liberta | O papel financeiro não usa a libertação | **Responsável:** decidir se muda a matriz (`rbac.md` é a fonte única; muda com teste) | Quando houver alguém nesse papel |
| Uma retenção vencida só avisa na página, sem e-mail | Uma data passa sem ninguém ver | Desenvolvimento | Fase das notificações ou do portal |
| O aviso `?feito=…` fica no endereço e repete-se ao recarregar; «purgado» aparece no endereço de um entregável eliminado | Cosmético | Desenvolvimento | Correcção pequena na próxima fase com interface |
| CPU e RAM durante envios e verificações não medidas; vários utilizadores a enviar ao mesmo tempo também não | Um pico desconhecido na CPX32 | Operação: ler o `monitor.sh` com uso real; propor medição se o aviso de RAM ou carga aparecer | Primeiros 3 meses de uso |
| O ClamAV 1.4.7 não abre ZIP64 nem ZIPs cifrados (o 1.5.4 detecta 2 de 4 variantes) | Esses ZIPs ficam «Não analisado» e dependem da confirmação de quem partilha | Operação: reavaliar a versão do ClamAV quando sair uma estável que os abra | Revisão trimestral |
| Acima de 2 GB não há análise antivírus | Ficheiros grandes da equipa dependem da confirmação de quem partilha | Responsável (aceite no ADR-022 D2) | — |
| O Playwright corre sobre o `next dev`, sem a CSP do Nginx | Uma regressão da CSP não seria apanhada no browser | Coberto pelo `verify.sh` em produção | — |
| Os traces do Playwright têm a palavra-passe descartável dos testes | Nenhum fora da máquina de desenvolvimento e do CI | Desenvolvimento | — |
| As linhas de teste eliminadas ficam na base (registos só de acrescentar) | Nenhum; não aparecem na interface | Decidido pelo responsável a 23/11 («Sim, mantém») | — |

## 6. O que precisa do responsável

1. Rever os documentos desta fase (arquitectura, runbook, guia da equipa) e dizer se a equipa percebe o guia.
2. Aprovar o fecho do módulo de armazenamento.
3. Quando quiser: a decisão sobre o FINANCE_MANAGER (§5).
