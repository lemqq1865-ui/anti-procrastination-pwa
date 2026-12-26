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
  /** Optional tiny concrete first step to break starting friction. */
  firstStep?: string;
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

export interface DailyNote {
  dateKey: DateKey;
  text: string;
  updatedAt: number;
}

export interface UserPreferences {
  /** Daily minimum focus goal in minutes (default 30). */
  dailyGoalMinutes: number;
  /** Current active completion unlock hour (default 20, range 18..23). */
  unlockHour: number;
  /** Scheduled unlock hour change taking effect on pendingUnlockEffectiveDate (anti-cheat). */
  pendingUnlockHour?: number;
  pendingUnlockEffectiveDate?: DateKey;
  /** Timestamp (ms) of last JSON export or clipboard backup. */
  lastBackupAt?: number;
}

export interface AppBackup {
  version: 1;
  exportedAt: number;
  tasks: TaskItem[];
  sessions: TimerSession[];
  templates: TaskTemplate[];
  notes?: DailyNote[];
  preferences?: UserPreferences;
}

export interface AppDataSnapshot {
  tasks: TaskItem[];
  sessions: TimerSession[];
  templates: TaskTemplate[];
  notes: DailyNote[];
  preferences: UserPreferences;
}
