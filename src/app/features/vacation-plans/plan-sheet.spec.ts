import { TestBed } from '@angular/core/testing';
import { PlanSheet } from './plan-sheet';

describe('PlanSheet', () => {
  it('imprime o ano e os dados do funcionário, com os campos em branco para preencher', async () => {
    const fixture = TestBed.createComponent(PlanSheet);
    fixture.componentRef.setInput('employee', {
      registration: '63',
      name: 'Florindo Peroni Filho',
      office: 'Fiscal',
      shift: 'Manhã',
      admission: '01/03/2010',
    });
    fixture.componentRef.setInput('year', 2027);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('h1')!.textContent!.trim()).toBe('Previsão de férias 2027');
    const info = el.querySelector('.info')!.textContent!;
    for (const text of ['63', 'Florindo Peroni Filho', 'Fiscal', 'Manhã', '01/03/2010']) {
      expect(info).toContain(text);
    }
    expect(el.querySelectorAll('.choices tr')).toHaveLength(4);
    expect(el.querySelectorAll('.periods tbody tr')).toHaveLength(3);
  });
});
