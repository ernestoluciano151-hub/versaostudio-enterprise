"use client";
// Portfólio com filtros (ADR-036, ecrã «Início» do Stitch). Sem JavaScript mostra todos os trabalhos; com
// JavaScript os botões filtram por categoria. O botão activo leva aria-pressed e o número de trabalhos é dito
// a quem usa leitor de ecrã. Um trabalho com fotografia ou vídeo no catálogo da média (ADR-041) mostra-o no cartão.
import { useState } from "react";
import type { PortfolioCategory, PortfolioItem } from "@/domain/content/home-showcase";
import { findMedia, SITE_MEDIA, type MediaItem } from "@/domain/content/media";
import { SiteMediaView } from "../media/SiteMediaView";

type Filter = "todos" | PortfolioCategory;

export function PortfolioGrid(props: {
  items: readonly PortfolioItem[];
  filters: readonly { readonly key: Filter; readonly label: string }[];
  /** O catálogo da média. Só os testes passam outro. */
  catalog?: readonly MediaItem[];
}) {
  const { items, filters, catalog = SITE_MEDIA } = props;
  const [active, setActive] = useState<Filter>("todos");
  const shown = active === "todos" ? items : items.filter((i) => i.category === active);
  const available = filters.filter((f) => f.key === "todos" || items.some((i) => i.category === f.key));

  return (
    <div className="flex flex-col gap-6">
      <div role="group" aria-label="Filtrar trabalhos" className="flex flex-wrap gap-2">
        {available.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={active === f.key}
            onClick={() => setActive(f.key)}
            className="min-h-11 rounded-full border border-gold/30 px-4 text-sm text-cream transition-colors hover:bg-gold/10 aria-pressed:border-gold aria-pressed:bg-gold aria-pressed:font-semibold aria-pressed:text-espresso"
          >
            {f.label}
          </button>
        ))}
      </div>
      <p className="sr-only" aria-live="polite">
        {shown.length === 1 ? "1 trabalho" : `${shown.length} trabalhos`}
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((item) => {
          const media = findMedia(item.media, catalog);
          return (
          <li key={item.title} className="glass flex flex-col overflow-hidden">
            {media ? (
              <SiteMediaView item={media} sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className="aspect-video w-full" />
            ) : (
              <div aria-hidden="true" className="relative aspect-video bg-gradient-to-br from-surface-high via-surface-container to-espresso">
                <span className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,rgb(246_189_92/0.25),transparent_60%)]" />
              </div>
            )}
            <div className="flex flex-1 flex-col gap-2 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="label-caps text-gold">{item.tag}</span>
                {item.example ? <span className="rounded-full bg-warning-container px-2 py-0.5 text-xs font-semibold text-warning">Exemplo</span> : null}
              </div>
              <h3 className="font-display text-xl font-bold text-cream">{item.title}</h3>
              <p className="text-on-surface-variant">{item.text}</p>
              {item.result ? <p className="mt-auto pt-2 text-sm font-semibold text-primary">{item.result}</p> : null}
            </div>
          </li>
          );
        })}
      </ul>
    </div>
  );
}
