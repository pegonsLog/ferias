import { formatDate, inclusiveDays, normalizeDateText, parseDate, toDayNumber } from './dates';
import { Employee } from './employee';
import { SchedulePeriod } from './schedule';
import { compareText, matchesSearch } from './text';

/**
 * Marcação de férias (coleção `vacationPlans`): o que cada funcionário escolheu para o ano,
 * com até três períodos de gozo. Datas no formato `dd/MM/yyyy`, como no resto do sistema.
 */

export const PLAN_STATUSES = ['marcado', 'pendente'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/** Situação exibida na lista: inclui quem ainda não tem marcação no ano. */
export type PlanListStatus = PlanStatus | 'nao-entregue';

export const PLAN_STATUS_LABELS: Readonly<Record<PlanListStatus, string>> = {
  marcado: 'Marcado',
  pendente: 'Pendente',
  'nao-entregue': 'Não entregue',
};

/** Quantidade máxima de períodos de gozo. */
export const MAX_PERIODS = 3;

export interface PlanPeriod {
  /** `dd/MM/yyyy` ou vazio. */
  readonly start: string;
  readonly end: string;
}

export interface VacationPlan {
  readonly id: string;
  /** Data da marcação. */
  readonly markedAt: string;
  readonly year: number;
  readonly registration: string;
  /** Copiado do funcionário para listagens e impressão. */
  readonly name: string;
  /** Ano de início do período aquisitivo (0 = não informado). */
  readonly acquisitionStart: number;
  /** Ano de fim do período aquisitivo (0 = não informado). */
  readonly acquisitionEnd: number;
  /** Adiantamento do 13º. */
  readonly advance13: boolean;
  /** Vender 1/3 (abono pecuniário). */
  readonly sellThird: boolean;
  /** Parcelar o desconto. */
  readonly installmentDiscount: boolean;
  /** Dividir as férias em mais de um período. */
  readonly splitPeriod: boolean;
  /** Sempre com `MAX_PERIODS` posições; períodos não usados ficam vazios. */
  readonly periods: readonly PlanPeriod[];
  readonly status: PlanStatus;
}

export type VacationPlanData = Omit<VacationPlan, 'id'>;

const EMPTY_PERIOD: PlanPeriod = { start: '', end: '' };

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function flag(value: unknown): boolean {
  return value === true || text(value).toLowerCase() === 'sim';
}

/**
 * Ano do período aquisitivo. Aceita o número gravado hoje e também as primeiras marcações,
 * que guardavam a data completa (`dd/MM/yyyy`): nesse caso vale o ano da data.
 */
function acquisitionYear(value: unknown): number {
  const match = /(\d{4})\s*$/.exec(text(value));
  return match ? Number(match[1]) : 0;
}

/** Converte um documento do Firestore em `VacationPlan`, tolerando campos ausentes. */
export function planFromRecord(id: string, raw: Readonly<Record<string, unknown>>): VacationPlan {
  const year = Number(raw['year']);
  const periods: PlanPeriod[] = [];
  for (let i = 1; i <= MAX_PERIODS; i++) {
    periods.push({
      start: normalizeDateText(raw[`period${i}Start`]),
      end: normalizeDateText(raw[`period${i}End`]),
    });
  }
  return {
    id,
    markedAt: normalizeDateText(raw['markedAt']),
    year: Number.isInteger(year) ? year : 0,
    registration: text(raw['registration']),
    name: text(raw['name']),
    acquisitionStart: acquisitionYear(raw['acquisitionStart']),
    acquisitionEnd: acquisitionYear(raw['acquisitionEnd']),
    advance13: flag(raw['advance13']),
    sellThird: flag(raw['sellThird']),
    installmentDiscount: flag(raw['installmentDiscount']),
    splitPeriod: flag(raw['splitPeriod']),
    periods,
    status: raw['status'] === 'marcado' ? 'marcado' : 'pendente',
  };
}

/** Campos gravados no Firestore (períodos em campos separados, fáceis de consultar). */
export function planToRecord(data: VacationPlanData): Record<string, string | number | boolean> {
  const record: Record<string, string | number | boolean> = {
    markedAt: data.markedAt,
    year: data.year,
    registration: data.registration,
    name: data.name,
    acquisitionStart: data.acquisitionStart,
    acquisitionEnd: data.acquisitionEnd,
    advance13: data.advance13,
    sellThird: data.sellThird,
    installmentDiscount: data.installmentDiscount,
    splitPeriod: data.splitPeriod,
    status: data.status,
  };
  for (let i = 0; i < MAX_PERIODS; i++) {
    const period = data.periods[i] ?? EMPTY_PERIOD;
    record[`period${i + 1}Start`] = period.start;
    record[`period${i + 1}End`] = period.end;
  }
  return record;
}

/**
 * Anos oferecidos para o período aquisitivo: de 10 anos antes a 1 ano depois da referência,
 * mais os anos já gravados (em ordem decrescente).
 */
export function acquisitionYears(reference: Date, ...extra: readonly number[]): number[] {
  const year = reference.getFullYear();
  const years = new Set<number>();
  for (let y = year - 10; y <= year + 1; y++) years.add(y);
  for (const y of extra) if (y) years.add(y);
  return [...years].sort((a, b) => b - a);
}

/** Período digitado no formulário. */
export interface PeriodInput {
  readonly start: Date | null;
  readonly end: Date | null;
}

/**
 * Problemas nos períodos informados (vazio = tudo certo):
 * início sem término (ou o contrário), término antes do início, períodos fora de ordem ou
 * sobrepostos. `required` indica quantos períodos são obrigatórios.
 */
export function periodIssues(periods: readonly PeriodInput[], required: number): string[] {
  const issues: string[] = [];
  let previousEnd: Date | null = null;
  periods.forEach((period, index) => {
    const label = `${index + 1}º período`;
    const { start, end } = period;
    if (!start && !end) {
      if (index < required) issues.push(`Informe o ${label}.`);
      return;
    }
    if (!start || !end) {
      issues.push(`Informe o início e o término do ${label}.`);
      return;
    }
    if (toDayNumber(end) < toDayNumber(start)) {
      issues.push(`No ${label}, o término deve ser igual ou posterior ao início.`);
      return;
    }
    if (previousEnd && toDayNumber(start) <= toDayNumber(previousEnd)) {
      issues.push(`O ${label} deve começar depois do término do período anterior.`);
    }
    previousEnd = end;
  });
  return issues;
}

/** Dias de um período (0 quando incompleto ou inválido). */
export function periodDays(start: Date | null, end: Date | null): number {
  if (!start || !end || toDayNumber(end) < toDayNumber(start)) return 0;
  return inclusiveDays(start, end);
}

/** Períodos preenchidos e válidos de uma marcação. */
export function filledPeriods(plan: VacationPlan): { start: Date; end: Date; days: number }[] {
  return plan.periods
    .map((period) => ({ start: parseDate(period.start), end: parseDate(period.end) }))
    .filter((period): period is { start: Date; end: Date } => !!period.start && !!period.end)
    .map((period) => ({ ...period, days: periodDays(period.start, period.end) }))
    .filter((period) => period.days > 0);
}

export function totalPlanDays(plan: VacationPlan): number {
  return filledPeriods(plan).reduce((total, period) => total + period.days, 0);
}

/** Texto curto dos períodos para a lista: "01/08 a 15/08/2027 (15d) · 01/12 a 15/12/2027 (15d)". */
export function describePeriods(plan: VacationPlan): string {
  return filledPeriods(plan)
    .map((period) => {
      const sameYear = period.start.getFullYear() === period.end.getFullYear();
      const start = sameYear ? formatDate(period.start).slice(0, 5) : formatDate(period.start);
      return `${start} a ${formatDate(period.end)} (${period.days}d)`;
    })
    .join(' · ');
}

/**
 * Períodos das marcações para pintar na programação de férias. Pendentes entram com a
 * marcação `pending` (tom mais claro); períodos incompletos ou inválidos são ignorados.
 */
export function planSchedulePeriods(plans: readonly VacationPlan[]): SchedulePeriod[] {
  const periods: SchedulePeriod[] = [];
  for (const plan of plans) {
    const status = PLAN_STATUS_LABELS[plan.status];
    plan.periods.forEach((period, index) => {
      const start = parseDate(period.start);
      const end = parseDate(period.end);
      if (!start || !end || periodDays(start, end) === 0) return;
      periods.push({
        registration: plan.registration,
        start,
        end,
        pending: plan.status !== 'marcado',
        label: `${index + 1}º período ${formatDate(start)} a ${formatDate(end)} · ${status}`,
      });
    });
  }
  return periods;
}

/** Linha da lista: uma marcação gravada ou um funcionário ativo que ainda não entregou. */
export interface PlanRow {
  readonly key: string;
  readonly plan: VacationPlan | null;
  readonly registration: string;
  readonly name: string;
  readonly status: PlanListStatus;
}

/**
 * Linhas do ano: todas as marcações gravadas e, para cada funcionário ativo sem marcação
 * no ano, uma linha "Não entregue" (para o operador saber quem cobrar).
 */
export function planRows(
  plans: readonly VacationPlan[],
  employees: readonly Employee[],
  year: number,
): PlanRow[] {
  const ofYear = plans.filter((plan) => plan.year === year);
  const delivered = new Set(ofYear.map((plan) => plan.registration));
  const names = new Map(employees.map((employee) => [employee.registration, employee.name]));
  const rows: PlanRow[] = ofYear.map((plan) => ({
    key: plan.id,
    plan,
    registration: plan.registration,
    name: names.get(plan.registration) || plan.name,
    status: plan.status,
  }));
  for (const employee of employees) {
    if (!employee.active || !employee.registration || delivered.has(employee.registration))
      continue;
    rows.push({
      key: `pendente:${employee.registration}`,
      plan: null,
      registration: employee.registration,
      name: employee.name,
      status: 'nao-entregue',
    });
  }
  return rows.sort((a, b) => compareText(a.name, b.name));
}

export interface PlanFilters {
  readonly registration: string;
  readonly name: string;
  readonly status: PlanListStatus | null;
}

export function filterPlanRows(rows: readonly PlanRow[], filters: PlanFilters): PlanRow[] {
  const registration = filters.registration.trim();
  return rows.filter(
    (row) =>
      (!registration || row.registration.includes(registration)) &&
      matchesSearch(filters.name, row.name) &&
      (!filters.status || row.status === filters.status),
  );
}

/** Quantidade de linhas por situação. */
export function countByStatus(rows: readonly PlanRow[]): Record<PlanListStatus, number> {
  const counts: Record<PlanListStatus, number> = { marcado: 0, pendente: 0, 'nao-entregue': 0 };
  for (const row of rows) counts[row.status]++;
  return counts;
}

/** Anos para o filtro e o formulário: faixa ao redor do ano atual e os já usados. */
export function planYears(plans: readonly VacationPlan[], reference: Date): number[] {
  const year = reference.getFullYear();
  const years = new Set<number>([year - 1, year, year + 1, year + 2]);
  for (const plan of plans) if (plan.year) years.add(plan.year);
  return [...years].sort((a, b) => b - a);
}
