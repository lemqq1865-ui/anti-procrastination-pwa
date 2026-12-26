import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  DEFAULT_TEMPLATES,
  clearAllData,
  exportBackup,
  importBackup,
  loadAllData,
  postponeTaskToNextDay,
  rolloverYesterdayTasks,
  saveDailyNote,
  savePreferences,
  saveSession,
  saveTask,
  validateBackup,
} from '../src/storage/db';
import type { AppBackup, TaskItem, TimerSession } from '../src/types';

describe('storage/db', () => {
  beforeEach(async () => {
    await clearAllData();
  });

  it('seeds default Chinese templates on first launch and persists CRUD updates', async () => {
    const initial = await loadAllData();
    expect(initial.tasks).toEqual([]);
    expect(initial.sessions).toEqual([]);
    expect(initial.templates.length).toBe(DEFAULT_TEMPLATES.length);
    expect(initial.templates.map((t) => t.title)).toContain('核心工作推进');

    const task: TaskItem = {
      id: 't1',
      dateKey: '2026-04-01',
      title: '完成需求文档',
      tag: '工作',
      status: 'active',
      createdAt: 1_700_000_000_000,
      sortOrder: 0,
    };
    const session: TimerSession = {
      id: 's1',
      taskId: 't1',
      dateKey: '2026-04-01',
      startAt: 1_700_000_000_000,
      endAt: 1_700_000_600_000,
    };

    await saveTask(task);
    await saveSession(session);

    const loaded = await loadAllData();
    expect(loaded.tasks).toEqual([task]);
    expect(loaded.sessions).toEqual([session]);
  });

  it('exports and imports AppBackup JSON with strict schema validation', async () => {
    const task: TaskItem = {
      id: 't_bak',
      dateKey: '2026-04-02',
      title: '测试备份还原',
      status: 'completed',
      completedAt: 1_700_001_000_000,
      createdAt: 1_700_000_000_000,
      sortOrder: 0,
    };
    await saveTask(task);

    const exported = await exportBackup(1_700_002_000_000);
    expect(exported.version).toBe(1);
    expect(exported.exportedAt).toBe(1_700_002_000_000);
    expect(exported.tasks).toEqual([task]);

    await clearAllData();
    const afterClear = await loadAllData();
    expect(afterClear.tasks).toEqual([]);

    const restored = await importBackup(JSON.stringify(exported));
    expect(restored.tasks).toEqual([task]);

    const reloaded = await loadAllData();
    expect(reloaded.tasks).toEqual([task]);
  });

  it('rejects malformed backups during validation and import', async () => {
    expect(validateBackup('{invalid json').valid).toBe(false);
    expect(validateBackup({ version: 2, exportedAt: 1, tasks: [], sessions: [], templates: [] }).valid).toBe(false);

    const badStatus: AppBackup = {
      version: 1,
      exportedAt: 123,
      tasks: [
        {
          id: 't1',
          dateKey: '2026-04-01',
          title: 'bad',
          status: 'unknown' as TaskItem['status'],
          createdAt: 1,
          sortOrder: 0,
        },
      ],
      sessions: [],
      templates: [],
    };
    expect(validateBackup(badStatus).valid).toBe(false);
    await expect(importBackup(badStatus)).rejects.toThrow();
  });

  it('rolls over yesterday active tasks to today while deduplicating by title', () => {
    const tasks: TaskItem[] = [
      { id: 'y1', dateKey: '2026-04-01', title: '未完成任务A', tag: '工作', status: 'active', createdAt: 1, sortOrder: 0 },
      { id: 'y2', dateKey: '2026-04-01', title: '已完成任务', status: 'completed', createdAt: 2, sortOrder: 1 },
      { id: 'y3', dateKey: '2026-04-01', title: '已放弃任务', status: 'abandoned', createdAt: 3, sortOrder: 2 },
      { id: 'y4', dateKey: '2026-04-01', title: '  已在今天的任务 ', status: 'active', createdAt: 4, sortOrder: 3 },
      { id: 'y5', dateKey: '2026-04-01', title: '未完成任务B', status: 'active', createdAt: 5, sortOrder: 4 },
      { id: 't1', dateKey: '2026-04-02', title: '已在今天的任务', status: 'active', createdAt: 10, sortOrder: 0 },
    ];

    let idSeq = 0;
    const rolled = rolloverYesterdayTasks(
      '2026-04-01',
      '2026-04-02',
      tasks,
      1_700_010_000_000,
      () => `rolled_${++idSeq}`
    );

    expect(rolled).toEqual([
      {
        id: 'rolled_1',
        dateKey: '2026-04-02',
        title: '未完成任务A',
        tag: '工作',
        status: 'active',
        createdAt: 1_700_010_000_000,
        sortOrder: 1,
      },
      {
        id: 'rolled_2',
        dateKey: '2026-04-02',
        title: '未完成任务B',
        tag: undefined,
        status: 'active',
        createdAt: 1_700_010_000_000,
        sortOrder: 2,
      },
    ]);
  });

  it('postpones a task by creating a fresh 0-timer copy on next day and deduplicating by title', () => {
    const source: TaskItem = {
      id: 'today_1',
      dateKey: '2026-04-01',
      title: '写周报',
      tag: '工作',
      status: 'active',
      createdAt: 100,
      sortOrder: 0,
    };
    const existingNextDay: TaskItem = {
      id: 'tom_1',
      dateKey: '2026-04-02',
      title: '跑步',
      status: 'active',
      createdAt: 200,
      sortOrder: 2,
    };

    const copied = postponeTaskToNextDay(
      source,
      '2026-04-02',
      [source, existingNextDay],
      999,
      () => 'tom_copy'
    );
    expect(copied).toEqual({
      id: 'tom_copy',
      dateKey: '2026-04-02',
      title: '写周报',
      tag: '工作',
      status: 'active',
      createdAt: 999,
      sortOrder: 3,
    });
    // Original task untouched
    expect(source.dateKey).toBe('2026-04-01');

    // Duplicate title on next day returns null
    const dup = postponeTaskToNextDay(
      source,
      '2026-04-02',
      [source, existingNextDay, copied!],
      1000,
      () => 'tom_dup'
    );
    expect(dup).toBeNull();
  });

  it('persists daily notes and preferences and stays backward-compatible with legacy v1 backups', async () => {
    await saveDailyNote({ dateKey: '2026-04-03', text: '下午少看手机效率翻倍', updatedAt: 500 });
    await savePreferences({ ...DEFAULT_PREFERENCES, dailyGoalMinutes: 45, unlockHour: 21 });

    const snap = await loadAllData();
    expect(snap.notes).toEqual([{ dateKey: '2026-04-03', text: '下午少看手机效率翻倍', updatedAt: 500 }]);
    expect(snap.preferences.dailyGoalMinutes).toBe(45);
    expect(snap.preferences.unlockHour).toBe(21);

    const exported = await exportBackup(600);
    expect(exported.notes).toHaveLength(1);
    expect(exported.preferences?.dailyGoalMinutes).toBe(45);

    // Legacy v1 backup without notes/preferences still imports cleanly
    const legacy: AppBackup = {
      version: 1,
      exportedAt: 700,
      tasks: [],
      sessions: [],
      templates: DEFAULT_TEMPLATES,
    };
    const imported = await importBackup(JSON.stringify(legacy));
    expect(imported.version).toBe(1);
    const reloaded = await loadAllData();
    expect(reloaded.notes).toEqual([]);
    expect(reloaded.preferences.dailyGoalMinutes).toBe(DEFAULT_PREFERENCES.dailyGoalMinutes);
  });
});
