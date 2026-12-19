import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  applyPasteToUpdateInfoGrid,
  buildUpdateInfoPatches,
  commonFieldValue,
  formatUpdateInfoPreview,
  previewUpdateInfoPatches,
  rowsFromNotes,
  type UpdateInfoField,
  type UpdateInfoFieldOptions,
  type UpdateInfoNotePatch,
  type UpdateInfoRow,
} from '../../lib/bulkUpdateInfo';
import type { NoteWithUrls } from '../../lib/types';
import styles from './BulkUpdateInfoDialog.module.css';

const PREVIEW_STEP = 12;

const COLUMNS = [
  { key: 'partNumber', label: 'Part number', col: 0 as const },
  { key: 'description', label: 'Description', col: 1 as const },
  { key: 'specialCase', label: 'Special note', col: 2 as const },
] as const;

interface BulkUpdateInfoDialogProps {
  notes: NoteWithUrls[];
  onClose: () => void;
  onApply: (patches: UpdateInfoNotePatch[]) => Promise<void>;
}

function hasStructuredPaste(text: string): boolean {
  return /[\t\r\n]/.test(text);
}

function fieldOptions(
  sameForAll: boolean,
  sharedDirty: boolean,
  sharedValue: string,
  onlyFillBlanks: boolean,
): UpdateInfoFieldOptions {
  return { sameForAll, sharedDirty, sharedValue, onlyFillBlanks };
}

export function BulkUpdateInfoDialog({
  notes,
  onClose,
  onApply,
}: BulkUpdateInfoDialogProps) {
  const titleId = useId();
  const [rows, setRows] = useState<UpdateInfoRow[]>(() => rowsFromNotes(notes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pasteWarning, setPasteWarning] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(PREVIEW_STEP);

  const [sameDescription, setSameDescription] = useState(false);
  const [sameSpecial, setSameSpecial] = useState(false);
  const [onlyFillDescription, setOnlyFillDescription] = useState(false);
  const [onlyFillSpecial, setOnlyFillSpecial] = useState(false);

  const [sharedDescription, setSharedDescription] = useState('');
  const [sharedSpecial, setSharedSpecial] = useState('');
  const [sharedDescriptionDirty, setSharedDescriptionDirty] = useState(false);
  const [sharedSpecialDirty, setSharedSpecialDirty] = useState(false);

  const [focusTarget, setFocusTarget] = useState<{
    row: number;
    col: number;
  } | null>(null);

  const overlayRef = useRef<HTMLDivElement>(null);
  const cellRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const descriptionOpts = fieldOptions(
    sameDescription,
    sharedDescriptionDirty,
    sharedDescription,
    onlyFillDescription,
  );
  const specialOpts = fieldOptions(
    sameSpecial,
    sharedSpecialDirty,
    sharedSpecial,
    onlyFillSpecial,
  );

  const patches = useMemo(
    () => buildUpdateInfoPatches(rows, descriptionOpts, specialOpts),
    [rows, descriptionOpts, specialOpts],
  );
  const preview = useMemo(
    () => previewUpdateInfoPatches(rows, descriptionOpts, specialOpts),
    [rows, descriptionOpts, specialOpts],
  );
  const previewLabel = formatUpdateInfoPreview(preview);
  const canApply = patches.length > 0 && !busy && rows.length > 0;
  const hiddenCount = Math.max(0, rows.length - visibleLimit);
  const visibleRows = rows.slice(0, visibleLimit);

  const descriptionDifferHint =
    sameDescription &&
    !sharedDescriptionDirty &&
    sharedDescription === '' &&
    commonFieldValue(rows, 'description') === null;
  const specialDifferHint =
    sameSpecial &&
    !sharedSpecialDirty &&
    sharedSpecial === '' &&
    commonFieldValue(rows, 'specialCase') === null;

  function cellKey(noteId: string, col: number): string {
    return `${noteId}:${col}`;
  }

  function setCellRef(
    noteId: string,
    col: number,
    el: HTMLInputElement | null,
  ) {
    const key = cellKey(noteId, col);
    if (el) cellRefs.current.set(key, el);
    else cellRefs.current.delete(key);
  }

  function queueFocus(row: number, col: number) {
    setFocusTarget({ row, col });
  }

  useLayoutEffect(() => {
    if (!focusTarget) return;
    const list = rowsRef.current;
    if (list.length === 0) {
      setFocusTarget(null);
      return;
    }
    const row = Math.max(0, Math.min(focusTarget.row, list.length - 1));
    const col = Math.max(1, Math.min(focusTarget.col, 2));
    if (row >= visibleLimit) {
      setVisibleLimit((limit) =>
        Math.min(list.length, Math.max(limit + PREVIEW_STEP, row + 1)),
      );
      return;
    }
    const model = list[row];
    if (!model) return;
    const el = cellRefs.current.get(cellKey(model.noteId, col));
    if (!el || el.disabled) {
      setFocusTarget(null);
      return;
    }
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
    setFocusTarget(null);
  }, [focusTarget, rows, visibleLimit]);

  useEffect(() => {
    const overlay = overlayRef.current;
    const vv = window.visualViewport;
    if (!overlay || !vv) return;

    const sync = () => {
      overlay.style.setProperty('--vv-offset-top', `${vv.offsetTop}px`);
      overlay.style.setProperty('--vv-height', `${vv.height}px`);
    };

    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      overlay.style.removeProperty('--vv-offset-top');
      overlay.style.removeProperty('--vv-height');
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  function displayValue(row: UpdateInfoRow, field: UpdateInfoField): string {
    if (field === 'description') {
      if (sameDescription) {
        if (sharedDescriptionDirty || sharedDescription !== '') {
          if (onlyFillDescription && row.originalDescription.trim()) {
            return row.originalDescription;
          }
          return sharedDescription;
        }
        return row.description;
      }
      return row.description;
    }
    if (sameSpecial) {
      if (sharedSpecialDirty || sharedSpecial !== '') {
        if (onlyFillSpecial && row.originalSpecialCase.trim()) {
          return row.originalSpecialCase;
        }
        return sharedSpecial;
      }
      return row.specialCase;
    }
    return row.specialCase;
  }

  function isFieldLocked(row: UpdateInfoRow, field: UpdateInfoField): boolean {
    if (field === 'description') {
      if (sameDescription) return true;
      if (onlyFillDescription && row.originalDescription.trim()) return true;
      return false;
    }
    if (sameSpecial) return true;
    if (onlyFillSpecial && row.originalSpecialCase.trim()) return true;
    return false;
  }

  function isDirty(row: UpdateInfoRow, field: UpdateInfoField): boolean {
    const displayed = displayValue(row, field);
    const original =
      field === 'description'
        ? row.originalDescription
        : row.originalSpecialCase;
    return displayed.trim() !== original.trim();
  }

  function updateRowField(
    rowIndex: number,
    field: UpdateInfoField,
    value: string,
  ) {
    setRows((current) =>
      current.map((row, index) => {
        if (index !== rowIndex) return row;
        if (field === 'description') {
          if (onlyFillDescription && row.originalDescription.trim()) return row;
          return { ...row, description: value };
        }
        if (onlyFillSpecial && row.originalSpecialCase.trim()) return row;
        return { ...row, specialCase: value };
      }),
    );
    setError(null);
    setPasteWarning(null);
  }

  function enableSameForAll(field: UpdateInfoField, enabled: boolean) {
    if (field === 'description') {
      setSameDescription(enabled);
      if (enabled) {
        const common = commonFieldValue(rows, 'description');
        setSharedDescription(common ?? '');
        setSharedDescriptionDirty(false);
      }
      return;
    }
    setSameSpecial(enabled);
    if (enabled) {
      const common = commonFieldValue(rows, 'specialCase');
      setSharedSpecial(common ?? '');
      setSharedSpecialDirty(false);
    }
  }

  function setShared(field: UpdateInfoField, value: string) {
    if (field === 'description') {
      setSharedDescription(value);
      setSharedDescriptionDirty(true);
      setRows((current) =>
        current.map((row) => {
          if (onlyFillDescription && row.originalDescription.trim()) return row;
          return { ...row, description: value };
        }),
      );
    } else {
      setSharedSpecial(value);
      setSharedSpecialDirty(true);
      setRows((current) =>
        current.map((row) => {
          if (onlyFillSpecial && row.originalSpecialCase.trim()) return row;
          return { ...row, specialCase: value };
        }),
      );
    }
    setError(null);
    setPasteWarning(null);
  }

  function clearShared(field: UpdateInfoField) {
    setShared(field, '');
  }

  function removeRow(rowIndex: number) {
    setRows((current) => current.filter((_, index) => index !== rowIndex));
    setError(null);
    setPasteWarning(null);
    if (rowIndex > 0) queueFocus(rowIndex - 1, 1);
  }

  function moveFocus(row: number, col: number) {
    if (col < 1 || col > 2 || row < 0 || row >= rowsRef.current.length) return;
    if (row >= visibleLimit) {
      setVisibleLimit((limit) =>
        Math.min(
          rowsRef.current.length,
          Math.max(limit + PREVIEW_STEP, row + 1),
        ),
      );
    }
    queueFocus(row, col);
  }

  function handleCellKeyDown(
    e: ReactKeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    col: number,
  ) {
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        if (col > 1) moveFocus(rowIndex, col - 1);
        else if (rowIndex > 0) moveFocus(rowIndex - 1, 2);
      } else if (col < 2) {
        moveFocus(rowIndex, col + 1);
      } else if (rowIndex < rows.length - 1) {
        moveFocus(rowIndex + 1, 1);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (rowIndex > 0) moveFocus(rowIndex - 1, col);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (rowIndex < rows.length - 1) moveFocus(rowIndex + 1, col);
      return;
    }

    if (e.key === 'ArrowLeft') {
      const input = e.currentTarget;
      if (input.selectionStart === 0 && input.selectionEnd === 0 && col > 1) {
        e.preventDefault();
        moveFocus(rowIndex, col - 1);
      }
      return;
    }

    if (e.key === 'ArrowRight') {
      const input = e.currentTarget;
      const atEnd =
        input.selectionStart === input.value.length &&
        input.selectionEnd === input.value.length;
      if (!atEnd) return;
      e.preventDefault();
      if (col < 2) moveFocus(rowIndex, col + 1);
      else if (rowIndex < rows.length - 1) moveFocus(rowIndex + 1, 1);
    }
  }

  function handlePaste(
    e: ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    col: number,
  ) {
    const text = e.clipboardData.getData('text/plain');
    if (!hasStructuredPaste(text)) return;

    e.preventDefault();
    const result = applyPasteToUpdateInfoGrid(rows, rowIndex, col, text, {
      onlyFillBlanksDescription: onlyFillDescription,
      onlyFillBlanksSpecialCase: onlyFillSpecial,
    });
    setRows(result.rows);
    if (result.unmatchedPartNumbers.length > 0) {
      const sample = result.unmatchedPartNumbers.slice(0, 3).join(', ');
      const more =
        result.unmatchedPartNumbers.length > 3
          ? ` (+${result.unmatchedPartNumbers.length - 3} more)`
          : '';
      setPasteWarning(
        `${result.unmatchedPartNumbers.length} part${
          result.unmatchedPartNumbers.length === 1 ? '' : 's'
        } in paste not in this list: ${sample}${more}`,
      );
    } else if (result.matchedCount > 0) {
      setPasteWarning(null);
    } else {
      setPasteWarning(null);
    }
    // Pasting individual values turns off "same for all" so rows can diverge.
    if (sameDescription) setSameDescription(false);
    if (sameSpecial) setSameSpecial(false);
    setSharedDescriptionDirty(false);
    setSharedSpecialDirty(false);
    setError(null);
    queueFocus(rowIndex, Math.max(1, col));
  }

  async function handleApply() {
    if (!canApply) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    setBusy(true);
    setError(null);
    try {
      await onApply(patches);
      onClose();
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Could not update notes. Please try again.';
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <div
      ref={overlayRef}
      className={styles.overlay}
      role="presentation"
      onClick={() => {
        if (!busy) onClose();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className={styles.header}>
          <div>
            <h2 id={titleId} className={styles.title}>
              Update info
            </h2>
            <p className={styles.subtitle}>
              Edit description and special note for {rows.length} selected note
              {rows.length === 1 ? '' : 's'}. Part numbers stay locked. Paste
              from Excel matches by part number.
            </p>
          </div>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.fieldOptions} aria-label="Column options">
            <div className={styles.fieldOptionCol} aria-hidden />
            <div className={styles.fieldOptionCol}>
              <div className={styles.checks}>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={sameDescription}
                    disabled={busy || rows.length === 0}
                    onChange={(e) =>
                      enableSameForAll('description', e.target.checked)
                    }
                  />
                  Same for all
                </label>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={onlyFillDescription}
                    disabled={busy || rows.length === 0}
                    onChange={(e) => setOnlyFillDescription(e.target.checked)}
                  />
                  Only fill empties
                </label>
              </div>
              {sameDescription && (
                <>
                  <div className={styles.sharedRow}>
                    <input
                      className={styles.sharedInput}
                      type="text"
                      value={sharedDescription}
                      disabled={busy}
                      placeholder={
                        descriptionDifferHint
                          ? 'Notes differ — type to set all'
                          : 'Description for all'
                      }
                      aria-label="Shared description"
                      onChange={(e) =>
                        setShared('description', e.target.value)
                      }
                    />
                    <button
                      type="button"
                      className={styles.clearBtn}
                      disabled={busy}
                      onClick={() => clearShared('description')}
                    >
                      Clear
                    </button>
                  </div>
                  {descriptionDifferHint && (
                    <p className={styles.hint}>
                      Notes have different text. Leave blank to keep each as-is.
                    </p>
                  )}
                </>
              )}
            </div>
            <div className={styles.fieldOptionCol}>
              <div className={styles.checks}>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={sameSpecial}
                    disabled={busy || rows.length === 0}
                    onChange={(e) =>
                      enableSameForAll('specialCase', e.target.checked)
                    }
                  />
                  Same for all
                </label>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={onlyFillSpecial}
                    disabled={busy || rows.length === 0}
                    onChange={(e) => setOnlyFillSpecial(e.target.checked)}
                  />
                  Only fill empties
                </label>
              </div>
              {sameSpecial && (
                <>
                  <div className={styles.sharedRow}>
                    <input
                      className={styles.sharedInput}
                      type="text"
                      value={sharedSpecial}
                      disabled={busy}
                      placeholder={
                        specialDifferHint
                          ? 'Notes differ — type to set all'
                          : 'Special note for all'
                      }
                      aria-label="Shared special note"
                      onChange={(e) =>
                        setShared('specialCase', e.target.value)
                      }
                    />
                    <button
                      type="button"
                      className={styles.clearBtn}
                      disabled={busy}
                      onClick={() => clearShared('specialCase')}
                    >
                      Clear
                    </button>
                  </div>
                  {specialDifferHint && (
                    <p className={styles.hint}>
                      Notes have different text. Leave blank to keep each as-is.
                    </p>
                  )}
                </>
              )}
            </div>
            <span className={styles.headerSpacer} aria-hidden />
          </div>

          <div
            className={styles.grid}
            role="grid"
            aria-label="Notes to update"
            aria-colcount={3}
            aria-rowcount={rows.length}
          >
            <div className={styles.headerRow} role="row">
              {COLUMNS.map((column) => (
                <div
                  key={column.key}
                  className={styles.columnHeader}
                  role="columnheader"
                >
                  {column.label}
                </div>
              ))}
              <span className={styles.headerSpacer} aria-hidden />
            </div>

            {visibleRows.map((row, rowIndex) => (
              <div key={row.noteId} className={styles.row} role="row">
                <input
                  className={styles.partCell}
                  role="gridcell"
                  type="text"
                  value={row.partNumber}
                  title={row.partNumber || undefined}
                  readOnly
                  tabIndex={-1}
                  aria-label={`Part number, row ${rowIndex + 1}`}
                />
                <input
                  ref={(el) => setCellRef(row.noteId, 1, el)}
                  className={`${styles.cell}${
                    isDirty(row, 'description') ? ` ${styles.cellDirty}` : ''
                  }`}
                  role="gridcell"
                  type="text"
                  value={displayValue(row, 'description')}
                  title={displayValue(row, 'description') || undefined}
                  disabled={busy || isFieldLocked(row, 'description')}
                  spellCheck={false}
                  aria-label={`Description, row ${rowIndex + 1}`}
                  onChange={(e) =>
                    updateRowField(rowIndex, 'description', e.target.value)
                  }
                  onPaste={(e) => handlePaste(e, rowIndex, 1)}
                  onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 1)}
                />
                <input
                  ref={(el) => setCellRef(row.noteId, 2, el)}
                  className={`${styles.cell}${
                    isDirty(row, 'specialCase') ? ` ${styles.cellDirty}` : ''
                  }`}
                  role="gridcell"
                  type="text"
                  value={displayValue(row, 'specialCase')}
                  title={displayValue(row, 'specialCase') || undefined}
                  disabled={busy || isFieldLocked(row, 'specialCase')}
                  spellCheck={false}
                  aria-label={`Special note, row ${rowIndex + 1}`}
                  onChange={(e) =>
                    updateRowField(rowIndex, 'specialCase', e.target.value)
                  }
                  onPaste={(e) => handlePaste(e, rowIndex, 2)}
                  onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 2)}
                />
                <button
                  type="button"
                  className={styles.removeBtn}
                  onClick={() => removeRow(rowIndex)}
                  disabled={busy || rows.length <= 1}
                  aria-label={`Skip note ${row.partNumber || rowIndex + 1}`}
                  title="Skip this note"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>

          {hiddenCount > 0 && (
            <div className={styles.gridActions}>
              <button
                type="button"
                className={styles.moreBtn}
                onClick={() =>
                  setVisibleLimit((limit) =>
                    Math.min(rows.length, limit + PREVIEW_STEP),
                  )
                }
                disabled={busy}
              >
                +{Math.min(PREVIEW_STEP, hiddenCount)} more row
                {Math.min(PREVIEW_STEP, hiddenCount) === 1 ? '' : 's'}
              </button>
            </div>
          )}

          {pasteWarning && (
            <p className={styles.pasteNote} role="status">
              {pasteWarning}
            </p>
          )}
        </div>

        <div className={styles.footer}>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <p className={styles.meta}>
            {rows.length === 0
              ? 'No notes left to update'
              : `${previewLabel} · ${preview.notesTouched} note${
                  preview.notesTouched === 1 ? '' : 's'
                } will change`}
          </p>

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.cancel}
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.applyBtn}
              onClick={() => void handleApply()}
              disabled={!canApply}
            >
              {busy
                ? 'Updating…'
                : preview.notesTouched > 0
                  ? `Update ${preview.notesTouched}`
                  : 'Update'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}
