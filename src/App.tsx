import { useMemo } from 'react';
import { AnalyticsView } from './components/AnalyticsView';
import { CalendarView } from './components/CalendarView';
import { SettingsModal } from './components/SettingsModal';
import { TemplateModal } from './components/TemplateModal';
import { TodayView } from './components/TodayView';
import { formatDurationClock } from './domain/dateUtils';
import { useAppState } from './hooks/useAppState';

export default function App() {
  const state = useAppState();

  const activeTask = useMemo(() => {
    if (!state.activeSession) return null;
    return state.tasks.find((t) => t.id === state.activeSession?.taskId) ?? null;
  }, [state.activeSession, state.tasks]);

  const activeElapsedMs = state.activeSession
    ? Math.max(0, state.now - state.activeSession.startAt)
    : 0;

  return (
    <div className="app-viewport">
      <div className="app-shell">
        <header className="app-topbar">
          <button
            type="button"
            className="app-brand"
            onClick={() => state.onJumpToDate(state.todayKey)}
            aria-label="返回今日计划"
          >
            <span className="app-brand-mark" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="13" r="8" stroke="currentColor" strokeWidth="2.2" />
                <path d="M9 2h6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                <polygon points="10.5,9.5 15.5,13 10.5,16.5" fill="currentColor" />
              </svg>
            </span>
            <span className="app-brand-title">点动日计</span>
          </button>

          <div className="app-topbar-actions">
            {state.activeSession && (
              <button
                type="button"
                className="app-running-pill"
                onClick={() =>
                  state.onJumpToDate(activeTask?.dateKey ?? state.todayKey)
                }
                title={activeTask ? `正在计时：${activeTask.title}` : '正在计时'}
              >
                <span className="app-running-dot" aria-hidden="true" />
                <span className="app-running-title">
                  {activeTask?.title ?? '计时中'}
                </span>
                <span className="app-running-time tabular-nums">
                  {formatDurationClock(activeElapsedMs)}
                </span>
              </button>
            )}

            <button
              type="button"
              className="app-icon-btn"
              onClick={() => state.setIsSettingsOpen(true)}
              aria-label={state.showBackupDot ? '设置与备份（建议备份）' : '设置与备份'}
              title={state.showBackupDot ? '超过 7 天未备份，点击备份' : '设置与备份'}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
                <path
                  d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {state.showBackupDot && (
                <span className="app-icon-dot" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        <main className="app-main">
          {!state.isLoaded ? (
            <div className="app-loading">正在加载本地计划...</div>
          ) : (
            <>
              {state.activeTab === 'today' && (
                <TodayView
                  selectedDate={state.selectedDate}
                  todayKey={state.todayKey}
                  now={state.now}
                  tasks={state.tasks}
                  sessions={state.sessions}
                  notes={state.notes}
                  dailyGoalMinutes={state.preferences.dailyGoalMinutes}
                  unlockHour={state.effectiveUnlockHour}
                  onSelectDate={state.onSelectDate}
                  onAddTask={state.onAddTask}
                  onAddTomorrowTask={state.onAddTomorrowTask}
                  onDeleteTask={state.onDeleteTask}
                  onRestoreTask={state.onRestoreTask}
                  onMoveTaskTop={state.onMoveTaskTop}
                  onRenameTask={state.onRenameTask}
                  onToggleTimer={state.onToggleTimer}
                  onToggleComplete={state.onToggleComplete}
                  onAbandonTask={state.onAbandonTask}
                  onPostponeTaskToTomorrow={state.onPostponeTaskToTomorrow}
                  onRolloverYesterday={state.onRolloverYesterday}
                  onIcebreakerStart={state.onIcebreakerStart}
                  onOpenTemplates={() => state.setIsTemplatesOpen(true)}
                  onTrimActiveSession={state.onTrimActiveSession}
                  onDismissLongWarning={state.onDismissLongWarning}
                  onSaveDailyNote={state.onSaveDailyNote}
                  longWarningDismissed={state.longWarningDismissed}
                />
              )}

              {state.activeTab === 'calendar' && (
                <CalendarView
                  selectedDate={state.selectedDate}
                  todayKey={state.todayKey}
                  now={state.now}
                  tasks={state.tasks}
                  sessions={state.sessions}
                  notes={state.notes}
                  onPickDateAndGoToday={state.onJumpToDate}
                />
              )}

              {state.activeTab === 'analytics' && (
                <AnalyticsView
                  selectedDate={state.selectedDate}
                  todayKey={state.todayKey}
                  now={state.now}
                  tasks={state.tasks}
                  sessions={state.sessions}
                  onJumpToDate={state.onJumpToDate}
                />
              )}
            </>
          )}
        </main>

        <nav className="app-bottom-nav" aria-label="主导航">
          <button
            type="button"
            className={`app-nav-item ${
              state.activeTab === 'today' ? 'app-nav-item--active' : ''
            }`}
            aria-current={state.activeTab === 'today' ? 'page' : undefined}
            onClick={() => state.setActiveTab('today')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="13" r="7" stroke="currentColor" strokeWidth="2" />
              <path d="M12 10v3.5l2.5 1.5M9.5 3h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span>今日计划</span>
          </button>

          <button
            type="button"
            className={`app-nav-item ${
              state.activeTab === 'calendar' ? 'app-nav-item--active' : ''
            }`}
            aria-current={state.activeTab === 'calendar' ? 'page' : undefined}
            onClick={() => state.setActiveTab('calendar')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2.5" stroke="currentColor" strokeWidth="2" />
              <path d="M8 3v4M16 3v4M3 10h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span>日历</span>
          </button>

          <button
            type="button"
            className={`app-nav-item ${
              state.activeTab === 'analytics' ? 'app-nav-item--active' : ''
            }`}
            aria-current={state.activeTab === 'analytics' ? 'page' : undefined}
            onClick={() => state.setActiveTab('analytics')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 20h16M7 16v-5M12 16V8M17 16v-9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            <span>数据分析</span>
          </button>
        </nav>

        {state.toast && (
          <div className="app-toast-container" role="status" aria-live="polite">
            <div className={`app-toast app-toast--${state.toast.tone}`}>
              {state.toast.text}
            </div>
          </div>
        )}

        <TemplateModal
          isOpen={state.isTemplatesOpen}
          templates={state.templates}
          selectedDate={state.selectedDate}
          onClose={() => state.setIsTemplatesOpen(false)}
          onImportTemplate={state.onImportTemplate}
          onImportAllGroup={state.onImportAllGroup}
          onAddTemplate={state.onAddTemplate}
          onDeleteTemplate={state.onDeleteTemplate}
        />

        <SettingsModal
          isOpen={state.isSettingsOpen}
          onClose={() => state.setIsSettingsOpen(false)}
          preferences={state.preferences}
          effectiveUnlockHour={state.effectiveUnlockHour}
          showBackupDot={state.showBackupDot}
          onUpdateDailyGoal={state.onUpdateDailyGoal}
          onScheduleUnlockHour={state.onScheduleUnlockHour}
          onExportJson={state.onExportJson}
          onCopyBackupJson={state.onCopyBackupJson}
          onImportJson={state.onImportJson}
          onOpenTemplates={() => {
            state.setIsSettingsOpen(false);
            state.setIsTemplatesOpen(true);
          }}
          onClearAllData={state.onClearAllData}
        />
      </div>
    </div>
  );
}
