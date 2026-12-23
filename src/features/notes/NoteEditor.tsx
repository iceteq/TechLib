import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  MoreHorizontal,
  Palette,
  Pin,
  PinOff,
  Layers,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { autosizeTextarea } from '../../lib/autosizeTextarea';
import { BACKGROUNDS, getBackground } from '../../lib/backgrounds';
import { dataTransferImageFiles } from '../../lib/imageFiles';
import { noteTypeById, noteTypePathLabel } from '../../lib/noteTypes';
import { relatedIdsByPartNumber } from '../../lib/partNumber';
import { useJuiceBurst } from '../../lib/useJuiceBurst';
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
import { ImageGallery } from '../images/ImageGallery';
import { PhotoSourcePill } from '../images/PhotoSourcePill';
import { RelatedSection, type RelatedNoteEntry } from './RelatedSection';
import { UsedWithPicker } from './UsedWithPicker';
import { DescriptionField } from '../labels/DescriptionField';
import { LabelChip } from '../labels/LabelChip';
import {
  MetaAssignPopover,
  type MetaAssignField,
} from './MetaAssignPopover';
import { AskSection } from './AskSection';
import { GuidelineLinesList } from './GuidelineLinesList';
import { TypeChip } from './TypeChip';
import { SHOW_GUIDELINES, SHOW_SORTED } from '../../lib/config';
import styles from './NoteEditor.module.css';

/** Bumps on each NoteEditor history-trap effect; helps Strict Mode remounts. */
let noteEditorTrapGeneration = 0;

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

interface NoteEditorProps {
  /** Viewers: browse only — no meta/image/content edits. */
  readOnly?: boolean;
  /** Admins can manage AI ask Q&A (generate + edit). */
  canManageAsk?: boolean;
  note: NoteWithUrls;
  /** Short author label (“you” / email local-part). Hidden when null. */
  authorLabel?: string | null;
  labels: Label[];
  noteTypes: NoteType[];
  stockLocations: StockLocation[];
  showBarcodes: boolean;
  /** 0-based index in the visible list; -1 when the note is not in that list. */
  navIndex?: number;
  navTotal?: number;
  onNavigatePrev?: () => void;
  onNavigateNext?: () => void;
  onClose: (draft?: {
    title: string;
    description: string;
    specialCase: string;
  }) => void;
  onSaveMeta: (patch: {
    title?: string;
    description?: string;
    background?: NoteBackground;
    labelIds?: string[];
    pinned?: boolean;
    archived?: boolean;
    disposition?: NoteDisposition;
    guidelineLines?: GuidelineLine[];
    categoryId?: string | null;
    stockId?: string | null;
    photoSource?: PhotoSource | null;
    specialCase?: string;
    askItems?: NoteAskItem[];
  }) => Promise<void>;
  onAddImages: (files: FileList | File[]) => Promise<void>;
  onRemoveImage: (imageId: string) => Promise<void>;
  onReorderImages: (orderedImageIds: string[]) => Promise<void>;
  onDelete: () => Promise<void>;
  /** Soft-deleted note in Bin — restore instead of bin again. */
  onRestore?: () => Promise<void>;
  onAddToCart: () => Promise<void>;
  cartQuantity: number;
  /** ✅ sorted / handled mark. */
  sorted?: boolean;
  onToggleSorted?: () => void | Promise<void>;
  onCreateLabel: (name: string) => Promise<Label>;
  /** > 0 while images are being saved. */
  imageBusyCount?: number;
  /** All notes — used to match same part numbers against the draft title. */
  notes?: NoteWithUrls[];
  /** Linked notes + same part-number siblings (saved title). */
  relatedNotes?: RelatedNoteEntry[];
  onOpenRelated?: (noteId: string) => void;
  onRemoveRelated?: (noteId: string) => Promise<void>;
  /** Link this note to another as used-with. */
  onAddUsedWith?: (noteId: string) => Promise<void>;
  /** Jump to wall filtered to this part-number family (uses draft title). */
  onShowAllRelated?: (title: string) => void;
  /** Jump to wall filtered to this note’s used-with set. */
  onShowAllUsedWith?: (noteId: string) => void;
  /** Soft lock: another member is editing this note. */
  editLockHolder?: string | null;
  /** Claim/get still in flight — show checking banner. */
  editLockChecking?: boolean;
  /** Lock service unreachable — editing allowed, warn the user. */
  editLockUncertain?: boolean;
  /** Show Take over when the current user may mutate this note. */
  canTakeOverEditLock?: boolean;
  takeOverBusy?: boolean;
  onTakeOverEditLock?: () => void | Promise<void>;
  /** Live sync: discard dirty drafts and reload server version. */
  onReloadRemoteChanges?: () => void;
}

export function NoteEditor({
  readOnly = false,
  canManageAsk = false,
  note,
  authorLabel = null,
  labels,
  noteTypes,
  stockLocations,
  showBarcodes,
  navIndex = -1,
  navTotal = 0,
  onNavigatePrev,
  onNavigateNext,
  onClose,
  onSaveMeta,
  onAddImages,
  onRemoveImage,
  onReorderImages,
  onDelete,
  onRestore,
  onAddToCart,
  cartQuantity,
  sorted = false,
  onToggleSorted,
  onCreateLabel,
  imageBusyCount = 0,
  notes = [],
  relatedNotes = [],
  onOpenRelated,
  onRemoveRelated,
  onAddUsedWith,
  onShowAllRelated,
  onShowAllUsedWith,
  editLockHolder = null,
  editLockChecking = false,
  editLockUncertain = false,
  canTakeOverEditLock = false,
  takeOverBusy = false,
  onTakeOverEditLock,
  onReloadRemoteChanges,
}: NoteEditorProps) {
  const cartJuice = useJuiceBurst();
  const archiveJuice = useJuiceBurst();
  const sortedJuice = useJuiceBurst();
  const [title, setTitle] = useState(note.title);
  const [description, setDescription] = useState(note.description);
  const [specialCase, setSpecialCase] = useState(note.specialCase ?? '');
  const [specialCaseOpen, setSpecialCaseOpen] = useState(
    Boolean((note.specialCase ?? '').trim()),
  );
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const [assignField, setAssignField] = useState<MetaAssignField | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [relatedHighlight, setRelatedHighlight] = useState(false);
  const [remoteChangePending, setRemoteChangePending] = useState(false);
  /** We were editing, then lost the lease with dirty drafts still on screen. */
  const [lostEditLock, setLostEditLock] = useState(false);
  const wasEditableRef = useRef(!readOnly);
  const remoteBaselineIsoRef = useRef(note.updatedAtIso ?? null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const specialCaseRef = useRef<HTMLTextAreaElement>(null);
  const relatedSectionRef = useRef<HTMLDivElement>(null);
  const relatedHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  /** Only dismiss when press + release both started on the backdrop (not a text-drag). */
  const overlayDismissRef = useRef(false);
  const dropDepth = useRef(0);
  /** Ignore the synthetic popstate fired when Done/X pops our history trap. */
  const ignorePopRef = useRef(false);
  /** True while this editor owns a history trap entry. */
  const trapActiveRef = useRef(false);
  const moreOpenRef = useRef(moreOpen);
  const colorOpenRef = useRef(colorOpen);
  const assignFieldRef = useRef(assignField);
  const saveInflightRef = useRef(0);
  const saveHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  moreOpenRef.current = moreOpen;
  colorOpenRef.current = colorOpen;
  assignFieldRef.current = assignField;
  const bg = getBackground(note.background);
  const selectedType = noteTypeById(noteTypes, note.categoryId);
  const stock = stockLocations.find((s) => s.id === note.stockId);
  const canNavigate = navIndex >= 0 && navTotal > 1;
  const canNavigatePrev = canNavigate && navIndex > 0 && Boolean(onNavigatePrev);
  const canNavigateNext =
    canNavigate && navIndex < navTotal - 1 && Boolean(onNavigateNext);
  const isBlank =
    !note.title.trim() &&
    !note.description.trim() &&
    note.images.length === 0 &&
    note.labelIds.length === 0 &&
    !note.pinned &&
    !note.archived &&
    (note.disposition ?? 'none') === 'none' &&
    (note.guidelineLines?.length ?? 0) === 0 &&
    !note.categoryId &&
    !note.stockId &&
    !(note.specialCase ?? '').trim() &&
    (note.askItems?.length ?? 0) === 0;

  const noteLabels = labels.filter((label) => note.labelIds.includes(label.id));

  // Match siblings against the draft title so a scan/type shows Related before blur.
  const draftPartIds = relatedIdsByPartNumber(notes, note.id, title);
  const linkedIds = relatedNotes
    .filter((entry) => !entry.auto)
    .map((entry) => entry.note.id);
  const notesById = new Map(notes.map((n) => [n.id, n]));
  const byTitle = (a: NoteWithUrls, b: NoteWithUrls) =>
    (a.title || '').localeCompare(b.title || '', undefined, {
      sensitivity: 'base',
    });
  const samePartNotes = draftPartIds
    .map((id) => notesById.get(id))
    .filter((n): n is NoteWithUrls => n != null && n.deletedAt == null)
    .sort(byTitle);
  const samePartIdSet = new Set(samePartNotes.map((n) => n.id));
  const usedWithNotes = linkedIds
    .map((id) => notesById.get(id))
    .filter(
      (n): n is NoteWithUrls =>
        n != null && n.deletedAt == null && !samePartIdSet.has(n.id),
    )
    .sort(byTitle);
  const usedWithExcludeIds = new Set<string>([
    note.id,
    ...samePartNotes.map((n) => n.id),
    ...usedWithNotes.map((n) => n.id),
  ]);
  const existingPartCount = draftPartIds.length;

  const imageBusy = imageBusyCount > 0;

  // Last props we adopted into local draft state. Used so image/meta refreshes
  // do not wipe in-progress typing when only unrelated note fields change.
  const syncedTitleRef = useRef(note.title);
  const syncedDescriptionRef = useRef(note.description);
  const syncedSpecialCaseRef = useRef(note.specialCase ?? '');

  // Full draft reset only when switching notes.
  useEffect(() => {
    setTitle(note.title);
    setDescription(note.description);
    setSpecialCase(note.specialCase ?? '');
    setSpecialCaseOpen(Boolean((note.specialCase ?? '').trim()));
    setBarcodeOpen(false);
    setAssignField(null);
    setColorOpen(false);
    setMoreOpen(false);
    setRemoteChangePending(false);
    setLostEditLock(false);
    wasEditableRef.current = !readOnly;
    remoteBaselineIsoRef.current = note.updatedAtIso ?? null;
    syncedTitleRef.current = note.title;
    syncedDescriptionRef.current = note.description;
    syncedSpecialCaseRef.current = note.specialCase ?? '';
  }, [note.id]);

  // Detect take-over: we were editable, then a foreign lock forced read-only
  // while local drafts still diverge from the saved note.
  useEffect(() => {
    if (!readOnly) {
      wasEditableRef.current = true;
      setLostEditLock(false);
      return;
    }
    if (!wasEditableRef.current || !editLockHolder) return;
    const dirty =
      title !== note.title ||
      description !== note.description ||
      specialCase !== (note.specialCase ?? '');
    if (dirty) setLostEditLock(true);
  }, [
    readOnly,
    editLockHolder,
    title,
    description,
    specialCase,
    note.title,
    note.description,
    note.specialCase,
  ]);

  // Live sync advanced the server version while local text drafts diverge.
  useEffect(() => {
    const iso = note.updatedAtIso ?? null;
    if (!iso) return;
    if (iso === remoteBaselineIsoRef.current) {
      setRemoteChangePending(false);
      return;
    }
    const diverged =
      title !== note.title ||
      description !== note.description ||
      specialCase !== (note.specialCase ?? '');
    if (diverged) {
      setRemoteChangePending(true);
    } else {
      remoteBaselineIsoRef.current = iso;
      setRemoteChangePending(false);
    }
  }, [
    note.updatedAtIso,
    note.title,
    note.description,
    note.specialCase,
    title,
    description,
    specialCase,
  ]);

  // Adopt remote text when it changes and the field is not dirty.
  useEffect(() => {
    if (note.title === syncedTitleRef.current) return;
    setTitle((current) =>
      current === syncedTitleRef.current ? note.title : current,
    );
    syncedTitleRef.current = note.title;
  }, [note.title]);

  useEffect(() => {
    if (note.description === syncedDescriptionRef.current) return;
    setDescription((current) =>
      current === syncedDescriptionRef.current ? note.description : current,
    );
    syncedDescriptionRef.current = note.description;
  }, [note.description]);

  useEffect(() => {
    const next = note.specialCase ?? '';
    if (next === syncedSpecialCaseRef.current) return;
    setSpecialCase((current) =>
      current === syncedSpecialCaseRef.current ? next : current,
    );
    if (next.trim()) setSpecialCaseOpen(true);
    syncedSpecialCaseRef.current = next;
  }, [note.specialCase]);

  // Reset save chrome only when switching notes — content sync after a write
  // must not clear the quiet "Saved" pulse.
  useEffect(() => {
    setSaveStatus('idle');
    saveInflightRef.current = 0;
    if (saveHideTimerRef.current) {
      clearTimeout(saveHideTimerRef.current);
      saveHideTimerRef.current = null;
    }
  }, [note.id]);

  useEffect(() => {
    return () => {
      if (saveHideTimerRef.current) clearTimeout(saveHideTimerRef.current);
      if (relatedHighlightTimerRef.current) {
        clearTimeout(relatedHighlightTimerRef.current);
      }
    };
  }, []);

  function revealRelatedSection() {
    relatedSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    });
    if (relatedHighlightTimerRef.current) {
      clearTimeout(relatedHighlightTimerRef.current);
      relatedHighlightTimerRef.current = null;
    }
    setRelatedHighlight(true);
    relatedHighlightTimerRef.current = setTimeout(() => {
      setRelatedHighlight(false);
      relatedHighlightTimerRef.current = null;
    }, 2800);
  }

  // New notes (empty part number): focus + select the title so a scanner or
  // keyboard can enter the part # immediately. Existing notes keep chrome focus
  // so opening them does not pop the soft keyboard.
  useEffect(() => {
    if (readOnly) {
      dialogRef.current?.focus({ preventScroll: true });
      return;
    }

    if (!note.title.trim()) {
      const input = titleRef.current;
      if (!input) return;
      const timer = window.setTimeout(() => {
        input.focus({ preventScroll: true });
        input.select();
      }, 50);
      return () => window.clearTimeout(timer);
    }

    dialogRef.current?.focus({ preventScroll: true });
  }, [note.id, note.title, readOnly]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 600px)');
    const sync = () => setIsNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target;
      if (!(target instanceof Node)) return;
      const root = dialogRef.current;
      if (!root) return;
      const more = root.querySelector('[data-more-menu]');
      if (more && more.contains(target)) return;
      setMoreOpen(false);
      setColorOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [moreOpen]);

  // Pin the mobile sheet inside the visual viewport with an even inset so the
  // soft keyboard never covers it and a tiny frame stays visible all around.
  useEffect(() => {
    const overlay = overlayRef.current;
    const vv = window.visualViewport;
    if (!overlay || !vv) return;

    const sync = () => {
      overlay.style.setProperty('--vv-offset-top', `${vv.offsetTop}px`);
      overlay.style.setProperty('--vv-offset-left', `${vv.offsetLeft}px`);
      overlay.style.setProperty('--vv-width', `${vv.width}px`);
      overlay.style.setProperty('--vv-height', `${vv.height}px`);
      // Treat a meaningfully shorter visual viewport as keyboard-open so we can
      // drop home-indicator padding that otherwise unbalances the bottom inset.
      const keyboardOpen = vv.height < window.innerHeight * 0.85;
      overlay.dataset.keyboardOpen = keyboardOpen ? 'true' : 'false';
    };

    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      overlay.style.removeProperty('--vv-offset-top');
      overlay.style.removeProperty('--vv-offset-left');
      overlay.style.removeProperty('--vv-width');
      overlay.style.removeProperty('--vv-height');
      delete overlay.dataset.keyboardOpen;
    };
  }, []);

  // Lock page scroll so the note grid can't move under the open editor.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const previous = {
      htmlOverflow: html.style.overflow,
      bodyOverflow: body.style.overflow,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyLeft: body.style.left,
      bodyRight: body.style.right,
      bodyWidth: body.style.width,
      bodyPaddingRight: body.style.paddingRight,
    };

    const scrollbarGap = window.innerWidth - html.clientWidth;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.left = `-${scrollX}px`;
    body.style.right = '0';
    body.style.width = '100%';
    if (scrollbarGap > 0) {
      body.style.paddingRight = `${scrollbarGap}px`;
    }

    /** Allow scroll inside the editor and any portaled dialog (type/stock/labels). */
    function isScrollAllowed(target: EventTarget | null) {
      if (!(target instanceof Node)) return false;
      if (dialogRef.current?.contains(target)) return true;
      const el =
        target instanceof Element ? target : target.parentElement;
      return Boolean(el?.closest('[role="dialog"]'));
    }

    function onWheel(e: WheelEvent) {
      if (!isScrollAllowed(e.target)) {
        e.preventDefault();
      }
    }

    function onTouchMove(e: TouchEvent) {
      if (!isScrollAllowed(e.target)) {
        e.preventDefault();
      }
    }

    document.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('touchmove', onTouchMove, { passive: false });

    return () => {
      document.removeEventListener('wheel', onWheel);
      document.removeEventListener('touchmove', onTouchMove);
      html.style.overflow = previous.htmlOverflow;
      body.style.overflow = previous.bodyOverflow;
      body.style.position = previous.bodyPosition;
      body.style.top = previous.bodyTop;
      body.style.left = previous.bodyLeft;
      body.style.right = previous.bodyRight;
      body.style.width = previous.bodyWidth;
      body.style.paddingRight = previous.bodyPaddingRight;
      window.scrollTo(scrollX, scrollY);
    };
  }, []);


  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    function onFocusIn(e: FocusEvent) {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches('input, textarea, select, [contenteditable="true"]')) {
        return;
      }
      window.setTimeout(() => {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 50);
    }

    dialog.addEventListener('focusin', onFocusIn);
    return () => dialog.removeEventListener('focusin', onFocusIn);
  }, []);

  useEffect(() => {
    if (!specialCaseOpen) return;
    autosizeTextarea(specialCaseRef.current);
  }, [specialCase, specialCaseOpen]);

  function handleFileInput(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    if (e.target.files?.length) {
      void onAddImages(e.target.files);
      e.target.value = '';
    }
  }

  function handleDialogDragEnter(e: React.DragEvent) {
    const files = dataTransferImageFiles(e.dataTransfer);
    if (files.length === 0 && !Array.from(e.dataTransfer.types).includes('Files')) {
      return;
    }
    if (
      Array.from(e.dataTransfer.types).includes('Files') ||
      files.length > 0
    ) {
      e.preventDefault();
      dropDepth.current += 1;
      setDropActive(true);
    }
  }

  function handleDialogDragLeave(e: React.DragEvent) {
    if (!dropActive) return;
    e.preventDefault();
    dropDepth.current = Math.max(0, dropDepth.current - 1);
    if (dropDepth.current === 0) setDropActive(false);
  }

  function handleDialogDragOver(e: React.DragEvent) {
    const files = dataTransferImageFiles(e.dataTransfer);
    if (files.length === 0 && !Array.from(e.dataTransfer.types).includes('Files')) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleDialogDrop(e: React.DragEvent) {
    e.preventDefault();
    dropDepth.current = 0;
    setDropActive(false);
    const files = dataTransferImageFiles(e.dataTransfer);
    if (readOnly) return;
    if (files.length > 0) void onAddImages(files);
  }

  async function saveMeta(
    patch: Parameters<NoteEditorProps['onSaveMeta']>[0],
  ): Promise<void> {
    if (patch.askItems !== undefined) {
      if (!canManageAsk) return;
    } else if (readOnly) {
      return;
    }
    if (saveHideTimerRef.current) {
      clearTimeout(saveHideTimerRef.current);
      saveHideTimerRef.current = null;
    }
    saveInflightRef.current += 1;
    setSaveStatus('saving');
    let failed = false;
    try {
      await onSaveMeta(patch);
    } catch {
      // App shows the toast; keep the quiet "Saved" pulse honest.
      failed = true;
    } finally {
      saveInflightRef.current = Math.max(0, saveInflightRef.current - 1);
      if (saveInflightRef.current === 0) {
        if (failed) {
          setSaveStatus('idle');
        } else {
          setSaveStatus('saved');
          saveHideTimerRef.current = setTimeout(() => {
            setSaveStatus('idle');
            saveHideTimerRef.current = null;
          }, 1600);
        }
      }
    }
  }

  async function persistTitle(next = title) {
    if (next === note.title) return;
    await saveMeta({ title: next });
  }

  async function persistDescription(next = description) {
    if (next === note.description) return;
    await saveMeta({ description: next });
  }

  async function persistSpecialCase(next = specialCase) {
    if (next === (note.specialCase ?? '')) return;
    await saveMeta({ specialCase: next });
  }

  async function persistAll() {
    await Promise.all([
      persistTitle(),
      persistDescription(),
      persistSpecialCase(),
    ]);
  }

  function clearEditorTextSelection(): boolean {
    const active = document.activeElement;
    if (
      (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
      dialogRef.current?.contains(active) &&
      typeof active.selectionStart === 'number' &&
      typeof active.selectionEnd === 'number' &&
      active.selectionStart !== active.selectionEnd
    ) {
      const caret = active.selectionEnd;
      active.setSelectionRange(caret, caret);
      return true;
    }
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return false;
    }
    const anchor = selection.anchorNode;
    if (!anchor || !dialogRef.current?.contains(anchor)) return false;
    selection.removeAllRanges();
    return true;
  }

  function blurEditorTextField(): boolean {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return false;
    if (!dialogRef.current?.contains(active)) return false;
    if (!isTextEntryTarget(active)) return false;
    // Only spend a Back press on blur when the soft keyboard is likely open.
    // Otherwise a focused title/description would force an extra Back to Done.
    const vv = window.visualViewport;
    const keyboardLikelyOpen = Boolean(
      vv && vv.height < window.innerHeight * 0.85,
    );
    if (!keyboardLikelyOpen) return false;
    active.blur();
    dialogRef.current.focus({ preventScroll: true });
    return true;
  }

  /** Soft dismiss layers (selection → menus → keyboard). Returns true if handled. */
  function dismissEditorLayer(): boolean {
    if (clearEditorTextSelection()) return true;
    if (moreOpenRef.current) {
      setMoreOpen(false);
      setColorOpen(false);
      return true;
    }
    if (colorOpenRef.current) {
      setColorOpen(false);
      return true;
    }
    if (assignFieldRef.current) {
      setAssignField(null);
      return true;
    }
    if (blurEditorTextField()) return true;
    return false;
  }

  function releaseHistoryTrap() {
    if (!trapActiveRef.current) return;
    trapActiveRef.current = false;
    if (history.state && (history.state as { techlibNoteEditor?: boolean }).techlibNoteEditor) {
      ignorePopRef.current = true;
      history.back();
    }
  }

  function draftsDirty(): boolean {
    return (
      title !== note.title ||
      description !== note.description ||
      specialCase !== (note.specialCase ?? '')
    );
  }

  function finish(options?: { fromBack?: boolean }) {
    // Take-over left us read-only with unsaved text — don't discard silently.
    if (lostEditLock && draftsDirty()) {
      const leave = window.confirm(
        'You have unsaved text that was not saved after someone else took over. Leave anyway?',
      );
      if (!leave) {
        if (options?.fromBack) {
          // Re-arm the history trap so Back can try again later.
          trapActiveRef.current = true;
          history.pushState({ techlibNoteEditor: true }, '');
        }
        return;
      }
    }
    // Persist in the background so Done / Back feels instant. Pass local draft
    // so close does not treat a typed-but-unsaved title as an empty note.
    void persistAll();
    if (!options?.fromBack) {
      releaseHistoryTrap();
    }
    onClose({ title, description, specialCase });
  }

  function goPrev() {
    if (!canNavigatePrev || assignField) return;
    void persistAll();
    onNavigatePrev?.();
  }

  function goNext() {
    if (!canNavigateNext || assignField) return;
    void persistAll();
    onNavigateNext?.();
  }

  // Trap browser/Android Back while the editor is open so it peels dismiss
  // layers (selection → menus → keyboard) and otherwise acts like Done.
  useEffect(() => {
    const marker = { techlibNoteEditor: true as const };
    const generation = ++noteEditorTrapGeneration;
    trapActiveRef.current = true;
    // Reuse an existing top marker after React Strict Mode remounts.
    if (!(history.state as { techlibNoteEditor?: boolean } | null)?.techlibNoteEditor) {
      history.pushState(marker, '');
    }

    function onPopState() {
      if (ignorePopRef.current) {
        ignorePopRef.current = false;
        return;
      }
      if (dismissEditorLayer()) {
        history.pushState(marker, '');
        return;
      }
      // Back already consumed our trap entry.
      trapActiveRef.current = false;
      void finish({ fromBack: true });
    }

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      // Defer release so Strict Mode remount can claim the same trap first.
      window.setTimeout(() => {
        if (generation !== noteEditorTrapGeneration) return;
        releaseHistoryTrap();
      }, 0);
    };
    // Mount-only trap; latest UI state is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        // Nested surfaces (label suggestions, assign popover) stopPropagation.
        if (dismissEditorLayer()) return;
        void finish();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (assignField) return;
        e.preventDefault();
        void finish();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (assignField || colorOpen || moreOpen) return;
        if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
        if (isTextEntryTarget(e.target)) return;
        if (e.key === 'ArrowLeft') {
          if (!canNavigatePrev) return;
          e.preventDefault();
          void goPrev();
        } else {
          if (!canNavigateNext) return;
          e.preventDefault();
          void goNext();
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function addLabel(label: Label) {
    if (note.labelIds.includes(label.id)) return;
    await saveMeta({ labelIds: [...note.labelIds, label.id] });
  }

  return createPortal(
    <div
      ref={overlayRef}
      className={styles.overlay}
      role="presentation"
      onPointerDown={(e) => {
        overlayDismissRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (!overlayDismissRef.current) return;
        overlayDismissRef.current = false;
        void finish();
      }}
    >
      <div
        ref={dialogRef}
        className={`${styles.dialog} ${dropActive ? styles.dialogDrop : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={isBlank ? 'Create note' : 'Edit note'}
        tabIndex={-1}
        style={{ background: bg.surface, borderColor: bg.border }}
        onClick={(e) => e.stopPropagation()}
        onDragEnter={handleDialogDragEnter}
        onDragLeave={handleDialogDragLeave}
        onDragOver={handleDialogDragOver}
        onDrop={handleDialogDrop}
      >
        <div className={styles.topActions}>
          <div className={styles.topLeft}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => void finish()}
              aria-label="Close"
            >
              <X size={18} />
            </button>

            {navTotal > 0 && navIndex >= 0 && (
              <div className={styles.nav} role="group" aria-label="Note navigation">
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => void goPrev()}
                  disabled={!canNavigatePrev}
                  aria-label="Previous note"
                  title="Previous note (←)"
                >
                  <ChevronLeft size={18} />
                </button>
                <span className={styles.navPosition} aria-live="polite">
                  {navIndex + 1}
                  <span className={styles.navSlash}>/</span>
                  {navTotal}
                </span>
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => void goNext()}
                  disabled={!canNavigateNext}
                  aria-label="Next note"
                  title="Next note (→)"
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            )}

            {saveStatus !== 'idle' && (
              <span
                className={`${styles.saveStatus} ${
                  saveStatus === 'saved' ? styles.savePulse : ''
                }`}
                role="status"
                aria-live="polite"
              >
                {saveStatus === 'saving' ? (
                  <>
                    <Loader2 size={13} className={styles.spinner} aria-hidden />
                    <span>Saving</span>
                  </>
                ) : (
                  <>
                    <Check size={13} aria-hidden />
                    <span>Saved</span>
                  </>
                )}
              </span>
            )}
          </div>

          <div className={styles.topRight}>
            {!isNarrow && (
              <>
                {!readOnly && (
                <button
                  type="button"
                  className={`${styles.iconBtn} ${note.pinned ? styles.iconActive : ''}`}
                  onClick={() => void saveMeta({ pinned: !note.pinned })}
                  aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                  title={note.pinned ? 'Unpin' : 'Pin'}
                >
                  {note.pinned ? <PinOff size={18} /> : <Pin size={18} />}
                </button>
                )}
                {SHOW_SORTED && (
                <button
                  type="button"
                  className={`${styles.iconBtn} ${sorted ? styles.iconActive : ''} ${
                    sortedJuice.bursting ? styles.juicePop : ''
                  }`}
                  onClick={() => {
                    sortedJuice.trigger();
                    void onToggleSorted?.();
                  }}
                  aria-label={sorted ? 'Mark as not sorted' : 'Mark as sorted'}
                  aria-pressed={sorted}
                  title={sorted ? 'Sorted' : 'Mark sorted'}
                  disabled={!onToggleSorted}
                >
                  <span className={styles.sortedMark} aria-hidden>
                    ✅
                  </span>
                </button>
                )}
                {!readOnly && (
                <button
                  type="button"
                  className={`${styles.iconBtn} ${note.archived ? styles.iconActive : ''} ${
                    archiveJuice.bursting ? styles.juicePop : ''
                  }`}
                  onClick={() => {
                    archiveJuice.trigger();
                    void saveMeta({ archived: !note.archived });
                  }}
                  aria-label={note.archived ? 'Unarchive note' : 'Archive note'}
                  title={note.archived ? 'Unarchive' : 'Archive'}
                >
                  {note.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}
                </button>
                )}

                {!readOnly && (
                <div className={styles.colorWrap}>
                  <button
                    type="button"
                    className={`${styles.iconBtn} ${colorOpen ? styles.iconActive : ''}`}
                    onClick={() => setColorOpen((v) => !v)}
                    aria-label="Note color"
                    aria-expanded={colorOpen}
                    title="Color"
                  >
                    <Palette size={18} />
                  </button>
                  {colorOpen && (
                    <div className={styles.colorPopover} role="listbox" aria-label="Note background">
                      {BACKGROUNDS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          className={`${styles.swatch} ${
                            note.background === option.id ? styles.swatchActive : ''
                          }`}
                          style={{ background: option.surface, borderColor: option.border }}
                          onClick={() => {
                            void saveMeta({ background: option.id });
                            setColorOpen(false);
                          }}
                          aria-label={option.label}
                          title={option.label}
                        />
                      ))}
                    </div>
                  )}
                </div>
                )}

                <button
                  type="button"
                  className={`${styles.iconBtn} ${
                    cartQuantity > 0 ? styles.iconActive : ''
                  } ${cartJuice.bursting ? styles.juicePop : ''}`}
                  onClick={() => {
                    cartJuice.trigger();
                    void onAddToCart();
                  }}
                  aria-label={
                    cartQuantity > 0
                      ? cartQuantity === 1
                        ? 'In collection — add another'
                        : `In collection ×${cartQuantity} — add another`
                      : 'Add to collection'
                  }
                  title={
                    cartQuantity > 0
                      ? cartQuantity === 1
                        ? 'In collection — click to add another'
                        : `In collection ×${cartQuantity} — click to add another`
                      : 'Add to collection'
                  }
                >
                  <Layers size={18} />
                  {cartQuantity > 0 && (
                    <span key={cartQuantity} className={styles.cartBadge}>
                      {cartQuantity}
                    </span>
                  )}
                </button>
              </>
            )}

            {isNarrow && (
              <div className={styles.moreWrap} data-more-menu>
                <button
                  type="button"
                  className={`${styles.iconBtn} ${moreOpen ? styles.iconActive : ''}`}
                  onClick={() => {
                    setMoreOpen((v) => !v);
                    setColorOpen(false);
                  }}
                  aria-label="More actions"
                  aria-expanded={moreOpen}
                  title="More"
                >
                  <MoreHorizontal size={18} />
                </button>
                {moreOpen && (
                  <div className={styles.moreMenu} role="menu" aria-label="Note actions">
                    {!readOnly && (
                    <button
                      type="button"
                      className={styles.moreItem}
                      role="menuitem"
                      onClick={() => {
                        void saveMeta({ pinned: !note.pinned });
                        setMoreOpen(false);
                      }}
                    >
                      {note.pinned ? <PinOff size={16} /> : <Pin size={16} />}
                      <span>{note.pinned ? 'Unpin' : 'Pin'}</span>
                    </button>
                    )}
                    {SHOW_SORTED && (
                    <button
                      type="button"
                      className={styles.moreItem}
                      role="menuitem"
                      onClick={() => {
                        sortedJuice.trigger();
                        void onToggleSorted?.();
                        setMoreOpen(false);
                      }}
                      disabled={!onToggleSorted}
                    >
                      <span className={styles.sortedMark} aria-hidden>
                        ✅
                      </span>
                      <span>{sorted ? 'Unmark sorted' : 'Mark sorted'}</span>
                    </button>
                    )}
                    {!readOnly && (
                    <>
                    <button
                      type="button"
                      className={styles.moreItem}
                      role="menuitem"
                      onClick={() => {
                        archiveJuice.trigger();
                        void saveMeta({ archived: !note.archived });
                        setMoreOpen(false);
                      }}
                    >
                      {note.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                      <span>{note.archived ? 'Unarchive' : 'Archive'}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.moreItem}
                      role="menuitem"
                      onClick={() => setColorOpen((v) => !v)}
                      aria-expanded={colorOpen}
                    >
                      <Palette size={16} />
                      <span>Color</span>
                    </button>
                    {colorOpen && (
                      <div className={styles.moreSwatches} role="listbox" aria-label="Note background">
                        {BACKGROUNDS.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            className={`${styles.swatch} ${
                              note.background === option.id ? styles.swatchActive : ''
                            }`}
                            style={{ background: option.surface, borderColor: option.border }}
                            onClick={() => {
                              void saveMeta({ background: option.id });
                              setColorOpen(false);
                              setMoreOpen(false);
                            }}
                            aria-label={option.label}
                            title={option.label}
                          />
                        ))}
                      </div>
                    )}
                    </>
                    )}
                    <button
                      type="button"
                      className={styles.moreItem}
                      role="menuitem"
                      onClick={() => {
                        cartJuice.trigger();
                        void onAddToCart();
                        setMoreOpen(false);
                      }}
                    >
                      <Layers size={16} />
                      <span>
                        {cartQuantity > 0
                          ? cartQuantity === 1
                            ? 'In collection — add another'
                            : `In collection ×${cartQuantity} — add another`
                          : 'Add to collection'}
                      </span>
                    </button>
                    {note.deletedAt != null && onRestore ? (
                    <button
                      type="button"
                      className={styles.moreItem}
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        void onRestore();
                      }}
                    >
                      <RotateCcw size={16} />
                      <span>Restore</span>
                    </button>
                    ) : (
                      !readOnly && (
                    <button
                      type="button"
                      className={`${styles.moreItem} ${styles.moreDanger}`}
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        void onDelete();
                      }}
                    >
                      <Trash2 size={16} />
                      <span>Bin</span>
                    </button>
                      )
                    )}
                  </div>
                )}
              </div>
            )}

            {note.deletedAt != null && onRestore && !isNarrow ? (
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => void onRestore()}
                aria-label="Restore note"
                title="Restore"
              >
                <RotateCcw size={18} />
              </button>
            ) : (
              !readOnly && !isNarrow && (
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.danger}`}
                onClick={() => void onDelete()}
                aria-label="Move note to bin"
                title="Bin"
              >
                <Trash2 size={18} />
              </button>
              )
            )}
          </div>
        </div>

        {editLockChecking && (
          <div className={styles.editLockBanner} role="status">
            <span className={styles.editLockText}>
              Checking who&apos;s editing…
            </span>
          </div>
        )}

        {!editLockChecking && editLockUncertain && (
          <div className={styles.remoteChangeBanner} role="status">
            <span className={styles.editLockText}>
              Couldn&apos;t check who&apos;s editing — save carefully
            </span>
          </div>
        )}

        {!editLockChecking && editLockHolder && (
          <div className={styles.editLockBanner} role="status">
            <span className={styles.editLockText}>
              {lostEditLock ? (
                <>
                  <strong>{editLockHolder}</strong> took over — your unsaved
                  text isn&apos;t saved
                </>
              ) : (
                <>
                  <strong>{editLockHolder}</strong> is editing
                  {readOnly ? ' — view only' : ''}
                </>
              )}
            </span>
            {canTakeOverEditLock && onTakeOverEditLock && (
              <button
                type="button"
                className={styles.editLockTakeOver}
                disabled={takeOverBusy}
                onClick={() => void onTakeOverEditLock()}
              >
                {takeOverBusy ? 'Taking over…' : 'Take over'}
              </button>
            )}
          </div>
        )}

        {remoteChangePending && onReloadRemoteChanges && (
          <div className={styles.remoteChangeBanner} role="status">
            <span className={styles.editLockText}>
              Updated elsewhere — Reload or keep typing
            </span>
            <button
              type="button"
              className={styles.editLockTakeOver}
              onClick={() => {
                setRemoteChangePending(false);
                onReloadRemoteChanges();
              }}
            >
              Reload
            </button>
          </div>
        )}

        <div className={styles.dialogBody}>
          <ImageGallery
            images={note.images}
            onRemove={readOnly ? undefined : (id) => void onRemoveImage(id)}
            onReorder={readOnly ? undefined : (ids) => void onReorderImages(ids)}
          />
          {note.images.length > 0 && (
            <div className={styles.photoSourceRow}>
              <p className={styles.sectionLabel}>Photo source</p>
              <PhotoSourcePill
                source={note.photoSource}
                showUnset={!readOnly}
                disabled={readOnly}
                expanded={assignField === 'photoSource'}
                onClick={
                  readOnly ? undefined : () => setAssignField('photoSource')
                }
              />
            </div>
          )}

          <div className={styles.fields}>
            <input
              ref={titleRef}
              className={styles.title}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => void persistTitle()}
              placeholder="Part number"
              aria-label="Part number"
              readOnly={readOnly}
            />
            {authorLabel ? (
              <p
                className={styles.author}
                title={
                  authorLabel === 'you'
                    ? 'Created by you'
                    : `Created by ${authorLabel}`
                }
              >
                {authorLabel === 'you'
                  ? 'Created by you'
                  : `Created by ${authorLabel}`}
              </p>
            ) : null}
            {existingPartCount > 0 && (
              <p className={styles.partExists} role="status" aria-live="polite">
                <span>
                  {existingPartCount === 1
                    ? '1 note already uses this part number'
                    : `${existingPartCount} notes already use this part number`}
                </span>
                <button
                  type="button"
                  className={styles.partExistsLink}
                  onClick={revealRelatedSection}
                >
                  See related ↓
                </button>
              </p>
            )}
            <DescriptionField
              value={description}
              labels={labels}
              selectedIds={note.labelIds}
              onChange={readOnly ? () => {} : setDescription}
              onBlur={readOnly ? () => {} : () => void persistDescription()}
              onAddLabel={readOnly ? () => {} : (label) => void addLabel(label)}
              onCreateLabel={
                readOnly
                  ? async () => {
                      throw new Error('View-only access');
                    }
                  : onCreateLabel
              }
            />
          </div>

          <div className={styles.section}>
            <div
              className={styles.metaTags}
              aria-label={SHOW_GUIDELINES ? 'Guidelines and labels' : 'Labels'}
            >
              {SHOW_GUIDELINES && (
                <div className={styles.guidelineBlock}>
                  <GuidelineLinesList
                    lines={note.guidelineLines}
                    disposition={note.disposition}
                    expanded={assignField === 'disposition'}
                    onClick={() => {
                      if (!readOnly) setAssignField('disposition');
                    }}
                  />
                </div>
              )}
              {noteLabels.map((label) => (
                <button
                  key={label.id}
                  type="button"
                  className={styles.labelChipBtn}
                  onClick={() => { if (!readOnly) setAssignField('labels'); }}
                  aria-haspopup="dialog"
                  aria-expanded={assignField === 'labels'}
                >
                  <LabelChip name={label.name} />
                </button>
              ))}
              <button
                type="button"
                className={styles.addLabel}
                onClick={() => { if (!readOnly) setAssignField('labels'); }}
                aria-haspopup="dialog"
                aria-expanded={assignField === 'labels'}
              >
                {noteLabels.length === 0 ? 'Add label' : '+'}
              </button>
            </div>
            <div className={styles.metaRow} aria-label="Type and stock">
              {selectedType ? (
                <TypeChip
                  type={selectedType}
                  label={
                    noteTypePathLabel(noteTypes, selectedType.id) ?? undefined
                  }
                  onClick={() => { if (!readOnly) setAssignField('categoryId'); }}
                />
              ) : (
                <button
                  type="button"
                  className={styles.metaMissing}
                  onClick={() => { if (!readOnly) setAssignField('categoryId'); }}
                  aria-haspopup="dialog"
                  aria-expanded={assignField === 'categoryId'}
                >
                  No type
                </button>
              )}

              <button
                type="button"
                className={stock ? styles.metaStock : styles.metaMissing}
                onClick={() => { if (!readOnly) setAssignField('stockId'); }}
                aria-haspopup="dialog"
                aria-expanded={assignField === 'stockId'}
              >
                {stock ? stock.name : 'No stock'}
              </button>
            </div>

            {(samePartNotes.length > 0 ||
              usedWithNotes.length > 0 ||
              (!readOnly && onAddUsedWith)) && (
              <RelatedSection
                sectionRef={relatedSectionRef}
                highlighted={relatedHighlight}
                samePartNotes={samePartNotes}
                usedWithNotes={usedWithNotes}
                noteTypes={noteTypes}
                readOnly={readOnly}
                onOpen={(id) => onOpenRelated?.(id)}
                onRemove={onRemoveRelated}
                onShowAllRelated={
                  existingPartCount > 0 && onShowAllRelated
                    ? () => onShowAllRelated(title)
                    : undefined
                }
                onShowAllUsedWith={
                  usedWithNotes.length > 0 && onShowAllUsedWith
                    ? () => onShowAllUsedWith(note.id)
                    : undefined
                }
                usedWithPicker={
                  !readOnly && onAddUsedWith ? (
                    <UsedWithPicker
                      notes={notes}
                      noteTypes={noteTypes}
                      excludeIds={usedWithExcludeIds}
                      onPick={onAddUsedWith}
                    />
                  ) : undefined
                }
              />
            )}

            {specialCaseOpen ? (
              <>
                <label className={styles.specialCaseLabel} htmlFor="special-case">
                  Definitions / notes
                </label>
                <textarea
                  ref={specialCaseRef}
                  id="special-case"
                  className={styles.specialCase}
                  value={specialCase}
                  onChange={(e) => setSpecialCase(e.target.value)}
                  onBlur={() => {
                    void persistSpecialCase();
                    if (!specialCase.trim()) setSpecialCaseOpen(false);
                  }}
                  placeholder="What “obsolete” means, article numbers, customer bin details…"
                  rows={2}
                  aria-label="Guideline definitions and notes"
                />
              </>
            ) : (
              <button
                type="button"
                className={styles.addSpecialCase}
                onClick={() => setSpecialCaseOpen(true)}
              >
                Add definitions / notes
              </button>
            )}
            <AskSection
              items={note.askItems ?? []}
              typeName={
                selectedType
                  ? noteTypePathLabel(noteTypes, selectedType.id)
                  : null
              }
              canManage={canManageAsk}
              onChange={(askItems) => saveMeta({ askItems })}
            />
          </div>

          {showBarcodes && (
            <div className={styles.section}>
              {barcodeOpen || !isNarrow ? (
                <>
                  <p className={styles.sectionLabel}>Barcode</p>
                  <Barcode title={title || note.title} />
                </>
              ) : (
                <button
                  type="button"
                  className={styles.addSpecialCase}
                  onClick={() => setBarcodeOpen(true)}
                >
                  Show barcode
                </button>
              )}
            </div>
          )}
        </div>

        {assignField && (
          <MetaAssignPopover
            field={assignField}
            noteTitle={title || note.title}
            noteTypes={noteTypes}
            stockLocations={stockLocations}
            labels={labels}
            currentDisposition={(note.disposition ?? 'none') as NoteDisposition}
            currentGuidelineLines={note.guidelineLines}
            currentCategoryId={note.categoryId}
            currentStockId={note.stockId}
            currentLabelIds={note.labelIds}
            currentPhotoSource={note.photoSource}
            onAssignDisposition={(value) =>
              void saveMeta({ disposition: value })
            }
            onAssignGuidelineLines={(guidelineLines) =>
              void saveMeta({ guidelineLines })
            }
            onAssignCategory={(value) =>
              void saveMeta({ categoryId: value })
            }
            onAssignStock={(value) => void saveMeta({ stockId: value })}
            onAssignLabels={(labelIds) => void saveMeta({ labelIds })}
            onAssignPhotoSource={(value) =>
              void saveMeta({ photoSource: value })
            }
            onCreateLabel={onCreateLabel}
            onClose={() => setAssignField(null)}
          />
        )}

        <div className={styles.footer}>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={handleFileInput}
          />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={handleFileInput}
          />
          {!readOnly && (
            <>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => cameraRef.current?.click()}
            aria-label="Take photo"
            title="Take photo"
            disabled={imageBusy}
          >
            <Camera size={18} />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => fileRef.current?.click()}
            aria-label="Add images"
            title="Add images"
            disabled={imageBusy}
          >
            <ImagePlus size={18} />
          </button>
            </>
          )}
          {imageBusy ? (
            <span
              className={styles.imageBusyInline}
              role="status"
              aria-label="Adding images"
            >
              <Loader2 size={15} className={styles.spinner} aria-hidden />
            </span>
          ) : (
            dropActive && (
              <span className={styles.dropHint}>Drop images to add</span>
            )
          )}
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => void finish()}
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
