// O erro do Postgres por baixo de um erro do Prisma (adaptador pg): o SQLSTATE e a mensagem. O adaptador (Prisma
// 7.10) não passa o nome da restrição, por isso `constraint` costuma vir a null e `isConstraint` procura também na
// mensagem: as guardas das migrações escrevem mensagens próprias, que servem para distinguir uma recusa esperada
// (devolvida como resultado) de uma falha (que sobe).
export interface PgErrorInfo {
  readonly code: string | null;
  readonly constraint: string | null;
  readonly message: string;
}

export function pgError(error: unknown): PgErrorInfo | null {
  const meta = (error as { meta?: { driverAdapterError?: { cause?: Record<string, unknown> } } })?.meta;
  const cause = meta?.driverAdapterError?.cause;
  if (!cause) return null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const code = str(cause.originalCode) ?? str(cause.code);
  const constraint = str(cause.constraint);
  const message = str(cause.originalMessage) ?? str(cause.message) ?? "";
  return { code, constraint, message };
}

/** A recusa foi esta (pelo nome da restrição, se vier, ou por um pedaço da mensagem da guarda). */
export function isConstraint(error: unknown, name: string): boolean {
  const e = pgError(error);
  return !!e && (e.constraint === name || e.message.includes(name));
}
