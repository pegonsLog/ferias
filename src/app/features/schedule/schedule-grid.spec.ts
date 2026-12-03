import { SchedulePeriod } from '../../domain/schedule';
import { TestBed } from '@angular/core/testing';

import { ScheduleGrid } from './schedule-grid';

const d = (year: number, month: number, day: number) => new Date(year, month - 1, day);

async function render(start: Date, end: Date, periods: SchedulePeriod[] = []) {
  const fixture = TestBed.createComponent(ScheduleGrid);
  fixture.componentRef.setInput('rows', [
    { registration: '63', name: 'Florindo Peroni Filho', office: 'Fiscal', shift: 'Manhã' },
    { registration: '722', name: 'Dário Antônio Leite', office: 'Motorista', shift: 'Manhã' },
  ]);
  fixture.componentRef.setInput('start', start);
  fixture.componentRef.setInput('end', end);
  fixture.componentRef.setInput('periods', periods);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('ScheduleGrid', () => {
  it('monta matrícula, nome e uma coluna por dia com dia da semana e dia do mês', async () => {
    const el = await render(d(2027, 8, 1), d(2027, 8, 31));
    const weekdays = [...el.querySelectorAll('.grid__weekdays .day')].map((th) =>
      th.textContent!.trim(),
    );
    const numbers = [...el.querySelectorAll('.grid__numbers .day')].map((th) =>
      th.textContent!.trim(),
    );

    expect(weekdays).toHaveLength(31);
    expect(weekdays.slice(0, 3)).toEqual(['Dom', 'Seg', 'Ter']);
    expect(numbers.slice(0, 3)).toEqual(['1', '2', '3']);
    expect(el.querySelector('.grid__months')).toBeNull();

    const firstRow = el.querySelectorAll('tbody tr')[0];
    expect(firstRow.querySelector('.col-reg')!.textContent!.trim()).toBe('63');
    expect(firstRow.querySelector('.col-name')!.textContent!.trim()).toBe('Florindo Peroni Filho');
    expect(firstRow.querySelectorAll('.cell')).toHaveLength(31);
    expect(firstRow.querySelectorAll('.cell--weekend')).toHaveLength(9);
  });

  it('mostra a linha dos meses quando o intervalo atravessa meses', async () => {
    const el = await render(d(2027, 8, 25), d(2027, 9, 5));
    const months = [...el.querySelectorAll('.grid__months .month')].map((th) => ({
      label: th.textContent!.trim(),
      span: th.getAttribute('colspan'),
    }));
    expect(months).toEqual([
      { label: 'Agosto 2027', span: '7' },
      { label: 'Setembro 2027', span: '5' },
    ]);
  });

  it('mostra turno e cargo, nessa ordem, coloridos por valor', async () => {
    const el = await render(d(2027, 8, 1), d(2027, 8, 31));
    const [florindo, dario] = el.querySelectorAll('tbody tr');
    const bg = (row: Element, cls: string) =>
      (row.querySelector(cls) as HTMLElement).style.background;

    expect(florindo.querySelector('.col-office')!.textContent!.trim()).toBe('Fiscal');
    expect(dario.querySelector('.col-shift')!.textContent!.trim()).toBe('Manhã');
    expect(bg(florindo, '.col-office')).not.toBe(bg(dario, '.col-office'));
    expect(bg(florindo, '.col-shift')).toBe(bg(dario, '.col-shift'));
    const headers = [...el.querySelectorAll('thead .col-title')].map((th) =>
      th.textContent!.trim(),
    );
    expect(headers).toEqual(['Mat.', 'Nome', 'Turno', 'Cargo']);
    const cells = [...florindo.querySelectorAll('.col-fixed')].map((cell) =>
      cell.textContent!.trim(),
    );
    expect(cells).toEqual(['63', 'Florindo Peroni Filho', 'Manhã', 'Fiscal']);
    expect(el.querySelector('.legend')).toBeNull();
  });

  it('ordena as linhas por turno, cargo e nome', async () => {
    const fixture = TestBed.createComponent(ScheduleGrid);
    fixture.componentRef.setInput('rows', [
      { registration: '1', name: 'Bia', office: 'Motorista', shift: 'Noite' },
      { registration: '2', name: 'Caio', office: 'Motorista', shift: 'Manhã' },
      { registration: '3', name: 'Ana', office: 'Coletor', shift: 'Manhã' },
      { registration: '4', name: 'Aldo', office: 'Motorista', shift: 'Manhã' },
    ]);
    fixture.componentRef.setInput('start', d(2027, 8, 1));
    fixture.componentRef.setInput('end', d(2027, 8, 3));
    await fixture.whenStable();
    const names = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('tbody .col-name'),
    ].map((cell) => cell.textContent!.trim());
    expect(names).toEqual(['Ana', 'Aldo', 'Caio', 'Bia']);
  });

  it('mantém as cores ao filtrar quando recebe a lista completa em colorRows', async () => {
    const all = [
      { registration: '1', name: 'A', office: 'Auxiliar', shift: 'Comercial' },
      { registration: '2', name: 'B', office: 'Coletor', shift: 'Manhã' },
    ];
    const fixture = TestBed.createComponent(ScheduleGrid);
    fixture.componentRef.setInput('rows', all);
    fixture.componentRef.setInput('start', d(2027, 8, 1));
    fixture.componentRef.setInput('end', d(2027, 8, 2));
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const colorOfColetor = () =>
      (el.querySelector('tbody tr:last-child .col-office') as HTMLElement).style.background;
    const before = colorOfColetor();

    fixture.componentRef.setInput('rows', [all[1]]);
    fixture.componentRef.setInput('colorRows', all);
    await fixture.whenStable();
    expect(el.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(colorOfColetor()).toBe(before);
  });

  it('totaliza por dia as pessoas em férias (marcadas e pendentes)', async () => {
    const el = await render(d(2027, 8, 1), d(2027, 8, 10), [
      { registration: '63', start: d(2027, 8, 2), end: d(2027, 8, 5) },
      { registration: '722', start: d(2027, 8, 4), end: d(2027, 8, 6), pending: true },
    ]);
    const totals = [...el.querySelectorAll('.grid__totals .total')].map((cell) =>
      cell.textContent!.trim(),
    );
    expect(totals).toEqual(['', '1', '1', '2', '2', '1', '', '', '', '']);
    const fourth = el.querySelectorAll('.grid__totals .total')[3] as HTMLElement;
    expect(fourth.title).toBe('2 em férias: 1 marcada, 1 pendente');
    expect(el.querySelector('.grid__totals .col-totals')!.textContent!.trim()).toBe('Em férias');
  });

  it('colore o período do funcionário como barra contínua', async () => {
    const el = await render(d(2027, 8, 1), d(2027, 8, 31), [
      { registration: '63', start: d(2027, 8, 4), end: d(2027, 8, 13) },
    ]);
    const [florindo, dario] = el.querySelectorAll('tbody tr');
    const on = [...florindo.querySelectorAll('.cell')]
      .map((cell, index) => (cell.classList.contains('cell--on') ? index + 1 : 0))
      .filter(Boolean);

    expect(on).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(florindo.querySelectorAll('.cell')[3].classList.contains('cell--first')).toBe(true);
    expect(florindo.querySelectorAll('.cell')[12].classList.contains('cell--last')).toBe(true);
    expect(dario.querySelectorAll('.cell--on')).toHaveLength(0);
  });
});
