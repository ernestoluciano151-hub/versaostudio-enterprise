// Apoio aos testes de autenticação: um «browser» com cookies, contexto de pedido e TOTP (RFC 6238).
import { createHmac } from "node:crypto";
import type { RequestContext } from "@/application/identity/ports";

export class Browser {
  private readonly cookies = new Map<string, string>();
  constructor(readonly ip: string) {}

  /** Lê os Set-Cookie de uma resposta da biblioteca, como um browser. */
  absorb = (headers: Headers): void => {
    for (const line of headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";").map((p) => p.trim());
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq);
      const value = pair!.slice(eq + 1);
      const expired = attrs.some((a) => /^max-age=0$/i.test(a) || (/^expires=/i.test(a) && new Date(a.slice(8)).getTime() < Date.now()));
      if (expired || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  };

  names(): string[] {
    return [...this.cookies.keys()];
  }

  set(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  request(): RequestContext {
    const headers = new Headers({ "x-real-ip": this.ip, "user-agent": "vitest" });
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    return { headers, ip: this.ip, userAgent: "vitest" };
  }
}

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of input.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((b) => parseInt(b, 2)));
}

export function totp(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get("secret")!;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const mac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

/** Um código de 6 dígitos bem formado que não é válido em nenhuma janela aceite (anterior, actual, seguinte). */
export function wrongCode(uri: string, at = Date.now()): string {
  const valid = new Set([-1, 0, 1].map((w) => totp(uri, at + w * 30_000)));
  let n = (Number(totp(uri, at)) + 123_457) % 1_000_000;
  while (valid.has(n.toString().padStart(6, "0"))) n = (n + 1) % 1_000_000;
  return n.toString().padStart(6, "0");
}
