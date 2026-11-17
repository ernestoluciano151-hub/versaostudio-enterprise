// Chave de um objecto no R2 (ADR-016 §2.3): `org/{organizationId}/files/{fileId}`.
// Opaca e estável: sem nome, projecto ou categoria, para que mover ou reclassificar um ficheiro
// mude só a base. Gerada sempre pelo servidor; o browser nunca a escolhe. O prefixo da
// organização serve a reconciliação; a posse é decidida pela base, nunca pela chave.

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const KEY = /^org\/([A-Za-z0-9_-]{8,64})\/files\/([A-Za-z0-9_-]{8,64})$/;

export class InvalidObjectKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidObjectKeyError";
  }
}

export function objectKey(organizationId: string, fileId: string): string {
  if (!ID.test(organizationId)) throw new InvalidObjectKeyError("organização inválida");
  if (!ID.test(fileId)) throw new InvalidObjectKeyError("ficheiro inválido");
  return `org/${organizationId}/files/${fileId}`;
}

export function parseObjectKey(key: string): { organizationId: string; fileId: string } | null {
  const match = KEY.exec(key);
  return match ? { organizationId: match[1]!, fileId: match[2]! } : null;
}

/** Prefixo de uma organização, para listar os seus objectos na reconciliação. */
export function organizationPrefix(organizationId: string): string {
  if (!ID.test(organizationId)) throw new InvalidObjectKeyError("organização inválida");
  return `org/${organizationId}/files/`;
}
