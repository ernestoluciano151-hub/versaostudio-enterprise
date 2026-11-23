import type { MetadataRoute } from "next";
import { sitemapEntries } from "@/domain/content/seo";

// /sitemap.xml (ADR-029 §2.2): as mesmas páginas que têm rota, com a data da última alteração do texto.
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries().map((e) => ({ url: e.url, lastModified: e.lastModified, priority: e.priority }));
}
