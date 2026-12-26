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
  SHOW_ASK,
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
import { RelatedPickerDialog } from '../notes/RelatedPickerDialog';
import { PhotoSourcePill } from './PhotoSourcePill';
import { SignedImage } from './SignedImage';
import styles from './WallPhotoViewer.module.css';

export type WallPhotoSavePatch = {
  title?: string;
  onPartNumber?: string;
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
  onTakeOverEditLock?: () => void | Promise<boolean | void>;
  /** Open already in Edit, e.g. after taking over a lock. */
  startInEdit?: boolean;
  onEditingChange?: (editing: boolean) => void;
  onClose: (draft: {
    title: string;
    onPartNumber: string;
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
  onRemoveRelated?: (
    noteId: string,
    kind: 'similar' | 'usedWith',
  ) => Promise<void>;
  onAddUsedWith?: (noteId: string) => Promise<void>;
  onAddSimilar?: (noteId: string) => Promise<void>;
  onPartNumberCopied?: (partNumber: string) => void;
  /** Opened note, same part number, similar, then used-with. */
  browseIds?: string[];
  originNote?: NoteWithUrls | null;
  previewing?: boolean;
  onOpenThisNote?: () => void;
  onStepWall?: (delta: number) => void;
  canStepWall?: boolean;
}

let noteViewTrapGeneration = 0;

function isBlankDraft(note: NoteWithUrls): boolean {
  return (
    !note.title.trim() &&
    !(note.onPartNumber ?? '').trim() &&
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
  startInEdit = false,
  onEditingChange,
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
  onAddSimilar,
  onPartNumberCopied,
  browseIds = [],
  originNote = null,
  previewing = false,
  onOpenThisNote,
  onStepWall,
  canStepWall = false,
}: WallPhotoViewerProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const overlayDismissRef = useRef(false);
  const ignorePopRef = useRef(false);
  const trapActiveRef = useRef(false);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(
    () => canEdit && !previewing && (startInEdit || isBlankDraft(note)),
  );
  const [leavePrompt, setLeavePrompt] = useState<'done' | 'close' | null>(null);
  const [title, setTitle] = useState(note.title);
  const [onPartNumber, setOnPartNumber] = useState(note.onPartNumber ?? '');
  const [description, setDescription] = useState(note.description);
  const [specialCase, setSpecialCase] = useState(note.specialCase ?? '');
  const [assignField, setAssignField] = useState<MetaAssignField | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [relatedPicker, setRelatedPicker] = useState<'similar' | 'usedWith' | null>(
    null,
  );
  const [copied, setCopied] = useState<'part' | 'onPart' | null>(null);
  const [relatedOpen, setRelatedOpen] = useState(false);
  const [phoneLayout, setPhoneLayout] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(max-width: 800px)').matches
      : false,
  );

  const canMutateNow = canEdit && !readOnly && !editLockChecking;
  const canEditFields = canMutateNow && editing;
  const canEnterEdit =
    canEdit && !previewing && !editLockHolder && !editLockChecking;
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;
  const images = note.images;
  const safeIndex = images.length === 0 ? 0 : Math.min(index, images.length - 1);
  const active = images[safeIndex] ?? null;
  const partNumber = title.trim();
  const onPartValue = onPartNumber.trim();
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
  const relationNote = previewing && originNote ? originNote : note;
  const relationTitle = previewing && originNote ? originNote.title : title;
  const draftPartIds = relatedIdsByPartNumber(
    notes,
    relationNote.id,
    relationTitle,
  );
  const samePartNotes = draftPartIds
    .map((id) => notesById.get(id))
    .filter((item): item is NoteWithUrls => item != null && item.deletedAt == null)
    .sort(byTitle);
  const samePartIdSet = new Set(samePartNotes.map((item) => item.id));
  const similarNotes = relatedNotes
    .filter((entry) => entry.kind === 'similar')
    .map((entry) => notesById.get(entry.note.id) ?? entry.note)
    .filter(
      (item) => item.deletedAt == null && !samePartIdSet.has(item.id),
    )
    .sort(byTitle);
  const similarIdSet = new Set(similarNotes.map((item) => item.id));
  const usedWithNotes = relatedNotes
    .filter((entry) => entry.kind === 'usedWith')
    .map((entry) => notesById.get(entry.note.id) ?? entry.note)
    .filter(
      (item) =>
        item.deletedAt == null &&
        !samePartIdSet.has(item.id) &&
        !similarIdSet.has(item.id),
    )
    .sort(byTitle);
  const browseIndex = browseIds.indexOf(note.id);
  const canBrowse = browseIds.length > 1;
  const relatedExcludeIds = useMemo(() => {
    const ids = new Set<string>([relationNote.id, note.id]);
    for (const item of samePartNotes) ids.add(item.id);
    for (const item of similarNotes) ids.add(item.id);
    for (const item of usedWithNotes) ids.add(item.id);
    return ids;
  }, [note.id, relationNote.id, samePartNotes, similarNotes, usedWithNotes]);
  const canEditRelated = canEditFields && !previewing;

  const savedTextRef = useRef({
    title: note.title,
    onPartNumber: note.onPartNumber ?? '',
    description: note.description,
    specialCase: note.specialCase ?? '',
  });
  const draftRef = useRef({ title, onPartNumber, description, specialCase });
  draftRef.current = { title, onPartNumber, description, specialCase };
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const moreOpenRef = useRef(moreOpen);
  moreOpenRef.current = moreOpen;
  const relatedPickerRef = useRef(relatedPicker);
  relatedPickerRef.current = relatedPicker;
  const assignFieldRef = useRef(assignField);
  assignFieldRef.current = assignField;
  const canMutateRef = useRef(canMutateNow);
  canMutateRef.current = canMutateNow;
  const leavePromptRef = useRef(leavePrompt);
  leavePromptRef.current = leavePrompt;

  function isDraftDirty() {
    const draft = draftRef.current;
    const saved = savedTextRef.current;
    return (
      draft.title !== saved.title ||
      draft.onPartNumber !== saved.onPartNumber ||
      draft.description !== saved.description ||
      draft.specialCase !== saved.specialCase
    );
  }

  useLayoutEffect(() => {
    onEditingChangeRef.current?.(editing);
  }, [editing]);

  useEffect(() => {
    setIndex(0);
    setEditing(
      canEdit && !previewing && (startInEdit || isBlankDraft(note)),
    );
    setLeavePrompt(null);
    setAssignField(null);
    setMoreOpen(false);
    setCopied(null);
    setRelatedOpen(false);
    setTitle(note.title);
    setOnPartNumber(note.onPartNumber ?? '');
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
    savedTextRef.current = {
      title: note.title,
      onPartNumber: note.onPartNumber ?? '',
      description: note.description,
      specialCase: note.specialCase ?? '',
    };
    // Reset only when a different note opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  useEffect(() => {
    if (editing) return;
    setTitle(note.title);
    setOnPartNumber(note.onPartNumber ?? '');
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
    savedTextRef.current = {
      title: note.title,
      onPartNumber: note.onPartNumber ?? '',
      description: note.description,
      specialCase: note.specialCase ?? '',
    };
  }, [editing, note.title, note.onPartNumber, note.description, note.specialCase]);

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
    if (!canMutateRef.current) return false;
    const draft = draftRef.current;
    const saved = savedTextRef.current;
    const patch: WallPhotoSavePatch = {};
    if (draft.title !== saved.title) patch.title = draft.title;
    if (draft.onPartNumber !== saved.onPartNumber) {
      patch.onPartNumber = draft.onPartNumber;
    }
    if (draft.description !== saved.description) {
      patch.description = draft.description;
    }
    if (draft.specialCase !== saved.specialCase) {
      patch.specialCase = draft.specialCase;
    }
    if (Object.keys(patch).length === 0) return true;
    savedTextRef.current = {
      title: patch.title ?? saved.title,
      onPartNumber: patch.onPartNumber ?? saved.onPartNumber,
      description: patch.description ?? saved.description,
      specialCase: patch.specialCase ?? saved.specialCase,
    };
    await onSave(patch);
    return true;
  }

  async function finishEditing(): Promise<boolean> {
    if (!canMutateRef.current) {
      if (isDraftDirty()) {
        setLeavePrompt('done');
        return false;
      }
      setEditing(false);
      setAssignField(null);
      setMoreOpen(false);
      setLeavePrompt(null);
      return true;
    }
    await persistText();
    setEditing(false);
    setAssignField(null);
    setMoreOpen(false);
    setLeavePrompt(null);
    return true;
  }

  function discardDraft() {
    setTitle(note.title);
    setOnPartNumber(note.onPartNumber ?? '');
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
    savedTextRef.current = {
      title: note.title,
      onPartNumber: note.onPartNumber ?? '',
      description: note.description,
      specialCase: note.specialCase ?? '',
    };
    setEditing(false);
    setAssignField(null);
    setMoreOpen(false);
    setLeavePrompt(null);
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
    if (editingRef.current && !canMutateRef.current && isDraftDirty()) {
      setLeavePrompt('close');
      return;
    }
    await persistText();
    if (!options?.fromBack) releaseHistoryTrap();
    onClose(draftRef.current);
  }

  async function openRelated(noteId: string) {
    if (noteId === note.id) return;
    if (editingRef.current) {
      const left = await finishEditing();
      if (!left) return;
    } else {
      await persistText();
    }
    onOpenRelated(noteId);
  }

  function stepBrowse(delta: number) {
    if (!canBrowse || browseIndex < 0) return;
    const next =
      browseIds[(browseIndex + delta + browseIds.length) % browseIds.length];
    if (next) void openRelated(next);
  }

  function stepImage(delta: number) {
    if (images.length < 2) return;
    setIndex((current) => (current + delta + images.length) % images.length);
  }

  function stepWall(delta: number) {
    if (!canStepWall || !onStepWall) return;
    void (async () => {
      if (editingRef.current) {
        const left = await finishEditing();
        if (!left) return;
      } else {
        await persistText();
      }
      onStepWall(delta);
    })();
  }

  async function openThisNote() {
    if (!previewing || !onOpenThisNote) return;
    if (editingRef.current) {
      const left = await finishEditing();
      if (!left) return;
    } else {
      await persistText();
    }
    onOpenThisNote();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (document.getElementById('stock-choice-title')) return;
      if (assignFieldRef.current) return;
      if (relatedPickerRef.current) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          setRelatedPicker(null);
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (leavePromptRef.current) {
          setLeavePrompt(null);
          return;
        }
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
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (event.shiftKey) stepImage(1);
        else stepBrowse(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (event.shiftKey) stepImage(-1);
        else stepBrowse(-1);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        stepWall(1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        stepWall(-1);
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
      if (leavePromptRef.current) {
        setLeavePrompt(null);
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

  useEffect(() => {
    const media = window.matchMedia('(max-width: 800px)');
    const sync = () => setPhoneLayout(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    setRelatedOpen(false);
  }, [editing, note.id]);

  async function copyIdentifier(kind: 'part' | 'onPart', value: string) {
    if (!value || editing) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      if (kind === 'part') onPartNumberCopied?.(value);
      window.setTimeout(() => setCopied(null), 1200);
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

  const browseLabel =
    canBrowse && browseIndex >= 0
      ? `${browseIndex + 1} / ${browseIds.length}`
      : null;
  const compactEdit = phoneLayout && editing;
  const originShown =
    samePartNotes.length > 0 ||
    similarNotes.length > 0 ||
    usedWithNotes.length > 0 ||
    previewing;
  const relatedCount =
    (originShown ? 1 : 0) +
    samePartNotes.length +
    similarNotes.length +
    usedWithNotes.length;
  const showRelatedBlock =
    samePartNotes.length > 0 ||
    similarNotes.length > 0 ||
    usedWithNotes.length > 0 ||
    previewing ||
    (canEditRelated && (onAddUsedWith || onAddSimilar)) ||
    SHOW_ASK;

  return createPortal(
    <div
      ref={overlayRef}
      className={`${styles.overlay}${editing ? ` ${styles.editing}` : ''}`}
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
        <div className={styles.panel}>
          <header className={styles.top}>
            <div className={styles.identity}>
              <div className={styles.partLine}>
                <div className={styles.partRow}>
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
                      onClick={() => void copyIdentifier('part', partNumber)}
                      disabled={!partNumber}
                    >
                      {partNumber || 'No part number'}
                    </button>
                  )}
                  {copied === 'part' && (
                    <span className={styles.copied}>Copied</span>
                  )}
                </div>
                {showBarcodes && partNumber ? (
                  <div className={styles.barcode}>
                    <Barcode title={partNumber} compact />
                  </div>
                ) : null}
              </div>
              {(editing || onPartValue) && (
                <div className={styles.onPart}>
                  {editing ? (
                    <input
                      className={styles.onPartInput}
                      value={onPartNumber}
                      onChange={(event) => setOnPartNumber(event.target.value)}
                      onBlur={() => void persistText()}
                      aria-label="På delen"
                      placeholder="Number on the part"
                      readOnly={!canEditFields}
                    />
                  ) : (
                    <button
                      type="button"
                      className={styles.onPartButton}
                      onClick={() => void copyIdentifier('onPart', onPartValue)}
                    >
                      {onPartValue}
                    </button>
                  )}
                  {copied === 'onPart' && (
                    <span className={styles.copied}>Copied</span>
                  )}
                </div>
              )}
            </div>
            <div className={styles.topActions}>
              {previewing ? (
                <button
                  type="button"
                  className={styles.openThis}
                  onClick={() => void openThisNote()}
                >
                  Open this note
                </button>
              ) : canEdit ? (
                <button
                  type="button"
                  className={styles.openThis}
                  disabled={!editing && !canEnterEdit}
                  onClick={() => {
                    if (editing) void finishEditing();
                    else setEditing(true);
                  }}
                >
                  {editing ? 'Done' : 'Edit'}
                </button>
              ) : (
                <button
                  type="button"
                  className={`${styles.openThis} ${styles.openThisIdle}`}
                  disabled
                  tabIndex={-1}
                  aria-hidden
                >
                  Open this note
                </button>
              )}
              {browseLabel && (
                <span className={styles.counter}>{browseLabel}</span>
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
              {canEditFields && (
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
              {editing && isDraftDirty()
                ? '. Your unsaved changes are still here.'
                : null}
              {canTakeOverEditLock && onTakeOverEditLock && (
                <button
                  type="button"
                  className={styles.takeOver}
                  disabled={takeOverBusy}
                  onClick={() => {
                    void (async () => {
                      const result = await onTakeOverEditLock();
                      if (result === false) return;
                      setEditing(true);
                    })();
                  }}
                >
                  Take over
                </button>
              )}
            </p>
          )}
          {leavePrompt && (
            <p className={styles.lockBanner} role="alertdialog">
              Unsaved changes will be lost if you leave Edit now.
              <button
                type="button"
                className={styles.takeOver}
                onClick={() => setLeavePrompt(null)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className={styles.takeOver}
                onClick={() => {
                  const action = leavePrompt;
                  discardDraft();
                  if (action === 'close') {
                    releaseHistoryTrap();
                    onClose({
                      title: note.title,
                      onPartNumber: note.onPartNumber ?? '',
                      description: note.description,
                      specialCase: note.specialCase ?? '',
                    });
                  }
                }}
              >
                Discard
              </button>
            </p>
          )}
          {editLockChecking && (
            <p className={styles.srOnly} role="status">
              Checking who is editing…
            </p>
          )}
          {editLockUncertain && (
            <p className={styles.lockBanner} role="status">
              Couldn&apos;t check who&apos;s editing — save carefully
            </p>
          )}

          <div className={styles.stage}>
            <div className={styles.photoCluster}>
              <div
                className={styles.photoWrap}
                onPointerDown={(event) => {
                  if (
                    event.target instanceof HTMLElement &&
                    event.target.closest('button')
                  ) {
                    swipeRef.current = null;
                    return;
                  }
                  swipeRef.current = { x: event.clientX, y: event.clientY };
                }}
                onPointerUp={(event) => {
                  const start = swipeRef.current;
                  swipeRef.current = null;
                  if (!start) return;
                  const dx = event.clientX - start.x;
                  const dy = event.clientY - start.y;
                  if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy)) return;
                  stepBrowse(dx < 0 ? 1 : -1);
                }}
                onPointerCancel={() => {
                  swipeRef.current = null;
                }}
              >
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
                    {imageBusyCount > 0
                    ? 'Adding photo…'
                    : compactEdit
                      ? 'No photo'
                      : 'No photo on this note'}
                  </p>
                )}
                {images.length > 0 && (
                  <span className={styles.photoCount}>
                    {safeIndex + 1} / {images.length}
                  </span>
                )}
              </div>
            {editing && canMutateNow && (
              <div
                className={styles.photoToolsCompact}
                role="group"
                aria-label="Photo editing"
              >
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => fileRef.current?.click()}
                  aria-label="Add photo"
                >
                  <ImagePlus size={16} />
                </button>
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => cameraRef.current?.click()}
                  aria-label="Take photo"
                >
                  <Camera size={16} />
                </button>
                {active && (
                  <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => void onRemoveImage(active.id)}
                    aria-label="Remove photo"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
                {images.length > 1 && (
                  <div className={styles.photoMove}>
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
                  </div>
                )}
              </div>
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

              {SHOW_NOTE_AUTHOR && authorLabel ? (
                <p className={styles.author}>
                  {authorLabel === 'you'
                    ? 'Created by you'
                    : `Created by ${authorLabel}`}
                </p>
              ) : null}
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
            </div>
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

          {showRelatedBlock && (
          <div className={styles.below}>
            {compactEdit && (
              <button
                type="button"
                className={styles.relatedToggle}
                aria-expanded={relatedOpen}
                onClick={() => setRelatedOpen((open) => !open)}
              >
                {relatedCount > 0 ? `Related · ${relatedCount}` : 'Related'}
              </button>
            )}
            {(!compactEdit || relatedOpen) && (
            <RelatedSection
              samePartNotes={samePartNotes}
              similarNotes={similarNotes}
              usedWithNotes={usedWithNotes}
              noteTypes={noteTypes}
              readOnly={!canEditRelated}
              originNote={originShown ? (originNote ?? note) : null}
              currentNoteId={note.id}
              onOpen={(noteId) => void openRelated(noteId)}
              onRemove={canEditRelated ? onRemoveRelated : undefined}
              onAddSimilar={
                canEditRelated && onAddSimilar
                  ? () => setRelatedPicker('similar')
                  : undefined
              }
              onAddUsedWith={
                canEditRelated && onAddUsedWith
                  ? () => setRelatedPicker('usedWith')
                  : undefined
              }
            />
            )}
            {SHOW_ASK && (!compactEdit || relatedOpen) && (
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
            )}
          </div>
          )}
        </div>
      </div>
      {canStepWall && !compactEdit && (
        <div className={styles.wallNav}>
          <button
            type="button"
            className={styles.wallNavButton}
            onClick={() => stepWall(-1)}
          >
            Previous wall note
          </button>
          <button
            type="button"
            className={styles.wallNavButton}
            onClick={() => stepWall(1)}
          >
            Next wall note
          </button>
        </div>
      )}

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
      {relatedPicker &&
        (relatedPicker === 'similar' ? onAddSimilar : onAddUsedWith) && (
          <RelatedPickerDialog
            kind={relatedPicker}
            notes={notes}
            noteTypes={noteTypes}
            excludeIds={relatedExcludeIds}
            currentNote={note}
            onPick={(noteId) => {
              const pick =
                relatedPicker === 'similar' ? onAddSimilar : onAddUsedWith;
              return pick?.(noteId);
            }}
            onClose={() => setRelatedPicker(null)}
          />
        )}
    </div>,
    document.body,
  );
}
