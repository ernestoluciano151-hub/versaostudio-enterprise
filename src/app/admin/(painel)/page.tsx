import { redirect } from "next/navigation";
import type { StaffRole } from "@/domain/identity/permissions";
import { panelPath } from "@/domain/panels/access";
import { requireStaff } from "../_lib/guard";

// «Início» (ADR-034, D1): cada membro vai para o painel do seu papel. O login e o 2FA continuam a terminar em
// /admin; é aqui que se escolhe o painel, com o papel resolvido no servidor (nunca do cookie).
export default async function AdminHome() {
  const { actor } = await requireStaff();
  redirect(panelPath(actor.role as StaffRole));
}
