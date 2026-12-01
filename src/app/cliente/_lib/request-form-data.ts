import "server-only";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { luandaDateKey, REQUEST_DESIRED_MAX_DAYS } from "@/domain/portal/service-request";
import type { PortalProject } from "@/application/portal/dto";

/** O que o formulário «Novo pedido de serviço» precisa: os 6 serviços, os projectos activos e as datas limite. */
export function requestFormProps(projects: readonly PortalProject[], now: Date) {
  return {
    services: CORE_SERVICES.map((s) => ({ key: s.key, name: s.name })),
    projects: projects.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })),
    minDate: luandaDateKey(now),
    maxDate: luandaDateKey(new Date(now.getTime() + REQUEST_DESIRED_MAX_DAYS * 86_400_000)),
  };
}
