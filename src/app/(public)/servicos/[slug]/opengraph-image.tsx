import { SERVICES, findService } from "@/domain/content/services";
import { SITE } from "@/domain/content/site";
import { OG_SIZE, ogCard } from "../../_components/og-card";

// Uma imagem de partilha por serviço, gerada no build. O `openGraph` da página substitui a imagem da
// página inicial, por isso cada serviço tem a sua.
export const alt = `${SITE.name} · serviço`;
export const size = OG_SIZE;
export const contentType = "image/png";

export function generateStaticParams() {
  return SERVICES.map((s) => ({ slug: s.slug }));
}

export default async function ServiceOpengraphImage({ params }: { params: Promise<{ slug: string }> }) {
  const service = findService((await params).slug);
  return ogCard(service?.heading ?? SITE.name, service?.tagline ?? "");
}
