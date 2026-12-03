import { NgTemplateOutlet } from '@angular/common';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';

import { MONTH_NAMES } from '../../domain/dates';
import {
  CategoryTone,
  CellMark,
  SchedulePeriod,
  ScheduleRow,
  categoryColors,
  coverage,
  monthSegments,
  sortScheduleRows,
  monthSpans,
  scheduleDays,
} from '../../domain/schedule';

/**
 * Grade de programação de férias: matrícula, nome, turno, cargo e uma coluna por dia do intervalo
 * (dia da semana + dia do mês), com fins de semana destacados. Aceita até um ano inteiro.
 * Turno e cargo recebem uma cor por valor.
 * As linhas são ordenadas por turno, cargo e nome.
 * Os períodos informados em `periods` são pintados na linha do funcionário correspondente.
 *
 * Na tela é uma tabela única com rolagem; na impressão, vira uma tabela por mês, cada uma em
 * sua página (um ano não caberia numa folha).
 */
@Component({
  selector: 'app-schedule-grid',
  imports: [NgTemplateOutlet],
  templateUrl: './schedule-grid.html',
  styleUrl: './schedule-grid.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleGrid {
  readonly rows = input.required<readonly ScheduleRow[]>();
  readonly start = input.required<Date>();
  readonly end = input.required<Date>();
  /** Períodos a colorir (ex.: férias escolhidas por cada funcionário). */
  readonly periods = input<readonly SchedulePeriod[]>([]);
  /**
   * Linhas usadas para distribuir as cores de turno e cargo. Passe a lista completa (sem
   * filtros) para que cada valor mantenha a mesma cor ao filtrar. Padrão: as próprias linhas.
   */
  readonly colorRows = input<readonly ScheduleRow[] | undefined>(undefined);

  protected readonly sortedRows = computed(() => sortScheduleRows(this.rows()));
  protected readonly days = computed(() => scheduleDays(this.start(), this.end()));
  protected readonly months = computed(() => monthSpans(this.days()));
  /** Com mais de um mês, mostra uma linha extra com o nome de cada mês. */
  protected readonly showMonths = computed(() => this.months().length > 1);
  protected readonly segments = computed(() =>
    monthSegments(this.days()).map((segment) => ({
      ...segment,
      label: `${MONTH_NAMES[segment.month - 1]} ${segment.year}`,
    })),
  );
  private readonly marks = computed(() => coverage(this.periods(), this.days()));

  private readonly paletteRows = computed(() => this.colorRows() ?? this.rows());
  private readonly offices = computed(() =>
    categoryColors(this.paletteRows().map((row) => row.office)),
  );
  private readonly shifts = computed(() =>
    categoryColors(this.paletteRows().map((row) => row.shift)),
  );

  /** Ativo enquanto o navegador monta a impressão (troca a tabela única pelos blocos mensais). */
  protected readonly printing = signal(false);

  constructor() {
    const appRef = inject(ApplicationRef);
    const view = typeof window === 'undefined' ? null : window;
    // O navegador captura a página logo após `beforeprint`; por isso a troca é feita de
    // forma síncrona com `tick()`, antes da captura.
    const before = () => {
      this.printing.set(true);
      appRef.tick();
    };
    const after = () => this.printing.set(false);
    view?.addEventListener('beforeprint', before);
    view?.addEventListener('afterprint', after);
    inject(DestroyRef).onDestroy(() => {
      view?.removeEventListener('beforeprint', before);
      view?.removeEventListener('afterprint', after);
    });
  }

  protected officeTone(office: string): CategoryTone {
    return this.offices().toneOf(office);
  }

  protected shiftTone(shift: string): CategoryTone {
    return this.shifts().toneOf(shift);
  }

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /**
   * Rola a página até a grade ficar centralizada na vertical, na área visível abaixo da
   * barra superior fixa.
   */
  frame(): void {
    const grid = this.host.querySelector<HTMLElement>('.grid-scroll');
    if (!grid) return;
    const scroller =
      this.host.closest<HTMLElement>('.mat-drawer-content') ?? document.scrollingElement;
    const topbar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    const visibleHeight = window.innerHeight - Math.max(0, topbar);
    const rect = grid.getBoundingClientRect();
    const target = Math.max(0, topbar) + (visibleHeight - rect.height) / 2;
    scroller?.scrollBy({ top: rect.top - target, behavior: 'smooth' });
  }

  /**
   * Quantas pessoas da grade (respeitando os filtros) estão de férias em cada dia,
   * separando marcadas e pendentes.
   */
  protected readonly dayTotals = computed(() => {
    const totals = new Map<number, { total: number; pending: number }>();
    const marks = this.marks();
    for (const row of this.sortedRows()) {
      const rowMarks = marks.get(row.registration.trim());
      if (!rowMarks) continue;
      for (const [key, mark] of rowMarks) {
        const day = totals.get(key) ?? { total: 0, pending: 0 };
        day.total++;
        if (mark.pending) day.pending++;
        totals.set(key, day);
      }
    }
    return totals;
  });

  protected dayTotal(key: number): number {
    return this.dayTotals().get(key)?.total ?? 0;
  }

  /** Dica da célula de total: "3 em férias: 2 marcadas, 1 pendente". */
  protected dayTotalLabel(key: number): string | null {
    const day = this.dayTotals().get(key);
    if (!day) return null;
    const marked = day.total - day.pending;
    const parts = [
      marked ? `${marked} ${marked === 1 ? 'marcada' : 'marcadas'}` : '',
      day.pending ? `${day.pending} ${day.pending === 1 ? 'pendente' : 'pendentes'}` : '',
    ].filter(Boolean);
    return `${day.total} em férias: ${parts.join(', ')}`;
  }

  protected mark(registration: string, key: number): CellMark | undefined {
    return this.marks().get(registration.trim())?.get(key);
  }
}
