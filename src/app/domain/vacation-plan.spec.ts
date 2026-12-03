import { Employee } from './employee';
import {
  VacationPlan,
  countByStatus,
  describePeriods,
  filterPlanRows,
  periodIssues,
  planFromRecord,
  planRows,
  planSchedulePeriods,
  planToRecord,
  planYears,
  acquisitionYears,
  totalPlanDays,
} from './vacation-plan';

const d = (year: number, month: number, day: number) => new Date(year, month - 1, day);

function plan(overrides: Partial<VacationPlan> = {}): VacationPlan {
  return {
    id: 'p1',
    markedAt: '10/11/2026',
    year: 2027,
    registration: '63',
    name: 'Florindo',
    acquisitionStart: 2026,
    acquisitionEnd: 2027,
    advance13: false,
    sellThird: false,
    installmentDiscount: false,
    splitPeriod: true,
    periods: [
      { start: '01/08/2027', end: '15/08/2027' },
      { start: '01/12/2027', end: '15/12/2027' },
      { start: '', end: '' },
    ],
    status: 'marcado',
    ...overrides,
  };
}

const employee = (registration: string, name: string, active = true): Employee => ({
  id: registration,
  registration,
  name,
  office: '',
  shift: '',
  admission: '',
  admission2: '',
  active,
});

describe('vacation plan', () => {
  it('grava e lê o registro do Firestore com os períodos em campos separados', () => {
    const record = planToRecord(plan());
    expect(record).toMatchObject({
      year: 2027,
      splitPeriod: true,
      period1Start: '01/08/2027',
      period2End: '15/12/2027',
      period3Start: '',
      status: 'marcado',
    });
    expect(planFromRecord('p1', record)).toEqual(plan());
  });

  it('tolera registros incompletos', () => {
    const read = planFromRecord('x', { registration: ' 63 ', advance13: 'Sim', year: 'abc' });
    expect(read.registration).toBe('63');
    expect(read.advance13).toBe(true);
    expect(read.year).toBe(0);
    expect(read.status).toBe('pendente');
    expect(read.periods).toHaveLength(3);
  });

  it('lê o período aquisitivo como ano, inclusive nas marcações antigas com data', () => {
    const read = planFromRecord('x', { acquisitionStart: '01/03/2026', acquisitionEnd: 2027 });
    expect(read.acquisitionStart).toBe(2026);
    expect(read.acquisitionEnd).toBe(2027);
    expect(planFromRecord('x', {}).acquisitionStart).toBe(0);
  });

  it('oferece anos para o período aquisitivo, incluindo os já gravados', () => {
    const years = acquisitionYears(d(2026, 5, 1), 2001);
    expect(years[0]).toBe(2027);
    expect(years).toContain(2016);
    expect(years).not.toContain(2015);
    expect(years.at(-1)).toBe(2001);
  });

  describe('periodIssues', () => {
    it('aceita períodos em ordem e sem sobreposição', () => {
      expect(
        periodIssues(
          [
            { start: d(2027, 8, 1), end: d(2027, 8, 15) },
            { start: d(2027, 12, 1), end: d(2027, 12, 15) },
            { start: null, end: null },
          ],
          2,
        ),
      ).toEqual([]);
    });

    it('aponta períodos obrigatórios, incompletos, invertidos e sobrepostos', () => {
      expect(periodIssues([{ start: null, end: null }], 1)).toEqual(['Informe o 1º período.']);
      expect(periodIssues([{ start: d(2027, 8, 1), end: null }], 0)).toEqual([
        'Informe o início e o término do 1º período.',
      ]);
      expect(periodIssues([{ start: d(2027, 8, 10), end: d(2027, 8, 1) }], 1)).toEqual([
        'No 1º período, o término deve ser igual ou posterior ao início.',
      ]);
      expect(
        periodIssues(
          [
            { start: d(2027, 8, 1), end: d(2027, 8, 15) },
            { start: d(2027, 8, 15), end: d(2027, 8, 20) },
          ],
          2,
        ),
      ).toEqual(['O 2º período deve começar depois do término do período anterior.']);
    });
  });

  it('soma os dias e descreve os períodos', () => {
    expect(totalPlanDays(plan())).toBe(30);
    expect(describePeriods(plan())).toBe('01/08 a 15/08/2027 (15d) · 01/12 a 15/12/2027 (15d)');
    expect(describePeriods(plan({ periods: [{ start: '20/12/2027', end: '05/01/2028' }] }))).toBe(
      '20/12/2027 a 05/01/2028 (17d)',
    );
  });

  describe('lista do ano', () => {
    const plans = [
      plan({ id: 'a', registration: '63', name: 'Florindo', status: 'marcado' }),
      plan({ id: 'b', registration: '722', name: 'Dário', status: 'pendente' }),
      plan({ id: 'c', registration: '744', name: 'Renato', year: 2026 }),
    ];
    const employees = [
      employee('63', 'Florindo Peroni'),
      employee('722', 'Dário Leite'),
      employee('744', 'Renato Miranda'),
      employee('999', 'Inativo', false),
    ];
    const rows = planRows(plans, employees, 2027);

    it('junta marcações do ano e quem ainda não entregou (só ativos)', () => {
      expect(rows.map((row) => [row.registration, row.name, row.status])).toEqual([
        ['722', 'Dário Leite', 'pendente'],
        ['63', 'Florindo Peroni', 'marcado'],
        ['744', 'Renato Miranda', 'nao-entregue'],
      ]);
      expect(countByStatus(rows)).toEqual({ marcado: 1, pendente: 1, 'nao-entregue': 1 });
    });

    it('filtra por matrícula, nome e situação', () => {
      const ids = (filters: Partial<Parameters<typeof filterPlanRows>[1]>) =>
        filterPlanRows(rows, { registration: '', name: '', status: null, ...filters }).map(
          (row) => row.registration,
        );
      expect(ids({ registration: '72' })).toEqual(['722']);
      expect(ids({ name: 'renato' })).toEqual(['744']);
      expect(ids({ status: 'nao-entregue' })).toEqual(['744']);
      expect(ids({ name: 'florindo', status: 'pendente' })).toEqual([]);
    });
  });

  it('planSchedulePeriods gera os períodos para a programação', () => {
    const periods = planSchedulePeriods([
      plan(),
      plan({ id: 'p2', registration: '9', status: 'pendente', splitPeriod: false }),
      plan({ id: 'p3', registration: '8', periods: [{ start: '', end: '' }] }),
    ]);
    expect(periods.map((period) => [period.registration, period.pending, period.label])).toEqual([
      ['63', false, '1º período 01/08/2027 a 15/08/2027 · Marcado'],
      ['63', false, '2º período 01/12/2027 a 15/12/2027 · Marcado'],
      ['9', true, '1º período 01/08/2027 a 15/08/2027 · Pendente'],
      ['9', true, '2º período 01/12/2027 a 15/12/2027 · Pendente'],
    ]);
  });

  it('planYears inclui a faixa ao redor do ano atual e os anos já usados', () => {
    expect(planYears([plan({ year: 2020 })], d(2026, 12, 2))).toEqual([
      2028, 2027, 2026, 2025, 2020,
    ]);
  });
});
