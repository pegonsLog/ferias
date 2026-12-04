import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSortModule } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { EmployeeRepository } from '../../core/data/employee-repository';
import { VacationPlanRepository } from '../../core/data/vacation-plan-repository';
import { describeError } from '../../core/errors';
import { parseDate, toDayNumber, toYear, today } from '../../domain/dates';
import { SortAccessors, SortState, sortRows } from '../../domain/sort';
import {
  PLAN_STATUS_LABELS,
  PlanListStatus,
  PlanRow,
  countByStatus,
  describePeriods,
  filterPlanRows,
  planRows,
  planYears,
  totalPlanDays,
} from '../../domain/vacation-plan';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { EmptyState } from '../../shared/ui/empty-state';
import { NotificationService } from '../../shared/ui/notification-service';
import { PageHeader } from '../../shared/ui/page-header';
import { VisibleRows } from '../../shared/ui/visible-rows';
import type { PlanFormData, PlanFormResult } from './plan-form-dialog';
import { PlanSheet, PlanSheetEmployee } from './plan-sheet';

const STATUS_ORDER: readonly PlanListStatus[] = ['nao-entregue', 'pendente', 'marcado'];

const STATUS_TONE: Readonly<Record<PlanListStatus, string>> = {
  marcado: 'badge--success',
  pendente: 'badge--warning',
  'nao-entregue': 'badge--danger',
};

const STATUS_PARAM = new Set<string>(STATUS_ORDER);

const ACCESSORS: SortAccessors<PlanRow> = {
  status: (row) => STATUS_ORDER.indexOf(row.status),
  registration: (row) => row.registration,
  name: (row) => row.name,
  markedAt: (row) => {
    const date = parseDate(row.plan?.markedAt);
    return date ? toDayNumber(date) : null;
  },
  days: (row) => (row.plan ? totalPlanDays(row.plan) : null),
};

const yesNo = (value: boolean) => (value ? 'Sim' : 'Não');

/**
 * Marcação de férias: lista do ano com todas as marcações e quem ainda não entregou.
 * Filtros na URL (`?ano=2027&situacao=nao-entregue&nome=...&matricula=...`).
 */
@Component({
  selector: 'app-plans-page',
  imports: [
    DatePipe,
    MatTableModule,
    MatSortModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatProgressBarModule,
    PageHeader,
    EmptyState,
    VisibleRows,
    PlanSheet,
  ],
  templateUrl: './plans-page.html',
  styleUrl: './plans-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeprint)': 'issuedAt.set(now())',
    '(window:afterprint)': 'sheets.set([])',
  },
})
export class PlansPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly plans = inject(VacationPlanRepository);
  private readonly employees = inject(EmployeeRepository);
  private readonly dialog = inject(MatDialog);
  private readonly confirm = inject(ConfirmService);
  private readonly notifications = inject(NotificationService);
  private readonly injector = inject(Injector);

  protected readonly columns = [
    'status',
    'registration',
    'name',
    'markedAt',
    'acquisition',
    'periods',
    'days',
    'actions',
  ];
  protected readonly statusLabels = PLAN_STATUS_LABELS;
  protected readonly statusOrder = STATUS_ORDER;
  protected readonly loading = computed(
    () => this.plans.status() === 'loading' || this.employees.status() === 'loading',
  );
  protected readonly failed = computed(
    () => this.plans.status() === 'error' || this.employees.status() === 'error',
  );

  // Filtros (iniciados pela URL e mantidos nela).
  private readonly initial = this.route.snapshot.queryParamMap;
  protected readonly year = signal(toYear(this.initial.get('ano')) ?? today().getFullYear());
  protected readonly registration = signal(this.initial.get('matricula') ?? '');
  protected readonly name = signal(this.initial.get('nome') ?? '');
  protected readonly status = signal<PlanListStatus | null>(
    STATUS_PARAM.has(this.initial.get('situacao') ?? '')
      ? (this.initial.get('situacao') as PlanListStatus)
      : null,
  );
  protected readonly sort = signal<SortState>({ active: 'name', direction: 'asc' });

  protected readonly years = computed(() => planYears(this.plans.plans(), today()));
  private readonly yearRows = computed(() =>
    planRows(this.plans.plans(), this.employees.employees(), this.year()),
  );
  /** Contagem por situação considerando matrícula e nome (para os atalhos de situação). */
  protected readonly counts = computed(() =>
    countByStatus(
      filterPlanRows(this.yearRows(), {
        registration: this.registration(),
        name: this.name(),
        status: null,
      }),
    ),
  );
  protected readonly rows = computed(() =>
    sortRows(
      filterPlanRows(this.yearRows(), {
        registration: this.registration(),
        name: this.name(),
        status: this.status(),
      }),
      this.sort(),
      ACCESSORS,
    ),
  );
  protected readonly total = computed(() => this.yearRows().length);
  protected readonly hasFilters = computed(
    () => !!this.registration().trim() || !!this.name().trim() || !!this.status(),
  );

  /** Descrição dos filtros para a impressão. */
  protected readonly printFilters = computed(() =>
    [
      this.status() ? `Situação: ${PLAN_STATUS_LABELS[this.status()!]}` : '',
      this.registration().trim() ? `Matrícula: ${this.registration().trim()}` : '',
      this.name().trim() ? `Nome: ${this.name().trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  );

  protected readonly issuedAt = signal(new Date());
  protected readonly now = () => new Date();

  protected statusLabel(status: PlanListStatus): string {
    return PLAN_STATUS_LABELS[status];
  }

  protected statusTone(status: PlanListStatus): string {
    return STATUS_TONE[status];
  }

  protected periods(row: PlanRow): string {
    return row.plan ? describePeriods(row.plan) : '';
  }

  protected days(row: PlanRow): number {
    return row.plan ? totalPlanDays(row.plan) : 0;
  }

  /** Resumo das escolhas: "13º: Sim · 1/3: Não · Parcelar: Não". */
  protected options(row: PlanRow): string {
    const plan = row.plan;
    if (!plan) return '';
    return `13º: ${yesNo(plan.advance13)} · 1/3: ${yesNo(plan.sellThird)} · Parcelar: ${yesNo(plan.installmentDiscount)}`;
  }

  protected setYear(year: number): void {
    this.year.set(year);
    this.syncUrl();
  }

  protected setRegistration(value: string): void {
    this.registration.set(value);
    this.syncUrl();
  }

  protected setName(value: string): void {
    this.name.set(value);
    this.syncUrl();
  }

  /** Clicar na situação filtra; clicar de novo remove o filtro. */
  protected toggleStatus(status: PlanListStatus | null): void {
    this.status.set(this.status() === status ? null : status);
    this.syncUrl();
  }

  protected clearFilters(): void {
    this.registration.set('');
    this.name.set('');
    this.status.set(null);
    this.syncUrl();
  }

  protected print(): void {
    this.issuedAt.set(new Date());
    window.print();
  }

  /**
   * Formulários em branco para preencher à caneta (um por página). Enquanto houver folhas,
   * a impressão mostra só elas no lugar da lista; ao fechar a impressão, a lista volta.
   */
  protected readonly sheets = signal<readonly PlanSheetEmployee[]>([]);

  /** Um formulário por linha da lista, respeitando os filtros (ex.: só "Não entregue"). */
  protected printSheets(rows: readonly PlanRow[] = this.rows()): void {
    if (!rows.length) return;
    this.sheets.set(rows.map((row) => this.sheetEmployee(row)));
    afterNextRender(() => window.print(), { injector: this.injector });
  }

  private sheetEmployee(row: PlanRow): PlanSheetEmployee {
    const employee = this.employees.findByRegistration(row.registration);
    return {
      registration: row.registration,
      name: row.name,
      office: employee?.office ?? '',
      shift: employee?.shift ?? '',
      admission: employee?.admission ?? '',
    };
  }

  protected reload(): void {
    this.plans.reload();
    this.employees.reload();
  }

  protected async create(row?: PlanRow): Promise<void> {
    const result = await this.openForm({ registration: row?.registration, year: this.year() });
    if (result) this.notifications.success(`Marcação de ${result.name} registrada.`);
  }

  protected async edit(row: PlanRow): Promise<void> {
    if (!row.plan) return;
    const result = await this.openForm({ plan: row.plan });
    if (result) this.notifications.success(`Marcação de ${result.name} atualizada.`);
  }

  protected async remove(row: PlanRow): Promise<void> {
    const plan = row.plan;
    if (!plan) return;
    const confirmed = await this.confirm.confirm({
      title: 'Excluir marcação de férias',
      message: `Deseja realmente excluir a marcação de ${row.name} (Mat. ${row.registration}) de ${plan.year}?`,
      details:
        'Esta ação não pode ser desfeita. O funcionário voltará a aparecer como "Não entregue".',
      confirmText: 'Excluir',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await this.plans.remove(plan.id);
      this.notifications.success('Marcação excluída.');
    } catch (error) {
      this.notifications.error(describeError(error, 'Não foi possível excluir a marcação.'));
    }
  }

  private async openForm(data: PlanFormData): Promise<PlanFormResult | undefined> {
    const { PlanFormDialog } = await import('./plan-form-dialog');
    const ref = this.dialog.open<InstanceType<typeof PlanFormDialog>, PlanFormData, PlanFormResult>(
      PlanFormDialog,
      { data, width: '760px', autoFocus: data.plan ? 'dialog' : 'first-tabbable' },
    );
    return firstValueFrom(ref.afterClosed());
  }

  private syncUrl(): void {
    const text = (value: string) => value.trim() || null;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        ano: this.year(),
        matricula: text(this.registration()),
        nome: text(this.name()),
        situacao: this.status(),
      },
      replaceUrl: true,
    });
  }
}
