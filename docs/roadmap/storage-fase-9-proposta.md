# Fase 9 do armazenamento — Testes e qualidade (proposta)

> **Estado:** aprovada a 21/11 («Approve D1–D7») e executada a 21 e 22/11. Resultados, falhas 20 e 21,
> medições e riscos em [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md) (secção «Fase 9»). Fecho aprovado a
> 23/11 («aprovo o fecho da fase 9»).
> Tarefas: ST-9.1 a ST-9.5 em [`storage-r2-tasks.md`](storage-r2-tasks.md).
> Base:
> - [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md) (o que já foi provado em cada fase);
> - [capacity.md](../operations/capacity.md);
> - [ADR-016](../adr/ADR-016-armazenamento-r2.md) §2.5 (os bytes não passam pela VPS);
> - [ADR-026](../adr/ADR-026-arquivos-que-o-antivirus-nao-abre.md) e [ADR-027](../adr/ADR-027-entregaveis-no-backoffice.md) (riscos que ficaram).

As fases 2 a 8 já trouxeram testes. Esta fase não recomeça do zero. Mede o que existe, fecha as lacunas e
prova em produção os fluxos com ficheiros que ainda ninguém fez com sessão. Depois a fase 10 (documentação)
pode fechar o módulo.

## 1. O que existe hoje (21/11)

| Tarefa | Já existe | O que falta |
|---|---|---|
| ST-9.1 Unitários | 507 testes (domínio, casos de uso com portas em memória, interface renderizada, ferramentas). Mutações feitas à mão em cada fase e registadas no QA (mais de 60) | Medir a **cobertura**. As mutações são feitas à mão e não se repetem: uma regressão no teste que as apanhava passaria despercebida |
| ST-9.2 Integração | `test:db`: 533 testes contra o Postgres (RLS, triggers, privilégios), o Redis, o S3 local e um clamd real. Inclui 8 envios simultâneos contra a quota. `r2-real-proof.sh`: 19 provas no bucket real | Nada de estrutural. Juntar, num só sítio, o mapa «regra crítica → teste» |
| ST-9.3 Segurança | Testes de abuso (outra organização, outro cliente, ids e cursores manipulados, URL expirado, chave trocada), registos sem segredos, sem pagamento → recusado, acima da quota, ficheiro inválido | Correr a lista de mutações das regras críticas **de forma repetível** (critério de aceite da ST-9.3) |
| ST-9.4 Interface e desempenho | Páginas abertas pelo responsável em desktop, tablet e telemóvel. Uma validação com um projecto «[TESTE]» (20–21/11): três ficheiros, download do cliente pelo caso de uso | **Nenhum teste no browser com sessão.** Fluxos nunca feitos em produção: nova versão, mover, eliminar e restaurar, categorias, retirar e eliminar um entregável, ficheiro grande, envios simultâneos. **Não há medições** de CPU, RAM, disco e rede durante um envio grande, nem prova de que a VPS não fica com os bytes |
| ST-9.5 Regressão | `test:db` cobre a facturação, os pagamentos, o livro-razão e as permissões; `verify.sh` 135/0 | **`restore-test.sh` não corre em produção desde 16/11.** Desde então entraram 7 migrações, um papel novo da base (o do verificador) e privilégios por coluna |

**Pendentes de fases anteriores, sem dono:**
- o botão de **libertação administrativa** (ST-6.3: «o botão fica para a página de entregáveis»);
- **`Deliverable.purgeAt`** (fase 8, D6: «passa para a página dos entregáveis»).

O ADR-027 não os incluiu. Ver D6.

## 2. Requisitos

| Tarefa | Entrega | Critério de aceite |
|---|---|---|
| ST-9.1 | Cobertura medida em `domain/` e `application/`, com mínimo no CI (D2) | 100 % dos testes aprovados; cobertura igual ou acima do mínimo |
| ST-9.2 | Mapa das regras críticas do armazenamento → teste que as prova, em `QUALITY-ASSURANCE.md` | Cada regra do ADR-016 a ADR-027 tem pelo menos um teste nomeado |
| ST-9.3 | **Catálogo de mutações** versionado e corrido por um script (D3) | Todas as mutações do catálogo apanhadas; o catálogo corre no CI (as unitárias) e antes de cada fase (as da base) |
| ST-9.4 | Testes no browser com sessão (D1); validação em produção com um projecto «[TESTE]» (D4); medições da VPS | Fluxos aprovados em desktop, tablet e telemóvel. Durante um envio de vários GB: a VPS não recebe os bytes e a monitorização não dá alertas |
| ST-9.5 | `restore-test.sh` actualizado e corrido em produção; regressão completa | `test:db`, unitários, `verify.sh` e `restore-test.sh` sem regressões |

## 3. Riscos

| Risco | Mitigação |
|---|---|
| Testes no browser com contas de teste a passarem para a produção | Só correm numa base descartável, local e no CI. As contas são criadas pela API oficial do Better Auth, com TOTP gerado no teste. Nunca há hashes inseridos à mão nem contas em produção |
| A validação em produção deixar dados ou objectos no R2 | O mesmo procedimento de 20–21/11: tudo marcado «[TESTE]», limpo no fim e provado com `storage-reconcile.sh` (0 órfãos, contadores a 0) |
| Um envio grande em produção ocupar a CPX32 | O envio vai do browser para o R2 e o verificador lê em fluxo. Mede-se, em vez de supor: `docker stats`, `monitor.sh`, bytes no Nginx e espaço em disco, antes, durante e depois |
| O `restore-test.sh` falhar por causa do papel novo do verificador | É o objectivo: uma falha encontrada aqui é corrigida com teste, como as outras |
| CI mais lento | As mutações da base não correm em cada push; correm à mão antes de cada fase, como hoje. As unitárias acrescentam alguns minutos |

## 4. Arquitectura dos testes

```
CI (cada push)                      Antes de cada fase (à mão)         Produção (uma vez nesta fase)
─────────────                       ──────────────────────────         ─────────────────────────────
unitários + cobertura (D2)          mutações da base (D3)              restore-test.sh (ST-9.5)
test:db                             r2-real-proof.sh                   projecto «[TESTE]» (D4)
mutações unitárias (D3)                                                medições da VPS (ST-9.4)
browser com sessão, base local (D1)
```

- **Catálogo de mutações:** `tests/mutations/catalog.ts` lista cada mutação, com o ficheiro, o texto
  original, a troca e o teste que a deve apanhar. O script `scripts/qa/mutate.ts` aplica uma de cada vez,
  corre o teste, exige a falha e repõe o ficheiro. Começa com as mutações já registadas no QA.
- **Browser com sessão:** a app e a base correm em Docker, como no `test:db`. Os cenários são:
  - entrar com TOTP;
  - enviar um ficheiro e esperar pela verificação (clamd real);
  - criar uma nova versão;
  - mover, eliminar e restaurar;
  - pôr um ficheiro num entregável, retirar o entregável do cliente e eliminá-lo;
  - ver o «não analisado» e confirmar a partilha;
  - cada um em três tamanhos de ecrã.

## 5. Observabilidade

- Durante a validação em produção são guardados no QA:
  - `docker stats` de cada contentor, a cada 5 segundos, durante o envio grande e a verificação;
  - os bytes recebidos pelo Nginx nas rotas de envio: só pedidos de controlo, sem os bytes do ficheiro;
  - o disco livre e o `/tmp` da app antes, durante e depois;
  - o tempo da verificação por GB, que fica nos registos do verificador.
- Não entram métricas novas em produção.

## 6. Custos

| O quê | Custo |
|---|---|
| Testes no browser (D1) | 0 USD. Dependência de desenvolvimento, versão fixada com pelo menos duas semanas, corre no CI do GitHub que já existe |
| Cobertura (D2) | 0 USD. Dependência de desenvolvimento |
| Validação em produção (D4) | Até ~10 GB no R2 durante algumas horas: dentro dos 10 GB grátis por mês, na prática 0 USD. Operações e saída do R2: 0 USD |
| `restore-test.sh` | 0 USD. Contentor temporário na CPX32, apagado no fim |
| **Total novo por mês** | **0 USD** |

## 7. Decisões pedidas ao responsável

| # | Decisão | Proposta |
|---|---|---|
| D1 | Testes no browser com sessão | **Playwright** (já na stack do CLAUDE.md, ainda não instalado), versão fixada. Só contra uma base local descartável, no CI e na máquina de desenvolvimento. As contas de teste são criadas pela API oficial do Better Auth dentro dessa base. Alternativa: só a validação manual em produção (D4), sem teste repetível |
| D2 | Cobertura | **Medir com o `@vitest/coverage-v8`**. Mínimo no CI: 90 % das linhas em `src/domain/` e 80 % em `src/application/`. O resto fica só no relatório. Alternativa: só relatório, sem mínimo |
| D3 | Mutações | **Catálogo versionado, corrido por um script.** As unitárias correm no CI. As da base correm antes de cada pedido de aprovação. Alternativa rejeitada: Stryker. Muda tudo às cegas, leva horas com o `test:db` e traz uma dependência pesada |
| D4 | Validação em produção | **Um projecto «[TESTE]», como a 20–21/11**, com os fluxos do §4 feitos por si na interface, um envio de 5 GB e três envios simultâneos. Eu meço e verifico; limpo no fim, com prova. Os dados ficam marcados como de teste e não se usam como dados reais |
| D5 | `restore-test.sh` | **Actualizá-lo para o papel do verificador e para os privilégios por coluna, e corrê-lo em produção.** Lê uma cópia nova e não escreve na base de produção |
| D6 | Pendentes da página de entregáveis | **Juntar à página, antes desta fase:**<br>• o botão «Libertar ao cliente» / «Revogar» (ST-6.3, `deliverable:release`, com justificação; o caso de uso e a auditoria já existem);<br>• a data de retenção (`purgeAt`) visível e editável.<br>Cada um com testes. Alternativa: deixá-los para a fase do portal e registar isso no ADR-027 |
| D7 | ZIP64 noutros formatos (ADR-026 §4) | **Só avaliar nesta fase:** testar no CI uma versão mais recente do ClamAV (se houver uma com pelo menos duas semanas) contra as mesmas variantes de ZIP64. Nada muda em produção sem uma decisão própria |

## 8. Entrega

- **Ordem:**
  1. D6, se aprovada;
  2. catálogo de mutações e cobertura;
  3. testes no browser;
  4. `restore-test.sh` actualizado e corrido em produção;
  5. validação em produção com o projecto «[TESTE]» e as medições;
  6. limpeza com prova;
  7. regressão completa;
  8. D7.
- **No fim:**
  - o relatório;
  - os testes, com os resultados;
  - o mapa das regras críticas e as medições, no QA;
  - os riscos que ficam;
  - o pedido de aprovação.
- Depois: a fase 10 (documentação e entrega).
