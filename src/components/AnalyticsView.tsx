import { useEffect, useMemo, useRef, useState } from 'react';
import type { DateKey, TaskItem, TimerSession } from '../types';
import {
  computeAnalytics,
  type AnalyticsScope,
  type HeatmapDay,
} from '../domain/analyticsEngine';
import {
  compareDateKeys,
  formatDateParts,
  formatDurationCompact,
  getDaysInMonth,
  parseDateKey,
  shiftDateKey,
} from '../domain/dateUtils';

export interface AnalyticsViewProps {
  selectedDate: DateKey;
  todayKey: DateKey;
  now: number;
  tasks: TaskItem[];
  sessions: TimerSession[];
  onJumpToDate: (dateKey: DateKey) => void;
}

const SCOPE_OPTIONS: { value: AnalyticsScope; label: string }[] = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'year', label: '年' },
];

const AXIS_HOURS = [0, 6, 12, 18, 23];
const WEEKDAY_LABELS: { row: number; label: string }[] = [
  { row: 0, label: '一' },
  { row: 2, label: '三' },
  { row: 4, label: '五' },
  { row: 6, label: '日' },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function shiftAnchorByScope(
  anchorDate: DateKey,
  scope: AnalyticsScope,
  delta: -1 | 1
): DateKey {
  if (scope === 'day') {
    return shiftDateKey(anchorDate, delta);
  }
  if (scope === 'week') {
    return shiftDateKey(anchorDate, delta * 7);
  }
  const { year, month, day } = parseDateKey(anchorDate);
  if (scope === 'month') {
    const totalMonths = year * 12 + (month - 1) + delta;
    const nextYear = Math.floor(totalMonths / 12);
    const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
    const clampedDay = Math.min(day, getDaysInMonth(nextYear, nextMonth));
    return formatDateParts(nextYear, nextMonth, clampedDay);
  }
  const nextYear = year + delta;
  const clampedDay = Math.min(day, getDaysInMonth(nextYear, month));
  return formatDateParts(nextYear, month, clampedDay);
}

function formatPeriodLabel(
  scope: AnalyticsScope,
  anchorDate: DateKey,
  startDateKey: DateKey,
  endDateKey: DateKey
): string {
  const anchor = parseDateKey(anchorDate);
  if (scope === 'day') {
    return `${anchor.year}年${anchor.month}月${anchor.day}日`;
  }
  if (scope === 'week') {
    const start = parseDateKey(startDateKey);
    const end = parseDateKey(endDateKey);
    if (start.year !== end.year) {
      return `${start.year}年${start.month}月${start.day}日 - ${end.year}年${end.month}月${end.day}日`;
    }
    return `${start.year}年 ${start.month}月${start.day}日 - ${end.month}月${end.day}日`;
  }
  if (scope === 'month') {
    return `${anchor.year}年${anchor.month}月`;
  }
  return `${anchor.year}年`;
}

function formatDateKeyChinese(dateKey: DateKey): string {
  const { year, month, day } = parseDateKey(dateKey);
  return `${year}年${month}月${day}日`;
}

function formatMinutesLabel(minutes: number): string {
  if (minutes <= 0) return '0 分钟';
  if (minutes < 1) return `${minutes.toFixed(1)} 分钟`;
  const rounded = Math.round(minutes * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded} 分钟` : `${rounded} 分钟`;
}

function getDiagnosisTone(
  avgSessionMs: number,
  totalSessions: number
): 'muted' | 'danger' | 'amber' | 'emerald' {
  if (totalSessions === 0 || avgSessionMs <= 0) return 'muted';
  const minutes = avgSessionMs / 60000;
  if (minutes < 10) return 'danger';
  if (minutes < 25) return 'amber';
  return 'emerald';
}

interface HeatmapCellLayout {
  day: HeatmapDay;
  col: number;
  row: number;
}

interface MonthLabelPos {
  month: number;
  col: number;
}

function buildHeatmapGrid(yearHeatmap: HeatmapDay[], anchorYear: number): {
  cells: HeatmapCellLayout[];
  monthLabels: MonthLabelPos[];
  totalCols: number;
} {
  // Monday = 0 .. Sunday = 6
  const jan1Weekday = (new Date(anchorYear, 0, 1).getDay() + 6) % 7;
  const cells: HeatmapCellLayout[] = [];
  const monthLabels: MonthLabelPos[] = [];
  const seenMonths = new Set<number>();

  yearHeatmap.forEach((day, idx) => {
    const offset = jan1Weekday + idx;
    const col = Math.floor(offset / 7);
    const row = offset % 7;
    cells.push({ day, col, row });

    const { month, day: dayOfMonth } = parseDateKey(day.dateKey);
    if (dayOfMonth === 1 && !seenMonths.has(month)) {
      seenMonths.add(month);
      monthLabels.push({ month, col });
    }
  });

  const totalCols = Math.ceil((jan1Weekday + yearHeatmap.length) / 7);
  return { cells, monthLabels, totalCols };
}

export function AnalyticsView({
  selectedDate,
  todayKey,
  now,
  tasks,
  sessions,
  onJumpToDate,
}: AnalyticsViewProps) {
  const heatmapScrollRef = useRef<HTMLDivElement | null>(null);
  const [scope, setScope] = useState<AnalyticsScope>('day');
  const [anchorDate, setAnchorDate] = useState<DateKey>(selectedDate || todayKey);
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [selectedHeatmapKey, setSelectedHeatmapKey] = useState<DateKey | null>(
    selectedDate || todayKey
  );

  useEffect(() => {
    setAnchorDate(selectedDate);
    setSelectedHeatmapKey(selectedDate);
  }, [selectedDate]);

  const report = useMemo(
    () => computeAnalytics(tasks, sessions, scope, anchorDate, now),
    [tasks, sessions, scope, anchorDate, now]
  );

  const anchorYear = useMemo(() => parseDateKey(anchorDate).year, [anchorDate]);

  const isCurrentPeriod = useMemo(
    () =>
      compareDateKeys(todayKey, report.startDateKey) >= 0 &&
      compareDateKeys(todayKey, report.endDateKey) <= 0,
    [todayKey, report.startDateKey, report.endDateKey]
  );

  const periodLabel = useMemo(
    () => formatPeriodLabel(scope, anchorDate, report.startDateKey, report.endDateKey),
    [scope, anchorDate, report.startDateKey, report.endDateKey]
  );

  // Hourly distribution stats
  const { maxHourMinutes, peakHour, hasHourlyData } = useMemo(() => {
    let maxVal = 0;
    let peak = -1;
    report.hourlyDistribution.forEach((val, hour) => {
      if (val > maxVal) {
        maxVal = val;
        peak = hour;
      }
    });
    return {
      maxHourMinutes: maxVal,
      peakHour: peak,
      hasHourlyData: maxVal > 0,
    };
  }, [report.hourlyDistribution]);

  const activeHour = selectedHour !== null ? selectedHour : peakHour >= 0 ? peakHour : null;

  // Heatmap layout & selected day lookup
  const heatmapGrid = useMemo(
    () => buildHeatmapGrid(report.yearHeatmap, anchorYear),
    [report.yearHeatmap, anchorYear]
  );

  const selectedHeatmapDay = useMemo(() => {
    const key = selectedHeatmapKey ?? anchorDate;
    return (
      report.yearHeatmap.find((d) => d.dateKey === key) ??
      report.yearHeatmap.find((d) => d.dateKey === anchorDate) ??
      report.yearHeatmap[0] ??
      null
    );
  }, [report.yearHeatmap, selectedHeatmapKey, anchorDate]);

  const startupPct = Math.round(report.startupRate * 100);
  const completionPct = Math.round(report.completionRate * 100);
  const diagnosisTone = getDiagnosisTone(report.avgSessionMs, report.totalSessions);

  // Hourly chart SVG geometry
  const barChartWidth = 360;
  const barChartHeight = 148;
  const barPadLeft = 28;
  const barPadRight = 8;
  const barPadTop = 18;
  const barPadBottom = 24;
  const plotWidth = barChartWidth - barPadLeft - barPadRight;
  const plotHeight = barChartHeight - barPadTop - barPadBottom;
  const slotWidth = plotWidth / 24;
  const barWidth = Math.max(6, slotWidth - 4);
  const yCeiling = maxHourMinutes > 0 ? Math.max(5, Math.ceil(maxHourMinutes / 5) * 5) : 10;

  // Heatmap SVG geometry
  const cellSize = 12;
  const cellGap = 3;
  const cellStep = cellSize + cellGap;
  const hmPadLeft = 24;
  const hmPadTop = 20;
  const hmWidth = hmPadLeft + heatmapGrid.totalCols * cellStep + 6;
  const hmHeight = hmPadTop + 7 * cellStep + 4;

  useEffect(() => {
    const scroller = heatmapScrollRef.current;
    if (!scroller) return;
    const targetKey = selectedHeatmapKey ?? anchorDate;
    const match = heatmapGrid.cells.find((c) => c.day.dateKey === targetKey);
    if (!match) return;
    const cellCenterX = hmPadLeft + match.col * cellStep + cellSize / 2;
    const targetLeft = Math.max(0, cellCenterX - scroller.clientWidth / 2);
    scroller.scrollLeft = targetLeft;
  }, [anchorYear, heatmapGrid.cells, hmPadLeft, cellStep, cellSize, anchorDate, selectedHeatmapKey]);

  const handleShift = (delta: -1 | 1) => {
    const next = shiftAnchorByScope(anchorDate, scope, delta);
    setAnchorDate(next);
    setSelectedHour(null);
    if (parseDateKey(next).year !== anchorYear) {
      setSelectedHeatmapKey(next);
    }
  };

  const handleBackToCurrent = () => {
    setAnchorDate(todayKey);
    setSelectedHeatmapKey(todayKey);
    setSelectedHour(null);
  };

  return (
    <div className="analytics-view" data-testid="analytics-view">
      {/* Scope segmented control + period navigator */}
      <section className="analytics-controls" aria-label="统计周期筛选">
        <div className="analytics-scope-bar" role="tablist" aria-label="统计维度">
          {SCOPE_OPTIONS.map((opt) => {
            const active = scope === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                className={`analytics-scope-btn${active ? ' is-active' : ''}`}
                onClick={() => {
                  setScope(opt.value);
                  setSelectedHour(null);
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="analytics-nav-row">
          <button
            type="button"
            className="analytics-nav-btn"
            aria-label="上一周期"
            onClick={() => handleShift(-1)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M15 6l-6 6 6 6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <div className="analytics-period-center">
            <span className="analytics-period-label tabular-nums">{periodLabel}</span>
            {!isCurrentPeriod && (
              <button
                type="button"
                className="analytics-today-btn"
                onClick={handleBackToCurrent}
              >
                回到当前
              </button>
            )}
          </div>

          <button
            type="button"
            className="analytics-nav-btn"
            aria-label="下一周期"
            onClick={() => handleShift(1)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M9 6l6 6-6 6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </section>

      {/* Core KPI 2x2 Grid */}
      <section className="analytics-kpi-grid" aria-label="核心数据指标">
        <article className="kpi-card">
          <span className="kpi-label">总专注时长</span>
          <strong className="kpi-value tabular-nums">
            {formatDurationCompact(report.totalDurationMs)}
          </strong>
          <span className="kpi-sub tabular-nums">
            总计时 {report.totalSessions} 次
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">启动率</span>
          <strong className="kpi-value kpi-value--emerald tabular-nums">
            {startupPct}%
          </strong>
          <span className="kpi-sub tabular-nums">
            已开工 {report.startedTaskCount} / 总计划 {report.plannedTaskCount}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">完成率</span>
          <strong className="kpi-value kpi-value--amber tabular-nums">
            {completionPct}%
          </strong>
          <span className="kpi-sub tabular-nums">
            已完成 {report.completedTaskCount} / 总计划 {report.plannedTaskCount}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">平均单次时长</span>
          <strong className="kpi-value tabular-nums">
            {formatDurationCompact(report.avgSessionMs)}
          </strong>
          <span className={`kpi-diagnosis-badge kpi-diagnosis-badge--${diagnosisTone}`}>
            {report.avgSessionDiagnosis}
          </span>
        </article>
      </section>

      {/* 24-Hour Distribution SVG Bar Chart */}
      <section className="analytics-card" aria-label="24 小时专注时段分布">
        <div className="analytics-card-header">
          <div>
            <h2 className="analytics-card-title">24 小时专注时段分布</h2>
            <p className="analytics-card-desc">找到你最容易进入状态的黄金小时</p>
          </div>
          {hasHourlyData && peakHour >= 0 && (
            <span className="hourly-peak-chip tabular-nums">
              高峰 {pad2(peakHour)}:00
            </span>
          )}
        </div>

        {!hasHourlyData ? (
          <div className="analytics-empty-state">
            <span className="analytics-empty-icon" aria-hidden="true">⏱</span>
            <p className="analytics-empty-text">当前周期暂无专注计时记录</p>
            <p className="analytics-empty-hint">
              点开任意任务开始计时，即可统计你的 24 小时专注节律
            </p>
          </div>
        ) : (
          <>
            <div className="hourly-tooltip-bar tabular-nums" role="status" aria-live="polite">
              {activeHour !== null ? (
                <>
                  <span className="hourly-tooltip-time">
                    {pad2(activeHour)}:00 - {pad2(activeHour)}:59
                  </span>
                  <span className="hourly-tooltip-dot" aria-hidden="true">·</span>
                  <strong className="hourly-tooltip-val">
                    {formatMinutesLabel(report.hourlyDistribution[activeHour] ?? 0)}
                  </strong>
                  {activeHour === peakHour && (
                    <span className="hourly-tooltip-peak-tag">最专注</span>
                  )}
                </>
              ) : (
                <span className="hourly-tooltip-hint">点击任意时段柱子查看专注分钟数</span>
              )}
            </div>

            <div className="hourly-chart-wrap">
              <svg
                className="hourly-chart-svg"
                viewBox={`0 0 ${barChartWidth} ${barChartHeight}`}
                role="img"
                aria-label="24 小时专注时段分布柱状图"
              >
                {/* Horizontal reference gridlines */}
                {[0, 0.5, 1].map((ratio) => {
                  const y = barPadTop + plotHeight * (1 - ratio);
                  const tickVal = Math.round(yCeiling * ratio);
                  return (
                    <g key={ratio}>
                      <line
                        x1={barPadLeft}
                        y1={y}
                        x2={barChartWidth - barPadRight}
                        y2={y}
                        className={
                          ratio === 0 ? 'hourly-axis-baseline' : 'hourly-grid-line'
                        }
                      />
                      {ratio > 0 && (
                        <text
                          x={barPadLeft - 4}
                          y={y + 3}
                          textAnchor="end"
                          className="hourly-y-label tabular-nums"
                        >
                          {tickVal}m
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* 24 hourly bars */}
                {report.hourlyDistribution.map((minutes, hour) => {
                  const x = barPadLeft + hour * slotWidth + (slotWidth - barWidth) / 2;
                  const barH =
                    minutes > 0
                      ? Math.max(4, (minutes / yCeiling) * plotHeight)
                      : 2;
                  const y = barPadTop + plotHeight - barH;
                  const isPeak = hour === peakHour && minutes > 0;
                  const isActive = hour === activeHour;
                  const barClass = [
                    'hourly-bar',
                    minutes <= 0
                      ? 'hourly-bar--empty'
                      : isPeak
                        ? 'hourly-bar--peak'
                        : 'hourly-bar--filled',
                    isActive ? 'is-selected' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <g
                      key={hour}
                      className="hourly-bar-group"
                      role="button"
                      tabIndex={0}
                      aria-label={`${pad2(hour)}:00 - ${pad2(hour)}:59，${formatMinutesLabel(minutes)}`}
                      onClick={() => setSelectedHour(hour)}
                      onMouseEnter={() => setSelectedHour(hour)}
                      onFocus={() => setSelectedHour(hour)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedHour(hour);
                        }
                      }}
                    >
                      <rect
                        x={barPadLeft + hour * slotWidth}
                        y={barPadTop}
                        width={slotWidth}
                        height={plotHeight}
                        fill="transparent"
                      />
                      <rect
                        x={x}
                        y={y}
                        width={barWidth}
                        height={barH}
                        rx={minutes > 0 ? 3 : 1}
                        className={barClass}
                      />
                      {isPeak && (
                        <circle
                          cx={x + barWidth / 2}
                          cy={Math.max(barPadTop - 6, y - 6)}
                          r="2.5"
                          className="hourly-peak-dot"
                        />
                      )}
                    </g>
                  );
                })}

                {/* X-axis hour ticks */}
                {AXIS_HOURS.map((hour) => {
                  const cx = barPadLeft + hour * slotWidth + slotWidth / 2;
                  return (
                    <text
                      key={hour}
                      x={cx}
                      y={barChartHeight - 6}
                      textAnchor="middle"
                      className="hourly-x-label tabular-nums"
                    >
                      {hour}点
                    </text>
                  );
                })}
              </svg>
            </div>
          </>
        )}
      </section>

      {/* Tag Focus Breakdown */}
      {report.tagDistribution.length > 0 && (
        <section className="analytics-card" aria-label="标签耗时分布">
          <div className="analytics-card-header">
            <div>
              <h2 className="analytics-card-title">标签耗时分布</h2>
              <p className="analytics-card-desc">查看当前周期的时间实际花在哪些方向</p>
            </div>
          </div>
          <ul className="tag-dist-list">
            {report.tagDistribution.map((item) => {
              const pct = Math.round(item.share * 100);
              return (
                <li key={item.tag} className="tag-dist-item">
                  <div className="tag-dist-row">
                    <span className="tag-dist-name">{item.tag}</span>
                    <span className="tag-dist-meta tabular-nums">
                      {formatDurationCompact(item.totalMs)} · {pct}%（{item.sessionCount}次）
                    </span>
                  </div>
                  <div className="tag-dist-track" aria-hidden="true">
                    <div
                      className="tag-dist-fill"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Annual Focus Heatmap (52-week scrollable SVG) */}
      <section className="analytics-card" aria-label="年度专注热力图">
        <div className="analytics-card-header">
          <div>
            <h2 className="analytics-card-title">{anchorYear} 年专注热力图</h2>
            <p className="analytics-card-desc">点选任意日期格子可查看并跳转当天计划</p>
          </div>
        </div>

        <div className="heatmap-streak-row">
          <div className="heatmap-streak-pill">
            <span className="heatmap-streak-label">当前连续开工</span>
            <strong className="heatmap-streak-num tabular-nums">
              {report.currentStreak} 天
            </strong>
          </div>
          <div className="heatmap-streak-pill">
            <span className="heatmap-streak-label">历史最长</span>
            <strong className="heatmap-streak-num tabular-nums">
              {report.longestStreak} 天
            </strong>
          </div>
        </div>

        <div
          ref={heatmapScrollRef}
          className="heatmap-scroll"
          role="region"
          aria-label="年度专注热力图滚动区域"
        >
          <svg
            className="heatmap-svg"
            width={hmWidth}
            height={hmHeight}
            viewBox={`0 0 ${hmWidth} ${hmHeight}`}
            role="img"
            aria-label={`${anchorYear}年专注热力图`}
          >
            {/* Month labels */}
            {heatmapGrid.monthLabels.map(({ month, col }) => (
              <text
                key={month}
                x={hmPadLeft + col * cellStep}
                y={12}
                className="heatmap-month-label"
              >
                {month}月
              </text>
            ))}

            {/* Weekday labels */}
            {WEEKDAY_LABELS.map(({ row, label }) => (
              <text
                key={row}
                x={0}
                y={hmPadTop + row * cellStep + cellSize - 2}
                className="heatmap-weekday-label"
              >
                {label}
              </text>
            ))}

            {/* Day cells */}
            {heatmapGrid.cells.map(({ day, col, row }) => {
              const isSelected = selectedHeatmapDay?.dateKey === day.dateKey;
              const isToday = day.dateKey === todayKey;
              const x = hmPadLeft + col * cellStep;
              const y = hmPadTop + row * cellStep;
              return (
                <rect
                  key={day.dateKey}
                  x={x}
                  y={y}
                  width={cellSize}
                  height={cellSize}
                  rx={3}
                  role="button"
                  tabIndex={0}
                  aria-label={`${formatDateKeyChinese(day.dateKey)}，专注 ${formatDurationCompact(day.totalMs)}`}
                  className={[
                    'heatmap-cell',
                    `heatmap-level-${day.level}`,
                    isSelected ? 'is-selected' : '',
                    isToday ? 'is-today' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => setSelectedHeatmapKey(day.dateKey)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedHeatmapKey(day.dateKey);
                    }
                  }}
                />
              );
            })}
          </svg>
        </div>

        <div className="heatmap-footer">
          <div className="heatmap-legend" aria-label="热力等级图例">
            <span className="heatmap-legend-text">少</span>
            {[0, 1, 2, 3, 4].map((lvl) => (
              <span
                key={lvl}
                className={`heatmap-legend-swatch heatmap-level-${lvl}`}
                aria-hidden="true"
              />
            ))}
            <span className="heatmap-legend-text">多</span>
          </div>
        </div>

        {selectedHeatmapDay && (
          <div className="heatmap-detail-bar">
            <div className="heatmap-detail-info">
              <span className="heatmap-detail-date tabular-nums">
                {formatDateKeyChinese(selectedHeatmapDay.dateKey)}
              </span>
              <span className="heatmap-detail-dur tabular-nums">
                {selectedHeatmapDay.totalMs > 0
                  ? `专注 ${formatDurationCompact(selectedHeatmapDay.totalMs)}`
                  : '未开工（0秒）'}
              </span>
            </div>
            <button
              type="button"
              className="heatmap-jump-btn"
              onClick={() => onJumpToDate(selectedHeatmapDay.dateKey)}
            >
              查看当天
            </button>
          </div>
        )}
      </section>

      {/* "Fake Plan" Radar Leaderboard */}
      <section className="analytics-card" aria-label="假计划雷达榜">
        <div className="analytics-card-header">
          <div>
            <h2 className="analytics-card-title">「假计划」雷达榜</h2>
            <p className="analytics-card-desc">
              反复写进计划却 0 计时的任务，帮你看清拖延盲区
            </p>
          </div>
        </div>

        {report.fakePlanRadar.length === 0 ? (
          <div className="analytics-empty-state analytics-empty-state--positive">
            <span className="analytics-empty-icon" aria-hidden="true">✓</span>
            <p className="analytics-empty-text">暂无假计划，行动力不错</p>
            <p className="analytics-empty-hint">
              写下来的计划都实际动起来了，继续保持这个节奏
            </p>
          </div>
        ) : (
          <ol className="fakeplan-list">
            {report.fakePlanRadar.map((item, idx) => (
              <li key={`${item.title}-${idx}`} className="fakeplan-item">
                <span className="fakeplan-rank tabular-nums">{idx + 1}</span>
                <div className="fakeplan-body">
                  <div className="fakeplan-top-row">
                    <span className="fakeplan-title">{item.title}</span>
                    <span className="fakeplan-count-badge tabular-nums">
                      写了 {item.plannedCount} 次，0 计时
                    </span>
                  </div>
                  <div className="fakeplan-meta-row">
                    <span className="fakeplan-nudge">建议拆分更小动作或删掉</span>
                    <button
                      type="button"
                      className="fakeplan-date-link tabular-nums"
                      onClick={() => onJumpToDate(item.lastPlannedDateKey)}
                    >
                      最近 {item.lastPlannedDateKey}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
