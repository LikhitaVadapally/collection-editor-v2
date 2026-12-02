import React from 'react';
import { useDraggable } from '@dnd-kit/core';
import { Plus, Video, FileText, Layers, Package, Music, HelpCircle, BookOpen, File, Check } from 'lucide-react';
import type { IContent } from '../../types/content';
import { getCtStyle } from '../../hooks/useContentType';
import { useIsDraftStatus, useSelectedNodeIsUnit } from '../../hooks/useContentStatus';
import { useLabels } from '../../hooks/useLabels';
import { useEditorStore } from '../../store/editor.store';
import { useSkillCategory } from '../../hooks/useSkillCategory';
import { useLpCompetency } from '../../hooks/useLpCompetency';
import { useCourseCompetency } from '../../hooks/useCourseCompetency';
import { cardCaption, courseSkillTags, skillTags, type ISkillTag } from '../../utils/libraryCardMeta';
import styles from './LibraryCard.module.scss';

const CT_ICONS: Record<string, React.ElementType> = {
  video: Video, pdf: FileText, h5p: Layers, scorm: Package,
  audio: Music, quiz: HelpCircle, course: BookOpen, default: File,
};

interface LibraryCardProps {
  item: IContent;
  onAdd: (item: IContent) => void;
  onPreview?: (item: IContent) => void;
  isDraggable?: boolean;
  isAdded?: boolean;
}

export const LibraryCard: React.FC<LibraryCardProps> = ({
  item,
  onAdd,
  onPreview,
  isDraggable,
  isAdded,
}) => {
  const lbl = useLabels();
  const ctStyle = getCtStyle(item);
  const CtIcon = CT_ICONS[ctStyle.key] ?? File;
  const isDraft = useIsDraftStatus();
  const isUnitSelected = useSelectedNodeIsUnit();
  // Content can only be added while the collection is in Draft and a unit is selected.
  const canAdd = isDraft && !isAdded && isUnitSelected;

  const competencyScoped = useEditorStore(s => s.editorProfile.competencyScoped);
  const skillCategory = useSkillCategory();
  const { requiredSkills } = useLpCompetency();
  const course = useCourseCompetency();
  const itemFields = item as unknown as Record<string, unknown>;
  // A path's library: the course's skills, the path's required skills (target role or picked) first. A Course's library: the item's
  // skills in the course's own framework, the course's skills first.
  const tags: ISkillTag[] = competencyScoped
    ? (skillCategory ? skillTags(itemFields[skillCategory.code], requiredSkills, skillCategory.terms) : [])
    : courseSkillTags(itemFields, course);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.identifier,
    disabled: !isDraggable || !isDraft || !isUnitSelected,
    data: { type: 'library-item', item },
  });

  const handleCardClick = () => {
    if (onPreview) {
      onPreview(item);
    }
  };

  return (
    <div
      ref={setNodeRef}
      className={[
        styles.card,
        isDragging ? styles.dragging : '',
        isAdded ? styles.added : '',
      ].join(' ')}
      aria-label={item.name}
      {...(isDraggable ? { ...attributes, ...listeners } : {})}
      role="listitem"
      onClick={handleCardClick}
    >
      {/* CT icon */}
      <span className={[`sbx-ct-sq--${ctStyle.key}`, styles.ctIcon].join(' ')} aria-hidden="true">
        <CtIcon size={14} />
      </span>

      {/* Info */}
      <div className={styles.info}>
        <span className={styles.name} title={item.name}>{item.name}</span>
        <span className={styles.meta}>{cardCaption(item)}</span>
        {tags.length > 0 && (
          <span className={styles.skillTags}>
            {tags.slice(0, 3).map(t => (
              <span key={t.code} className={[styles.skillTag, t.matched ? styles.skillTagMatched : ''].filter(Boolean).join(' ')}>
                {t.label}
              </span>
            ))}
            {tags.length > 3 && (
              <span className={styles.skillTag} title={tags.slice(3).map(t => t.label).join(', ')}>
                {lbl.libraryCard.moreSkills.replace('{count}', String(tags.length - 3))}
              </span>
            )}
          </span>
        )}
      </div>

      {/* Already-added badge */}
      {isAdded && (
        <span className={styles.addedBadge} aria-label={lbl.libraryCard.alreadyAddedAriaLabel} title={lbl.libraryCard.alreadyAddedTitle}>
          <Check size={12} />
        </span>
      )}

      {/* Add button — hidden when already added, or when not in an editable
          (author) session; disabled for non-Draft content. When isDraft but no
          unit is selected, keep the button clickable so the parent can fire a
          helpful "select a unit first" toast. */}
      {!isAdded && isDraggable && (
        <button
          type="button"
          className={[styles.addBtn, !canAdd && isDraft ? styles.addBtnMuted : ''].join(' ')}
          onClick={(e) => { e.stopPropagation(); onAdd(item); }}
          disabled={!isDraft}
          aria-disabled={!canAdd}
          aria-label={lbl.libraryCard.addItemAriaLabel.replace('{name}', item.name)}
          title={isDraft ? (isUnitSelected ? lbl.libraryCard.addToUnitTitle : lbl.libraryCard.selectUnitToAddTitle) : lbl.libraryCard.draftOnlyTitle}
        >
          <Plus size={14} />
        </button>
      )}
    </div>
  );
};
