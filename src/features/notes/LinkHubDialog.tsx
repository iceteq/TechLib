import { useId } from 'react';
import { X } from 'lucide-react';
import type { NoteWithUrls } from '../../lib/types';
import styles from './LinkHubDialog.module.css';

interface LinkHubDialogProps {
  notes: NoteWithUrls[];
  onPick: (hubId: string) => void;
  onClose: () => void;
}

export function LinkHubDialog({ notes, onPick, onClose }: LinkHubDialogProps) {
  const titleId = useId();

  return (
    <div className={styles.backdrop} role="presentation" onClick={onClose}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div>
            <h2 id={titleId} className={styles.title}>
              Which part is the hub?
            </h2>
            <p className={styles.sub}>
              The hub is linked to every other selected note. Those other notes
              stay unlinked from each other.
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
        <ul className={styles.list}>
          {notes.map((note) => {
            const title = note.title.trim() || 'No part number';
            return (
              <li key={note.id}>
                <button
                  type="button"
                  className={styles.choice}
                  onClick={() => onPick(note.id)}
                >
                  {title}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
