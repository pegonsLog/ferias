import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { map, startWith } from 'rxjs';

import { EmployeeRepository } from '../../core/data/employee-repository';
import { VacationPlanRepository } from '../../core/data/vacation-plan-repository';
import { describeError } from '../../core/errors';
import { formatDate, formatDayCount, parseDate, toDayNumber, today } from '../../domain/dates';
import { Employee, employeeLabel, filterByNameOrRegistration } from '../../domain/employee';
import {
  MAX_PERIODS,
  PLAN_STATUS_LABELS,
  PLAN_STATUSES,
  PeriodInput,
  PlanStatus,
  VacationPlan,
  VacationPlanData,
  periodDays,
  periodIssues,
  planYears,
  suggestedAcquisitionEnd,
} from '../../domain/vacation-plan';
import { guardDialogClose } from '../../shared/ui/dialog-guard';
import { NotificationService } from '../../shared/ui/notification-service';

export interface PlanFormData {
  /** Marcação em edição. Sem este campo, o formulário é de inclusão. */
  readonly plan?: VacationPlan;
  /** Valores iniciais na inclusão (ex.: a partir de uma linha "Não entregue"). */
  readonly registration?: string;
  readonly year?: number;
}

export interface PlanFormResult {
  readonly created: boolean;
  readonly name: string;
}

type EmployeeValue = Employee | string | null;

/** O campo precisa conter um funcionário escolhido da lista, não só texto digitado. */
const employeeSelected: ValidatorFn = (control: AbstractControl): ValidationErrors | null =>
  typeof control.value === 'string' && control.value.trim() ? { employeeNotSelected: true } : null;

/** Funcionário "virtual" para marcações de quem não está mais cadastrado. */
function employeeFromPlan(plan: VacationPlan): Employee {
  return {
    id: '',
    registration: plan.registration,
    name: plan.name,
    office: '',
    shift: '',
    admission: '',
    admission2: '',
    active: true,
  };
}

interface PlanFormValue {
  readonly markedAt: Date | null;
  readonly year: number;
  readonly employee: EmployeeValue;
  readonly acquisitionStart: Date | null;
  readonly acquisitionEnd: Date | null;
  readonly advance13: boolean;
  readonly sellThird: boolean;
  readonly installmentDiscount: boolean;
  readonly splitPeriod: boolean;
  readonly status: PlanStatus;
  readonly p1Start: Date | null;
  readonly p1End: Date | null;
  readonly p2Start: Date | null;
  readonly p2End: Date | null;
  readonly p3Start: Date | null;
  readonly p3End: Date | null;
}

@Component({
  selector: 'app-plan-form-dialog',
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatAutocompleteModule,
    MatDatepickerModule,
    MatButtonToggleModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './plan-form-dialog.html',
  styleUrl: './plan-form-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanFormDialog {
  private readonly data = inject<PlanFormData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<PlanFormDialog, PlanFormResult>>(MatDialogRef);
  private readonly employeeRepository = inject(EmployeeRepository);
  private readonly planRepository = inject(VacationPlanRepository);
  private readonly notifications = inject(NotificationService);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly plan = this.data.plan;
  protected readonly editing = !!this.plan;
  protected readonly statuses = PLAN_STATUSES;
  protected readonly statusLabels = PLAN_STATUS_LABELS;
  protected readonly minDate = new Date(1950, 0, 1);
  protected readonly maxDate = new Date(2100, 11, 31);
  protected readonly years = planYears(this.planRepository.plans(), today());
  protected readonly saving = signal(false);
  protected readonly formatDayCount = formatDayCount;
  protected readonly yesNo = [
    { value: true, label: 'Sim' },
    { value: false, label: 'Não' },
  ];

  /** Opções do campo de funcionário: só ativos na inclusão. */
  private readonly employees = computed(() =>
    this.employeeRepository.employees().filter((employee) => this.editing || employee.active),
  );

  protected readonly form = this.fb.group(
    {
      markedAt: this.fb.control<Date | null>(
        this.plan ? parseDate(this.plan.markedAt) : today(),
        Validators.required,
      ),
      year: this.fb.control<number>(
        this.plan?.year || this.data.year || today().getFullYear(),
        Validators.required,
      ),
      employee: this.fb.control<EmployeeValue>(this.initialEmployee(), [
        Validators.required,
        employeeSelected,
      ]),
      acquisitionStart: this.fb.control<Date | null>(
        parseDate(this.plan?.acquisitionStart),
        Validators.required,
      ),
      acquisitionEnd: this.fb.control<Date | null>(
        parseDate(this.plan?.acquisitionEnd),
        Validators.required,
      ),
      advance13: this.fb.control(this.plan?.advance13 ?? false),
      sellThird: this.fb.control(this.plan?.sellThird ?? false),
      installmentDiscount: this.fb.control(this.plan?.installmentDiscount ?? false),
      splitPeriod: this.fb.control(this.plan?.splitPeriod ?? false),
      status: this.fb.control<PlanStatus>(this.plan?.status ?? 'pendente'),
      ...this.periodControls(),
    },
    { validators: (group) => this.formValidator(group) },
  );

  private readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue() as PlanFormValue),
    ),
    { requireSync: true },
  );

  protected readonly employeeOptions = computed(() => {
    const value = this.value().employee;
    return filterByNameOrRegistration(this.employees(), typeof value === 'string' ? value : '');
  });
  protected readonly selectedEmployee = computed(() => {
    const value = this.value().employee;
    return value && typeof value === 'object' ? value : null;
  });

  /** Os três períodos aparecem sempre; o funcionário usa 1, 2 ou 3. */
  protected readonly periodSlots = [1, 2, 3] as const;
  protected readonly periodDays = computed(() => {
    const v = this.value();
    return [
      periodDays(v.p1Start, v.p1End),
      periodDays(v.p2Start, v.p2End),
      periodDays(v.p3Start, v.p3End),
    ];
  });
  protected readonly totalDays = computed(() =>
    this.periodDays().reduce((total, days) => total + days, 0),
  );

  /** Mensagens dos problemas do formulário que não pertencem a um único campo. */
  protected readonly issues = computed(() => {
    this.value();
    return (this.form.errors?.['issues'] as string[] | undefined) ?? [];
  });

  protected readonly requestClose = guardDialogClose(() => this.form.dirty);

  /** Sugestão automática do fim do aquisitivo enquanto o usuário não o alterar. */
  private autoAcquisitionEnd: number | null = null;

  constructor() {
    this.form.controls.acquisitionStart.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((start) => {
        const endControl = this.form.controls.acquisitionEnd;
        const end = endControl.value;
        const untouched =
          !end ||
          (this.autoAcquisitionEnd !== null && toDayNumber(end) === this.autoAcquisitionEnd);
        if (!start || !untouched) return;
        const suggested = suggestedAcquisitionEnd(start);
        this.autoAcquisitionEnd = toDayNumber(suggested);
        endControl.setValue(suggested);
      });
  }

  protected displayEmployee(value: EmployeeValue): string {
    if (!value) return '';
    return typeof value === 'string' ? value : employeeLabel(value);
  }

  protected employeeError(): string {
    const control = this.form.controls.employee;
    if (control.hasError('required')) return 'Selecione o funcionário.';
    if (control.hasError('employeeNotSelected')) return 'Escolha um funcionário da lista.';
    return '';
  }

  protected dateError(name: 'markedAt' | 'acquisitionStart' | 'acquisitionEnd'): string {
    const control = this.form.controls[name];
    if (control.hasError('matDatepickerParse')) return 'Data inválida. Use dd/mm/aaaa.';
    if (control.hasError('matDatepickerMin') || control.hasError('matDatepickerMax')) {
      return 'Data fora do intervalo permitido.';
    }
    if (control.hasError('required')) return 'Informe a data.';
    return '';
  }

  /**
   * O Material só revalida a outra ponta do período quando a data vem do calendário; ao digitar,
   * revalidamos manualmente para não deixar um erro "preso".
   */
  protected revalidate(name: string): void {
    this.form.get(name)?.updateValueAndValidity();
  }

  protected save(): Promise<void> {
    return this.submit();
  }

  private async submit(): Promise<void> {
    if (this.saving()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue() as PlanFormValue;
    const chosen = value.employee as Employee;
    const employee = this.employeeRepository.findByRegistration(chosen.registration) ?? chosen;
    const inputs = this.periodInputs(value);
    const data: VacationPlanData = {
      markedAt: formatDate(value.markedAt),
      year: value.year,
      registration: employee.registration,
      name: employee.name,
      acquisitionStart: formatDate(value.acquisitionStart),
      acquisitionEnd: formatDate(value.acquisitionEnd),
      advance13: value.advance13,
      sellThird: value.sellThird,
      installmentDiscount: value.installmentDiscount,
      splitPeriod: value.splitPeriod,
      periods: inputs.map((period) => ({
        start: formatDate(period.start),
        end: formatDate(period.end),
      })),
      status: value.status,
    };

    this.saving.set(true);
    try {
      if (this.plan) await this.planRepository.update(this.plan.id, data);
      else await this.planRepository.create(data);
      this.ref.close({ created: !this.plan, name: data.name });
    } catch (error) {
      this.notifications.error(describeError(error, 'Não foi possível salvar a marcação.'));
    } finally {
      this.saving.set(false);
    }
  }

  private periodControls() {
    const initial = this.plan?.periods ?? [];
    const date = (index: number, field: 'start' | 'end') =>
      this.fb.control<Date | null>(parseDate(initial[index]?.[field]));
    return {
      p1Start: date(0, 'start'),
      p1End: date(0, 'end'),
      p2Start: date(1, 'start'),
      p2End: date(1, 'end'),
      p3Start: date(2, 'start'),
      p3End: date(2, 'end'),
    };
  }

  private periodInputs(value: PlanFormValue): PeriodInput[] {
    return [
      { start: value.p1Start, end: value.p1End },
      { start: value.p2Start, end: value.p2End },
      { start: value.p3Start, end: value.p3End },
    ];
  }

  private initialEmployee(): EmployeeValue {
    if (this.plan) {
      return (
        this.employeeRepository.findByRegistration(this.plan.registration) ??
        employeeFromPlan(this.plan)
      );
    }
    return this.data.registration
      ? (this.employeeRepository.findByRegistration(this.data.registration) ?? null)
      : null;
  }

  /** Regras que envolvem mais de um campo; as mensagens aparecem no fim do formulário. */
  private formValidator(group: AbstractControl): ValidationErrors | null {
    const value = (group as FormGroup).getRawValue() as PlanFormValue;
    const issues: string[] = [];

    if (
      value.acquisitionStart &&
      value.acquisitionEnd &&
      toDayNumber(value.acquisitionEnd) < toDayNumber(value.acquisitionStart)
    ) {
      issues.push('O fim do período aquisitivo deve ser posterior ao início.');
    }

    const employee = value.employee;
    if (
      employee &&
      typeof employee === 'object' &&
      value.year &&
      this.planRepository.exists(employee.registration, value.year, this.plan?.id)
    ) {
      issues.push(`${employee.name} já tem marcação de férias em ${value.year}.`);
    }

    // "Marcado" exige o 1º período (o 2º e o 3º são opcionais); "Pendente" aceita sem datas.
    const required = value.status === 'marcado' ? 1 : 0;
    issues.push(...periodIssues(this.periodInputs(value).slice(0, MAX_PERIODS), required));

    return issues.length ? { issues } : null;
  }
}
