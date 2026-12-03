import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Params, Router } from '@angular/router';

import { EmployeeRepository } from '../../core/data/employee-repository';
import { VacationPlanRepository } from '../../core/data/vacation-plan-repository';
import {
  formatDate,
  inclusiveDays,
  monthName,
  parseDate,
  toDayNumber,
  today,
} from '../../domain/dates';
import {
  CategoryOption,
  MAX_SCHEDULE_DAYS,
  PeriodKind,
  ScheduleRow,
  categoryOptions,
  filterScheduleRows,
  monthRange,
  periodKind,
  quarterRange,
  toIsoDate,
  yearRange,
} from '../../domain/schedule';
import { planSchedulePeriods } from '../../domain/vacation-plan';
import { EmptyState } from '../../shared/ui/empty-state';
import { PageHeader } from '../../shared/ui/page-header';
import { ScheduleGrid } from './schedule-grid';

interface Range {
  readonly start: Date;
  readonly end: Date;
}

/** Período padrão: 3 meses a partir do mês atual. */
function defaultRange(): Range {
  const now = today();
  return quarterRange(now.getFullYear(), now.getMonth() + 1);
}

/** Intervalo do atalho escolhido, a partir do mês de `from`. */
function rangeOf(kind: Exclude<PeriodKind, 'custom'>, from: Date): Range {
  const year = from.getFullYear();
  const month = from.getMonth() + 1;
  if (kind === 'year') return yearRange(year);
  if (kind === 'quarter') return quarterRange(year, month);
  return monthRange(year, month);
}

/** Quantos meses as setas avançam em cada atalho (intervalo livre anda de mês em mês). */
const STEP_MONTHS: Readonly<Record<PeriodKind, number>> = {
  month: 1,
  quarter: 3,
  year: 12,
  custom: 1,
};

/** Filtros de turno e cargo guardados neste navegador. */
const FILTERS_STORAGE_KEY = 'ferias.programacao.filtros';
/** Painel de turnos e cargos recolhido (guardado neste navegador). */
const COLLAPSED_STORAGE_KEY = 'ferias.programacao.filtros-recolhidos';

interface SavedFilters {
  readonly turno: string[] | null;
  readonly cargo: string[] | null;
}

function asArray(value: string | string[] | undefined): string[] | null {
  if (value === undefined) return null;
  return Array.isArray(value) ? value : [value];
}

function validRange(start: Date | null, end: Date | null): start is Date {
  if (!start || !end) return false;
  const length = toDayNumber(end) - toDayNumber(start) + 1;
  return length >= 1 && length <= MAX_SCHEDULE_DAYS;
}

/** Grupo de filtro por caixas de seleção. */
type FilterGroup = 'shift' | 'office';

const GROUP_PARAM: Readonly<Record<FilterGroup, string>> = { shift: 'turno', office: 'cargo' };

/** Valor na URL que representa "nenhum selecionado" (`?turno=`). */
const NONE = '';

/**
 * Lê a seleção da URL: sem parâmetro = todos (`null`); `?turno=` = nenhum;
 * `?turno=manha&turno=noite` = só esses.
 */
function selectionFromParam(value: string | string[] | undefined): ReadonlySet<string> | null {
  if (value === undefined) return null;
  const values = Array.isArray(value) ? value : [value];
  return new Set(values.filter((item) => item !== NONE));
}

const maxLength = (group: AbstractControl): ValidationErrors | null => {
  const { start, end } = group.value as { start: Date | null; end: Date | null };
  return start && end && inclusiveDays(start, end) > MAX_SCHEDULE_DAYS ? { tooLong: true } : null;
};

/**
 * Programação de férias: grade diária de todos os funcionários no intervalo escolhido.
 * O intervalo e os filtros ficam na URL (`?inicio=2027-08-01&fim=2027-10-31&turno=manha`).
 * Sem período na URL, mostra 3 meses a partir do mês atual. Os turnos e cargos escolhidos
 * ficam guardados no navegador e são restaurados ao voltar para a página.
 */
@Component({
  selector: 'app-schedule-page',
  imports: [
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatDatepickerModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    PageHeader,
    EmptyState,
    ScheduleGrid,
  ],
  templateUrl: './schedule-page.html',
  styleUrl: './schedule-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SchedulePage {
  /** Parâmetros da URL (`yyyy-MM-dd`). */
  readonly inicio = input<string>();
  readonly fim = input<string>();
  /** Turnos e cargos escolhidos (chaves normalizadas; ausente = todos). */
  readonly turno = input<string | string[]>();
  readonly cargo = input<string | string[]>();

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly employees = inject(EmployeeRepository);
  private readonly plans = inject(VacationPlanRepository);
  private readonly storage = inject(DOCUMENT).defaultView?.localStorage ?? null;
  private readonly grid = viewChild(ScheduleGrid);

  protected readonly maxDays = MAX_SCHEDULE_DAYS;
  protected readonly status = computed(() => {
    const employees = this.employees.status();
    const plans = this.plans.status();
    if (employees === 'error' || plans === 'error') return 'error';
    return employees === 'loading' || plans === 'loading' ? 'loading' : 'ready';
  });

  /** Intervalo exibido: o da URL, se válido; senão, 3 meses a partir do mês atual. */
  protected readonly period = computed<Range>(() => {
    const start = parseDate(this.inicio());
    const end = parseDate(this.fim());
    return validRange(start, end) ? { start, end: end! } : defaultRange();
  });
  protected readonly kind = computed(() => periodKind(this.period().start, this.period().end));
  protected readonly dayCount = computed(() =>
    inclusiveDays(this.period().start, this.period().end),
  );

  /** Título no estilo da planilha: mês inteiro em destaque, ou o intervalo por extenso. */
  protected readonly title = computed(() => {
    const { start, end } = this.period();
    const month = (date: Date) => monthName(date.getMonth() + 1).toUpperCase();
    switch (this.kind()) {
      case 'year':
        return { month: '', year: String(start.getFullYear()), range: '' };
      case 'month':
        return { month: month(start), year: String(start.getFullYear()), range: '' };
      case 'quarter':
        // Ex.: "AGOSTO A OUTUBRO ... 2027" ou "NOVEMBRO/2027 A JANEIRO/2028".
        return start.getFullYear() === end.getFullYear()
          ? {
              month: `${month(start)} A ${month(end)}`,
              year: String(start.getFullYear()),
              range: '',
            }
          : {
              month: '',
              year: '',
              range: `${month(start)}/${start.getFullYear()} A ${month(end)}/${end.getFullYear()}`,
            };
    }
    return { month: '', year: '', range: `${formatDate(start)} a ${formatDate(end)}` };
  });

  /** Todos os funcionários ativos, antes dos filtros de turno e cargo. */
  protected readonly allRows = computed<ScheduleRow[]>(() =>
    this.employees
      .employees()
      // Funcionários desativados ficam fora da programação (os dados continuam no banco).
      .filter((employee) => employee.active && employee.registration)
      .map((employee) => ({
        registration: employee.registration,
        name: employee.name,
        office: employee.office,
        shift: employee.shift,
      })),
  );

  protected readonly shiftOptions = computed(() =>
    categoryOptions(this.allRows().map((row) => row.shift)),
  );
  protected readonly officeOptions = computed(() =>
    categoryOptions(this.allRows().map((row) => row.office)),
  );
  private readonly selectedShifts = computed(() => selectionFromParam(this.turno()));
  private readonly selectedOffices = computed(() => selectionFromParam(this.cargo()));

  protected readonly groups = computed(() => [
    this.group('shift', 'Turnos', this.shiftOptions(), this.selectedShifts()),
    this.group('office', 'Cargos', this.officeOptions(), this.selectedOffices()),
  ]);

  /** Períodos das marcações de férias, pintados na grade. */
  protected readonly periods = computed(() => planSchedulePeriods(this.plans.plans()));

  /** Linhas exibidas na grade. */
  protected readonly rows = computed(() =>
    filterScheduleRows(this.allRows(), this.selectedShifts(), this.selectedOffices()),
  );
  protected readonly filtered = computed(() => this.groups().some((group) => !group.all));

  /** Painel de turnos e cargos recolhido. */
  protected readonly collapsed = signal(this.storage?.getItem(COLLAPSED_STORAGE_KEY) === '1');

  /** Resumo exibido no cabeçalho do painel: "Todos os turnos · 2 de 4 cargos". */
  protected readonly panelSummary = computed(() =>
    this.groups()
      .map((group) => {
        const name = group.title.toLowerCase();
        if (group.all) return `Todos os ${name}`;
        const count = group.items.filter((item) => item.checked).length;
        return count === 0
          ? `Nenhum ${name.replace(/s$/, '')}`
          : `${count} de ${group.items.length} ${name}`;
      })
      .join(' · '),
  );

  /** Resumo impresso abaixo do título quando há filtro: "Turnos: Manhã, Noite · Cargos: todos". */
  protected readonly filterSummary = computed(() =>
    this.filtered()
      ? this.groups()
          .map((group) => `${group.title}: ${group.all ? 'todos' : group.chosen || 'nenhum'}`)
          .join(' · ')
      : '',
  );

  protected readonly range = new FormGroup(
    {
      start: new FormControl<Date | null>(null),
      end: new FormControl<Date | null>(null),
    },
    { validators: maxLength },
  );

  constructor() {
    this.restoreSavedFilters();

    // URL -> campos (inclusive ao voltar/avançar no navegador). O seletor de intervalo do
    // Material avisa a troca de início e fim separadamente; esses avisos são ignorados para não
    // gravar na URL um intervalo "misturado" (início novo com fim antigo).
    effect(() => {
      const { start, end } = this.period();
      untracked(() => {
        this.syncing = true;
        this.range.setValue({ start, end }, { emitEvent: false });
        this.syncing = false;
      });
    });

    // Campos -> URL, somente quando o intervalo estiver completo e válido. A leitura é feita
    // depois que as duas pontas do intervalo terminam de atualizar.
    this.range.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      if (this.syncing) return;
      queueMicrotask(() => this.applyRange());
    });
  }

  /** Indica que os campos estão sendo atualizados a partir da URL. */
  private syncing = false;

  private applyRange(): void {
    const { start, end } = this.range.getRawValue();
    if (!validRange(start ?? null, end ?? null)) return;
    const current = this.period();
    if (
      toDayNumber(start!) === toDayNumber(current.start) &&
      toDayNumber(end!) === toDayNumber(current.end)
    ) {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { inicio: toIsoDate(start!), fim: toIsoDate(end!) },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Rótulo das setas conforme o atalho ("Mês anterior", "3 meses anteriores"...). */
  protected readonly stepLabel = computed(() => {
    switch (this.kind()) {
      case 'year':
        return { prev: 'Ano anterior', next: 'Próximo ano' };
      case 'quarter':
        return { prev: '3 meses anteriores', next: 'Próximos 3 meses' };
      default:
        return { prev: 'Mês anterior', next: 'Próximo mês' };
    }
  });

  /** Atalhos Mês / 3 meses / Ano, a partir do mês de início do intervalo atual. */
  protected setKind(kind: Exclude<PeriodKind, 'custom'>): void {
    this.range.setValue(rangeOf(kind, this.period().start));
  }

  /** Avança ou recua 1, 3 ou 12 meses, conforme o atalho em uso. */
  protected shift(delta: number): void {
    const kind = this.kind();
    const { start } = this.period();
    const target = new Date(start.getFullYear(), start.getMonth() + delta * STEP_MONTHS[kind], 1);
    this.range.setValue(rangeOf(kind === 'custom' ? 'month' : kind, target));
  }

  /** Marca ou desmarca um turno/cargo. Marcando todos, a URL volta a ficar sem o filtro. */
  protected toggle(group: FilterGroup, key: string, checked: boolean): void {
    const options = this.optionsOf(group);
    const next = new Set(this.selectionOf(group) ?? options.map((option) => option.key));
    if (checked) next.add(key);
    else next.delete(key);
    this.setSelection(group, options.every((option) => next.has(option.key)) ? null : next);
  }

  /** "Todos": marca ou desmarca o grupo inteiro. */
  protected toggleAll(group: FilterGroup, checked: boolean): void {
    this.setSelection(group, checked ? null : new Set());
  }

  protected showAll(): void {
    this.navigate({ [GROUP_PARAM.shift]: null, [GROUP_PARAM.office]: null });
  }

  /** Recolhe ou expande o painel de turnos e cargos. */
  protected toggleCollapsed(): void {
    const collapsed = !this.collapsed();
    this.collapsed.set(collapsed);
    if (collapsed) this.storage?.setItem(COLLAPSED_STORAGE_KEY, '1');
    else this.storage?.removeItem(COLLAPSED_STORAGE_KEY);
  }

  /** Centraliza a grade na tela. */
  protected frame(): void {
    this.grid()?.frame();
  }

  protected print(): void {
    window.print();
  }

  protected reload(): void {
    this.employees.reload();
    this.plans.reload();
  }

  private group(
    id: FilterGroup,
    title: string,
    options: readonly CategoryOption[],
    selection: ReadonlySet<string> | null,
  ) {
    const items = options.map((option) => ({
      ...option,
      checked: !selection || selection.has(option.key),
    }));
    const checkedCount = items.filter((item) => item.checked).length;
    return {
      id,
      title,
      items,
      all: checkedCount === items.length,
      some: checkedCount > 0 && checkedCount < items.length,
      chosen: items
        .filter((item) => item.checked)
        .map((item) => item.label)
        .join(', '),
    };
  }

  private optionsOf(group: FilterGroup): readonly CategoryOption[] {
    return group === 'shift' ? this.shiftOptions() : this.officeOptions();
  }

  private selectionOf(group: FilterGroup): ReadonlySet<string> | null {
    return group === 'shift' ? this.selectedShifts() : this.selectedOffices();
  }

  private setSelection(group: FilterGroup, selection: ReadonlySet<string> | null): void {
    const value = selection === null ? null : selection.size ? [...selection] : [NONE];
    this.navigate({ [GROUP_PARAM[group]]: value });
  }

  /**
   * Sem turno/cargo na URL (ex.: entrando pelo menu), aplica a última escolha guardada.
   * Depois disso, toda mudança nos filtros é guardada; marcar "Todos" nos dois limpa o registro.
   */
  private restoreSavedFilters(): void {
    const params = this.route.snapshot.queryParamMap;
    const saved = this.readSavedFilters();
    let restoring = !!saved && !params.has(GROUP_PARAM.shift) && !params.has(GROUP_PARAM.office);
    if (restoring) {
      this.navigate({ [GROUP_PARAM.shift]: saved!.turno, [GROUP_PARAM.office]: saved!.cargo });
    }

    effect(() => {
      const current: SavedFilters = { turno: asArray(this.turno()), cargo: asArray(this.cargo()) };
      untracked(() => {
        // Ignora a leitura inicial (ainda sem os parâmetros restaurados).
        if (restoring) {
          if (current.turno === null && current.cargo === null) return;
          restoring = false;
        }
        this.saveFilters(current);
      });
    });
  }

  private readSavedFilters(): SavedFilters | null {
    try {
      const raw = this.storage?.getItem(FILTERS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<SavedFilters>;
      const list = (value: unknown) =>
        Array.isArray(value)
          ? value.filter((item): item is string => typeof item === 'string')
          : null;
      const result = { turno: list(parsed.turno), cargo: list(parsed.cargo) };
      return result.turno || result.cargo ? result : null;
    } catch {
      return null;
    }
  }

  private saveFilters(filters: SavedFilters): void {
    if (!filters.turno && !filters.cargo) this.storage?.removeItem(FILTERS_STORAGE_KEY);
    else this.storage?.setItem(FILTERS_STORAGE_KEY, JSON.stringify(filters));
  }

  private navigate(queryParams: Params): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
