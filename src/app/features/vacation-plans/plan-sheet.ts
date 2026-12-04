import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Dados do funcionário impressos no cabeçalho do formulário. */
export interface PlanSheetEmployee {
  readonly registration: string;
  readonly name: string;
  readonly office: string;
  readonly shift: string;
  readonly admission: string;
}

/**
 * Formulário de previsão de férias em branco, para o funcionário preencher à caneta e o RH
 * digitar depois em "Nova marcação". Os campos seguem a mesma ordem do formulário do app.
 * Uma folha A4 por funcionário.
 */
@Component({
  selector: 'app-plan-sheet',
  imports: [NgTemplateOutlet],
  templateUrl: './plan-sheet.html',
  styleUrl: './plan-sheet.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanSheet {
  readonly employee = input.required<PlanSheetEmployee>();
  readonly year = input.required<number>();

  protected readonly choices = [
    'Adiantamento do 13º salário',
    'Vender 1/3 das férias (abono)',
    'Parcelar o desconto',
    'Dividir as férias em períodos',
  ];
  protected readonly periods = ['1º período', '2º período', '3º período'];
}
