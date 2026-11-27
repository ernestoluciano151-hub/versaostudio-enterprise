import Link from "next/link";
import { Icon } from "./Icon";

/**
 * Faixa «A ver como» (ADR-034, Fase 3): o painel de outro membro, só de leitura. Fica no topo do conteúdo,
 * com o nome, o aviso de que não se pode agir por ele, e o caminho de volta ao próprio painel.
 */
export function SupervisionBanner(props: { name: string; roleLabel: string; ownPanelHref: string; financeHidden: boolean }) {
  const { name, roleLabel, ownPanelHref, financeHidden } = props;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-warning/50 bg-warning-container px-4 py-3 text-body-sm text-warning">
      <Icon name="eye" className="size-5 shrink-0" />
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-semibold">A ver como: {name}</span> ({roleLabel}). Só leitura: nada do que fizer aqui é feito em nome desta pessoa.
        {financeHidden ? " Os valores financeiros não aparecem." : ""}
      </p>
      <Link href={ownPanelHref} className="inline-flex min-h-11 items-center rounded-lg px-2 font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-warning">
        Voltar ao meu painel
      </Link>
    </div>
  );
}
