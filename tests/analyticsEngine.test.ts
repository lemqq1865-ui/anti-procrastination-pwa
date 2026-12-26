import { describe, expect, it } from 'vitest';
import {
  computeAnalytics,
  computeFakePlanRadar,
  getAvgSessionDiagnosis,
} from '../src/domain/analyticsEngine';
import type { TaskItem, TimerSession } from '../src/types';

function localTs(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss = 0
): number {
  return new Date(y, m - 1, d, hh, mm, ss, 0).getTime();
}

describe('analyticsEngine', () => {
  const now = localTs(2026, 3, 12, 21, 0, 0); // Thursday, 2026-03-12

  const tasks: TaskItem[] = [
    // Week of 2026-03-09..2026-03-15
    { id: 't1', dateKey: '2026-03-10', title: '核心开发', status: 'completed', createdAt: 1, sortOrder: 0 },
    { id: 't2', dateKey: '2026-03-11', title: '核心开发', status: 'completed', createdAt: 2, sortOrder: 0 },
    { id: 't3', dateKey: '2026-03-12', title: '写文档', status: 'active', createdAt: 3, sortOrder: 0 },
    { id: 't4', dateKey: '2026-03-12', title: '背单词', status: 'active', createdAt: 4, sortOrder: 1 },
    { id: 't5', dateKey: '2026-03-10', title: '背单词', status: 'active', createdAt: 5, sortOrder: 1 },
    { id: 't6', dateKey: '2026-03-11', title: '背单词', status: 'active', createdAt: 6, sortOrder: 1 },
    { id: 't7', dateKey: '2026-03-11', title: '整理相册', status: 'active', createdAt: 7, sortOrder: 2 },
    { id: 't8', dateKey: '2026-03-12', title: '整理相册', status: 'active', createdAt: 8, sortOrder: 2 },
    // Earlier in same month & year
    { id: 't9', dateKey: '2026-03-01', title: '月度复盘', status: 'completed', createdAt: 9, sortOrder: 0 },
    { id: 't10', dateKey: '2026-01-05', title: '年度计划', status: 'completed', createdAt: 10, sortOrder: 0 },
  ];

  const sessions: TimerSession[] = [
    // 2026-03-10: 09:30 -> 10:15 (45m across hour 9 & 10)
    {
      id: 's1',
      taskId: 't1',
      dateKey: '2026-03-10',
      startAt: localTs(2026, 3, 10, 9, 30),
      endAt: localTs(2026, 3, 10, 10, 15),
    },
    // 2026-03-11: 14:00 -> 15:00 (60m)
    {
      id: 's2',
      taskId: 't2',
      dateKey: '2026-03-11',
      startAt: localTs(2026, 3, 11, 14, 0),
      endAt: localTs(2026, 3, 11, 15, 0),
    },
    // 2026-03-12: 20:00 -> 20:30 (30m)
    {
      id: 's3',
      taskId: 't3',
      dateKey: '2026-03-12',
      startAt: localTs(2026, 3, 12, 20, 0),
      endAt: localTs(2026, 3, 12, 20, 30),
    },
    // 2026-03-01: 11:00 -> 11:20 (20m)
    {
      id: 's4',
      taskId: 't9',
      dateKey: '2026-03-01',
      startAt: localTs(2026, 3, 1, 11, 0),
      endAt: localTs(2026, 3, 1, 11, 20),
    },
    // 2026-01-05: 08:00 -> 11:30 (210m -> heatmap level 4)
    {
      id: 's5',
      taskId: 't10',
      dateKey: '2026-01-05',
      startAt: localTs(2026, 1, 5, 8, 0),
      endAt: localTs(2026, 1, 5, 11, 30),
    },
  ];

  it('computes day scope metrics, rates, and 24-hour distribution', () => {
    const report = computeAnalytics(tasks, sessions, 'day', '2026-03-12', now);
    expect(report.startDateKey).toBe('2026-03-12');
    expect(report.endDateKey).toBe('2026-03-12');
    expect(report.totalDurationMs).toBe(30 * 60 * 1000);
    expect(report.totalSessions).toBe(1);
    expect(report.avgSessionMs).toBe(30 * 60 * 1000);
    expect(report.avgSessionDiagnosis).toBe(getAvgSessionDiagnosis(30 * 60 * 1000, 1));
    expect(report.plannedTaskCount).toBe(3); // t3, t4, t8
    expect(report.startedTaskCount).toBe(1); // t3
    expect(report.completedTaskCount).toBe(0);
    expect(report.startupRate).toBeCloseTo(1 / 3);
    expect(report.completionRate).toBe(0);
    expect(report.hourlyDistribution).toHaveLength(24);
    expect(report.hourlyDistribution[20]).toBe(30);
    expect(report.hourlyDistribution[9]).toBe(0);
  });

  it('computes week scope metrics, cross-hour buckets, and fake plan radar', () => {
    const report = computeAnalytics(tasks, sessions, 'week', '2026-03-12', now);
    expect(report.startDateKey).toBe('2026-03-09');
    expect(report.endDateKey).toBe('2026-03-15');
    expect(report.totalDurationMs).toBe((45 + 60 + 30) * 60 * 1000);
    expect(report.totalSessions).toBe(3);
    expect(report.avgSessionMs).toBe(45 * 60 * 1000);
    expect(report.plannedTaskCount).toBe(8);
    expect(report.startedTaskCount).toBe(3);
    expect(report.completedTaskCount).toBe(2);
    expect(report.startupRate).toBeCloseTo(3 / 8);
    expect(report.completionRate).toBeCloseTo(2 / 8);

    // 2026-03-10 09:30-10:15 splits into 30m in hour 9 and 15m in hour 10
    expect(report.hourlyDistribution[9]).toBe(30);
    expect(report.hourlyDistribution[10]).toBe(15);
    expect(report.hourlyDistribution[14]).toBe(60);
    expect(report.hourlyDistribution[20]).toBe(30);

    // Fake plan radar: 背单词 (3x, 0ms) then 整理相册 (2x, 0ms)
    expect(report.fakePlanRadar.map((f) => [f.title, f.plannedCount])).toEqual([
      ['背单词', 3],
      ['整理相册', 2],
    ]);

    // Tag distribution (untagged grouped as 未分类)
    expect(report.tagDistribution).toEqual([
      {
        tag: '未分类',
        totalMs: (45 + 60 + 30) * 60 * 1000,
        share: 1,
        sessionCount: 3,
      },
    ]);
  });

  it('breaks down focus duration by task tags sorted descending', () => {
    const taggedTasks: TaskItem[] = [
      { id: 'tg1', dateKey: '2026-03-12', title: '写代码', tag: '工作', status: 'active', createdAt: 1, sortOrder: 0 },
      { id: 'tg2', dateKey: '2026-03-12', title: '看书', tag: '学习', status: 'active', createdAt: 2, sortOrder: 1 },
      { id: 'tg3', dateKey: '2026-03-12', title: '杂项', status: 'active', createdAt: 3, sortOrder: 2 },
    ];
    const taggedSessions: TimerSession[] = [
      { id: 'ts1', taskId: 'tg1', dateKey: '2026-03-12', startAt: localTs(2026, 3, 12, 9, 0), endAt: localTs(2026, 3, 12, 10, 0) }, // 60m
      { id: 'ts2', taskId: 'tg2', dateKey: '2026-03-12', startAt: localTs(2026, 3, 12, 11, 0), endAt: localTs(2026, 3, 12, 11, 30) }, // 30m
      { id: 'ts3', taskId: 'tg3', dateKey: '2026-03-12', startAt: localTs(2026, 3, 12, 12, 0), endAt: localTs(2026, 3, 12, 12, 10) }, // 10m
    ];
    const report = computeAnalytics(taggedTasks, taggedSessions, 'day', '2026-03-12', now);
    expect(report.tagDistribution.map((x) => [x.tag, Math.round(x.share * 100), x.sessionCount])).toEqual([
      ['工作', 60, 1],
      ['学习', 30, 1],
      ['未分类', 10, 1],
    ]);
  });

  it('counts midnight-split root sessions as 1 session across week scope', () => {
    const crossTasks: TaskItem[] = [
      { id: 'cm1', dateKey: '2026-03-10', title: '深夜编码', tag: '工作', status: 'active', createdAt: 1, sortOrder: 0 },
    ];
    const crossSessions: TimerSession[] = [
      { id: 's_mid', taskId: 'cm1', dateKey: '2026-03-10', startAt: localTs(2026, 3, 10, 23, 50), endAt: localTs(2026, 3, 10, 23, 59, 59) },
      { id: 's_mid__p1', taskId: 'cm1', dateKey: '2026-03-11', startAt: localTs(2026, 3, 11, 0, 0), endAt: localTs(2026, 3, 11, 0, 0, 3) },
    ];
    const report = computeAnalytics(crossTasks, crossSessions, 'week', '2026-03-11', now);
    expect(report.totalSessions).toBe(1);
    expect(report.tagDistribution[0].sessionCount).toBe(1);
    const day11 = computeAnalytics(crossTasks, crossSessions, 'day', '2026-03-11', now);
    expect(day11.totalDurationMs).toBe(3000);
    expect(day11.totalSessions).toBe(1);
  });

  it('computes month and year scopes plus full yearHeatmap and streaks', () => {
    const monthReport = computeAnalytics(tasks, sessions, 'month', '2026-03-12', now);
    expect(monthReport.totalDurationMs).toBe((45 + 60 + 30 + 20) * 60 * 1000);
    expect(monthReport.plannedTaskCount).toBe(9);
    expect(monthReport.completedTaskCount).toBe(3);

    const yearReport = computeAnalytics(tasks, sessions, 'year', '2026-03-12', now);
    expect(yearReport.totalDurationMs).toBe((45 + 60 + 30 + 20 + 210) * 60 * 1000);
    expect(yearReport.yearHeatmap).toHaveLength(365);

    const jan5 = yearReport.yearHeatmap.find((d) => d.dateKey === '2026-01-05');
    const mar1 = yearReport.yearHeatmap.find((d) => d.dateKey === '2026-03-01');
    const mar11 = yearReport.yearHeatmap.find((d) => d.dateKey === '2026-03-11');
    const mar2 = yearReport.yearHeatmap.find((d) => d.dateKey === '2026-03-02');
    expect(jan5?.level).toBe(4); // 210m >= 180m
    expect(mar1?.level).toBe(1); // 20m < 30m
    expect(mar11?.level).toBe(2); // 60m < 90m
    expect(mar2?.level).toBe(0); // 0m

    // Consecutive active days: Mar 10, Mar 11, Mar 12 -> streak 3
    expect(yearReport.currentStreak).toBe(3);
    expect(yearReport.longestStreak).toBe(3);
  });

  it('keeps currentStreak alive if today has 0ms yet but yesterday was active', () => {
    const nextDayMorning = localTs(2026, 3, 13, 9, 0, 0);
    const report = computeAnalytics(tasks, sessions, 'day', '2026-03-13', nextDayMorning);
    expect(report.currentStreak).toBe(3);

    // Two days later with no activity on Mar 13 or Mar 14 -> streak resets to 0
    const twoDaysLater = localTs(2026, 3, 14, 9, 0, 0);
    const broken = computeAnalytics(tasks, sessions, 'day', '2026-03-14', twoDaysLater);
    expect(broken.currentStreak).toBe(0);
    expect(broken.longestStreak).toBe(3);
  });

  it('falls back to 0-duration tasks ranked by count when none appear >=2 times', () => {
    const singleTasks: TaskItem[] = [
      { id: 'x1', dateKey: '2026-03-12', title: '看论文', status: 'active', createdAt: 1, sortOrder: 0 },
      { id: 'x2', dateKey: '2026-03-12', title: '学吉他', status: 'active', createdAt: 2, sortOrder: 1 },
    ];
    const radar = computeFakePlanRadar(singleTasks, [], now);
    expect(radar).toHaveLength(2);
    expect(radar.every((item) => item.totalDurationMs === 0)).toBe(true);
  });
});
