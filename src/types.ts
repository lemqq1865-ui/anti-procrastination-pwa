/** Local calendar date string in YYYY-MM-DD format. */
export type DateKey = string;

export type TaskStatus = 'active' | 'completed' | 'abandoned';

export interface TimerSession {
  id: string;
  taskId: string;
  dateKey: DateKey;
  /** Epoch milliseconds when this session started. */
  startAt: number;
  /** Epoch milliseconds when this session ended, or null if currently running. */
  endAt: number | null;
}

export interface TaskItem {
  id: string;
  dateKey: DateKey;
  title: string;
  tag?: string;
  status: TaskStatus;
  completedAt?: number;
  createdAt: number;
  sortOrder: number;
}

export interface TaskTemplate {
  id: string;
  title: string;
  tag?: string;
  group: string;
}

export interface AppBackup {
  version: 1;
  exportedAt: number;
  tasks: TaskItem[];
  sessions: TimerSession[];
  templates: TaskTemplate[];
}

export interface AppDataSnapshot {
  tasks: TaskItem[];
  sessions: TimerSession[];
  templates: TaskTemplate[];
}
