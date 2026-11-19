"use server";
// Server action do painel de armazenamento. Só traduz o formulário para o caso de uso; as regras
// estão em src/application/storage/admin.ts e na base (migração 004).
import { revalidatePath } from "next/cache";
import { updateStoragePolicy } from "@/application/storage/admin";
import { storageAdmin } from "@/infra/storage/container";
import { type FormState, text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";

const FIELDS = ["maxFileGb", "projectQuotaGb", "clientQuotaGb", "organizationQuotaGb", "alertGb", "partSizeMib", "multipartThresholdMib"] as const;

export async function updateStoragePolicyAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const values = Object.fromEntries(FIELDS.map((f) => [f, text(form, f, 32)])) as Record<(typeof FIELDS)[number], string>;
  const allowedExtensions = form.getAll("ext").filter((v): v is string => typeof v === "string").slice(0, 32);
  const { ip, userAgent } = await requestContext();
  const result = await updateStoragePolicy(storageAdmin(), actor, { ...values, allowedExtensions }, { ip, userAgent });
  if (!result.ok) {
    return result.code === "forbidden" ? { error: "Não tem permissão para alterar os limites." } : { error: result.message, kept: values };
  }
  revalidatePath("/admin/armazenamento");
  return { success: result.changed ? "Limites guardados. Aplicam-se ao próximo envio." : "Nada mudou." };
}
