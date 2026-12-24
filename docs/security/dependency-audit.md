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
| [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), injecção de comandos em Windows ao lançar ficheiros batch, crítico (publicado a 01/12) | `cross-spawn` 7.0.6 em `node_modules/cross-spawn`, via `prisma` → `@prisma/dev` → `foreground-child` (CLI do Prisma: build e contentor «migrate», em Linux) | 2026-12-01, pelo responsável; **renovada a 2026-12-07** («Aprovo a renovação») | 2026-12-14 | **Removida a 13/12** (P-20): a 7.1.2 (29/11) cumpriu as duas semanas do ADR-011 a 13/12 às 03:57 UTC e continua a última da série 7 (`npm view cross-spawn time` a 13/12; a 8.0.0 é outra major). Forçada em `overrides` (ver «Versões forçadas»); `npm ls cross-spawn` só mostra a 7.1.2, pelo ESLint e pelo CLI do Prisma. `audit-gate.ts` deixou de mostrar o alerta. Plano aprovado de antemão a 02/12 («aprovado») |
| [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), injecção de argumentos em Windows com barras invertidas antes de aspas, alto (publicado a 04/12) | `cross-spawn` 7.0.6 em `node_modules/cross-spawn`, o mesmo caminho do GHSA-ghv9 (CLI do Prisma, em Linux) | 2026-12-04, pelo responsável («Aprovo a excepção»); **renovada a 2026-12-07** («Aprovo a renovação») | 2026-12-14 | **Removida a 13/12** (P-20), com a 7.1.2 forçada (plano do GHSA-ghv9). `audit-gate.ts` deixou de mostrar o alerta |
| [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f), injecção de comandos em Windows quando o comando não é um nome ou caminho simples, alto (publicado a 04/12) | `cross-spawn` 7.0.6 em `node_modules/cross-spawn`, o mesmo caminho dos outros dois (CLI do Prisma e ESLint, em Linux) | 2026-12-04, pelo responsável («Aprovo a excepção»); **renovada a 2026-12-07** («Aprovo a renovação») | 2026-12-14 | **Removida a 13/12** (P-20), com a 7.1.2 forçada (plano do GHSA-ghv9). `audit-gate.ts` deixou de mostrar o alerta |

## Versões forçadas (`overrides` no `package.json`)

Quando há versão corrigida aceitável (estável há duas semanas, mesma major) mas a dependência que a
traz fixa uma versão vulnerável, força-se a corrigida em vez de criar uma excepção.

| Alerta | Pacote | Forçado | Porquê | Retirar quando |
|---|---|---|---|---|
| [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw), ReDoS no `Schema.TemplateLiteral`, alto (publicado a 19/11) | `effect` 3.20.0, fixado pelo `@prisma/config` 7.10.1 (só o CLI do Prisma, no contentor «migrate») | `3.22.4` (22/10/2026) | A 3.22.4 está fora do intervalo afectado (≤ 3.22.0) e cumpre as duas semanas. `prisma validate`, `prisma generate` e as migrações do zero nos testes de base passam com ela | O Prisma trouxer um `effect` corrigido |
| [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) (crítico), [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) e [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) (altos): injecção de comandos e de argumentos em Windows | `cross-spawn` 7.0.6, trazido pelo `eslint` e pelo `prisma` → `@prisma/dev` → `foreground-child` (só ferramentas de desenvolvimento e o CLI do Prisma, no contentor «migrate») | `7.1.2` (29/11/2026) | Corrige os três avisos (7.1.0 corrige o GHSA-ghv9 e o GHSA-m6qr, 7.1.1 o GHSA-w3gc). Mesma major; estável há duas semanas a 13/12. Forçada a 13/12 (P-20): `prisma validate`, `prisma generate`, `tsc`, lint, unitários e testes de base passam com ela. Um teste (`tests/tooling/audit-gate.test.ts`) exige o override e a lista de excepções vazia | O `eslint` e o `foreground-child` trouxerem `cross-spawn` ≥ 7.1.2 |
| [GHSA-f763-mv98-7rv9](https://github.com/advisories/GHSA-f763-mv98-7rv9), SQL injection com o modo `NO_BACKSLASH_ESCAPES` do servidor, alto (publicado a 21/12) | `mysql2` 3.24.4, fixado pelo `prisma` 7.10.1 e pedido pelo `better-auth` (peer `^3.0.0`). Afectadas até à 3.24.6. O site usa PostgreSQL e nunca abre uma ligação MySQL | `mysql2` `3.26.1` (03/12/2026) e `sql-escaper` `1.10.3` (03/12/2026) | A 3.25.0 corrige o alerta. A 3.26.1 é a última da série 3 que cumpre as duas semanas a 22/12 (a 3.26.2 cumpre-as a 23/12). Ela traz o `sql-escaper` `^1.10.0`, e a 1.10.4 e a 1.10.5 (12/12) ainda não têm duas semanas, por isso fica a 1.10.3. Forçados a 22/12: `npm audit --omit=dev` sem alertas, e `prisma validate`, `prisma generate`, `tsc`, lint e unitários passam. Um teste (`tests/tooling/audit-gate.test.ts`) exige os dois overrides e as versões no `package-lock.json` | O `prisma` trouxer `mysql2` ≥ 3.25.0; o do `sql-escaper` pode subir para a última com duas semanas na próxima revisão |

## Versões subidas (dependências directas)

Quando o alerta está numa dependência directa e há versão corrigida aceitável, sobe-se a versão
fixada no `package.json`. O ADR-011 §2.2 e o ADR-014 §2.1 guardam a versão escolhida na altura; o
valor em vigor é o do `package.json`.

| Alerta | Pacote | De → para | Porquê | Notas |
|---|---|---|---|---|
| [GHSA-q747-mqgr-4gh7](https://github.com/advisories/GHSA-q747-mqgr-4gh7), número de telefone reclamado antes de verificado, alto (publicado a 22/12) | `better-auth` e os pacotes `@better-auth/*` da série 1.7 | `1.7.15` → `1.7.16` (03/11/2026) | A 1.7.16 é a primeira corrigida e cumpre as duas semanas do ADR-011. Só traz correcções de segurança. Algumas tocam no que usamos: tentativas do código OTP por e-mail em pedidos simultâneos, códigos de troca de e-mail ligados à conta, sessões revogadas no 2FA. O site não usa o plugin de telefone (só `emailOTP` e `twoFactor`), por isso o alerta não era explorável aqui | Sobe também o `better-call` para 1.4.5 (fixado pelo `better-auth`). O `@noble/hashes`, o `jose`, o `kysely` e o `set-cookie-parser` ficam nas versões anteriores: o `npm` queria subir o `@noble/hashes` para 2.5.1 (18/12) e o `kysely` para 0.29.10 (17/12), que ainda não têm duas semanas. Subido a 23/12: `npm audit --omit=dev` sem alertas, e `prisma validate`, `prisma generate`, `tsc`, lint e unitários passam. Um teste (`tests/tooling/audit-gate.test.ts`) exige a 1.7.16 no `package.json` e no `package-lock.json` |

## Riscos conhecidos fora da auditoria

| O quê | Onde | Risco | Revisão |
|---|---|---|---|
| Cópia compilada do `picomatch` no Next | `next/dist/compiled/picomatch`, na imagem runtime | O Next usa-a com os padrões do `next.config.ts`, escritos por nós. O ReDoS exige um padrão hostil. Não é um pacote, por isso nem o `npm audit` nem `runtime-image-deps.sh` a vêem | **Fechado a 23/11:** o alerta foi retirado pelo GitHub; Next 16.4.6 instalado (fase 10, D4) |
| `npm` e ferramentas de teste no contentor «migrate» | Imagem `versaostudio-migrate` | Contentor de uma só execução por deploy, sem portas; a prova no R2 real usa o `vitest` dela | Sem excepção desde 23/11; revê-se com o próximo alerta alto nessas ferramentas |
