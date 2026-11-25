// Gráficos dos painéis: uma série, em dourado, sem bibliotecas. O SVG só desenha a grelha e a linha
// (traço que não deforma com a largura); pontos, barras e textos são HTML, para ficarem nítidos e legíveis
// de 375 px ao ecrã largo. Cada marca tem o valor ao passar o rato (title) e há sempre a tabela dos
// valores, para quem não vê o gráfico.
import { compactNumber, percentOf, ticks } from "../../_lib/chart";
import { EmptyState } from "./primitives";

export interface Point {
  readonly label: string;
  readonly value: number;
}

type Format = (value: number) => string;

function YAxis({ marks, top, format }: { marks: number[]; top: number; format: Format }) {
  return (
    <div aria-hidden="true" className="relative h-40 w-12 shrink-0 text-[11px] text-on-surface-variant">
      {marks.map((m) => (
        <span key={m} className="absolute right-0 translate-y-1/2 tabular-nums" style={{ bottom: `${percentOf(m, top)}%` }}>
          {format(m)}
        </span>
      ))}
    </div>
  );
}

function Grid({ marks, top }: { marks: number[]; top: number }) {
  return (
    <>
      {marks.map((m) => {
        const y = 100 - percentOf(m, top);
        return <line key={m} x1="0" x2="100" y1={y} y2={y} className="stroke-outline-variant" strokeWidth={1} vectorEffect="non-scaling-stroke" />;
      })}
    </>
  );
}

/** Quais rótulos do eixo horizontal mostrar: no máximo `max`, o primeiro e o último sempre. */
export function visibleLabels(count: number, max = 6): Set<number> {
  if (count <= max) return new Set(Array.from({ length: count }, (_, i) => i));
  const step = Math.ceil((count - 1) / (max - 1));
  const shown = new Set<number>();
  for (let i = 0; i < count; i += step) shown.add(i);
  shown.add(count - 1);
  return shown;
}

function LinePlot({ data, format }: { data: readonly Point[]; format: Format }) {
  const marks = ticks(Math.max(...data.map((d) => d.value)));
  const top = marks[marks.length - 1]!;
  const xs = data.map((_, i) => (data.length === 1 ? 50 : (i / (data.length - 1)) * 100));
  const ys = data.map((d) => 100 - percentOf(d.value, top));
  const line = xs.map((x, i) => `${i === 0 ? "M" : "L"}${x},${ys[i]}`).join(" ");
  const area = `${line} L${xs[xs.length - 1]},100 L${xs[0]},100 Z`;
  const last = data.length - 1;
  const shown = visibleLabels(data.length);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <YAxis marks={marks} top={top} format={format} />
        <div className="relative h-40 flex-1">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
            <Grid marks={marks} top={top} />
            <path d={area} className="fill-primary" fillOpacity={0.1} />
            <path d={line} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {data.map((d, i) => (
            <span
              key={`${d.label}-${i}`}
              title={`${d.label}: ${format(d.value)}`}
              className="absolute flex size-6 -translate-x-1/2 translate-y-1/2 items-center justify-center"
              style={{ left: `${xs[i]}%`, bottom: `${100 - ys[i]!}%` }}
            >
              {i === last ? <span className="size-2.5 rounded-full bg-primary ring-2 ring-surface-low" /> : null}
            </span>
          ))}
          <span
            aria-hidden="true"
            className="absolute -translate-x-full -translate-y-full pb-2 pr-1 text-xs font-semibold text-on-surface tabular-nums"
            style={{ left: `${xs[last]}%`, top: `${ys[last]}%` }}
          >
            {format(data[last]!.value)}
          </span>
        </div>
      </div>
      <div aria-hidden="true" className="relative ml-14 h-4 text-[11px] text-on-surface-variant">
        {data.map((d, i) =>
          shown.has(i) ? (
            <span
              key={`${d.label}-${i}`}
              className={`absolute whitespace-nowrap ${i === 0 ? "" : i === last ? "-translate-x-full" : "-translate-x-1/2"}`}
              style={{ left: `${xs[i]}%` }}
            >
              {d.label}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

/** Barras horizontais: o nome à esquerda (cabe a qualquer largura), o valor em coluna à direita. */
function BarPlot({ data, format }: { data: readonly Point[]; format: Format }) {
  const marks = ticks(Math.max(...data.map((d) => d.value)));
  const top = marks[marks.length - 1]!;
  return (
    <ul className="flex flex-col gap-2">
      {data.map((d, i) => (
        <li key={`${d.label}-${i}`} className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-3 text-body-sm" title={`${d.label}: ${format(d.value)}`}>
          <span className="truncate text-on-surface-variant">{d.label}</span>
          <span aria-hidden="true" className="h-4">
            <span className="block h-full rounded-r-[4px] bg-primary" style={{ width: `${percentOf(d.value, top)}%` }} />
          </span>
          <span className="text-right font-semibold text-on-surface tabular-nums">{format(d.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Cartão com um gráfico de linha (evolução) ou de barras (comparação) e a tabela dos valores.
 * Sem dados, um estado vazio honesto em vez do gráfico.
 */
export function ChartCard(props: {
  title: string;
  description?: string;
  kind: "line" | "bar";
  data: readonly Point[];
  /** Cabeçalhos da tabela dos valores. */
  labelHeader: string;
  valueHeader: string;
  format?: Format;
  emptyText?: string;
}) {
  const { title, description, kind, data, labelHeader, valueHeader, format = compactNumber, emptyText = "Ainda não há dados para este gráfico." } = props;
  return (
    <figure className="flex min-w-0 flex-col gap-4 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4 sm:p-5">
      <figcaption className="flex flex-col gap-1">
        <span className="font-display text-headline-sm font-semibold text-on-surface">{title}</span>
        {description ? <span className="text-body-sm text-on-surface-variant">{description}</span> : null}
      </figcaption>
      {data.length === 0 ? (
        <EmptyState icon="chart" title={emptyText} />
      ) : (
        <>
          {kind === "line" ? <LinePlot data={data} format={format} /> : <BarPlot data={data} format={format} />}
          <details className="text-body-sm">
            <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">Ver os valores em tabela</summary>
            <table className="mt-2 w-full border-collapse">
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr className="border-b border-outline-variant/60 text-left text-on-surface-variant">
                  <th scope="col" className="py-1.5 font-semibold">{labelHeader}</th>
                  <th scope="col" className="py-1.5 text-right font-semibold">{valueHeader}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((d, i) => (
                  <tr key={`${d.label}-${i}`} className="border-b border-outline-variant/30 last:border-0">
                    <td className="py-1.5 text-on-surface">{d.label}</td>
                    <td className="py-1.5 text-right text-on-surface tabular-nums">{format(d.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </figure>
  );
}
