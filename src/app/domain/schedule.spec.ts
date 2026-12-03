import {
  CATEGORY_PALETTE,
  EMPTY_TONE,
  MAX_SCHEDULE_DAYS,
  NOT_INFORMED_KEY,
  categoryColors,
  categoryKey,
  categoryOptions,
  filterScheduleRows,
  sortScheduleRows,
  coverage,
  isWholeMonth,
  isThreeMonths,
  isWholeYear,
  periodKind,
  quarterRange,
  monthRange,
  monthSegments,
  monthSpans,
  scheduleDays,
  toIsoDate,
  yearRange,
} from './schedule';

const d = (year: number, month: number, day: number) => new Date(year, month - 1, day);

describe('schedule', () => {
  it('gera uma coluna por dia com dia da semana e fim de semana (agosto de 2027)', () => {
    const days = scheduleDays(d(2027, 8, 1), d(2027, 8, 31));
    expect(days).toHaveLength(31);
    expect(days.slice(0, 8).map((day) => `${day.weekday} ${day.day}`)).toEqual([
      'Dom 1',
      'Seg 2',
      'Ter 3',
      'Qua 4',
      'Qui 5',
      'Sex 6',
      'Sáb 7',
      'Dom 8',
    ]);
    expect(days.filter((day) => day.weekend).map((day) => day.day)).toEqual([
      1, 7, 8, 14, 15, 21, 22, 28, 29,
    ]);
  });

  it('marca a virada de mês e agrupa os meses para o cabeçalho', () => {
    const days = scheduleDays(d(2027, 8, 30), d(2027, 9, 2));
    expect(days.map((day) => day.monthStart)).toEqual([false, false, true, false]);
    expect(monthSpans(days)).toEqual([
      { key: '2027-08', label: 'Agosto 2027', length: 2 },
      { key: '2027-09', label: 'Setembro 2027', length: 2 },
    ]);
  });

  it('devolve vazio para intervalo invertido e limita intervalos longos', () => {
    expect(scheduleDays(d(2027, 8, 10), d(2027, 8, 1))).toEqual([]);
    expect(scheduleDays(d(2027, 1, 1), d(2029, 12, 31))).toHaveLength(MAX_SCHEDULE_DAYS);
  });

  it('aceita um ano inteiro, inclusive bissexto, e divide em 12 blocos para impressão', () => {
    const y2027 = yearRange(2027);
    const y2028 = yearRange(2028);
    expect(scheduleDays(y2027.start, y2027.end)).toHaveLength(365);
    const leap = scheduleDays(y2028.start, y2028.end);
    expect(leap).toHaveLength(366);

    const segments = monthSegments(leap);
    expect(segments).toHaveLength(12);
    expect(segments.map((segment) => segment.days.length)).toEqual([
      31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
    ]);
    expect(segments[1]).toEqual(expect.objectContaining({ month: 2, year: 2028 }));

    expect(isWholeYear(y2027.start, y2027.end)).toBe(true);
    expect(isWholeYear(d(2027, 1, 1), d(2027, 12, 30))).toBe(false);
    expect(isWholeYear(d(2027, 1, 1), d(2028, 12, 31))).toBe(false);
  });

  it('identifica mês inteiro, inclusive fevereiro bissexto', () => {
    const feb = monthRange(2028, 2);
    expect(feb.end.getDate()).toBe(29);
    expect(isWholeMonth(feb.start, feb.end)).toBe(true);
    expect(isWholeMonth(d(2027, 8, 1), d(2027, 8, 30))).toBe(false);
    expect(isWholeMonth(d(2027, 8, 2), d(2027, 8, 31))).toBe(false);
  });

  it('coverage marca os dias do período, corta nas bordas e une sobreposições', () => {
    const days = scheduleDays(d(2027, 8, 1), d(2027, 8, 31));
    const marks = coverage(
      [
        { registration: '63', start: d(2027, 8, 4), end: d(2027, 8, 13) },
        { registration: ' 722 ', start: d(2027, 8, 16), end: d(2027, 8, 20) },
        { registration: '722', start: d(2027, 8, 19), end: d(2027, 8, 25) },
        { registration: '9', start: d(2027, 7, 25), end: d(2027, 8, 2) },
        { registration: '1', start: d(2027, 9, 1), end: d(2027, 9, 10) },
      ],
      days,
    );
    const daysOf = (registration: string) =>
      [...(marks.get(registration)?.keys() ?? [])].map(
        (key) => days.find((day) => day.key === key)!.day,
      );

    expect(daysOf('63')).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(daysOf('722')).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    expect(daysOf('9')).toEqual([1, 2]);
    expect(marks.has('1')).toBe(false);

    const m722 = marks.get('722')!;
    const key = (day: number) => days[day - 1].key;
    expect(m722.get(key(16))).toMatchObject({ first: true, last: false });
    expect(m722.get(key(20))).toMatchObject({ first: false, last: false });
    expect(m722.get(key(25))).toMatchObject({ first: false, last: true });
  });

  it('coverage separa pendente de confirmado (confirmado prevalece) e junta as descrições', () => {
    const days = scheduleDays(d(2027, 8, 1), d(2027, 8, 31));
    const marks = coverage(
      [
        {
          registration: '1',
          start: d(2027, 8, 1),
          end: d(2027, 8, 5),
          pending: true,
          label: '1º período · Pendente',
        },
        {
          registration: '1',
          start: d(2027, 8, 5),
          end: d(2027, 8, 6),
          label: '2º período · Marcado',
        },
      ],
      days,
    ).get('1')!;
    const at = (day: number) => marks.get(days[day - 1].key)!;
    expect(at(1)).toMatchObject({ pending: true, label: '1º período · Pendente' });
    expect(at(5)).toMatchObject({
      pending: false,
      label: '1º período · Pendente · 2º período · Marcado',
    });
    expect(at(6)).toMatchObject({ pending: false, last: true });
  });

  it('categoryColors dá uma cor por valor, sem diferenciar maiúsculas/acentos', () => {
    const { toneOf, legend } = categoryColors(['motorista', 'Motorista', 'Coletor', '', 'Fiscal']);
    expect(legend.map((item) => item.label)).toEqual(['Coletor', 'Fiscal', 'Motorista']);
    expect(toneOf('MOTORISTA')).toEqual(toneOf('Motorista'));
    expect(toneOf('Coletor')).toEqual(CATEGORY_PALETTE[0]);
    expect(toneOf('Coletor')).not.toEqual(toneOf('Fiscal'));
    expect(toneOf('')).toBe(EMPTY_TONE);
    expect(toneOf('Inexistente')).toBe(EMPTY_TONE);
  });

  it('ordena por turno, depois cargo, depois nome, com vazios no fim', () => {
    const row = (registration: string, name: string, office: string, shift: string) => ({
      registration,
      name,
      office,
      shift,
    });
    const sorted = sortScheduleRows([
      row('1', 'Zélia', 'Coletor', 'Noite'),
      row('2', 'Bruno', 'Motorista', 'Manhã'),
      row('3', 'Álvaro', 'motorista', 'manhã'),
      row('4', 'Carla', 'Coletor', 'Manhã'),
      row('5', 'Ana', 'Coletor', ''),
      row('6', 'Davi', '', 'Manhã'),
      row('7', 'Ana', 'Coletor', 'Manhã'),
    ]);
    expect(sorted.map((r) => r.registration)).toEqual(['7', '4', '3', '2', '6', '1', '5']);
  });

  it('categoryOptions agrupa grafias, conta e deixa "Não informado" no fim', () => {
    expect(categoryOptions(['noite', 'Manhã', 'Noite', '', ' manhã ', 'Tarde'])).toEqual([
      { key: 'manha', label: 'Manhã', count: 2 },
      { key: 'noite', label: 'Noite', count: 2 },
      { key: 'tarde', label: 'Tarde', count: 1 },
      { key: NOT_INFORMED_KEY, label: 'Não informado', count: 1 },
    ]);
    expect(categoryKey('  ')).toBe(NOT_INFORMED_KEY);
  });

  it('filterScheduleRows combina turnos e cargos; null = todos, vazio = nenhum', () => {
    const rows = [
      { registration: '1', name: 'A', office: 'Motorista', shift: 'Manhã' },
      { registration: '2', name: 'B', office: 'Coletor', shift: 'Noite' },
      { registration: '3', name: 'C', office: 'motorista', shift: 'Noite' },
      { registration: '4', name: 'D', office: '', shift: '' },
    ];
    const ids = (shifts: string[] | null, offices: string[] | null) =>
      filterScheduleRows(rows, shifts && new Set(shifts), offices && new Set(offices)).map(
        (row) => row.registration,
      );
    expect(ids(null, null)).toEqual(['1', '2', '3', '4']);
    expect(ids(['noite'], null)).toEqual(['2', '3']);
    expect(ids(['noite'], ['motorista'])).toEqual(['3']);
    expect(ids([NOT_INFORMED_KEY], null)).toEqual(['4']);
    expect(ids([], null)).toEqual([]);
  });

  it('quarterRange cobre 3 meses inteiros, inclusive atravessando o ano', () => {
    const aug = quarterRange(2027, 8);
    expect(toIsoDate(aug.start)).toBe('2027-08-01');
    expect(toIsoDate(aug.end)).toBe('2027-10-31');
    expect(scheduleDays(aug.start, aug.end)).toHaveLength(92);

    const nov = quarterRange(2027, 11);
    expect(toIsoDate(nov.end)).toBe('2028-01-31');
    expect(monthSpans(scheduleDays(nov.start, nov.end)).map((span) => span.label)).toEqual([
      'Novembro 2027',
      'Dezembro 2027',
      'Janeiro 2028',
    ]);

    const dec = quarterRange(2027, 12);
    expect(toIsoDate(dec.end)).toBe('2028-02-29');
    expect(isThreeMonths(dec.start, dec.end)).toBe(true);
    expect(isThreeMonths(d(2027, 8, 1), d(2027, 10, 30))).toBe(false);
  });

  it('periodKind reconhece mês, 3 meses, ano e intervalo livre', () => {
    expect(periodKind(d(2027, 8, 1), d(2027, 8, 31))).toBe('month');
    expect(periodKind(d(2027, 8, 1), d(2027, 10, 31))).toBe('quarter');
    expect(periodKind(d(2027, 1, 1), d(2027, 12, 31))).toBe('year');
    expect(periodKind(d(2027, 8, 5), d(2027, 9, 20))).toBe('custom');
  });

  it('toIsoDate usa yyyy-MM-dd', () => {
    expect(toIsoDate(d(2027, 8, 1))).toBe('2027-08-01');
  });
});
