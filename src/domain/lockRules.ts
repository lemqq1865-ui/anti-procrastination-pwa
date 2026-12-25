import type { DateKey, TaskItem, TimerSession } from '../types';
import { compareDateKeys, parseDateKey, toDateKey } from './dateUtils';
import { MIN_VALID_SESSION_MS } from './timerEngine';

export const COMPLETE_UNLOCK_HOUR = 20;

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

/**
 * Determine whether a task on `taskDateKey` may be marked complete at `now`.
 * - Future date: locked (`reason: 'future'`, `unlockRemainingMs: null`).
 * - Today before 20:00 local: locked (`reason: 'before_20'`, `unlockRemainingMs: ms until 20:00`).
 * - Today at/after 20:00 local: unlocked (`reason: 'unlocked'`, `unlockRemainingMs: 0`).
 * - Past date: retroactively unlocked (`reason: 'past_retroactive'`, `unlockRemainingMs: 0`).
 */
export function canToggleComplete(taskDateKey: DateKey, now: number): CompleteLockResult {
  const todayKey = toDateKey(now);
  const cmp = compareDateKeys(taskDateKey, todayKey);

  if (cmp > 0) {
    return { allowed: false, reason: 'future', unlockRemainingMs: null };
  }

  if (cmp < 0) {
    return { allowed: true, reason: 'past_retroactive', unlockRemainingMs: 0 };
  }

  const { year, month, day } = parseDateKey(todayKey);
  const unlockAt = new Date(year, month - 1, day, COMPLETE_UNLOCK_HOUR, 0, 0, 0).getTime();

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
 * 0 accumulated valid timer duration (>= MIN_VALID_SESSION_MS).
 */
export function needsZeroTimerConfirm(
  task: TaskItem,
  sessions: TimerSession[],
  now: number
): boolean {
  if (task.status === 'completed') {
    return false;
  }

  let validDurationMs = 0;
  for (const session of sessions) {
    if (session.taskId !== task.id) continue;
    if (session.endAt === null) {
      const elapsed = Math.max(0, now - session.startAt);
      if (elapsed >= MIN_VALID_SESSION_MS) {
        validDurationMs += elapsed;
      }
    } else {
      const duration = Math.max(0, session.endAt - session.startAt);
      if (duration >= MIN_VALID_SESSION_MS) {
        validDurationMs += duration;
      }
    }
  }

  return validDurationMs === 0;
}
