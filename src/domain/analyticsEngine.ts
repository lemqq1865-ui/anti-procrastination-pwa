import type { DateKey, TaskItem, TimerSession } from '../types';
import {
  compareDateKeys,
  getMonthBounds,
  getWeekBounds,
  getYearBounds,
  parseDateKey,
  shiftDateKey,
  toDateKey,
} from './dateUtils';
import {
  MIN_VALID_SESSION_MS,
  getRootSessionId,
  splitSessionAcrossMidnights,
} from './timerEngine';

export type AnalyticsScope = 'day' | 'week' | 'month' | 'year';

export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatmapDay {
  dateKey: DateKey;
  totalMs: number;
  level: HeatmapLevel;
}

export interface FakePlanItem {
  title: string;
  plannedCount: number;
  totalDurationMs: number;
  lastPlannedDateKey: DateKey;
}

export interface TagDistributionItem {
  tag: string;
  totalMs: number;
  share: number;
  sessionCount: number;
}

export interface AnalyticsReport {
  scope: AnalyticsScope;
  anchorDateKey: DateKey;
  startDateKey: DateKey;
  endDateKey: DateKey;
  totalDurationMs: number;
  totalSessions: number;
  avgSessionMs: number;
  avgSessionDiagnosis: string;
  plannedTaskCount: number;
  startedTaskCount: number;
  completedTaskCount: number;
  startupRate: number;
  completionRate: number;
  /** 24-element array of active timer minutes for local hours 0..23. */
  hourlyDistribution: number[];
  /** Tag breakdown of focus duration in the current scope, sorted descending. */
  tagDistribution: TagDistributionItem[];
  /** Every calendar day of the anchor year (365 or 366 entries). */
  yearHeatmap: HeatmapDay[];
  currentStreak: number;
  longestStreak: number;
  fakePlanRadar: FakePlanItem[];
}

interface ResolvedSegment {
  rootSessionId: string;
  taskId: string;
  dateKey: DateKey;
  startAt: number;
  endAt: number;
  durationMs: number;
}

function getScopeRange(
  scope: AnalyticsScope,
  anchorDateKey: DateKey
): { startKey: DateKey; endKey: DateKey } {
  switch (scope) {
    case 'day':
      return { startKey: anchorDateKey, endKey: anchorDateKey };
    case 'week': {
      const { startKey, endKey } = getWeekBounds(anchorDateKey);
      return { startKey, endKey };
    }
    case 'month': {
      const { startKey, endKey } = getMonthBounds(anchorDateKey);
      return { startKey, endKey };
    }
    case 'year': {
      const { year } = parseDateKey(anchorDateKey);
      const { startKey, endKey } = getYearBounds(year);
      return { startKey, endKey };
    }
  }
}

function isInRange(dateKey: DateKey, startKey: DateKey, endKey: DateKey): boolean {
  return (
    compareDateKeys(dateKey, startKey) >= 0 && compareDateKeys(dateKey, endKey) <= 0
  );
}

/**
 * Expand all valid completed sessions (root session >= 5s) and any currently running session
 * (projected up to `now`) into single-day resolved segments without dropping short post-midnight tails.
 */
function resolveValidSegments(
  sessions: TimerSession[],
  now: number
): ResolvedSegment[] {
  const rootMeta = new Map<string, { totalMs: number; running: boolean }>();
  for (const session of sessions) {
    const rootId = getRootSessionId(session.id);
    const meta = rootMeta.get(rootId) ?? { totalMs: 0, running: false };
    if (session.endAt === null) {
      meta.totalMs += Math.max(0, now - session.startAt);
      meta.running = true;
    } else {
      meta.totalMs += Math.max(0, session.endAt - session.startAt);
    }
    rootMeta.set(rootId, meta);
  }

  const segments: ResolvedSegment[] = [];

  for (const session of sessions) {
    const rootId = getRootSessionId(session.id);
    const meta = rootMeta.get(rootId);
    if (!meta) continue;

    if (session.endAt === null) {
      const elapsed = Math.max(0, now - session.startAt);
      if (elapsed <= 0) continue;
      for (const seg of splitSessionAcrossMidnights(session, now)) {
        const endAt = seg.endAt ?? now;
        const durationMs = Math.max(0, endAt - seg.startAt);
        if (durationMs > 0) {
          segments.push({
            rootSessionId: rootId,
            taskId: seg.taskId,
            dateKey: seg.dateKey,
            startAt: seg.startAt,
            endAt,
            durationMs,
          });
        }
      }
    } else {
      if (!meta.running && meta.totalMs < MIN_VALID_SESSION_MS) continue;
      for (const seg of splitSessionAcrossMidnights(session, session.endAt)) {
        const endAt = seg.endAt ?? session.endAt;
        const segDur = Math.max(0, endAt - seg.startAt);
        if (segDur > 0) {
          segments.push({
            rootSessionId: rootId,
            taskId: seg.taskId,
            dateKey: seg.dateKey,
            startAt: seg.startAt,
            endAt,
            durationMs: segDur,
          });
        }
      }
    }
  }

  return segments;
}

export function getAvgSessionDiagnosis(
  avgSessionMs: number,
  totalSessions: number
): string {
  if (totalSessions === 0 || avgSessionMs <= 0) {
    return '尚未开始计时';
  }
  const minutes = avgSessionMs / 60000;
  if (minutes < 10) {
    return '碎片启动 · 容易被打断';
  }
  if (minutes < 25) {
    return '短时推进 · 适合破冰起步';
  }
  if (minutes < 50) {
    return '专注节奏良好 · 高效区间';
  }
  return '深度心流 · 注意适时休息';
}

export function getHeatmapLevel(totalMs: number): HeatmapLevel {
  if (totalMs <= 0) return 0;
  const minutes = totalMs / 60000;
  if (minutes < 30) return 1;
  if (minutes < 90) return 2;
  if (minutes < 180) return 3;
  return 4;
}

function accumulateHourlyDistribution(segments: ResolvedSegment[]): number[] {
  const bucketsMs = new Array<number>(24).fill(0);

  for (const seg of segments) {
    let cursor = seg.startAt;
    while (cursor < seg.endAt) {
      const date = new Date(cursor);
      const hour = date.getHours();
      const nextHourMs = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        hour + 1,
        0,
        0,
        0
      ).getTime();
      const sliceEnd = Math.min(seg.endAt, nextHourMs);
      bucketsMs[hour] += sliceEnd - cursor;
      cursor = sliceEnd;
    }
  }

  return bucketsMs.map((ms) => Math.round((ms / 60000) * 100) / 100);
}

/**
 * Identify "fake plan" titles: tasks repeatedly planned with 0 timer duration.
 * Prefers titles planned >= 2 times with 0 total duration; if none exist,
 * falls back to 0-duration titles ranked by planned count.
 */
export function computeFakePlanRadar(
  tasks: TaskItem[],
  sessions: TimerSession[],
  now: number,
  limit = 5
): FakePlanItem[] {
  const segments = resolveValidSegments(sessions, now);
  const durationByTaskId = new Map<string, number>();
  for (const seg of segments) {
    durationByTaskId.set(
      seg.taskId,
      (durationByTaskId.get(seg.taskId) ?? 0) + seg.durationMs
    );
  }

  const grouped = new Map<
    string,
    { title: string; plannedCount: number; totalDurationMs: number; lastPlannedDateKey: DateKey }
  >();

  for (const task of tasks) {
    const cleanTitle = task.title.trim();
    if (!cleanTitle) continue;
    const key = cleanTitle.toLowerCase();
    const taskDuration = durationByTaskId.get(task.id) ?? 0;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        title: cleanTitle,
        plannedCount: 1,
        totalDurationMs: taskDuration,
        lastPlannedDateKey: task.dateKey,
      });
    } else {
      existing.plannedCount += 1;
      existing.totalDurationMs += taskDuration;
      if (compareDateKeys(task.dateKey, existing.lastPlannedDateKey) > 0) {
        existing.lastPlannedDateKey = task.dateKey;
      }
    }
  }

  const zeroDuration = Array.from(grouped.values()).filter(
    (entry) => entry.totalDurationMs === 0
  );
  const repeated = zeroDuration.filter((entry) => entry.plannedCount >= 2);
  const pool = repeated.length > 0 ? repeated : zeroDuration;

  pool.sort(
    (a, b) =>
      b.plannedCount - a.plannedCount ||
      compareDateKeys(b.lastPlannedDateKey, a.lastPlannedDateKey) ||
      a.title.localeCompare(b.title)
  );

  return pool.slice(0, limit);
}

/** Compute comprehensive analytics report for day / week / month / year scopes. */
export function computeAnalytics(
  tasks: TaskItem[],
  sessions: TimerSession[],
  scope: AnalyticsScope,
  anchorDateKey: DateKey,
  now: number
): AnalyticsReport {
  const { startKey, endKey } = getScopeRange(scope, anchorDateKey);
  const allSegments = resolveValidSegments(sessions, now);

  const scopedSegments = allSegments.filter((seg) =>
    isInRange(seg.dateKey, startKey, endKey)
  );
  const totalDurationMs = scopedSegments.reduce(
    (sum, seg) => sum + seg.durationMs,
    0
  );
  const distinctScopedRoots = new Set(scopedSegments.map((seg) => seg.rootSessionId));
  const totalSessions = distinctScopedRoots.size;
  const avgSessionMs =
    totalSessions > 0 ? Math.round(totalDurationMs / totalSessions) : 0;
  const avgSessionDiagnosis = getAvgSessionDiagnosis(avgSessionMs, totalSessions);

  // Task duration lookup across all valid segments so tasks started slightly past midnight still count as started.
  const durationByTaskId = new Map<string, number>();
  for (const seg of allSegments) {
    durationByTaskId.set(
      seg.taskId,
      (durationByTaskId.get(seg.taskId) ?? 0) + seg.durationMs
    );
  }

  const scopedTasks = tasks.filter((task) =>
    isInRange(task.dateKey, startKey, endKey)
  );
  const plannedTaskCount = scopedTasks.length;
  const startedTaskCount = scopedTasks.filter(
    (task) => (durationByTaskId.get(task.id) ?? 0) > 0
  ).length;
  const completedTaskCount = scopedTasks.filter(
    (task) => task.status === 'completed'
  ).length;

  const startupRate =
    plannedTaskCount > 0 ? startedTaskCount / plannedTaskCount : 0;
  const completionRate =
    plannedTaskCount > 0 ? completedTaskCount / plannedTaskCount : 0;

  const hourlyDistribution = accumulateHourlyDistribution(scopedSegments);

  // Tag duration breakdown for scoped sessions
  const taskTagById = new Map<string, string>();
  for (const task of tasks) {
    taskTagById.set(task.id, task.tag?.trim() || '未分类');
  }
  const tagMap = new Map<string, { totalMs: number; rootIds: Set<string> }>();
  for (const seg of scopedSegments) {
    const tag = taskTagById.get(seg.taskId) ?? '未分类';
    const entry = tagMap.get(tag) ?? { totalMs: 0, rootIds: new Set<string>() };
    entry.totalMs += seg.durationMs;
    entry.rootIds.add(seg.rootSessionId);
    tagMap.set(tag, entry);
  }
  const tagDistribution: TagDistributionItem[] = Array.from(tagMap.entries())
    .map(([tag, info]) => ({
      tag,
      totalMs: info.totalMs,
      share: totalDurationMs > 0 ? info.totalMs / totalDurationMs : 0,
      sessionCount: info.rootIds.size,
    }))
    .sort((a, b) => b.totalMs - a.totalMs || a.tag.localeCompare(b.tag));

  // Year heatmap & streaks anchored on anchorDateKey's year
  const { year } = parseDateKey(anchorDateKey);
  const yearBounds = getYearBounds(year);
  const durationByDate = new Map<DateKey, number>();
  for (const seg of allSegments) {
    durationByDate.set(
      seg.dateKey,
      (durationByDate.get(seg.dateKey) ?? 0) + seg.durationMs
    );
  }

  const yearHeatmap: HeatmapDay[] = yearBounds.dateKeys.map((dateKey) => {
    const totalMs = durationByDate.get(dateKey) ?? 0;
    return {
      dateKey,
      totalMs,
      level: getHeatmapLevel(totalMs),
    };
  });

  let longestStreak = 0;
  let run = 0;
  for (const day of yearHeatmap) {
    if (day.totalMs > 0) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 0;
    }
  }

  const todayKey = toDateKey(now);
  const streakAnchor =
    compareDateKeys(todayKey, yearBounds.startKey) >= 0 &&
    compareDateKeys(todayKey, yearBounds.endKey) <= 0
      ? todayKey
      : yearBounds.endKey;

  let currentStreak = 0;
  let cursorKey: DateKey | null = streakAnchor;
  if ((durationByDate.get(cursorKey) ?? 0) === 0 && cursorKey === todayKey) {
    const yesterdayKey = shiftDateKey(todayKey, -1);
    cursorKey = (durationByDate.get(yesterdayKey) ?? 0) > 0 ? yesterdayKey : null;
  }

  while (
    cursorKey !== null &&
    compareDateKeys(cursorKey, yearBounds.startKey) >= 0 &&
    (durationByDate.get(cursorKey) ?? 0) > 0
  ) {
    currentStreak += 1;
    cursorKey = shiftDateKey(cursorKey, -1);
  }

  const fakePlanRadar = computeFakePlanRadar(scopedTasks, sessions, now, 5);

  return {
    scope,
    anchorDateKey,
    startDateKey: startKey,
    endDateKey: endKey,
    totalDurationMs,
    totalSessions,
    avgSessionMs,
    avgSessionDiagnosis,
    plannedTaskCount,
    startedTaskCount,
    completedTaskCount,
    startupRate,
    completionRate,
    hourlyDistribution,
    tagDistribution,
    yearHeatmap,
    currentStreak,
    longestStreak,
    fakePlanRadar,
  };
}
