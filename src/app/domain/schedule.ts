import { MONTH_NAMES, addDays, createDate, pad2, toDayNumber } from './dates';
import { collapseSpaces, compareText, normalizeText } from './text';

/** Abreviações usadas no cabeçalho da grade (índice = `Date.getDay()`). */
export const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

/** Maior intervalo aceito na grade: um ano inteiro (366 dias em ano bissexto). */
export const MAX_SCHEDULE_DAYS = 366;

/** Uma coluna da grade. */
export interface ScheduleDay {
  readonly date: Date;
  /** Número sequencial do dia (ver `toDayNumber`), usado como chave. */
  readonly key: number;
  /** Dia do mês (1 a 31). */
  readonly day: number;
  readonly weekday: (typeof WEEKDAY_SHORT)[number];
  readonly weekend: boolean;
  /** Primeiro dia de um mês dentro do intervalo (para separar os meses visualmente). */
  readonly monthStart: boolean;
}

/** Faixa de colunas de um mesmo mês, para o cabeçalho com o nome do mês. */
export interface MonthSpan {
  readonly key: string;
  readonly label: string;
  readonly length: number;
}

/** Colunas de um mesmo mês (usado na impressão, uma página por mês). */
export interface MonthSegment {
  readonly key: string;
  readonly month: number;
  readonly year: number;
  readonly days: readonly ScheduleDay[];
}

/** Linha da grade. */
export interface ScheduleRow {
  readonly registration: string;
  readonly name: string;
  readonly office: string;
  readonly shift: string;
}

/**
 * Ordem da grade: turno, depois cargo, depois nome (sem diferenciar maiúsculas/acentos).
 * Turno ou cargo não informado vai para o fim do grupo; a matrícula desempata.
 */
export function sortScheduleRows(rows: readonly ScheduleRow[]): ScheduleRow[] {
  const byText = (a: string, b: string) => {
    const left = a.trim();
    const right = b.trim();
    if (!left || !right) return left === right ? 0 : left ? -1 : 1;
    return compareText(left, right);
  };
  return [...rows].sort(
    (a, b) =>
      byText(a.shift, b.shift) ||
      byText(a.office, b.office) ||
      byText(a.name, b.name) ||
      compareText(a.registration, b.registration),
  );
}

/** Cor de fundo e de texto de uma categoria (cargo ou turno). */
export interface CategoryTone {
  readonly background: string;
  readonly color: string;
}

/** Item da legenda de cores. */
export interface LegendItem extends CategoryTone {
  readonly label: string;
}

/**
 * Tons suaves e legíveis, diferentes do verde (fim de semana) e do azul (período de férias).
 * Se houver mais categorias que cores, a sequência se repete.
 */
export const CATEGORY_PALETTE: readonly CategoryTone[] = [
  { background: '#fde68a', color: '#78350f' },
  { background: '#ddd6fe', color: '#4c1d95' },
  { background: '#fbcfe8', color: '#831843' },
  { background: '#99f6e4', color: '#134e4a' },
  { background: '#fed7aa', color: '#7c2d12' },
  { background: '#bae6fd', color: '#0c4a6e' },
  { background: '#fecaca', color: '#7f1d1d' },
  { background: '#c7d2fe', color: '#312e81' },
  { background: '#d9f99d', color: '#365314' },
  { background: '#f5d0fe', color: '#701a75' },
  { background: '#e7e5e4', color: '#292524' },
  { background: '#a5f3fc', color: '#164e63' },
];

/** Cor neutra para cargo ou turno não informado. */
export const EMPTY_TONE: CategoryTone = { background: 'transparent', color: 'inherit' };

/**
 * Atribui uma cor a cada valor distinto (sem diferenciar maiúsculas/acentos), em ordem
 * alfabética, para que a mesma categoria tenha sempre a mesma cor na grade e na legenda.
 */
export function categoryColors(values: Iterable<string>): {
  readonly toneOf: (value: string) => CategoryTone;
  readonly legend: readonly LegendItem[];
} {
  const labels = categoryOptions(values)
    .filter((option) => option.key !== NOT_INFORMED_KEY)
    .map((option) => option.label);
  const tones = new Map<string, CategoryTone>();
  const legend = labels.map((label, index) => {
    const tone = CATEGORY_PALETTE[index % CATEGORY_PALETTE.length];
    tones.set(normalizeText(label), tone);
    return { label, ...tone };
  });
  return {
    toneOf: (value) => tones.get(normalizeText(value)) ?? EMPTY_TONE,
    legend,
  };
}

/** Chave usada para "não informado" (turno ou cargo vazio), inclusive na URL. */
export const NOT_INFORMED_KEY = '-';

/** Opção de filtro de turno ou cargo. */
export interface CategoryOption {
  /** Valor normalizado (sem acentos/maiúsculas), ou `NOT_INFORMED_KEY`. */
  readonly key: string;
  readonly label: string;
  /** Quantidade de funcionários com este valor. */
  readonly count: number;
}

/** Chave de comparação de um turno ou cargo. */
export function categoryKey(value: string): string {
  const text = collapseSpaces(value);
  return text ? normalizeText(text) : NOT_INFORMED_KEY;
}

/**
 * Valores distintos (agrupando grafias diferentes, com preferência pela que começa com
 * maiúscula), em ordem alfabética, com a contagem; "Não informado" fica por último.
 */
export function categoryOptions(values: Iterable<string>): CategoryOption[] {
  const capitalized = (text: string) =>
    text.charAt(0) !== text.charAt(0).toLocaleLowerCase('pt-BR');
  const groups = new Map<string, { label: string; count: number }>();
  for (const raw of values) {
    const value = collapseSpaces(raw);
    const key = categoryKey(value);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { label: value || 'Não informado', count: 1 });
      continue;
    }
    group.count++;
    if (key !== NOT_INFORMED_KEY && !capitalized(group.label) && capitalized(value)) {
      group.label = value;
    }
  }
  const options = [...groups.entries()]
    .filter(([key]) => key !== NOT_INFORMED_KEY)
    .map(([key, group]) => ({ key, ...group }))
    .sort((a, b) => compareText(a.label, b.label));
  const empty = groups.get(NOT_INFORMED_KEY);
  if (empty) options.push({ key: NOT_INFORMED_KEY, ...empty });
  return options;
}

/**
 * Filtra as linhas pelos turnos e cargos escolhidos. `null` significa "todos";
 * um conjunto vazio não mostra ninguém.
 */
export function filterScheduleRows(
  rows: readonly ScheduleRow[],
  shifts: ReadonlySet<string> | null,
  offices: ReadonlySet<string> | null,
): ScheduleRow[] {
  return rows.filter(
    (row) =>
      (!shifts || shifts.has(categoryKey(row.shift))) &&
      (!offices || offices.has(categoryKey(row.office))),
  );
}

/** Período a ser colorido na linha do funcionário. */
export interface SchedulePeriod {
  readonly registration: string;
  readonly start: Date;
  readonly end: Date;
  /** Período ainda não confirmado (pintado em tom mais claro). */
  readonly pending?: boolean;
  /** Descrição exibida ao passar o mouse (ex.: "1º período · Marcado"). */
  readonly label?: string;
}

/** Estado de uma célula colorida, para desenhar o período como uma barra contínua. */
export interface CellMark {
  readonly first: boolean;
  readonly last: boolean;
  /** Só há períodos pendentes neste dia (um período confirmado prevalece). */
  readonly pending: boolean;
  /** Descrições dos períodos que cobrem o dia. */
  readonly label: string;
}

/** Colunas do intervalo fechado [início, fim], limitado a `MAX_SCHEDULE_DAYS`. */
export function scheduleDays(start: Date, end: Date): ScheduleDay[] {
  const total = toDayNumber(end) - toDayNumber(start) + 1;
  if (total <= 0) return [];
  const days: ScheduleDay[] = [];
  for (let i = 0; i < Math.min(total, MAX_SCHEDULE_DAYS); i++) {
    const date = addDays(start, i);
    const weekday = date.getDay();
    days.push({
      date,
      key: toDayNumber(date),
      day: date.getDate(),
      weekday: WEEKDAY_SHORT[weekday],
      weekend: weekday === 0 || weekday === 6,
      monthStart: i > 0 && date.getDate() === 1,
    });
  }
  return days;
}

/** Agrupa as colunas por mês, na ordem em que aparecem. */
export function monthSpans(days: readonly ScheduleDay[]): MonthSpan[] {
  const spans: { key: string; label: string; length: number }[] = [];
  for (const day of days) {
    const month = day.date.getMonth();
    const year = day.date.getFullYear();
    const key = `${year}-${pad2(month + 1)}`;
    const last = spans.at(-1);
    if (last?.key === key) last.length++;
    else spans.push({ key, label: `${MONTH_NAMES[month]} ${year}`, length: 1 });
  }
  return spans;
}

/** Divide as colunas em blocos por mês, na ordem em que aparecem. */
export function monthSegments(days: readonly ScheduleDay[]): MonthSegment[] {
  const segments: { key: string; month: number; year: number; days: ScheduleDay[] }[] = [];
  for (const day of days) {
    const month = day.date.getMonth() + 1;
    const year = day.date.getFullYear();
    const key = `${year}-${pad2(month)}`;
    const last = segments.at(-1);
    if (last?.key === key) last.days.push(day);
    else segments.push({ key, month, year, days: [day] });
  }
  return segments;
}

/** Primeiro e último dia do mês (mês de 1 a 12). */
export function monthRange(year: number, month: number): { start: Date; end: Date } {
  return { start: createDate(year, month, 1)!, end: new Date(year, month, 0) };
}

/** Quantidade de meses do atalho "3 meses". */
export const QUARTER_MONTHS = 3;

/** Atalhos de período da programação. `custom` = intervalo escolhido livremente. */
export type PeriodKind = 'month' | 'quarter' | 'year' | 'custom';

/** Do primeiro dia do mês informado ao último dia do terceiro mês (mês de 1 a 12). */
export function quarterRange(year: number, month: number): { start: Date; end: Date } {
  return {
    start: new Date(year, month - 1, 1),
    end: new Date(year, month - 1 + QUARTER_MONTHS, 0),
  };
}

/** Indica se o intervalo são exatamente 3 meses inteiros (pode atravessar o ano). */
export function isThreeMonths(start: Date, end: Date): boolean {
  const expected = quarterRange(start.getFullYear(), start.getMonth() + 1);
  return start.getDate() === 1 && toDayNumber(end) === toDayNumber(expected.end);
}

/** Identifica o atalho correspondente ao intervalo. */
export function periodKind(start: Date, end: Date): PeriodKind {
  if (isWholeYear(start, end)) return 'year';
  if (isWholeMonth(start, end)) return 'month';
  if (isThreeMonths(start, end)) return 'quarter';
  return 'custom';
}

/** Primeiro e último dia do ano. */
export function yearRange(year: number): { start: Date; end: Date } {
  return { start: new Date(year, 0, 1), end: new Date(year, 11, 31) };
}

/** Indica se o intervalo corresponde exatamente a um ano inteiro. */
export function isWholeYear(start: Date, end: Date): boolean {
  return (
    start.getMonth() === 0 &&
    start.getDate() === 1 &&
    end.getFullYear() === start.getFullYear() &&
    end.getMonth() === 11 &&
    end.getDate() === 31
  );
}

/** Indica se o intervalo corresponde exatamente a um mês inteiro. */
export function isWholeMonth(start: Date, end: Date): boolean {
  const range = monthRange(start.getFullYear(), start.getMonth() + 1);
  return start.getDate() === 1 && toDayNumber(end) === toDayNumber(range.end);
}

/**
 * Para cada matrícula, os dias do intervalo cobertos por algum período, com a marcação de
 * início e fim de cada trecho contínuo. Períodos fora do intervalo são ignorados e períodos
 * sobrepostos se unem.
 */
export function coverage(
  periods: readonly SchedulePeriod[],
  days: readonly ScheduleDay[],
): Map<string, Map<number, CellMark>> {
  const result = new Map<string, Map<number, CellMark>>();
  if (days.length === 0) return result;
  const first = days[0].key;
  const last = days[days.length - 1].key;

  interface DayInfo {
    confirmed: boolean;
    labels: string[];
  }
  const covered = new Map<string, Map<number, DayInfo>>();
  for (const period of periods) {
    const from = Math.max(toDayNumber(period.start), first);
    const to = Math.min(toDayNumber(period.end), last);
    if (from > to) continue;
    const registration = period.registration.trim();
    let dayMap = covered.get(registration);
    if (!dayMap) covered.set(registration, (dayMap = new Map()));
    for (let key = from; key <= to; key++) {
      let info = dayMap.get(key);
      if (!info) dayMap.set(key, (info = { confirmed: false, labels: [] }));
      if (!period.pending) info.confirmed = true;
      if (period.label && !info.labels.includes(period.label)) info.labels.push(period.label);
    }
  }

  for (const [registration, dayMap] of covered) {
    const marks = new Map<number, CellMark>();
    for (const [key, info] of dayMap) {
      marks.set(key, {
        first: !dayMap.has(key - 1),
        last: !dayMap.has(key + 1),
        pending: !info.confirmed,
        label: info.labels.join(' · '),
      });
    }
    result.set(registration, marks);
  }
  return result;
}

/** Data no formato `yyyy-MM-dd`, usado nos parâmetros da URL. */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
