import type { ReactNode } from "react";

/** Título de cada página da Área do Cliente: empresa por cima, título e texto curto. */
export function PageTitle({ company, title, text, aside }: { company: string; title: string; text?: string; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="label-caps text-outline">{company}</p>
        <h1 className="font-display text-headline-md font-bold text-on-surface sm:text-headline-lg">{title}</h1>
        {text ? <p className="max-w-2xl text-body-md text-on-surface-variant">{text}</p> : null}
      </div>
      {aside}
    </div>
  );
}
