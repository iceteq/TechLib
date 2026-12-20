import type { ReactNode, Ref } from 'react';
import { X } from 'lucide-react';
import type { NoteType, NoteWithUrls } from '../../lib/types';
import { noteTypePathLabel } from '../../lib/noteTypes';
import { SignedImage } from '../images/SignedImage';
import styles from './RelatedSection.module.css';

export type RelatedNoteEntry = {
  note: NoteWithUrls;
  /** Same part number — not an explicit link; cannot unlink. */
  auto: boolean;
};

interface RelatedThumbListProps {
  notes: NoteWithUrls[];
  noteTypes: NoteType[];
  readOnly?: boolean;
  onOpen: (noteId: string) => void;
  onRemove?: (noteId: string) => Promise<void>;
  canUnlink?: boolean;
}

function RelatedThumbList({
  notes,
  noteTypes,
  readOnly = false,
  onOpen,
  onRemove,
  canUnlink = false,
}: RelatedThumbListProps) {
  if (notes.length === 0) return null;
  return (
    <ul className={styles.list}>
      {notes.map((note) => {
        const typeLabel = noteTypePathLabel(noteTypes, note.categoryId);
        const thumb = note.images[0];
        const title = note.title.trim() || 'No part number';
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
                {typeLabel ? (
                  <span className={styles.type}>{typeLabel}</span>
                ) : null}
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
  );
}

interface RelatedGroupProps {
  label: string;
  notes: NoteWithUrls[];
  noteTypes: NoteType[];
  readOnly?: boolean;
  onOpen: (noteId: string) => void;
  onRemove?: (noteId: string) => Promise<void>;
  onShowAll?: () => void;
  canUnlink?: boolean;
  children?: ReactNode;
  sectionRef?: Ref<HTMLDivElement>;
  highlighted?: boolean;
}

function RelatedGroup({
  label,
  notes,
  noteTypes,
  readOnly = false,
  onOpen,
  onRemove,
  onShowAll,
  canUnlink = false,
  children,
  sectionRef,
  highlighted = false,
}: RelatedGroupProps) {
  if (notes.length === 0 && !children) return null;

  return (
    <div
      ref={sectionRef}
      className={`${styles.section}${highlighted ? ` ${styles.highlighted}` : ''}`}
      data-highlighted={highlighted ? 'true' : undefined}
      style={
        highlighted
          ? {
              border: '2px solid var(--accent)',
              background: 'var(--accent-soft, rgba(26, 115, 232, 0.14))',
              padding: '0.5rem 0.6rem 0.6rem',
              marginLeft: '-0.6rem',
              marginRight: '-0.6rem',
              borderRadius: 12,
            }
          : undefined
      }
    >
      <div className={styles.header}>
        <p className={styles.label}>{label}</p>
        {onShowAll && notes.length > 0 && (
          <button type="button" className={styles.showAll} onClick={onShowAll}>
            Show all on wall
          </button>
        )}
      </div>
      <RelatedThumbList
        notes={notes}
        noteTypes={noteTypes}
        readOnly={readOnly}
        onOpen={onOpen}
        onRemove={onRemove}
        canUnlink={canUnlink}
      />
      {children}
    </div>
  );
}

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
  const showUsedWith = usedWithNotes.length > 0 || Boolean(usedWithPicker);
  if (samePartNotes.length === 0 && !showUsedWith) return null;

  return (
    <div className={styles.stack}>
      <RelatedGroup
        label="Same part number"
        notes={samePartNotes}
        noteTypes={noteTypes}
        readOnly={readOnly}
        onOpen={onOpen}
        onShowAll={onShowAllRelated}
        sectionRef={sectionRef}
        highlighted={highlighted}
      />
      {showUsedWith && (
        <RelatedGroup
          label="Used with"
          notes={usedWithNotes}
          noteTypes={noteTypes}
          readOnly={readOnly}
          onOpen={onOpen}
          onRemove={onRemove}
          onShowAll={onShowAllUsedWith}
          canUnlink
        >
          {usedWithPicker}
        </RelatedGroup>
      )}
    </div>
  );
}
