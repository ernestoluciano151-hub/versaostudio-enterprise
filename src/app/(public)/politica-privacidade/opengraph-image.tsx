import { PRIVACY_PAGE } from "@/domain/content/pages";
import { SITE } from "@/domain/content/site";
import { OG_SIZE, ogCard } from "../_components/og-card";

// O `openGraph` da página substitui a imagem da página inicial, por isso esta página tem a sua.
export const alt = `${SITE.name} · política de privacidade`;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function PrivacyOpengraphImage() {
  return ogCard(PRIVACY_PAGE.heading, SITE.name);
}
