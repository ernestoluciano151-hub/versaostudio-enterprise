// Média do site público (ADR-043): o catálogo e as suas regras, que vídeo toca, a CSP do Nginx, o que o
// verify.sh lê, o script de preparação e o HTML dos componentes. O comportamento no browser (arranque ao entrar
// no ecrã, pausa, som) está em e2e/site-media.spec.ts.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PortfolioGrid } from "@/app/(public)/_components/home/PortfolioGrid";
import { SitePhoto } from "@/app/(public)/_components/media/SitePhoto";
import { SiteVideo } from "@/app/(public)/_components/media/SiteVideo";
import { HOME } from "@/domain/content/home";
import { PORTFOLIO, PORTFOLIO_FILTERS } from "@/domain/content/home-showcase";
import {
  MEDIA_LIMITS, PHOTO_WIDTHS, SITE_MEDIA, SITE_MEDIA_ORIGIN, VIDEO_MOBILE_QUERY, findMedia, mediaUrl, missingMedia, photoFallback, photoSrcSet,
  validateMedia, type MediaItem, type PhotoMedia, type VideoMedia,
} from "@/domain/content/media";
import { VIDEO_VISIBLE_RATIO, autoplayAllowed, pickPlaying, type VideoView } from "@/domain/content/media-playback";
import { PRIVACY_PAGE } from "@/domain/content/pages";
import { PRIVACY_UPDATED, PRIVACY_VERSION } from "@/domain/content/quote";
import { LIMITS, catalogEntry, hashedName, parseArgs, photoArgs, photoWidthsFor, posterArgs, videoArgs, type Entry } from "../../scripts/site-media/prepare";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const PHOTO: PhotoMedia = {
  kind: "photo", id: "estudio-luanda", alt: "O estúdio da Versão Digital, com as luzes montadas", origin: "studio", width: 2400, height: 1600,
  variants: [
    { width: 480, file: "site/estudio-luanda/w480-0123456789ab.webp", bytes: 40_000 },
    { width: 960, file: "site/estudio-luanda/w960-123456789abc.webp", bytes: 110_000 },
    { width: 1600, file: "site/estudio-luanda/w1600-23456789abcd.webp", bytes: 240_000 },
  ],
};
const VIDEO: VideoMedia = {
  kind: "video", id: "filme-institucional", alt: "Excerto de um filme institucional, com imagens aéreas", origin: "client-work", authorization: "AUT-2026-014",
  width: 1920, height: 1080, seconds: 24, sound: true,
  poster: { file: "site/filme-institucional/poster-3456789abcde.webp", bytes: 60_000 },
  mobile: { file: "site/filme-institucional/mobile-456789abcdef.mp4", bytes: 2_100_000 },
  desktop: { file: "site/filme-institucional/desktop-56789abcdef0.mp4", bytes: 9_000_000 },
  full: { file: "site/filme-institucional/full-6789abcdef01.mp4", bytes: 45_000_000, seconds: 180 },
};
const errorsOf = (...items: MediaItem[]) => validateMedia(items).join(" | ");

describe("catálogo da média: regras (ADR-043 D2 a D4)", () => {
  it("uma fotografia e um vídeo bem formados passam", () => {
    expect(validateMedia([PHOTO, VIDEO])).toEqual([]);
  });

  it("trabalho de cliente sem a referência da autorização escrita é recusado; do estúdio não precisa", () => {
    expect(errorsOf({ ...VIDEO, authorization: undefined })).toContain("sem referência da autorização");
    expect(errorsOf({ ...VIDEO, authorization: "  " })).toContain("sem referência da autorização");
    expect(validateMedia([{ ...VIDEO, origin: "studio", authorization: undefined }])).toEqual([]);
  });

  it("texto alternativo obrigatório, entre 12 e 160 caracteres", () => {
    for (const alt of ["", "foto", "x".repeat(MEDIA_LIMITS.altMax + 1)]) expect(errorsOf({ ...PHOTO, alt }), alt).toContain("texto alternativo");
    expect(validateMedia([{ ...PHOTO, alt: "x".repeat(MEDIA_LIMITS.altMax) }])).toEqual([]);
  });

  it("identificador em minúsculas com hífenes, sem repetições", () => {
    for (const id of ["Estudio", "estudio_luanda", "-estudio", "estudio luanda", ""]) expect(errorsOf({ ...PHOTO, id }), id).toContain("identificador fora do formato");
    expect(errorsOf(PHOTO, PHOTO)).toContain("identificador repetido");
  });

  it("fotografia: a variante de 480 existe sempre, por ordem, e cada uma cabe em 250 KB", () => {
    expect(errorsOf({ ...PHOTO, variants: PHOTO.variants.slice(1) })).toContain("falta a variante de 480");
    expect(errorsOf({ ...PHOTO, variants: [PHOTO.variants[0]!, PHOTO.variants[2]!, PHOTO.variants[1]!] })).toContain("fora de ordem");
    expect(validateMedia([{ ...PHOTO, variants: PHOTO.variants.slice(0, 1) }])).toEqual([]);
    expect(errorsOf({ ...PHOTO, variants: [{ ...PHOTO.variants[0]!, bytes: MEDIA_LIMITS.photoBytes + 1 }] })).toContain("acima do máximo");
    expect(errorsOf({ ...PHOTO, width: 0 })).toContain("dimensões em falta");
  });

  it("vídeo: excerto até 30 segundos, 3 MB no telemóvel, 12 MB no ecrã grande, capa até 150 KB", () => {
    expect(MEDIA_LIMITS).toMatchObject({ clipSeconds: 30, clipMobileBytes: 3_000_000, clipDesktopBytes: 12_000_000, posterBytes: 150_000, photoBytes: 250_000 });
    expect(errorsOf({ ...VIDEO, seconds: 30.5 })).toContain("até 30 segundos");
    expect(errorsOf({ ...VIDEO, seconds: 0 })).toContain("até 30 segundos");
    expect(validateMedia([{ ...VIDEO, seconds: 30 }])).toEqual([]);
    expect(errorsOf({ ...VIDEO, mobile: { ...VIDEO.mobile, bytes: 3_000_001 } })).toContain("telemóvel: 3000001 bytes, acima do máximo");
    expect(errorsOf({ ...VIDEO, desktop: { ...VIDEO.desktop, bytes: 12_000_001 } })).toContain("ecrã grande: 12000001 bytes, acima do máximo");
    expect(errorsOf({ ...VIDEO, poster: { ...VIDEO.poster, bytes: 150_001 } })).toContain("capa: 150001 bytes, acima do máximo");
    expect(errorsOf({ ...VIDEO, full: { ...VIDEO.full!, seconds: 0 } })).toContain("completo: duração em falta");
    expect(validateMedia([{ ...VIDEO, full: undefined }])).toEqual([]);
  });

  it("os ficheiros têm a forma site/{id}/{variante}-{hash}.{ext}, na pasta da própria peça, sem repetições", () => {
    for (const file of [
      "site/outra-peca/mobile-456789abcdef.mp4", "site/filme-institucional/mobile.mp4", "site/filme-institucional/mobile-456789abcdef.webm",
      "site/filme-institucional/desktop-456789abcdef.mp4", "https://evil.example/site/filme-institucional/mobile-456789abcdef.mp4",
      "site/filme-institucional/mobile-456789abcdef.mp4?x=1", "site/filme-institucional/../x/mobile-456789abcdef.mp4",
    ]) expect(errorsOf({ ...VIDEO, mobile: { file, bytes: 1000 } }), file).toContain("não tem a forma");
    expect(errorsOf(PHOTO, { ...PHOTO, id: "outra" })).toContain("repete-se");
  });
});

describe("catálogo real e onde é usado", () => {
  it("o catálogo publicado é válido", () => {
    expect(validateMedia(SITE_MEDIA)).toEqual([]);
  });

  it("o herói e o portefólio só apontam para peças que existem", () => {
    const refs = [
      ...(HOME.heroMedia ? [{ where: "herói da página inicial", id: HOME.heroMedia }] : []),
      ...PORTFOLIO.flatMap((p) => (p.media ? [{ where: `portefólio «${p.title}»`, id: p.media }] : [])),
    ];
    expect(missingMedia(refs)).toEqual([]);
    expect(missingMedia([{ where: "herói", id: "nao-existe" }], [PHOTO])).toEqual(["herói: a peça «nao-existe» não está no catálogo da média"]);
    expect(missingMedia([{ where: "herói", id: PHOTO.id }], [PHOTO])).toEqual([]);
  });

  it("endereços, srcset e a variante de recurso", () => {
    expect(SITE_MEDIA_ORIGIN).toBe("https://media.versaodigitallda.com");
    expect(mediaUrl(PHOTO.variants[0]!.file)).toBe("https://media.versaodigitallda.com/site/estudio-luanda/w480-0123456789ab.webp");
    expect(photoSrcSet(PHOTO, "/x")).toBe("/x/site/estudio-luanda/w480-0123456789ab.webp 480w, /x/site/estudio-luanda/w960-123456789abc.webp 960w, /x/site/estudio-luanda/w1600-23456789abcd.webp 1600w");
    expect(photoFallback(PHOTO).width).toBe(960);
    expect(photoFallback({ ...PHOTO, variants: PHOTO.variants.slice(0, 1) }).width).toBe(480);
    expect(findMedia("estudio-luanda", [PHOTO, VIDEO])).toBe(PHOTO);
    expect(findMedia("outra", [PHOTO])).toBeUndefined();
    expect(findMedia(undefined, [PHOTO])).toBeUndefined();
  });

  it("a página inicial usa a peça do herói com prioridade, e o portefólio a de cada trabalho", () => {
    const home = read("src/app/(public)/page.tsx");
    expect(home).toContain("const heroMedia = findMedia(HOME.heroMedia);");
    expect(home).toMatch(/<SiteMediaView item=\{heroMedia\} priority /);
    const item = { ...PORTFOLIO[0]!, media: VIDEO.id };
    const withMedia = renderToStaticMarkup(createElement(PortfolioGrid, { items: [item], filters: PORTFOLIO_FILTERS, catalog: [VIDEO] }));
    expect(withMedia).toContain(`data-site-video="${VIDEO.id}"`);
    const without = renderToStaticMarkup(createElement(PortfolioGrid, { items: [item], filters: PORTFOLIO_FILTERS, catalog: [] }));
    expect(without).not.toContain("data-site-video");
  });
});

describe("que vídeo toca (ADR-043 D6)", () => {
  const view = (key: string, ratio: number, extra: Partial<VideoView> = {}): VideoView => ({ key, ratio, auto: true, userPaused: false, ...extra });

  it("só toca com pelo menos metade visível", () => {
    expect(VIDEO_VISIBLE_RATIO).toBe(0.5);
    expect(pickPlaying([view("a", 0.49)], null)).toBeNull();
    expect(pickPlaying([view("a", 0.2)], null)).toBeNull();
    expect(pickPlaying([view("a", 0.5)], null)).toBe("a");
    expect(pickPlaying([], null)).toBeNull();
  });

  it("um de cada vez: o que ocupa mais ecrã; em empate, o primeiro", () => {
    expect(pickPlaying([view("a", 0.6), view("b", 0.9)], null)).toBe("b");
    expect(pickPlaying([view("a", 1), view("b", 1)], null)).toBe("a");
  });

  it("o que a pessoa escolheu ganha enquanto estiver visível", () => {
    expect(pickPlaying([view("a", 0.6), view("b", 0.9)], "a")).toBe("a");
    expect(pickPlaying([view("a", 0.3), view("b", 0.9)], "a")).toBe("b");
  });

  it("um vídeo pausado pela pessoa não volta a tocar sozinho, nem dá a vez a outro", () => {
    expect(pickPlaying([view("a", 1, { userPaused: true })], null)).toBeNull();
    expect(pickPlaying([view("a", 1, { userPaused: true }), view("b", 0.6)], null)).toBeNull();
  });

  it("um vídeo que não pode arrancar sozinho só toca se a pessoa o escolher", () => {
    expect(pickPlaying([view("a", 1, { auto: false })], null)).toBeNull();
    expect(pickPlaying([view("a", 1, { auto: false })], "a")).toBe("a");
  });

  it("não arranca sozinho com «reduzir animações» nem com poupança de dados", () => {
    expect(autoplayAllowed({ reducedMotion: false, saveData: false })).toBe(true);
    expect(autoplayAllowed({ reducedMotion: true, saveData: false })).toBe(false);
    expect(autoplayAllowed({ reducedMotion: false, saveData: true })).toBe(false);
  });
});

describe("HTML dos componentes", () => {
  it("fotografia: srcset com as três larguras, sizes, dimensões, texto alternativo e carregamento adiado", () => {
    const html = renderToStaticMarkup(createElement(SitePhoto, { photo: PHOTO, sizes: "(min-width: 768px) 50vw, 100vw" }));
    expect(html).toContain(`src="${SITE_MEDIA_ORIGIN}/site/estudio-luanda/w960-123456789abc.webp"`);
    expect(html).toContain("w480-0123456789ab.webp 480w");
    expect(html).toContain("w1600-23456789abcd.webp 1600w");
    expect(html).toContain('sizes="(min-width: 768px) 50vw, 100vw"');
    expect(html).toContain('width="2400"');
    expect(html).toContain('height="1600"');
    expect(html).toContain(`alt="${PHOTO.alt}"`);
    expect(html).toContain('loading="lazy"');
    expect(html).not.toMatch(/fetchpriority/i);
  });

  it("fotografia do topo: carrega logo e com prioridade", () => {
    const html = renderToStaticMarkup(createElement(SitePhoto, { photo: PHOTO, sizes: "100vw", priority: true }));
    expect(html).toContain('loading="eager"');
    expect(html).toMatch(/fetchpriority="high"/i);
  });

  it("vídeo: sem som, em linha, em repetição, sem descarregar nada à partida e sem o atributo autoplay", () => {
    const html = renderToStaticMarkup(createElement(SiteVideo, { video: VIDEO }));
    const tag = /<video[^>]*>/.exec(html)?.[0] ?? "";
    expect(tag).toContain('preload="none"');
    expect(tag).toMatch(/\bmuted\b/);
    expect(tag).toMatch(/\bplaysinline\b/i);
    expect(tag).toMatch(/\bloop\b/);
    expect(tag).not.toMatch(/\bautoplay\b/i);
    expect(tag).not.toMatch(/\bcontrols\b/);
    expect(tag).not.toMatch(/\bsrc=/);
    expect(tag).toContain(`aria-label="${VIDEO.alt}"`);
    // Sem o vídeo completo no HTML: só entra com o toque.
    expect(html).not.toContain(VIDEO.full!.file);
  });

  it("vídeo: a versão de telemóvel vem primeiro, com a regra de ecrã; a grande é o recurso", () => {
    const html = renderToStaticMarkup(createElement(SiteVideo, { video: VIDEO }));
    const sources = [...html.matchAll(/<source[^>]*>/g)].map((m) => m[0]);
    expect(sources).toHaveLength(2);
    expect(VIDEO_MOBILE_QUERY).toBe("(max-width: 767px)");
    expect(sources[0]).toContain(`src="${SITE_MEDIA_ORIGIN}/${VIDEO.mobile.file}"`);
    expect(sources[0]).toContain('media="(max-width: 767px)"');
    expect(sources[1]).toContain(`src="${SITE_MEDIA_ORIGIN}/${VIDEO.desktop.file}"`);
    expect(sources[1]).not.toContain("media=");
  });

  it("vídeo: capa adiada e decorativa, botões com nome, som e vídeo completo só quando existem", () => {
    const html = renderToStaticMarkup(createElement(SiteVideo, { video: VIDEO }));
    const poster = /<img[^>]*>/.exec(html)?.[0] ?? "";
    expect(poster).toContain(VIDEO.poster.file);
    expect(poster).toContain('alt=""');
    expect(poster).toContain('loading="lazy"');
    expect(html).toContain(`aria-label="Reproduzir o vídeo: ${VIDEO.alt}"`);
    expect(html).toContain('aria-label="Ligar o som"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Ver o vídeo completo");
    const silent = renderToStaticMarkup(createElement(SiteVideo, { video: { ...VIDEO, sound: false, full: undefined } }));
    expect(silent).not.toContain("Ligar o som");
    expect(silent).not.toContain("Ver o vídeo completo");
    const top = renderToStaticMarkup(createElement(SiteVideo, { video: VIDEO, priority: true }));
    expect(/<img[^>]*>/.exec(top)?.[0]).toContain('loading="eager"');
  });
});

describe("CSP do template do Nginx (ADR-043 D7)", () => {
  const template = read("deploy/nginx/templates/default.conf.template");
  const map = /map \$uri \$content_security_policy \{([\s\S]*?)\n\}/.exec(template)?.[1] ?? "";
  const policy = (key: string) => {
    const line = map.split("\n").find((l) => l.trim().startsWith(`${key} `));
    return new Map((/"([^"]*)"/.exec(line ?? "")?.[1] ?? "").split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k!, v]));
  };

  it("o site público aceita imagens e vídeos do subdomínio da média, e só aí", () => {
    const site = policy("default");
    expect(site.get("img-src")).toEqual(["'self'", "data:", "blob:", SITE_MEDIA_ORIGIN]);
    expect(site.get("media-src")).toEqual(["'self'", SITE_MEDIA_ORIGIN]);
    for (const [name, values] of site) {
      if (name !== "img-src" && name !== "media-src") expect(values, name).not.toContain(SITE_MEDIA_ORIGIN);
    }
  });

  it("o backoffice e a API ficam como estavam", () => {
    const admin = policy("~^/(admin|api)(/|$)");
    expect(admin.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
    expect(admin.get("media-src")).toEqual(["'self'"]);
    expect([...admin.values()].flat()).not.toContain(SITE_MEDIA_ORIGIN);
  });
});

describe("o que o verify.sh lê do catálogo", () => {
  const verify = read("deploy/checks/verify.sh");
  const source = read("src/domain/content/media.ts");

  it("a origem está numa linha que o verify.sh sabe ler", () => {
    expect(verify).toContain(String.raw`sed -nE 's/^export const SITE_MEDIA_ORIGIN = "(https:\/\/[a-z0-9.-]+)";$/\1/p' src/domain/content/media.ts`);
    expect(/^export const SITE_MEDIA_ORIGIN = "(https:\/\/[a-z0-9.-]+)";$/m.exec(source)?.[1]).toBe(SITE_MEDIA_ORIGIN);
  });

  it("a expressão do verify.sh apanha todos os ficheiros de um catálogo válido", () => {
    expect(verify).toContain(String.raw`grep -oE '"site/[a-z0-9-]+/[a-z0-9]+-[0-9a-f]{8,16}\.(webp|mp4)"' src/domain/content/media.ts`);
    const pattern = /^"site\/[a-z0-9-]+\/[a-z0-9]+-[0-9a-f]{8,16}\.(webp|mp4)"$/;
    const files = (items: readonly MediaItem[]) => items.flatMap((i) => (i.kind === "photo" ? i.variants : [i.poster, i.mobile, i.desktop, ...(i.full ? [i.full] : [])]).map((f) => f.file));
    for (const file of files([PHOTO, VIDEO, ...SITE_MEDIA])) expect(JSON.stringify(file), file).toMatch(pattern);
  });

  it("prova a CSP do site e do backoffice, o tipo, os pedidos parciais e a validade de cada ficheiro", () => {
    for (const check of ["CSP do site: imagens da média", "CSP do site: vídeos da média", "CSP do backoffice: sem a média", "ficheiros com 206 e o tipo certo", "validade de pelo menos um dia", "a raiz do bucket não lista nada"]) {
      expect(verify, check).toContain(check);
    }
  });
});

describe("script de preparação (scripts/site-media/prepare.ts)", () => {
  it("usa os mesmos limites do domínio", () => {
    expect(LIMITS.photoWidths).toEqual([...PHOTO_WIDTHS]);
    for (const key of ["photoBytes", "posterBytes", "clipSeconds", "clipMobileBytes", "clipDesktopBytes", "fullBytes"] as const) {
      expect(LIMITS[key], key).toBe(MEDIA_LIMITS[key]);
    }
  });

  it("argumentos: trabalho de cliente exige a autorização; identificador e origem validados", () => {
    const base = ["--id", "filme", "--alt", "Um filme institucional", "--out", "/tmp/x", "a.mp4"];
    expect(parseArgs([...base, "--origin", "studio"])).toMatchObject({ id: "filme", origin: "studio", start: 0, full: false, input: "a.mp4" });
    expect(parseArgs([...base, "--origin", "client-work", "--authorization", "AUT-1", "--full", "--start", "12"])).toMatchObject({ authorization: "AUT-1", full: true, start: 12 });
    expect(() => parseArgs([...base, "--origin", "client-work"])).toThrow(/autorização/);
    expect(() => parseArgs([...base, "--origin", "outra"])).toThrow(/--origin/);
    expect(() => parseArgs(["--id", "Filme", "--alt", "x", "--origin", "studio", "--out", "/tmp/x", "a.mp4"])).toThrow(/--id/);
    expect(() => parseArgs(base.slice(0, -1).concat("--origin", "studio"))).toThrow(/ficheiro/);
    expect(() => parseArgs([...base, "--origin", "studio", "--start", "-1"])).toThrow(/--start/);
  });

  it("fotografias: nunca aumenta o original e recusa abaixo de 480 píxeis", () => {
    expect(photoWidthsFor(2400)).toEqual([480, 960, 1600]);
    expect(photoWidthsFor(1200)).toEqual([480, 960]);
    expect(photoWidthsFor(480)).toEqual([480]);
    expect(() => photoWidthsFor(479)).toThrow(/mínimo/);
  });

  it("todos os ficheiros saem sem metadados (EXIF, GPS)", () => {
    for (const args of [photoArgs("a.jpg", 480, 80, "o.webp"), posterArgs("a.mp4", 1, 80, "o.webp"), videoArgs("a.mp4", "mobile", { start: 0, seconds: 30 }, true, "o.mp4")]) {
      expect(args.join(" ")).toContain("-map_metadata -1");
    }
  });

  it("vídeo: H.264 e AAC num MP4 de arranque rápido, sem aumentar o original; sem som quando a origem não tem", () => {
    const mobile = videoArgs("a.mp4", "mobile", { start: 2, seconds: 30 }, true, "o.mp4").join(" ");
    expect(mobile).toContain("-ss 2 -i a.mp4 -t 30");
    expect(mobile).toContain("-c:v libx264");
    expect(mobile).toContain("-pix_fmt yuv420p");
    expect(mobile).toContain("-movflags +faststart");
    expect(mobile).toContain("min(480,iw)");
    expect(mobile).toContain("-maxrate 640k");
    expect(mobile).toContain("-c:a aac");
    const desktop = videoArgs("a.mp4", "desktop", { start: 0, seconds: 30 }, false, "o.mp4").join(" ");
    expect(desktop).toContain("min(1080,iw)");
    expect(desktop).toContain("-maxrate 3000k");
    expect(desktop).toContain("-an");
    expect(desktop).not.toContain("aac");
    const full = videoArgs("a.mp4", "full", { start: 0 }, true, "o.mp4").join(" ");
    expect(full).toContain("min(720,iw)");
    expect(full).not.toContain(" -t ");
  });

  it("o nome final leva a variante e o hash do conteúdo, e a entrada gerada passa na validação do catálogo", () => {
    expect(hashedName("w480", "0123456789abcdef0123", "webp")).toBe("w480-0123456789ab.webp");
    const entries: Entry[] = [
      { ...PHOTO, variants: PHOTO.variants.map((v) => ({ ...v })) },
      { ...VIDEO, authorization: VIDEO.authorization!, full: { ...VIDEO.full! } },
    ];
    for (const entry of entries) {
      const text = catalogEntry(entry);
      // A entrada é um literal de objecto: lê-se como JSON depois de pôr aspas nas chaves e tirar as vírgulas finais.
      const json = text.trim().replace(/,$/, "").replace(/([{,]\s*)([a-z]+):/gi, '$1"$2":').replace(/,(\s*[}\]])/g, "$1");
      const parsed = JSON.parse(json) as MediaItem;
      expect(validateMedia([parsed])).toEqual([]);
      expect(parsed).toEqual(entry);
    }
  });
});

describe("política de privacidade (ADR-043 D7)", () => {
  it("diz que as fotografias e os vídeos são servidos pela Cloudflare, numa versão nova", () => {
    expect(PRIVACY_VERSION >= "2026-12-01").toBe(true); // revisões seguintes: P-21 (client-privacy.test.ts)
    expect(PRIVACY_UPDATED >= "2026-12-01").toBe(true);
    expect(PRIVACY_PAGE.version).toBe(PRIVACY_VERSION);
    const text = JSON.stringify(PRIVACY_PAGE);
    expect(text).toContain("As fotografias e os vídeos do site são servidos pela Cloudflare.");
    expect(text).toContain("Não usamos cookies para isso.");
  });
});
