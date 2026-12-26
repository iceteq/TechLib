import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link2, X } from 'lucide-react';
import type { NoteType, NoteWithUrls } from '../../lib/types';
import { noteTypePathLabel } from '../../lib/noteTypes';
import { normalizePartNumber } from '../../lib/partNumber';
import { SignedImage } from '../images/SignedImage';
import styles from './RelatedPickerDialog.module.css';

interface RelatedPickerDialogProps {
  kind: 'similar' | 'usedWith';
  notes: NoteWithUrls[];
  noteTypes: NoteType[];
  excludeIds: ReadonlySet<string>;
  currentNote: NoteWithUrls;
  onPick: (noteId: string) => void | Promise<void>;
  onClose: () => void;
}

function noteTitle(note: NoteWithUrls): string {
  return note.title.trim() || 'No part number';
}

function NoteThumb({
  note,
  large = false,
}: {
  note: NoteWithUrls;
  large?: boolean;
}) {
  const image = note.images[0];
  return (
    <span className={large ? styles.previewPhoto : styles.thumb} aria-hidden>
      {image ? (
        <SignedImage
          imageId={image.id}
          src={large ? image.url || image.thumbUrl : image.thumbUrl || image.url}
          alt=""
          draggable={false}
        />
      ) : (
        <span className={styles.noPhoto}>No photo</span>
      )}
    </span>
  );
}

export function RelatedPickerDialog({
  kind,
  notes,
  noteTypes,
  excludeIds,
  currentNote,
  onPick,
  onClose,
}: RelatedPickerDialogProps) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suggestions = useMemo(() => {
    const q = normalizePartNumber(query);
    const available = notes.filter(
      (note) =>
        note.deletedAt == null && !note.archived && !excludeIds.has(note.id),
    );
    const ranked = q
      ? available.filter((note) => normalizePartNumber(note.title).includes(q))
      : available;
    return ranked
      .sort((a, b) => {
        const aTitle = normalizePartNumber(a.title);
        const bTitle = normalizePartNumber(b.title);
        if (q) {
          const aStarts = aTitle.startsWith(q) ? 0 : 1;
          const bStarts = bTitle.startsWith(q) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
        }
        return (a.title || '').localeCompare(b.title || '', undefined, {
          sensitivity: 'base',
        });
      })
      .slice(0, 40);
  }, [notes, query, excludeIds]);

  const selected =
    suggestions.find((note) => note.id === selectedId) ?? suggestions[0] ?? null;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
    if (!selected && selectedId) setSelectedId(null);
  }, [selected, selectedId]);

  const heading = kind === 'similar' ? 'Add similar part' : 'Add used with';
  const confirmLabel = kind === 'similar' ? 'Add similar' : 'Add used with';
  const currentTitle = noteTitle(currentNote);
  const selectedTitle = selected ? noteTitle(selected) : null;
  const selectedType = selected
    ? noteTypePathLabel(noteTypes, selected.categoryId)
    : null;

  async function confirm() {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onPick(selected.id);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not add that part',
      );
    } finally {
      setBusy(false);
    }
  }

  function moveSelection(delta: number) {
    if (suggestions.length === 0) return;
    const index = Math.max(
      0,
      suggestions.findIndex((note) => note.id === selected?.id),
    );
    const next = suggestions[(index + delta + suggestions.length) % suggestions.length];
    if (next) setSelectedId(next.id);
  }

  return createPortal(
    <div
      className={styles.backdrop}
      role="presentation"
      data-related-picker=""
      onClick={onClose}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            moveSelection(1);
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            moveSelection(-1);
          } else if (event.key === 'Enter' && event.target === inputRef.current) {
            event.preventDefault();
            void confirm();
          }
        }}
      >
        <header className={styles.header}>
          <div>
            <h2 id={titleId} className={styles.title}>
              {heading}
            </h2>
            <p className={styles.sub}>
              Compare the photo, then add the part to {currentTitle}.
            </p>
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </header>

        <div className={styles.current}>
          <NoteThumb note={currentNote} />
          <span>
            <span className={styles.currentLabel}>This note</span>
            <span className={styles.currentTitle}>{currentTitle}</span>
          </span>
        </div>

        <label className={styles.search}>
          <Link2 size={16} aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedId(null);
              setError(null);
            }}
            placeholder="Search part numbers"
            aria-label="Search part numbers"
            autoComplete="off"
          />
        </label>

        <div className={styles.body}>
          <ul className={styles.list} role="listbox" aria-label="Matching notes">
            {suggestions.length === 0 ? (
              <li className={styles.empty}>No matching notes</li>
            ) : (
              suggestions.map((note) => {
                const title = noteTitle(note);
                const typeLabel = noteTypePathLabel(noteTypes, note.categoryId);
                const active = selected?.id === note.id;
                return (
                  <li key={note.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`${styles.option}${active ? ` ${styles.optionActive}` : ''}`}
                      onClick={() => setSelectedId(note.id)}
                    >
                      <NoteThumb note={note} />
                      <span className={styles.optionMeta}>
                        <span className={styles.optionTitle}>{title}</span>
                        {typeLabel ? (
                          <span className={styles.optionType}>{typeLabel}</span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>

          <div className={styles.preview}>
            {selected ? (
              <>
                <NoteThumb note={selected} large />
                <p className={styles.previewTitle}>{selectedTitle}</p>
                {selectedType ? (
                  <p className={styles.previewType}>{selectedType}</p>
                ) : null}
              </>
            ) : (
              <p className={styles.empty}>Select a note to preview it</p>
            )}
          </div>
        </div>

        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}

        <footer className={styles.footer}>
          <button type="button" className={styles.cancel} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.confirm}
            disabled={!selected || busy}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
