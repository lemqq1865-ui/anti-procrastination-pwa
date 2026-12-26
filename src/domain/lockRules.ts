import type { DateKey, TaskItem, TimerSession, UserPreferences } from '../types';
import { compareDateKeys, parseDateKey, shiftDateKey, toDateKey } from './dateUtils';
import { MIN_VALID_SESSION_MS, getRootSessionId } from './timerEngine';

export const COMPLETE_UNLOCK_HOUR = 20;
export const MIN_UNLOCK_HOUR = 18;
export const MAX_UNLOCK_HOUR = 23;
export const DEFAULT_DAILY_GOAL_MINUTES = 30;
export const BACKUP_REMINDER_MS = 7 * 24 * 60 * 60 * 1000;

export type CompleteLockReason =
  | 'future'
  | 'before_20'
  | 'unlocked'
  | 'past_retroactive';

export interface CompleteLockResult {
  allowed: boolean;
  reason: CompleteLockReason;
  unlockRemainingMs: number | null;
}

function clampUnlockHour(hour: number): number {
  if (!Number.isFinite(hour)) return COMPLETE_UNLOCK_HOUR;
  return Math.max(MIN_UNLOCK_HOUR, Math.min(MAX_UNLOCK_HOUR, Math.round(hour)));
}

/** Resolve the currently active unlock hour, promoting a scheduled next-day change when its date arrives. */
export function resolveEffectiveUnlockHour(
  preferences: Pick<
    UserPreferences,
    'unlockHour' | 'pendingUnlockHour' | 'pendingUnlockEffectiveDate'
  >,
  now: number
): number {
  const todayKey = toDateKey(now);
  if (
    preferences.pendingUnlockHour !== undefined &&
    preferences.pendingUnlockEffectiveDate !== undefined &&
    compareDateKeys(todayKey, preferences.pendingUnlockEffectiveDate) >= 0
  ) {
    return clampUnlockHour(preferences.pendingUnlockHour);
  }
  return clampUnlockHour(preferences.unlockHour);
}

/**
 * Schedule an unlock-hour change to take effect starting TOMORROW (anti-cheat:
 * prevents moving the unlock hour earlier on the same day to check off tasks early).
 */
export function scheduleUnlockHourChange(
  preferences: UserPreferences,
  nextHour: number,
  now: number
): UserPreferences {
  const clamped = clampUnlockHour(nextHour);
  const effectiveNow = resolveEffectiveUnlockHour(preferences, now);
  const todayKey = toDateKey(now);

  if (clamped === effectiveNow) {
    return {
      ...preferences,
      unlockHour: effectiveNow,
      pendingUnlockHour: undefined,
      pendingUnlockEffectiveDate: undefined,
    };
  }

  return {
    ...preferences,
    unlockHour: effectiveNow,
    pendingUnlockHour: clamped,
    pendingUnlockEffectiveDate: shiftDateKey(todayKey, 1),
  };
}

/**
 * Determine whether a task on `taskDateKey` may be marked complete at `now`.
 * - Future date: locked (`reason: 'future'`, `unlockRemainingMs: null`).
 * - Today before `unlockHour`:00 local: locked (`reason: 'before_20'`, `unlockRemainingMs: ms until unlock`).
 * - Today at/after `unlockHour`:00 local: unlocked (`reason: 'unlocked'`, `unlockRemainingMs: 0`).
 * - Past date: retroactively unlocked (`reason: 'past_retroactive'`, `unlockRemainingMs: 0`).
 */
export function canToggleComplete(
  taskDateKey: DateKey,
  now: number,
  unlockHour: number = COMPLETE_UNLOCK_HOUR
): CompleteLockResult {
  const todayKey = toDateKey(now);
  const cmp = compareDateKeys(taskDateKey, todayKey);

  if (cmp > 0) {
    return { allowed: false, reason: 'future', unlockRemainingMs: null };
  }

  if (cmp < 0) {
    return { allowed: true, reason: 'past_retroactive', unlockRemainingMs: 0 };
  }

  const effectiveHour = clampUnlockHour(unlockHour);
  const { year, month, day } = parseDateKey(todayKey);
  const unlockAt = new Date(year, month - 1, day, effectiveHour, 0, 0, 0).getTime();

  if (now < unlockAt) {
    return {
      allowed: false,
      reason: 'before_20',
      unlockRemainingMs: unlockAt - now,
    };
  }

  return { allowed: true, reason: 'unlocked', unlockRemainingMs: 0 };
}

/**
 * Returns true when marking an incomplete task as completed while it has
 * 0 accumulated valid timer duration (>= MIN_VALID_SESSION_MS across a root session).
 */
export function needsZeroTimerConfirm(
  task: TaskItem,
  sessions: TimerSession[],
  now: number
): boolean {
  if (task.status === 'completed') {
    return false;
  }

  const rootDurations = new Map<string, number>();
  for (const session of sessions) {
    if (session.taskId !== task.id) continue;
    const rootId = getRootSessionId(session.id);
    const dur =
      session.endAt === null
        ? Math.max(0, now - session.startAt)
        : Math.max(0, session.endAt - session.startAt);
    rootDurations.set(rootId, (rootDurations.get(rootId) ?? 0) + dur);
  }

  for (const total of rootDurations.values()) {
    if (total >= MIN_VALID_SESSION_MS) {
      return false;
    }
  }

  return true;
}

/**
 * Returns true when the user has local data that hasn't been backed up for >= 7 days
 * and has activity created after the last backup (or no backup for >= 7 days since first data).
 */
export function needsBackupReminder(
  preferences: Pick<UserPreferences, 'lastBackupAt'>,
  tasks: TaskItem[],
  sessions: TimerSession[],
  now: number
): boolean {
  if (tasks.length === 0 && sessions.length === 0) {
    return false;
  }

  let earliestActivity = Infinity;
  let latestActivity = 0;

  for (const task of tasks) {
    if (task.createdAt < earliestActivity) earliestActivity = task.createdAt;
    const ts = Math.max(task.createdAt, task.completedAt ?? 0);
    if (ts > latestActivity) latestActivity = ts;
  }
  for (const session of sessions) {
    if (session.startAt < earliestActivity) earliestActivity = session.startAt;
    const ts = session.endAt ?? session.startAt;
    if (ts > latestActivity) latestActivity = ts;
  }

  if (preferences.lastBackupAt === undefined) {
    return now - earliestActivity >= BACKUP_REMINDER_MS;
  }

  return (
    now - preferences.lastBackupAt >= BACKUP_REMINDER_MS &&
    latestActivity > preferences.lastBackupAt
  );
}
