import { describe, expect, it } from 'vitest';
import {
  COMPLETE_UNLOCK_HOUR,
  canToggleComplete,
  needsZeroTimerConfirm,
} from '../src/domain/lockRules';
import type { TaskItem, TimerSession } from '../src/types';

function localTs(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss: number,
  ms = 0
): number {
  return new Date(y, m - 1, d, hh, mm, ss, ms).getTime();
}

describe('lockRules', () => {
  it('exposes COMPLETE_UNLOCK_HOUR = 20', () => {
    expect(COMPLETE_UNLOCK_HOUR).toBe(20);
  });

  it('locks today at 19:59:59 and unlocks at 20:00:00 local time', () => {
    const at195959 = localTs(2026, 6, 10, 19, 59, 59, 0);
    expect(canToggleComplete('2026-06-10', at195959)).toEqual({
      allowed: false,
      reason: 'before_20',
      unlockRemainingMs: 1000,
    });

    const at195959999 = localTs(2026, 6, 10, 19, 59, 59, 999);
    expect(canToggleComplete('2026-06-10', at195959999)).toEqual({
      allowed: false,
      reason: 'before_20',
      unlockRemainingMs: 1,
    });

    const at200000 = localTs(2026, 6, 10, 20, 0, 0, 0);
    expect(canToggleComplete('2026-06-10', at200000)).toEqual({
      allowed: true,
      reason: 'unlocked',
      unlockRemainingMs: 0,
    });

    const at223000 = localTs(2026, 6, 10, 22, 30, 0, 0);
    expect(canToggleComplete('2026-06-10', at223000)).toEqual({
      allowed: true,
      reason: 'unlocked',
      unlockRemainingMs: 0,
    });
  });

  it('allows retroactive completion for past dates regardless of time of day', () => {
    const morning = localTs(2026, 6, 10, 8, 30, 0);
    expect(canToggleComplete('2026-06-09', morning)).toEqual({
      allowed: true,
      reason: 'past_retroactive',
      unlockRemainingMs: 0,
    });
  });

  it('locks future dates even after 20:00', () => {
    const night = localTs(2026, 6, 10, 21, 0, 0);
    expect(canToggleComplete('2026-06-11', night)).toEqual({
      allowed: false,
      reason: 'future',
      unlockRemainingMs: null,
    });
  });

  it('flags zero-timer confirmation accurately', () => {
    const now = localTs(2026, 6, 10, 20, 30, 0);
    const task: TaskItem = {
      id: 't1',
      dateKey: '2026-06-10',
      title: '写周报',
      status: 'active',
      createdAt: now - 3600_000,
      sortOrder: 0,
    };

    // No sessions -> needs confirmation
    expect(needsZeroTimerConfirm(task, [], now)).toBe(true);

    // Only invalid <5s completed session -> still needs confirmation
    const shortSessions: TimerSession[] = [
      { id: 's1', taskId: 't1', dateKey: '2026-06-10', startAt: now - 10_000, endAt: now - 6_500 },
    ];
    expect(needsZeroTimerConfirm(task, shortSessions, now)).toBe(true);

    // Running session <5s -> still needs confirmation
    const tinyRunning: TimerSession[] = [
      { id: 's2', taskId: 't1', dateKey: '2026-06-10', startAt: now - 3_000, endAt: null },
    ];
    expect(needsZeroTimerConfirm(task, tinyRunning, now)).toBe(true);

    // Completed session >=5s -> no confirmation needed
    const validCompleted: TimerSession[] = [
      { id: 's3', taskId: 't1', dateKey: '2026-06-10', startAt: now - 60_000, endAt: now - 10_000 },
    ];
    expect(needsZeroTimerConfirm(task, validCompleted, now)).toBe(false);

    // Running session >=5s -> no confirmation needed
    const validRunning: TimerSession[] = [
      { id: 's4', taskId: 't1', dateKey: '2026-06-10', startAt: now - 15_000, endAt: null },
    ];
    expect(needsZeroTimerConfirm(task, validRunning, now)).toBe(false);

    // Uncompleting an already completed task -> no confirmation needed
    expect(needsZeroTimerConfirm({ ...task, status: 'completed' }, [], now)).toBe(false);
  });
});
