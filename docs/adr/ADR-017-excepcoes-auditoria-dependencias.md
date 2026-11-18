# ADR-017 — Excepções datadas na auditoria de dependências

**Data:** 2026-11-18 · **Estado:** aceite (aprovado pelo responsável a 2026-11-18)
**Complementa:** ADR-011 (versões e portões do CI), ADR-015 (deploy só com o CI verde).
**Regras de uso:** [`docs/security/dependency-audit.md`](../security/dependency-audit.md)

---

## 1. Contexto

- **O portão:** o passo «Produção sem vulnerabilidades altas ou críticas» corria `npm audit --omit=dev --audit-level=high` e parava o deploy com qualquer alerta alto.
- **O alerta (18/11):** surgiu o GHSA-fc5q-39xc-vjpf, um ReDoS no `picomatch` ≤ 4.0.7 com padrões glob de extglob repetido. Não há versão corrigida.
  - O `npm audit` dá-o como produção porque o `better-auth` declara o `vitest` como *peer* opcional, e o `vitest` traz o `vite`, o `tinyglobby` e o `picomatch`.
  - `--omit=peer` não o retira.
  - A única «correcção» proposta é descer o `vitest` para a 3.x, uma major abaixo, o que a regra de versões do ADR-011 não aceita.
- **O efeito:** sem nenhuma mudança no `package-lock.json`, todos os commits passaram a falhar e o deploy ficou parado.
- **A imagem base:** o `node:24-bookworm-slim` traz o `npm` 11.19.1, e esse `npm` tem o `tinyglobby` com o `picomatch` 4.0.4. A etapa runtime levava-os para produção, apesar de o Dockerfile dizer «sem npm». O `npm audit` não vê dependências da imagem base.

## 2. Decisão

1. **Excepções declaradas no código.** O portão passa a ser `scripts/audit-gate.ts`. Continua a falhar com qualquer alerta alto ou crítico, salvo os listados em `deploy/checks/audit-exceptions.json`.
2. **Âmbito de cada excepção:**
   - um alerta (id GHSA) num pacote;
   - só nos caminhos de `node_modules` listados;
   - com data de aprovação, data de revisão e motivo.
3. **Quando volta a falhar:**
   - se o alerta aparecer noutro caminho, por exemplo numa dependência de produção;
   - se surgir outro alerta alto ou crítico, mesmo no mesmo pacote;
   - a partir do dia seguinte à data de revisão. A excepção caduca sozinha e renová-la exige nova aprovação.
   - Sem relatório do `npm audit` (erro de rede) também não aprova.
4. **A imagem de produção é verificada.** `deploy/checks/runtime-image-deps.sh` falha se a imagem runtime contiver `vitest`, `vite`, `tinyglobby`, `fdir`, `picomatch` ou `@vitest` como pacote em qualquer `node_modules`, incluindo o `npm` global.
   - O CI corre-o sobre a imagem construída.
   - No mesmo passo, constrói uma imagem de ensaio com um `vitest` falso e exige que a verificação falhe.
5. **A etapa runtime deixa de ter `npm`, `npx`, `corepack` e `yarn`.** O servidor só precisa do `node`; nada no deploy corre o `npm` dentro do contentor da aplicação.
6. **Primeira excepção:** GHSA-fc5q-39xc-vjpf no `picomatch`, nos três caminhos do `vitest`, do `vite` e do `tinyglobby`, com revisão até 2026-11-23. Nessa data o Next 16.4.6 já pode entrar (regra das duas semanas), e volta a avaliar-se o `picomatch`.

## 3. Consequências

- O deploy volta a depender só do que é produção: a imagem runtime fica sem o `picomatch` vulnerável e sem ferramentas que não usa.
- Uma excepção esquecida não fica para sempre: o CI volta a falhar no dia 24/11 se nada mudar.
- **Risco aceite:**
  - O Next embute a sua própria cópia compilada do `picomatch` (`next/dist/compiled/picomatch`), que o `npm audit` não vê e esta verificação também não.
  - Usa-a para comparar URLs com os padrões de `next.config.ts` (imagens remotas), escritos por nós.
  - O ReDoS exige um padrão hostil, e os padrões não vêm do utilizador.
  - Revê-se com a actualização do Next.
- O contentor «migrate» mantém o `npm` e as ferramentas de teste: corre uma vez por deploy, sem portas, e a prova no R2 real precisa do `vitest`.

## 4. Alternativas rejeitadas

| Alternativa | Porquê não |
|---|---|
| Esperar por um `picomatch` corrigido | O alerta existe desde 19/10 e continua sem correcção. O deploy ficava parado sem prazo |
| Descer o `vitest` para a 3.x | Major antiga e regressão das ferramentas de teste, só para calar o relatório |
| `--audit-level=critical` ou `continue-on-error` | Desliga o portão para todos os alertas altos, não só para este. É contornar o CI |
| `overrides` do `picomatch` para uma versão inexistente ou outra major | Não há versão corrigida; forçar outra major parte o `vite`/`tinyglobby` |
