// Limites do clamd dos testes da base (tests/db/global-setup.ts); o resto do clamd.conf é o de
// produção. Fora de tests/db (que a imagem Docker não leva) para o tests/tooling/scan-config.test.ts
// também os confirmar: MaxFileSize ≥ MaxScanSize, como em produção.
export const TEST_CLAMD_LIMITS = { StreamMaxLength: "10M", MaxFileSize: "10M", MaxScanSize: "10M", MaxFiles: "50" } as const;
