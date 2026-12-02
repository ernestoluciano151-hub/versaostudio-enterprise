import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalMonthlyReport } from "@/application/portal/read-portal";
import { monthLabel, parseReportMonth, recentReportMonths, reportMonthKey } from "@/domain/portal/social-report";
import { PortalIcon } from "../../_components/PortalIcon";
import { PortalCard } from "../../_components/primitives";
import { clientContext } from "../../_lib/portal";
import { ReportSummary } from "../_components/blocks";
import { PageTitle } from "../_components/PageTitle";

export const metadata = { title: { absolute: "Relatórios · Área do Cliente" } };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ mes?: string | string[] }> }) {
  const { mes } = await searchParams;
  const { actor, clientName, deps, now } = await clientContext();
  const months = recentReportMonths(now, 12);
  const asked = parseReportMonth(typeof mes === "string" ? mes : undefined);
  const chosen = asked && months.some((m) => reportMonthKey(m) === reportMonthKey(asked)) ? asked : months[0]!;
  const report = await getPortalMonthlyReport(deps, actor, now, chosen);
  // Só para empresas com gestão de redes: sem ela, a página não existe.
  if (!report) notFound();
  const key = reportMonthKey(report.month);
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Relatórios" text="Os números das suas redes sociais em cada mês fechado: alcance, interacções e o que resultou em cada plataforma." />
      <nav aria-label="Meses" className="-mx-4 overflow-x-auto px-4">
        <ul className="flex gap-2">
          {months.map((m) => {
            const k = reportMonthKey(m);
            return (
              <li key={k}>
                <Link href={`/cliente/relatorios?mes=${k}`} aria-current={k === key ? "page" : undefined} className={`flex min-h-11 items-center whitespace-nowrap rounded-full px-4 text-label-ui ${k === key ? "bg-primary text-on-primary" : "bg-surface-container text-on-surface-variant hover:text-on-surface"}`}>
                  {monthLabel(m)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <PortalCard className="flex flex-col gap-5">
        <h2 className="font-display text-headline-sm font-semibold text-on-surface">{report.label}</h2>
        <ReportSummary report={report} />
        <a href={`/cliente/relatorio/${key}`} className="btn-prestige flex min-h-12 items-center justify-center gap-2 self-start px-5 text-label-ui font-semibold">
          <PortalIcon name="download" className="size-[18px]" /> Descarregar relatório (PDF)
        </a>
      </PortalCard>
    </div>
  );
}
