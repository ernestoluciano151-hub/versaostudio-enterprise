# Auditoria de dependências e excepções

**Decisão:** [ADR-017](../adr/ADR-017-excepcoes-auditoria-dependencias.md) · **CI:** job «Auditoria de dependências» e passo «Runtime sem ferramentas de teste nem npm»

## O que bloqueia o deploy

- **`node scripts/audit-gate.ts`** corre `npm audit --omit=dev --json` e falha com qualquer alerta **alto ou crítico** que não tenha excepção em vigor. Os moderados aparecem no relatório, mas não bloqueiam.
- **`bash deploy/checks/runtime-image-deps.sh <imagem>`** falha se a imagem de produção contiver `vitest`, `vite`, `tinyglobby`, `fdir`, `picomatch` ou `@vitest` como pacote. Procura em todo o sistema de ficheiros da imagem.
  - O CI também a corre sobre uma imagem de ensaio com um `vitest` falso, e exige que falhe.

## Excepções

Ficam em `deploy/checks/audit-exceptions.json`, uma por alerta, com estes campos:

| Campo | Regra |
|---|---|
| `advisory` | Id GHSA do alerta |
| `package` | Pacote onde o alerta está |
| `allowedPaths` | Caminhos em `node_modules` onde é aceite. Noutro caminho, o CI falha |
| `approvedOn` | Data da aprovação do responsável (AAAA-MM-DD) |
| `reviewBy` | Último dia de validade (UTC). No dia seguinte o CI falha |
| `reason` | Porque não chega a produção, ou porque o risco é aceite |

**Para criar ou renovar uma excepção:**
1. Confirmar que não há versão corrigida aceitável (ADR-011: versão estável há pelo menos duas semanas).
2. Confirmar que o pacote não chega à imagem de produção, ou explicar o risco aceite.
3. Pedir aprovação explícita ao responsável. Sem ela, não entra.
4. Registar a excepção no ficheiro, com data de revisão até 7 dias, e na tabela abaixo.

Quando o alerta deixar de aparecer, o CI avisa que a excepção pode ser removida.

## Registo

| Alerta | Pacote e caminhos | Aprovada | Revisão | Estado |
|---|---|---|---|---|
| [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf), ReDoS com extglob repetido, alto, sem correcção | `picomatch` em `vitest`, `vite`, `tinyglobby` (ferramentas de teste, peer opcional do `better-auth`) | 2026-11-18, pelo responsável | 2026-11-23, com o Next 16.4.6 | **Removida a 23/11** (fase 10, D4): o GitHub retirou o alerta («Withdrawn Advisory») e o `npm audit` já não o mostra |
| [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), injecção de comandos em Windows ao lançar ficheiros batch, crítico (corrigido na 7.1.0, de 28/11) | `cross-spawn` 7.0.6 em `node_modules/cross-spawn`, pelo CLI do Prisma (`prisma` > `@prisma/dev` > `foreground-child`), só na imagem «migrate» (migrações e verificador de ficheiros); a imagem da aplicação não o tem | 2026-12-01, pelo responsável («Aprovo a excepção») | 2026-12-08 | **Em vigor.** Só afecta Windows; o servidor e o CI são Linux. A 7.1.x cumpre as duas semanas a 12/12: nessa altura força-se por `overrides` e a excepção sai. Se a revisão chegar antes, renova-se com nova aprovação |

## Versões forçadas (`overrides` no `package.json`)

Quando há versão corrigida aceitável (estável há duas semanas, mesma major) mas a dependência que a
traz fixa uma versão vulnerável, força-se a corrigida em vez de criar uma excepção.

| Alerta | Pacote | Forçado | Porquê | Retirar quando |
|---|---|---|---|---|
| [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw), ReDoS no `Schema.TemplateLiteral`, alto (publicado a 19/11) | `effect` 3.20.0, fixado pelo `@prisma/config` 7.10.1 (só o CLI do Prisma, no contentor «migrate») | `3.22.4` (22/10/2026) | A 3.22.4 está fora do intervalo afectado (≤ 3.22.0) e cumpre as duas semanas. `prisma validate`, `prisma generate` e as migrações do zero nos testes de base passam com ela | O Prisma trouxer um `effect` corrigido |

## Riscos conhecidos fora da auditoria

| O quê | Onde | Risco | Revisão |
|---|---|---|---|
| Cópia compilada do `picomatch` no Next | `next/dist/compiled/picomatch`, na imagem runtime | O Next usa-a com os padrões do `next.config.ts`, escritos por nós. O ReDoS exige um padrão hostil. Não é um pacote, por isso nem o `npm audit` nem `runtime-image-deps.sh` a vêem | **Fechado a 23/11:** o alerta foi retirado pelo GitHub; Next 16.4.6 instalado (fase 10, D4) |
| `npm` e ferramentas de teste no contentor «migrate» | Imagem `versaostudio-migrate` | Contentor de uma só execução por deploy, sem portas; a prova no R2 real usa o `vitest` dela | Sem excepção desde 23/11; revê-se com o próximo alerta alto nessas ferramentas |
