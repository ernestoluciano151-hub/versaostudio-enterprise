// Fotografia do site (ADR-041 D3). As larguras já vêm preparadas no R2: o browser escolhe pelo `srcset`.
import { mediaUrl, photoFallback, photoSrcSet, type PhotoMedia } from "@/domain/content/media";

export function SitePhoto(props: {
  photo: PhotoMedia;
  /** Largura que a fotografia ocupa na página, para o browser escolher a variante. */
  sizes: string;
  /** Só para a fotografia do topo da página: carrega logo e com prioridade. */
  priority?: boolean;
  base?: string;
  className?: string;
}) {
  const { photo, sizes, priority = false, base, className } = props;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- ADR-041 D3: as variantes já vêm preparadas; sem optimização em tempo real na VPS (ADR-029 §2.5)
    <img
      src={mediaUrl(photoFallback(photo).file, base)}
      srcSet={photoSrcSet(photo, base)}
      sizes={sizes}
      width={photo.width}
      height={photo.height}
      alt={photo.alt}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={priority ? "high" : undefined}
      className={`object-cover ${className ?? ""}`}
    />
  );
}
