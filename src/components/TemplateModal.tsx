import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DateKey, TaskTemplate } from '../types';

export interface TemplateModalProps {
  isOpen: boolean;
  templates: TaskTemplate[];
  selectedDate: DateKey;
  onClose: () => void;
  onImportTemplate: (template: TaskTemplate) => void;
  onImportAllGroup: (group: string) => void;
  onAddTemplate: (title: string, group: string, tag?: string) => void;
  onDeleteTemplate: (templateId: string) => void;
}

const DEFAULT_GROUP = '每日必做';

export const TemplateModal: React.FC<TemplateModalProps> = ({
  isOpen,
  templates,
  selectedDate,
  onClose,
  onImportTemplate,
  onImportAllGroup,
  onAddTemplate,
  onDeleteTemplate,
}) => {
  const [title, setTitle] = useState('');
  const [group, setGroup] = useState(DEFAULT_GROUP);
  const [tag, setTag] = useState('');
  const [recentImportedKey, setRecentImportedKey] = useState<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const groupedTemplates = useMemo(() => {
    const groups = new Map<string, TaskTemplate[]>();
    for (const item of templates) {
      const groupName = item.group.trim() || DEFAULT_GROUP;
      const list = groups.get(groupName);
      if (list) {
        list.push(item);
      } else {
        groups.set(groupName, [item]);
      }
    }
    return Array.from(groups.entries());
  }, [templates]);

  const existingGroups = useMemo(
    () => groupedTemplates.map(([name]) => name),
    [groupedTemplates]
  );

  if (!isOpen) return null;

  const flashImported = (key: string) => {
    setRecentImportedKey(key);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setRecentImportedKey(null);
      flashTimerRef.current = null;
    }, 1200);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const cleanGroup = group.trim() || DEFAULT_GROUP;
    const cleanTag = tag.trim();
    onAddTemplate(cleanTitle, cleanGroup, cleanTag || undefined);
    setTitle('');
    setTag('');
  };

  return (
    <div
      className="template-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="template-modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="template-modal-header">
          <div>
            <h2 id="template-modal-title" className="template-modal-title">
              日常任务模板
            </h2>
            <p className="template-modal-subtitle tabular-nums">
              一键导入到 {selectedDate}
            </p>
          </div>
          <button
            type="button"
            className="planner-icon-btn"
            aria-label="关闭模板弹窗"
            onClick={onClose}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        <div className="template-modal-body">
          {/* Grouped Template Lists */}
          {groupedTemplates.length === 0 ? (
            <div className="template-empty">
              还没有日常模板，先在下方添加你的高频习惯或固定工作吧。
            </div>
          ) : (
            <div className="template-group-list">
              {groupedTemplates.map(([groupName, items]) => {
                const groupKey = `group:${groupName}`;
                const groupFlashed = recentImportedKey === groupKey;
                return (
                  <section key={groupName} className="template-group-card">
                    <div className="template-group-head">
                      <div className="template-group-title-wrap">
                        <h3 className="template-group-title">{groupName}</h3>
                        <span className="template-group-count tabular-nums">
                          {items.length} 项
                        </span>
                      </div>
                      <button
                        type="button"
                        className={`template-import-group-btn${groupFlashed ? ' is-done' : ''}`}
                        onClick={() => {
                          onImportAllGroup(groupName);
                          flashImported(groupKey);
                        }}
                      >
                        {groupFlashed ? '已整组导入' : '整组导入'}
                      </button>
                    </div>

                    <ul className="template-items">
                      {items.map((tpl) => {
                        const itemKey = `item:${tpl.id}`;
                        const itemFlashed = recentImportedKey === itemKey;
                        return (
                          <li key={tpl.id} className="template-item-row">
                            <div className="template-item-info">
                              <span className="template-item-title">{tpl.title}</span>
                              {tpl.tag && (
                                <span className="planner-task-tag">{tpl.tag}</span>
                              )}
                            </div>

                            <div className="template-item-actions">
                              <button
                                type="button"
                                className={`template-import-btn${itemFlashed ? ' is-done' : ''}`}
                                onClick={() => {
                                  onImportTemplate(tpl);
                                  flashImported(itemKey);
                                }}
                              >
                                {itemFlashed ? '已加入' : '一键加入'}
                              </button>
                              <button
                                type="button"
                                className="template-delete-btn"
                                aria-label={`删除模板：${tpl.title}`}
                                onClick={() => onDeleteTemplate(tpl.id)}
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <polyline points="3 6 5 6 21 6" />
                                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                                  <path d="M10 11v6" />
                                  <path d="M14 11v6" />
                                </svg>
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}

          {/* Add New Template Form */}
          <form className="template-add-form" onSubmit={handleCreate}>
            <h3 className="template-add-heading">新增常用模板</h3>

            <div className="template-field">
              <label htmlFor="tpl-title-input" className="template-label">
                任务名
              </label>
              <input
                id="tpl-title-input"
                type="text"
                className="template-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：阅读 30 分钟 / 写日报"
                maxLength={80}
                required
              />
            </div>

            <div className="template-field-row">
              <div className="template-field">
                <label htmlFor="tpl-group-input" className="template-label">
                  分组
                </label>
                <input
                  id="tpl-group-input"
                  type="text"
                  className="template-input"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  placeholder="每日必做"
                  maxLength={20}
                />
              </div>

              <div className="template-field">
                <label htmlFor="tpl-tag-input" className="template-label">
                  可选标签
                </label>
                <input
                  id="tpl-tag-input"
                  type="text"
                  className="template-input"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder="如：学习"
                  maxLength={12}
                />
              </div>
            </div>

            {existingGroups.length > 0 && (
              <div className="template-group-chips" aria-label="选择已有分组">
                {existingGroups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className={`planner-tag-chip${group === g ? ' is-selected' : ''}`}
                    onClick={() => setGroup(g)}
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}

            <button
              type="submit"
              className="template-submit-btn"
              disabled={!title.trim()}
            >
              保存到模板库
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
