import { describe, expect, it } from 'vitest';
import {
  compareDateKeys,
  formatDuration,
  formatDurationClock,
  formatDurationCompact,
  getDayBounds,
  getMonthBounds,
  getMonthMatrix,
  getWeekBounds,
  getYearBounds,
  getYearMonths,
  parseDateKey,
  shiftDateKey,
  toDateKey,
} from '../src/domain/dateUtils';

function localTs(
  y: number,
  m: number,
  d: number,
  hh = 0,
  mm = 0,
  ss = 0,
  ms = 0
): number {
  return new Date(y, m - 1, d, hh, mm, ss, ms).getTime();
}

describe('dateUtils', () => {
  it('converts local timestamps to DateKey and parses them back', () => {
    const ts = localTs(2026, 3, 7, 14, 30, 0);
    expect(toDateKey(ts)).toBe('2026-03-07');
    expect(parseDateKey('2026-03-07')).toEqual({ year: 2026, month: 3, day: 7 });
  });

  it('rejects invalid DateKey strings and nonexistent dates', () => {
    expect(() => parseDateKey('2026-3-7')).toThrow();
    expect(() => parseDateKey('2026-02-30')).toThrow();
    expect(() => parseDateKey('not-a-date')).toThrow();
  });

  it('compares DateKeys chronologically', () => {
    expect(compareDateKeys('2026-03-01', '2026-03-02')).toBe(-1);
    expect(compareDateKeys('2026-03-02', '2026-03-02')).toBe(0);
    expect(compareDateKeys('2026-04-01', '2026-03-31')).toBe(1);
  });

  it('shifts DateKeys accurately across month, year, and leap-year boundaries', () => {
    expect(shiftDateKey('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftDateKey('2024-02-29', 1)).toBe('2024-03-01');
    expect(shiftDateKey('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftDateKey('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('returns exact local day bounds (00:00:00.000 to 23:59:59.999)', () => {
    const { startMs, endMs } = getDayBounds('2026-05-15');
    expect(startMs).toBe(localTs(2026, 5, 15, 0, 0, 0, 0));
    expect(endMs).toBe(localTs(2026, 5, 15, 23, 59, 59, 999));
    expect(endMs - startMs).toBe(24 * 60 * 60 * 1000 - 1);
  });

  it('builds a Monday-first month calendar matrix with complete 7-day rows', () => {
    // 2026-03-01 is Sunday -> Monday-first matrix starts on 2026-02-23
    const matrix = getMonthMatrix(2026, 3);
    expect(matrix.length).toBeGreaterThanOrEqual(5);
    for (const week of matrix) {
      expect(week).toHaveLength(7);
    }
    expect(matrix[0][0].dateKey).toBe('2026-02-23');
    expect(matrix[0][0].inCurrentMonth).toBe(false);
    expect(matrix[0][6].dateKey).toBe('2026-03-01');
    expect(matrix[0][6].inCurrentMonth).toBe(true);

    const marchDays = matrix.flat().filter((cell) => cell.inCurrentMonth);
    expect(marchDays).toHaveLength(31);
    expect(marchDays[0].dateKey).toBe('2026-03-01');
    expect(marchDays[30].dateKey).toBe('2026-03-31');
  });

  it('returns 12 year months and accurate week/month/year bounds', () => {
    const months2024 = getYearMonths(2024);
    expect(months2024).toHaveLength(12);
    expect(months2024[1]).toEqual({
      year: 2024,
      month: 2,
      label: '2月',
      firstDateKey: '2024-02-01',
      lastDateKey: '2024-02-29',
      daysInMonth: 29,
    });

    const week = getWeekBounds('2026-03-11'); // Wednesday
    expect(week.startKey).toBe('2026-03-09');
    expect(week.endKey).toBe('2026-03-15');
    expect(week.dateKeys).toHaveLength(7);

    expect(getMonthBounds('2026-02-10').dateKeys).toHaveLength(28);
    expect(getYearBounds(2024).dateKeys).toHaveLength(366);
    expect(getYearBounds(2026).dateKeys).toHaveLength(365);
  });

  it('formats durations in HH:MM:SS and compact Chinese formats', () => {
    expect(formatDuration(0)).toBe('00:00:00');
    expect(formatDuration(-5000)).toBe('00:00:00');
    expect(formatDurationClock((1 * 3600 + 25 * 60 + 9) * 1000)).toBe('01:25:09');

    expect(formatDuration(0, 'compact')).toBe('0秒');
    expect(formatDurationCompact(18 * 1000)).toBe('18秒');
    expect(formatDurationCompact((42 * 60 + 15) * 1000)).toBe('42分15秒');
    expect(formatDurationCompact(30 * 60 * 1000)).toBe('30分');
    expect(formatDurationCompact((1 * 3600 + 25 * 60) * 1000)).toBe('1小时25分');
    expect(formatDurationCompact(2 * 3600 * 1000)).toBe('2小时');
  });
});
