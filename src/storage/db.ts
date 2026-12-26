import type {
  AppBackup,
  AppDataSnapshot,
  DailyNote,
  DateKey,
  TaskItem,
  TaskStatus,
  TaskTemplate,
  TimerSession,
  UserPreferences,
} from '../types';

export const DB_NAME = 'anti_procrastination_db';
export const DB_VERSION = 2;

const STORE_TASKS = 'tasks';
const STORE_SESSIONS = 'sessions';
const STORE_TEMPLATES = 'templates';
const STORE_NOTES = 'notes';
const STORE_META = 'meta';
const META_PREFS_KEY = 'preferences';
const FALLBACK_KEY = 'anti_procrastination_pwa_fallback_v1';
const SEEDED_KEY = 'anti_procrastination_pwa_seeded_v1';

export const DEFAULT_PREFERENCES: UserPreferences = {
  dailyGoalMinutes: 30,
  unlockHour: 20,
};

export const DEFAULT_TEMPLATES: TaskTemplate[] = [
  { id: 'tpl_core_work', title: '核心工作推进', tag: '深度', group: '工作' },
  { id: 'tpl_read_30', title: '阅读 30 分钟', tag: '学习', group: '成长' },
  { id: 'tpl_workout_20', title: '运动 20 分钟', tag: '体能', group: '健康' },
  { id: 'tpl_tidy_review', title: '整理工作区与复盘', tag: '整理', group: '日常' },
  { id: 'tpl_tiny_start', title: '完成最小启动第一步', tag: '破冰', group: '启动' },
];

type StoreName =
  | typeof STORE_TASKS
  | typeof STORE_SESSIONS
  | typeof STORE_TEMPLATES
  | typeof STORE_NOTES
  | typeof STORE_META;

interface MetaRecord {
  key: string;
  value: UserPreferences;
}

function normalizePreferences(raw?: Partial<UserPreferences> | null): UserPreferences {
  const dailyGoalMinutes =
    typeof raw?.dailyGoalMinutes === 'number' &&
    Number.isFinite(raw.dailyGoalMinutes) &&
    raw.dailyGoalMinutes >= 5 &&
    raw.dailyGoalMinutes <= 480
      ? Math.round(raw.dailyGoalMinutes)
      : DEFAULT_PREFERENCES.dailyGoalMinutes;

  const unlockHour =
    typeof raw?.unlockHour === 'number' &&
    Number.isFinite(raw.unlockHour) &&
    raw.unlockHour >= 18 &&
    raw.unlockHour <= 23
      ? Math.round(raw.unlockHour)
      : DEFAULT_PREFERENCES.unlockHour;

  const pendingUnlockHour =
    typeof raw?.pendingUnlockHour === 'number' &&
    Number.isFinite(raw.pendingUnlockHour) &&
    raw.pendingUnlockHour >= 18 &&
    raw.pendingUnlockHour <= 23
      ? Math.round(raw.pendingUnlockHour)
      : undefined;

  const pendingUnlockEffectiveDate =
    typeof raw?.pendingUnlockEffectiveDate === 'string' &&
    DATE_KEY_RE.test(raw.pendingUnlockEffectiveDate)
      ? raw.pendingUnlockEffectiveDate
      : undefined;

  const lastBackupAt =
    typeof raw?.lastBackupAt === 'number' && Number.isFinite(raw.lastBackupAt)
      ? raw.lastBackupAt
      : undefined;

  return {
    dailyGoalMinutes,
    unlockHour,
    pendingUnlockHour: pendingUnlockEffectiveDate ? pendingUnlockHour : undefined,
    pendingUnlockEffectiveDate: pendingUnlockHour !== undefined ? pendingUnlockEffectiveDate : undefined,
    lastBackupAt,
  };
}

const VALID_STATUSES: ReadonlySet<string> = new Set<TaskStatus>([
  'active',
  'completed',
  'abandoned',
]);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

// In-memory store used only when both IndexedDB and localStorage are unavailable.
let memorySnapshot: AppDataSnapshot | null = null;
let memorySeeded = false;

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function hasLocalStorage(): boolean {
  try {
    if (typeof localStorage === 'undefined' || localStorage === null) return false;
    const probe = '__diandong_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function readFallbackSnapshot(): { data: AppDataSnapshot; seeded: boolean } {
  if (hasLocalStorage()) {
    const raw = localStorage.getItem(FALLBACK_KEY);
    const seeded = localStorage.getItem(SEEDED_KEY) === '1';
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<AppDataSnapshot>;
        return {
          data: {
            tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
            sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
            templates: Array.isArray(parsed.templates) ? parsed.templates : [],
            notes: Array.isArray(parsed.notes) ? parsed.notes : [],
            preferences: normalizePreferences(parsed.preferences),
          },
          seeded,
        };
      } catch {
        // Fall through to empty snapshot
      }
    }
    return {
      data: {
        tasks: [],
        sessions: [],
        templates: [],
        notes: [],
        preferences: { ...DEFAULT_PREFERENCES },
      },
      seeded,
    };
  }

  if (!memorySnapshot) {
    memorySnapshot = {
      tasks: [],
      sessions: [],
      templates: [],
      notes: [],
      preferences: { ...DEFAULT_PREFERENCES },
    };
  }
  return {
    data: {
      tasks: memorySnapshot.tasks.slice(),
      sessions: memorySnapshot.sessions.slice(),
      templates: memorySnapshot.templates.slice(),
      notes: memorySnapshot.notes.slice(),
      preferences: { ...memorySnapshot.preferences },
    },
    seeded: memorySeeded,
  };
}

function writeFallbackSnapshot(data: AppDataSnapshot, seeded = true): void {
  if (hasLocalStorage()) {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(data));
    if (seeded) {
      localStorage.setItem(SEEDED_KEY, '1');
    } else {
      localStorage.removeItem(SEEDED_KEY);
    }
    return;
  }
  memorySnapshot = {
    tasks: data.tasks.slice(),
    sessions: data.sessions.slice(),
    templates: data.templates.slice(),
    notes: data.notes.slice(),
    preferences: { ...data.preferences },
  };
  memorySeeded = seeded;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_TEMPLATES)) {
        db.createObjectStore(STORE_TEMPLATES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_NOTES)) {
        db.createObjectStore(STORE_NOTES, { keyPath: 'dateKey' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

function idbGetAll<T>(db: IDBDatabase, storeName: StoreName): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve((request.result as T[]) ?? []);
    request.onerror = () => reject(request.error ?? new Error(`Failed reading ${storeName}`));
  });
}

function idbPutMany<T>(db: IDBDatabase, storeName: StoreName, items: T[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Failed writing ${storeName}`));
  });
}

function idbDelete(db: IDBDatabase, storeName: StoreName, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Failed deleting from ${storeName}`));
  });
}

function idbReplaceStore<T>(
  db: IDBDatabase,
  storeName: StoreName,
  items: T[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Failed replacing ${storeName}`));
  });
}

function upsertById<T extends { id: string }>(list: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of list) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return Array.from(map.values());
}

/** Load all tasks, sessions, templates, notes, and preferences; seeds default Chinese templates on first launch. */
export async function loadAllData(): Promise<AppDataSnapshot> {
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        const [tasks, sessions, existingTemplates, notes, metaRecords] = await Promise.all([
          idbGetAll<TaskItem>(db, STORE_TASKS),
          idbGetAll<TimerSession>(db, STORE_SESSIONS),
          idbGetAll<TaskTemplate>(db, STORE_TEMPLATES),
          idbGetAll<DailyNote>(db, STORE_NOTES),
          idbGetAll<MetaRecord>(db, STORE_META),
        ]);

        let templates = existingTemplates;
        const alreadySeeded = hasLocalStorage() && localStorage.getItem(SEEDED_KEY) === '1';
        if (templates.length === 0 && !alreadySeeded) {
          templates = DEFAULT_TEMPLATES.map((tpl) => ({ ...tpl }));
          await idbPutMany(db, STORE_TEMPLATES, templates);
          if (hasLocalStorage()) {
            localStorage.setItem(SEEDED_KEY, '1');
          }
        }
        const prefRec = metaRecords.find((m) => m.key === META_PREFS_KEY);
        return {
          tasks,
          sessions,
          templates,
          notes,
          preferences: normalizePreferences(prefRec?.value),
        };
      } finally {
        db.close();
      }
    } catch {
      // Fall back to localStorage / memory if IndexedDB fails (e.g. private browsing)
    }
  }

  const { data, seeded } = readFallbackSnapshot();
  if (data.templates.length === 0 && !seeded) {
    data.templates = DEFAULT_TEMPLATES.map((tpl) => ({ ...tpl }));
    writeFallbackSnapshot(data, true);
  }
  return data;
}

export async function saveTask(task: TaskItem): Promise<void> {
  return saveTasks([task]);
}

export async function saveTasks(tasks: TaskItem[]): Promise<void> {
  if (tasks.length === 0) return;
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await idbPutMany(db, STORE_TASKS, tasks);
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  data.tasks = upsertById(data.tasks, tasks);
  writeFallbackSnapshot(data, true);
}

export async function deleteTask(taskId: string): Promise<void> {
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await idbDelete(db, STORE_TASKS, taskId);
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  data.tasks = data.tasks.filter((task) => task.id !== taskId);
  writeFallbackSnapshot(data, true);
}

export async function saveSession(session: TimerSession): Promise<void> {
  return saveSessions([session]);
}

export async function saveSessions(sessions: TimerSession[]): Promise<void> {
  if (sessions.length === 0) return;
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await idbPutMany(db, STORE_SESSIONS, sessions);
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  data.sessions = upsertById(data.sessions, sessions);
  writeFallbackSnapshot(data, true);
}

export async function replaceAllSessions(sessions: TimerSession[]): Promise<void> {
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await idbReplaceStore(db, STORE_SESSIONS, sessions);
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  data.sessions = sessions.slice();
  writeFallbackSnapshot(data, true);
}

export async function saveTemplate(template: TaskTemplate): Promise<void> {
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await idbPutMany(db, STORE_TEMPLATES, [template]);
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  data.templates = upsertById(data.templates, [template]);
  writeFallbackSnapshot(data, true);
}

export async function deleteTemplate(templateId: string): Promise<void> {
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await idbDelete(db, STORE_TEMPLATES, templateId);
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  data.templates = data.templates.filter((tpl) => tpl.id !== templateId);
  writeFallbackSnapshot(data, true);
}

export async function saveDailyNote(note: DailyNote): Promise<void> {
  const cleanText = note.text.trim();
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        if (!cleanText) {
          await idbDelete(db, STORE_NOTES, note.dateKey);
        } else {
          await idbPutMany(db, STORE_NOTES, [{ ...note, text: cleanText }]);
        }
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  if (!cleanText) {
    data.notes = data.notes.filter((n) => n.dateKey !== note.dateKey);
  } else {
    const others = data.notes.filter((n) => n.dateKey !== note.dateKey);
    data.notes = [...others, { ...note, text: cleanText }];
  }
  writeFallbackSnapshot(data, true);
}

export async function savePreferences(preferences: UserPreferences): Promise<void> {
  const normalized = normalizePreferences(preferences);
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await idbPutMany<MetaRecord>(db, STORE_META, [
          { key: META_PREFS_KEY, value: normalized },
        ]);
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  const { data } = readFallbackSnapshot();
  data.preferences = normalized;
  writeFallbackSnapshot(data, true);
}

export async function replaceAllData(snapshot: AppDataSnapshot): Promise<void> {
  const normalizedPrefs = normalizePreferences(snapshot.preferences);
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await Promise.all([
          idbReplaceStore(db, STORE_TASKS, snapshot.tasks),
          idbReplaceStore(db, STORE_SESSIONS, snapshot.sessions),
          idbReplaceStore(db, STORE_TEMPLATES, snapshot.templates),
          idbReplaceStore(db, STORE_NOTES, snapshot.notes),
          idbReplaceStore<MetaRecord>(db, STORE_META, [
            { key: META_PREFS_KEY, value: normalizedPrefs },
          ]),
        ]);
        if (hasLocalStorage()) {
          localStorage.setItem(SEEDED_KEY, '1');
        }
        return;
      } finally {
        db.close();
      }
    } catch {
      // Fallback below
    }
  }
  writeFallbackSnapshot({ ...snapshot, preferences: normalizedPrefs }, true);
}

export async function clearAllData(): Promise<void> {
  if (hasIndexedDB()) {
    try {
      const db = await openDatabase();
      try {
        await Promise.all([
          idbReplaceStore(db, STORE_TASKS, []),
          idbReplaceStore(db, STORE_SESSIONS, []),
          idbReplaceStore(db, STORE_TEMPLATES, []),
          idbReplaceStore(db, STORE_NOTES, []),
          idbReplaceStore(db, STORE_META, []),
        ]);
      } finally {
        db.close();
      }
    } catch {
      // Ignore IDB clear failure
    }
  }
  writeFallbackSnapshot(
    {
      tasks: [],
      sessions: [],
      templates: [],
      notes: [],
      preferences: { ...DEFAULT_PREFERENCES },
    },
    false
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidTask(value: unknown): value is TaskItem {
  if (!isObject(value)) return false;
  if (typeof value.id !== 'string' || !value.id) return false;
  if (typeof value.dateKey !== 'string' || !DATE_KEY_RE.test(value.dateKey)) return false;
  if (typeof value.title !== 'string') return false;
  if (value.tag !== undefined && typeof value.tag !== 'string') return false;
  if (value.firstStep !== undefined && typeof value.firstStep !== 'string') return false;
  if (typeof value.status !== 'string' || !VALID_STATUSES.has(value.status)) return false;
  if (value.completedAt !== undefined && typeof value.completedAt !== 'number') return false;
  if (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) return false;
  if (typeof value.sortOrder !== 'number' || !Number.isFinite(value.sortOrder)) return false;
  return true;
}

function isValidSession(value: unknown): value is TimerSession {
  if (!isObject(value)) return false;
  if (typeof value.id !== 'string' || !value.id) return false;
  if (typeof value.taskId !== 'string' || !value.taskId) return false;
  if (typeof value.dateKey !== 'string' || !DATE_KEY_RE.test(value.dateKey)) return false;
  if (typeof value.startAt !== 'number' || !Number.isFinite(value.startAt)) return false;
  if (
    value.endAt !== null &&
    (typeof value.endAt !== 'number' || !Number.isFinite(value.endAt))
  ) {
    return false;
  }
  return true;
}

function isValidTemplate(value: unknown): value is TaskTemplate {
  if (!isObject(value)) return false;
  if (typeof value.id !== 'string' || !value.id) return false;
  if (typeof value.title !== 'string') return false;
  if (value.tag !== undefined && typeof value.tag !== 'string') return false;
  if (typeof value.group !== 'string') return false;
  return true;
}

function isValidNote(value: unknown): value is DailyNote {
  if (!isObject(value)) return false;
  if (typeof value.dateKey !== 'string' || !DATE_KEY_RE.test(value.dateKey)) return false;
  if (typeof value.text !== 'string') return false;
  if (typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt)) return false;
  return true;
}

export type BackupValidationResult =
  | { valid: true; data: AppBackup }
  | { valid: false; error: string };

/** Validate an unknown JSON payload against the AppBackup v1 schema. */
export function validateBackup(raw: unknown): BackupValidationResult {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { valid: false, error: '备份文件不是有效的 JSON 格式' };
    }
  }

  if (!isObject(parsed)) {
    return { valid: false, error: '备份顶层结构必须为对象' };
  }
  if (parsed.version !== 1) {
    return { valid: false, error: '不支持的备份版本号（仅支持 version: 1）' };
  }
  if (typeof parsed.exportedAt !== 'number' || !Number.isFinite(parsed.exportedAt)) {
    return { valid: false, error: '缺少有效的 exportedAt 时间戳' };
  }
  if (!Array.isArray(parsed.tasks) || !parsed.tasks.every(isValidTask)) {
    return { valid: false, error: 'tasks 字段格式无效' };
  }
  if (!Array.isArray(parsed.sessions) || !parsed.sessions.every(isValidSession)) {
    return { valid: false, error: 'sessions 字段格式无效' };
  }
  if (!Array.isArray(parsed.templates) || !parsed.templates.every(isValidTemplate)) {
    return { valid: false, error: 'templates 字段格式无效' };
  }
  if (
    parsed.notes !== undefined &&
    (!Array.isArray(parsed.notes) || !parsed.notes.every(isValidNote))
  ) {
    return { valid: false, error: 'notes 字段格式无效' };
  }
  if (parsed.preferences !== undefined && !isObject(parsed.preferences)) {
    return { valid: false, error: 'preferences 字段格式无效' };
  }

  return {
    valid: true,
    data: {
      version: 1,
      exportedAt: parsed.exportedAt,
      tasks: parsed.tasks,
      sessions: parsed.sessions,
      templates: parsed.templates,
      notes: parsed.notes,
      preferences: parsed.preferences
        ? normalizePreferences(parsed.preferences as Partial<UserPreferences>)
        : undefined,
    },
  };
}

/** Build an AppBackup object from current storage state. */
export async function exportBackup(now: number = Date.now()): Promise<AppBackup> {
  const snapshot = await loadAllData();
  return {
    version: 1,
    exportedAt: now,
    tasks: snapshot.tasks,
    sessions: snapshot.sessions,
    templates: snapshot.templates,
    notes: snapshot.notes,
    preferences: snapshot.preferences,
  };
}

/** Validate and import an AppBackup JSON string or object into storage. */
export async function importBackup(raw: string | unknown): Promise<AppBackup> {
  const validation = validateBackup(raw);
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  await replaceAllData({
    tasks: validation.data.tasks,
    sessions: validation.data.sessions,
    templates: validation.data.templates,
    notes: validation.data.notes ?? [],
    preferences: normalizePreferences(validation.data.preferences),
  });
  return validation.data;
}

let rolloverCounter = 0;

function defaultTaskId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `task_${crypto.randomUUID()}`;
  }
  rolloverCounter += 1;
  return `task_${Date.now().toString(36)}_${rolloverCounter}`;
}

/**
 * Copy yesterday's active (uncompleted, non-abandoned) tasks onto today,
 * deduplicating by normalized title against existing tasks on todayKey.
 * Returns only the newly created TaskItem records to append/save.
 */
export function rolloverYesterdayTasks(
  yesterdayKey: DateKey,
  todayKey: DateKey,
  tasks: TaskItem[],
  now: number = Date.now(),
  createId: () => string = defaultTaskId
): TaskItem[] {
  const todayTasks = tasks.filter((task) => task.dateKey === todayKey);
  const existingTitles = new Set(
    todayTasks.map((task) => task.title.trim().toLowerCase())
  );
  let nextSortOrder = todayTasks.reduce(
    (max, task) => Math.max(max, task.sortOrder),
    -1
  );

  const yesterdayActive = tasks
    .filter((task) => task.dateKey === yesterdayKey && task.status === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

  const created: TaskItem[] = [];
  for (const source of yesterdayActive) {
    const normalized = source.title.trim().toLowerCase();
    if (!normalized || existingTitles.has(normalized)) {
      continue;
    }
    existingTitles.add(normalized);
    nextSortOrder += 1;
    created.push({
      id: createId(),
      dateKey: todayKey,
      title: source.title,
      tag: source.tag,
      firstStep: source.firstStep,
      status: 'active',
      createdAt: now,
      sortOrder: nextSortOrder,
    });
  }

  return created;
}

/**
 * Create a fresh 0-timer copy of a task on `targetDateKey` (deduplicated by normalized title),
 * leaving the original task and its historical timer sessions untouched on its original day.
 * Returns the newly created TaskItem, or null if an identically titled task already exists on targetDateKey.
 */
export function postponeTaskToNextDay(
  source: TaskItem,
  targetDateKey: DateKey,
  tasks: TaskItem[],
  now: number = Date.now(),
  createId: () => string = defaultTaskId
): TaskItem | null {
  const normalized = source.title.trim().toLowerCase();
  if (!normalized) return null;

  const targetDayTasks = tasks.filter((task) => task.dateKey === targetDateKey);
  const alreadyExists = targetDayTasks.some(
    (task) => task.title.trim().toLowerCase() === normalized
  );
  if (alreadyExists) {
    return null;
  }

  const nextSortOrder =
    targetDayTasks.reduce((max, task) => Math.max(max, task.sortOrder), -1) + 1;

  return {
    id: createId(),
    dateKey: targetDateKey,
    title: source.title.trim(),
    tag: source.tag,
    firstStep: source.firstStep,
    status: 'active',
    createdAt: now,
    sortOrder: nextSortOrder,
  };
}
