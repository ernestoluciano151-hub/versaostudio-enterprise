// Relatório mensal das redes em formato de impressão (ADR-036 Fase 5): «Descarregar relatório (PDF)» abre esta
// página, que pede ao browser para a guardar em PDF. Sem biblioteca de PDF nem serviço externo; fora da moldura do
// portal para a folha sair limpa. Só para a empresa do cliente e só com gestão de redes (senão, 404).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPortalMonthlyReport } from "@/application/portal/read-portal";
import { formatDateTime } from "@/domain/portal/format";
import { parseReportMonth, recentReportMonths, reportMonthKey } from "@/domain/portal/social-report";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { clientContext } from "../../_lib/portal";
import { ReportSummary } from "../../(area)/_components/blocks";
import { PrintButton } from "./PrintButton";

export const metadata: Metadata = { title: { absolute: "Relatório das redes sociais · Versão Digital" }, robots: { index: false, follow: false } };

export default async function ReportPrintPage({ params }: { params: Promise<{ mes: string }> }) {
  const { mes } = await params;
  const { actor, clientName, deps, now } = await clientContext();
  const month = parseReportMonth(mes);
  if (!month || !recentReportMonths(now, 12).some((m) => reportMonthKey(m) === reportMonthKey(month))) notFound();
  const report = await getPortalMonthlyReport(deps, actor, now, month);
  if (!report) notFound();
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 print:max-w-none print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <a href={`/cliente/relatorios?mes=${reportMonthKey(month)}`} className="flex min-h-11 items-center text-label-ui text-on-surface-variant hover:text-primary">← Voltar aos relatórios</a>
        <PrintButton />
      </div>
      <header className="flex flex-col gap-2 border-b border-outline-variant pb-4">
        <BrandLogo variant="header" />
        <p className="label-caps text-outline">Relatório das redes sociais</p>
        <h1 className="font-display text-headline-md font-bold text-on-surface">{clientName} · {report.label}</h1>
        <p className="text-body-sm text-on-surface-variant">Preparado pela Versão Digital a {formatDateTime(now)} (hora de Luanda).</p>
      </header>
      <ReportSummary report={report} />
      <p className="text-body-sm text-on-surface-variant">
        Alcance: pessoas diferentes que viram as publicações. Interacções: gostos, comentários, partilhas e guardados. Taxa de
        interacção: interacções a dividir pelo alcance.
      </p>
    </main>
  );
}
