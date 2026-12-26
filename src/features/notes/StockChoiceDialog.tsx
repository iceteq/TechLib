import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from './StockChoiceDialog.module.css';

interface StockChoiceDialogProps {
  partNumber: string;
  customer: string;
  incident: string;
  installation: string;
  busy?: boolean;
  onIncident: () => void;
  onInstallation: () => void;
  onDismiss: () => void;
}

export function StockChoiceDialog({
  partNumber,
  customer,
  incident,
  installation,
  busy = false,
  onIncident,
  onInstallation,
  onDismiss,
}: StockChoiceDialogProps) {
  const customerLabel = customer.trim() || 'This part';

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || busy) return;
      event.preventDefault();
      onDismiss();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onDismiss]);

  return createPortal(
    <div
      className={styles.overlay}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onDismiss();
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-choice-title"
        aria-describedby="stock-choice-body"
      >
        <h2 id="stock-choice-title" className={styles.title}>
          Choose stock
        </h2>
        <p id="stock-choice-body" className={styles.body}>
          {customerLabel} part {partNumber} can belong to incident or
          installation.
        </p>
        <div className={styles.choices}>
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={onIncident}
          >
            Incident ({incident})
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={onInstallation}
          >
            Installation ({installation})
          </button>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.secondary}
            disabled={busy}
            onClick={onDismiss}
          >
            Keep current stock
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
