// Cabeçalho Content-Disposition do download (RFC 6266 + RFC 8187). O nome original é só metadado:
// pode ter acentos, aspas, barras ou caracteres de controlo. Daqui sai sempre um cabeçalho válido
// que não deixa injectar outros parâmetros nem caminhos.

const FALLBACK = "ficheiro";
const MAX_LENGTH = 180;

/** Nome limpo: sem caminhos, sem caracteres de controlo, sem pontos no início, até 180 caracteres. */
export function safeFileName(name: string): string {
  const base = name.normalize("NFC").split(/[\\/]/).pop() ?? "";
  const cleaned = [...base]
    .filter((ch) => {
      const code = ch.codePointAt(0)!;
      return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f);
    })
    .join("")
    .replace(/^[.\s]+/, "")
    .trim();
  const limited = [...cleaned].slice(0, MAX_LENGTH).join("");
  return limited.length > 0 ? limited : FALLBACK;
}

export function attachmentDisposition(name: string): string {
  const safe = safeFileName(name);
  // Alternativa ASCII para clientes antigos: sem aspas, barras invertidas nem acentos.
  const ascii = safe.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
