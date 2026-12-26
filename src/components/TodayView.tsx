import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DailyNote, DateKey, TaskItem, TimerSession } from '../types';
import {
  compareDateKeys,
  formatDurationClock,
  formatDurationCompact,
  parseDateKey,
  shiftDateKey,
} from '../domain/dateUtils';
import {
  COMPLETE_UNLOCK_HOUR,
  DEFAULT_DAILY_GOAL_MINUTES,
  canToggleComplete,
  needsZeroTimerConfirm,
} from '../domain/lockRules';
import { getForgotPauseWarning, getTaskStats } from '../domain/timerEngine';
import { rolloverYesterdayTasks } from '../storage/db';

export interface TodayViewProps {
  selectedDate: DateKey;
  todayKey: DateKey;
  now: number;
  tasks: TaskItem[];
  sessions: TimerSession[];
  notes: DailyNote[];
  dailyGoalMinutes?: number;
  unlockHour?: number;
  onSelectDate: (dateKey: DateKey) => void;
  onAddTask: (title: string, tag?: string, firstStep?: string) => void;
  onAddTomorrowTask: (title: string) => void;
  onDeleteTask: (taskId: string) => void;
  onRestoreTask: (taskId: string) => void;
  onMoveTaskTop: (taskId: string) => void;
  onRenameTask: (taskId: string, newTitle: string, newTag?: string, newFirstStep?: string) => void;
  onToggleTimer: (taskId: string) => void;
  onToggleComplete: (taskId: string, forceZeroTimer?: boolean) => void;
  onAbandonTask: (taskId: string) => void;
  onPostponeTaskToTomorrow: (taskId: string) => void;
  onRolloverYesterday: () => void;
  onIcebreakerStart: () => void;
  onOpenTemplates: () => void;
  onTrimActiveSession: (taskId: string, newEndAt: number) => void;
  onDismissLongWarning: () => void;
  onSaveDailyNote: (dateKey: DateKey, text: string) => void;
  longWarningDismissed: boolean;
}

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
const QUICK_TAGS = ['工作', '学习', '运动', '生活'] as const;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;

function formatFiveMinHint(activeElapsedMs: number): string {
  if (activeElapsedMs >= FIVE_MINUTES_MS) {
    return '已过5分钟起步坎 · 继续推进';
  }
  const remainSec = Math.max(1, Math.ceil((FIVE_MINUTES_MS - activeElapsedMs) / 1000));
  const min = Math.floor(remainSec / 60);
  const sec = remainSec % 60;
  return min > 0 ? `5分钟起步中 · 剩${min}分${String(sec).padStart(2, '0')}秒` : `5分钟起步中 · 剩${sec}秒`;
}

function formatDateHeadline(dateKey: DateKey, todayKey: DateKey): { main: string; weekday: string; relative: string | null } {
  const { year, month, day } = parseDateKey(dateKey);
  const { year: todayYear } = parseDateKey(todayKey);
  const weekday = WEEKDAY_LABELS[new Date(year, month - 1, day).getDay()];
  const main = year !== todayYear ? `${year}年${month}月${day}日` : `${month}月${day}日`;

  let relative: string | null = null;
  if (dateKey === todayKey) {
    relative = '今天';
  } else if (dateKey === shiftDateKey(todayKey, -1)) {
    relative = '昨天';
  } else if (dateKey === shiftDateKey(todayKey, 1)) {
    relative = '明天';
  }

  return { main, weekday, relative };
}

function formatUnlockCountdown(remainingMs: number | null): string {
  if (remainingMs === null || remainingMs <= 0) {
    return '即将解锁';
  }
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return `剩 ${hours}时${minutes}分`;
  }
  return `剩 ${minutes}分`;
}

export const TodayView: React.FC<TodayViewProps> = ({
  selectedDate,
  todayKey,
  now,
  tasks,
  sessions,
  notes,
  dailyGoalMinutes = DEFAULT_DAILY_GOAL_MINUTES,
  unlockHour = COMPLETE_UNLOCK_HOUR,
  onSelectDate,
  onAddTask,
  onAddTomorrowTask,
  onDeleteTask,
  onRestoreTask,
  onMoveTaskTop,
  onRenameTask,
  onToggleTimer,
  onToggleComplete,
  onAbandonTask,
  onPostponeTaskToTomorrow,
  onRolloverYesterday,
  onIcebreakerStart,
  onOpenTemplates,
  onTrimActiveSession,
  onDismissLongWarning,
  onSaveDailyNote,
  longWarningDismissed,
}) => {
  const [newTitle, setNewTitle] = useState('');
  const [newTag, setNewTag] = useState('');
  const [newFirstStep, setNewFirstStep] = useState('');
  const [showTagPicker, setShowTagPicker] = useState(false);

  const [expandedMenuTaskId, setExpandedMenuTaskId] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTag, setEditTag] = useState('');
  const [editFirstStep, setEditFirstStep] = useState('');

  const [settlementExpanded, setSettlementExpanded] = useState(false);
  const [tomorrowDraft, setTomorrowDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [zeroConfirmTask, setZeroConfirmTask] = useState<TaskItem | null>(null);
  const [deleteConfirmTask, setDeleteConfirmTask] = useState<TaskItem | null>(null);

  const lockNoticeTimerRef = useRef<number | null>(null);

  const savedDayNote = useMemo(
    () => notes.find((n) => n.dateKey === selectedDate)?.text ?? '',
    [notes, selectedDate]
  );

  useEffect(() => {
    setNoteDraft(savedDayNote);
  }, [savedDayNote, selectedDate]);

  useEffect(() => {
    setExpandedMenuTaskId(null);
    setEditingTaskId(null);
    setSettlementExpanded(false);
  }, [selectedDate]);

  useEffect(() => {
    return () => {
      if (lockNoticeTimerRef.current !== null) {
        window.clearTimeout(lockNoticeTimerRef.current);
      }
    };
  }, []);

  const showInlineNotice = (message: string) => {
    setLockNotice(message);
    if (lockNoticeTimerRef.current !== null) {
      window.clearTimeout(lockNoticeTimerRef.current);
    }
    lockNoticeTimerRef.current = window.setTimeout(() => {
      setLockNotice(null);
      lockNoticeTimerRef.current = null;
    }, 3600);
  };

  const isToday = selectedDate === todayKey;
  const dateComparison = compareDateKeys(selectedDate, todayKey);
  const dateInfo = useMemo(
    () => formatDateHeadline(selectedDate, todayKey),
    [selectedDate, todayKey]
  );

  const dayLockState = useMemo(
    () => canToggleComplete(selectedDate, now, unlockHour),
    [selectedDate, now, unlockHour]
  );

  const yesterdayKey = useMemo(() => shiftDateKey(todayKey, -1), [todayKey]);
  const tomorrowKey = useMemo(() => shiftDateKey(todayKey, 1), [todayKey]);

  const tomorrowTasks = useMemo(
    () => tasks.filter((task) => task.dateKey === tomorrowKey && task.status === 'active'),
    [tasks, tomorrowKey]
  );

  const yesterdayActiveCount = useMemo(() => {
    if (!isToday) return 0;
    return rolloverYesterdayTasks(yesterdayKey, todayKey, tasks, now).length;
  }, [isToday, tasks, yesterdayKey, todayKey, now]);

  const { activeTasks, completedTasks, abandonedTasks, orderedTasks, totalDayFocusMs } = useMemo(() => {
    const dayTasks = tasks.filter((task) => task.dateKey === selectedDate);
    const active: TaskItem[] = [];
    const completed: TaskItem[] = [];
    const abandoned: TaskItem[] = [];

    for (const task of dayTasks) {
      if (task.status === 'active') active.push(task);
      else if (task.status === 'completed') completed.push(task);
      else abandoned.push(task);
    }

    const byOrder = (a: TaskItem, b: TaskItem) =>
      a.sortOrder - b.sortOrder || a.createdAt - b.createdAt;
    active.sort(byOrder);
    completed.sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt));
    abandoned.sort(byOrder);

    let focusMs = 0;
    for (const task of dayTasks) {
      focusMs += getTaskStats(task.id, sessions, now).totalMs;
    }

    return {
      activeTasks: active,
      completedTasks: completed,
      abandonedTasks: abandoned,
      orderedTasks: [...active, ...completed, ...abandoned],
      totalDayFocusMs: focusMs,
    };
  }, [tasks, sessions, selectedDate, now]);

  const forgotPauseWarning = useMemo(() => {
    if (longWarningDismissed) return null;
    return getForgotPauseWarning(sessions, now);
  }, [sessions, now, longWarningDismissed]);

  const forgotPauseTask = useMemo(() => {
    if (!forgotPauseWarning) return null;
    return tasks.find((task) => task.id === forgotPauseWarning.session.taskId) ?? null;
  }, [forgotPauseWarning, tasks]);

  const showEveningSettlement = isToday && dayLockState.allowed;
  const dailyGoalMs = Math.max(5, dailyGoalMinutes) * 60 * 1000;
  const goalPct = Math.min(100, Math.round((totalDayFocusMs / dailyGoalMs) * 100));
  const goalReached = totalDayFocusMs >= dailyGoalMs;

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const cleanTag = newTag.trim();
    const cleanFirstStep = newFirstStep.trim();
    onAddTask(trimmed, cleanTag || undefined, cleanFirstStep || undefined);
    setNewTitle('');
    setNewTag('');
    setNewFirstStep('');
    setShowTagPicker(false);
  };

  const handleTomorrowSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tomorrowDraft.trim();
    if (!trimmed) return;
    onAddTomorrowTask(trimmed);
    setTomorrowDraft('');
  };

  const handleNoteBlur = () => {
    if (noteDraft.trim() !== savedDayNote.trim()) {
      onSaveDailyNote(selectedDate, noteDraft);
    }
  };

  const handleAttemptComplete = (task: TaskItem) => {
    const lock = canToggleComplete(task.dateKey, now, unlockHour);
    if (!lock.allowed) {
      if (lock.reason === 'before_20') {
        showInlineNotice(`每天 ${unlockHour}:00 后开放今日完成结算，先点任务条开始计时`);
      } else {
        showInlineNotice(`未来的任务需等到当天 ${unlockHour}:00 后才能结算`);
      }
      return;
    }

    if (task.status !== 'completed' && needsZeroTimerConfirm(task, sessions, now)) {
      setZeroConfirmTask(task);
      return;
    }

    onToggleComplete(task.id);
  };

  const startRename = (task: TaskItem) => {
    setEditingTaskId(task.id);
    setEditTitle(task.title);
    setEditTag(task.tag ?? '');
    setEditFirstStep(task.firstStep ?? '');
    setExpandedMenuTaskId(null);
  };

  const submitRename = (e: React.FormEvent, taskId: string) => {
    e.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed) return;
    onRenameTask(taskId, trimmed, editTag.trim() || '', editFirstStep.trim() || '');
    setEditingTaskId(null);
  };

  return (
    <div className="planner-view">
      {/* Compact Date Switcher Header */}
      <section className="planner-date-card" aria-label="日期切换">
        <div className="planner-date-bar">
          <button
            type="button"
            className="planner-icon-btn"
            aria-label="前一天"
            onClick={() => onSelectDate(shiftDateKey(selectedDate, -1))}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>

          <div className="planner-date-center">
            <div className="planner-date-title-row">
              <h1 className="planner-date-title tabular-nums">{dateInfo.main}</h1>
              <span className="planner-date-weekday">{dateInfo.weekday}</span>
              {dateInfo.relative && (
                <span className={`planner-date-badge${isToday ? ' is-today' : ''}`}>
                  {dateInfo.relative}
                </span>
              )}
            </div>
            <div className="planner-date-meta tabular-nums">
              <span>
                专注 {totalDayFocusMs > 0 ? formatDurationCompact(totalDayFocusMs) : '0分'}
              </span>
              <span className="planner-dot-sep" aria-hidden="true">·</span>
              <span>
                完成 {completedTasks.length}/{orderedTasks.length - abandonedTasks.length}
              </span>
              {isToday && !dayLockState.allowed && dayLockState.reason === 'before_20' && (
                <>
                  <span className="planner-dot-sep" aria-hidden="true">·</span>
                  <span className="planner-lock-meta">
                    {unlockHour}:00结算 ({formatUnlockCountdown(dayLockState.unlockRemainingMs)})
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            className="planner-icon-btn"
            aria-label="后一天"
            onClick={() => onSelectDate(shiftDateKey(selectedDate, 1))}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>

        {/* Daily Baseline Focus Progress Bar */}
        {dateComparison <= 0 && (
          <div className="planner-goal-bar" aria-label="每日保底专注进度">
            <div className="planner-goal-head tabular-nums">
              <span className={`planner-goal-label${goalReached ? ' is-reached' : ''}`}>
                {goalReached
                  ? `✓ 已达保底专注 ${dailyGoalMinutes} 分钟`
                  : `保底专注 ${formatDurationCompact(totalDayFocusMs)} / ${dailyGoalMinutes}分`}
              </span>
              <span className="planner-goal-pct">{goalPct}%</span>
            </div>
            <div className="planner-goal-track" aria-hidden="true">
              <div
                className={`planner-goal-fill${goalReached ? ' is-reached' : ''}`}
                style={{ width: `${goalPct}%` }}
              />
            </div>
          </div>
        )}

        {!isToday && (
          <div className="planner-back-today-row">
            <span className="planner-date-hint">
              {dateComparison < 0 ? '历史日期 · 支持补录结算' : '未来日期 · 可先列计划'}
            </span>
            <button
              type="button"
              className="planner-today-chip"
              onClick={() => onSelectDate(todayKey)}
            >
              回今天
            </button>
          </div>
        )}
      </section>

      {/* Inline Lock / Info Notice */}
      {lockNotice && (
        <div className="planner-inline-notice" role="status" aria-live="polite">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>{lockNotice}</span>
          <button
            type="button"
            className="planner-notice-close"
            aria-label="关闭提示"
            onClick={() => setLockNotice(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* Forgot-to-pause Warning Banner */}
      {forgotPauseWarning && (
        <section className="planner-warning-banner" role="alert">
          <div className="planner-warning-head">
            <span className="planner-warning-icon" aria-hidden="true">!</span>
            <div className="planner-warning-text">
              <strong>
                「{forgotPauseTask?.title ?? '当前任务'}」已连续计时{' '}
                <span className="tabular-nums">
                  {formatDurationCompact(forgotPauseWarning.elapsedMs)}
                </span>
              </strong>
              <p>是不是忘记暂停了？你可以继续、立刻暂停或回退 30 分钟。</p>
            </div>
          </div>
          <div className="planner-warning-actions">
            <button
              type="button"
              className="planner-warn-btn is-ghost"
              onClick={onDismissLongWarning}
            >
              继续计时
            </button>
            <button
              type="button"
              className="planner-warn-btn is-primary"
              onClick={() => onToggleTimer(forgotPauseWarning.session.taskId)}
            >
              立刻暂停
            </button>
            <button
              type="button"
              className="planner-warn-btn is-secondary"
              onClick={() =>
                onTrimActiveSession(
                  forgotPauseWarning.session.taskId,
                  Math.max(
                    forgotPauseWarning.session.startAt,
                    now - THIRTY_MINUTES_MS
                  )
                )
              }
            >
              修正为30分钟前
            </button>
          </div>
        </section>
      )}

      {/* Anti-Procrastination Action Bar */}
      <section className="planner-action-bar" aria-label="快速行动">
        {isToday && (
          <button
            type="button"
            className="planner-icebreaker-btn"
            onClick={onIcebreakerStart}
          >
            <span className="planner-icebreaker-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
            </span>
            <span>不知道干啥？一键开工</span>
          </button>
        )}

        <div className="planner-secondary-actions">
          <button
            type="button"
            className="planner-secondary-btn"
            onClick={onOpenTemplates}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <line x1="7" y1="9" x2="17" y2="9" />
              <line x1="7" y1="13" x2="13" y2="13" />
            </svg>
            <span>日常模板</span>
          </button>

          {isToday && yesterdayActiveCount > 0 && (
            <button
              type="button"
              className="planner-secondary-btn is-rollover"
              onClick={onRolloverYesterday}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="1 4 1 10 7 10" />
                <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
              </svg>
              <span>顺延昨日未完 ({yesterdayActiveCount})</span>
            </button>
          )}
        </div>
      </section>

      {/* Evening Settlement Banner */}
      {showEveningSettlement && (
        <section className="planner-settlement-banner" aria-label="今日结算">
          <div className="planner-settlement-header">
            <div>
              <div className="planner-settlement-title">今日结算已解锁</div>
              <div className="planner-settlement-sub">
                {activeTasks.length > 0
                  ? `还有 ${activeTasks.length} 项待结算 · 顺手定下明天 1–3 件事`
                  : '今日待办已清零 · 顺手写下复盘并定下明天 1–3 件事'}
              </div>
            </div>
            <button
              type="button"
              className="planner-settlement-toggle"
              onClick={() => setSettlementExpanded((prev) => !prev)}
            >
              {settlementExpanded ? '收起' : '晚间复盘'}
            </button>
          </div>

          {settlementExpanded && (
            <div className="planner-evening-body">
              {activeTasks.length > 0 && (
                <ul className="planner-settlement-list">
                  {activeTasks.map((task) => (
                    <li key={task.id} className="planner-settlement-row">
                      <span className="planner-settlement-task-name">{task.title}</span>
                      <div className="planner-settlement-btns">
                        <button
                          type="button"
                          className="planner-settle-chip is-complete"
                          onClick={() => handleAttemptComplete(task)}
                        >
                          完成
                        </button>
                        <button
                          type="button"
                          className="planner-settle-chip is-postpone"
                          onClick={() => onPostponeTaskToTomorrow(task.id)}
                        >
                          顺延明天
                        </button>
                        <button
                          type="button"
                          className="planner-settle-chip is-abandon"
                          onClick={() => onAbandonTask(task.id)}
                        >
                          放弃
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {/* Quick Tomorrow 1-3 Things */}
              <div className="planner-evening-box">
                <div className="planner-evening-box-head">
                  <span className="planner-evening-box-title">定下明天 1–3 件事</span>
                  <span className="planner-evening-box-count tabular-nums">
                    明日已定 {tomorrowTasks.length} 件
                  </span>
                </div>
                <form className="planner-tomorrow-form" onSubmit={handleTomorrowSubmit}>
                  <input
                    type="text"
                    className="planner-evening-input"
                    value={tomorrowDraft}
                    onChange={(e) => setTomorrowDraft(e.target.value)}
                    placeholder="明天最想先启动的一件事（回车加入）"
                    aria-label="添加明日计划"
                    maxLength={80}
                  />
                  <button
                    type="submit"
                    className="planner-tomorrow-submit"
                    disabled={!tomorrowDraft.trim()}
                  >
                    加入明日
                  </button>
                </form>
                {tomorrowTasks.length > 0 && (
                  <div className="planner-tomorrow-chips">
                    {tomorrowTasks.slice(0, 4).map((item) => (
                      <span key={item.id} className="planner-tomorrow-chip">
                        {item.title}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Daily 1-Line Review Note */}
              <div className="planner-evening-box">
                <div className="planner-evening-box-head">
                  <span className="planner-evening-box-title">今日一句复盘（选填）</span>
                  <span className="planner-evening-box-count">失焦自动保存</span>
                </div>
                <input
                  type="text"
                  className="planner-evening-input"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onBlur={handleNoteBlur}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="记一句今天的卡点或收获，日历里可回看"
                  aria-label="今日一句复盘"
                  maxLength={140}
                />
              </div>
            </div>
          )}
        </section>
      )}

      {/* Past-Day Review Note Viewer/Editor */}
      {dateComparison < 0 && (
        <section className="planner-past-note-card" aria-label="当日复盘记录">
          <label htmlFor="past-day-note" className="planner-past-note-label">
            当日复盘
          </label>
          <input
            id="past-day-note"
            type="text"
            className="planner-evening-input"
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={handleNoteBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            placeholder="补记一句当天的复盘或心得（回车保存）"
            maxLength={140}
          />
        </section>
      )}

      {/* Quick-add Task Form */}
      <form className="planner-add-form" onSubmit={handleAddSubmit}>
        <div className="planner-add-main">
          <input
            type="text"
            className="planner-add-input"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="计划干点什么？回车直接添加"
            aria-label="添加新任务"
            maxLength={80}
          />
          <button
            type="button"
            className={`planner-tag-toggle-btn${showTagPicker || newTag || newFirstStep ? ' is-active' : ''}`}
            aria-label="设置标签或最小第一步"
            title="设置标签或最小第一步"
            onClick={() => setShowTagPicker((prev) => !prev)}
          >
            #
          </button>
          <button
            type="submit"
            className="planner-add-submit"
            aria-label="添加任务"
            disabled={!newTitle.trim()}
          >
            +
          </button>
        </div>

        {(showTagPicker || newTag || newFirstStep) && (
          <div className="planner-extra-fields">
            <div className="planner-tag-row">
              <div className="planner-quick-tags">
                {QUICK_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`planner-tag-chip${newTag === tag ? ' is-selected' : ''}`}
                    onClick={() => setNewTag(newTag === tag ? '' : tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
              <input
                type="text"
                className="planner-tag-input"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                placeholder="自定义标签"
                aria-label="自定义标签"
                maxLength={12}
              />
            </div>
            <input
              type="text"
              className="planner-first-step-input"
              value={newFirstStep}
              onChange={(e) => setNewFirstStep(e.target.value)}
              placeholder="可选：最小第一步（如：先建文档写下标题）"
              aria-label="最小第一步"
              maxLength={60}
            />
          </div>
        )}
      </form>

      {/* Task Bars List */}
      <section className="planner-task-section" aria-label="任务列表">
        {orderedTasks.length === 0 ? (
          <div className="planner-empty-state">
            <p className="planner-empty-title">这一天还没有写下计划</p>
            <p className="planner-empty-desc">
              先写一件 5 分钟就能开始的小事，或者从日常模板一键导入。
            </p>
            <button
              type="button"
              className="planner-empty-btn"
              onClick={onOpenTemplates}
            >
              从日常模板导入
            </button>
          </div>
        ) : (
          <ul className="planner-task-list">
            {orderedTasks.map((task) => {
              const stats = getTaskStats(task.id, sessions, now);
              const lockState = canToggleComplete(task.dateKey, now, unlockHour);
              const isActive = task.status === 'active';
              const isCompleted = task.status === 'completed';
              const isAbandoned = task.status === 'abandoned';
              const isMenuOpen = expandedMenuTaskId === task.id;
              const isEditing = editingTaskId === task.id;

              const statusClass = stats.isRunning
                ? 'is-running'
                : isCompleted
                  ? 'is-completed'
                  : isAbandoned
                    ? 'is-abandoned'
                    : '';

              return (
                <li key={task.id} className={`planner-task-card ${statusClass}`}>
                  {isEditing ? (
                    <form
                      className="planner-rename-form"
                      onSubmit={(e) => submitRename(e, task.id)}
                    >
                      <input
                        type="text"
                        className="planner-rename-input"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label="重命名任务"
                        autoFocus
                        maxLength={80}
                      />
                      <input
                        type="text"
                        className="planner-first-step-input"
                        value={editFirstStep}
                        onChange={(e) => setEditFirstStep(e.target.value)}
                        placeholder="可选：最小第一步"
                        aria-label="编辑最小第一步"
                        maxLength={60}
                      />
                      <div className="planner-rename-row">
                        <input
                          type="text"
                          className="planner-rename-tag"
                          value={editTag}
                          onChange={(e) => setEditTag(e.target.value)}
                          placeholder="可选标签"
                          aria-label="编辑标签"
                          maxLength={12}
                        />
                        <div className="planner-rename-actions">
                          <button
                            type="button"
                            className="planner-mini-btn"
                            onClick={() => setEditingTaskId(null)}
                          >
                            取消
                          </button>
                          <button
                            type="submit"
                            className="planner-mini-btn is-primary"
                            disabled={!editTitle.trim()}
                          >
                            保存
                          </button>
                        </div>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div
                        className="planner-task-body"
                        role="button"
                        tabIndex={0}
                        aria-pressed={stats.isRunning}
                        aria-label={
                          stats.isRunning
                            ? `暂停计时：${task.title}`
                            : isActive
                              ? `开始计时：${task.title}`
                              : task.title
                        }
                        onClick={() => {
                          if (isActive) {
                            onToggleTimer(task.id);
                          }
                        }}
                        onKeyDown={(e) => {
                          if ((e.key === 'Enter' || e.key === ' ') && isActive) {
                            e.preventDefault();
                            onToggleTimer(task.id);
                          }
                        }}
                      >
                        <div className="planner-task-main">
                          <div className="planner-task-title-row">
                            {stats.isRunning && (
                              <span className="planner-live-dot" aria-hidden="true" />
                            )}
                            <span className="planner-task-title">{task.title}</span>
                            {task.tag && (
                              <span className="planner-task-tag">{task.tag}</span>
                            )}
                          </div>

                          {task.firstStep && (
                            <div
                              className={`planner-task-first-step${stats.isRunning ? ' is-running' : ''}`}
                            >
                              第一步：{task.firstStep}
                            </div>
                          )}

                          <div className="planner-task-stats tabular-nums">
                            <span className={`planner-stat-duration${stats.isRunning ? ' is-running' : ''}`}>
                              {stats.totalMs > 0 || stats.isRunning
                                ? formatDurationClock(stats.totalMs)
                                : '未计时'}
                            </span>
                            <span className="planner-dot-sep" aria-hidden="true">·</span>
                            <span className="planner-stat-count">
                              计时 {stats.sessionCount} 次
                            </span>
                            {stats.isRunning && (
                              <>
                                <span className="planner-dot-sep" aria-hidden="true">·</span>
                                <span className="planner-running-hint">进行中 · 点击暂停</span>
                              </>
                            )}
                          </div>
                          {stats.isRunning && (
                            <div className="planner-five-min-badge tabular-nums">
                              {formatFiveMinHint(stats.activeElapsedMs)}
                            </div>
                          )}
                        </div>

                        <div
                          className="planner-task-controls"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isAbandoned ? (
                            <span className="planner-abandoned-pill">已放弃</span>
                          ) : !lockState.allowed && lockState.reason === 'future' ? (
                            <button
                              type="button"
                              className="planner-complete-btn is-locked-future"
                              disabled
                              aria-label="未到当天，暂不可结算"
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                              </svg>
                              <span>未到当天</span>
                            </button>
                          ) : !lockState.allowed && lockState.reason === 'before_20' ? (
                            <button
                              type="button"
                              className="planner-complete-btn is-locked-today"
                              aria-label={`${unlockHour}:00解锁，${formatUnlockCountdown(lockState.unlockRemainingMs)}`}
                              onClick={() => handleAttemptComplete(task)}
                            >
                              <span className="planner-lock-top">
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                                </svg>
                                <span>{unlockHour}:00解锁</span>
                              </span>
                              <span className="planner-lock-countdown tabular-nums">
                                {formatUnlockCountdown(lockState.unlockRemainingMs)}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={`planner-complete-btn is-unlocked${isCompleted ? ' is-checked' : ''}`}
                              aria-label={isCompleted ? `取消完成：${task.title}` : `标记完成：${task.title}`}
                              onClick={() => handleAttemptComplete(task)}
                            >
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                              <span>{isCompleted ? '已完成' : '完成'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            className={`planner-more-btn${isMenuOpen ? ' is-open' : ''}`}
                            aria-label={`更多操作：${task.title}`}
                            aria-expanded={isMenuOpen}
                            onClick={() =>
                              setExpandedMenuTaskId((prev) =>
                                prev === task.id ? null : task.id
                              )
                            }
                          >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                              <circle cx="5" cy="12" r="2" />
                              <circle cx="12" cy="12" r="2" />
                              <circle cx="19" cy="12" r="2" />
                            </svg>
                          </button>
                        </div>
                      </div>

                      {isMenuOpen && (
                        <div className="planner-task-drawer" role="menu">
                          <button
                            type="button"
                            className="planner-drawer-btn"
                            role="menuitem"
                            onClick={() => startRename(task)}
                          >
                            重命名
                          </button>
                          {isActive && (
                            <button
                              type="button"
                              className="planner-drawer-btn"
                              role="menuitem"
                              onClick={() => {
                                setExpandedMenuTaskId(null);
                                onMoveTaskTop(task.id);
                              }}
                            >
                              置顶
                            </button>
                          )}
                          {isActive && (
                            <button
                              type="button"
                              className="planner-drawer-btn"
                              role="menuitem"
                              onClick={() => {
                                setExpandedMenuTaskId(null);
                                onPostponeTaskToTomorrow(task.id);
                              }}
                            >
                              {dateComparison < 0 ? '顺延到今天' : '顺延到明天'}
                            </button>
                          )}
                          {isActive && (
                            <button
                              type="button"
                              className="planner-drawer-btn is-warn"
                              role="menuitem"
                              onClick={() => {
                                setExpandedMenuTaskId(null);
                                onAbandonTask(task.id);
                              }}
                            >
                              放弃
                            </button>
                          )}
                          {isAbandoned && (
                            <button
                              type="button"
                              className="planner-drawer-btn is-restore"
                              role="menuitem"
                              onClick={() => {
                                setExpandedMenuTaskId(null);
                                onRestoreTask(task.id);
                              }}
                            >
                              恢复为待办
                            </button>
                          )}
                          <button
                            type="button"
                            className="planner-drawer-btn is-danger"
                            role="menuitem"
                            onClick={() => {
                              setExpandedMenuTaskId(null);
                              if (stats.totalMs > 0 || stats.sessionCount > 0) {
                                setDeleteConfirmTask(task);
                              } else {
                                onDeleteTask(task.id);
                              }
                            }}
                          >
                            删除
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Zero-Timer Confirm Dialog */}
      {zeroConfirmTask && (
        <div
          className="planner-dialog-backdrop"
          role="presentation"
          onClick={() => setZeroConfirmTask(null)}
        >
          <div
            className="planner-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="zero-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="zero-confirm-title" className="planner-dialog-title">
              该任务尚未计时，确认标记完成？
            </h2>
            <p className="planner-dialog-desc">
              「{zeroConfirmTask.title}」还没有有效计时记录。如果已在线下完成可直接确认，或者先点一下开始计时。
            </p>
            <div className="planner-dialog-actions">
              <button
                type="button"
                className="planner-dialog-btn is-secondary"
                onClick={() => {
                  const target = zeroConfirmTask;
                  setZeroConfirmTask(null);
                  onToggleTimer(target.id);
                }}
              >
                去计时
              </button>
              <button
                type="button"
                className="planner-dialog-btn is-primary"
                onClick={() => {
                  const target = zeroConfirmTask;
                  setZeroConfirmTask(null);
                  onToggleComplete(target.id, true);
                }}
              >
                确认完成
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Delete Timed Task Confirm Dialog */}
      {deleteConfirmTask && (
        <div
          className="planner-dialog-backdrop"
          role="presentation"
          onClick={() => setDeleteConfirmTask(null)}
        >
          <div
            className="planner-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-confirm-title" className="planner-dialog-title">
              确认删除已有计时的任务？
            </h2>
            <p className="planner-dialog-desc">
              「{deleteConfirmTask.title}」已有计时记录，删除后会同步移除关联计时并更新统计数据。
            </p>
            <div className="planner-dialog-actions">
              <button
                type="button"
                className="planner-dialog-btn is-secondary"
                onClick={() => setDeleteConfirmTask(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="planner-dialog-btn is-danger"
                onClick={() => {
                  const target = deleteConfirmTask;
                  setDeleteConfirmTask(null);
                  onDeleteTask(target.id);
                }}
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
