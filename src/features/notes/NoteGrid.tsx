import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Archive,
  ArchiveRestore,
  Camera,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  ImagePlus,
  Link2,
  Pin,
  Plus,
  Layers,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Label,
  NoteDisposition,
  NoteType,
  NotesView,
  NoteWithUrls,
  StockLocation,
} from '../../lib/types';
import {
  categoryLabel,
  dispositionLabel,
  resolveListSearch,
  stockLabel,
} from '../../lib/searchNotes';
import { childNoteTypes, rootNoteTypes } from '../../lib/noteTypes';
import { dataTransferImageFiles } from '../../lib/imageFiles';
import {
  gridTrackCount,
  groupWallNotes,
  WALL_GROUP_PREVIEW_LIMIT,
  wallGroupPreviewCount,
} from '../../lib/groupWallNotes';
import { resolveWallGroupBy, type WallGroupBy } from '../../lib/viewPrefs';
import { SHOW_GUIDELINES } from '../../lib/config';
import { NoteCard } from './NoteCard';
import { LinkHubDialog } from './LinkHubDialog';
import {
  BulkGuidelineDialog,
  type BulkGuidelineEdit,
} from './BulkGuidelineDialog';
import type { SearchHitReason } from '../../lib/searchNotes';
import styles from './NoteGrid.module.css';
import { useJuiceBurst } from '../../lib/useJuiceBurst';
import {
  loadCreateFabAction,
  saveCreateFabAction,
  type CreateFabAction,
} from '../../lib/createFabAction';

type BulkMenu = 'assign' | null;

const CREATE_FAB_ACTIONS: CreateFabAction[] = [
  'note',
  'paste',
  'photos',
  'camera',
];

function createFabMeta(action: CreateFabAction): {
  Icon: typeof Plus;
  label: string;
  title: string;
} {
  switch (action) {
    case 'paste':
      return {
        Icon: ClipboardPaste,
        label: 'Paste notes',
        title: 'Paste notes',
      };
    case 'photos':
      return {
        Icon: ImagePlus,
        label: 'Add images',
        title: 'Add images — creates a note',
      };
    case 'camera':
      return {
        Icon: Camera,
        label: 'Take photo',
        title: 'Take photo — creates a note',
      };
    case 'note':
    default:
      return {
        Icon: Plus,
        label: 'New note',
        title: 'New note',
      };
  }
}

const EMPTY_SORTED = new Set<string>();

interface NoteGridProps {
  notes: NoteWithUrls[];
  labels: Label[];
  noteTypes: NoteType[];
  view: NotesView;
  filterLabelIds: string[];
  filterDisposition: NoteDisposition | null;
  filterCategoryId: string | null;
  filterStockId: string | null;
  search: string;
  /** Multi-part OR search terms from list search. */
  orTerms?: string[];
  stockLocations: StockLocation[];
  /** noteId → quantity in collection */
  cartQuantities: Record<string, number>;
  /** Quiet strip for pinned create defaults. */
  createDefaultsSummary?: { type: string | null; stock: string | null };
  onUnpinCreateType?: () => void;
  onUnpinCreateStock?: () => void;
  /** Note ids marked ✅ sorted. */
  sortedNoteIds?: Set<string>;
  showBarcodes: boolean;
  showPhotos: boolean;
  showDescription: boolean;
  showSpecialCase: boolean;
  showLabels: boolean;
  showAge: boolean;
  showTypeChip: boolean;
  showStock: boolean;
  /** Wall clustering; forced flat while search is active. */
  groupBy?: WallGroupBy;
  onOpenNote: (noteId: string) => void;
  /** Open the larger photo view for a wall card image. */
  onOpenPhoto?: (noteId: string) => void;
  /** When false, hide create/select/assign flows (viewers). */
  canEdit?: boolean;
  /**
   * Per-note edit/delete rights (editors: own notes only; admins: all).
   * Defaults to `canEdit` when omitted.
   */
  canMutateNote?: (noteId: string) => boolean;
  onCreateNote?: () => void;
  onPasteNotes?: () => void;
  /** Leave archive / bin / return to the notes wall. */
  onBrowseNotes?: () => void;
  onDeleteNotes: (noteIds: string[]) => Promise<void>;
  /** Admin Bin: restore soft-deleted notes. */
  onRestoreNotes?: (noteIds: string[]) => Promise<void>;
  /** Admin Bin: permanently delete (password gated in App). */
  onPurgeNotes?: (noteIds: string[]) => void;
  /** Admin Bin: empty the entire bin (password gated in App). */
  onEmptyBin?: () => void;
  onAddToCart: (noteIds: string[]) => Promise<void>;
  /** Add one unit of a note to the collection from the wall card. */
  onIncrementCollection?: (noteId: string) => void | Promise<void>;
  /** Remove one unit from the collection from the wall card. */
  onDecrementCollection?: (noteId: string) => void | Promise<void>;
  /** Link selected notes as used-with. 3+ notes pass a hub id. */
  onLinkNotes?: (noteIds: string[], hubId?: string) => Promise<void>;
  onUpdateNotes: (
    noteIds: string[],
    patch: {
      disposition?: NoteDisposition;
      guidelineLines?: import('../../lib/types').GuidelineLine[];
      categoryId?: string | null;
      stockId?: string | null;
      photoSource?: import('../../lib/types').PhotoSource | null;
      labelIds?: string[];
      archived?: boolean;
    },
  ) => Promise<void>;
  onApplyGuidelineBulk: (
    noteIds: string[],
    edit: BulkGuidelineEdit,
  ) => Promise<void>;
  onCreateLabel?: (name: string) => Promise<Label>;
  /** Add a label to notes (merge), instead of replacing. */
  onAddLabel: (noteIds: string[], labelId: string) => Promise<void>;
  onClearLabel: (labelId: string) => void;
  onClearDisposition: () => void;
  onClearCategory: () => void;
  onClearStock: () => void;
  onClearSearch: () => void;
  onClearAllFilters: () => void;
  /** Normalized part-number key when wall is filtered to a family. */
  relatedPartKey?: string | null;
  relatedPartLabel?: string | null;
  onClearRelatedPart?: () => void;
  /** Family size by note id (same part number). */
  relatedCountByNoteId?: Record<string, number>;
  onShowRelated?: (noteId: string) => void;
  /** Used-with neighbor count by note id. */
  usedWithCountByNoteId?: Record<string, number>;
  onShowUsedWith?: (noteId: string) => void;
  /** Similar neighbor count by note id. */
  similarCountByNoteId?: Record<string, number>;
  onShowSimilar?: (noteId: string) => void;
  /** Wall filter: show this note and its used-with neighbors. */
  usedWithHubId?: string | null;
  usedWithHubLabel?: string | null;
  onClearUsedWith?: () => void;
  /** Wall filter: show this note and its similar neighbors. */
  similarHubId?: string | null;
  similarHubLabel?: string | null;
  onClearSimilar?: () => void;
  /** Search hit reason by note id. */
  searchHitReasonByNoteId?: Record<string, SearchHitReason>;
  /** Toast / marker host: part number was copied from a wall card title. */
  onPartNumberCopied?: (noteId: string, partNumber: string) => void;
  /** Note id of the latest part number copied this session. */
  lastCopiedNoteId?: string | null;
  /** Prioritize signing wall preview URLs for viewport-visible images. */
  onRequestWallImageUrl?: (imageId: string) => void;
  /** Bump to clear selection after sidebar drop-assign. */
  selectionClearNonce?: number;
  onNotesDragStart?: () => void;
  /** Drop image files onto the grid to create a note. */
  onDropImages?: (files: File[]) => void;
  /** Attach photos to an existing wall note (no-image → compact “Add photo”). */
  onAddImagesToNote?: (noteId: string, files: File[]) => void;
  /** > 0 while images are being saved (drop / paste create). */
  imageBusyCount?: number;
  /** Note currently receiving uploads — keeps grey media band during capture. */
  imageBusyNoteId?: string | null;
  /** Note ids that should play a capture highlight on the wall. */
  pulseNoteIds?: string[];
  /** Live sync: cards changed by someone else. */
  remotePulseNoteIds?: string[];
  onPulseEnd?: (noteId: string) => void;
}

export function NoteGrid({
  notes,
  labels,
  noteTypes,
  view,
  filterLabelIds,
  filterDisposition,
  filterCategoryId,
  filterStockId,
  search,
  orTerms = [],
  stockLocations,
  cartQuantities,
  createDefaultsSummary,
  onUnpinCreateType,
  onUnpinCreateStock,
  sortedNoteIds,
  showBarcodes,
  showPhotos,
  showDescription,
  showSpecialCase,
  showLabels,
  showAge,
  showTypeChip,
  showStock,
  groupBy = 'none',
  onOpenNote,
  onOpenPhoto,
  canEdit = true,
  canMutateNote,
  onCreateNote,
  onPasteNotes,
  onBrowseNotes,
  onDeleteNotes,
  onRestoreNotes,
  onPurgeNotes,
  onEmptyBin,
  onAddToCart,
  onIncrementCollection,
  onDecrementCollection,
  onLinkNotes,
  onUpdateNotes,
  onApplyGuidelineBulk,
  onCreateLabel,
  onAddLabel,
  onClearLabel,
  onClearDisposition,
  onClearCategory,
  onClearStock,
  onClearSearch,
  onClearAllFilters,
  relatedPartKey = null,
  relatedPartLabel = null,
  onClearRelatedPart,
  relatedCountByNoteId = {},
  onShowRelated,
  usedWithCountByNoteId = {},
  onShowUsedWith,
  similarCountByNoteId = {},
  onShowSimilar,
  usedWithHubId = null,
  usedWithHubLabel = null,
  onClearUsedWith,
  similarHubId = null,
  similarHubLabel = null,
  onClearSimilar,
  searchHitReasonByNoteId = {},
  onPartNumberCopied,
  lastCopiedNoteId = null,
  onRequestWallImageUrl,
  selectionClearNonce = 0,
  onNotesDragStart,
  onDropImages,
  onAddImagesToNote,
  imageBusyCount = 0,
  imageBusyNoteId = null,
  pulseNoteIds = [],
  remotePulseNoteIds = [],
  onPulseEnd,
}: NoteGridProps) {
  const cartJuice = useJuiceBurst();
  const linkJuice = useJuiceBurst();
  const assignJuice = useJuiceBurst();
  const archiveJuice = useJuiceBurst();
  const sortedSet = sortedNoteIds ?? EMPTY_SORTED;
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<BulkMenu>(null);
  const [linkHubNotes, setLinkHubNotes] = useState<NoteWithUrls[] | null>(null);
  const [fabOpen, setFabOpen] = useState(false);
  const [primaryCreate, setPrimaryCreate] = useState<CreateFabAction>(
    loadCreateFabAction,
  );
  const [bulkGuidelineOpen, setBulkGuidelineOpen] = useState(false);
  const [imageDropActive, setImageDropActive] = useState(false);
  /** Group ids the user expanded past the preview strip. */
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(
    () => new Set(),
  );
  /** Collapsed groups show a full row, and at least the minimum preview count. */
  const [groupPreviewCount, setGroupPreviewCount] = useState(
    WALL_GROUP_PREVIEW_LIMIT,
  );
  const groupsRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const ignoreToggleUntil = useRef(0);
  const selectionAnchorId = useRef<string | null>(null);
  const imageDropDepth = useRef(0);
  const selecting = selectedIds.size > 0;
  const imageBusy = imageBusyCount > 0;
  const mayMutate = canMutateNote ?? ((_noteId: string) => canEdit);
  const mutableSelectedIds = [...selectedIds].filter((id) => mayMutate(id));
  const hasMutableSelection = mutableSelectedIds.length > 0;

  useEffect(() => {
    if (selecting) setFabOpen(false);
  }, [selecting]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    selectionAnchorId.current = null;
    setMenu(null);
    setBulkGuidelineOpen(false);
  }, []);

  useEffect(() => {
    if (selectionClearNonce > 0) clearSelection();
  }, [selectionClearNonce, clearSelection]);

  useEffect(() => {
    clearSelection();
  }, [
    view,
    filterLabelIds,
    filterDisposition,
    filterCategoryId,
    filterStockId,
    search,
    orTerms,
    clearSelection,
  ]);

  useEffect(() => {
    function isTypingTarget(target: EventTarget | null) {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (target.isContentEditable) return true;
      return Boolean(target.closest('[contenteditable="true"]'));
    }

    function onKeyDown(e: KeyboardEvent) {
      if (isTypingTarget(e.target)) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        if (!canEdit || notes.length === 0) return;
        e.preventDefault();
        setSelectedIds(new Set(notes.map((n) => n.id)));
        selectionAnchorId.current = notes[0]?.id ?? null;
        setMenu(null);
        return;
      }

      if (e.key !== 'Escape' || selectedIds.size === 0) return;
      if (menu) {
        setMenu(null);
        return;
      }
      clearSelection();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [notes, selectedIds.size, menu, clearSelection, canEdit]);

  useEffect(() => {
    if (!menu) return;
    function onPointerDown(e: PointerEvent) {
      if (!barRef.current?.contains(e.target as Node)) {
        setMenu(null);
      }
    }
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [menu]);

  useEffect(() => {
    const visible = new Set(notes.map((n) => n.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [notes]);

  function enterSelect(noteId: string) {
    // Mobile long-press emits follow-up click/contextmenu that would toggle off.
    ignoreToggleUntil.current = Date.now() + 1200;
    selectionAnchorId.current = noteId;
    setSelectedIds(new Set([noteId]));
    setMenu(null);
  }

  function toggleSelect(noteId: string) {
    if (Date.now() < ignoreToggleUntil.current) return;
    selectionAnchorId.current = noteId;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  }

  function rangeSelect(noteId: string) {
    if (Date.now() < ignoreToggleUntil.current) return;
    const anchorId = selectionAnchorId.current;
    const endIndex = notes.findIndex((n) => n.id === noteId);
    if (endIndex < 0) return;

    if (!anchorId) {
      selectionAnchorId.current = noteId;
      setSelectedIds(new Set([noteId]));
      setMenu(null);
      return;
    }

    const startIndex = notes.findIndex((n) => n.id === anchorId);
    if (startIndex < 0) {
      selectionAnchorId.current = noteId;
      setSelectedIds(new Set([noteId]));
      setMenu(null);
      return;
    }

    const from = Math.min(startIndex, endIndex);
    const to = Math.max(startIndex, endIndex);
    setSelectedIds(new Set(notes.slice(from, to + 1).map((n) => n.id)));
    setMenu(null);
  }

  async function runBulk(
    action: () => Promise<void>,
    options?: { clearAfter?: boolean; celebrate?: 'assign' | 'archive' },
  ) {
    setBusy(true);
    setMenu(null);
    try {
      await action();
      if (options?.celebrate === 'assign') assignJuice.trigger();
      if (options?.celebrate === 'archive') archiveJuice.trigger();
      if (options?.clearAfter) clearSelection();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddToCart() {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    await runBulk(() => onAddToCart(ids), { clearAfter: true });
  }

  async function handleLinkNotes() {
    if (!onLinkNotes) return;
    const ids = [...selectedIds];
    if (ids.length < 2) return;
    if (ids.length > 2) {
      setLinkHubNotes(notes.filter((n) => selectedIds.has(n.id)));
      return;
    }
    await runBulk(() => onLinkNotes(ids), { clearAfter: true });
  }

  async function handlePickLinkHub(hubId: string) {
    if (!onLinkNotes) return;
    const ids = [...selectedIds];
    setLinkHubNotes(null);
    if (ids.length < 2) return;
    await runBulk(() => onLinkNotes(ids, hubId), { clearAfter: true });
  }

  async function handleArchiveSelected(archived: boolean) {
    const ids = mutableSelectedIds;
    if (ids.length === 0) return;
    await runBulk(() => onUpdateNotes(ids, { archived }), {
      clearAfter: true,
      celebrate: 'archive',
    });
  }

  async function handleDelete() {
    const ids = mutableSelectedIds;
    if (ids.length === 0) return;
    await runBulk(() => onDeleteNotes(ids), { clearAfter: true });
  }

  async function handleRestoreSelected() {
    if (!onRestoreNotes) return;
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    await runBulk(() => onRestoreNotes(ids), { clearAfter: true });
  }

  function handlePurgeSelected() {
    if (!onPurgeNotes) return;
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    onPurgeNotes(ids);
  }

  async function applyDisposition(disposition: NoteDisposition) {
    const ids = mutableSelectedIds;
    if (ids.length === 0) return;
    await runBulk(() => onUpdateNotes(ids, { disposition }), {
      celebrate: 'assign',
    });
  }

  async function applyGuidelineBulk(edit: BulkGuidelineEdit) {
    const ids = mutableSelectedIds;
    if (ids.length === 0) return;
    setBulkGuidelineOpen(false);
    setMenu(null);
    await runBulk(() => onApplyGuidelineBulk(ids, edit), {
      celebrate: 'assign',
    });
  }

  async function applyCategory(categoryId: string | null) {
    const ids = mutableSelectedIds;
    if (ids.length === 0) return;
    await runBulk(() => onUpdateNotes(ids, { categoryId }), {
      celebrate: 'assign',
    });
  }

  async function applyStock(stockId: string | null) {
    const ids = mutableSelectedIds;
    if (ids.length === 0) return;
    await runBulk(() => onUpdateNotes(ids, { stockId }), {
      celebrate: 'assign',
    });
  }

  async function applyLabel(labelId: string | null) {
    const ids = mutableSelectedIds;
    if (ids.length === 0) return;
    if (!labelId) {
      await runBulk(() => onUpdateNotes(ids, { labelIds: [] }), {
        celebrate: 'assign',
      });
      return;
    }
    await runBulk(() => onAddLabel(ids, labelId), { celebrate: 'assign' });
  }

  function toggleMenu(next: BulkMenu) {
    setMenu((current) => (current === next ? null : next));
  }

  function handleImageDragEnter(e: React.DragEvent) {
    if (!onDropImages) return;
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    imageDropDepth.current += 1;
    setImageDropActive(true);
  }

  function handleImageDragLeave(e: React.DragEvent) {
    if (!imageDropActive) return;
    e.preventDefault();
    imageDropDepth.current = Math.max(0, imageDropDepth.current - 1);
    if (imageDropDepth.current === 0) setImageDropActive(false);
  }

  function handleImageDragOver(e: React.DragEvent) {
    if (!onDropImages) return;
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleImageDrop(e: React.DragEvent) {
    if (!onDropImages) return;
    e.preventDefault();
    imageDropDepth.current = 0;
    setImageDropActive(false);
    const files = dataTransferImageFiles(e.dataTransfer);
    if (files.length > 0) onDropImages(files);
  }

  function handleCreateFromFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0 || !onDropImages) return;
    onDropImages(files);
  }

  function rememberCreate(action: CreateFabAction) {
    setPrimaryCreate(action);
    saveCreateFabAction(action);
  }

  function runCreate(action: CreateFabAction) {
    rememberCreate(action);
    setFabOpen(false);
    if (action === 'note') {
      onCreateNote?.();
      return;
    }
    if (action === 'paste') {
      onPasteNotes?.();
      return;
    }
    if (action === 'photos') {
      galleryRef.current?.click();
      return;
    }
    cameraRef.current?.click();
  }

  const filterLabels = labels.filter((l) => filterLabelIds.includes(l.id));
  const hasOrTerms = orTerms.length > 0;
  const hasSearch = search.trim().length > 0 || hasOrTerms;
  // Match filtering: include the live draft while list (OR) chips are active.
  const resolvedSearch = resolveListSearch(search, orTerms);
  const searchQuery =
    resolvedSearch.orTerms.length > 0
      ? resolvedSearch.orTerms.join(' ')
      : resolvedSearch.search;
  const searchChipLabel = hasOrTerms
    ? `Search: ${orTerms.length} part${orTerms.length === 1 ? '' : 's'}`
    : `Search: ${search.trim()}`;
  const isBin = view === 'bin';
  const canCreate =
    canEdit && view === 'notes' && !selecting && Boolean(onCreateNote);
  const primaryCreateMeta = createFabMeta(primaryCreate);
  const PrimaryCreateIcon = primaryCreateMeta.Icon;
  const overflowCreate = CREATE_FAB_ACTIONS.filter(
    (action) => action !== primaryCreate,
  );
  const statusText = dispositionLabel(filterDisposition);
  const typeText = categoryLabel(filterCategoryId, noteTypes);
  const stockText = stockLabel(filterStockId, stockLocations);
  const hasFilters = Boolean(
    filterLabelIds.length > 0 ||
      filterDisposition ||
      filterCategoryId ||
      filterStockId ||
      hasSearch ||
      relatedPartKey || usedWithHubId || similarHubId,
  );
  /** Stock (or type) as a place — heading names it instead of “Filtered notes”. */
  const inStockPlace = Boolean(stockText);
  const inTypePlace = Boolean(typeText) && !inStockPlace;
  /** Hide per-card stock while scoped into a stock filter (redundant). */
  const showStockOnCards = showStock && !inStockPlace;
  const sortedLabels = [...labels].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );

  let heading = 'All notes';
  if (view === 'archive') heading = 'Archive';
  else if (isBin) heading = 'Bin';
  else if (relatedPartKey) {
    heading = relatedPartLabel
      ? `Same part # · ${relatedPartLabel}`
      : 'Same part number';
  } else if (similarHubId) {
    heading = similarHubLabel
      ? `Similar · ${similarHubLabel}`
      : 'Similar';
  } else if (usedWithHubId) {
    heading = usedWithHubLabel
      ? `Used with · ${usedWithHubLabel}`
      : 'Used with';
  } else if (inStockPlace && stockText) heading = stockText;
  else if (inTypePlace && typeText) heading = typeText;
  else if (hasFilters) heading = 'Filtered notes';

  let emptyTitle = 'Nothing here yet';
  let emptyText = 'Capture parts with photos to build your wall.';

  if (view === 'archive') {
    emptyTitle = 'Archive is empty';
    emptyText = 'Archived notes will show up here.';
  } else if (isBin) {
    emptyTitle = 'Bin is empty';
    emptyText = 'Notes you remove will show up here until an admin empties the bin.';
  } else if (inStockPlace) {
    emptyTitle = 'Nothing in this stock';
    emptyText = 'Add a part here, or clear the stock filter to see more.';
  } else if (hasFilters) {
    emptyTitle = 'No matching part numbers';
    emptyText = 'Clear filters to see more notes, or adjust search.';
  }

  // Search/archive/bin stay flat. Auto (`none`) uses the complementary axis
  // when exactly one of type/stock filter is active.
  const effectiveGroupBy: WallGroupBy = resolveWallGroupBy({
    groupBy,
    filterCategoryId,
    filterStockId,
    searchActive: hasSearch,
    archive: view === 'archive',
    bin: isBin,
  });
  const wallGroups = useMemo(
    () =>
      groupWallNotes(notes, effectiveGroupBy, noteTypes, stockLocations),
    [notes, effectiveGroupBy, noteTypes, stockLocations],
  );
  const showGroupHeaders = effectiveGroupBy !== 'none';

  // Fresh grouping context → collapse previews again.
  useEffect(() => {
    setExpandedGroupIds(new Set());
  }, [
    effectiveGroupBy,
    filterCategoryId,
    filterStockId,
    view,
    search,
    orTerms,
  ]);

  const toggleGroupExpanded = useCallback((groupId: string) => {
    setExpandedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const root = groupsRef.current;
    if (!root) return;

    const measure = () => {
      const grid = root.querySelector<HTMLElement>('[data-wall-grid]');
      if (!grid) return;
      const tracks = gridTrackCount(
        getComputedStyle(grid).gridTemplateColumns,
      );
      if (tracks < 1) return;
      const next = wallGroupPreviewCount(tracks);
      setGroupPreviewCount((prev) => (prev === next ? prev : next));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [showGroupHeaders, wallGroups.length]);
  /** First couple of rows — eager thumb load (near-viewport for the rest). */
  const priorityImageIds = useMemo(() => {
    const ids = new Set<string>();
    for (const note of notes) {
      if (ids.size >= 24) break;
      ids.add(note.id);
    }
    return ids;
  }, [notes]);

  return (
    <section
      className={`${styles.section} ${
        imageDropActive ? styles.sectionDrop : ''
      }`}
      onDragEnter={handleImageDragEnter}
      onDragLeave={handleImageDragLeave}
      onDragOver={handleImageDragOver}
      onDrop={handleImageDrop}
    >
      {imageDropActive && (
        <div className={styles.dropBanner} aria-live="polite">
          Drop images to create a note
        </div>
      )}
      <div className={styles.toolbar}>
        <div>
          <h2 className={styles.heading}>{heading}</h2>
          <p className={styles.subheading}>
            {notes.length === 0
              ? 'No results'
              : inStockPlace
                ? `${notes.length} note${notes.length === 1 ? '' : 's'} in this stock${
                    hasSearch ||
                    filterLabelIds.length > 0 ||
                    filterDisposition ||
                    filterCategoryId
                      ? ' · filtered'
                      : ''
                  }`
                : `${notes.length} note${notes.length === 1 ? '' : 's'}${
                    hasSearch || hasFilters ? ' found' : ''
                  }`}
            {canEdit &&
              (view === 'notes' || isBin) &&
              !selecting &&
              notes.length > 0 && (
                <span className={styles.hint}>
                  {' '}
                  · Long-press a note to select
                </span>
              )}
          </p>
        </div>
        {isBin && notes.length > 0 && onEmptyBin && !selecting && (
          <button
            type="button"
            className={styles.emptyBinBtn}
            onClick={onEmptyBin}
          >
            <Trash2 size={14} />
            Empty bin
          </button>
        )}
      </div>

      {createDefaultsSummary &&
        (createDefaultsSummary.type || createDefaultsSummary.stock) && (
          <div className={styles.createDefaults} aria-label="Create defaults">
            <Pin size={13} strokeWidth={2.25} aria-hidden />
            <span className={styles.createDefaultsLabel}>New notes</span>
            {createDefaultsSummary.type && (
              <button
                type="button"
                className={styles.createDefaultChip}
                onClick={onUnpinCreateType}
                title="Unpin type create default"
              >
                {createDefaultsSummary.type}
                <X size={12} />
              </button>
            )}
            {createDefaultsSummary.stock && (
              <button
                type="button"
                className={styles.createDefaultChip}
                onClick={onUnpinCreateStock}
                title="Unpin stock create default"
              >
                {createDefaultsSummary.stock}
                <X size={12} />
              </button>
            )}
          </div>
        )}

      {view === 'notes' && hasFilters && (
        <div className={styles.chips} aria-label="Active filters">
          {hasSearch && (
            <button
              type="button"
              className={`${styles.chip} ${styles.chipMeta}`}
              onClick={onClearSearch}
              title="Clear search"
            >
              {searchChipLabel}
              <X size={14} />
            </button>
          )}
          {relatedPartKey && onClearRelatedPart && (
            <button
              type="button"
              className={`${styles.chip} ${styles.chipMeta}`}
              onClick={onClearRelatedPart}
              title="Clear related filter"
            >
              Same part #: {relatedPartLabel || relatedPartKey}
              <X size={14} />
            </button>
          )}
          {similarHubId && onClearSimilar && (
            <button
              type="button"
              className={`${styles.chip} ${styles.chipMeta}`}
              onClick={onClearSimilar}
              title="Clear similar filter"
            >
              Similar: {similarHubLabel || 'linked notes'}
              <X size={14} />
            </button>
          )}
          {usedWithHubId && onClearUsedWith && (
            <button
              type="button"
              className={`${styles.chip} ${styles.chipMeta}`}
              onClick={onClearUsedWith}
              title="Clear used-with filter"
            >
              Used with: {usedWithHubLabel || 'linked notes'}
              <X size={14} />
            </button>
          )}
          {SHOW_GUIDELINES && statusText && (
            <button
              type="button"
              className={`${styles.chip} ${styles.chipMeta}`}
              onClick={onClearDisposition}
            >
              {statusText}
              <X size={14} />
            </button>
          )}
          {typeText && (
            <button
              type="button"
              className={`${styles.chip} ${styles.chipMeta}`}
              onClick={onClearCategory}
            >
              {typeText}
              <X size={14} />
            </button>
          )}
          {stockText && (
            <button
              type="button"
              className={`${styles.chip} ${styles.chipMeta} ${styles.chipPlace}`}
              onClick={onClearStock}
              title="Leave stock"
            >
              {stockText}
              <X size={14} />
            </button>
          )}
          {filterLabels.length > 0 &&
            (statusText ||
              typeText ||
              stockText ||
                      hasSearch) && (
              <span className={styles.chipDivider} aria-hidden />
            )}
          {[...filterLabels]
            .sort((a, b) =>
              a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
            )
            .map((label) => (
              <button
                key={label.id}
                type="button"
                className={`${styles.chip} ${styles.chipTag}`}
                onClick={() => onClearLabel(label.id)}
              >
                #{label.name}
                <X size={14} />
              </button>
            ))}
          <button
            type="button"
            className={styles.clearAll}
            onClick={onClearAllFilters}
          >
            Clear all
          </button>
        </div>
      )}

      {notes.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>{emptyTitle}</p>
          <p className={styles.emptyText}>{emptyText}</p>
          {view === 'notes' && hasFilters && (
            <button
              type="button"
              className={styles.emptyCta}
              onClick={
                inStockPlace &&
                !hasSearch &&
                !relatedPartKey &&
                !usedWithHubId &&
                !similarHubId &&
                !statusText &&
                !typeText &&
                filterLabels.length === 0
                  ? onClearStock
                  : onClearAllFilters
              }
            >
              {inStockPlace &&
              !hasSearch &&
              !relatedPartKey &&
              !usedWithHubId &&
              !similarHubId &&
              !statusText &&
              !typeText &&
              filterLabels.length === 0
                ? 'Leave stock'
                : 'Clear filters'}
            </button>
          )}
          {view === 'notes' && !hasFilters && canEdit && onCreateNote && (
            <button
              type="button"
              className={styles.emptyCta}
              onClick={onCreateNote}
            >
              Add photo notes
            </button>
          )}
          {(view === 'archive' || isBin) && onBrowseNotes && (
            <button
              type="button"
              className={styles.emptyCta}
              onClick={onBrowseNotes}
            >
              Browse notes
            </button>
          )}
        </div>
      ) : showGroupHeaders ? (
        <div className={styles.groups} ref={groupsRef}>
          {wallGroups.map((group) => {
            const overflow = group.notes.length - groupPreviewCount;
            const expanded = expandedGroupIds.has(group.id);
            const truncated = overflow > 0 && !expanded;
            const visibleNotes = truncated
              ? group.notes.slice(0, groupPreviewCount)
              : group.notes;
            return (
              <section
                key={group.id}
                className={styles.group}
                aria-labelledby={`wall-group-${group.id}`}
              >
                <header className={styles.groupHeader}>
                  <h3
                    id={`wall-group-${group.id}`}
                    className={styles.groupTitle}
                  >
                    {group.label}
                  </h3>
                  <span className={styles.groupCount}>{group.notes.length}</span>
                </header>
                <div
                  id={`wall-group-grid-${group.id}`}
                  className={styles.grid}
                  data-wall-grid=""
                >
                  {visibleNotes.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      labels={labels}
                      noteTypes={noteTypes}
                      stockLocations={stockLocations}
                      selecting={canEdit && selecting}
                      selected={canEdit && selectedIds.has(note.id)}
                      cartQuantity={cartQuantities[note.id] ?? 0}
                      sorted={sortedSet.has(note.id)}
                      showBarcodes={showBarcodes}
                      showPhotos={showPhotos}
                      showDescription={showDescription}
                      showSpecialCase={showSpecialCase}
                      showLabels={showLabels}
                      showAge={showAge}
                      showTypeChip={showTypeChip}
                      showStock={showStockOnCards}
                      onOpen={onOpenNote}
                      onOpenPhoto={onOpenPhoto}
                      onToggleSelect={canEdit ? toggleSelect : () => {}}
                      onEnterSelect={canEdit ? enterSelect : () => {}}
                      onRangeSelect={canEdit ? rangeSelect : () => {}}
                      onAssignDisposition={
                        SHOW_GUIDELINES && mayMutate(note.id)
                          ? (noteId, value) =>
                              void onUpdateNotes([noteId], {
                                disposition: value,
                              })
                          : undefined
                      }
                      onAssignGuidelineLines={
                        SHOW_GUIDELINES && mayMutate(note.id)
                          ? (noteId, lines) =>
                              void onUpdateNotes([noteId], {
                                guidelineLines: lines,
                              })
                          : undefined
                      }
                      onAssignCategory={
                        mayMutate(note.id)
                          ? (noteId, value) =>
                              void onUpdateNotes([noteId], {
                                categoryId: value,
                              })
                          : undefined
                      }
                      onAssignStock={
                        mayMutate(note.id)
                          ? (noteId, value) =>
                              void onUpdateNotes([noteId], { stockId: value })
                          : undefined
                      }
                      onAssignLabels={
                        mayMutate(note.id)
                          ? (noteId, labelIds) =>
                              void onUpdateNotes([noteId], { labelIds })
                          : undefined
                      }
                      onAssignPhotoSource={
                        mayMutate(note.id)
                          ? (noteId, value) =>
                              void onUpdateNotes([noteId], {
                                photoSource: value,
                              })
                          : undefined
                      }
                      onCreateLabel={
                        mayMutate(note.id) ? onCreateLabel : undefined
                      }
                      dragNoteIds={
                        selectedIds.has(note.id) ? [...selectedIds] : undefined
                      }
                      onNotesDragStart={onNotesDragStart}
                      pulse={pulseNoteIds.includes(note.id)}
                      remotePulse={remotePulseNoteIds.includes(note.id)}
                      onPulseEnd={onPulseEnd}
                      searchQuery={searchQuery}
                      relatedCount={relatedCountByNoteId[note.id] ?? 0}
                      onShowRelated={onShowRelated}
                      usedWithCount={usedWithCountByNoteId[note.id] ?? 0}
                      onShowUsedWith={onShowUsedWith}
                      similarCount={similarCountByNoteId[note.id] ?? 0}
                      onShowSimilar={onShowSimilar}
                      searchHitReason={searchHitReasonByNoteId[note.id] ?? null}
                      onPartNumberCopied={onPartNumberCopied}
                      partNumberCopied={lastCopiedNoteId === note.id}
                      priorityImage={priorityImageIds.has(note.id)}
                      onRequestWallImageUrl={onRequestWallImageUrl}
                      imagePending={
                        imageBusyCount > 0 && imageBusyNoteId === note.id
                      }
                      onAddImages={
                        !isBin &&
                        mayMutate(note.id) &&
                        onAddImagesToNote
                          ? (files) => onAddImagesToNote(note.id, files)
                          : undefined
                      }
                      onIncrementCollection={
                        !isBin && onIncrementCollection
                          ? (noteId) => void onIncrementCollection(noteId)
                          : undefined
                      }
                      onDecrementCollection={
                        !isBin && onDecrementCollection
                          ? (noteId) => void onDecrementCollection(noteId)
                          : undefined
                      }
                    />
                  ))}
                </div>
                {overflow > 0 && (
                  <button
                    type="button"
                    className={styles.groupMore}
                    onClick={() => toggleGroupExpanded(group.id)}
                    aria-expanded={expanded}
                    aria-controls={`wall-group-grid-${group.id}`}
                  >
                    {expanded ? (
                      <>
                        Show less
                        <ChevronUp size={16} aria-hidden />
                      </>
                    ) : (
                      <>
                        See more ({overflow})
                        <ChevronDown size={16} aria-hidden />
                      </>
                    )}
                  </button>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className={styles.grid}>
          {notes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              labels={labels}
              noteTypes={noteTypes}
              stockLocations={stockLocations}
              selecting={canEdit && selecting}
              selected={canEdit && selectedIds.has(note.id)}
              cartQuantity={cartQuantities[note.id] ?? 0}
              sorted={sortedSet.has(note.id)}
              showBarcodes={showBarcodes}
              showPhotos={showPhotos}
              showDescription={showDescription}
              showSpecialCase={showSpecialCase}
              showLabels={showLabels}
              showAge={showAge}
              showTypeChip={showTypeChip}
              showStock={showStockOnCards}
              onOpen={onOpenNote}
              onOpenPhoto={onOpenPhoto}
              onToggleSelect={canEdit ? toggleSelect : () => {}}
              onEnterSelect={canEdit ? enterSelect : () => {}}
              onRangeSelect={canEdit ? rangeSelect : () => {}}
              onAssignDisposition={
                SHOW_GUIDELINES && mayMutate(note.id)
                  ? (noteId, value) =>
                      void onUpdateNotes([noteId], { disposition: value })
                  : undefined
              }
              onAssignGuidelineLines={
                SHOW_GUIDELINES && mayMutate(note.id)
                  ? (noteId, lines) =>
                      void onUpdateNotes([noteId], { guidelineLines: lines })
                  : undefined
              }
              onAssignCategory={
                mayMutate(note.id)
                  ? (noteId, value) =>
                      void onUpdateNotes([noteId], { categoryId: value })
                  : undefined
              }
              onAssignStock={
                mayMutate(note.id)
                  ? (noteId, value) =>
                      void onUpdateNotes([noteId], { stockId: value })
                  : undefined
              }
              onAssignLabels={
                mayMutate(note.id)
                  ? (noteId, labelIds) =>
                      void onUpdateNotes([noteId], { labelIds })
                  : undefined
              }
              onAssignPhotoSource={
                mayMutate(note.id)
                  ? (noteId, value) =>
                      void onUpdateNotes([noteId], { photoSource: value })
                  : undefined
              }
              onCreateLabel={mayMutate(note.id) ? onCreateLabel : undefined}
              dragNoteIds={
                selectedIds.has(note.id) ? [...selectedIds] : undefined
              }
              onNotesDragStart={onNotesDragStart}
              pulse={pulseNoteIds.includes(note.id)}
              remotePulse={remotePulseNoteIds.includes(note.id)}
              onPulseEnd={onPulseEnd}
              searchQuery={searchQuery}
              relatedCount={relatedCountByNoteId[note.id] ?? 0}
              onShowRelated={onShowRelated}
              usedWithCount={usedWithCountByNoteId[note.id] ?? 0}
              onShowUsedWith={onShowUsedWith}
              similarCount={similarCountByNoteId[note.id] ?? 0}
              onShowSimilar={onShowSimilar}
              searchHitReason={searchHitReasonByNoteId[note.id] ?? null}
              onPartNumberCopied={onPartNumberCopied}
              partNumberCopied={lastCopiedNoteId === note.id}
              priorityImage={priorityImageIds.has(note.id)}
              onRequestWallImageUrl={onRequestWallImageUrl}
              imagePending={
                imageBusyCount > 0 && imageBusyNoteId === note.id
              }
              onAddImages={
                !isBin && mayMutate(note.id) && onAddImagesToNote
                  ? (files) => onAddImagesToNote(note.id, files)
                  : undefined
              }
              onIncrementCollection={
                !isBin && onIncrementCollection
                  ? (noteId) => void onIncrementCollection(noteId)
                  : undefined
              }
              onDecrementCollection={
                !isBin && onDecrementCollection
                  ? (noteId) => void onDecrementCollection(noteId)
                  : undefined
              }
            />
          ))}
        </div>
      )}

      {canEdit && selecting && (
        <div
          ref={barRef}
          className={styles.selectionBar}
          role="toolbar"
          aria-label="Selection"
        >
          <div className={styles.selectionMeta}>
            <p className={styles.selectionCount}>
              {selectedIds.size} selected
            </p>
            <p className={styles.selectionHint}>
              {isBin
                ? 'Restore notes or delete them forever'
                : SHOW_GUIDELINES
                  ? 'Assign below, or drag onto Type, Stock, or Guideline'
                  : 'Assign below, or drag onto Type or Stock'}
            </p>
          </div>

          <div className={styles.selectionActions}>
            {isBin ? (
              <>
                <button
                  type="button"
                  className={styles.selectionAction}
                  onClick={() => void handleRestoreSelected()}
                  disabled={busy || selectedIds.size === 0}
                >
                  <RotateCcw size={14} />
                  Restore
                </button>
                <button
                  type="button"
                  className={styles.selectionDelete}
                  onClick={handlePurgeSelected}
                  disabled={busy || selectedIds.size === 0}
                >
                  <Trash2 size={16} />
                  {busy ? 'Working…' : 'Delete forever'}
                </button>
              </>
            ) : (
              <>
            <div className={styles.menuWrap}>
              <button
                type="button"
                className={`${styles.selectionAction} ${
                  menu === 'assign' ? styles.selectionActionOpen : ''
                } ${assignJuice.bursting ? styles.selectionActionJuice : ''}`}
                onClick={() => toggleMenu('assign')}
                disabled={busy || !hasMutableSelection}
                aria-expanded={menu === 'assign'}
                title={
                  hasMutableSelection
                    ? undefined
                    : 'You can only edit notes you created'
                }
              >
                Assign
              </button>
              {menu === 'assign' && (
                <div className={styles.assignSheet} role="menu">
                  {SHOW_GUIDELINES && (
                    <>
                      <p className={styles.assignSection}>Guideline</p>
                      <button
                        type="button"
                        className={styles.menuItem}
                        role="menuitem"
                        disabled={busy}
                        onClick={() => {
                          setMenu(null);
                          setBulkGuidelineOpen(true);
                        }}
                      >
                        Edit rules…
                      </button>
                      <button
                        type="button"
                        className={styles.menuItem}
                        role="menuitem"
                        disabled={busy}
                        onClick={() => void applyDisposition('none')}
                      >
                        Clear all guidelines
                      </button>
                    </>
                  )}
                  <p className={styles.assignSection}>Type</p>
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    disabled={busy}
                    onClick={() => void applyCategory(null)}
                  >
                    No type
                  </button>
                  {rootNoteTypes(noteTypes).map((option) => {
                    const subtypes = childNoteTypes(noteTypes, option.id);
                    return (
                      <div key={option.id}>
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          disabled={busy}
                          onClick={() => void applyCategory(option.id)}
                        >
                          {option.name}
                        </button>
                        {subtypes.map((subtype) => (
                          <button
                            key={subtype.id}
                            type="button"
                            className={`${styles.menuItem} ${styles.menuItemNested}`}
                            role="menuitem"
                            disabled={busy}
                            onClick={() => void applyCategory(subtype.id)}
                          >
                            {subtype.name}
                          </button>
                        ))}
                      </div>
                    );
                  })}
                  <p className={styles.assignSection}>Stock</p>
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    disabled={busy}
                    onClick={() => void applyStock(null)}
                  >
                    No stock
                  </button>
                  {stockLocations.length === 0 ? (
                    <p className={styles.menuEmpty}>No stock yet</p>
                  ) : (
                    stockLocations.map((stock) => (
                      <button
                        key={stock.id}
                        type="button"
                        className={styles.menuItem}
                        role="menuitem"
                        disabled={busy}
                        onClick={() => void applyStock(stock.id)}
                      >
                        {stock.name}
                      </button>
                    ))
                  )}
                  <p className={styles.assignSection}>Label</p>
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    disabled={busy}
                    onClick={() => void applyLabel(null)}
                  >
                    Clear labels
                  </button>
                  {sortedLabels.length === 0 ? (
                    <p className={styles.menuEmpty}>No labels yet</p>
                  ) : (
                    sortedLabels.map((label) => (
                      <button
                        key={label.id}
                        type="button"
                        className={styles.menuItem}
                        role="menuitem"
                        disabled={busy}
                        onClick={() => void applyLabel(label.id)}
                      >
                        Add #{label.name}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className={`${styles.selectionAction} ${
                cartJuice.bursting ? styles.selectionActionJuice : ''
              }`}
              onClick={() => {
                cartJuice.trigger();
                void handleAddToCart();
              }}
              disabled={busy}
            >
              <Layers size={14} />
              Add to collection
            </button>

            {onLinkNotes && selectedIds.size >= 2 && (
              <button
                type="button"
                className={`${styles.selectionAction} ${
                  linkJuice.bursting ? styles.selectionActionJuice : ''
                }`}
                onClick={() => {
                  linkJuice.trigger();
                  void handleLinkNotes();
                }}
                disabled={busy}
              >
                <Link2 size={14} />
                Link
              </button>
            )}

            <button
              type="button"
              className={`${styles.selectionAction} ${
                archiveJuice.bursting ? styles.selectionActionJuice : ''
              }`}
              onClick={() => {
                void handleArchiveSelected(view !== 'archive');
              }}
              disabled={busy || !hasMutableSelection}
              title={
                hasMutableSelection
                  ? undefined
                  : 'You can only edit notes you created'
              }
            >
              {view === 'archive' ? (
                <ArchiveRestore size={14} />
              ) : (
                <Archive size={14} />
              )}
              {view === 'archive' ? 'Unarchive' : 'Archive'}
            </button>

            <button
              type="button"
              className={styles.selectionDelete}
              onClick={() => void handleDelete()}
              disabled={busy || !hasMutableSelection}
              title={
                hasMutableSelection
                  ? undefined
                  : 'You can only bin notes you created'
              }
            >
              <Trash2 size={16} />
              {busy ? 'Working…' : 'Bin'}
            </button>
              </>
            )}
          </div>

          <button
            type="button"
            className={styles.selectionCancel}
            onClick={clearSelection}
            disabled={busy}
          >
            Cancel
          </button>
        </div>
      )}

      {canCreate && (
        <div className={styles.fabStack}>
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={handleCreateFromFiles}
          />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={handleCreateFromFiles}
          />
          {fabOpen &&
            overflowCreate.map((action) => {
              const meta = createFabMeta(action);
              return (
                <button
                  key={action}
                  type="button"
                  className={styles.fabSecondary}
                  onClick={() => runCreate(action)}
                  aria-label={meta.label}
                  title={meta.title}
                  disabled={
                    imageBusy ||
                    ((action === 'photos' || action === 'camera') &&
                      !onDropImages)
                  }
                >
                  <meta.Icon size={20} strokeWidth={2.25} />
                </button>
              );
            })}
          <button
            type="button"
            className={styles.fabSecondary}
            onClick={() => setFabOpen((open) => !open)}
            aria-label={fabOpen ? 'Hide create options' : 'More create options'}
            aria-expanded={fabOpen}
            title={fabOpen ? 'Hide options' : 'More create options'}
            disabled={imageBusy}
          >
            <ChevronUp
              size={20}
              strokeWidth={2.25}
              style={{
                /* Closed: point up (options expand upward). Open: point down. */
                transform: fabOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: 'transform 160ms ease',
              }}
            />
          </button>
          <button
            type="button"
            className={styles.fab}
            onClick={() => runCreate(primaryCreate)}
            aria-label={primaryCreateMeta.label}
            title={primaryCreateMeta.title}
            disabled={
              imageBusy ||
              ((primaryCreate === 'photos' || primaryCreate === 'camera') &&
                !onDropImages)
            }
          >
            <PrimaryCreateIcon size={24} strokeWidth={2.25} />
          </button>
        </div>
      )}

      {SHOW_GUIDELINES && bulkGuidelineOpen && hasMutableSelection && (
        <BulkGuidelineDialog
          notes={notes.filter((note) => mutableSelectedIds.includes(note.id))}
          onApply={(edit) => void applyGuidelineBulk(edit)}
          onClose={() => setBulkGuidelineOpen(false)}
        />
      )}
      {linkHubNotes && linkHubNotes.length > 2 && (
        <LinkHubDialog
          notes={linkHubNotes}
          onPick={(hubId) => void handlePickLinkHub(hubId)}
          onClose={() => setLinkHubNotes(null)}
        />
      )}
    </section>
  );
}
