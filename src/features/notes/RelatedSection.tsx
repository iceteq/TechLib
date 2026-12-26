import { useState, type ReactNode, type Ref } from 'react';
import { Plus, X } from 'lucide-react';
import type { NoteType, NoteWithUrls } from '../../lib/types';
import { noteTypePathLabel } from '../../lib/noteTypes';
import { SignedImage } from '../images/SignedImage';
import styles from './RelatedSection.module.css';

export type RelatedNoteEntry = {
  note: NoteWithUrls;
  /** Same part number — not an explicit link; cannot unlink. */
  auto: boolean;
};

interface RelatedSectionProps {
  samePartNotes: NoteWithUrls[];
  usedWithNotes: NoteWithUrls[];
  noteTypes: NoteType[];
  readOnly?: boolean;
  onOpen: (noteId: string) => void;
  onRemove?: (noteId: string) => Promise<void>;
  onShowAllRelated?: () => void;
  onShowAllUsedWith?: () => void;
  usedWithPicker?: ReactNode;
  sectionRef?: Ref<HTMLDivElement>;
  /** Brief pulse when jumped to from the part-number notice. */
  highlighted?: boolean;
}

export function RelatedSection({
  samePartNotes,
  usedWithNotes,
  noteTypes,
  readOnly = false,
  onOpen,
  onRemove,
  onShowAllRelated,
  onShowAllUsedWith,
  usedWithPicker,
  sectionRef,
  highlighted = false,
}: RelatedSectionProps) {
  const [addingUsedWith, setAddingUsedWith] = useState(false);
  const canAddUsedWith = Boolean(usedWithPicker) && !readOnly;
  const showUsedWith = usedWithNotes.length > 0 || canAddUsedWith;
  if (samePartNotes.length === 0 && !showUsedWith) return null;

  const rowNotes = [...samePartNotes, ...usedWithNotes];
  const usedWithIds = new Set(usedWithNotes.map((note) => note.id));

  return (
    <div
      ref={sectionRef}
      className={`${styles.section}${highlighted ? ` ${styles.highlighted}` : ''}`}
    >
      <div className={styles.header}>
        <p className={styles.label}>Related</p>
        {onShowAllRelated && samePartNotes.length > 0 && (
          <button type="button" className={styles.showAll} onClick={onShowAllRelated}>
            Show all on wall
          </button>
        )}
        {onShowAllUsedWith && usedWithNotes.length > 0 && (
          <button type="button" className={styles.showAll} onClick={onShowAllUsedWith}>
            Show used with on wall
          </button>
        )}
        {canAddUsedWith && (
          <button
            type="button"
            className={styles.addUsedWith}
            onClick={() => setAddingUsedWith((open) => !open)}
            aria-expanded={addingUsedWith}
          >
            <Plus size={14} />
            Add used with
          </button>
        )}
      </div>
      {rowNotes.length > 0 && (
        <ul className={styles.list}>
          {rowNotes.map((note) => {
            const typeLabel = noteTypePathLabel(noteTypes, note.categoryId);
            const thumb = note.images[0];
            const title = note.title.trim() || 'No part number';
            const canUnlink = usedWithIds.has(note.id);
            return (
              <li key={note.id} className={styles.item}>
                <button
                  type="button"
                  className={styles.open}
                  onClick={() => onOpen(note.id)}
                  title={title}
                >
                  <span className={styles.thumb} aria-hidden>
                    {thumb ? (
                      <SignedImage
                        imageId={thumb.id}
                        src={thumb.thumbUrl || thumb.url}
                        alt=""
                        draggable={false}
                      />
                    ) : null}
                  </span>
                  <span className={styles.meta}>
                    <span className={styles.title}>{title}</span>
                    <span className={styles.type}>
                      {canUnlink ? 'Used with' : 'Same part number'}
                      {typeLabel ? ` · ${typeLabel}` : ''}
                    </span>
                  </span>
                </button>
                {!readOnly && canUnlink && onRemove && (
                  <button
                    type="button"
                    className={styles.unlink}
                    aria-label={`Unlink ${title}`}
                    onClick={() => void onRemove(note.id)}
                  >
                    <X size={14} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canAddUsedWith && addingUsedWith ? usedWithPicker : null}
    </div>
  );
}
