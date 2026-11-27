// Painéis de produção (ADR-035, Fase 6): a folha de produção, as sessões de fotografia e as captações de vídeo, a fila
// de edição com versões e comentários, as requisições de equipamento, os projectos em produção (com o orçamento só
// para quem tem `production:budget`) e o registo de horas. Componentes de servidor; os formulários são server
// actions e funcionam sem JavaScript. Quem pode cada acção decide-o o caso de uso: aqui só não se mostra o
// formulário a quem não o pode usar.
import type { ReactNode } from "react";
import type {
  EditJobRow, EquipmentRequestRow, Option, Person, ProductionProjectRow, ShootFileRow, ShootForm, ShootRow,
} from "@/application/panels/production";
import type { TimeEntryRow } from "@/application/panels/work";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import {
  EDIT_STATUS_LABEL, EQUIPMENT_REQUEST_LABEL, LIST_LIMITS, PRODUCTION_LIMITS, SHOOT_KIND_LABEL, type EditStatus, type EquipmentRequestStatus,
  type ListItem, type ShootStatus, budgetUse, editIsOpen, editTransitions, formatTimecode, listProgress, nextShootStatus, shootIsOpen,
  shootStatusLabel, toLuandaLocal,
} from "@/domain/panels/production";
import { PROJECT_STATUS_LABEL, stageStep } from "@/domain/panels/flow";
import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TIME_LIMITS, formatDuration } from "@/domain/panels/work";
import type { FormState } from "../../_lib/form";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { ROLE_LABELS } from "../ui";
import { Icon } from "./Icon";
import { control, dueLabel, smallButton } from "./member";
import { DataTable, EmptyState, PanelCard, ProgressBar, StatusPill, type Tone } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

export interface ShootActions {
  readonly advance: Action;
  readonly toggleItem: Action;
  readonly attachFile: Action;
  readonly favorite: Action;
  readonly note: Action;
  readonly sendToEdit: Action;
}

export interface EditActions {
  readonly advance: Action;
  readonly version: Action;
  readonly comment: Action;
  readonly resolve: Action;
  readonly sendApproved: Action;
}

const LUANDA = "Africa/Luanda";
const dayTime = (d: Date) => new Intl.DateTimeFormat("pt-AO", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: LUANDA }).format(d);
const hourOnly = (d: Date) => new Intl.DateTimeFormat("pt-AO", { hour: "2-digit", minute: "2-digit", timeZone: LUANDA }).format(d);
const shortDate = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: LUANDA }).format(d);
const sizeLabel = (bytes: bigint) => (bytes >= 1_048_576n ? `${(Number(bytes) / 1_048_576).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(Number(bytes) / 1024))} KB`);
const fieldLabel = "flex flex-col gap-1 text-body-sm text-on-surface-variant";
/** Campo escondido com a vista actual: depois de uma acção que muda a página, volta-se ao mesmo separador. */
const Back = ({ vista }: { vista: string }) => <input type="hidden" name="vista" value={vista} />;

function shootTone(status: ShootStatus): Tone {
  if (status === "CANCELLED") return "danger";
  if (status === "DELIVERED" || status === "SENT_TO_EDIT") return "success";
  if (status === "SCHEDULED") return "neutral";
  return "accent";
}

const EDIT_TONE: Record<EditStatus, Tone> = {
  NOT_STARTED: "neutral", EDITING: "accent", INTERNAL_REVIEW: "warning", CLIENT_REVIEW: "warning", APPROVED: "success", CANCELLED: "danger",
};
const REQUEST_TONE: Record<EquipmentRequestStatus, Tone> = { PENDING: "warning", APPROVED: "success", REJECTED: "danger", CANCELLED: "neutral" };

/** O texto do botão para o passo seguinte de cada tipo. */
const ADVANCE_LABEL: Partial<Record<ShootStatus, string>> = {
  CAPTURED: "Marcar como captada", SELECTED: "Marcar como seleccionada", RETOUCHED: "Marcar como retocada", DELIVERED: "Marcar como entregue",
  BACKED_UP: "Marcar backup feito",
};

// ── Projectos em produção ─────────────────────────────────────────────────────────────────────

export function ProductionProjects(props: {
  projects: readonly ProductionProjectRow[]; canSeeBudget: boolean; now: Date; setBudget?: Action | undefined; moveStage?: Action | undefined; vista: string;
}) {
  const { projects, canSeeBudget, now, setBudget, moveStage, vista } = props;
  return (
    <PanelCard
      title="Projectos em produção"
      description={`${canSeeBudget
        ? "Fase, prazo, quem está a trabalhar e o orçamento de produção face às despesas aprovadas do projecto."
        : "Fase, prazo e quem está a trabalhar em cada projecto."}${moveStage ? " A fase muda um passo de cada vez; enviar uma sessão para edição passa o projecto a Edição sozinho." : ""}`}
    >
      <DataTable
        caption="Projectos em produção"
        rows={projects}
        rowKey={(p) => p.id}
        empty={<EmptyState icon="package" title="Nenhum projecto em produção" description="Os projectos do briefing à revisão do cliente aparecem aqui." />}
        columns={[
          { key: "name", header: "Projecto", primary: true, cell: (p) => <span className="flex flex-col"><span>{p.code} · {p.name}</span>{p.client ? <span className="text-xs text-on-surface-variant">{p.client}</span> : null}</span> },
          { key: "stage", header: "Fase", cell: (p) => (moveStage ? <StageCell row={p} action={moveStage} vista={vista} /> : <StatusPill tone="accent">{stageLabel(p.status)}</StatusPill>) },
          { key: "due", header: "Prazo", cell: (p) => (p.targetDate ? dueLabel(p.targetDate, now) : "—") },
          { key: "people", header: "Responsáveis", cell: (p) => (p.people.length ? p.people.join(", ") : "—") },
          { key: "work", header: "Em curso", align: "right", cell: (p) => `${p.openShoots} sess. · ${p.openEdits} ed.` },
          ...(canSeeBudget ? [{ key: "budget", header: "Orçamento", cell: (p: ProductionProjectRow) => <BudgetCell row={p} /> }] : []),
        ]}
      />
      {setBudget && projects.length > 0 ? <BudgetForm action={setBudget} projects={projects} vista={vista} /> : null}
    </PanelCard>
  );
}

const stageLabel = (status: string) => PROJECT_STATUS_LABEL[status as keyof typeof PROJECT_STATUS_LABEL] ?? status;

/** A fase e os botões «← anterior» e «seguinte →» (ADR-037 F3): um passo de cada vez, como a base exige. */
function StageCell({ row, action, vista }: { row: ProductionProjectRow; action: Action; vista: string }) {
  const back = stageStep(row.status, "back");
  const next = stageStep(row.status, "next");
  const step = (direction: "back" | "next", to: string) => (
    <ActionForm action={action}>
      <Back vista={vista} />
      <input type="hidden" name="projectId" value={row.id} />
      <input type="hidden" name="direction" value={direction} />
      <button type="submit" className={`${smallButton} min-h-9 px-3 text-xs`} aria-label={`${row.code}: ${direction === "next" ? "avançar para" : "voltar a"} ${stageLabel(to)}`}>
        {direction === "next" ? `${stageLabel(to)} →` : `← ${stageLabel(to)}`}
      </button>
    </ActionForm>
  );
  return (
    <span className="flex flex-wrap items-center gap-2">
      <StatusPill tone="accent">{stageLabel(row.status)}</StatusPill>
      {back ? step("back", back) : null}
      {next ? step("next", next) : null}
    </span>
  );
}

function BudgetCell({ row }: { row: ProductionProjectRow }) {
  const b = row.budget;
  if (!b) return <>—</>;
  const spent = formatMinor(b.spentMinor, b.currency);
  if (b.budgetMinor === null) return <span className="text-on-surface-variant">Sem orçamento · gasto {spent}</span>;
  const use = budgetUse(b.budgetMinor, b.spentMinor);
  return (
    <span className="flex min-w-40 flex-col gap-1">
      <span className="text-xs text-on-surface-variant">{spent} de {formatMinor(b.budgetMinor, b.currency)}{use.over ? " · acima do orçamento" : ""}</span>
      {use.pct !== null ? <ProgressBar label={`Gasto de ${row.code}`} value={use.pct} tone={use.over ? "danger" : use.pct >= 80 ? "warning" : "success"} /> : null}
    </span>
  );
}

/** Só quem tem `production:budget` e `finance:amounts` (titular, financeiro). Vazio tira o orçamento. */
function BudgetForm({ action, projects, vista }: { action: Action; projects: readonly ProductionProjectRow[]; vista: string }) {
  return (
    <details className="rounded-xl border border-outline-variant/60 open:p-4">
      <summary className={`${smallButton} cursor-pointer list-none`}><Icon name="wallet" className="size-4" /> Definir orçamento de produção</summary>
      <ActionForm action={action} className="mt-3 grid gap-3 md:grid-cols-[2fr_1fr_auto] md:items-end">
        <Back vista={vista} />
        <label className={fieldLabel}>
          Projecto
          <select name="projectId" required className={control}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </label>
        <label className={fieldLabel}>
          Valor em Kz (vazio = sem orçamento)
          <input name="amount" inputMode="decimal" autoComplete="off" placeholder="250 000" className={control} />
        </label>
        <div><Submit>Guardar</Submit></div>
        <p className="text-body-sm text-on-surface-variant md:col-span-3">Fica no registo de auditoria. O produtor vê o orçamento e o gasto, nunca facturas nem margem.</p>
      </ActionForm>
    </details>
  );
}

// ── Nova folha de produção ────────────────────────────────────────────────────────────────────

export function NewShootForm({ action, form, now, vista }: { action: Action; form: ShootForm; now: Date; vista: string }) {
  const min = toLuandaLocal(now);
  return (
    <details className="group w-full rounded-xl border border-primary/40 bg-surface-low/80 open:p-4 sm:open:p-5">
      <summary className="btn-prestige inline-flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-2.5 text-sm font-semibold group-open:mb-4">
        <Icon name="calendar" className="size-4" /> Nova folha de produção
      </summary>
      {form.projects.length === 0 ? (
        <EmptyState icon="package" title="Nenhum projecto em produção" description="Uma sessão pertence sempre a um projecto entre o briefing e a revisão do cliente." />
      ) : (
        <ActionForm action={action} className="grid gap-3 md:grid-cols-2">
          <Back vista={vista} />
          <label className={fieldLabel}>
            Projecto
            <select name="projectId" required className={control}>
              {form.projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-body-sm text-on-surface-variant">Tipo</legend>
            <div className="flex flex-wrap gap-2">
              {(["PHOTO", "VIDEO"] as const).map((k, i) => (
                <label key={k} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-outline-variant px-4 text-body-sm text-on-surface has-[:checked]:border-primary has-[:checked]:bg-surface-high">
                  <input type="radio" name="kind" value={k} defaultChecked={i === 0} required className="size-4 accent-primary" />
                  {SHOOT_KIND_LABEL[k]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className={`${fieldLabel} md:col-span-2`}>
            Título
            <input name="title" required minLength={3} maxLength={PRODUCTION_LIMITS.title} className={control} />
          </label>
          <label className={fieldLabel}>
            Início (hora de Luanda)
            <input type="datetime-local" name="startsAt" required min={min} className={control} />
          </label>
          <label className={fieldLabel}>
            Fim
            <input type="datetime-local" name="endsAt" required min={min} className={control} />
          </label>
          <label className={`${fieldLabel} md:col-span-2`}>
            Local (opcional)
            <input name="location" maxLength={PRODUCTION_LIMITS.location} className={control} />
          </label>
          <label className={`${fieldLabel} md:col-span-2`}>
            Briefing (opcional)
            <textarea name="briefing" maxLength={PRODUCTION_LIMITS.briefing} rows={3} className={control} />
          </label>
          <label className={fieldLabel}>
            Shot list (uma linha por plano, até {LIST_LIMITS.items})
            <textarea name="shotList" rows={4} className={control} />
          </label>
          <label className={fieldLabel}>
            Checklist (uma linha por item)
            <textarea name="checklist" rows={4} className={control} />
          </label>
          <PeoplePicker people={form.people} />
          {form.equipment.length > 0 ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-body-sm text-on-surface-variant">Equipamento a reservar</legend>
              <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-xl border border-outline-variant/60 p-2">
                {form.equipment.map((e) => (
                  <label key={e.id} className="flex min-h-11 items-center gap-3 text-body-sm text-on-surface">
                    <input type="checkbox" name="equipment" value={e.id} className="size-5 accent-primary" /> {e.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <p className="text-body-sm text-on-surface-variant md:col-span-2">A equipa recebe um aviso. Equipamento já reservado nesse período (noutra sessão ou numa reserva de cliente) não se reserva duas vezes.</p>
          <div className="md:col-span-2"><Submit>Criar folha de produção</Submit></div>
        </ActionForm>
      )}
    </details>
  );
}

function PeoplePicker({ people }: { people: readonly Person[] }) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-body-sm text-on-surface-variant">Equipa escalada</legend>
      {people.length === 0 ? (
        <p className="text-body-sm text-on-surface-variant">Ainda não há membros de produção activos.</p>
      ) : (
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-xl border border-outline-variant/60 p-2">
          {people.map((p) => (
            <label key={p.userId} className="flex min-h-11 items-center gap-3 text-body-sm text-on-surface">
              <input type="checkbox" name="crew" value={p.userId} className="size-5 accent-primary" /> {p.name} · {ROLE_LABELS[p.role] ?? p.role}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

// ── Sessões ───────────────────────────────────────────────────────────────────────────────────

/**
 * As sessões (de hoje para a frente, mais as que ainda não acabaram). `files` são os ficheiros que a pessoa pode
 * ligar, por projecto; `canCancel` só para quem cria folhas.
 */
export function ShootList(props: {
  title: string; description: string; shoots: readonly ShootRow[]; now: Date; actions: ShootActions; vista: string;
  files: ReadonlyMap<string, readonly Option[]>; editors: readonly Person[] | null; canCancel: boolean; empty: ReactNode;
}) {
  const { shoots, now } = props;
  const today = shoots.filter((s) => s.startsAt.getTime() - now.getTime() < 86_400_000 && s.endsAt > new Date(now.getTime() - 86_400_000));
  return (
    <PanelCard title={props.title} description={props.description}>
      {shoots.length === 0 ? props.empty : (
        <>
          {today.length > 0 ? <p className="text-body-sm text-on-surface-variant">{today.length === 1 ? "1 sessão nas próximas 24 horas." : `${today.length} sessões nas próximas 24 horas.`}</p> : null}
          <ul className="flex flex-col gap-3">
            {shoots.map((s) => (
              <li key={s.id}><ShootCard {...props} shoot={s} /></li>
            ))}
          </ul>
        </>
      )}
    </PanelCard>
  );
}

function ShootCard(props: { shoot: ShootRow; now: Date; actions: ShootActions; vista: string; files: ReadonlyMap<string, readonly Option[]>; editors: readonly Person[] | null; canCancel: boolean }) {
  const { shoot: s, now, actions, vista, canCancel } = props;
  const open = shootIsOpen(s.kind, s.status);
  const editable = s.status !== "CANCELLED";
  const next = nextShootStatus(s.kind, s.status);
  const readyForEdit = (s.kind === "PHOTO" && s.status === "SELECTED") || (s.kind === "VIDEO" && s.status === "BACKED_UP");
  const attachable = (props.files.get(s.project.id) ?? []).filter((f) => !s.files.some((x) => x.fileId === f.id));
  return (
    <details className="rounded-xl border border-outline-variant/60 bg-surface-container/40 open:pb-4" open={open && s.startsAt.getTime() - now.getTime() < 86_400_000}>
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 p-3">
        <Icon name={s.kind === "PHOTO" ? "camera" : "video"} className="size-5 text-primary" />
        <span className="min-w-48 flex-1">
          <span className="block truncate text-label-ui text-on-surface">{s.title}</span>
          <span className="block text-xs text-on-surface-variant">{dayTime(s.startsAt)}–{hourOnly(s.endsAt)} · {s.project.code}{s.location ? ` · ${s.location}` : ""}</span>
        </span>
        <StatusPill tone={shootTone(s.status)}>{shootStatusLabel(s.kind, s.status)}</StatusPill>
      </summary>
      <div className="flex flex-col gap-4 px-3">
        {s.briefing ? <p className="whitespace-pre-line text-body-sm text-on-surface">{s.briefing}</p> : null}
        <dl className="grid gap-x-4 gap-y-1 text-body-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-on-surface-variant">Equipa</dt>
          <dd className="text-on-surface">{s.crew.length ? s.crew.map((c) => `${c.name} (${ROLE_LABELS[c.role] ?? c.role})`).join(", ") : "Ninguém escalado"}</dd>
          <dt className="text-on-surface-variant">Equipamento</dt>
          <dd className="text-on-surface">{s.equipment.length ? s.equipment.map((e) => e.name).join(", ") : "Nenhum reservado"}</dd>
        </dl>

        <div className="grid gap-4 md:grid-cols-2">
          <ListBlock title="Shot list" field="shotList" items={s.shotList} shootId={s.id} action={editable ? actions.toggleItem : undefined} />
          <ListBlock title="Checklist" field="checklist" items={s.checklist} shootId={s.id} action={editable ? actions.toggleItem : undefined} />
        </div>

        <FilesBlock shoot={s} attachable={attachable} actions={actions} editable={editable} />

        {s.notes.length > 0 ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-label-ui text-on-surface">Notas do local</h3>
            <ul className="flex flex-col gap-1">
              {s.notes.map((n) => (
                <li key={n.id} className="text-body-sm text-on-surface">
                  {n.kind === "PROBLEM" ? <StatusPill tone="danger">Problema</StatusPill> : null} {n.text}
                  <span className="text-xs text-on-surface-variant"> · {n.author}, {dueLabel(n.createdAt, now)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {editable ? (
          <ActionForm action={actions.note} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <input type="hidden" name="shootId" value={s.id} />
            <label className={`${fieldLabel} min-w-0 flex-1`}>
              Nota ou problema no local
              <input name="text" required minLength={3} maxLength={PRODUCTION_LIMITS.note} autoComplete="off" className={control} />
            </label>
            <select name="kind" defaultValue="NOTE" aria-label="Tipo de nota" className={`${control} sm:w-40`}>
              <option value="NOTE">Nota</option>
              <option value="PROBLEM">Problema (avisa o produtor)</option>
            </select>
            <div><Submit variant="ghost">Registar</Submit></div>
          </ActionForm>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {next && next !== "SENT_TO_EDIT" ? (
            <ActionForm action={actions.advance} className="contents">
              <Back vista={vista} />
              <input type="hidden" name="shootId" value={s.id} />
              <input type="hidden" name="to" value={next} />
              <Submit>{ADVANCE_LABEL[next] ?? shootStatusLabel(s.kind, next)}</Submit>
            </ActionForm>
          ) : null}
          {canCancel && open ? (
            <ActionForm action={actions.advance} className="contents">
              <Back vista={vista} />
              <input type="hidden" name="shootId" value={s.id} />
              <input type="hidden" name="to" value="CANCELLED" />
              <Submit variant="danger">Cancelar sessão</Submit>
            </ActionForm>
          ) : null}
        </div>

        {readyForEdit ? <SendToEditForm shoot={s} action={actions.sendToEdit} editors={props.editors} vista={vista} /> : null}
      </div>
    </details>
  );
}

function ListBlock({ title, field, items, shootId, action }: { title: string; field: "shotList" | "checklist"; items: readonly ListItem[]; shootId: string; action?: Action | undefined }) {
  const p = listProgress(items);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-label-ui text-on-surface">{title} <span className="text-on-surface-variant">({p.done}/{p.total})</span></h3>
      {items.length === 0 ? <p className="text-body-sm text-on-surface-variant">Sem linhas.</p> : (
        <ul className="flex flex-col gap-1">
          {items.map((item, i) => (
            <li key={`${i}-${item.text}`}>
              {action ? (
                <ActionForm action={action} className="flex">
                  <input type="hidden" name="shootId" value={shootId} />
                  <input type="hidden" name="field" value={field} />
                  <input type="hidden" name="index" value={String(i)} />
                  <input type="hidden" name="done" value={item.done ? "0" : "1"} />
                  <button type="submit" aria-pressed={item.done} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-body-sm text-on-surface hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-primary">
                    <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded border ${item.done ? "border-primary bg-primary text-on-primary" : "border-outline"}`}>{item.done ? "✓" : ""}</span>
                    <span className={item.done ? "text-on-surface-variant line-through" : ""}>{item.text}</span>
                  </button>
                </ActionForm>
              ) : (
                <span className="flex min-h-11 items-center gap-3 px-2 text-body-sm text-on-surface">{item.done ? "✓" : "○"} {item.text}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FilesBlock({ shoot, attachable, actions, editable }: { shoot: ShootRow; attachable: readonly Option[]; actions: ShootActions; editable: boolean }) {
  const photo = shoot.kind === "PHOTO";
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-label-ui text-on-surface">{photo ? "Fotos e selecção" : "Material e backup"}</h3>
      {shoot.files.length === 0 ? (
        <p className="text-body-sm text-on-surface-variant">{photo ? "Ainda sem ficheiros ligados. Envie-os em «Ficheiros» e ligue-os aqui." : "Ainda sem material ligado. Envie-o em «Ficheiros» e ligue-o aqui."}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {shoot.files.map((f) => <FileRow key={f.fileId} file={f} shootId={shoot.id} photo={photo} action={editable ? actions.favorite : undefined} />)}
        </ul>
      )}
      {editable && attachable.length > 0 ? (
        <ActionForm action={actions.attachFile} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <input type="hidden" name="shootId" value={shoot.id} />
          <label className={`${fieldLabel} min-w-0 flex-1`}>
            Ligar um ficheiro já enviado
            <select name="fileId" required className={control}>
              {attachable.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <div><Submit variant="ghost">Ligar</Submit></div>
        </ActionForm>
      ) : null}
    </div>
  );
}

function FileRow({ file, shootId, photo, action }: { file: ShootFileRow; shootId: string; photo: boolean; action?: Action | undefined }) {
  return (
    <li className="flex flex-wrap items-center gap-2 text-body-sm text-on-surface">
      <span className="min-w-0 basis-full truncate sm:basis-auto sm:flex-1">{file.name} <span className="text-xs text-on-surface-variant">({sizeLabel(file.sizeBytes)})</span></span>
      <StatusPill tone={file.backedUp ? "success" : "warning"}>{file.backedUp ? "No armazenamento" : "Por verificar"}</StatusPill>
      {photo ? (
        action ? (
          <ActionForm action={action} className="flex">
            <input type="hidden" name="shootId" value={shootId} />
            <input type="hidden" name="fileId" value={file.fileId} />
            <input type="hidden" name="favorite" value={file.favorite ? "0" : "1"} />
            <button type="submit" aria-pressed={file.favorite} className={smallButton}>{file.favorite ? "★ Favorita" : "☆ Marcar favorita"}</button>
          </ActionForm>
        ) : file.favorite ? <StatusPill tone="accent">Favorita</StatusPill> : null
      ) : null}
    </li>
  );
}

function SendToEditForm({ shoot, action, editors, vista }: { shoot: ShootRow; action: Action; editors: readonly Person[] | null; vista: string }) {
  const photo = shoot.kind === "PHOTO";
  return (
    <ActionForm action={action} className="grid gap-3 rounded-xl border border-primary/40 p-3 md:grid-cols-3 md:items-end">
      <Back vista={vista} />
      <input type="hidden" name="shootId" value={shoot.id} />
      <p className="text-label-ui text-on-surface md:col-span-3">{photo ? "Enviar para retoque" : "Enviar para edição"}</p>
      <label className={fieldLabel}>
        Formato
        <input name="format" required minLength={2} maxLength={PRODUCTION_LIMITS.format} placeholder={photo ? "Galeria web" : "Reels 9:16"} className={control} />
      </label>
      <label className={fieldLabel}>
        Editor
        <select name="editorId" defaultValue="" className={control}>
          <option value="">Ainda sem editor (avisa o produtor)</option>
          {(editors ?? []).map((e) => <option key={e.userId} value={e.userId}>{e.name}</option>)}
        </select>
      </label>
      <label className={fieldLabel}>
        Prazo (opcional)
        <input type="date" name="due" className={control} />
      </label>
      <div className="md:col-span-3"><Submit>{photo ? "Enviar para retoque" : "Enviar para edição"}</Submit></div>
    </ActionForm>
  );
}

// ── Fila de edição ────────────────────────────────────────────────────────────────────────────

export function NewEditJobForm({ action, projects, editors, vista }: { action: Action; projects: readonly Option[]; editors: readonly Person[]; vista: string }) {
  return (
    <details className="group w-full rounded-xl border border-primary/40 bg-surface-low/80 open:p-4 sm:open:p-5">
      <summary className="btn-prestige inline-flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-2.5 text-sm font-semibold group-open:mb-4">
        <Icon name="video" className="size-4" /> Novo trabalho de edição
      </summary>
      <ActionForm action={action} className="grid gap-3 md:grid-cols-2">
        <Back vista={vista} />
        <label className={fieldLabel}>
          Projecto
          <select name="projectId" required className={control}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className={fieldLabel}>
          Título
          <input name="title" required minLength={3} maxLength={PRODUCTION_LIMITS.title} className={control} />
        </label>
        <label className={fieldLabel}>
          Formato
          <input name="format" required minLength={2} maxLength={PRODUCTION_LIMITS.format} placeholder="Reels 9:16, Spot 30 s…" className={control} />
        </label>
        <label className={fieldLabel}>
          Editor
          <select name="editorId" defaultValue="" className={control}>
            <option value="">Ainda sem editor</option>
            {editors.map((e) => <option key={e.userId} value={e.userId}>{e.name}</option>)}
          </select>
        </label>
        <label className={fieldLabel}>
          Prioridade
          <select name="priority" defaultValue="NORMAL" className={control}>
            {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
        <label className={fieldLabel}>
          Prazo (opcional, até às 23:59)
          <input type="date" name="due" className={control} />
        </label>
        <div className="md:col-span-2"><Submit>Pôr na fila</Submit></div>
      </ActionForm>
    </details>
  );
}

export function EditQueue(props: {
  title: string; description: string; jobs: readonly EditJobRow[]; now: Date; actions: EditActions; vista: string; canCancel: boolean;
  files: ReadonlyMap<string, readonly Option[]>; brand: ReadonlyMap<string, readonly Option[]> | null; canEdit: (job: EditJobRow) => boolean; empty: ReactNode;
}) {
  return (
    <PanelCard title={props.title} description={props.description}>
      {props.jobs.length === 0 ? props.empty : (
        <ul className="flex flex-col gap-3">
          {props.jobs.map((j) => <li key={j.id}><EditJobCard {...props} job={j} /></li>)}
        </ul>
      )}
    </PanelCard>
  );
}

function EditJobCard(props: { job: EditJobRow; now: Date; actions: EditActions; vista: string; canCancel: boolean; files: ReadonlyMap<string, readonly Option[]>; brand: ReadonlyMap<string, readonly Option[]> | null; canEdit: (job: EditJobRow) => boolean }) {
  const { job: j, now, actions, vista } = props;
  const editable = props.canEdit(j);
  const open = editIsOpen(j.status);
  const latest = j.versions[0] ?? null;
  const overdue = j.dueAt !== null && j.dueAt < now && open;
  // `null` = quem vê não pode ver assets da marca; sem entrada no mapa = pode, mas o projecto não tem nenhum.
  const brand = props.brand ? (props.brand.get(j.project.id) ?? []) : null;
  const files = props.files.get(j.project.id) ?? [];
  return (
    <details className="rounded-xl border border-outline-variant/60 bg-surface-container/40 open:pb-4">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 p-3">
        <Icon name="video" className="size-5 text-primary" />
        <span className="min-w-48 flex-1">
          <span className="block truncate text-label-ui text-on-surface">{j.title}</span>
          <span className="block text-xs text-on-surface-variant">
            {j.project.code} · {j.format}{j.editor ? ` · ${j.editor.name}` : " · sem editor"}{j.dueAt ? ` · prazo ${dueLabel(j.dueAt, now)}` : ""}
          </span>
        </span>
        {j.priority === "URGENT" || j.priority === "HIGH" ? <StatusPill tone="danger">{TASK_PRIORITY_LABEL[j.priority]}</StatusPill> : null}
        {overdue ? <StatusPill tone="danger">Atrasada</StatusPill> : null}
        <StatusPill tone={EDIT_TONE[j.status]}>{EDIT_STATUS_LABEL[j.status]}</StatusPill>
      </summary>
      <div className="flex flex-col gap-4 px-3">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h3 className="text-label-ui text-on-surface">Material recebido</h3>
            {j.shoot ? <p className="text-body-sm text-on-surface-variant">Da {SHOOT_KIND_LABEL[j.shoot.kind].toLowerCase()} «{j.shoot.title}».</p> : null}
            {j.received.length === 0 ? <p className="text-body-sm text-on-surface-variant">Sem ficheiros de uma sessão.</p> : (
              <ul className="flex flex-col gap-1 text-body-sm text-on-surface">
                {j.received.map((f) => <li key={f.fileId} className="truncate">{f.favorite ? "★ " : ""}{f.name}</li>)}
              </ul>
            )}
          </div>
          {brand ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-label-ui text-on-surface">Assets da marca</h3>
              {brand.length === 0 ? <p className="text-body-sm text-on-surface-variant">Ainda sem ficheiros numa categoria «marca» deste projecto.</p> : (
                <ul className="flex flex-col gap-1 text-body-sm text-on-surface">{brand.map((f) => <li key={f.id} className="truncate">{f.label}</li>)}</ul>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-label-ui text-on-surface">Versões</h3>
          {j.versions.length === 0 ? <p className="text-body-sm text-on-surface-variant">Ainda sem versões.</p> : (
            <ol className="flex flex-col gap-3">
              {j.versions.map((v) => (
                <li key={v.id} className="rounded-lg border border-outline-variant/40 p-2">
                  <p className="text-body-sm text-on-surface"><strong>V{v.number}</strong> · {v.fileName} <span className="text-xs text-on-surface-variant">· {v.author}, {dueLabel(v.createdAt, now)}</span></p>
                  {v.note ? <p className="text-body-sm text-on-surface-variant">{v.note}</p> : null}
                  {v.comments.length > 0 ? (
                    <ul className="mt-2 flex flex-col gap-1">
                      {v.comments.map((c) => (
                        <li key={c.id} className="flex flex-wrap items-center gap-2 text-body-sm">
                          <span className="font-mono text-xs text-primary">{c.timecodeMs !== null ? formatTimecode(c.timecodeMs) : "—"}</span>
                          <span className={`min-w-0 flex-1 ${c.resolvedAt ? "text-on-surface-variant line-through" : "text-on-surface"}`}>{c.text} <span className="text-xs text-on-surface-variant">· {c.author}</span></span>
                          {c.resolvedAt ? <StatusPill tone="success">Resolvido</StatusPill> : editable && open ? (
                            <ActionForm action={actions.resolve} className="flex">
                              <input type="hidden" name="commentId" value={c.id} />
                              <button type="submit" className={smallButton}>Resolver</button>
                            </ActionForm>
                          ) : <StatusPill tone="warning">Por resolver</StatusPill>}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </div>

        {editable && open && latest ? (
          <ActionForm action={actions.comment} className="grid gap-2 sm:grid-cols-[8rem_1fr_auto] sm:items-end">
            <input type="hidden" name="versionId" value={latest.id} />
            <label className={fieldLabel}>
              Timecode
              <input name="timecode" placeholder="01:23" inputMode="numeric" autoComplete="off" className={control} />
            </label>
            <label className={fieldLabel}>
              Comentário à V{latest.number}
              <input name="text" required minLength={2} maxLength={PRODUCTION_LIMITS.comment} autoComplete="off" className={control} />
            </label>
            <div><Submit variant="ghost">Comentar</Submit></div>
          </ActionForm>
        ) : null}

        {editable && open ? (
          files.length > 0 ? (
            <ActionForm action={actions.version} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <input type="hidden" name="jobId" value={j.id} />
              <label className={fieldLabel}>
                Nova versão (V{(latest?.number ?? 0) + 1})
                <select name="fileId" required className={control}>
                  {files.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
              </label>
              <label className={fieldLabel}>
                Nota (opcional)
                <input name="note" maxLength={PRODUCTION_LIMITS.versionNote} autoComplete="off" className={control} />
              </label>
              <div><Submit variant="ghost">Enviar versão</Submit></div>
            </ActionForm>
          ) : <p className="text-body-sm text-on-surface-variant">Para enviar uma versão, carregue o ficheiro em «Ficheiros», no projecto {j.project.code}.</p>
        ) : null}

        {editable ? (
          <div className="flex flex-wrap gap-2">
            {editTransitions(j.status).map((to) => (
              <ActionForm key={to} action={actions.advance} className="contents">
                <Back vista={vista} />
                <input type="hidden" name="jobId" value={j.id} />
                <input type="hidden" name="to" value={to} />
                <Submit variant={to === "EDITING" && j.status !== "NOT_STARTED" ? "ghost" : "primary"}>{to === "EDITING" && j.status !== "NOT_STARTED" ? "Voltar à edição" : `Passar a «${EDIT_STATUS_LABEL[to]}»`}</Submit>
              </ActionForm>
            ))}
            {j.status === "APPROVED" && !j.sentToContentAt ? (
              <ActionForm action={actions.sendApproved} className="contents">
                <Back vista={vista} />
                <input type="hidden" name="jobId" value={j.id} />
                <Submit>Enviar versão aprovada ao conteúdo</Submit>
              </ActionForm>
            ) : null}
            {props.canCancel && open ? (
              <ActionForm action={actions.advance} className="contents">
                <Back vista={vista} />
                <input type="hidden" name="jobId" value={j.id} />
                <input type="hidden" name="to" value="CANCELLED" />
                <Submit variant="danger">Cancelar edição</Submit>
              </ActionForm>
            ) : null}
          </div>
        ) : null}
        {j.sentToContentAt ? <p className="text-body-sm text-success">Enviada ao conteúdo {dueLabel(j.sentToContentAt, now)}.</p> : null}
      </div>
    </details>
  );
}

// ── Equipamento ───────────────────────────────────────────────────────────────────────────────

export function EquipmentRequests(props: {
  mine: readonly EquipmentRequestRow[]; equipment: readonly Option[]; shoots: readonly Option[]; now: Date; request: Action;
}) {
  const { mine, equipment, shoots, now, request } = props;
  const min = toLuandaLocal(now);
  return (
    <PanelCard title="Requisição de equipamento" description="Peça ao Administrador o que precisa. A resposta chega às suas notificações.">
      <ActionForm action={request} className="grid gap-3 md:grid-cols-2">
        <label className={`${fieldLabel} md:col-span-2`}>
          O que precisa
          <input name="description" required minLength={3} maxLength={PRODUCTION_LIMITS.request} autoComplete="off" className={control} />
        </label>
        <label className={fieldLabel}>
          Equipamento (opcional)
          <select name="resourceId" defaultValue="" className={control}>
            <option value="">Outro (descrito acima)</option>
            {equipment.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
        </label>
        <label className={fieldLabel}>
          Para a sessão (opcional)
          <select name="shootId" defaultValue="" className={control}>
            <option value="">Nenhuma</option>
            {shoots.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <label className={fieldLabel}>
          De
          <input type="datetime-local" name="from" required min={min} className={control} />
        </label>
        <label className={fieldLabel}>
          Até
          <input type="datetime-local" name="until" required min={min} className={control} />
        </label>
        <div className="md:col-span-2"><Submit>Pedir</Submit></div>
      </ActionForm>
      <h3 className="text-label-ui text-on-surface">Os meus pedidos</h3>
      <RequestTable rows={mine} empty="Ainda não fez pedidos." />
    </PanelCard>
  );
}

function RequestTable({ rows, empty, decide, vista }: { rows: readonly EquipmentRequestRow[]; empty: string; decide?: Action; vista?: string }) {
  return (
    <DataTable
      caption="Pedidos de equipamento"
      rows={rows}
      rowKey={(r) => r.id}
      empty={<EmptyState icon="camera" title={empty} />}
      columns={[
        { key: "what", header: "Pedido", primary: true, cell: (r) => <span className="flex flex-col"><span>{r.description}</span><span className="text-xs text-on-surface-variant">{[r.resource, r.shoot ? `sessão «${r.shoot}»` : null].filter(Boolean).join(" · ") || "—"}</span></span> },
        ...(decide ? [{ key: "who", header: "Quem pede", cell: (r: EquipmentRequestRow) => r.requester }] : []),
        { key: "when", header: "Período", cell: (r) => `${shortDate(r.neededFrom)} ${hourOnly(r.neededFrom)} → ${shortDate(r.neededUntil)} ${hourOnly(r.neededUntil)}` },
        decide
          ? { key: "decide", header: "Decisão", cell: (r: EquipmentRequestRow) => <DecideRequest id={r.id} action={decide} vista={vista ?? ""} /> }
          : { key: "status", header: "Estado", cell: (r: EquipmentRequestRow) => <span className="flex flex-col items-start gap-1 max-md:items-end"><StatusPill tone={REQUEST_TONE[r.status]}>{EQUIPMENT_REQUEST_LABEL[r.status]}</StatusPill>{r.decisionNote ? <span className="text-xs text-on-surface-variant">{r.decisionNote}</span> : null}</span> },
      ]}
    />
  );
}

function DecideRequest({ id, action, vista }: { id: string; action: Action; vista: string }) {
  return (
    <ActionForm action={action} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <Back vista={vista} />
      <input type="hidden" name="requestId" value={id} />
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-on-surface-variant">
        Nota (obrigatória para recusar)
        <input name="note" maxLength={PRODUCTION_LIMITS.decisionNote} autoComplete="off" className={control} />
      </label>
      <div className="flex gap-2">
        <button type="submit" name="decision" value="approve" className="btn-prestige min-h-11 px-4 text-sm font-semibold">Aprovar</button>
        <button type="submit" name="decision" value="reject" className="min-h-11 rounded-full border border-danger/50 px-4 text-sm font-semibold text-danger hover:bg-danger/10">Recusar</button>
      </div>
    </ActionForm>
  );
}

/** Pedidos por decidir (quem tem `resource:manage`); os do próprio não aparecem para decidir. */
export function EquipmentRequestQueue({ rows, actorId, decide, vista }: { rows: readonly EquipmentRequestRow[]; actorId: string; decide: Action; vista: string }) {
  const others = rows.filter((r) => r.requesterId !== actorId);
  return (
    <PanelCard title="Requisições de equipamento" description="Aprovar um pedido de um equipamento para uma sessão reserva-o nela. Ninguém decide o próprio pedido.">
      <RequestTable rows={others} empty="Não há pedidos por decidir." decide={decide} vista={vista} />
    </PanelCard>
  );
}

// ── Registo de horas ──────────────────────────────────────────────────────────────────────────

export function TimeLog({ time, action, today, supervised }: { time: { entries: readonly TimeEntryRow[]; weekMinutes: number }; action?: Action | undefined; today: string; supervised: boolean }) {
  return (
    <PanelCard
      title="Registo de horas"
      description={supervised ? "As horas desta pessoa desde segunda-feira." : `Esta semana: ${formatDuration(time.weekMinutes) === "0 min" ? "nada registado" : formatDuration(time.weekMinutes)}.`}
    >
      {action ? (
        <ActionForm action={action} className="grid gap-2 sm:grid-cols-[10rem_8rem_1fr_auto] sm:items-end">
          <label className={fieldLabel}>
            Dia
            <input type="date" name="day" required defaultValue={today} max={today} className={control} />
          </label>
          <label className={fieldLabel}>
            Duração
            <input name="duration" required placeholder="1h30" autoComplete="off" className={control} />
          </label>
          <label className={fieldLabel}>
            Em quê (opcional)
            <input name="description" maxLength={TIME_LIMITS.description} autoComplete="off" className={control} />
          </label>
          <div><Submit>Registar horas</Submit></div>
        </ActionForm>
      ) : null}
      {time.entries.length === 0 ? (
        <EmptyState icon="clock" title="Sem horas esta semana" description={supervised ? undefined : "Até 24 horas por dia, de hoje até 31 dias para trás."} />
      ) : (
        <ul className="flex flex-col divide-y divide-outline-variant/40">
          {time.entries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 py-2 text-body-sm">
              <span className="w-24 shrink-0 tabular-nums text-on-surface-variant">{shortDate(e.workedOn).slice(0, 5)}</span>
              <span className="w-24 shrink-0 font-semibold tabular-nums text-on-surface">{formatDuration(e.minutes)}</span>
              <span className="min-w-0 flex-1 break-words text-on-surface">{e.description ?? "—"}</span>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

// ── Colaborador ───────────────────────────────────────────────────────────────────────────────

/** ADR-035 P7: o colaborador vê só o seu trabalho. A faixa diz-lho, sem esconder nada que tenha. */
export function CollaboratorBanner() {
  return (
    <div role="note" className="flex items-center gap-3 rounded-xl border border-outline-variant/60 bg-surface-high px-4 py-3 text-body-sm text-on-surface">
      <Icon name="shield" className="size-5 shrink-0 text-primary" />
      <p><strong>Acesso restrito · Colaborador.</strong> Vê as suas tarefas, os entregáveis e ficheiros que lhe foram dados, e regista as suas horas.</p>
    </div>
  );
}
