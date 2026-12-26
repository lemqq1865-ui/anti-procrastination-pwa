import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { UserPreferences } from '../types';

const GOAL_OPTIONS = [15, 30, 45, 60, 90, 120] as const;
const UNLOCK_HOUR_OPTIONS = [18, 19, 20, 21, 22, 23] as const;

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  preferences: UserPreferences;
  effectiveUnlockHour: number;
  showBackupDot: boolean;
  onUpdateDailyGoal: (minutes: number) => void;
  onScheduleUnlockHour: (hour: number) => void;
  onExportJson: () => Promise<void>;
  onCopyBackupJson: () => Promise<{ ok: boolean; message: string }>;
  onImportJson: (jsonText: string) => Promise<{ ok: boolean; message: string }>;
  onOpenTemplates: () => void;
  onClearAllData: () => Promise<void>;
}

interface StatusFeedback {
  tone: 'success' | 'error';
  text: string;
}

export function SettingsModal({
  isOpen,
  onClose,
  preferences,
  effectiveUnlockHour,
  showBackupDot,
  onUpdateDailyGoal,
  onScheduleUnlockHour,
  onExportJson,
  onCopyBackupJson,
  onImportJson,
  onOpenTemplates,
  onClearAllData,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<StatusFeedback | null>(null);
  const [clearFeedback, setClearFeedback] = useState<StatusFeedback | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [busyAction, setBusyAction] = useState<'export' | 'copy' | 'import' | 'clear' | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setBackupFeedback(null);
      setClearFeedback(null);
      setConfirmClearOpen(false);
      setPasteOpen(false);
      setPasteText('');
      setBusyAction(null);
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleExportClick = async () => {
    setBusyAction('export');
    setBackupFeedback(null);
    try {
      await onExportJson();
      setBackupFeedback({
        tone: 'success',
        text: '已生成 JSON 备份文件，请妥善保存。',
      });
    } catch (error) {
      setBackupFeedback({
        tone: 'error',
        text: error instanceof Error ? `导出失败：${error.message}` : '导出失败，请稍后重试。',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset input so re-selecting the same file triggers onChange again.
    event.target.value = '';
    if (!file) return;

    setBusyAction('import');
    setBackupFeedback(null);
    try {
      const jsonText = await file.text();
      const result = await onImportJson(jsonText);
      setBackupFeedback({
        tone: result.ok ? 'success' : 'error',
        text: result.message,
      });
    } catch (error) {
      setBackupFeedback({
        tone: 'error',
        text: error instanceof Error ? `读取文件失败：${error.message}` : '读取文件失败，请确认文件格式。',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyClick = async () => {
    setBusyAction('copy');
    setBackupFeedback(null);
    try {
      const res = await onCopyBackupJson();
      setBackupFeedback({
        tone: res.ok ? 'success' : 'error',
        text: res.message,
      });
    } catch (error) {
      setBackupFeedback({
        tone: 'error',
        text: error instanceof Error ? `复制失败：${error.message}` : '复制失败，请改用导出文件。',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePasteImport = async () => {
    const trimmed = pasteText.trim();
    if (!trimmed) return;
    setBusyAction('import');
    setBackupFeedback(null);
    try {
      const result = await onImportJson(trimmed);
      setBackupFeedback({
        tone: result.ok ? 'success' : 'error',
        text: result.message,
      });
      if (result.ok) {
        setPasteText('');
        setPasteOpen(false);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenTemplatesClick = () => {
    onClose();
    onOpenTemplates();
  };

  const handleConfirmClear = async () => {
    setBusyAction('clear');
    setClearFeedback(null);
    try {
      await onClearAllData();
      setConfirmClearOpen(false);
      setClearFeedback({
        tone: 'success',
        text: '已清空全部本地数据。',
      });
    } catch (error) {
      setClearFeedback({
        tone: 'error',
        text: error instanceof Error ? `清空失败：${error.message}` : '清空失败，请稍后重试。',
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="settings-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="settings-sheet safe-area-bottom"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        data-testid="settings-modal"
      >
        <header className="settings-header">
          <h2 id="settings-modal-title" className="settings-title">
            设置与备份
          </h2>
          <button
            type="button"
            className="settings-close-btn"
            aria-label="关闭设置"
            onClick={onClose}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M18 6L6 18M6 6l12 12"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        <div className="settings-body">
          {/* Section 0: Focus Goal & Anti-Cheat Unlock Hour */}
          <section className="settings-section" aria-label="专注保底与结算规则">
            <h3 className="settings-section-title">专注保底与结算规则</h3>

            <div className="settings-pref-block">
              <div className="settings-pref-head">
                <span className="settings-pref-label">每日保底专注线</span>
                <span className="settings-pref-val tabular-nums">
                  {preferences.dailyGoalMinutes} 分钟
                </span>
              </div>
              <div className="settings-pill-grid">
                {GOAL_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    className={`settings-pill-btn${preferences.dailyGoalMinutes === mins ? ' is-active' : ''}`}
                    onClick={() => onUpdateDailyGoal(mins)}
                  >
                    {mins}分
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-pref-block">
              <div className="settings-pref-head">
                <span className="settings-pref-label">每日结算解锁时间</span>
                <span className="settings-pref-val tabular-nums">
                  今日 {effectiveUnlockHour}:00
                </span>
              </div>
              <p className="settings-section-desc">
                修改后次日生效，防止当天临时调早提前打勾。
              </p>
              <div className="settings-pill-grid">
                {UNLOCK_HOUR_OPTIONS.map((hr) => {
                  const selectedTarget =
                    preferences.pendingUnlockHour ?? effectiveUnlockHour;
                  return (
                    <button
                      key={hr}
                      type="button"
                      className={`settings-pill-btn${selectedTarget === hr ? ' is-active' : ''}`}
                      onClick={() => onScheduleUnlockHour(hr)}
                    >
                      {hr}:00
                    </button>
                  );
                })}
              </div>
              {preferences.pendingUnlockHour !== undefined &&
                preferences.pendingUnlockEffectiveDate && (
                  <p className="settings-pending-note tabular-nums">
                    已预约改为 {preferences.pendingUnlockHour}:00，将于{' '}
                    {preferences.pendingUnlockEffectiveDate} 起生效
                  </p>
                )}
            </div>
          </section>

          {/* Section 1: Backup & Restore */}
          <section className="settings-section" aria-label="数据备份与恢复">
            <h3 className="settings-section-title">数据备份与恢复</h3>
            {showBackupDot && (
              <p className="settings-backup-alert" role="status">
                已超过 7 天未备份，建议导出文件或复制文本留存。
              </p>
            )}
            <p className="settings-section-desc">
              所有任务与计时均保存在本机离线存储中，换机或清理浏览器前建议导出备份。
            </p>
            <div className="settings-action-grid">
              <button
                type="button"
                className="settings-btn settings-btn--primary"
                disabled={busyAction !== null}
                onClick={handleExportClick}
              >
                {busyAction === 'export' ? '正在导出…' : '导出 JSON 备份'}
              </button>

              <button
                type="button"
                className="settings-btn settings-btn--secondary"
                disabled={busyAction !== null}
                onClick={() => fileInputRef.current?.click()}
              >
                {busyAction === 'import' ? '正在导入…' : '导入 JSON 恢复'}
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="settings-file-input"
                aria-label="选择 JSON 备份文件"
                onChange={handleImportFileChange}
              />

              <button
                type="button"
                className="settings-btn settings-btn--secondary"
                disabled={busyAction !== null}
                onClick={handleCopyClick}
              >
                {busyAction === 'copy' ? '正在复制…' : '复制备份文本'}
              </button>

              <button
                type="button"
                className="settings-btn settings-btn--secondary"
                disabled={busyAction !== null}
                onClick={() => setPasteOpen((prev) => !prev)}
              >
                {pasteOpen ? '收起粘贴框' : '粘贴文本恢复'}
              </button>
            </div>

            {pasteOpen && (
              <div className="settings-paste-box">
                <textarea
                  className="settings-paste-input"
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="粘贴之前复制的 JSON 备份文本"
                  aria-label="粘贴 JSON 备份文本"
                />
                <button
                  type="button"
                  className="settings-btn settings-btn--primary settings-btn--full"
                  disabled={busyAction !== null || !pasteText.trim()}
                  onClick={handlePasteImport}
                >
                  确认从文本恢复
                </button>
              </div>
            )}

            {backupFeedback && (
              <p
                className={`settings-feedback settings-feedback--${backupFeedback.tone}`}
                role="status"
                aria-live="polite"
              >
                {backupFeedback.text}
              </p>
            )}
          </section>

          {/* Section 2: Daily Task Templates */}
          <section className="settings-section" aria-label="日常任务模板">
            <h3 className="settings-section-title">日常任务模板</h3>
            <p className="settings-section-desc">
              维护高频重复的任务清单，在计划页一键导入，减少每天手打阻力。
            </p>
            <button
              type="button"
              className="settings-btn settings-btn--secondary settings-btn--full"
              onClick={handleOpenTemplatesClick}
            >
              管理日常模板库
            </button>
          </section>

          {/* Section 3: PWA Install Guide */}
          <section className="settings-section" aria-label="安装到手机主屏幕">
            <h3 className="settings-section-title">安装到手机主屏幕（PWA 离线使用）</h3>
            <p className="settings-section-desc">
              添加到桌面后可全屏启动、断网也能正常记录计划与计时。
            </p>
            <div className="settings-pwa-cards">
              <div className="settings-pwa-card">
                <div className="settings-pwa-platform">iOS Safari</div>
                <ol className="settings-pwa-steps">
                  <li>在 Safari 浏览器中打开本页面</li>
                  <li>点底部分享图标 → 添加到主屏幕</li>
                  <li>点击右上角「添加」完成安装</li>
                </ol>
              </div>
              <div className="settings-pwa-card">
                <div className="settings-pwa-platform">Android Chrome / Edge</div>
                <ol className="settings-pwa-steps">
                  <li>在 Chrome 或 Edge 中打开本页面</li>
                  <li>点右上角菜单 → 添加到主屏幕 / 安装应用</li>
                  <li>确认安装后即可从主屏幕图标启动</li>
                </ol>
              </div>
            </div>
          </section>

          {/* Section 4: Danger Zone */}
          <section className="settings-section settings-section--danger" aria-label="危险操作">
            <h3 className="settings-section-title settings-section-title--danger">危险操作</h3>
            <p className="settings-section-desc">
              清空后将删除本机全部计划、专注计时记录与自定义模板，且无法找回。
            </p>

            {!confirmClearOpen ? (
              <button
                type="button"
                className="settings-btn settings-btn--danger-outline settings-btn--full"
                disabled={busyAction !== null}
                onClick={() => {
                  setClearFeedback(null);
                  setConfirmClearOpen(true);
                }}
              >
                清空全部本地数据
              </button>
            ) : (
              <div className="settings-confirm-box" role="alertdialog" aria-label="确认清空全部本地数据">
                <p className="settings-confirm-text">
                  确定要永久清空全部本地数据吗？此操作不可撤销，建议先导出 JSON 备份。
                </p>
                <div className="settings-confirm-actions">
                  <button
                    type="button"
                    className="settings-btn settings-btn--secondary"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmClearOpen(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="settings-btn settings-btn--danger"
                    disabled={busyAction !== null}
                    onClick={handleConfirmClear}
                  >
                    {busyAction === 'clear' ? '正在清空…' : '确认清空'}
                  </button>
                </div>
              </div>
            )}

            {clearFeedback && (
              <p
                className={`settings-feedback settings-feedback--${clearFeedback.tone}`}
                role="status"
                aria-live="polite"
              >
                {clearFeedback.text}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
