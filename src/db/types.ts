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
  /** Lote de importação de onde veio (planilha). Ausente = registrado à mão. */
  importId?: number;
  /** Vencimento original de um lançamento "a pagar"/"a receber" já confirmado. */
  dueDate?: ISODate;
  createdAt: number;
}

/** Uma importação de planilha: permite apagar exatamente o que veio dela. */
export interface ImportBatch {
  id?: number;
  createdAt: number;
  count: number;
  /** Lote reconstruído de uma importação feita antes dos lotes existirem (pelo horário). */
  legacy?: boolean;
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
  /** Minutos acumulados no modo de foco. */
  minutesStarted?: number;
  /* --- Campos vindos da captura livre ("Contar"). Todos opcionais. --- */
  /** Projeto a que pertence (ex.: Casa). */
  projectId?: number;
  /** Ambiente ou parte do projeto (ex.: Quarto). */
  area?: string;
  /** Estado enquanto não está concluída. Ausente = não começou. */
  state?: TaskState;
  /** Tarefas que precisam estar concluídas antes desta. */
  dependsOn?: number[];
  /** Estimativa em minutos. */
  minutes?: number;
  /** Relato de onde a tarefa veio. */
  relatoId?: number;
  createdAt: number;
}

/** 'nc' = não começou · 'and' = em andamento · 'conf' = a confirmar com você. */
export type TaskState = 'nc' | 'and' | 'conf';

/* ---------- Captura livre ---------- */

export interface Project {
  id?: number;
  name: string;
  createdAt: number;
}

/** Algo a comprar, geralmente antes de uma tarefa. */
export interface Purchase {
  id?: number;
  name: string;
  projectId?: number;
  /** Tarefas que dependem desta compra. */
  forTaskIds?: number[];
  done: boolean;
  doneAt?: number;
  relatoId?: number;
  createdAt: number;
}

/** O texto livre exatamente como você escreveu ou ditou. Nunca é apagado ao organizar. */
export interface Relato {
  id?: number;
  text: string;
  status: 'draft' | 'organized';
  /** Última resposta do Claude colada para este relato. */
  reply?: string;
  organizedAt?: number;
  itemCount?: number;
  createdAt: number;
  updatedAt: number;
}

/** Algo que você confirmou ou corrigiu. Vai junto nos resumos para o Claude. */
export interface Fact {
  id?: number;
  /** Chave para não repetir o mesmo fato (ex.: 'state:montar guarda-roupa'). */
  key: string;
  text: string;
  source: string;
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
  /** 'auto' existia em versões antigas e hoje vale como claro. */
  theme: 'auto' | 'light' | 'dark';
  /** Movimento reduzido. Ausente = segue a configuração do celular. */
  reducedMotion?: boolean;
  wakeTime?: HHMM;
  sleepTime?: HHMM;
  lastBackupAt?: number;
  /** Foco em andamento. Guardado aqui para sobreviver a fechar a tela, trocar de app ou recarregar. */
  focus?: FocusSession;
}

export interface FocusSession {
  taskId?: number;
  title: string;
  /** Menor ação escolhida (opcional). */
  action: string;
  /** Duração da rodada, em ms. */
  total: number;
  /** Horário exato do fim (Date.now()), para o tempo continuar certo mesmo com o app fechado. */
  endsAt: number;
  /** Quanto faltava quando foi pausado; null = correndo. */
  pausedLeft: number | null;
  phase: 'running' | 'end';
  /** ms desta rodada já somados à tarefa. */
  logged: number;
  /** O aviso de fim já foi dado. */
  alerted?: boolean;
  /** Quando o tempo acabou (para mostrar "Terminou às …"). */
  endedAt?: number;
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
