import type { Metadata } from "next";
import Link from "next/link";
import { listCategories } from "@/application/storage/categories";
import { categories } from "@/infra/storage/container";
import { ActionForm, KeptField } from "../../../_components/action-form";
import { Submit } from "../../../_components/submit";
import { Alert, Field, Section } from "../../../_components/ui";
import { requireStaff } from "../../../_lib/guard";
import { createCategoryAction, renameCategoryAction, toggleCategoryAction } from "../actions";

export const metadata: Metadata = { title: "Categorias de ficheiros" };

// Categorias (ST-7.2, D5). Gerir: file_category:manage. Uma categoria nunca se apaga: desactivada,
// deixa de aparecer nos envios, e os ficheiros que a têm mantêm-na.
export default async function CategoriesPage() {
  const { actor } = await requireStaff();
  const r = await listCategories(categories(), actor);
  if (!r.ok) return <Alert kind="error">Não tem permissão para gerir as categorias.</Alert>;

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/admin/ficheiros" className="text-sm text-gold-light underline underline-offset-4">← Biblioteca</Link>
        <h1 className="font-display text-3xl font-bold text-cream">Categorias</h1>
        <p className="text-sm text-on-surface-variant">Organizam a biblioteca e os envios. Desactivar uma categoria não muda os ficheiros que já a têm.</p>
      </div>

      <Section title="Nova categoria">
        <ActionForm action={createCategoryAction}>
          <KeptField label="Nome" name="name" required maxLength={80} />
          <div><Submit>Criar</Submit></div>
        </ActionForm>
      </Section>

      <Section title="Existentes">
        <ul className="flex flex-col gap-3">
          {r.categories.map((c) => (
            <li key={c.id} className={`flex flex-col gap-3 rounded-xl border p-4 ${c.isActive ? "border-gold/20" : "border-gold/10 opacity-80"}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold text-cream">{c.name}{c.isActive ? "" : " · desactivada"}</span>
                <span className="text-xs text-on-surface-variant">{c.fileCount} {c.fileCount === 1 ? "ficheiro" : "ficheiros"}</span>
              </div>
              <details>
                <summary className="min-h-11 cursor-pointer py-2 text-sm text-gold-light">Alterar</summary>
                <div className="mt-2 flex flex-col gap-3">
                  <ActionForm action={renameCategoryAction}>
                    <input type="hidden" name="categoryId" value={c.id} />
                    <Field label="Nome" name="name" defaultValue={c.name} required maxLength={80} />
                    <div><Submit variant="ghost">Guardar o nome</Submit></div>
                  </ActionForm>
                  <ActionForm action={toggleCategoryAction}>
                    <input type="hidden" name="categoryId" value={c.id} />
                    <input type="hidden" name="active" value={c.isActive ? "0" : "1"} />
                    <div><Submit variant={c.isActive ? "danger" : "primary"}>{c.isActive ? "Desactivar" : "Activar"}</Submit></div>
                  </ActionForm>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
