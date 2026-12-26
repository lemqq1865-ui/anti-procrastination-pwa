import { describe, expect, it } from 'vitest';
import {
  LONG_SESSION_WARN_MS,
  MIN_VALID_SESSION_MS,
  getForgotPauseWarning,
  getTaskStats,
  pickIcebreakerTask,
  splitSessionAcrossMidnights,
  toggleTaskTimer,
  trimActiveSession,
} from '../src/domain/timerEngine';
import type { TaskItem, TimerSession } from '../src/types';

function localTs(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss = 0,
  ms = 0
): number {
  return new Date(y, m - 1, d, hh, mm, ss, ms).getTime();
}

describe('timerEngine', () => {
  it('starts a task, discards <5s accidental tap, and saves >=5s sessions on pause', () => {
    const t0 = localTs(2026, 4, 1, 9, 0, 0);
    let seq = 0;
    const idGen = () => `s_${++seq}`;

    const started = toggleTaskTimer('taskA', '2026-04-01', [], t0, idGen);
    expect(started.action).toBe('started');
    expect(started.switchedFromTaskId).toBeNull();
    expect(started.sessions).toHaveLength(1);
    expect(started.sessions[0]).toEqual({
      id: 's_1',
      taskId: 'taskA',
      dateKey: '2026-04-01',
      startAt: t0,
      endAt: null,
    });

    // Pause after 4.999s -> discarded
    const shortPause = toggleTaskTimer(
      'taskA',
      '2026-04-01',
      started.sessions,
      t0 + MIN_VALID_SESSION_MS - 1,
      idGen
    );
    expect(shortPause.action).toBe('discarded_short');
    expect(shortPause.sessions).toHaveLength(0);

    // Start again and pause after exactly 5s -> kept
    const restarted = toggleTaskTimer('taskA', '2026-04-01', [], t0 + 10_000, idGen);
    const validPause = toggleTaskTimer(
      'taskA',
      '2026-04-01',
      restarted.sessions,
      t0 + 10_000 + MIN_VALID_SESSION_MS,
      idGen
    );
    expect(validPause.action).toBe('paused');
    expect(validPause.sessions).toHaveLength(1);
    expect(validPause.sessions[0].endAt).toBe(t0 + 10_000 + MIN_VALID_SESSION_MS);
  });

  it('enforces single-active-timer mutual exclusion when switching A -> B', () => {
    const t0 = localTs(2026, 4, 1, 10, 0, 0);
    let seq = 0;
    const idGen = () => `s_${++seq}`;

    const startA = toggleTaskTimer('taskA', '2026-04-01', [], t0, idGen);
    // Switch to B after 2 minutes -> A closes cleanly, B starts
    const switchToB = toggleTaskTimer(
      'taskB',
      '2026-04-01',
      startA.sessions,
      t0 + 120_000,
      idGen
    );
    expect(switchToB.action).toBe('started');
    expect(switchToB.switchedFromTaskId).toBe('taskA');
    expect(switchToB.previousAction).toBe('paused');
    expect(switchToB.sessions).toHaveLength(2);
    expect(switchToB.sessions[0].taskId).toBe('taskA');
    expect(switchToB.sessions[0].endAt).toBe(t0 + 120_000);
    expect(switchToB.sessions[1].taskId).toBe('taskB');
    expect(switchToB.sessions[1].endAt).toBeNull();

    // Switch back to A after only 2 seconds -> B is discarded (<5s), A starts
    const switchBackToA = toggleTaskTimer(
      'taskA',
      '2026-04-01',
      switchToB.sessions,
      t0 + 122_000,
      idGen
    );
    expect(switchBackToA.action).toBe('started');
    expect(switchBackToA.switchedFromTaskId).toBe('taskB');
    expect(switchBackToA.previousAction).toBe('discarded_short');
    expect(switchBackToA.sessions.filter((s) => s.taskId === 'taskB')).toHaveLength(0);
    expect(switchBackToA.sessions.filter((s) => s.endAt === null)).toHaveLength(1);
  });

  it('splits sessions crossing local midnight into exact per-day segments', () => {
    const start = localTs(2026, 4, 1, 23, 50, 0, 0);
    const end = localTs(2026, 4, 2, 0, 15, 0, 0);
    const active: TimerSession = {
      id: 's_mid',
      taskId: 'taskA',
      dateKey: '2026-04-01',
      startAt: start,
      endAt: null,
    };

    const segments = splitSessionAcrossMidnights(active, end);
    expect(segments).toHaveLength(2);
    expect(segments[0]).toEqual({
      id: 's_mid',
      taskId: 'taskA',
      dateKey: '2026-04-01',
      startAt: start,
      endAt: localTs(2026, 4, 1, 23, 59, 59, 999),
    });
    expect(segments[1]).toEqual({
      id: 's_mid__p1',
      taskId: 'taskA',
      dateKey: '2026-04-02',
      startAt: localTs(2026, 4, 2, 0, 0, 0, 0),
      endAt: end,
    });

    // Multi-day split via toggleTaskTimer pause
    const endDay3 = localTs(2026, 4, 3, 0, 5, 0, 0);
    const paused = toggleTaskTimer('taskA', '2026-04-01', [active], endDay3);
    expect(paused.action).toBe('paused');
    expect(paused.sessions).toHaveLength(3);
    expect(paused.sessions.map((s) => s.dateKey)).toEqual([
      '2026-04-01',
      '2026-04-02',
      '2026-04-03',
    ]);
  });

  it('computes live task stats filtering out <5s completed sessions', () => {
    const t0 = localTs(2026, 4, 1, 14, 0, 0);
    const sessions: TimerSession[] = [
      { id: 's1', taskId: 't1', dateKey: '2026-04-01', startAt: t0, endAt: t0 + 3_000 }, // ignored (<5s)
      { id: 's2', taskId: 't1', dateKey: '2026-04-01', startAt: t0 + 10_000, endAt: t0 + 70_000 }, // 60s
      { id: 's3', taskId: 't1', dateKey: '2026-04-01', startAt: t0 + 100_000, endAt: null }, // running 25s
    ];

    const stats = getTaskStats('t1', sessions, t0 + 125_000);
    expect(stats).toEqual({
      totalMs: 85_000,
      sessionCount: 2,
      isRunning: true,
      activeSessionId: 's3',
      activeElapsedMs: 25_000,
    });
  });

  it('counts midnight-split segments as 1 root session and preserves short post-midnight tails', () => {
    const start = localTs(2026, 4, 1, 23, 59, 0, 0);
    const end = localTs(2026, 4, 2, 0, 0, 3, 0); // 63s total, 3s tail after midnight (<5s)
    const active: TimerSession = {
      id: 's_cross',
      taskId: 't_cross',
      dateKey: '2026-04-01',
      startAt: start,
      endAt: null,
    };
    const paused = toggleTaskTimer('t_cross', '2026-04-01', [active], end);
    expect(paused.sessions).toHaveLength(2);

    const stats = getTaskStats('t_cross', paused.sessions, end + 10_000);
    expect(stats.sessionCount).toBe(1);
    expect(stats.totalMs).toBe(62_999); // 59.999s before midnight + 3.000s after midnight
  });

  it('detects >=2h forgot-to-pause sessions and trims active sessions', () => {
    const start = localTs(2026, 4, 1, 10, 0, 0);
    const sessions: TimerSession[] = [
      { id: 's_long', taskId: 't1', dateKey: '2026-04-01', startAt: start, endAt: null },
    ];

    expect(getForgotPauseWarning(sessions, start + LONG_SESSION_WARN_MS - 1)).toBeNull();

    const warning = getForgotPauseWarning(sessions, start + LONG_SESSION_WARN_MS + 600_000);
    expect(warning).not.toBeNull();
    expect(warning?.session.id).toBe('s_long');
    expect(warning?.elapsedMs).toBe(LONG_SESSION_WARN_MS + 600_000);

    // User chooses "pause at 30 minutes ago"
    const now = start + LONG_SESSION_WARN_MS + 600_000;
    const trimmed = trimActiveSession(sessions, 't1', now - 30 * 60 * 1000);
    expect(trimmed).toHaveLength(1);
    expect(trimmed[0].endAt).toBe(now - 30 * 60 * 1000);
  });

  it('picks an icebreaker task: first unstarted active task, else lowest totalMs', () => {
    const now = localTs(2026, 4, 1, 15, 0, 0);
    const tasks: TaskItem[] = [
      { id: 'done', dateKey: '2026-04-01', title: '已完成', status: 'completed', createdAt: 1, sortOrder: 0 },
      { id: 'otherDay', dateKey: '2026-04-02', title: '明天', status: 'active', createdAt: 2, sortOrder: 0 },
      { id: 'a', dateKey: '2026-04-01', title: '任务A', status: 'active', createdAt: 3, sortOrder: 1 },
      { id: 'b', dateKey: '2026-04-01', title: '任务B', status: 'active', createdAt: 4, sortOrder: 2 },
      { id: 'c', dateKey: '2026-04-01', title: '任务C', status: 'active', createdAt: 5, sortOrder: 3 },
    ];

    // Task A already started, B and C have 0 sessions -> picks B (first unstarted by sortOrder)
    const sessions1: TimerSession[] = [
      { id: 's1', taskId: 'a', dateKey: '2026-04-01', startAt: now - 600_000, endAt: now - 300_000 },
    ];
    expect(pickIcebreakerTask(tasks, sessions1, now)?.id).toBe('b');

    // All active tasks have >=1 session -> picks one with lowest totalMs (C: 60s < A: 300s < B: 600s)
    const sessions2: TimerSession[] = [
      { id: 's1', taskId: 'a', dateKey: '2026-04-01', startAt: now - 900_000, endAt: now - 600_000 },
      { id: 's2', taskId: 'b', dateKey: '2026-04-01', startAt: now - 800_000, endAt: now - 200_000 },
      { id: 's3', taskId: 'c', dateKey: '2026-04-01', startAt: now - 100_000, endAt: now - 40_000 },
    ];
    expect(pickIcebreakerTask(tasks, sessions2, now)?.id).toBe('c');

    // No active tasks today -> null
    expect(
      pickIcebreakerTask(
        tasks.filter((t) => t.status !== 'active' || t.dateKey !== '2026-04-01'),
        [],
        now
      )
    ).toBeNull();
  });
});
