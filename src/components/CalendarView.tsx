import React, { useEffect, useMemo, useState } from 'react';
import type { DailyNote, DateKey, TaskItem, TimerSession } from '../types';
import {
  formatDateParts,
  formatDurationCompact,
  getMonthMatrix,
  getYearMonths,
  parseDateKey,
} from '../domain/dateUtils';
import { getHeatmapLevel } from '../domain/analyticsEngine';
import {
  MIN_VALID_SESSION_MS,
  getRootSessionId,
  splitSessionAcrossMidnights,
} from '../domain/timerEngine';

export interface CalendarViewProps {
  selectedDate: DateKey;
  todayKey: DateKey;
  now: number;
  tasks: TaskItem[];
  sessions: TimerSession[];
  notes?: DailyNote[];
  onPickDateAndGoToday: (dateKey: DateKey) => void;
}

type CalendarMode = 'month' | 'year';

interface DayTaskSummary {
  total: number;
  completed: number;
  active: number;
  abandoned: number;
  tasks: TaskItem[];
}

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'] as const;

export const CalendarView: React.FC<CalendarViewProps> = ({
  selectedDate,
  todayKey,
  now,
  tasks,
  sessions,
  notes = [],
  onPickDateAndGoToday,
}) => {
  const initial = parseDateKey(selectedDate);
  const todayParts = parseDateKey(todayKey);

  const [mode, setMode] = useState<CalendarMode>('month');
  const [viewYear, setViewYear] = useState<number>(initial.year);
  const [viewMonth, setViewMonth] = useState<number>(initial.month);
  const [focusedDate, setFocusedDate] = useState<DateKey>(selectedDate);

  useEffect(() => {
    const parsed = parseDateKey(selectedDate);
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
    setFocusedDate(selectedDate);
  }, [selectedDate]);

  /** Per-day total focus duration (ms), honoring root-session >=5s filter and midnight splitting. */
  const focusByDate = useMemo(() => {
    const map = new Map<DateKey, number>();
    const rootTotals = new Map<string, { totalMs: number; running: boolean }>();
    for (const session of sessions) {
      const rootId = getRootSessionId(session.id);
      const entry = rootTotals.get(rootId) ?? { totalMs: 0, running: false };
      if (session.endAt === null) {
        entry.totalMs += Math.max(0, now - session.startAt);
        entry.running = true;
      } else {
        entry.totalMs += Math.max(0, session.endAt - session.startAt);
      }
      rootTotals.set(rootId, entry);
    }

    for (const session of sessions) {
      const root = rootTotals.get(getRootSessionId(session.id));
      if (!root) continue;
      if (session.endAt === null) {
        const elapsed = Math.max(0, now - session.startAt);
        if (elapsed <= 0) continue;
        for (const seg of splitSessionAcrossMidnights(session, now)) {
          const segEnd = seg.endAt ?? now;
          const dur = Math.max(0, segEnd - seg.startAt);
          if (dur > 0) {
            map.set(seg.dateKey, (map.get(seg.dateKey) ?? 0) + dur);
          }
        }
      } else {
        if (!root.running && root.totalMs < MIN_VALID_SESSION_MS) continue;
        for (const seg of splitSessionAcrossMidnights(session, session.endAt)) {
          const segEnd = seg.endAt ?? session.endAt;
          const dur = Math.max(0, segEnd - seg.startAt);
          if (dur > 0) {
            map.set(seg.dateKey, (map.get(seg.dateKey) ?? 0) + dur);
          }
        }
      }
    }

    return map;
  }, [sessions, now]);

  /** Per-day task counts & list. */
  const tasksByDate = useMemo(() => {
    const map = new Map<DateKey, DayTaskSummary>();

    for (const task of tasks) {
      let entry = map.get(task.dateKey);
      if (!entry) {
        entry = { total: 0, completed: 0, active: 0, abandoned: 0, tasks: [] };
        map.set(task.dateKey, entry);
      }
      entry.total += 1;
      if (task.status === 'completed') entry.completed += 1;
      else if (task.status === 'active') entry.active += 1;
      else entry.abandoned += 1;
      entry.tasks.push(task);
    }

    return map;
  }, [tasks]);

  const monthMatrix = useMemo(
    () => getMonthMatrix(viewYear, viewMonth, 1),
    [viewYear, viewMonth]
  );

  const yearMonths = useMemo(() => {
    const base = getYearMonths(viewYear);
    let maxMonthMs = 0;

    const stats = base.map((info) => {
      let totalMs = 0;
      let activeDays = 0;
      let completedCount = 0;

      for (let d = 1; d <= info.daysInMonth; d += 1) {
        const key = formatDateParts(viewYear, info.month, d);
        const dayMs = focusByDate.get(key) ?? 0;
        if (dayMs > 0) {
          totalMs += dayMs;
          activeDays += 1;
        }
        const dayTasks = tasksByDate.get(key);
        if (dayTasks) {
          completedCount += dayTasks.completed;
        }
      }

      if (totalMs > maxMonthMs) maxMonthMs = totalMs;

      return {
        ...info,
        totalMs,
        activeDays,
        completedCount,
      };
    });

    const yearTotalMs = stats.reduce((acc, m) => acc + m.totalMs, 0);
    const yearActiveDays = stats.reduce((acc, m) => acc + m.activeDays, 0);
    const yearCompleted = stats.reduce((acc, m) => acc + m.completedCount, 0);

    return {
      months: stats,
      maxMonthMs,
      yearTotalMs,
      yearActiveDays,
      yearCompleted,
    };
  }, [viewYear, focusByDate, tasksByDate]);

  const focusedSummary = useMemo(() => {
    const parsed = parseDateKey(focusedDate);
    const dayMs = focusByDate.get(focusedDate) ?? 0;
    const taskInfo = tasksByDate.get(focusedDate) ?? {
      total: 0,
      completed: 0,
      active: 0,
      abandoned: 0,
      tasks: [],
    };
    const noteText = notes.find((n) => n.dateKey === focusedDate)?.text ?? '';
    return {
      label: `${parsed.year}年${parsed.month}月${parsed.day}日`,
      dayMs,
      taskInfo,
      noteText,
    };
  }, [focusedDate, focusByDate, tasksByDate, notes]);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth() + 1);
  };

  const jumpToToday = () => {
    setViewYear(todayParts.year);
    setViewMonth(todayParts.month);
    setFocusedDate(todayKey);
  };

  const handleDayTap = (dateKey: DateKey, cellYear: number, cellMonth: number, inCurrentMonth: boolean) => {
    if (dateKey === focusedDate) {
      onPickDateAndGoToday(dateKey);
      return;
    }
    setFocusedDate(dateKey);
    if (!inCurrentMonth) {
      setViewYear(cellYear);
      setViewMonth(cellMonth);
    }
  };

  return (
    <div className="calendar-view">
      {/* Mode Switcher */}
      <div className="calendar-mode-bar" role="tablist" aria-label="日历视图切换">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'month'}
          className={`calendar-mode-tab${mode === 'month' ? ' is-active' : ''}`}
          onClick={() => setMode('month')}
        >
          月视图
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'year'}
          className={`calendar-mode-tab${mode === 'year' ? ' is-active' : ''}`}
          onClick={() => setMode('year')}
        >
          年视图
        </button>
      </div>

      {mode === 'month' ? (
        <>
          <section className="calendar-card" aria-label="月历">
            <div className="calendar-nav">
              <button
                type="button"
                className="planner-icon-btn"
                aria-label="上个月"
                onClick={() => stepMonth(-1)}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>

              <div className="calendar-nav-center">
                <h2 className="calendar-nav-title tabular-nums">
                  {viewYear}年{viewMonth}月
                </h2>
                {(viewYear !== todayParts.year || viewMonth !== todayParts.month) && (
                  <button
                    type="button"
                    className="calendar-today-btn"
                    onClick={jumpToToday}
                  >
                    今天
                  </button>
                )}
              </div>

              <button
                type="button"
                className="planner-icon-btn"
                aria-label="下个月"
                onClick={() => stepMonth(1)}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
            </div>

            <div className="calendar-weekdays" aria-hidden="true">
              {WEEKDAY_HEADERS.map((label) => (
                <span key={label} className="calendar-weekday-cell">
                  {label}
                </span>
              ))}
            </div>

            <div className="calendar-grid">
              {monthMatrix.flat().map((cell) => {
                const dayMs = focusByDate.get(cell.dateKey) ?? 0;
                const level = getHeatmapLevel(dayMs);
                const taskSummary = tasksByDate.get(cell.dateKey);
                const hasCompletedAll =
                  taskSummary !== undefined &&
                  taskSummary.completed > 0 &&
                  taskSummary.active === 0;
                const hasAnyCompleted =
                  taskSummary !== undefined && taskSummary.completed > 0;
                const isTodayCell = cell.dateKey === todayKey;
                const isSelectedCell = cell.dateKey === focusedDate;

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    className={[
                      'calendar-day-cell',
                      !cell.inCurrentMonth ? 'is-outside' : '',
                      isTodayCell ? 'is-today' : '',
                      isSelectedCell ? 'is-selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    aria-label={`${cell.dateKey}${dayMs > 0 ? `，专注 ${formatDurationCompact(dayMs)}` : ''}`}
                    aria-pressed={isSelectedCell}
                    onClick={() =>
                      handleDayTap(cell.dateKey, cell.year, cell.month, cell.inCurrentMonth)
                    }
                  >
                    <span className="calendar-day-num tabular-nums">{cell.day}</span>
                    <span className="calendar-day-indicators">
                      <span
                        className={`calendar-intensity-dot level-${level}`}
                        aria-hidden="true"
                      />
                      {hasAnyCompleted && (
                        <span
                          className={`calendar-check-mark${hasCompletedAll ? ' is-all' : ''}`}
                          aria-hidden="true"
                        >
                          ✓
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="calendar-legend" aria-label="专注时长图例">
              <span className="calendar-legend-label">专注强度</span>
              <div className="calendar-legend-scale">
                <span>少</span>
                <span className="calendar-legend-swatch level-0" />
                <span className="calendar-legend-swatch level-1" />
                <span className="calendar-legend-swatch level-2" />
                <span className="calendar-legend-swatch level-3" />
                <span className="calendar-legend-swatch level-4" />
                <span>多</span>
              </div>
            </div>
          </section>

          {/* Focused Date Summary Card */}
          <section className="calendar-summary-card" aria-label="所选日期概览">
            <div className="calendar-summary-head">
              <div>
                <h3 className="calendar-summary-date tabular-nums">
                  {focusedSummary.label}
                  {focusedDate === todayKey && (
                    <span className="planner-date-badge is-today">今天</span>
                  )}
                </h3>
                <p className="calendar-summary-stats tabular-nums">
                  计划 {focusedSummary.taskInfo.total} 项 · 已完成{' '}
                  {focusedSummary.taskInfo.completed} 项 · 专注{' '}
                  {focusedSummary.dayMs > 0
                    ? formatDurationCompact(focusedSummary.dayMs)
                    : '0分'}
                </p>
              </div>
            </div>

            {focusedSummary.taskInfo.tasks.length > 0 && (
              <ul className="calendar-summary-preview">
                {focusedSummary.taskInfo.tasks.slice(0, 3).map((task) => (
                  <li key={task.id} className={`calendar-preview-item is-${task.status}`}>
                    <span className="calendar-preview-dot" aria-hidden="true" />
                    <span className="calendar-preview-title">{task.title}</span>
                  </li>
                ))}
                {focusedSummary.taskInfo.tasks.length > 3 && (
                  <li className="calendar-preview-more">
                    还有 {focusedSummary.taskInfo.tasks.length - 3} 项计划…
                  </li>
                )}
              </ul>
            )}

            {focusedSummary.noteText && (
              <p className="calendar-summary-note">
                复盘：{focusedSummary.noteText}
              </p>
            )}

            <button
              type="button"
              className="calendar-jump-btn"
              onClick={() => onPickDateAndGoToday(focusedDate)}
            >
              查看并计划这一天
            </button>
          </section>
        </>
      ) : (
        <section className="calendar-card" aria-label="年历">
          <div className="calendar-nav">
            <button
              type="button"
              className="planner-icon-btn"
              aria-label="上一年"
              onClick={() => setViewYear((y) => y - 1)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>

            <div className="calendar-nav-center">
              <h2 className="calendar-nav-title tabular-nums">{viewYear}年</h2>
              {viewYear !== todayParts.year && (
                <button
                  type="button"
                  className="calendar-today-btn"
                  onClick={() => setViewYear(todayParts.year)}
                >
                  今年
                </button>
              )}
            </div>

            <button
              type="button"
              className="planner-icon-btn"
              aria-label="下一年"
              onClick={() => setViewYear((y) => y + 1)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          </div>

          <div className="calendar-year-overview tabular-nums">
            <div className="calendar-year-metric">
              <span className="calendar-year-metric-label">全年专注</span>
              <strong>
                {yearMonths.yearTotalMs > 0
                  ? formatDurationCompact(yearMonths.yearTotalMs)
                  : '0分'}
              </strong>
            </div>
            <div className="calendar-year-metric">
              <span className="calendar-year-metric-label">开工天数</span>
              <strong>{yearMonths.yearActiveDays} 天</strong>
            </div>
            <div className="calendar-year-metric">
              <span className="calendar-year-metric-label">完成任务</span>
              <strong>{yearMonths.yearCompleted} 项</strong>
            </div>
          </div>

          <div className="calendar-year-grid">
            {yearMonths.months.map((m) => {
              const isCurrentMonth =
                viewYear === todayParts.year && m.month === todayParts.month;
              const barPct =
                yearMonths.maxMonthMs > 0
                  ? Math.round((m.totalMs / yearMonths.maxMonthMs) * 100)
                  : 0;

              return (
                <button
                  key={m.month}
                  type="button"
                  className={`calendar-month-card${isCurrentMonth ? ' is-current' : ''}`}
                  onClick={() => {
                    setViewMonth(m.month);
                    setFocusedDate(
                      isCurrentMonth
                        ? todayKey
                        : formatDateParts(viewYear, m.month, 1)
                    );
                    setMode('month');
                  }}
                >
                  <div className="calendar-month-card-head">
                    <span className="calendar-month-label">{m.label}</span>
                    {isCurrentMonth && (
                      <span className="calendar-month-now-dot" aria-hidden="true" />
                    )}
                  </div>
                  <div className="calendar-month-duration tabular-nums">
                    {m.totalMs > 0 ? formatDurationCompact(m.totalMs) : '未记录'}
                  </div>
                  <div className="calendar-month-meta tabular-nums">
                    <span>开工 {m.activeDays} 天</span>
                    <span>完成 {m.completedCount}</span>
                  </div>
                  <div className="calendar-month-bar" aria-hidden="true">
                    <span style={{ width: `${barPct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
