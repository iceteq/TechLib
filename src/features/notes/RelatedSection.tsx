import { useState, type ReactNode, type Ref } from 'react';
import { Plus, X } from 'lucide-react';
import type { NoteType, NoteWithUrls } from '../../lib/types';
import { noteTypePathLabel } from '../../lib/noteTypes';
import { SignedImage } from '../images/SignedImage';
import styles from './RelatedSection.module.css';

export type RelatedKind = 'samePart' | 'similar' | 'usedWith';

export type RelatedNoteEntry = {
  note: NoteWithUrls;
  kind: RelatedKind;
};

interface RelatedSectionProps {
  samePartNotes: NoteWithUrls[];
  similarNotes: NoteWithUrls[];
  usedWithNotes: NoteWithUrls[];
  noteTypes: NoteType[];
  readOnly?: boolean;
  onOpen: (noteId: string) => void;
  onRemove?: (noteId: string, kind: 'similar' | 'usedWith') => Promise<void>;
  onShowAllRelated?: () => void;
  onShowAllSimilar?: () => void;
  onShowAllUsedWith?: () => void;
  similarPicker?: ReactNode;
  usedWithPicker?: ReactNode;
  sectionRef?: Ref<HTMLDivElement>;
  /** Brief pulse when jumped to from the part-number notice. */
  highlighted?: boolean;
  /** Original note for this related set. Shown first when present. */
  originNote?: NoteWithUrls | null;
  currentNoteId?: string | null;
}

function kindLabel(kind: RelatedKind | 'origin'): string {
  if (kind === 'origin') return 'Opened note';
  if (kind === 'similar') return 'Similar';
  if (kind === 'usedWith') return 'Used with';
  return 'Same part number';
}

export function RelatedSection({
  samePartNotes,
  similarNotes,
  usedWithNotes,
  noteTypes,
  readOnly = false,
  onOpen,
  onRemove,
  onShowAllRelated,
  onShowAllSimilar,
  onShowAllUsedWith,
  similarPicker,
  usedWithPicker,
  sectionRef,
  highlighted = false,
  originNote = null,
  currentNoteId = null,
}: RelatedSectionProps) {
  const [adding, setAdding] = useState<'similar' | 'usedWith' | null>(null);
  const canAddSimilar = Boolean(similarPicker) && !readOnly;
  const canAddUsedWith = Boolean(usedWithPicker) && !readOnly;
  const showSimilar = similarNotes.length > 0 || canAddSimilar;
  const showUsedWith = usedWithNotes.length > 0 || canAddUsedWith;
  if (
    samePartNotes.length === 0 &&
    !showSimilar &&
    !showUsedWith &&
    originNote == null
  ) {
    return null;
  }

  const rowNotes: Array<{
    note: NoteWithUrls;
    kind: RelatedKind | 'origin';
  }> = [
    ...(originNote ? [{ note: originNote, kind: 'origin' as const }] : []),
    ...samePartNotes.map((note) => ({ note, kind: 'samePart' as const })),
    ...similarNotes.map((note) => ({ note, kind: 'similar' as const })),
    ...usedWithNotes.map((note) => ({ note, kind: 'usedWith' as const })),
  ];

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
        {onShowAllSimilar && similarNotes.length > 0 && (
          <button type="button" className={styles.showAll} onClick={onShowAllSimilar}>
            Show similar on wall
          </button>
        )}
        {onShowAllUsedWith && usedWithNotes.length > 0 && (
          <button type="button" className={styles.showAll} onClick={onShowAllUsedWith}>
            Show used with on wall
          </button>
        )}
        {(canAddSimilar || canAddUsedWith) && (
          <div className={styles.addActions}>
            {canAddSimilar && (
              <button
                type="button"
                className={styles.addUsedWith}
                onClick={() =>
                  setAdding((open) => (open === 'similar' ? null : 'similar'))
                }
                aria-expanded={adding === 'similar'}
              >
                <Plus size={14} />
                Add similar
              </button>
            )}
            {canAddUsedWith && (
              <button
                type="button"
                className={styles.addUsedWith}
                onClick={() =>
                  setAdding((open) => (open === 'usedWith' ? null : 'usedWith'))
                }
                aria-expanded={adding === 'usedWith'}
              >
                <Plus size={14} />
                Add used with
              </button>
            )}
          </div>
        )}
      </div>
      {rowNotes.length > 0 && (
        <ul className={styles.list}>
          {rowNotes.map(({ note, kind }) => {
            const typeLabel = noteTypePathLabel(noteTypes, note.categoryId);
            const thumb = note.images[0];
            const title = note.title.trim() || 'No part number';
            const canUnlink = kind === 'similar' || kind === 'usedWith';
            const current = currentNoteId === note.id;
            return (
              <li key={`${kind}:${note.id}`} className={styles.item}>
                <button
                  type="button"
                  className={`${styles.open}${current ? ` ${styles.openCurrent}` : ''}`}
                  onClick={() => onOpen(note.id)}
                  title={title}
                  aria-current={current ? 'true' : undefined}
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
                    <span className={styles.kind}>{kindLabel(kind)}</span>
                    <span className={styles.title}>
                      {title}
                      {typeLabel ? ` · ${typeLabel}` : ''}
                    </span>
                  </span>
                </button>
                {!readOnly && canUnlink && onRemove && (
                  <button
                    type="button"
                    className={styles.unlink}
                    aria-label={`Unlink ${title}`}
                    onClick={() => void onRemove(note.id, kind)}
                  >
                    <X size={14} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canAddSimilar && adding === 'similar' ? similarPicker : null}
      {canAddUsedWith && adding === 'usedWith' ? usedWithPicker : null}
    </div>
  );
}
