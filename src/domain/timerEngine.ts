import type { DateKey, TaskItem, TimerSession } from '../types';
import { getDayBounds, shiftDateKey, toDateKey } from './dateUtils';

/** Sessions shorter than 5 seconds are discarded as accidental taps. */
export const MIN_VALID_SESSION_MS = 5000;

/** Active sessions running >= 2 hours trigger a forgot-to-pause warning. */
export const LONG_SESSION_WARN_MS = 2 * 60 * 60 * 1000;

export interface TaskTimerStats {
  totalMs: number;
  sessionCount: number;
  isRunning: boolean;
  activeSessionId: string | null;
  activeElapsedMs: number;
}

export type ToggleTimerAction = 'started' | 'paused' | 'discarded_short';

export interface ToggleTimerResult {
  sessions: TimerSession[];
  action: ToggleTimerAction;
  switchedFromTaskId: string | null;
  previousAction?: 'paused' | 'discarded_short' | null;
}

export interface ForgotPauseWarning {
  session: TimerSession;
  elapsedMs: number;
}

let fallbackCounter = 0;

function defaultIdGenerator(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sess_${crypto.randomUUID()}`;
  }
  fallbackCounter += 1;
  return `sess_${Date.now().toString(36)}_${fallbackCounter}`;
}

/**
 * Split a session spanning local midnights into per-day segments:
 * each crossing closes at 23:59:59.999 and resumes next day at 00:00:00.000.
 */
export function splitSessionAcrossMidnights(
  session: TimerSession,
  endAt: number
): TimerSession[] {
  const startKey = toDateKey(session.startAt);
  if (endAt <= session.startAt) {
    return [
      {
        ...session,
        dateKey: startKey,
        endAt: session.startAt,
      },
    ];
  }

  const segments: TimerSession[] = [];
  let cursorStart = session.startAt;
  let cursorKey = startKey;

  while (true) {
    const { endMs: dayEndMs } = getDayBounds(cursorKey);
    const segmentId =
      segments.length === 0 ? session.id : `${session.id}__p${segments.length}`;

    if (endAt <= dayEndMs) {
      segments.push({
        id: segmentId,
        taskId: session.taskId,
        dateKey: cursorKey,
        startAt: cursorStart,
        endAt,
      });
      break;
    }

    segments.push({
      id: segmentId,
      taskId: session.taskId,
      dateKey: cursorKey,
      startAt: cursorStart,
      endAt: dayEndMs,
    });

    cursorKey = shiftDateKey(cursorKey, 1);
    cursorStart = getDayBounds(cursorKey).startMs;
  }

  return segments;
}

/** Return the root session id, stripping any midnight-split suffix (`__pN`). */
export function getRootSessionId(sessionId: string): string {
  return sessionId.replace(/__p\d+$/, '');
}

/** Return the currently running session, if any. */
export function getActiveSession(sessions: TimerSession[]): TimerSession | null {
  for (const session of sessions) {
    if (session.endAt === null) return session;
  }
  return null;
}

/**
 * Compute live timer statistics for a task at timestamp `now`.
 * - Segments belonging to the same midnight-split root session are merged when checking
 *   MIN_VALID_SESSION_MS and count as 1 session (never double-counted).
 * - An active running session adds live elapsed ms to `totalMs` and +1 to `sessionCount`.
 */
export function getTaskStats(
  taskId: string,
  sessions: TimerSession[],
  now: number
): TaskTimerStats {
  let totalMs = 0;
  let sessionCount = 0;
  let isRunning = false;
  let activeSessionId: string | null = null;
  let activeElapsedMs = 0;

  const grouped = new Map<string, { durationMs: number; running: boolean }>();

  for (const session of sessions) {
    if (session.taskId !== taskId) continue;
    const rootId = getRootSessionId(session.id);
    const entry = grouped.get(rootId) ?? { durationMs: 0, running: false };

    if (session.endAt === null) {
      isRunning = true;
      activeSessionId = session.id;
      activeElapsedMs = Math.max(0, now - session.startAt);
      entry.durationMs += activeElapsedMs;
      entry.running = true;
    } else {
      entry.durationMs += Math.max(0, session.endAt - session.startAt);
    }

    grouped.set(rootId, entry);
  }

  for (const entry of grouped.values()) {
    if (entry.running || entry.durationMs >= MIN_VALID_SESSION_MS) {
      totalMs += entry.durationMs;
      sessionCount += 1;
    }
  }

  return {
    totalMs,
    sessionCount,
    isRunning,
    activeSessionId,
    activeElapsedMs,
  };
}

function closeSessionList(
  sessions: TimerSession[],
  targetSessionId: string,
  endAt: number
): { sessions: TimerSession[]; outcome: 'paused' | 'discarded_short' } {
  const next: TimerSession[] = [];
  let outcome: 'paused' | 'discarded_short' = 'paused';

  for (const session of sessions) {
    if (session.id !== targetSessionId) {
      next.push(session);
      continue;
    }
    const elapsed = Math.max(0, endAt - session.startAt);
    if (elapsed < MIN_VALID_SESSION_MS) {
      outcome = 'discarded_short';
      continue;
    }
    next.push(...splitSessionAcrossMidnights(session, endAt));
  }

  return { sessions: next, outcome };
}

/**
 * Toggle timer for a task with global single-active-timer mutual exclusion:
 * - If `taskId` is currently running: pause it (discarding if < 5s, splitting across midnight if needed).
 * - If `taskId` is not running: pause any other running task first, then start a new session for `taskId`.
 */
export function toggleTaskTimer(
  taskId: string,
  taskDateKey: DateKey,
  sessions: TimerSession[],
  now: number,
  createId: () => string = defaultIdGenerator
): ToggleTimerResult {
  const runningForTarget = sessions.find(
    (session) => session.taskId === taskId && session.endAt === null
  );

  if (runningForTarget) {
    const closed = closeSessionList(sessions, runningForTarget.id, now);
    return {
      sessions: closed.sessions,
      action: closed.outcome,
      switchedFromTaskId: null,
    };
  }

  let working = sessions.slice();
  let switchedFromTaskId: string | null = null;
  let previousAction: 'paused' | 'discarded_short' | null = null;

  const otherRunning = working.filter((session) => session.endAt === null);
  for (const active of otherRunning) {
    switchedFromTaskId = active.taskId;
    const closed = closeSessionList(working, active.id, now);
    working = closed.sessions;
    previousAction = closed.outcome;
  }

  const newSession: TimerSession = {
    id: createId(),
    taskId,
    dateKey: toDateKey(now) || taskDateKey,
    startAt: now,
    endAt: null,
  };

  return {
    sessions: [...working, newSession],
    action: 'started',
    switchedFromTaskId,
    previousAction,
  };
}

/** Check if an active session has been running for at least 2 hours. */
export function getForgotPauseWarning(
  sessions: TimerSession[],
  now: number
): ForgotPauseWarning | null {
  const active = getActiveSession(sessions);
  if (!active) return null;
  const elapsedMs = Math.max(0, now - active.startAt);
  if (elapsedMs < LONG_SESSION_WARN_MS) return null;
  return { session: active, elapsedMs };
}

/**
 * Pause and trim an active session for `taskId` to `newEndAt`
 * (e.g. 30 minutes ago or now), applying the 5s filter and midnight splitting.
 */
export function trimActiveSession(
  sessions: TimerSession[],
  taskId: string,
  newEndAt: number
): TimerSession[] {
  const active = sessions.find(
    (session) => session.taskId === taskId && session.endAt === null
  );
  if (!active) return sessions;

  const clampedEnd = Math.max(active.startAt, newEndAt);
  return closeSessionList(sessions, active.id, clampedEnd).sessions;
}

/**
 * Pick an icebreaker task for today to break decision paralysis ("不知道干啥"):
 * 1. Among today's active tasks (sorted by sortOrder, then createdAt),
 *    pick the first task with 0 sessions.
 * 2. If all have >= 1 session, pick the active task with the lowest totalMs.
 */
export function pickIcebreakerTask(
  tasks: TaskItem[],
  sessions: TimerSession[],
  now: number
): TaskItem | null {
  const todayKey = toDateKey(now);
  const candidates = tasks
    .filter((task) => task.dateKey === todayKey && task.status === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);

  if (candidates.length === 0) return null;

  const withStats = candidates.map((task) => ({
    task,
    stats: getTaskStats(task.id, sessions, now),
  }));

  const unstarted = withStats.find((entry) => entry.stats.sessionCount === 0);
  if (unstarted) return unstarted.task;

  let lowest = withStats[0];
  for (let i = 1; i < withStats.length; i += 1) {
    if (withStats[i].stats.totalMs < lowest.stats.totalMs) {
      lowest = withStats[i];
    }
  }
  return lowest.task;
}
