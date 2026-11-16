// Política de palavras-passe (docs/security/authentication.md §2): 12 a 128 caracteres, sem
// regras de composição, sem expiração, e recusa de senhas comuns. A comparação é feita depois de
// normalizar (minúsculas, substituições comuns, sem dígitos/símbolos nas pontas), para que
// «Password12345!» e «p@ssw0rd2024» sejam reconhecidas como «password».
//
// A lista abaixo é reduzida (raízes mais frequentes nas listas públicas de senhas expostas e
// palavras óbvias do contexto). A lista de 10 000 entradas continua pendente (ADR-014 §5).

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export type PasswordProblem = "too_short" | "too_long" | "common" | "contains_email";

const COMMON_ROOTS = new Set([
  "password", "passw", "pass", "passwd", "palavrapasse", "senha", "segredo", "secret", "admin",
  "administrator", "administrador", "root", "login", "welcome", "bemvindo", "benvindo", "qwerty",
  "qwertyuiop", "asdfgh", "asdfghjkl", "zxcvbn", "zxcvbnm", "azerty", "abc", "abcd", "abcdef",
  "abcdefgh", "iloveyou", "teamo", "amor", "amoreterno", "princess", "princesa", "dragon",
  "monkey", "master", "letmein", "sunshine", "shadow", "football", "futebol", "baseball",
  "superman", "batman", "trustno", "starwars", "hello", "ola", "freedom", "whatever", "michael",
  "jesus", "deus", "deuseamor", "angola", "luanda", "benguela", "huambo", "lubango", "cabinda",
  "kwanza", "kz", "aoa", "versao", "versaodigital", "versaostudio", "studio", "estudio", "digital",
  "change", "changeme", "mudar", "mudarsenha", "default", "temp", "temporaria", "test", "teste",
  "testing", "guest", "convidado", "user", "utilizador", "usuario", "computer", "computador",
  "internet", "google", "facebook", "instagram", "whatsapp", "samsung", "iphone", "android",
  "microsoft", "windows", "linux", "liverpool", "chelsea", "arsenal", "benfica", "sporting",
  "porto", "barcelona", "realmadrid", "flamengo", "petro", "primeiro", "agosto", "janeiro",
  "fevereiro", "marco", "abril", "maio", "junho", "julho", "setembro", "outubro", "novembro",
  "dezembro", "verao", "inverno", "summer", "winter", "spring", "autumn", "love", "lovely",
  "family", "familia", "mae", "pai", "mamae", "papai", "filho", "filha", "baby", "bebe",
  "charlie", "jordan", "tigger", "soccer", "killer", "ninja", "mustang", "access", "flower",
  "hunter", "ranger", "buster", "pokemon", "naruto", "matrix", "secure", "seguro", "seguranca",
  "security", "token", "server", "servidor", "database", "postgres", "oracle", "mysql",
]);

const KEYBOARD_ROWS = ["qwertyuiopasdfghjklzxcvbnm", "azertyuiopqsdfghjklmwxcvbn", "abcdefghijklmnopqrstuvwxyz", "01234567890"];

const LEET: Record<string, string> = { "@": "a", "4": "a", "0": "o", "1": "i", "!": "i", "3": "e", "$": "s", "5": "s", "7": "t", "+": "t" };

/** Forma normalizada usada só para comparar com a lista (nunca é guardada). */
export function normalizeForCheck(password: string): string {
  const lower = password.normalize("NFKC").toLowerCase();
  // Dígitos e símbolos nas pontas saem primeiro («Password12345!» → «password»); só depois as
  // substituições, para que «p@ssw0rd» também dê «password».
  const trimmed = lower.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
  const mapped = [...trimmed].map((ch) => LEET[ch] ?? ch).join("");
  return mapped.replace(/[^\p{L}\p{N}]/gu, "");
}

function isSequenceOrRepetition(value: string): boolean {
  if (value.length === 0) return true;
  if (new Set(value).size <= 2) return true; // «aaaaaaaaaaaa», «abababababab»
  // Um bloco curto repetido: «abcabcabcabc», «12341234…», «çãoçãoçãoção».
  const chars = [...value];
  for (let unit = 1; unit <= 4; unit++) {
    if (chars.length % unit === 0 && chars.every((ch, i) => ch === chars[i % unit])) return true;
  }
  return KEYBOARD_ROWS.some((row) => row.includes(value) || row.split("").reverse().join("").includes(value));
}

export function checkPassword(password: string, context: { readonly email?: string } = {}): PasswordProblem | null {
  const length = [...password].length;
  if (length < PASSWORD_MIN) return "too_short";
  if (length > PASSWORD_MAX) return "too_long";

  const normalized = normalizeForCheck(password);
  if (COMMON_ROOTS.has(normalized) || isSequenceOrRepetition(normalized)) return "common";
  // Raiz comum repetida («passwordpassword») ou seguida de outra raiz comum.
  for (const root of COMMON_ROOTS) {
    if (root.length >= 4 && normalized.startsWith(root) && (COMMON_ROOTS.has(normalized.slice(root.length)) || normalized.slice(root.length) === root)) {
      return "common";
    }
  }

  const local = context.email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && password.toLowerCase().includes(local)) return "contains_email";
  return null;
}

export const PASSWORD_MESSAGES: Record<PasswordProblem, string> = {
  too_short: `A palavra-passe tem de ter pelo menos ${PASSWORD_MIN} caracteres. Uma frase com várias palavras é fácil de lembrar e difícil de adivinhar.`,
  too_long: `A palavra-passe pode ter no máximo ${PASSWORD_MAX} caracteres.`,
  common: "Esta palavra-passe é demasiado comum ou previsível. Escolha outra.",
  contains_email: "A palavra-passe não pode conter o seu endereço de e-mail.",
};
