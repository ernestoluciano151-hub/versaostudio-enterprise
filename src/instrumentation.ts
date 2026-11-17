// Corre uma vez quando o servidor arranca (não durante o build). Valida a configuração logo à
// partida: uma variável em falta ou mal formada aparece nos logs com o nome (nunca o valor) e o
// processo termina, em vez de a aplicação ficar «unhealthy» sem explicação e o deploy voltar atrás
// às cegas.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { serverEnv } = await import("@/infra/config/env");
  try {
    serverEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Configuração do servidor inválida.");
    process.exit(1);
  }
}
