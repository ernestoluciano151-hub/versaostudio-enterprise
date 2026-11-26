// Início da Área do Cliente. Na Fase 3 só confirma a entrada; o resumo (projectos, aprovações, entregas,
// facturas) chega na Fase 5, com os dados da Fase 4.
import { greeting } from "@/domain/portal/format";
import { EmptyState } from "../_components/primitives";
import { requireClient } from "../_lib/guard";

export default async function ClientHomePage() {
  const { session, clientName } = await requireClient();
  const firstName = session.user.name.split(" ")[0] ?? session.user.name;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <p className="label-caps text-outline">{clientName}</p>
        <h1 className="font-display text-headline-md font-bold text-on-surface sm:text-headline-lg">{greeting(new Date())}, {firstName}</h1>
      </div>
      <EmptyState
        title="A sua Área do Cliente está a ser preparada"
        text="Em breve vai encontrar aqui os seus projectos, as aprovações, as entregas e as facturas. Até lá, fale com o seu gestor de conta pelo WhatsApp."
      />
    </div>
  );
}
