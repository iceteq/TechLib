import { useMemo, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import type { NoteType, NoteWithUrls } from '../../lib/types';
import { noteTypePathLabel } from '../../lib/noteTypes';
import { normalizePartNumber } from '../../lib/partNumber';
import styles from './UsedWithPicker.module.css';

interface UsedWithPickerProps {
  notes: NoteWithUrls[];
  noteTypes: NoteType[];
  excludeIds: ReadonlySet<string>;
  onPick: (noteId: string) => void | Promise<void>;
  ariaLabel?: string;
}

export function UsedWithPicker({
  notes,
  noteTypes,
  excludeIds,
  onPick,
  ariaLabel = 'Add used with part',
}: UsedWithPickerProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const blurTimerRef = useRef<number | null>(null);
  const pickingRef = useRef(false);

  const suggestions = useMemo(() => {
    const q = normalizePartNumber(query);
    const available = notes.filter(
      (n) => n.deletedAt == null && !n.archived && !excludeIds.has(n.id),
    );
    const ranked = q
      ? available.filter((n) => normalizePartNumber(n.title).includes(q))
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
      .slice(0, 8);
  }, [notes, query, excludeIds]);

  const showMenu = open && suggestions.length > 0;

  function cancelBlurClose() {
    if (blurTimerRef.current == null) return;
    window.clearTimeout(blurTimerRef.current);
    blurTimerRef.current = null;
  }

  function scheduleBlurClose() {
    cancelBlurClose();
    blurTimerRef.current = window.setTimeout(() => {
      blurTimerRef.current = null;
      const menu = menuRef.current;
      // A click on a suggestion blurs the input first. Keep the list mounted
      // while the pointer is still on it so the choice can finish.
      if (menu?.matches(':hover')) return;
      if (menu?.contains(document.activeElement)) return;
      setOpen(false);
    }, 120);
  }

  async function pick(noteId: string) {
    if (busy || pickingRef.current) return;
    pickingRef.current = true;
    setBusy(true);
    setError(null);
    cancelBlurClose();
    try {
      await onPick(noteId);
      setQuery('');
      setHighlight(0);
      setOpen(false);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not add that part',
      );
      setOpen(true);
      inputRef.current?.focus();
    } finally {
      pickingRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={`${styles.inputRow} ${open ? styles.inputRowFocus : ''}`}>
        <Link2 size={16} className={styles.inputIcon} />
        <input
          ref={inputRef}
          className={styles.input}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlight(0);
            setOpen(true);
            setError(null);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            scheduleBlurClose();
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              if (!showMenu) return;
              e.preventDefault();
              setHighlight((h) => (h + 1) % suggestions.length);
            } else if (e.key === 'ArrowUp') {
              if (!showMenu) return;
              e.preventDefault();
              setHighlight(
                (h) => (h - 1 + suggestions.length) % suggestions.length,
              );
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const note = suggestions[highlight];
              if (note) void pick(note.id);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancelBlurClose();
              setOpen(false);
              setQuery('');
            }
          }}
          placeholder="Add part number"
          aria-label={ariaLabel}
          aria-expanded={showMenu}
          aria-autocomplete="list"
          aria-invalid={error ? true : undefined}
          disabled={busy}
        />
      </div>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {showMenu && (
        <ul
          ref={menuRef}
          className={styles.menu}
          role="listbox"
          onPointerDown={() => {
            cancelBlurClose();
          }}
          onMouseLeave={() => {
            if (document.activeElement !== inputRef.current) setOpen(false);
          }}
        >
          {suggestions.map((note, index) => {
            const title = note.title.trim() || 'No part number';
            const typeLabel = noteTypePathLabel(noteTypes, note.categoryId);
            return (
              <li key={note.id}>
                <button
                  type="button"
                  className={`${styles.option} ${
                    highlight === index ? styles.optionActive : ''
                  }`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    // Keep focus in the search field so the list stays open
                    // until this suggestion is chosen.
                    e.preventDefault();
                    cancelBlurClose();
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => void pick(note.id)}
                >
                  <span className={styles.optionTitle}>{title}</span>
                  {typeLabel ? (
                    <span className={styles.optionType}>{typeLabel}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
