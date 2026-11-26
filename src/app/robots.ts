import type { MetadataRoute } from "next";
import { robotsRules } from "@/domain/content/seo";

// /robots.txt (ADR-029 §2.2, ADR-036): tudo permitido menos o backoffice, a API, a Área do Cliente e /dev.
export default function robots(): MetadataRoute.Robots {
  const rules = robotsRules();
  return { rules: { userAgent: "*", allow: rules.allow, disallow: [...rules.disallow] }, sitemap: rules.sitemap };
}
