import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { SHOW_GUIDELINES } from '../../lib/config';
import { noteTypeById, noteTypePathLabel } from '../../lib/noteTypes';
import { formatLockHolderLabel } from '../../lib/noteEditLock';
import { useNoteEditLock } from '../../lib/useNoteEditLock';
import { isCloudConfigured } from '../../lib/supabaseClient';
import type {
  GuidelineLine,
  Label,
  NoteDisposition,
  NoteType,
  NoteWithUrls,
  StockLocation,
} from '../../lib/types';
import { DescriptionField } from '../labels/DescriptionField';
import { LabelChip } from '../labels/LabelChip';
import { GuidelineLinesList } from '../notes/GuidelineLinesList';
import {
  MetaAssignPopover,
  type MetaAssignField,
} from '../notes/MetaAssignPopover';
import { SignedImage } from './SignedImage';
import styles from './WallPhotoViewer.module.css';

export type WallPhotoSavePatch = {
  title?: string;
  description?: string;
  specialCase?: string;
  categoryId?: string | null;
  stockId?: string | null;
  labelIds?: string[];
  disposition?: NoteDisposition;
  guidelineLines?: GuidelineLine[];
};

interface WallPhotoViewerProps {
  note: NoteWithUrls;
  labels: Label[];
  noteTypes: NoteType[];
  stockLocations: StockLocation[];
  canEdit: boolean;
  onClose: () => void;
  onOpenNote: () => void;
  onSave: (patch: WallPhotoSavePatch) => Promise<void>;
  onCreateLabel: (name: string) => Promise<Label>;
  onPartNumberCopied?: (partNumber: string) => void;
}

export function WallPhotoViewer({
  note,
  labels,
  noteTypes,
  stockLocations,
  canEdit,
  onClose,
  onOpenNote,
  onSave,
  onCreateLabel,
  onPartNumberCopied,
}: WallPhotoViewerProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(note.title);
  const [description, setDescription] = useState(note.description);
  const [specialCase, setSpecialCase] = useState(note.specialCase ?? '');
  const [assignField, setAssignField] = useState<MetaAssignField | null>(null);
  const [copied, setCopied] = useState(false);

  const lock = useNoteEditLock(
    editing && canEdit ? note.id : null,
    Boolean(editing && canEdit && isCloudConfigured()),
  );
  const lockedByOther = lock.blockedByOther;
  const canMutateNow =
    canEdit && editing && !lockedByOther && !lock.checking;

  const images = note.images;
  const safeIndex = images.length === 0 ? 0 : Math.min(index, images.length - 1);
  const active = images[safeIndex] ?? null;
  const partNumber = note.title.trim();
  const noteType = noteTypeById(noteTypes, note.categoryId);
  const stock = stockLocations.find((item) => item.id === note.stockId);
  const noteLabels = labels.filter((label) => note.labelIds.includes(label.id));

  useEffect(() => {
    setIndex(0);
    setEditing(false);
    setAssignField(null);
    setTitle(note.title);
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
    // Reset the viewer only when a different note opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  useEffect(() => {
    if (editing) return;
    setTitle(note.title);
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
  }, [editing, note.title, note.description, note.specialCase]);

  useEffect(() => {
    if (index > images.length - 1) setIndex(Math.max(0, images.length - 1));
  }, [images.length, index]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (assignField) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (editing) {
          void finishEditing();
          return;
        }
        onClose();
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowRight' && images.length > 1) {
        event.preventDefault();
        setIndex((current) => (current + 1) % images.length);
      } else if (event.key === 'ArrowLeft' && images.length > 1) {
        event.preventDefault();
        setIndex((current) => (current - 1 + images.length) % images.length);
      }
    }

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  useLayoutEffect(() => {
    const el = overlayRef.current;
    const vv = window.visualViewport;
    if (!el || !vv) return;

    const sync = () => {
      el.style.setProperty('--vv-offset-top', `${vv.offsetTop}px`);
      el.style.setProperty('--vv-offset-left', `${vv.offsetLeft}px`);
      el.style.setProperty('--vv-width', `${vv.width}px`);
      el.style.setProperty('--vv-height', `${vv.height}px`);
    };

    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const savedTextRef = useRef({
    title: note.title,
    description: note.description,
    specialCase: note.specialCase ?? '',
  });

  useEffect(() => {
    savedTextRef.current = {
      title: note.title,
      description: note.description,
      specialCase: note.specialCase ?? '',
    };
  }, [note.id, note.title, note.description, note.specialCase]);

  async function persistText() {
    if (!canMutateNow) return;
    const saved = savedTextRef.current;
    const patch: WallPhotoSavePatch = {};
    if (title !== saved.title) patch.title = title;
    if (description !== saved.description) patch.description = description;
    if (specialCase !== saved.specialCase) patch.specialCase = specialCase;
    if (Object.keys(patch).length === 0) return;
    savedTextRef.current = {
      title: patch.title ?? saved.title,
      description: patch.description ?? saved.description,
      specialCase: patch.specialCase ?? saved.specialCase,
    };
    await onSave(patch);
  }

  async function finishEditing() {
    await persistText();
    setEditing(false);
    setAssignField(null);
  }

  async function copyPartNumber() {
    if (!partNumber || editing) return;
    try {
      await navigator.clipboard.writeText(partNumber);
      setCopied(true);
      onPartNumberCopied?.(partNumber);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Clipboard may be blocked.
    }
  }

  function step(delta: number) {
    if (images.length < 2) return;
    setIndex((current) => (current + delta + images.length) % images.length);
  }

  const holder =
    lockedByOther && lock.lock ? formatLockHolderLabel(lock.lock) : null;

  return createPortal(
    <div
      ref={overlayRef}
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={
        partNumber ? `Photo for ${partNumber}` : 'Photo for note without a part number'
      }
      onClick={() => {
        if (editing) return;
        onClose();
      }}
    >
      <div
        className={styles.panel}
        onClick={(event) => event.stopPropagation()}
      >
        <header className={styles.top}>
          <div className={styles.identity}>
            <p className={styles.kicker}>Part number</p>
            {editing ? (
              <input
                className={styles.partInput}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onBlur={() => void persistText()}
                aria-label="Part number"
                readOnly={!canMutateNow}
              />
            ) : (
              <button
                type="button"
                className={styles.partButton}
                onClick={() => void copyPartNumber()}
                disabled={!partNumber}
              >
                {partNumber || 'No part number'}
              </button>
            )}
            {copied && <span className={styles.copied}>Copied</span>}
          </div>
          <div className={styles.topActions}>
            {images.length > 0 && (
              <span className={styles.counter}>
                {safeIndex + 1} / {images.length}
              </span>
            )}
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => {
                if (editing) void finishEditing().then(onClose);
                else onClose();
              }}
              aria-label="Close photo"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {holder && (
          <p className={styles.lockBanner} role="status">
            <strong>{holder}</strong> is editing this note
            {canEdit && (
              <button
                type="button"
                className={styles.takeOver}
                disabled={lock.claiming}
                onClick={() => void lock.takeOver()}
              >
                Take over
              </button>
            )}
          </p>
        )}
        {editing && canEdit && lock.checking && (
          <p className={styles.lockBanner} role="status">
            Checking who is editing…
          </p>
        )}

        <div className={styles.stage}>
          <div className={styles.photoWrap}>
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  className={`${styles.nav} ${styles.navPrev}`}
                  onClick={() => step(-1)}
                  aria-label="Previous photo"
                >
                  <ChevronLeft size={22} />
                </button>
                <button
                  type="button"
                  className={`${styles.nav} ${styles.navNext}`}
                  onClick={() => step(1)}
                  aria-label="Next photo"
                >
                  <ChevronRight size={22} />
                </button>
              </>
            )}
            {active ? (
              <SignedImage
                imageId={active.id}
                src={active.url || active.thumbUrl}
                alt=""
                className={styles.photo}
                draggable={false}
              />
            ) : (
              <p className={styles.emptyPhoto}>No photo on this note</p>
            )}
          </div>

          <aside className={styles.facts} aria-label="Note details">
            <div className={styles.fact}>
              <span>Stock</span>
              {editing && canMutateNow ? (
                <button
                  type="button"
                  className={styles.factButton}
                  onClick={() => setAssignField('stockId')}
                >
                  {stock?.name || 'No stock'}
                </button>
              ) : (
                <strong>{stock?.name || 'No stock'}</strong>
              )}
            </div>
            <div className={styles.fact}>
              <span>Type</span>
              {editing && canMutateNow ? (
                <button
                  type="button"
                  className={styles.factButton}
                  onClick={() => setAssignField('categoryId')}
                >
                  {noteType
                    ? (noteTypePathLabel(noteTypes, noteType.id) ?? noteType.name)
                    : 'No type'}
                </button>
              ) : (
                <strong>
                  {noteType
                    ? (noteTypePathLabel(noteTypes, noteType.id) ?? noteType.name)
                    : 'No type'}
                </strong>
              )}
            </div>
            <div className={styles.fact}>
              <span>Labels</span>
              {editing && canMutateNow ? (
                <button
                  type="button"
                  className={styles.factButton}
                  onClick={() => setAssignField('labels')}
                >
                  {noteLabels.length > 0
                    ? noteLabels.map((label) => label.name).join(' · ')
                    : 'Add label'}
                </button>
              ) : noteLabels.length > 0 ? (
                <div className={styles.labelRow}>
                  {noteLabels.map((label) => (
                    <LabelChip key={label.id} name={label.name} compact />
                  ))}
                </div>
              ) : (
                <strong>No labels</strong>
              )}
            </div>
            {SHOW_GUIDELINES && (
              <div className={styles.fact}>
                <span>Guideline</span>
                <GuidelineLinesList
                  lines={note.guidelineLines}
                  disposition={note.disposition}
                  disabled={!(editing && canMutateNow)}
                  onClick={
                    editing && canMutateNow
                      ? () => setAssignField('disposition')
                      : undefined
                  }
                />
              </div>
            )}
            <div className={styles.fact}>
              <span>Special</span>
              {editing ? (
                <textarea
                  className={styles.specialInput}
                  value={specialCase}
                  onChange={(event) => setSpecialCase(event.target.value)}
                  onBlur={() => void persistText()}
                  aria-label="Special case"
                  readOnly={!canMutateNow}
                  rows={2}
                />
              ) : (
                <strong>{(note.specialCase ?? '').trim() || 'None'}</strong>
              )}
            </div>
          </aside>
        </div>

        <div className={styles.descriptionBlock}>
          <p className={styles.kicker}>Description</p>
          {editing ? (
            <div className={styles.descriptionEdit}>
              <DescriptionField
                value={description}
                labels={labels}
                selectedIds={note.labelIds}
                onChange={canMutateNow ? setDescription : () => {}}
                onBlur={() => void persistText()}
                onAddLabel={
                  canMutateNow
                    ? (label) =>
                        void onSave({
                          labelIds: note.labelIds.includes(label.id)
                            ? note.labelIds
                            : [...note.labelIds, label.id],
                        })
                    : () => {}
                }
                onCreateLabel={
                  canMutateNow
                    ? onCreateLabel
                    : async () => {
                        throw new Error('View-only access');
                      }
                }
              />
            </div>
          ) : (
            <p className={styles.description}>
              {note.description.trim() || 'No description'}
            </p>
          )}
        </div>

        <footer className={styles.footer}>
          {canEdit && !editing && (
            <button
              type="button"
              className={styles.primary}
              onClick={() => setEditing(true)}
            >
              Edit
            </button>
          )}
          {editing && (
            <button
              type="button"
              className={styles.primary}
              onClick={() => void finishEditing()}
            >
              Done
            </button>
          )}
          <button
            type="button"
            className={styles.secondary}
            onClick={() => {
              void (async () => {
                if (editing) await finishEditing();
                onOpenNote();
              })();
            }}
          >
            Open note
          </button>
        </footer>
      </div>

      {assignField && canMutateNow && (
        <MetaAssignPopover
          field={assignField}
          noteTitle={note.title}
          noteTypes={noteTypes}
          stockLocations={stockLocations}
          labels={labels}
          currentDisposition={note.disposition}
          currentGuidelineLines={note.guidelineLines}
          currentCategoryId={note.categoryId}
          currentStockId={note.stockId}
          currentLabelIds={note.labelIds}
          onAssignDisposition={(value) => void onSave({ disposition: value })}
          onAssignGuidelineLines={(lines) =>
            void onSave({ guidelineLines: lines })
          }
          onAssignCategory={(value) => void onSave({ categoryId: value })}
          onAssignStock={(value) => void onSave({ stockId: value })}
          onAssignLabels={(labelIds) => void onSave({ labelIds })}
          onCreateLabel={onCreateLabel}
          onClose={() => setAssignField(null)}
        />
      )}
    </div>,
    document.body,
  );
}
