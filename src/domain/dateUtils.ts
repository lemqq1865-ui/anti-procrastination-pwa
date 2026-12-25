import type { DateKey } from '../types';

export interface ParsedDateKey {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface CalendarCell {
  dateKey: DateKey;
  year: number;
  month: number;
  day: number;
  inCurrentMonth: boolean;
}

export interface YearMonthInfo {
  year: number;
  month: number;
  label: string;
  firstDateKey: DateKey;
  lastDateKey: DateKey;
  daysInMonth: number;
}

export interface DateRange {
  startKey: DateKey;
  endKey: DateKey;
  dateKeys: DateKey[];
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDateParts(year: number, month: number, day: number): DateKey {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

/** Convert an epoch timestamp (ms) into a local YYYY-MM-DD DateKey. */
export function toDateKey(ts: number): DateKey {
  const date = new Date(ts);
  return formatDateParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Parse and validate a YYYY-MM-DD DateKey into local year/month/day parts. */
export function parseDateKey(key: DateKey): ParsedDateKey {
  const match = DATE_KEY_RE.exec(key);
  if (!match) {
    throw new Error(`Invalid DateKey format: "${key}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(year, month - 1, day);
  if (
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    throw new Error(`Invalid calendar date: "${key}"`);
  }
  return { year, month, day };
}

/** Compare two YYYY-MM-DD DateKeys chronologically (-1 | 0 | 1). */
export function compareDateKeys(a: DateKey, b: DateKey): -1 | 0 | 1 {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Shift a DateKey by deltaDays (positive or negative) using local calendar arithmetic. */
export function shiftDateKey(key: DateKey, deltaDays: number): DateKey {
  const { year, month, day } = parseDateKey(key);
  const shifted = new Date(year, month - 1, day + deltaDays);
  return formatDateParts(shifted.getFullYear(), shifted.getMonth() + 1, shifted.getDate());
}

/** Local start (00:00:00.000) and end (23:59:59.999) epoch ms for a DateKey. */
export function getDayBounds(dateKey: DateKey): { startMs: number; endMs: number } {
  const { year, month, day } = parseDateKey(dateKey);
  const startMs = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
  const endMs = new Date(year, month - 1, day, 23, 59, 59, 999).getTime();
  return { startMs, endMs };
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * Build a calendar week matrix for a given year & month (1..12).
 * Defaults to Monday-first weeks (`weekStartsOn = 1`).
 */
export function getMonthMatrix(
  year: number,
  month: number,
  weekStartsOn: 0 | 1 = 1
): CalendarCell[][] {
  const firstDay = new Date(year, month - 1, 1);
  const daysInMonth = getDaysInMonth(year, month);
  const firstWeekday = firstDay.getDay(); // 0=Sun..6=Sat
  const leadingOffset = (firstWeekday - weekStartsOn + 7) % 7;

  const totalCells = Math.ceil((leadingOffset + daysInMonth) / 7) * 7;
  const weeks: CalendarCell[][] = [];
  let currentWeek: CalendarCell[] = [];

  for (let i = 0; i < totalCells; i += 1) {
    const cellDate = new Date(year, month - 1, 1 - leadingOffset + i);
    const cellYear = cellDate.getFullYear();
    const cellMonth = cellDate.getMonth() + 1;
    const cellDay = cellDate.getDate();

    currentWeek.push({
      dateKey: formatDateParts(cellYear, cellMonth, cellDay),
      year: cellYear,
      month: cellMonth,
      day: cellDay,
      inCurrentMonth: cellYear === year && cellMonth === month,
    });

    if (currentWeek.length === 7) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
  }

  return weeks;
}

/** Return metadata for all 12 months in a given year. */
export function getYearMonths(year: number): YearMonthInfo[] {
  const months: YearMonthInfo[] = [];
  for (let month = 1; month <= 12; month += 1) {
    const daysInMonth = getDaysInMonth(year, month);
    months.push({
      year,
      month,
      label: `${month}月`,
      firstDateKey: formatDateParts(year, month, 1),
      lastDateKey: formatDateParts(year, month, daysInMonth),
      daysInMonth,
    });
  }
  return months;
}

/** Return Monday-to-Sunday (or Sunday-to-Saturday) bounds containing dateKey. */
export function getWeekBounds(dateKey: DateKey, weekStartsOn: 0 | 1 = 1): DateRange {
  const { year, month, day } = parseDateKey(dateKey);
  const weekday = new Date(year, month - 1, day).getDay();
  const offset = (weekday - weekStartsOn + 7) % 7;
  const startKey = shiftDateKey(dateKey, -offset);
  const dateKeys: DateKey[] = [];
  for (let i = 0; i < 7; i += 1) {
    dateKeys.push(shiftDateKey(startKey, i));
  }
  return { startKey, endKey: dateKeys[6], dateKeys };
}

/** Return all DateKeys in the calendar month containing dateKey. */
export function getMonthBounds(dateKey: DateKey): DateRange {
  const { year, month } = parseDateKey(dateKey);
  const days = getDaysInMonth(year, month);
  const dateKeys: DateKey[] = [];
  for (let d = 1; d <= days; d += 1) {
    dateKeys.push(formatDateParts(year, month, d));
  }
  return { startKey: dateKeys[0], endKey: dateKeys[dateKeys.length - 1], dateKeys };
}

/** Return all DateKeys in the given calendar year (365 or 366 days). */
export function getYearBounds(year: number): DateRange {
  const dateKeys: DateKey[] = [];
  for (let month = 1; month <= 12; month += 1) {
    const days = getDaysInMonth(year, month);
    for (let day = 1; day <= days; day += 1) {
      dateKeys.push(formatDateParts(year, month, day));
    }
  }
  return { startKey: dateKeys[0], endKey: dateKeys[dateKeys.length - 1], dateKeys };
}

/** Format duration as HH:MM:SS. */
export function formatDurationClock(ms: number): string {
  const safeSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/** Format duration in compact Chinese, e.g. "1小时25分" / "42分15秒" / "18秒". */
export function formatDurationCompact(ms: number): string {
  const safeSeconds = Math.max(0, Math.floor(ms / 1000));
  if (safeSeconds === 0) return '0秒';

  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
  }
  if (minutes > 0) {
    return seconds > 0 ? `${minutes}分${seconds}秒` : `${minutes}分`;
  }
  return `${seconds}秒`;
}

/** Format duration as HH:MM:SS ('clock', default) or compact Chinese ('compact'). */
export function formatDuration(ms: number, format: 'clock' | 'compact' = 'clock'): string {
  return format === 'compact' ? formatDurationCompact(ms) : formatDurationClock(ms);
}
