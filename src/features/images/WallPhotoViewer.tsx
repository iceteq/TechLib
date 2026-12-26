import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  Camera,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  MoreHorizontal,
  Pin,
  PinOff,
  Trash2,
  X,
} from 'lucide-react';
import { BACKGROUNDS } from '../../lib/backgrounds';
import {
  SHOW_GUIDELINES,
  SHOW_NOTE_AUTHOR,
  SHOW_SORTED,
} from '../../lib/config';
import { noteTypeById, noteTypePathLabel } from '../../lib/noteTypes';
import { relatedIdsByPartNumber } from '../../lib/partNumber';
import type {
  GuidelineLine,
  Label,
  NoteAskItem,
  NoteBackground,
  NoteDisposition,
  NoteType,
  NoteWithUrls,
  PhotoSource,
  StockLocation,
} from '../../lib/types';
import { Barcode } from '../barcodes/Barcode';
import { DescriptionField } from '../labels/DescriptionField';
import { LabelChip } from '../labels/LabelChip';
import { AskSection } from '../notes/AskSection';
import { GuidelineLinesList } from '../notes/GuidelineLinesList';
import {
  MetaAssignPopover,
  type MetaAssignField,
} from '../notes/MetaAssignPopover';
import {
  RelatedSection,
  type RelatedNoteEntry,
} from '../notes/RelatedSection';
import { UsedWithPicker } from '../notes/UsedWithPicker';
import { PhotoSourcePill } from './PhotoSourcePill';
import { SignedImage } from './SignedImage';
import styles from './WallPhotoViewer.module.css';

export type WallPhotoSavePatch = {
  title?: string;
  description?: string;
  specialCase?: string;
  background?: NoteBackground;
  pinned?: boolean;
  archived?: boolean;
  categoryId?: string | null;
  stockId?: string | null;
  photoSource?: PhotoSource | null;
  labelIds?: string[];
  disposition?: NoteDisposition;
  guidelineLines?: GuidelineLine[];
  askItems?: NoteAskItem[];
};

interface WallPhotoViewerProps {
  note: NoteWithUrls;
  labels: Label[];
  noteTypes: NoteType[];
  stockLocations: StockLocation[];
  notes: NoteWithUrls[];
  relatedNotes: RelatedNoteEntry[];
  /** User may edit this note when the lock allows it. */
  canEdit: boolean;
  /** Currently blocked from mutating (viewer, bin, or lock). */
  readOnly: boolean;
  canManageAsk: boolean;
  authorLabel?: string | null;
  showBarcodes: boolean;
  cartQuantity: number;
  sorted?: boolean;
  onToggleSorted?: () => void;
  imageBusyCount?: number;
  editLockHolder?: string | null;
  editLockChecking?: boolean;
  editLockUncertain?: boolean;
  canTakeOverEditLock?: boolean;
  takeOverBusy?: boolean;
  onTakeOverEditLock?: () => void;
  onClose: (draft: {
    title: string;
    description: string;
    specialCase: string;
  }) => void;
  onSave: (patch: WallPhotoSavePatch) => Promise<void>;
  onCreateLabel: (name: string) => Promise<Label>;
  onAddImages: (files: FileList | File[]) => Promise<void>;
  onRemoveImage: (imageId: string) => Promise<void>;
  onReorderImages: (orderedImageIds: string[]) => Promise<void>;
  onDelete: () => Promise<void>;
  onRestore?: () => Promise<void>;
  onAddToCart: () => Promise<void>;
  onOpenRelated: (noteId: string) => void;
  onRemoveRelated?: (noteId: string) => Promise<void>;
  onAddUsedWith?: (noteId: string) => Promise<void>;
  onShowAllRelated?: (title: string) => void;
  onShowAllUsedWith?: (noteId: string) => void;
  onPartNumberCopied?: (partNumber: string) => void;
  /** 0-based index in the current wall list; -1 when the note is not in that list. */
  navIndex?: number;
  navTotal?: number;
  onNavigatePrev?: () => void;
  onNavigateNext?: () => void;
}

let noteViewTrapGeneration = 0;

function isBlankDraft(note: NoteWithUrls): boolean {
  return (
    !note.title.trim() &&
    !note.description.trim() &&
    note.images.length === 0
  );
}

export function WallPhotoViewer({
  note,
  labels,
  noteTypes,
  stockLocations,
  notes,
  relatedNotes,
  canEdit,
  readOnly,
  canManageAsk,
  authorLabel = null,
  showBarcodes,
  cartQuantity,
  sorted = false,
  onToggleSorted,
  imageBusyCount = 0,
  editLockHolder = null,
  editLockChecking = false,
  editLockUncertain = false,
  canTakeOverEditLock = false,
  takeOverBusy = false,
  onTakeOverEditLock,
  onClose,
  onSave,
  onCreateLabel,
  onAddImages,
  onRemoveImage,
  onReorderImages,
  onDelete,
  onRestore,
  onAddToCart,
  onOpenRelated,
  onRemoveRelated,
  onAddUsedWith,
  onShowAllRelated,
  onShowAllUsedWith,
  onPartNumberCopied,
  navIndex = -1,
  navTotal = 0,
  onNavigatePrev,
  onNavigateNext,
}: WallPhotoViewerProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const overlayDismissRef = useRef(false);
  const ignorePopRef = useRef(false);
  const trapActiveRef = useRef(false);
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(
    () => canEdit && isBlankDraft(note),
  );
  const [title, setTitle] = useState(note.title);
  const [description, setDescription] = useState(note.description);
  const [specialCase, setSpecialCase] = useState(note.specialCase ?? '');
  const [assignField, setAssignField] = useState<MetaAssignField | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const canMutateNow = canEdit && !readOnly && !editLockChecking;
  const canEditFields = canMutateNow && editing;
  const images = note.images;
  const safeIndex = images.length === 0 ? 0 : Math.min(index, images.length - 1);
  const active = images[safeIndex] ?? null;
  const partNumber = title.trim();
  const noteType = noteTypeById(noteTypes, note.categoryId);
  const stock = stockLocations.find((item) => item.id === note.stockId);
  const noteLabels = labels.filter((label) => note.labelIds.includes(label.id));

  const notesById = useMemo(
    () => new Map(notes.map((item) => [item.id, item])),
    [notes],
  );
  const byTitle = (a: NoteWithUrls, b: NoteWithUrls) =>
    (a.title || '').localeCompare(b.title || '', undefined, {
      sensitivity: 'base',
    });
  const draftPartIds = relatedIdsByPartNumber(notes, note.id, title);
  const samePartNotes = draftPartIds
    .map((id) => notesById.get(id))
    .filter((item): item is NoteWithUrls => item != null && item.deletedAt == null)
    .sort(byTitle);
  const samePartIdSet = new Set(samePartNotes.map((item) => item.id));
  const usedWithNotes = relatedNotes
    .filter((entry) => !entry.auto)
    .map((entry) => notesById.get(entry.note.id) ?? entry.note)
    .filter(
      (item) => item.deletedAt == null && !samePartIdSet.has(item.id),
    )
    .sort(byTitle);
  const relatedNavIds = [
    ...samePartNotes.map((item) => item.id),
    ...usedWithNotes.map((item) => item.id),
  ];
  const usedWithExcludeIds = useMemo(() => {
    const ids = new Set<string>([note.id]);
    for (const item of samePartNotes) ids.add(item.id);
    for (const item of usedWithNotes) ids.add(item.id);
    return ids;
  }, [note.id, samePartNotes, usedWithNotes]);

  const savedTextRef = useRef({
    title: note.title,
    description: note.description,
    specialCase: note.specialCase ?? '',
  });
  const draftRef = useRef({ title, description, specialCase });
  draftRef.current = { title, description, specialCase };
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const moreOpenRef = useRef(moreOpen);
  moreOpenRef.current = moreOpen;
  const assignFieldRef = useRef(assignField);
  assignFieldRef.current = assignField;
  const canMutateRef = useRef(canMutateNow);
  canMutateRef.current = canMutateNow;

  useEffect(() => {
    setIndex(0);
    setEditing(canEdit && isBlankDraft(note));
    setAssignField(null);
    setMoreOpen(false);
    setTitle(note.title);
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
    savedTextRef.current = {
      title: note.title,
      description: note.description,
      specialCase: note.specialCase ?? '',
    };
    // Reset only when a different note opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  useEffect(() => {
    if (editing) return;
    setTitle(note.title);
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
    savedTextRef.current = {
      title: note.title,
      description: note.description,
      specialCase: note.specialCase ?? '',
    };
  }, [editing, note.title, note.description, note.specialCase]);

  useEffect(() => {
    if (index > images.length - 1) setIndex(Math.max(0, images.length - 1));
  }, [images.length, index]);

  useEffect(() => {
    if (!editing || !canEditFields || title.trim()) return;
    const input = titleRef.current;
    if (!input) return;
    const timer = window.setTimeout(() => {
      input.focus({ preventScroll: true });
      input.select();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [note.id, editing, canEditFields, title]);

  async function persistText() {
    if (!canMutateRef.current) return;
    const draft = draftRef.current;
    const saved = savedTextRef.current;
    const patch: WallPhotoSavePatch = {};
    if (draft.title !== saved.title) patch.title = draft.title;
    if (draft.description !== saved.description) {
      patch.description = draft.description;
    }
    if (draft.specialCase !== saved.specialCase) {
      patch.specialCase = draft.specialCase;
    }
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
    setMoreOpen(false);
  }

  function releaseHistoryTrap() {
    if (!trapActiveRef.current) return;
    trapActiveRef.current = false;
    if (
      history.state &&
      (history.state as { techlibNoteView?: boolean }).techlibNoteView
    ) {
      ignorePopRef.current = true;
      history.back();
    }
  }

  async function closeView(options?: { fromBack?: boolean }) {
    if (editingRef.current) await finishEditing();
    else await persistText();
    if (!options?.fromBack) releaseHistoryTrap();
    onClose(draftRef.current);
  }

  async function openRelated(noteId: string) {
    if (noteId === note.id) return;
    if (editingRef.current) await finishEditing();
    else await persistText();
    onOpenRelated(noteId);
  }

  function stepRelated(delta: number) {
    if (relatedNavIds.length === 0) return;
    const current = relatedNavIds.indexOf(note.id);
    const nextIndex =
      current < 0
        ? delta > 0
          ? 0
          : relatedNavIds.length - 1
        : (current + delta + relatedNavIds.length) % relatedNavIds.length;
    const next = relatedNavIds[nextIndex];
    if (next) void openRelated(next);
  }

  function stepImage(delta: number) {
    if (images.length < 2) return;
    setIndex((current) => (current + delta + images.length) % images.length);
  }

  const canNavigateWall = navIndex >= 0 && navTotal > 1;
  const canNavigatePrev = canNavigateWall && navIndex > 0 && Boolean(onNavigatePrev);
  const canNavigateNext =
    canNavigateWall && navIndex < navTotal - 1 && Boolean(onNavigateNext);

  async function goWall(delta: number) {
    if (assignFieldRef.current) return;
    if (delta < 0 && !canNavigatePrev) return;
    if (delta > 0 && !canNavigateNext) return;
    if (editingRef.current) await finishEditing();
    else await persistText();
    if (delta < 0) onNavigatePrev?.();
    else onNavigateNext?.();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (assignFieldRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (moreOpenRef.current) {
          setMoreOpen(false);
          return;
        }
        if (editingRef.current) {
          void finishEditing();
          return;
        }
        void closeView();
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
      if (event.altKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
        event.preventDefault();
        void goWall(event.key === 'ArrowRight' ? 1 : -1);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (images.length > 1) stepImage(1);
        else stepRelated(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (images.length > 1) stepImage(-1);
        else stepRelated(-1);
      }
    }

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  useEffect(() => {
    const marker = { techlibNoteView: true as const };
    const generation = ++noteViewTrapGeneration;
    trapActiveRef.current = true;
    if (
      !(history.state as { techlibNoteView?: boolean } | null)?.techlibNoteView
    ) {
      history.pushState(marker, '');
    }

    function onPopState() {
      if (ignorePopRef.current) {
        ignorePopRef.current = false;
        return;
      }
      if (assignFieldRef.current) {
        setAssignField(null);
        history.pushState(marker, '');
        return;
      }
      if (moreOpenRef.current) {
        setMoreOpen(false);
        history.pushState(marker, '');
        return;
      }
      if (editingRef.current) {
        void finishEditing();
        history.pushState(marker, '');
        return;
      }
      trapActiveRef.current = false;
      void closeView({ fromBack: true });
    }

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.setTimeout(() => {
        if (generation !== noteViewTrapGeneration) return;
        releaseHistoryTrap();
      }, 0);
    };
    // Mount-only trap; latest UI state is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  function moveImage(delta: number) {
    if (!canEditFields || images.length < 2) return;
    const nextIndex = safeIndex + delta;
    if (nextIndex < 0 || nextIndex >= images.length) return;
    const ids = images.map((image) => image.id);
    const [moved] = ids.splice(safeIndex, 1);
    if (!moved) return;
    ids.splice(nextIndex, 0, moved);
    setIndex(nextIndex);
    void onReorderImages(ids);
  }

  const relatedPosition = relatedNavIds.indexOf(note.id);
  const relatedLabel =
    relatedNavIds.length > 0
      ? relatedPosition >= 0
        ? `${relatedPosition + 1} / ${relatedNavIds.length} related`
        : `${relatedNavIds.length} related`
      : null;

  return createPortal(
    <div
      ref={overlayRef}
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={partNumber ? `Note ${partNumber}` : 'Note without a part number'}
      onPointerDown={(event) => {
        overlayDismissRef.current = event.target === event.currentTarget;
      }}
      onPointerUp={(event) => {
        if (overlayDismissRef.current && event.target === event.currentTarget) {
          void closeView();
        }
        overlayDismissRef.current = false;
      }}
    >
      <div className={styles.shell}>
        {relatedNavIds.length > 0 && (
          <button
            type="button"
            className={`${styles.relatedNav} ${styles.relatedPrev}`}
            onClick={() => stepRelated(-1)}
            aria-label="Previous related note"
          >
            <ChevronLeft size={26} />
            <span>Related</span>
          </button>
        )}
        <div className={styles.panel}>
          <header className={styles.top}>
            <div className={styles.identity}>
              <p className={styles.kicker}>Part number</p>
              {editing ? (
                <input
                  ref={titleRef}
                  className={styles.partInput}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  onBlur={() => void persistText()}
                  aria-label="Part number"
                  readOnly={!canEditFields}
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
              {SHOW_NOTE_AUTHOR && authorLabel ? (
                <span className={styles.author}>
                  {authorLabel === 'you'
                    ? 'Created by you'
                    : `Created by ${authorLabel}`}
                </span>
              ) : null}
              {showBarcodes && partNumber ? (
                <div className={styles.barcode}>
                  <Barcode title={partNumber} compact />
                </div>
              ) : null}
            </div>
            <div className={styles.topActions}>
              {canNavigateWall && (
                <div className={styles.wallNav} role="group" aria-label="Wall navigation">
                  <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => void goWall(-1)}
                    disabled={!canNavigatePrev}
                    aria-label="Previous note"
                    title="Previous note (Alt+←)"
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <span className={styles.counter}>
                    {navIndex + 1} / {navTotal}
                  </span>
                  <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => void goWall(1)}
                    disabled={!canNavigateNext}
                    aria-label="Next note"
                    title="Next note (Alt+→)"
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              )}
              {images.length > 0 && (
                <span className={styles.counter}>
                  {safeIndex + 1} / {images.length}
                </span>
              )}
              {relatedLabel && (
                <span className={`${styles.counter} ${styles.relatedCounter}`}>
                  {relatedLabel}
                </span>
              )}
              <button
                type="button"
                className={styles.iconButton}
                onClick={() => setMoreOpen((open) => !open)}
                aria-label="More actions"
                aria-expanded={moreOpen}
              >
                <MoreHorizontal size={18} />
              </button>
              <button
                type="button"
                className={styles.iconButton}
                onClick={() => void closeView()}
                aria-label="Close note"
              >
                <X size={18} />
              </button>
            </div>
          </header>

          {moreOpen && (
            <div className={styles.moreMenu} role="menu" aria-label="Note actions">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void onAddToCart();
                  setMoreOpen(false);
                }}
              >
                {cartQuantity > 0
                  ? `In collection ×${cartQuantity}`
                  : 'Add to collection'}
              </button>
              {canMutateNow && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void onSave({ pinned: !note.pinned });
                      setMoreOpen(false);
                    }}
                  >
                    {note.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                    {note.pinned ? 'Unpin' : 'Pin'}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void onSave({ archived: !note.archived });
                      setMoreOpen(false);
                    }}
                  >
                    {note.archived ? (
                      <ArchiveRestore size={15} />
                    ) : (
                      <Archive size={15} />
                    )}
                    {note.archived ? 'Unarchive' : 'Archive'}
                  </button>
                  <div
                    className={styles.swatches}
                    role="group"
                    aria-label="Note color"
                  >
                    {BACKGROUNDS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className={`${styles.swatch}${
                          note.background === option.id
                            ? ` ${styles.swatchActive}`
                            : ''
                        }`}
                        style={{
                          background: option.surface,
                          borderColor: option.border,
                        }}
                        aria-label={option.label}
                        onClick={() => void onSave({ background: option.id })}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.danger}
                    onClick={() => {
                      setMoreOpen(false);
                      void onDelete();
                    }}
                  >
                    <Trash2 size={15} />
                    Move to bin
                  </button>
                </>
              )}
              {SHOW_SORTED && onToggleSorted && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onToggleSorted();
                    setMoreOpen(false);
                  }}
                >
                  {sorted ? 'Clear sorted' : 'Mark sorted'}
                </button>
              )}
              {onRestore && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    void onRestore();
                  }}
                >
                  Restore note
                </button>
              )}
            </div>
          )}

          {editLockHolder && (
            <p className={styles.lockBanner} role="status">
              <strong>{editLockHolder}</strong> is editing this note
              {canTakeOverEditLock && onTakeOverEditLock && (
                <button
                  type="button"
                  className={styles.takeOver}
                  disabled={takeOverBusy}
                  onClick={() => onTakeOverEditLock()}
                >
                  Take over
                </button>
              )}
            </p>
          )}
          {editLockChecking && (
            <p className={styles.lockBanner} role="status">
              Checking who is editing…
            </p>
          )}
          {editLockUncertain && (
            <p className={styles.lockBanner} role="status">
              Couldn&apos;t check who&apos;s editing — save carefully
            </p>
          )}

          <div className={styles.stage}>
            <div className={styles.photoWrap}>
              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    className={`${styles.nav} ${styles.navPrev}`}
                    onClick={() => stepImage(-1)}
                    aria-label="Previous photo"
                  >
                    <ChevronLeft size={22} />
                  </button>
                  <button
                    type="button"
                    className={`${styles.nav} ${styles.navNext}`}
                    onClick={() => stepImage(1)}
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
                <p className={styles.emptyPhoto}>
                  {imageBusyCount > 0 ? 'Adding photo…' : 'No photo on this note'}
                </p>
              )}
            </div>

            <aside className={styles.facts} aria-label="Note details">
              <div className={styles.fact}>
                <span>Stock</span>
                {canEditFields ? (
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
                {canEditFields ? (
                  <button
                    type="button"
                    className={styles.factButton}
                    onClick={() => setAssignField('categoryId')}
                  >
                    {noteType
                      ? (noteTypePathLabel(noteTypes, noteType.id) ??
                        noteType.name)
                      : 'No type'}
                  </button>
                ) : (
                  <strong>
                    {noteType
                      ? (noteTypePathLabel(noteTypes, noteType.id) ??
                        noteType.name)
                      : 'No type'}
                  </strong>
                )}
              </div>
              <div className={styles.fact}>
                <span>Labels</span>
                {canEditFields ? (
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
              {images.length > 0 && (note.photoSource || canEditFields) && (
                <div className={styles.fact}>
                  <span>Photo source</span>
                  <span className={styles.photoSource}>
                    <PhotoSourcePill
                      source={note.photoSource}
                      showUnset={canEditFields}
                      disabled={!canEditFields}
                      expanded={assignField === 'photoSource'}
                      onClick={
                        canEditFields
                          ? () => setAssignField('photoSource')
                          : undefined
                      }
                    />
                  </span>
                </div>
              )}
              {SHOW_GUIDELINES && (
                <div className={styles.fact}>
                  <span>Guideline</span>
                  <GuidelineLinesList
                    lines={note.guidelineLines}
                    disposition={note.disposition}
                    disabled={!canEditFields}
                    onClick={
                      canEditFields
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
                    readOnly={!canEditFields}
                    rows={2}
                  />
                ) : (
                  <strong>{(note.specialCase ?? '').trim() || 'None'}</strong>
                )}
              </div>

              <div className={styles.descriptionBlock}>
                <p className={styles.kicker}>Description</p>
                {editing ? (
                  <div className={styles.descriptionEdit}>
                    <DescriptionField
                      value={description}
                      labels={labels}
                      selectedIds={note.labelIds}
                      onChange={canEditFields ? setDescription : () => {}}
                      onBlur={() => void persistText()}
                      onAddLabel={
                        canEditFields
                          ? (label) =>
                              void onSave({
                                labelIds: note.labelIds.includes(label.id)
                                  ? note.labelIds
                                  : [...note.labelIds, label.id],
                              })
                          : () => {}
                      }
                      onCreateLabel={
                        canEditFields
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

              <div className={styles.sideActions}>
                {canEdit && !editing && (
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={!canMutateNow}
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
              </div>
            </aside>
          </div>

          {editing && canMutateNow && (
            <div
              className={styles.photoTools}
              role="group"
              aria-label="Photo editing"
            >
              <button
                type="button"
                className={styles.secondary}
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus size={16} />
                Add photo
              </button>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => cameraRef.current?.click()}
              >
                <Camera size={16} />
                Take photo
              </button>
              {active && (
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => void onRemoveImage(active.id)}
                >
                  <Trash2 size={16} />
                  Remove photo
                </button>
              )}
              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={safeIndex === 0}
                    onClick={() => moveImage(-1)}
                  >
                    Move earlier
                  </button>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={safeIndex === images.length - 1}
                    onClick={() => moveImage(1)}
                  >
                    Move later
                  </button>
                </>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => {
                  const files = event.target.files;
                  if (files && files.length > 0) void onAddImages(files);
                  event.target.value = '';
                }}
              />
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(event) => {
                  const files = event.target.files;
                  if (files && files.length > 0) void onAddImages(files);
                  event.target.value = '';
                }}
              />
            </div>
          )}

          <div className={styles.below}>
            <RelatedSection
              samePartNotes={samePartNotes}
              usedWithNotes={usedWithNotes}
              noteTypes={noteTypes}
              readOnly={!canEditFields}
              onOpen={(noteId) => void openRelated(noteId)}
              onRemove={canEditFields ? onRemoveRelated : undefined}
              onShowAllRelated={
                onShowAllRelated
                  ? () => onShowAllRelated(title)
                  : undefined
              }
              onShowAllUsedWith={
                onShowAllUsedWith
                  ? () => onShowAllUsedWith(note.id)
                  : undefined
              }
              usedWithPicker={
                canEditFields && onAddUsedWith ? (
                  <UsedWithPicker
                    notes={notes}
                    noteTypes={noteTypes}
                    excludeIds={usedWithExcludeIds}
                    onPick={onAddUsedWith}
                  />
                ) : undefined
              }
            />
            <AskSection
              items={note.askItems ?? []}
              typeName={
                noteType
                  ? (noteTypePathLabel(noteTypes, noteType.id) ?? noteType.name)
                  : null
              }
              canManage={canManageAsk}
              onChange={(askItems) => onSave({ askItems })}
            />
          </div>
        </div>
        {relatedNavIds.length > 0 && (
          <button
            type="button"
            className={`${styles.relatedNav} ${styles.relatedNext}`}
            onClick={() => stepRelated(1)}
            aria-label="Next related note"
          >
            <span>Related</span>
            <ChevronRight size={26} />
          </button>
        )}
      </div>

      {assignField && canEditFields && (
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
          currentPhotoSource={note.photoSource}
          onAssignDisposition={(value) => void onSave({ disposition: value })}
          onAssignGuidelineLines={(lines) =>
            void onSave({ guidelineLines: lines })
          }
          onAssignCategory={(value) => void onSave({ categoryId: value })}
          onAssignStock={(value) => void onSave({ stockId: value })}
          onAssignLabels={(labelIds) => void onSave({ labelIds })}
          onAssignPhotoSource={(value) => void onSave({ photoSource: value })}
          onCreateLabel={onCreateLabel}
          onClose={() => setAssignField(null)}
        />
      )}
    </div>,
    document.body,
  );
}
