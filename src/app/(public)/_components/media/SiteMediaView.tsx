// Uma peça do catálogo da média (ADR-043): fotografia ou vídeo, no mesmo espaço.
import type { MediaItem } from "@/domain/content/media";
import { SitePhoto } from "./SitePhoto";
import { SiteVideo } from "./SiteVideo";

export function SiteMediaView(props: { item: MediaItem; sizes: string; priority?: boolean; base?: string; className?: string }) {
  const { item, sizes, priority, base, className } = props;
  return item.kind === "photo"
    ? <SitePhoto photo={item} sizes={sizes} priority={priority} base={base} className={className} />
    : <SiteVideo video={item} priority={priority} base={base} className={className} />;
}
