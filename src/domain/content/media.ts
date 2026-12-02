// Fotografias e vídeos do site público (ADR-043). Os ficheiros vivem no bucket R2 `versaostudio-site`,
// servido por um subdomínio próprio. Este catálogo é a única lista do que o site mostra: as páginas só usam
// peças daqui, e publicar uma peça é um deploy (ADR-029 §2.4).
//
// Os ficheiros são preparados por `scripts/site-media/prepare.ts` e enviados pelo responsável no painel da
// Cloudflare. Nenhum token deste bucket existe no servidor nem no repositório (ADR-043 D5).
// Sem imports: o script de preparação e o verify.sh lêem este ficheiro directamente.

/** Origem da média. Tem de ser a mesma no `img-src` e no `media-src` da CSP pública do Nginx. */
export const SITE_MEDIA_ORIGIN = "https://media.versaodigitallda.com";

/** Larguras das fotografias (ADR-043 D3). */
export const PHOTO_WIDTHS = [480, 960, 1600] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];

/** Até esta largura de ecrã o vídeo é o de telemóvel (ADR-043 D4). */
export const VIDEO_MOBILE_QUERY = "(max-width: 767px)";

export const MEDIA_LIMITS = {
  photoBytes: 250_000,
  posterBytes: 150_000,
  /** Excerto que toca sozinho. */
  clipSeconds: 30,
  clipMobileBytes: 3_000_000,
  clipDesktopBytes: 12_000_000,
  /** Vídeo completo, que só abre com um toque. */
  fullBytes: 120_000_000,
  altMin: 12,
  altMax: 160,
} as const;

/** De quem é o trabalho. O de um cliente só entra com autorização escrita (P-5, CLAUDE.md). */
export type MediaOrigin = "studio" | "client-work";

export interface MediaFile {
  /** Caminho no bucket: `site/{id}/{variante}-{hash}.{ext}`. Trocar o ficheiro muda o hash e, por isso, o nome. */
  readonly file: string;
  readonly bytes: number;
}

interface MediaBase {
  /** Identificador em minúsculas, com hífenes. É também a pasta no bucket. */
  readonly id: string;
  /** Texto alternativo: o que se vê, para quem não vê. */
  readonly alt: string;
  readonly origin: MediaOrigin;
  /** Referência interna da autorização do cliente. Obrigatória em `client-work`. Nunca o nome de uma pessoa. */
  readonly authorization?: string;
  /** Dimensões do original, para a página reservar o espaço. */
  readonly width: number;
  readonly height: number;
}

export interface PhotoMedia extends MediaBase {
  readonly kind: "photo";
  /** Da mais pequena para a maior. A de 480 existe sempre; as maiores só se o original tiver essa largura. */
  readonly variants: readonly (MediaFile & { readonly width: PhotoWidth })[];
}

export interface VideoMedia extends MediaBase {
  readonly kind: "video";
  /** Duração do excerto, em segundos. */
  readonly seconds: number;
  /** `false` se o excerto não tem som: o botão de som não aparece. */
  readonly sound: boolean;
  readonly poster: MediaFile;
  readonly mobile: MediaFile;
  readonly desktop: MediaFile;
  /** Vídeo completo em 720p. Não toca sozinho. */
  readonly full?: MediaFile & { readonly seconds: number };
}

export type MediaItem = PhotoMedia | VideoMedia;

/**
 * O catálogo. Vazio até o responsável entregar os originais e as autorizações (ADR-043 §6).
 * Cada entrada é escrita por `scripts/site-media/prepare.ts`; não se escreve à mão.
 */
export const SITE_MEDIA: readonly MediaItem[] = [];

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HASH = "[0-9a-f]{8,16}";

function filePattern(id: string, variant: string, ext: "webp" | "mp4"): RegExp {
  return new RegExp(`^site/${id}/${variant}-${HASH}\\.${ext}$`);
}

/** Erros do catálogo. Vazio quer dizer que pode ser publicado. Os testes e o script de preparação usam-na. */
export function validateMedia(items: readonly MediaItem[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const files = new Set<string>();

  const checkFile = (where: string, f: MediaFile, id: string, variant: string, ext: "webp" | "mp4", maxBytes: number) => {
    if (!filePattern(id, variant, ext).test(f.file)) errors.push(`${where}: o ficheiro «${f.file}» não tem a forma site/${id}/${variant}-{hash}.${ext}`);
    if (files.has(f.file)) errors.push(`${where}: o ficheiro «${f.file}» repete-se`);
    files.add(f.file);
    if (!Number.isInteger(f.bytes) || f.bytes <= 0) errors.push(`${where}: tamanho em falta`);
    else if (f.bytes > maxBytes) errors.push(`${where}: ${f.bytes} bytes, acima do máximo de ${maxBytes}`);
  };

  for (const item of items) {
    const where = `média «${item.id}»`;
    if (!ID_PATTERN.test(item.id)) errors.push(`${where}: identificador fora do formato (minúsculas, números e hífenes)`);
    if (ids.has(item.id)) errors.push(`${where}: identificador repetido`);
    ids.add(item.id);

    const alt = item.alt.trim();
    if (alt.length < MEDIA_LIMITS.altMin || alt.length > MEDIA_LIMITS.altMax) {
      errors.push(`${where}: o texto alternativo tem de ter entre ${MEDIA_LIMITS.altMin} e ${MEDIA_LIMITS.altMax} caracteres`);
    }
    if (item.origin === "client-work" && !item.authorization?.trim()) {
      errors.push(`${where}: trabalho de cliente sem referência da autorização escrita`);
    }
    if (!Number.isInteger(item.width) || !Number.isInteger(item.height) || item.width <= 0 || item.height <= 0) {
      errors.push(`${where}: dimensões em falta`);
    }

    if (item.kind === "photo") {
      const widths = item.variants.map((v) => v.width);
      if (widths[0] !== PHOTO_WIDTHS[0]) errors.push(`${where}: falta a variante de ${PHOTO_WIDTHS[0]} píxeis`);
      if (widths.some((w, i) => !PHOTO_WIDTHS.includes(w) || (i > 0 && w <= widths[i - 1]!))) {
        errors.push(`${where}: variantes fora de ordem ou com largura não prevista`);
      }
      for (const v of item.variants) checkFile(`${where}, ${v.width} px`, v, item.id, `w${v.width}`, "webp", MEDIA_LIMITS.photoBytes);
    } else {
      if (!(item.seconds > 0) || item.seconds > MEDIA_LIMITS.clipSeconds) {
        errors.push(`${where}: o excerto tem de ter até ${MEDIA_LIMITS.clipSeconds} segundos`);
      }
      checkFile(`${where}, capa`, item.poster, item.id, "poster", "webp", MEDIA_LIMITS.posterBytes);
      checkFile(`${where}, telemóvel`, item.mobile, item.id, "mobile", "mp4", MEDIA_LIMITS.clipMobileBytes);
      checkFile(`${where}, ecrã grande`, item.desktop, item.id, "desktop", "mp4", MEDIA_LIMITS.clipDesktopBytes);
      if (item.full) {
        checkFile(`${where}, completo`, item.full, item.id, "full", "mp4", MEDIA_LIMITS.fullBytes);
        if (!(item.full.seconds > 0)) errors.push(`${where}, completo: duração em falta`);
      }
    }
  }
  return errors;
}

/** Referências a peças que não estão no catálogo. `where` diz onde a peça é usada (herói, cartão do portefólio). */
export function missingMedia(refs: readonly { readonly where: string; readonly id: string }[], items: readonly MediaItem[] = SITE_MEDIA): string[] {
  const ids = new Set(items.map((i) => i.id));
  return refs.filter((r) => !ids.has(r.id)).map((r) => `${r.where}: a peça «${r.id}» não está no catálogo da média`);
}

export function findMedia(id: string | undefined, items: readonly MediaItem[] = SITE_MEDIA): MediaItem | undefined {
  return id === undefined ? undefined : items.find((i) => i.id === id);
}

/** Endereço de um ficheiro. `base` só muda nos testes e na página de desenvolvimento. */
export function mediaUrl(file: string, base: string = SITE_MEDIA_ORIGIN): string {
  return `${base}/${file}`;
}

/** `srcset` de uma fotografia: o browser escolhe a largura pelo ecrã. */
export function photoSrcSet(photo: PhotoMedia, base: string = SITE_MEDIA_ORIGIN): string {
  return photo.variants.map((v) => `${mediaUrl(v.file, base)} ${v.width}w`).join(", ");
}

/** A variante que serve de `src` (browsers sem `srcset` e pré-visualizações): a do meio, ou a maior que houver. */
export function photoFallback(photo: PhotoMedia): MediaFile & { readonly width: PhotoWidth } {
  return photo.variants.find((v) => v.width === PHOTO_WIDTHS[1]) ?? photo.variants[photo.variants.length - 1]!;
}
