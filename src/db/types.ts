/**
 * Modelo de dados do Kemeth.
 *
 * Convenções:
 * - Dinheiro é sempre guardado em CENTAVOS inteiros (ex.: R$ 12,50 → 1250),
 *   para evitar erros de arredondamento de ponto flutuante.
 * - Datas de calendário são strings 'AAAA-MM-DD' no fuso local (ISO date).
 * - Horários são strings 'HH:MM' (24h).
 */

export type ISODate = string; // 'AAAA-MM-DD'
export type HHMM = string; // 'HH:MM'

/* ---------- Finanças ---------- */

export type TxType = 'income' | 'expense';
/** 'done' = já aconteceu; 'planned' = previsto (entra só na previsão do mês). */
export type TxStatus = 'done' | 'planned';

export interface Transaction {
  id?: number;
  type: TxType;
  status: TxStatus;
  amountCents: number;
  date: ISODate;
  description: string;
  category: string;
  /** Se veio do pagamento de uma conta, aponta para ela. */
  billId?: number;
  createdAt: number;
}

export interface Bill {
  id?: number;
  name: string;
  amountCents: number;
  dueDate: ISODate;
  category: string;
  /** Contas mensais geram a do mês seguinte quando são pagas. */
  recurrence: 'none' | 'monthly';
  /**
   * Dia do mês de referência para contas mensais (1–31). Evita que uma conta do dia 31
   * "escorregue" para 28 depois de fevereiro: 31/01 → 28/02 → 31/03.
   */
  dueDay?: number;
  paidAt?: ISODate;
  /** Conta do mês seguinte gerada automaticamente ao pagar esta (para desfazer). */
  nextBillId?: number;
  notes?: string;
  createdAt: number;
}

/* ---------- Tarefas ---------- */

export interface TaskStep {
  id: string;
  text: string;
  done: boolean;
}

export interface Task {
  id?: number;
  title: string;
  steps: TaskStep[];
  important: boolean;
  urgent: boolean;
  /** Data em que a tarefa é uma das prioridades do dia (máx. 3 por dia). */
  focusDate?: ISODate;
  /** Prazo opcional. */
  dueDate?: ISODate;
  done: boolean;
  doneAt?: number;
  /** Minutos acumulados com "Começar por 5 minutos". */
  minutesStarted?: number;
  createdAt: number;
}

/* ---------- Rotina ---------- */

export type BlockKind =
  | 'work'
  | 'college'
  | 'study'
  | 'exercise'
  | 'commute'
  | 'meal'
  | 'rest'
  | 'appointment'
  | 'other';

export interface RoutineBlock {
  id?: number;
  title: string;
  kind: BlockKind;
  start: HHMM;
  end: HHMM;
  /** Fixo (horário rígido) ou flexível (pode ser movido sem custo). */
  flexible: boolean;
  /** Recorrente: dias da semana (0 = domingo … 6 = sábado). */
  weekdays: number[];
  /** Avulso: uma data específica. Se definido, `weekdays` é ignorado. */
  date?: ISODate;
  /** Se este bloco avulso nasceu de um reagendamento, aponta para o original. */
  movedFrom?: number;
  createdAt: number;
}

/** Registro do que aconteceu com uma ocorrência de bloco num dia. */
export interface RoutineLog {
  id?: number;
  blockId: number;
  date: ISODate;
  status: 'done' | 'moved' | 'skipped';
}

/* ---------- Preferências ---------- */

export interface Settings {
  id: 'main';
  theme: 'auto' | 'light' | 'dark';
  wakeTime?: HHMM;
  sleepTime?: HHMM;
  lastBackupAt?: number;
}

export const EXPENSE_CATEGORIES = [
  'Moradia',
  'Alimentação',
  'Transporte',
  'Saúde',
  'Educação',
  'Contas da casa',
  'Dívidas',
  'Lazer',
  'Cuidado pessoal',
  'Outros',
] as const;

export const INCOME_CATEGORIES = ['Salário', 'Trabalho extra', 'Bolsa / auxílio', 'Saldo inicial', 'Outros'] as const;

export const BLOCK_KIND_LABEL: Record<BlockKind, string> = {
  work: 'Trabalho',
  college: 'Faculdade',
  study: 'Estudo',
  exercise: 'Atividade física',
  commute: 'Deslocamento',
  meal: 'Alimentação',
  rest: 'Descanso',
  appointment: 'Compromisso',
  other: 'Outro',
};
