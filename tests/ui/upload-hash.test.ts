// Hashes do browser (src/app/admin/_upload/hash.ts) contra o node:crypto: tamanhos nas fronteiras
// dos blocos de 64 bytes, blocos de vários MiB e SHA-256 alimentado aos bocados de tamanhos ímpares.
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Sha256, md5, md5Base64 } from "@/app/admin/_upload/hash";

const SIZES = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000, 4096, 1_048_577];

describe("MD5 de uma parte", () => {
  it.each(SIZES)("%i bytes", (n) => {
    const data = randomBytes(n);
    expect(Buffer.from(md5(data)).toString("hex")).toBe(createHash("md5").update(data).digest("hex"));
  });
  it("vectores do RFC 1321", () => {
    const hex = (s: string) => Buffer.from(md5(new TextEncoder().encode(s))).toString("hex");
    expect(hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(hex("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(hex("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).toBe("57edf4a22be3c955ac49da2e2107b67a");
  });
  it("Content-MD5 em base64 (o formato que o servidor assina)", () => {
    const data = randomBytes(8 * 1024 * 1024 + 13);
    expect(md5Base64(data)).toBe(createHash("md5").update(data).digest("base64"));
  });
  it("uma vista no meio de um buffer maior (subarray)", () => {
    const big = randomBytes(10_000);
    const part = big.subarray(1_234, 7_777);
    expect(Buffer.from(md5(part)).toString("hex")).toBe(createHash("md5").update(part).digest("hex"));
  });
});

describe("SHA-256 por blocos", () => {
  it.each(SIZES)("%i bytes de uma vez", (n) => {
    const data = randomBytes(n);
    expect(new Sha256().update(data).hex()).toBe(createHash("sha256").update(data).digest("hex"));
  });
  it("aos bocados de tamanhos ímpares dá o mesmo que de uma vez", () => {
    const data = randomBytes(3 * 1024 * 1024 + 7);
    const sha = new Sha256();
    for (let offset = 0, step = 1; offset < data.length; offset += step, step = (step * 7 + 13) % 100_003 + 1) sha.update(data.subarray(offset, offset + step));
    expect(sha.hex()).toBe(createHash("sha256").update(data).digest("hex"));
  });
  it("vector do FIPS 180-4 e uso único", () => {
    const sha = new Sha256().update(new TextEncoder().encode("abc"));
    expect(sha.hex()).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(() => sha.hex()).toThrow();
  });
});
