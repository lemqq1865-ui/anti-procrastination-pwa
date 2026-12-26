import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canToggleComplete,
  compareDateKeys,
  getActiveSession,
  needsBackupReminder,
  needsZeroTimerConfirm,
  pickIcebreakerTask,
  resolveEffectiveUnlockHour,
  scheduleUnlockHourChange,
  shiftDateKey,
  toDateKey,
  toggleTaskTimer,
  trimActiveSession,
} from '../domain';
import {
  DEFAULT_PREFERENCES,
  clearAllData,
  deleteTask,
  deleteTemplate,
  exportBackup,
  importBackup,
  loadAllData,
  postponeTaskToNextDay,
  replaceAllSessions,
  rolloverYesterdayTasks,
  saveDailyNote,
  savePreferences,
  saveTask,
  saveTasks,
  saveTemplate,
} from '../storage/db';
import type {
  DailyNote,
  DateKey,
  TaskItem,
  TaskTemplate,
  TimerSession,
  UserPreferences,
} from '../types';

declare global {
  interface Window {
    __MOCK_NOW__?: number;
  }
}

export type ActiveTab = 'today' | 'calendar' | 'analytics';

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'warn';
}

interface ClockAnchor {
  baseMockNow: number | null;
  mountRealNow: number;
}

function readMockNowFromEnv(): number | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.__MOCK_NOW__ === 'number' && Number.isFinite(window.__MOCK_NOW__)) {
    return window.__MOCK_NOW__;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('mockNow');
    if (raw !== null && raw.trim() !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  } catch {
    // Ignore malformed URL search params
  }
  return null;
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function triggerHaptic(durationMs = 15): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs);
    }
  } catch {
    // Ignore unsupported platforms
  }
}

export function useAppState() {
  const clockAnchorRef = useRef<ClockAnchor>({
    baseMockNow: readMockNowFromEnv(),
    mountRealNow: Date.now(),
  });

  const getNow = useCallback((): number => {
    const windowMock =
      typeof window !== 'undefined' &&
      typeof window.__MOCK_NOW__ === 'number' &&
      Number.isFinite(window.__MOCK_NOW__)
        ? window.__MOCK_NOW__
        : null;

    if (
      windowMock !== null &&
      windowMock !== clockAnchorRef.current.baseMockNow
    ) {
      clockAnchorRef.current = {
        baseMockNow: windowMock,
        mountRealNow: Date.now(),
      };
    }

    const { baseMockNow, mountRealNow } = clockAnchorRef.current;
    if (baseMockNow !== null) {
      return baseMockNow + (Date.now() - mountRealNow);
    }
    return Date.now();
  }, []);

  const [now, setNow] = useState<number>(() => getNow());
  const todayKey = useMemo(() => toDateKey(now), [now]);

  const [selectedDate, setSelectedDate] = useState<DateKey>(() => toDateKey(getNow()));
  const prevTodayKeyRef = useRef<DateKey>(todayKey);

  // Auto-follow new calendar day if user was viewing yesterday's "today" across midnight
  useEffect(() => {
    if (todayKey !== prevTodayKeyRef.current) {
      if (selectedDateRef.current === prevTodayKeyRef.current) {
        setSelectedDate(todayKey);
      }
      prevTodayKeyRef.current = todayKey;
    }
  }, [todayKey]);
  const [activeTab, setActiveTab] = useState<ActiveTab>('today');
  const [isLoaded, setIsLoaded] = useState(false);

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [sessions, setSessions] = useState<TimerSession[]>([]);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [notes, setNotes] = useState<DailyNote[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>(() => ({
    ...DEFAULT_PREFERENCES,
  }));

  const [isTemplatesOpen, setIsTemplatesOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [longWarningDismissed, setLongWarningDismissed] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const tasksRef = useRef<TaskItem[]>(tasks);
  const sessionsRef = useRef<TimerSession[]>(sessions);
  const templatesRef = useRef<TaskTemplate[]>(templates);
  const preferencesRef = useRef<UserPreferences>(preferences);
  const selectedDateRef = useRef<DateKey>(selectedDate);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  tasksRef.current = tasks;
  sessionsRef.current = sessions;
  templatesRef.current = templates;
  preferencesRef.current = preferences;
  selectedDateRef.current = selectedDate;

  const showToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info') => {
      toastSeqRef.current += 1;
      const id = toastSeqRef.current;
      setToast({ id, text, tone });
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setToast((current) => (current?.id === id ? null : current));
        toastTimerRef.current = null;
      }, 2800);
    },
    []
  );

  // Load persisted data once on mount
  useEffect(() => {
    let active = true;
    loadAllData()
      .then((snapshot) => {
        if (!active) return;
        setTasks(snapshot.tasks);
        setSessions(snapshot.sessions);
        setTemplates(snapshot.templates);
        setNotes(snapshot.notes);
        setPreferences(snapshot.preferences);
        setIsLoaded(true);
      })
      .catch(() => {
        if (active) setIsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeSession = useMemo(() => getActiveSession(sessions), [sessions]);
  const isTimerRunning = activeSession !== null;
  const effectiveUnlockHour = useMemo(
    () => resolveEffectiveUnlockHour(preferences, now),
    [preferences, now]
  );
  const showBackupDot = useMemo(
    () => needsBackupReminder(preferences, tasks, sessions, now),
    [preferences, tasks, sessions, now]
  );

  // Promote scheduled unlock-hour change cleanly once its effective date arrives
  useEffect(() => {
    if (
      preferences.pendingUnlockHour !== undefined &&
      preferences.pendingUnlockEffectiveDate !== undefined &&
      compareDateKeys(todayKey, preferences.pendingUnlockEffectiveDate) >= 0
    ) {
      const promoted: UserPreferences = {
        ...preferences,
        unlockHour: preferences.pendingUnlockHour,
        pendingUnlockHour: undefined,
        pendingUnlockEffectiveDate: undefined,
      };
      setPreferences(promoted);
      void savePreferences(promoted);
    }
  }, [preferences, todayKey]);

  // Reset long-running warning dismissal whenever active session changes
  useEffect(() => {
    setLongWarningDismissed(false);
  }, [activeSession?.id]);

  // Live clock: 1s tick while running, 30s tick when idle (for 20:00 unlock), plus immediate sync on visibility/focus
  useEffect(() => {
    const refreshNow = () => setNow(getNow());
    const intervalMs = isTimerRunning ? 1000 : 30000;
    const timerId = window.setInterval(refreshNow, intervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshNow();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', refreshNow);

    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', refreshNow);
    };
  }, [getNow, isTimerRunning]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const onSelectDate = useCallback((dateKey: DateKey) => {
    setSelectedDate(dateKey);
  }, []);

  const onJumpToDate = useCallback((dateKey: DateKey) => {
    setSelectedDate(dateKey);
    setActiveTab('today');
  }, []);

  const onAddTask = useCallback(
    (title: string, tag?: string, firstStep?: string, targetDateKey?: DateKey) => {
      const cleanTitle = title.trim();
      if (!cleanTitle) return;

      const currentNow = getNow();
      const dateKey = targetDateKey ?? selectedDateRef.current;
      const cleanTag = tag?.trim() ? tag.trim() : undefined;
      const cleanFirstStep = firstStep?.trim() ? firstStep.trim() : undefined;
      const dayTasks = tasksRef.current.filter((t) => t.dateKey === dateKey);
      const nextSortOrder =
        dayTasks.reduce((max, t) => Math.max(max, t.sortOrder), -1) + 1;

      const newTask: TaskItem = {
        id: generateId('task'),
        dateKey,
        title: cleanTitle,
        tag: cleanTag,
        firstStep: cleanFirstStep,
        status: 'active',
        createdAt: currentNow,
        sortOrder: nextSortOrder,
      };

      setTasks((prev) => [...prev, newTask]);
      void saveTask(newTask);
    },
    [getNow]
  );

  const onAddTomorrowTask = useCallback(
    (title: string) => {
      const cleanTitle = title.trim();
      if (!cleanTitle) return;
      const currentNow = getNow();
      const tomorrowKey = shiftDateKey(toDateKey(currentNow), 1);
      const exists = tasksRef.current.some(
        (t) =>
          t.dateKey === tomorrowKey &&
          t.title.trim().toLowerCase() === cleanTitle.toLowerCase()
      );
      if (exists) {
        showToast(`明天计划中已有「${cleanTitle}」`, 'info');
        return;
      }
      onAddTask(cleanTitle, undefined, undefined, tomorrowKey);
      showToast(`已加入明日计划「${cleanTitle}」`, 'success');
    },
    [getNow, onAddTask, showToast]
  );

  const onDeleteTask = useCallback(
    (taskId: string) => {
      const remainingSessions = sessionsRef.current.filter(
        (s) => s.taskId !== taskId
      );
      if (remainingSessions.length !== sessionsRef.current.length) {
        setSessions(remainingSessions);
        void replaceAllSessions(remainingSessions);
      }
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      void deleteTask(taskId);
      showToast('已删除任务及关联计时', 'info');
    },
    [showToast]
  );

  const onRestoreTask = useCallback(
    (taskId: string) => {
      const target = tasksRef.current.find((t) => t.id === taskId);
      if (!target || target.status !== 'abandoned') return;

      const restored: TaskItem = {
        ...target,
        status: 'active',
        completedAt: undefined,
      };
      setTasks((prev) => prev.map((t) => (t.id === taskId ? restored : t)));
      void saveTask(restored);
      showToast(`已恢复「${target.title}」`, 'success');
    },
    [showToast]
  );

  const onMoveTaskTop = useCallback(
    (taskId: string) => {
      const target = tasksRef.current.find((t) => t.id === taskId);
      if (!target) return;
      const dayTasks = tasksRef.current.filter((t) => t.dateKey === target.dateKey);
      const minOrder = dayTasks.reduce((min, t) => Math.min(min, t.sortOrder), 0);
      const updated: TaskItem = {
        ...target,
        sortOrder: minOrder - 1,
      };
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
      void saveTask(updated);
      showToast(`已置顶「${target.title}」`, 'info');
    },
    [showToast]
  );

  const onRenameTask = useCallback(
    (taskId: string, newTitle: string, newTag?: string, newFirstStep?: string) => {
      const cleanTitle = newTitle.trim();
      if (!cleanTitle) return;
      const existing = tasksRef.current.find((t) => t.id === taskId);
      if (!existing) return;

      const updated: TaskItem = {
        ...existing,
        title: cleanTitle,
        tag: newTag !== undefined ? (newTag.trim() ? newTag.trim() : undefined) : existing.tag,
        firstStep:
          newFirstStep !== undefined
            ? newFirstStep.trim()
              ? newFirstStep.trim()
              : undefined
            : existing.firstStep,
      };

      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
      void saveTask(updated);
    },
    []
  );

  const onToggleTimer = useCallback(
    (taskId: string) => {
      const currentNow = getNow();
      setNow(currentNow);
      const target = tasksRef.current.find((t) => t.id === taskId);
      if (!target) return;

      const isAlreadyRunning = sessionsRef.current.some(
        (s) => s.taskId === taskId && s.endAt === null
      );
      const currentToday = toDateKey(currentNow);
      if (!isAlreadyRunning && target.dateKey !== currentToday) {
        const cmp = compareDateKeys(target.dateKey, currentToday);
        if (cmp > 0) {
          showToast('未来日期仅支持列计划，当天才可开始计时', 'warn');
        } else {
          showToast('历史日期不支持重新计时，如需继续做请点「顺延到今天」', 'warn');
        }
        return;
      }

      const result = toggleTaskTimer(
        taskId,
        target.dateKey,
        sessionsRef.current,
        currentNow
      );
      setSessions(result.sessions);
      void replaceAllSessions(result.sessions);
      triggerHaptic(15);

      if (result.action === 'discarded_short') {
        showToast('不足 5 秒，未计入计时', 'warn');
      } else if (result.action === 'paused') {
        showToast(`已暂停「${target.title}」`, 'info');
      } else if (result.switchedFromTaskId) {
        const prevTask = tasksRef.current.find(
          (t) => t.id === result.switchedFromTaskId
        );
        const prevTitle = prevTask ? prevTask.title : '上一任务';
        showToast(
          `已自动暂停「${prevTitle}」，开始计时「${target.title}」`,
          'info'
        );
      } else {
        showToast(`开始计时「${target.title}」`, 'success');
      }
    },
    [getNow, showToast]
  );

  const onToggleComplete = useCallback(
    (taskId: string, forceZeroTimer = false) => {
      const currentNow = getNow();
      setNow(currentNow);
      const target = tasksRef.current.find((t) => t.id === taskId);
      if (!target) return;

      const unlockHour = resolveEffectiveUnlockHour(preferencesRef.current, currentNow);
      const lock = canToggleComplete(target.dateKey, currentNow, unlockHour);
      if (!lock.allowed) {
        if (lock.reason === 'before_20') {
          showToast(`每天 ${unlockHour}:00 后开放今日完成结算，先点任务条开始计时`, 'warn');
        } else {
          showToast('未来日期暂不可标记完成', 'warn');
        }
        return;
      }

      if (target.status === 'completed') {
        const reopened: TaskItem = {
          ...target,
          status: 'active',
          completedAt: undefined,
        };
        setTasks((prev) => prev.map((t) => (t.id === taskId ? reopened : t)));
        void saveTask(reopened);
        showToast(`已取消完成「${target.title}」`, 'info');
        return;
      }

      if (
        !forceZeroTimer &&
        needsZeroTimerConfirm(target, sessionsRef.current, currentNow)
      ) {
        showToast('该任务尚未计时，请在确认弹窗中确认完成', 'warn');
        return;
      }

      // Auto-pause if this task is currently running
      const running = sessionsRef.current.find(
        (s) => s.taskId === taskId && s.endAt === null
      );
      if (running) {
        const paused = toggleTaskTimer(
          taskId,
          target.dateKey,
          sessionsRef.current,
          currentNow
        );
        setSessions(paused.sessions);
        void replaceAllSessions(paused.sessions);
      }

      const completed: TaskItem = {
        ...target,
        status: 'completed',
        completedAt: currentNow,
      };
      setTasks((prev) => prev.map((t) => (t.id === taskId ? completed : t)));
      void saveTask(completed);
      triggerHaptic(22);
      showToast(`已完成「${target.title}」`, 'success');
    },
    [getNow, showToast]
  );

  const onAbandonTask = useCallback(
    (taskId: string) => {
      const currentNow = getNow();
      const target = tasksRef.current.find((t) => t.id === taskId);
      if (!target) return;

      const running = sessionsRef.current.find(
        (s) => s.taskId === taskId && s.endAt === null
      );
      if (running) {
        const paused = toggleTaskTimer(
          taskId,
          target.dateKey,
          sessionsRef.current,
          currentNow
        );
        setSessions(paused.sessions);
        void replaceAllSessions(paused.sessions);
      }

      const abandoned: TaskItem = {
        ...target,
        status: 'abandoned',
        completedAt: undefined,
      };
      setTasks((prev) => prev.map((t) => (t.id === taskId ? abandoned : t)));
      void saveTask(abandoned);
      showToast(`已放弃「${target.title}」`, 'info');
    },
    [getNow, showToast]
  );

  const onPostponeTaskToTomorrow = useCallback(
    (taskId: string) => {
      const currentNow = getNow();
      const target = tasksRef.current.find((t) => t.id === taskId);
      if (!target) return;

      const running = sessionsRef.current.find(
        (s) => s.taskId === taskId && s.endAt === null
      );
      if (running) {
        const paused = toggleTaskTimer(
          taskId,
          target.dateKey,
          sessionsRef.current,
          currentNow
        );
        setSessions(paused.sessions);
        void replaceAllSessions(paused.sessions);
      }

      const currentToday = toDateKey(currentNow);
      const nextDate =
        compareDateKeys(target.dateKey, currentToday) < 0
          ? currentToday
          : shiftDateKey(target.dateKey, 1);
      const copied = postponeTaskToNextDay(
        target,
        nextDate,
        tasksRef.current,
        currentNow,
        () => generateId('task')
      );

      if (!copied) {
        showToast(`${nextDate} 计划中已有「${target.title}」`, 'info');
        return;
      }

      setTasks((prev) => [...prev, copied]);
      void saveTask(copied);
      showToast(
        nextDate === currentToday
          ? `已顺延「${target.title}」到今天`
          : `已复制「${target.title}」到 ${nextDate}（保留今日计时）`,
        'success'
      );
    },
    [getNow, showToast]
  );

  const onRolloverYesterday = useCallback(() => {
    const currentNow = getNow();
    const currentToday = toDateKey(currentNow);
    const yesterdayKey = shiftDateKey(currentToday, -1);
    const created = rolloverYesterdayTasks(
      yesterdayKey,
      currentToday,
      tasksRef.current,
      currentNow
    );

    if (created.length === 0) {
      showToast('昨日未完成任务均已在今日计划中', 'info');
      return;
    }

    setTasks((prev) => [...prev, ...created]);
    void saveTasks(created);
    showToast(`已顺延昨日 ${created.length} 项未完成任务`, 'success');
  }, [getNow, showToast]);

  const onIcebreakerStart = useCallback(() => {
    const currentNow = getNow();
    setNow(currentNow);
    const currentToday = toDateKey(currentNow);
    const picked = pickIcebreakerTask(tasksRef.current, sessionsRef.current, currentNow);
    if (!picked) {
      showToast('今日暂无待办任务，先添加一条最小动作吧', 'warn');
      return;
    }

    if (selectedDateRef.current !== currentToday) {
      setSelectedDate(currentToday);
    }

    const alreadyRunning = sessionsRef.current.some(
      (s) => s.taskId === picked.id && s.endAt === null
    );
    if (alreadyRunning) {
      showToast(`「${picked.title}」已在计时中，继续推进！`, 'info');
      return;
    }

    const result = toggleTaskTimer(
      picked.id,
      picked.dateKey,
      sessionsRef.current,
      currentNow
    );
    setSessions(result.sessions);
    void replaceAllSessions(result.sessions);
    showToast(`一键开工！开始计时「${picked.title}」`, 'success');
  }, [getNow, showToast]);

  const onImportTemplate = useCallback(
    (template: TaskTemplate) => {
      const dateKey = selectedDateRef.current;
      const normalized = template.title.trim().toLowerCase();
      const exists = tasksRef.current.some(
        (t) => t.dateKey === dateKey && t.title.trim().toLowerCase() === normalized
      );
      if (exists) {
        showToast(`当日计划中已有「${template.title}」`, 'info');
        return;
      }
      onAddTask(template.title, template.tag);
      showToast(`已从模板加入「${template.title}」`, 'success');
    },
    [onAddTask, showToast]
  );

  const onImportAllGroup = useCallback(
    (group: string) => {
      const currentNow = getNow();
      const dateKey = selectedDateRef.current;
      const groupTemplates = templatesRef.current.filter((t) => t.group === group);
      if (groupTemplates.length === 0) return;

      const dayTasks = tasksRef.current.filter((t) => t.dateKey === dateKey);
      const existingTitles = new Set(
        dayTasks.map((t) => t.title.trim().toLowerCase())
      );
      let nextOrder = dayTasks.reduce((max, t) => Math.max(max, t.sortOrder), -1);

      const added: TaskItem[] = [];
      for (const tpl of groupTemplates) {
        const normalized = tpl.title.trim().toLowerCase();
        if (!normalized || existingTitles.has(normalized)) continue;
        existingTitles.add(normalized);
        nextOrder += 1;
        added.push({
          id: generateId('task'),
          dateKey,
          title: tpl.title.trim(),
          tag: tpl.tag,
          status: 'active',
          createdAt: currentNow,
          sortOrder: nextOrder,
        });
      }

      if (added.length === 0) {
        showToast(`「${group}」分组模板已全部在当日计划中`, 'info');
        return;
      }

      setTasks((prev) => [...prev, ...added]);
      void saveTasks(added);
      showToast(`已整组导入 ${added.length} 项「${group}」任务`, 'success');
    },
    [getNow, showToast]
  );

  const onAddTemplate = useCallback(
    (title: string, group: string, tag?: string) => {
      const cleanTitle = title.trim();
      const cleanGroup = group.trim() || '日常';
      if (!cleanTitle) return;

      const tpl: TaskTemplate = {
        id: generateId('tpl'),
        title: cleanTitle,
        group: cleanGroup,
        tag: tag?.trim() ? tag.trim() : undefined,
      };
      setTemplates((prev) => [...prev, tpl]);
      void saveTemplate(tpl);
      showToast(`已新增模板「${cleanTitle}」`, 'success');
    },
    [showToast]
  );

  const onDeleteTemplate = useCallback(
    (templateId: string) => {
      setTemplates((prev) => prev.filter((t) => t.id !== templateId));
      void deleteTemplate(templateId);
      showToast('已删除模板', 'info');
    },
    [showToast]
  );

  const onTrimActiveSession = useCallback(
    (taskId: string, newEndAt: number) => {
      const updated = trimActiveSession(sessionsRef.current, taskId, newEndAt);
      setSessions(updated);
      void replaceAllSessions(updated);
      setLongWarningDismissed(false);
      showToast('已修正计时并暂停', 'info');
    },
    [showToast]
  );

  const onDismissLongWarning = useCallback(() => {
    setLongWarningDismissed(true);
  }, []);

  const onSaveDailyNote = useCallback(
    (dateKey: DateKey, text: string) => {
      const currentNow = getNow();
      const clean = text.trim();
      const note: DailyNote = { dateKey, text: clean, updatedAt: currentNow };
      setNotes((prev) => {
        const others = prev.filter((n) => n.dateKey !== dateKey);
        return clean ? [...others, note] : others;
      });
      void saveDailyNote(note);
    },
    [getNow]
  );

  const onUpdateDailyGoal = useCallback(
    (minutes: number) => {
      const clamped = Math.max(5, Math.min(480, Math.round(minutes)));
      const next: UserPreferences = {
        ...preferencesRef.current,
        dailyGoalMinutes: clamped,
      };
      setPreferences(next);
      void savePreferences(next);
      showToast(`每日保底专注线已设为 ${clamped} 分钟`, 'success');
    },
    [showToast]
  );

  const onScheduleUnlockHour = useCallback(
    (hour: number) => {
      const currentNow = getNow();
      const next = scheduleUnlockHourChange(preferencesRef.current, hour, currentNow);
      setPreferences(next);
      void savePreferences(next);
      if (next.pendingUnlockHour !== undefined && next.pendingUnlockEffectiveDate) {
        showToast(
          `结算时间已预约改为 ${next.pendingUnlockHour}:00，明天（${next.pendingUnlockEffectiveDate}）生效`,
          'info'
        );
      } else {
        showToast(`保持当前每日 ${next.unlockHour}:00 解锁结算`, 'info');
      }
    },
    [getNow, showToast]
  );

  const markBackupDone = useCallback((timestamp: number) => {
    const next: UserPreferences = {
      ...preferencesRef.current,
      lastBackupAt: timestamp,
    };
    setPreferences(next);
    void savePreferences(next);
  }, []);

  const onExportJson = useCallback(async () => {
    const currentNow = getNow();
    const backup = await exportBackup(currentNow);
    const json = JSON.stringify(backup, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `diandong-backup-${toDateKey(currentNow)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    markBackupDone(currentNow);
    showToast('已导出 JSON 备份文件', 'success');
  }, [getNow, markBackupDone, showToast]);

  const onImportJson = useCallback(
    async (jsonText: string): Promise<{ ok: boolean; message: string }> => {
      try {
        const imported = await importBackup(jsonText);
        setTasks(imported.tasks);
        setSessions(imported.sessions);
        setTemplates(imported.templates);
        setNotes(imported.notes ?? []);
        if (imported.preferences) {
          setPreferences(imported.preferences);
        }
        const message = `恢复成功：${imported.tasks.length} 项任务，${imported.sessions.length} 条计时记录`;
        showToast(message, 'success');
        return { ok: true, message };
      } catch (err) {
        const message = err instanceof Error ? err.message : '导入失败，请检查文件格式';
        showToast(message, 'warn');
        return { ok: false, message };
      }
    },
    [showToast]
  );

  const onCopyBackupJson = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const currentNow = getNow();
    const backup = await exportBackup(currentNow);
    const json = JSON.stringify(backup, null, 2);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(json);
      markBackupDone(currentNow);
      const message = '已复制备份文本到剪贴板，可粘贴到备忘录保存';
      showToast(message, 'success');
      return { ok: true, message };
    }
    return { ok: false, message: '当前浏览器不支持剪贴板写入，请使用导出文件' };
  }, [getNow, markBackupDone, showToast]);

  const onClearAllData = useCallback(async () => {
    await clearAllData();
    const fresh = await loadAllData();
    setTasks(fresh.tasks);
    setSessions(fresh.sessions);
    setTemplates(fresh.templates);
    setNotes(fresh.notes);
    setPreferences(fresh.preferences);
    setLongWarningDismissed(false);
    showToast('已清空全部本地数据', 'info');
  }, [showToast]);

  return {
    isLoaded,
    now,
    todayKey,
    selectedDate,
    activeTab,
    setActiveTab,
    tasks,
    sessions,
    templates,
    notes,
    preferences,
    effectiveUnlockHour,
    showBackupDot,
    activeSession,
    isTemplatesOpen,
    setIsTemplatesOpen,
    isSettingsOpen,
    setIsSettingsOpen,
    longWarningDismissed,
    toast,
    onSelectDate,
    onJumpToDate,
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
    onImportTemplate,
    onImportAllGroup,
    onAddTemplate,
    onDeleteTemplate,
    onTrimActiveSession,
    onDismissLongWarning,
    onSaveDailyNote,
    onUpdateDailyGoal,
    onScheduleUnlockHour,
    onExportJson,
    onCopyBackupJson,
    onImportJson,
    onClearAllData,
  };
}
