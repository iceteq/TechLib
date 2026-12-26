import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadViewPrefs, saveViewPrefs } from '../lib/viewPrefs';
import { prefetchImages } from '../lib/prefetchImages';
import {
  NOTE_PREVIEW_IMAGE_LIMIT,
  REMOTE_WALL_PULSE_CAP,
  SHOW_GUIDELINES,
  SHOW_NOTE_AUTHOR,
  SHOW_ONLINE_PRESENCE,
  SHOW_REACTIONS,
  SHOW_REMOTE_WALL_PULSE,
  SHOW_SORTED,
} from '../lib/config';
import { authorLabelForUser } from '../lib/authorLabel';
import { useLibraryPresence } from '../lib/useLibraryPresence';
import {
  loadCreateDefaults,
  resolveCreateMeta,
  saveCreateDefaults,
  type CreateDefaults,
} from '../lib/createDefaults';
import {
  loadFilterSession,
  saveFilterSession,
} from '../lib/filterSession';
import { AppShell } from '../features/shell/AppShell';
import { PresenceStrip } from '../features/shell/PresenceStrip';
import { Sidebar } from '../features/shell/Sidebar';
import { CollectionView } from '../features/notes/CollectionView';
import { WallPhotoViewer } from '../features/images/WallPhotoViewer';
import { NoteGrid } from '../features/notes/NoteGrid';
import { PasteNotesDialog } from '../features/notes/PasteNotesDialog';
import { ImportBurst } from '../features/notes/ImportBurst';
import { UndoToast } from '../features/notes/UndoToast';
import { EmptyBinDialog } from '../features/notes/EmptyBinDialog';
import { SaveConflictDialog } from '../features/notes/SaveConflictDialog';
import { StockChoiceDialog } from '../features/notes/StockChoiceDialog';
import type {
  CartItem,
  Label,
  NoteLink,
  Reaction,
  ReactionEmoji,
  StockLocation,
  NoteBackground,
  NoteDisposition,
  NoteType,
  NotesView,
  NoteWithUrls,
} from '../lib/types';
import { DISPOSITIONS, UNSET_STOCK_FILTER } from '../lib/types';
import {
  categoryLabel,
  countNotesByLabel,
  countNotesByStock,
  countNotesByType,
  dispositionLabel,
  filterNotes,
  noteIsSorted,
  resolveListSearch,
  searchHitReason,
  stockLabel,
  type SearchHitReason,
} from '../lib/searchNotes';
import { noteTypeDeleteIds, noteTypePathLabel } from '../lib/noteTypes';
import { loadRecentOpens, touchRecentOpen } from '../lib/recentOpens';
import { compareWallNotes, sortWallNotes } from '../lib/sortWallNotes';
import { noteActivityAt, patchBumpsWallActivity } from '../lib/noteActivity';
import { buildNoteBrowseOrder, wrapIndex } from '../lib/noteBrowseOrder';
import {
  relatedIdsFromLinks,
  usedWithCountByNoteId,
} from '../lib/noteLinks';
import {
  normalizePartNumber,
  noteMatchesPartNumberKey,
  partNumberFamilyCount,
  partNumberLabel,
  relatedIdsByPartNumber,
} from '../lib/partNumber';
import type { RelatedNoteEntry } from '../features/notes/RelatedSection';

import type { PastedNoteDraft } from '../lib/parsePastedNotes';
import {
  describeNoteAssign,
  noteAssignPatch,
  type NoteAssignTarget,
} from '../lib/noteDrag';
import {
  normalizeGuidelineLines,
  primaryDispositionFromLines,
  resolveGuidelineLines,
  upsertGuidelineLineByWhen,
} from '../lib/guidelineLines';
import type { BulkGuidelineEdit } from '../features/notes/BulkGuidelineDialog';
import type { GuidelineLine } from '../lib/types';
import { clipboardImageFiles } from '../lib/imageFiles';
import * as store from '../lib/notesStore';
import { setImageResignHandler } from '../lib/imageUrlRecovery';
import { isCloudConfigured } from '../lib/supabaseClient';
import { signOutCloud } from '../features/auth/AuthGate';
import { MembersDialog } from '../features/auth/MembersDialog';
import type { Session } from '@supabase/supabase-js';
import {
  canEditLibrary,
  canManageSharedTaxonomy,
  canMutateNote,
  ensureWorkspaceMembership,
  isLibraryAdmin,
  listLibraryMemberLabels,
  LOCAL_MEMBERSHIP,
  type WorkspaceMembership,
} from '../lib/workspace';
import { formatLockHolderLabel } from '../lib/noteEditLock';
import { useNoteEditLock } from '../lib/useNoteEditLock';
import { isNoteUpdateConflictError } from '../lib/noteUpdateConflict';
import {
  findStockLocationByName,
  guessStockFromPartNumber,
} from '../lib/stockFromPartNumber';
import {
  mergeRemoteNotesIntoBin,
  mergeRemoteNotesIntoWall,
} from '../lib/mergeRemoteNotes';
import { useLiveLibrarySync } from '../lib/useLiveLibrarySync';

type NoteMetaPatch = {
  title?: string;
  onPartNumber?: string;
  description?: string;
  background?: NoteBackground;
  labelIds?: string[];
  pinned?: boolean;
  archived?: boolean;
  disposition?: NoteDisposition;
  guidelineLines?: GuidelineLine[];
  categoryId?: string | null;
  stockId?: string | null;
  stockManual?: boolean;
  photoSource?: import('../lib/types').PhotoSource | null;
  specialCase?: string;
  askItems?: import('../lib/types').NoteAskItem[];
};

type SaveConflictState = {
  noteId: string;
  serverNote: NoteWithUrls;
  pendingPatch: NoteMetaPatch;
  localBefore: NoteWithUrls;
};

type NoteFieldPatch = {
  disposition?: NoteDisposition;
  guidelineLines?: import('../lib/types').GuidelineLine[];
  categoryId?: string | null;
  stockId?: string | null;
  photoSource?: import('../lib/types').PhotoSource | null;
  labelIds?: string[];
  archived?: boolean;
};

type UndoAction =
  | { kind: 'import'; ids: string[] }
  | { kind: 'delete'; ids: string[] }
  | {
      kind: 'patch';
      message: string;
      before: Array<{ id: string; patch: NoteFieldPatch }>;
    }
  | { kind: 'cart-clear'; items: CartItem[] }
  | { kind: 'note-link'; pairs: NoteLink[] }
  | { kind: 'note-unlink'; pairs: NoteLink[] }
  | { kind: 'similar-link'; pairs: NoteLink[] }
  | { kind: 'similar-unlink'; pairs: NoteLink[] };

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

/** Create meta: sticky pins, overridden by active browse stock/type scope. */
function createMetaFromDefaults(
  defaults: CreateDefaults,
  filters?: { categoryId?: string | null; stockId?: string | null },
): {
  disposition: NoteDisposition;
  categoryId: string | null;
  stockId: string | null;
} {
  const resolved = resolveCreateMeta(defaults, filters);
  return {
    disposition: 'none',
    categoryId: resolved.categoryId,
    stockId: resolved.stockId,
  };
}

function snapshotNotePatch(
  note: NoteWithUrls,
  patch: NoteFieldPatch,
): NoteFieldPatch {
  const before: NoteFieldPatch = {};
  if (patch.disposition !== undefined) {
    before.disposition = note.disposition ?? 'none';
  }
  if (patch.guidelineLines !== undefined) {
    before.guidelineLines = note.guidelineLines ?? [];
  }
  if ('categoryId' in patch) {
    before.categoryId = note.categoryId;
  }
  if ('stockId' in patch) {
    before.stockId = note.stockId;
  }
  if ('photoSource' in patch) {
    before.photoSource = note.photoSource ?? null;
  }
  if (patch.labelIds !== undefined) {
    before.labelIds = [...note.labelIds];
  }
  if (patch.archived !== undefined) {
    before.archived = note.archived;
  }
  return before;
}

function describeBulkPatch(
  count: number,
  patch: NoteFieldPatch,
  noteTypes: NoteType[],
  stockLocations: StockLocation[],
): string {
  const noteWord = count === 1 ? 'note' : 'notes';
  if (patch.disposition !== undefined) {
    if (patch.disposition === 'none') {
      return `Cleared Guideline on ${count} ${noteWord}`;
    }
    const short =
      DISPOSITIONS.find((d) => d.id === patch.disposition)?.short ||
      patch.disposition;
    return `Set Guideline to “${short}” on ${count} ${noteWord}`;
  }
  if (patch.guidelineLines !== undefined) {
    const n = patch.guidelineLines.length;
    if (n === 0) {
      return `Cleared Guideline on ${count} ${noteWord}`;
    }
    return `Updated Guideline (${n} rule${n === 1 ? '' : 's'}) on ${count} ${noteWord}`;
  }
  if ('categoryId' in patch) {
    if (!patch.categoryId) {
      return `Cleared Type on ${count} ${noteWord}`;
    }
    const name =
      noteTypePathLabel(noteTypes, patch.categoryId) ?? 'Type';
    return `Set Type to “${name}” on ${count} ${noteWord}`;
  }
  if ('stockId' in patch) {
    if (!patch.stockId) {
      return `Cleared Stock on ${count} ${noteWord}`;
    }
    const name =
      stockLocations.find((s) => s.id === patch.stockId)?.name ?? 'Stock';
    return `Set Stock to “${name}” on ${count} ${noteWord}`;
  }
  if ('photoSource' in patch) {
    if (!patch.photoSource) {
      return `Cleared photo source on ${count} ${noteWord}`;
    }
    const short =
      patch.photoSource === 'po'
        ? 'PO'
        : patch.photoSource === 'pick'
          ? 'Pick'
          : 'Return';
    return `Set photo source to “${short}” on ${count} ${noteWord}`;
  }
  if (patch.labelIds !== undefined) {
    if (patch.labelIds.length === 0) {
      return `Cleared labels on ${count} ${noteWord}`;
    }
    return `Set label on ${count} ${noteWord}`;
  }
  if (patch.archived !== undefined) {
    return patch.archived
      ? `Archived ${count} ${noteWord}`
      : `Unarchived ${count} ${noteWord}`;
  }
  return `Updated ${count} ${noteWord}`;
}

export default function App({ session }: { session: Session | null }) {
  const [membership, setMembership] = useState<WorkspaceMembership | null>(
    isCloudConfigured() ? null : LOCAL_MEMBERSHIP,
  );
  const membershipRef = useRef(membership);
  membershipRef.current = membership;
  /** userId → email for open-note author labels. */
  const [memberEmailByUserId, setMemberEmailByUserId] = useState<
    Map<string, string>
  >(() => new Map());
  const [membersOpen, setMembersOpen] = useState(false);
  const [wallBackfillBusy, setWallBackfillBusy] = useState(false);
  const [saveConflict, setSaveConflict] = useState<SaveConflictState | null>(
    null,
  );
  const [saveConflictBusy, setSaveConflictBusy] = useState(false);
  const [stockChoice, setStockChoice] = useState<{
    noteId: string;
    partNumber: string;
    customer: string;
    incident: string;
    installation: string;
  } | null>(null);
  const [stockChoiceBusy, setStockChoiceBusy] = useState(false);
  /** Bumps to remount the open note view after Reload so drafts match server. */
  const [editorEpoch, setEditorEpoch] = useState(0);
  /** Serialize per-note saves so title+description blurs don't false-conflict. */
  const noteSaveChainRef = useRef(new Map<string, Promise<unknown>>());
  const knownUpdatedAtIsoRef = useRef(new Map<string, string>());
  /** Local mode has no updatedAtIso — keep the latest ms version for queued saves. */
  const knownUpdatedAtRef = useRef(new Map<string, number>());
  const canEdit = canEditLibrary(membership?.role);
  const isAdmin = isLibraryAdmin(membership?.role);
  const userId = membership?.userId;
  const noteMutable = (createdBy: string | null | undefined) =>
    canMutateNote(membership?.role, userId, createdBy);

  async function handleBackfillWallThumbs() {
    if (!isAdmin || wallBackfillBusy) return;
    setWallBackfillBusy(true);
    setNotice('Optimizing wall photos…');
    try {
      const result = await store.backfillWallThumbs((progress) => {
        if (progress.total === 0) return;
        setNotice(
          `Optimizing photos ${progress.done}/${progress.total}…`,
        );
      });
      setNotice(
        result.total === 0
          ? 'No photos to optimize'
          : `Wall thumbs: ${result.created} created, ${result.skipped} already done` +
              (result.failed ? `, ${result.failed} failed` : ''),
      );
      // Refresh signed preview URLs onto the wall.
      const gen = ++thumbResolveGen.current;
      void store
        .resolveWallThumbs(notesRef.current, (partial) => {
          if (gen !== thumbResolveGen.current) return;
          setNotes((prev) => {
            const imagesById = new Map(
              partial.map((note) => [note.id, note.images]),
            );
            return prev.map((note) => {
              const images = imagesById.get(note.id);
              return images ? { ...note, images } : note;
            });
          });
        })
        .catch(() => {});
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : 'Wall thumb backfill failed',
      );
    } finally {
      setWallBackfillBusy(false);
    }
  }

  const [notes, setNotes] = useState<NoteWithUrls[]>([]);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  /** Soft-deleted notes for the admin Bin (separate from the wall list). */
  const [binnedNotes, setBinnedNotes] = useState<NoteWithUrls[]>([]);
  const binnedNotesRef = useRef(binnedNotes);
  binnedNotesRef.current = binnedNotes;
  const [binPurgeIds, setBinPurgeIds] = useState<string[] | null>(null);
  const [binPurgeBusy, setBinPurgeBusy] = useState(false);
  /** Cursor for incremental live sync (`notes.updated_at`). */
  const lastSyncIsoRef = useRef<string | null>(null);
  const activeNoteIdRef = useRef<string | null>(null);
  /** Ignore stale progressive thumb batches after a newer refresh. */
  const thumbResolveGen = useRef(0);
  const [labels, setLabels] = useState<Label[]>([]);
  const [noteTypes, setNoteTypes] = useState<NoteType[]>([]);
  const [stockLocations, setStockLocations] = useState<StockLocation[]>([]);
  const stockLocationsRef = useRef(stockLocations);
  stockLocationsRef.current = stockLocations;
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [noteLinks, setNoteLinks] = useState<NoteLink[]>([]);
  const [similarLinks, setSimilarLinks] = useState<NoteLink[]>([]);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const initialSession = useMemo(() => loadFilterSession(), []);
  const [view, setView] = useState<NotesView>(initialSession.view);
  const [filterLabelIds, setFilterLabelIds] = useState<string[]>(
    initialSession.labelIds,
  );
  const [filterDisposition, setFilterDisposition] =
    useState<NoteDisposition | null>(
      SHOW_GUIDELINES ? initialSession.disposition : null,
    );
  /** Disposition filter is inert while guidelines UI is hidden. */
  const activeDispositionFilter = SHOW_GUIDELINES ? filterDisposition : null;
  const [filterCategoryId, setFilterCategoryId] = useState<string | null>(
    initialSession.categoryId,
  );
  const [filterStockId, setFilterStockId] = useState<string | null>(
    initialSession.stockId,
  );
  const [search, setSearch] = useState(initialSession.search);
  const [orTerms, setOrTerms] = useState<string[]>(initialSession.orTerms);
  /** Wall filter: show only notes with this normalized part number. */
  const [relatedPartKey, setRelatedPartKey] = useState<string | null>(null);
  const [relatedPartLabel, setRelatedPartLabel] = useState<string | null>(null);
  /** Wall filter: hub note plus its used-with neighbors. */
  const [usedWithHubId, setUsedWithHubId] = useState<string | null>(null);
  const [usedWithHubLabel, setUsedWithHubLabel] = useState<string | null>(null);
  const [similarHubId, setSimilarHubId] = useState<string | null>(null);
  const [similarHubLabel, setSimilarHubLabel] = useState<string | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  activeNoteIdRef.current = activeNoteId;
  /** Open note is in Edit mode, so this client should hold the soft lock. */
  const [noteEditing, setNoteEditing] = useState(false);
  const noteEditingRef = useRef(false);
  /** After Take over from reading mode, remount the viewer already in Edit. */
  const [startNoteInEdit, setStartNoteInEdit] = useState(false);
  /** Note opened from the wall; browse order stays anchored here. */
  const [browseOriginId, setBrowseOriginId] = useState<string | null>(null);
  const browseOriginIdRef = useRef<string | null>(null);
  const wallScrollYRef = useRef<number | null>(null);
  const wallScrollRestoreGen = useRef(0);
  /** Note ids waiting to pulse on the wall after a capture create. */
  const pendingWallPulseIds = useRef<Set<string>>(new Set());
  const [wallPulseNoteIds, setWallPulseNoteIds] = useState<string[]>([]);
  /** Live sync: notes changed by someone else. */
  const [remotePulseNoteIds, setRemotePulseNoteIds] = useState<string[]>([]);
  /** Suppress Realtime echo pulses after our own writes. */
  const recentLocalNoteTouchRef = useRef(new Map<string, number>());
  const [pasteOpen, setPasteOpen] = useState(false);
  const [importBurst, setImportBurst] = useState<{ key: number; count: number } | null>(null);
  const [undoAction, setUndoAction] = useState<UndoAction | null>(null);
  const undoActionRef = useRef<UndoAction | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectionClearNonce, setSelectionClearNonce] = useState(0);
  const [imageBusyCount, setImageBusyCount] = useState(0);
  /** Note currently receiving uploads — editor UI is scoped to this id. */
  const [imageBusyNoteId, setImageBusyNoteId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [viewPrefs, setViewPrefs] = useState(loadViewPrefs);
  const [createDefaults, setCreateDefaults] = useState(loadCreateDefaults);
  /** Latest browse scope + pins. Paste/camera handlers can outlive the render that created them. */
  const createMetaRef = useRef(
    createMetaFromDefaults(createDefaults, {
      categoryId: initialSession.categoryId,
      stockId: initialSession.stockId,
    }),
  );
  const [openedAtById, setOpenedAtById] = useState(loadRecentOpens);
  const [notice, setNotice] = useState<string | null>(null);
  /** Latest wall/collection card whose part number was copied this session. */
  const [lastCopiedNoteId, setLastCopiedNoteId] = useState<string | null>(null);

  function updateViewPrefs(next: typeof viewPrefs) {
    setViewPrefs(next);
    saveViewPrefs(next);
  }

  function updateCreateDefaults(next: CreateDefaults) {
    setCreateDefaults(next);
    saveCreateDefaults(next);
  }

  createMetaRef.current = createMetaFromDefaults(createDefaults, {
    categoryId: filterCategoryId,
    stockId: filterStockId,
  });

  async function ensureStockByName(name: string): Promise<StockLocation | null> {
    const wanted = name.trim();
    if (!wanted) return null;
    const existing = findStockLocationByName(stockLocationsRef.current, wanted);
    if (existing) return existing;
    try {
      const created = await store.createStockLocation(wanted);
      const next = await store.listStockLocations();
      stockLocationsRef.current = next;
      setStockLocations(next);
      return findStockLocationByName(next, wanted) ?? created;
    } catch {
      const next = await store.listStockLocations();
      stockLocationsRef.current = next;
      setStockLocations(next);
      return findStockLocationByName(next, wanted) ?? null;
    }
  }

  async function stockIdForPartNumber(
    title: string,
    fallbackStockId: string | null,
  ): Promise<string | null> {
    const guess = guessStockFromPartNumber(title);
    if (guess.kind === 'stock') {
      const location = await ensureStockByName(guess.stock);
      return location?.id ?? null;
    }
    if (guess.kind === 'choice') return fallbackStockId;
    // Unknown part numbers stay unset. Never guess 3209.
    return title.trim() ? null : fallbackStockId;
  }

  async function applyStockNameToNote(noteId: string, stockName: string) {
    const location = await ensureStockByName(stockName);
    if (!location) {
      setNotice('Could not set stock');
      return;
    }
    const current = notesRef.current.find((note) => note.id === noteId);
    if (!current || current.stockId === location.id) return;
    const now = Date.now();
    setNotes((prev) => {
      const next = prev.map((note) =>
        note.id === noteId
          ? { ...note, stockId: location.id, stockManual: true, activityAt: now }
          : note,
      );
      return [...next].sort(compareWallNotes);
    });
    try {
      markLocalNoteTouch(noteId);
      const updated = await store.updateNote(noteId, {
        stockId: location.id,
        stockManual: true,
      });
      if (updated) applyNoteToState(updated);
      else {
        setNotes((prev) =>
          prev.map((note) => (note.id === noteId ? current : note)),
        );
        setNotice('Could not set stock');
      }
    } catch {
      setNotes((prev) =>
        prev.map((note) => (note.id === noteId ? current : note)),
      );
      setNotice('Could not set stock');
    }
  }

  function openNote(noteId: string, options?: { asOrigin?: boolean }) {
    const viewerClosed = activeNoteIdRef.current == null;
    if (viewerClosed || options?.asOrigin) {
      if (viewerClosed) {
        wallScrollRestoreGen.current += 1;
        wallScrollYRef.current = window.scrollY;
      }
      browseOriginIdRef.current = noteId;
      setBrowseOriginId(noteId);
    }
    setActiveNoteId(noteId);
    // Wall hydrate may only have thumb URLs — upgrade for editor / lightbox.
    void (async () => {
      const fromWall = notesRef.current.find((n) => n.id === noteId);
      const fromBin = binnedNotesRef.current.find((n) => n.id === noteId);
      const current = fromWall ?? fromBin;
      if (!current) return;
      const upgraded = await store.ensureFullImageUrls(current);
      if (!upgraded) return;
      if (fromWall) {
        setNotes((prev) =>
          prev.map((n) =>
            n.id === noteId ? { ...n, images: upgraded.images } : n,
          ),
        );
      } else {
        setBinnedNotes((prev) =>
          prev.map((n) =>
            n.id === noteId ? { ...n, images: upgraded.images } : n,
          ),
        );
      }
    })();
  }

  const refresh = useCallback(async () => {
    // Notes first so the wall + image signing can start without waiting on meta.
    const admin = isLibraryAdmin(membershipRef.current?.role);
    const notesPromise = store.listNotes();
    const binPromise = admin
      ? store.listSoftDeletedNotes()
      : Promise.resolve([] as NoteWithUrls[]);
    const metaPromise = Promise.all([
      store.listLabels(),
      store.listNoteTypes(),
      store.listStockLocations(),
      store.listCartItems(),
      store.listNoteLinks(),
      store.listSimilarLinks(),
      SHOW_REACTIONS ? store.listAllReactions() : Promise.resolve([] as Reaction[]),
    ]);

    const [nextNotes, nextBinned] = await Promise.all([
      notesPromise,
      binPromise,
    ]);
    setNotes(nextNotes);
    setBinnedNotes(nextBinned);
    let maxIso = lastSyncIsoRef.current;
    for (const note of [...nextNotes, ...nextBinned]) {
      if (note.updatedAtIso) {
        knownUpdatedAtIsoRef.current.set(note.id, note.updatedAtIso);
        if (!maxIso || note.updatedAtIso > maxIso) maxIso = note.updatedAtIso;
      }
    }
    if (maxIso) lastSyncIsoRef.current = maxIso;

    const gen = ++thumbResolveGen.current;
    const patchImages = (partial: NoteWithUrls[]) => {
      if (gen !== thumbResolveGen.current) return;
      const imagesById = new Map(
        partial.map((note) => [note.id, note.images]),
      );
      setNotes((prev) =>
        prev.map((note) => {
          const images = imagesById.get(note.id);
          return images ? { ...note, images } : note;
        }),
      );
      setBinnedNotes((prev) =>
        prev.map((note) => {
          const images = imagesById.get(note.id);
          return images ? { ...note, images } : note;
        }),
      );
      // Warm browser cache as each sign batch lands (not only at the end).
      prefetchImages(
        partial.flatMap((note) =>
          note.images
            .slice(0, NOTE_PREVIEW_IMAGE_LIMIT)
            .map((img) => img.thumbUrl || img.url),
        ),
      );
    };

    // Sign wall thumbs only. Originals stay unsigned until a note is opened.
    void store
      .resolveWallThumbs([...nextNotes, ...nextBinned], patchImages)
      .catch((err) => {
        if (gen !== thumbResolveGen.current) return;
        console.error('resolveWallThumbs failed', err);
        setNotice(
          err instanceof Error
            ? `Images failed to load: ${err.message}`
            : 'Images failed to load',
        );
      });

    const [
      nextLabels,
      nextTypes,
      nextStock,
      nextCart,
      nextLinks,
      nextSimilarLinks,
      nextReactions,
    ] = await metaPromise;
    setLabels(nextLabels);
    setNoteTypes(nextTypes);
    setStockLocations(nextStock);
    setCartItems(nextCart);
    setNoteLinks(nextLinks);
    setSimilarLinks(nextSimilarLinks);
    setReactions(nextReactions);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const nextMembership = isCloudConfigured()
          ? await ensureWorkspaceMembership()
          : LOCAL_MEMBERSHIP;
        membershipRef.current = nextMembership;
        setMembership(nextMembership);
        if (SHOW_NOTE_AUTHOR && isCloudConfigured()) {
          try {
            const emails = await listLibraryMemberLabels();
            const selfEmail = session?.user?.email;
            if (selfEmail && nextMembership.userId) {
              emails.set(nextMembership.userId, selfEmail);
            }
            setMemberEmailByUserId(emails);
          } catch (err) {
            console.error('member labels failed', err);
            setMemberEmailByUserId(new Map());
          }
        } else {
          setMemberEmailByUserId(new Map());
        }
        await refresh();
        // Bin is admin-only — drop a restored session view for non-admins.
        if (
          initialSession.view === 'bin' &&
          !isLibraryAdmin(nextMembership.role)
        ) {
          setView('notes');
        }
      } catch (err) {
        setNotice(
          err instanceof Error ? err.message : 'Failed to load library access',
        );
      } finally {
        setReady(true);
      }
    })();
  }, [refresh, session?.user?.id, session?.user?.email, initialSession.view]);

  const refreshLibraryMeta = useCallback(async () => {
    try {
      const [nextLabels, nextTypes, nextStock, nextLinks, nextSimilarLinks, nextReactions] =
        await Promise.all([
          store.listLabels(),
          store.listNoteTypes(),
          store.listStockLocations(),
          store.listNoteLinks(),
          store.listSimilarLinks(),
          SHOW_REACTIONS
            ? store.listAllReactions()
            : Promise.resolve([] as Reaction[]),
        ]);
      setLabels(nextLabels);
      setNoteTypes(nextTypes);
      setStockLocations(nextStock);
      setNoteLinks(nextLinks);
      setSimilarLinks(nextSimilarLinks);
      if (SHOW_REACTIONS) setReactions(nextReactions);
    } catch (err) {
      console.error('live meta sync failed', err);
    }
  }, []);

  const applyRemoteNoteIds = useCallback((ids: string[]) => {
    void (async () => {
      const unique = [...new Set(ids.filter(Boolean))];
      if (unique.length === 0) return;
      try {
        let fetched = await store.fetchNotesByIds(unique, 'wall');
        const activeId = activeNoteIdRef.current;
        if (activeId && unique.includes(activeId)) {
          const full = await store.getNote(activeId);
          if (!full) {
            setActiveNoteId(null);
            setNotes((prev) => prev.filter((n) => n.id !== activeId));
            knownUpdatedAtIsoRef.current.delete(activeId);
            setNotice('This note was removed');
            fetched = fetched.filter((n) => n.id !== activeId);
          } else if (full.deletedAt != null) {
            setActiveNoteId(null);
            setNotice('This note was deleted');
            fetched = fetched.map((n) => (n.id === full.id ? full : n));
          } else {
            fetched = fetched.map((n) => (n.id === full.id ? full : n));
          }
        }

        const found = new Set(fetched.map((n) => n.id));
        const missing = unique.filter((id) => !found.has(id));
        const prevSnapshot = notesRef.current;
        const pulseIds = collectRemotePulseIds(prevSnapshot, fetched);

        setNotes((prev) => {
          let base = prev;
          if (missing.length > 0) {
            const drop = new Set(missing);
            base = prev.filter((n) => !drop.has(n.id));
            for (const id of missing) {
              knownUpdatedAtIsoRef.current.delete(id);
            }
          }
          return mergeRemoteNotesIntoWall(base, fetched);
        });

        if (isLibraryAdmin(membershipRef.current?.role)) {
          setBinnedNotes((prev) =>
            mergeRemoteNotesIntoBin(prev, fetched, { missingIds: missing }),
          );
        }

        if (pulseIds.length > 0) queueRemoteWallPulses(pulseIds);

        let maxIso = lastSyncIsoRef.current;
        for (const note of fetched) {
          if (note.updatedAtIso) {
            knownUpdatedAtIsoRef.current.set(note.id, note.updatedAtIso);
            if (!maxIso || note.updatedAtIso > maxIso) {
              maxIso = note.updatedAtIso;
            }
          }
        }
        if (maxIso) lastSyncIsoRef.current = maxIso;

        const alive = fetched.filter((n) => n.deletedAt == null);
        if (alive.length > 0) {
          const gen = thumbResolveGen.current;
          void store
            .resolveWallThumbs(alive, (partial) => {
              if (gen !== thumbResolveGen.current) return;
              setNotes((prev) => mergeRemoteNotesIntoWall(prev, partial));
              prefetchImages(
                partial.flatMap((note) =>
                  note.images
                    .slice(0, NOTE_PREVIEW_IMAGE_LIMIT)
                    .map((img) => img.thumbUrl || img.url),
                ),
              );
            })
            .catch((err) => {
              console.error('live wall thumbs failed', err);
            });
        }
      } catch (err) {
        console.error('live note sync failed', err);
      }
    })();
  }, []);

  const resyncSinceCursor = useCallback(() => {
    void (async () => {
      const since = lastSyncIsoRef.current;
      if (!since) return;
      try {
        const changed = await store.listNotesChangedSince(since);
        if (changed.length === 0) return;
        setNotes((prev) => mergeRemoteNotesIntoWall(prev, changed));
        if (isLibraryAdmin(membershipRef.current?.role)) {
          setBinnedNotes((prev) => mergeRemoteNotesIntoBin(prev, changed));
        }
        let maxIso = since;
        for (const note of changed) {
          if (note.updatedAtIso) {
            knownUpdatedAtIsoRef.current.set(note.id, note.updatedAtIso);
            if (note.updatedAtIso > maxIso) maxIso = note.updatedAtIso;
          }
        }
        lastSyncIsoRef.current = maxIso;

        const activeId = activeNoteIdRef.current;
        if (
          activeId &&
          changed.some((n) => n.id === activeId && n.deletedAt != null)
        ) {
          setActiveNoteId(null);
          setNotice('This note was deleted');
        } else if (activeId && changed.some((n) => n.id === activeId)) {
          const full = await store.getNote(activeId);
          if (full && full.deletedAt == null) {
            setNotes((prev) => mergeRemoteNotesIntoWall(prev, [full]));
            if (full.updatedAtIso) {
              knownUpdatedAtIsoRef.current.set(full.id, full.updatedAtIso);
            }
          }
        }

        const alive = changed.filter((n) => n.deletedAt == null);
        if (alive.length > 0) {
          const gen = thumbResolveGen.current;
          void store
            .resolveWallThumbs(alive, (partial) => {
              if (gen !== thumbResolveGen.current) return;
              setNotes((prev) => mergeRemoteNotesIntoWall(prev, partial));
            })
            .catch(() => {});
        }
      } catch (err) {
        console.error('incremental library sync failed', err);
      }
    })();
  }, []);

  useLiveLibrarySync(ready && isCloudConfigured() && membership != null, {
    onNotesTouched: applyRemoteNoteIds,
    onMetaTouched: () => void refreshLibraryMeta(),
    onResync: resyncSinceCursor,
  });

  const patchNoteImages = useCallback((partial: NoteWithUrls[]) => {
    const imagesById = new Map(partial.map((note) => [note.id, note.images]));
    const apply = (prev: NoteWithUrls[]) =>
      prev.map((note) => {
        const images = imagesById.get(note.id);
        return images ? { ...note, images } : note;
      });
    setNotes(apply);
    setBinnedNotes(apply);
  }, []);

  useEffect(() => {
    const inflight = new Set<string>();
    setImageResignHandler((imageId) => {
      if (!isCloudConfigured() || inflight.has(imageId)) return;
      inflight.add(imageId);
      void store
        .resignNoteImage(imageId)
        .then((urls) => {
          if (!urls) return;
          const patch = (prev: NoteWithUrls[]) =>
            prev.map((note) => {
              let changed = false;
              const images = note.images.map((img) => {
                if (img.id !== imageId) return img;
                if (img.url === urls.url && img.thumbUrl === urls.thumbUrl) {
                  return img;
                }
                changed = true;
                return { ...img, url: urls.url, thumbUrl: urls.thumbUrl };
              });
              return changed ? { ...note, images } : note;
            });
          setNotes(patch);
          setBinnedNotes(patch);
        })
        .catch((err) => {
          console.error('image URL re-sign failed', err);
        })
        .finally(() => {
          inflight.delete(imageId);
        });
    });
    return () => setImageResignHandler(null);
  }, []);

  useEffect(() => {
    if (!ready || !isCloudConfigured() || membership == null) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const refreshIfStale = () => {
      if (document.visibilityState !== 'visible') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const combined = [...notesRef.current, ...binnedNotesRef.current];
        if (!store.wallSignedUrlsAreStale(combined)) return;
        const gen = thumbResolveGen.current;
        void store
          .refreshExpiredSignedUrls(combined, (partial) => {
            if (gen !== thumbResolveGen.current) return;
            patchNoteImages(partial);
          })
          .catch((err) => {
            console.error('expired image URL refresh failed', err);
          });
      }, 150);
    };

    document.addEventListener('visibilitychange', refreshIfStale);
    window.addEventListener('focus', refreshIfStale);
    window.addEventListener('pageshow', refreshIfStale);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', refreshIfStale);
      window.removeEventListener('focus', refreshIfStale);
      window.removeEventListener('pageshow', refreshIfStale);
    };
  }, [ready, membership, patchNoteImages]);

  const onlineMembers = useLibraryPresence(
    ready && SHOW_ONLINE_PRESENCE && isCloudConfigured() && membership != null,
    membership?.userId,
    session?.user?.email ?? null,
  );

  const wallSearch = resolveListSearch(
    search,
    view === 'notes' || view === 'bin' ? orTerms : [],
  );
  const facetSearch =
    view === 'notes' ? wallSearch : { search: '', orTerms: [] as string[] };

  const visibleNotes = useMemo(() => {
    const sourceNotes = view === 'bin' ? binnedNotes : notes;
    let filtered = filterNotes(
      sourceNotes,
      labels,
      stockLocations,
      noteTypes,
      {
        labelIds: view === 'notes' ? filterLabelIds : [],
        search: wallSearch.search,
        orTerms: wallSearch.orTerms,
        view: view === 'collection' ? 'notes' : view,
        disposition: view === 'notes' ? activeDispositionFilter : null,
        categoryId: view === 'notes' ? filterCategoryId : null,
        stockId: view === 'notes' ? filterStockId : null,
        noteLinks,
        similarLinks,
      },
    );
    if (relatedPartKey && view === 'notes') {
      filtered = filtered.filter((n) =>
        noteMatchesPartNumberKey(n, relatedPartKey),
      );
    }
    if (usedWithHubId && view === 'notes') {
      const ids = new Set([
        usedWithHubId,
        ...relatedIdsFromLinks(noteLinks, usedWithHubId),
      ]);
      filtered = filtered.filter((n) => ids.has(n.id));
    }
    if (similarHubId && view === 'notes') {
      const ids = new Set([
        similarHubId,
        ...relatedIdsFromLinks(similarLinks, similarHubId),
      ]);
      filtered = filtered.filter((n) => ids.has(n.id));
    }
    // Keep search relevance ordering; apply wall sort only when browsing.
    if (wallSearch.search.trim() || wallSearch.orTerms.length > 0) {
      return filtered;
    }
    return sortWallNotes(filtered, viewPrefs.sort, openedAtById);
  }, [
    notes,
    binnedNotes,
    labels,
    stockLocations,
    noteTypes,
    filterLabelIds,
    activeDispositionFilter,
    filterCategoryId,
    filterStockId,
    wallSearch.search,
    wallSearch.orTerms,
    view,
    viewPrefs.sort,
    openedAtById,
    relatedPartKey,
    usedWithHubId,
    similarHubId,
    noteLinks,
    similarLinks,
  ]);

  useEffect(() => {
    saveFilterSession({
      view,
      search,
      orTerms,
      labelIds: filterLabelIds,
      disposition: activeDispositionFilter,
      categoryId: filterCategoryId,
      stockId: filterStockId,
    });
  }, [
    view,
    search,
    orTerms,
    filterLabelIds,
    activeDispositionFilter,
    filterCategoryId,
    filterStockId,
  ]);

  /** Faceted counts: apply all filters except the section being counted. */
  const typeCountNotes = useMemo(
    () =>
      filterNotes(notes, labels, stockLocations, noteTypes, {
        labelIds: view === 'notes' ? filterLabelIds : [],
        search: facetSearch.search,
        orTerms: facetSearch.orTerms,
        view: 'notes',
        disposition: view === 'notes' ? activeDispositionFilter : null,
        categoryId: null,
        stockId: view === 'notes' ? filterStockId : null,
      }),
    [
      notes,
      labels,
      stockLocations,
      noteTypes,
      filterLabelIds,
      activeDispositionFilter,
      filterStockId,
      facetSearch.search,
      facetSearch.orTerms,
      view,
    ],
  );
  const stockCountNotes = useMemo(
    () =>
      filterNotes(notes, labels, stockLocations, noteTypes, {
        labelIds: view === 'notes' ? filterLabelIds : [],
        search: facetSearch.search,
        orTerms: facetSearch.orTerms,
        view: 'notes',
        disposition: view === 'notes' ? activeDispositionFilter : null,
        categoryId: view === 'notes' ? filterCategoryId : null,
        stockId: null,
      }),
    [
      notes,
      labels,
      stockLocations,
      noteTypes,
      filterLabelIds,
      activeDispositionFilter,
      filterCategoryId,
      facetSearch.search,
      facetSearch.orTerms,
      view,
    ],
  );
  const labelCountNotes = useMemo(
    () =>
      filterNotes(notes, labels, stockLocations, noteTypes, {
        labelIds: [],
        search: facetSearch.search,
        orTerms: facetSearch.orTerms,
        view: 'notes',
        disposition: view === 'notes' ? activeDispositionFilter : null,
        categoryId: view === 'notes' ? filterCategoryId : null,
        stockId: view === 'notes' ? filterStockId : null,
      }),
    [
      notes,
      labels,
      stockLocations,
      noteTypes,
      activeDispositionFilter,
      filterCategoryId,
      filterStockId,
      facetSearch.search,
      facetSearch.orTerms,
      view,
    ],
  );

  const typeCounts = useMemo(
    () => countNotesByType(typeCountNotes),
    [typeCountNotes],
  );
  const labelCounts = useMemo(
    () => countNotesByLabel(labelCountNotes),
    [labelCountNotes],
  );
  const stockCounts = useMemo(
    () => countNotesByStock(stockCountNotes),
    [stockCountNotes],
  );

  const relatedCountByNoteId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const note of notes) {
      if (note.deletedAt != null) continue;
      const count = partNumberFamilyCount(notes, note.title);
      if (count > 1) map[note.id] = count;
    }
    return map;
  }, [notes]);

  const usedWithCounts = useMemo(() => {
    const live = new Set(
      notes.filter((n) => n.deletedAt == null).map((n) => n.id),
    );
    return usedWithCountByNoteId(noteLinks, live);
  }, [notes, noteLinks]);

  const similarCounts = useMemo(() => {
    const live = new Set(
      notes.filter((n) => n.deletedAt == null).map((n) => n.id),
    );
    return usedWithCountByNoteId(similarLinks, live);
  }, [notes, similarLinks]);

  const searchHitReasonByNoteId = useMemo(() => {
    const hasQuery =
      Boolean(wallSearch.search.trim()) || wallSearch.orTerms.length > 0;
    if (!hasQuery) return {} as Record<string, SearchHitReason>;
    const source = view === 'bin' ? binnedNotes : notes;
    const notesById = new Map(source.map((n) => [n.id, n]));
    const map: Record<string, SearchHitReason> = {};
    for (const note of visibleNotes) {
      const reason = searchHitReason(
        note,
        wallSearch.search,
        wallSearch.orTerms,
        { links: noteLinks, similarLinks, notesById },
      );
      if (reason === 'usedWith' || reason === 'similar' || reason === 'mentioned') {
        map[note.id] = reason;
      }
    }
    return map;
  }, [
    visibleNotes,
    wallSearch.search,
    wallSearch.orTerms,
    noteLinks,
    similarLinks,
    notes,
    binnedNotes,
    view,
  ]);

  const activeNote =
    notes.find((n) => n.id === activeNoteId) ??
    binnedNotes.find((n) => n.id === activeNoteId) ??
    null;
  const activeAuthorLabel =
    SHOW_NOTE_AUTHOR && activeNote
      ? authorLabelForUser(
          activeNote.createdBy,
          memberEmailByUserId,
          membership?.userId ?? null,
        )
      : null;
  const activeNoteIsBinned = activeNote?.deletedAt != null;
  const canEditActiveNote = noteMutable(activeNote?.createdBy);
  const previewingRelated = Boolean(
    browseOriginId && activeNoteId && browseOriginId !== activeNoteId,
  );
  // Preview is look-only: skip the edit-lock observe/claim so browsing related
  // notes does not flash "Checking who is editing…" on a glanced note.
  const editLock = useNoteEditLock(
    previewingRelated ? null : (activeNote?.id ?? null),
    Boolean(
      activeNote &&
        canEditActiveNote &&
        isCloudConfigured() &&
        !previewingRelated,
    ),
    Boolean(noteEditing && !previewingRelated),
  );
  const editLockedByOther = editLock.blockedByOther;
  /** Authorship + Edit mode + soft lock: may mutate the currently open note. */
  const canMutateOpenNote =
    canEditActiveNote &&
    noteEditing &&
    !editLockedByOther &&
    !editLock.checking &&
    !previewingRelated;
  const canMutateOpenNoteRef = useRef(canMutateOpenNote);
  canMutateOpenNoteRef.current = canMutateOpenNote;
  const editorReadOnly = !canMutateOpenNote || activeNoteIsBinned;
  const editLockHolderLabel =
    editLockedByOther && editLock.lock
      ? formatLockHolderLabel(editLock.lock)
      : null;
  const mutableNoteIdsAmong = (ids: string[]) =>
    ids.filter((id) => {
      const note = notes.find((n) => n.id === id);
      return note ? noteMutable(note.createdBy) : false;
    });
  const originNoteId = browseOriginId ?? activeNoteId;
  const originNote =
    (originNoteId
      ? (notes.find((n) => n.id === originNoteId) ??
        binnedNotes.find((n) => n.id === originNoteId) ??
        null)
      : null);
  const originRelatedNotes = useMemo((): RelatedNoteEntry[] => {
    if (!originNoteId || !originNote) return [];
    const linkIds = relatedIdsFromLinks(noteLinks, originNoteId);
    const similarIds = relatedIdsFromLinks(similarLinks, originNoteId);
    const partIds = relatedIdsByPartNumber(
      notes,
      originNoteId,
      originNote.title,
    );
    const partSet = new Set(partIds);
    const similarSet = new Set(similarIds);
    const byId = new Map(notes.map((n) => [n.id, n]));
    const entries: RelatedNoteEntry[] = [];
    const push = (id: string, kind: RelatedNoteEntry['kind']) => {
      const note = byId.get(id);
      if (!note || note.deletedAt) return;
      entries.push({ note, kind });
    };
    for (const id of partIds) push(id, 'samePart');
    for (const id of similarIds) {
      if (!partSet.has(id)) push(id, 'similar');
    }
    for (const id of linkIds) {
      if (!partSet.has(id) && !similarSet.has(id)) push(id, 'usedWith');
    }
    return entries.sort((a, b) => {
      const rank = { samePart: 0, similar: 1, usedWith: 2 };
      if (a.kind !== b.kind) return rank[a.kind] - rank[b.kind];
      return (a.note.title || '').localeCompare(b.note.title || '', undefined, {
        sensitivity: 'base',
      });
    });
  }, [originNoteId, originNote, noteLinks, similarLinks, notes]);
  const browseIds = useMemo(() => {
    if (!originNoteId) return [];
    return buildNoteBrowseOrder({
      originId: originNoteId,
      notes,
      noteLinks,
      similarLinks,
      wallIds: visibleNotes.map((note) => note.id),
    });
  }, [originNoteId, noteLinks, similarLinks, notes, visibleNotes]);
  const wallIds = useMemo(
    () => visibleNotes.map((note) => note.id),
    [visibleNotes],
  );
  const canStepWall = Boolean(
    originNoteId && wallIds.length > 1 && wallIds.includes(originNoteId),
  );
  function stepWall(delta: number) {
    if (!canStepWall || !originNoteId) return;
    const index = wallIds.indexOf(originNoteId);
    if (index < 0) return;
    const nextId = wallIds[wrapIndex(index, delta, wallIds.length)];
    if (nextId) openNote(nextId, { asOrigin: true });
  }
  useEffect(() => {
    if (activeNoteId != null) return;
    const originId = browseOriginIdRef.current;
    const top = wallScrollYRef.current;
    if (originId == null && top == null) return;
    browseOriginIdRef.current = null;
    setBrowseOriginId(null);
    if (originId) {
      setOpenedAtById((prev) => touchRecentOpen(originId, prev));
    }
    if (top == null) return;
    const generation = wallScrollRestoreGen.current;
    const restore = () => {
      if (wallScrollRestoreGen.current !== generation) return;
      window.scrollTo(0, top);
    };
    restore();
    const frame = window.requestAnimationFrame(() => {
      restore();
      if (wallScrollRestoreGen.current === generation) {
        wallScrollYRef.current = null;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeNoteId]);
  useEffect(() => {
    if (activeNoteId != null && !previewingRelated) return;
    noteEditingRef.current = false;
    setNoteEditing(false);
    setStartNoteInEdit(false);
  }, [activeNoteId, previewingRelated]);
  const cartUnitCount = store.cartUnitCount(cartItems);
  const cartQuantities = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of cartItems) {
      map[item.noteId] = item.quantity;
    }
    return map;
  }, [cartItems]);
  const sortedNoteIds = useMemo(() => {
    const ids = new Set<string>();
    if (!SHOW_SORTED) return ids;
    for (const note of notes) {
      if (noteIsSorted(reactions, note.id)) ids.add(note.id);
    }
    return ids;
  }, [notes, reactions]);
  const cartRows = useMemo(
    () =>
      cartItems.map((item) => ({
        item,
        note: notes.find((n) => n.id === item.noteId) ?? null,
      })),
    [cartItems, notes],
  );

  const effectiveCreateMeta = useMemo(
    () =>
      resolveCreateMeta(createDefaults, {
        categoryId: view === 'notes' ? filterCategoryId : null,
        stockId: view === 'notes' ? filterStockId : null,
      }),
    [createDefaults, filterCategoryId, filterStockId, view],
  );

  const pasteFilterSummary = useMemo(() => {
    const parts: string[] = [];
    const type = categoryLabel(effectiveCreateMeta.categoryId, noteTypes);
    const stock = stockLabel(effectiveCreateMeta.stockId, stockLocations);
    if (type) parts.push(type);
    if (stock) parts.push(stock);
    if (parts.length > 0) return `New notes → ${parts.join(' · ')}`;
    if (view === 'notes' && filterStockId === UNSET_STOCK_FILTER) {
      return 'New notes → No stock';
    }
    return 'No create defaults';
  }, [
    effectiveCreateMeta.categoryId,
    effectiveCreateMeta.stockId,
    filterStockId,
    noteTypes,
    stockLocations,
    view,
  ]);

  /** Normalized part numbers already in the library (non-deleted). */
  const existingPartKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const note of notes) {
      if (note.deletedAt != null) continue;
      const key = normalizePartNumber(note.title);
      if (key) keys.add(key);
    }
    return keys;
  }, [notes]);

  /** Pin chips only — browse scope is shown as the wall place, not here. */
  const createDefaultsSummary = useMemo(() => {
    const typeScoped = view === 'notes' && filterCategoryId != null;
    const stockScoped = view === 'notes' && filterStockId != null;
    return {
      type: typeScoped
        ? null
        : categoryLabel(createDefaults.categoryId, noteTypes),
      stock: stockScoped
        ? null
        : stockLabel(createDefaults.stockId, stockLocations),
    };
  }, [
    createDefaults.categoryId,
    createDefaults.stockId,
    filterCategoryId,
    filterStockId,
    noteTypes,
    stockLocations,
    view,
  ]);

  useEffect(() => {
    let next = createDefaults;
    let changed = false;
    if (
      next.categoryId &&
      noteTypes.length > 0 &&
      !noteTypes.some((t) => t.id === next.categoryId)
    ) {
      next = { ...next, categoryId: null };
      changed = true;
    }
    if (
      next.stockId &&
      stockLocations.length > 0 &&
      !stockLocations.some((s) => s.id === next.stockId)
    ) {
      next = { ...next, stockId: null };
      changed = true;
    }
    if (changed) updateCreateDefaults(next);
    // Only re-validate when catalogs change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteTypes, stockLocations]);

  useEffect(() => {
    const stock = stockLabel(filterStockId, stockLocations);
    const type = categoryLabel(filterCategoryId, noteTypes);
    const status = dispositionLabel(activeDispositionFilter);
    const parts = [stock, type, status].filter(Boolean);
    document.title =
      parts.length > 0 ? `TechLib · ${parts.join(' · ')}` : 'TechLib';
  }, [
    filterStockId,
    filterCategoryId,
    activeDispositionFilter,
    noteTypes,
    stockLocations,
  ]);

  /** Search, labels, type, status — keeps pinned stock place. */
  function clearEphemeralFilters() {
    setFilterLabelIds([]);
    setFilterDisposition(null);
    setFilterCategoryId(null);
    setSearch('');
    setOrTerms([]);
    setRelatedPartKey(null);
    setRelatedPartLabel(null);
    setUsedWithHubId(null);
    setUsedWithHubLabel(null);
    setSimilarHubId(null);
    setSimilarHubLabel(null);
  }

  /** Leave the stock place; unpin unless only clearing temporary “No stock”. */
  function leaveStock() {
    const leaving = filterStockId;
    setFilterStockId(null);
    setCreateDefaults((current) => {
      if (!current.stockId) return current;
      if (leaving === UNSET_STOCK_FILTER) return current;
      const next = { ...current, stockId: null };
      saveCreateDefaults(next);
      return next;
    });
  }

  function clearAllFilters() {
    clearEphemeralFilters();
    leaveStock();
  }

  /**
   * Wall “Clear all” / empty CTA: drop ephemeral filters; only leave stock
   * when stock is the sole active filter (otherwise keep the place).
   */
  function clearWallFilters() {
    const onlyStock =
      filterStockId != null &&
      filterLabelIds.length === 0 &&
      filterDisposition == null &&
      filterCategoryId == null &&
      !search.trim() &&
      orTerms.length === 0 &&
      relatedPartKey == null &&
      usedWithHubId == null &&
      similarHubId == null;
    clearEphemeralFilters();
    if (onlyStock) leaveStock();
  }

  function clearSearch() {
    setSearch('');
    setOrTerms([]);
  }

  /** Enter a stock place and pin it as the create default (real stocks only). */
  function selectStock(stockId: string) {
    setView('notes');
    setRelatedPartKey(null);
    setRelatedPartLabel(null);
    setUsedWithHubId(null);
    setUsedWithHubLabel(null);
    setFilterStockId(stockId);
    if (stockId !== UNSET_STOCK_FILTER && canEdit) {
      setCreateDefaults((current) => {
        if (current.stockId === stockId) return current;
        const next = { ...current, stockId };
        saveCreateDefaults(next);
        return next;
      });
    }
  }

  function showRelatedForNote(noteId: string) {
    const note = notes.find((n) => n.id === noteId);
    if (!note) return;
    showRelatedForPartNumber(note.title);
  }

  function showRelatedForPartNumber(title: string) {
    const key = normalizePartNumber(title);
    if (!key) return;
    setView('notes');
    clearEphemeralFilters();
    leaveStock();
    setRelatedPartKey(key);
    setRelatedPartLabel(partNumberLabel(title) || key);
    setUsedWithHubId(null);
    setUsedWithHubLabel(null);
    setSimilarHubId(null);
    setSimilarHubLabel(null);
    setActiveNoteId(null);
    setSidebarOpen(false);
  }

  function showUsedWithForNote(noteId: string) {
    const note = notes.find((n) => n.id === noteId);
    if (!note) return;
    setView('notes');
    clearEphemeralFilters();
    leaveStock();
    setUsedWithHubId(note.id);
    setUsedWithHubLabel(partNumberLabel(note.title) || 'this part');
    setSimilarHubId(null);
    setSimilarHubLabel(null);
    setActiveNoteId(null);
    setSidebarOpen(false);
  }

  function showSimilarForNote(noteId: string) {
    const note = notes.find((n) => n.id === noteId);
    if (!note) return;
    setView('notes');
    clearEphemeralFilters();
    leaveStock();
    setSimilarHubId(note.id);
    setSimilarHubLabel(partNumberLabel(note.title) || 'this part');
    setActiveNoteId(null);
    setSidebarOpen(false);
  }

  function toggleFilterLabel(labelId: string) {
    setView('notes');
    setFilterLabelIds((current) =>
      current.includes(labelId)
        ? current.filter((id) => id !== labelId)
        : [...current, labelId],
    );
  }

  function isBlankNote(note: NoteWithUrls) {
    return (
      !note.title.trim() &&
      !(note.onPartNumber ?? '').trim() &&
      !note.description.trim() &&
      note.images.length === 0 &&
      note.labelIds.length === 0 &&
      !note.pinned &&
      !note.archived &&
      (note.disposition ?? 'none') === 'none' &&
      (note.guidelineLines?.length ?? 0) === 0 &&
      !note.categoryId &&
      !note.stockId &&
      !note.photoSource &&
      !(note.specialCase ?? '').trim() &&
      (note.askItems?.length ?? 0) === 0
    );
  }

  async function replaceUndoAction(next: UndoAction | null) {
    // Soft-deleted notes stay in the admin Bin — dismissing undo no longer
    // hard-purges them.
    undoActionRef.current = next;
    setUndoAction(next);
  }

  
  function queueWallPulse(noteId: string) {
    markLocalNoteTouch(noteId);
    pendingWallPulseIds.current.add(noteId);
  }

  function flushWallPulses() {
    if (pendingWallPulseIds.current.size === 0) return;
    const ids = [...pendingWallPulseIds.current];
    pendingWallPulseIds.current.clear();
    setWallPulseNoteIds((prev) => [...new Set([...prev, ...ids])]);
  }

  function clearWallPulse(noteId: string) {
    setWallPulseNoteIds((prev) => prev.filter((id) => id !== noteId));
    setRemotePulseNoteIds((prev) => prev.filter((id) => id !== noteId));
  }

  function markLocalNoteTouch(noteId: string) {
    recentLocalNoteTouchRef.current.set(noteId, Date.now());
  }

  function wasRecentLocalNoteTouch(noteId: string, withinMs = 5000): boolean {
    const at = recentLocalNoteTouchRef.current.get(noteId);
    if (at == null) return false;
    if (Date.now() - at > withinMs) {
      recentLocalNoteTouchRef.current.delete(noteId);
      return false;
    }
    return true;
  }

  function queueRemoteWallPulses(noteIds: string[]) {
    if (!SHOW_REMOTE_WALL_PULSE || noteIds.length === 0) return;
    const capped = noteIds.slice(0, REMOTE_WALL_PULSE_CAP);
    setRemotePulseNoteIds((prev) => [...new Set([...prev, ...capped])]);
  }

  function collectRemotePulseIds(
    prevNotes: NoteWithUrls[],
    remoteBatch: NoteWithUrls[],
  ): string[] {
    if (!SHOW_REMOTE_WALL_PULSE) return [];
    const prevById = new Map(prevNotes.map((n) => [n.id, n]));
    const activeId = activeNoteIdRef.current;
    const out: string[] = [];
    for (const note of remoteBatch) {
      if (note.deletedAt != null) continue;
      if (activeId && note.id === activeId) continue;
      if (wasRecentLocalNoteTouch(note.id)) continue;
      const prev = prevById.get(note.id);
      if (!prev) {
        out.push(note.id);
        continue;
      }
      if (
        note.updatedAtIso &&
        prev.updatedAtIso &&
        note.updatedAtIso > prev.updatedAtIso
      ) {
        out.push(note.id);
      } else if (note.updatedAt > prev.updatedAt) {
        out.push(note.id);
      }
    }
    return out;
  }

  async function handleCloseEditor(draft?: {
    title: string;
    onPartNumber: string;
    description: string;
    specialCase: string;
  }) {
    // Binned notes are read-only — just leave without blank-note purge.
    if (activeNoteIsBinned) {
      setActiveNoteId(null);
      return;
    }

    const sessionCanMutate =
      canEditActiveNote &&
      noteEditingRef.current &&
      !editLockedByOther &&
      !previewingRelated;

    // Merge editor draft into the active note for blank detection + wall UI
    // before background persist finishes (Done no longer awaits save).
    if (sessionCanMutate && activeNote && draft) {
      const now = Date.now();
      const titleChanged = draft.title !== activeNote.title;
      const merged: NoteWithUrls = {
        ...activeNote,
        title: draft.title,
        onPartNumber: draft.onPartNumber,
        description: draft.description,
        specialCase: draft.specialCase,
        // Keep wall position unless part number changed.
        activityAt: titleChanged ? now : noteActivityAt(activeNote),
      };
      setNotes((prev) => {
        const next = prev.map((n) => (n.id === merged.id ? merged : n));
        return [...next].sort(compareWallNotes);
      });

      const uploadingIntoThis =
        imageBusyNoteId === activeNote.id && imageBusyCount > 0;
      if (isBlankNote(merged) && !uploadingIntoThis) {
        pendingWallPulseIds.current.delete(activeNote.id);
        await store.deleteNote(activeNote.id);
        setActiveNoteId(null);
        setNotes((prev) => prev.filter((n) => n.id !== activeNote.id));
        setNotice('Empty note removed');
        return;
      }

      setActiveNoteId(null);
      flushWallPulses();
      return;
    }

    // Don't junk a brand-new photo note while images are still uploading.
    if (
      sessionCanMutate &&
      activeNote &&
      isBlankNote(activeNote) &&
      !(imageBusyNoteId === activeNote.id && imageBusyCount > 0)
    ) {
      pendingWallPulseIds.current.delete(activeNote.id);
      await store.deleteNote(activeNote.id);
      setActiveNoteId(null);
      await refresh();
      setNotice('Empty note removed');
      return;
    }
    setActiveNoteId(null);
    // Reveal capture pulse once the editor no longer covers the wall.
    flushWallPulses();
  }

  async function handleCreateNote() {
    if (!canEdit) return;
    const note = await store.createNote({
      ...createMetaRef.current,
      labelIds: [],
    });
    markLocalNoteTouch(note.id);
    setNotes((prev) =>
      prev.some((n) => n.id === note.id) ? prev : [note, ...prev],
    );
    setView('notes');
    openNote(note.id);
    setSidebarOpen(false);
  }

  async function handlePasteImport(drafts: PastedNoteDraft[]) {
    if (!canEdit) return;
    if (drafts.length === 0) return;
    const createdIds: string[] = [];
    const meta = createMetaRef.current;
    try {
      for (const draft of drafts) {
        const manualStockId = meta.stockId ?? null;
        const stockId = manualStockId
          ? manualStockId
          : await stockIdForPartNumber(draft.title, null);
        const note = await store.createNote({
          title: draft.title,
          description: draft.description,
          specialCase: draft.specialCase,
          ...meta,
          stockId,
          stockManual: Boolean(manualStockId),
          labelIds: [],
        });
        createdIds.push(note.id);
      }
      await refresh();
      setView('notes');
      setSidebarOpen(false);
      setPasteOpen(false);
      if (createdIds.length > 0) {
        for (const id of createdIds) queueWallPulse(id);
        flushWallPulses();
        setImportBurst((prev) => ({
          key: (prev?.key ?? 0) + 1,
          count: createdIds.length,
        }));
        await replaceUndoAction({ kind: 'import', ids: createdIds });
      }
    } catch (err) {
      // Keep any notes that were created before the failure.
      if (createdIds.length > 0) {
        await refresh();
        for (const id of createdIds) queueWallPulse(id);
        flushWallPulses();
        setImportBurst((prev) => ({
          key: (prev?.key ?? 0) + 1,
          count: createdIds.length,
        }));
        await replaceUndoAction({ kind: 'import', ids: createdIds });
      }
      throw err instanceof Error
        ? err
        : new Error('Import failed. Please try again.');
    }
  }

  const dismissUndo = useCallback(() => {
    undoActionRef.current = null;
    setUndoAction(null);
  }, []);

  async function handleUndo() {
    const action = undoActionRef.current;
    if (!action) return;
    undoActionRef.current = null;
    setUndoAction(null);

    if (action.kind === 'import') {
      if (!action.ids.length) return;
      if (activeNoteId && action.ids.includes(activeNoteId)) {
        setActiveNoteId(null);
      }
      await store.purgeNotes(action.ids);
    } else if (action.kind === 'delete') {
      if (!action.ids.length) return;
      await store.restoreNotes(action.ids);
    } else if (action.kind === 'patch') {
      if (action.before.length === 0) return;
      for (const entry of action.before) {
        await store.updateNote(entry.id, entry.patch);
      }
    } else if (action.kind === 'cart-clear') {
      if (action.items.length === 0) return;
      for (const item of action.items) {
        await store.setCartQuantity(item.noteId, item.quantity, item.addedAt);
      }
      setCartItems(await store.listCartItems());
      return;
    } else if (action.kind === 'note-link') {
      if (action.pairs.length === 0) return;
      setNoteLinks(await store.removeNoteLinks(action.pairs));
      return;
    } else if (action.kind === 'note-unlink') {
      if (action.pairs.length === 0) return;
      setNoteLinks(await store.restoreNoteLinks(action.pairs));
      return;
    } else if (action.kind === 'similar-link') {
      if (action.pairs.length === 0) return;
      setSimilarLinks(await store.removeSimilarLinks(action.pairs));
      return;
    } else if (action.kind === 'similar-unlink') {
      if (action.pairs.length === 0) return;
      setSimilarLinks(await store.restoreSimilarLinks(action.pairs));
      return;
    }
    await refresh();
  }

  async function softDeleteWithUndo(noteIds: string[]) {
    const ids = [...new Set(noteIds)].filter(Boolean);
    if (ids.length === 0) return;

    if (activeNoteId && ids.includes(activeNoteId)) {
      const originId = browseOriginIdRef.current;
      if (originId && originId !== activeNoteId && !ids.includes(originId)) {
        openNote(originId);
      } else {
        const idx = visibleNotes.findIndex((n) => n.id === activeNoteId);
        let nextId: string | null = null;
        if (idx >= 0) {
          for (let i = idx + 1; i < visibleNotes.length; i += 1) {
            if (!ids.includes(visibleNotes[i].id)) {
              nextId = visibleNotes[i].id;
              break;
            }
          }
          if (!nextId) {
            for (let i = idx - 1; i >= 0; i -= 1) {
              if (!ids.includes(visibleNotes[i].id)) {
                nextId = visibleNotes[i].id;
                break;
              }
            }
          }
        }
        if (nextId) openNote(nextId, { asOrigin: true });
        else setActiveNoteId(null);
      }
    }

    for (const id of ids) markLocalNoteTouch(id);
    await store.softDeleteNotes(ids);
    await replaceUndoAction({ kind: 'delete', ids });
    await refresh();
  }

  function rememberNoteVersion(note: NoteWithUrls) {
    const knownMs = knownUpdatedAtRef.current.get(note.id);
    // A later save can still be holding an older render. Do not rewind the
    // version that a finished save or image upload already recorded.
    if (knownMs != null && note.updatedAt < knownMs) return;
    knownUpdatedAtRef.current.set(note.id, note.updatedAt);
    if (note.updatedAtIso) {
      knownUpdatedAtIsoRef.current.set(note.id, note.updatedAtIso);
    }
  }

  function enqueueNoteSave<T>(noteId: string, run: () => Promise<T>): Promise<T> {
    const prev = noteSaveChainRef.current.get(noteId) ?? Promise.resolve();
    const next = prev.then(run, run);
    noteSaveChainRef.current.set(
      noteId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  function applyNoteToState(updated: NoteWithUrls) {
    markLocalNoteTouch(updated.id);
    rememberNoteVersion(updated);
    setNotes((prev) => {
      const next = prev.map((n) => (n.id === updated.id ? updated : n));
      return [...next].sort(compareWallNotes);
    });
  }

  async function handleSaveMeta(patch: NoteMetaPatch) {
    if (patch.askItems !== undefined) {
      if (!isAdmin || editLockedByOther) return;
    } else if (!canMutateOpenNote) {
      return;
    }
    // Capture id so in-flight saves stay on the right note if the user navigates away.
    const noteId = activeNoteId;
    if (!noteId) return;
    const current = notes.find((n) => n.id === noteId);
    if (!current) return;
    rememberNoteVersion(current);

    let pendingStockChoice: {
      noteId: string;
      partNumber: string;
      customer: string;
      incident: string;
      installation: string;
    } | null = null;
    if (
      patch.title !== undefined &&
      patch.stockId === undefined &&
      !current.stockManual
    ) {
      const guess = guessStockFromPartNumber(patch.title);
      if (guess.kind === 'stock') {
        const location = await ensureStockByName(guess.stock);
        if (location && location.id !== current.stockId) {
          patch.stockId = location.id;
          patch.stockManual = false;
        }
      } else if (guess.kind === 'choice') {
        pendingStockChoice = {
          noteId,
          partNumber: patch.title.trim() || patch.title,
          customer: guess.customer,
          incident: guess.incident,
          installation: guess.installation,
        };
      } else if (patch.title.trim() && current.stockId) {
        // Unknown part numbers clear only an automatic guess, never a manual stock.
        patch.stockId = null;
        patch.stockManual = false;
      }
    }

    const undoPatch: NoteFieldPatch = {};
    if (patch.archived !== undefined) undoPatch.archived = patch.archived;
    if (patch.labelIds !== undefined) undoPatch.labelIds = patch.labelIds;
    const before =
      Object.keys(undoPatch).length > 0
        ? [{ id: current.id, patch: snapshotNotePatch(current, undoPatch) }]
        : [];

    // Optimistic content only — keep server updatedAt / updatedAtIso for versioning.
    setNotes((prev) => {
      const next = prev.map((n) => {
        if (n.id !== noteId) return n;
        const guidelineLines =
          patch.guidelineLines !== undefined
            ? patch.guidelineLines
            : patch.disposition !== undefined
              ? undefined
              : n.guidelineLines;
        return {
          ...n,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.onPartNumber !== undefined
            ? { onPartNumber: patch.onPartNumber }
            : {}),
          ...(patch.description !== undefined
            ? { description: patch.description }
            : {}),
          ...(patch.background !== undefined
            ? { background: patch.background }
            : {}),
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          ...(patch.archived !== undefined
            ? { archived: patch.archived }
            : {}),
          ...(patch.specialCase !== undefined
            ? { specialCase: patch.specialCase }
            : {}),
          ...(patch.askItems !== undefined
            ? { askItems: patch.askItems }
            : {}),
          ...('categoryId' in patch
            ? { categoryId: patch.categoryId ?? null }
            : {}),
          ...('stockId' in patch
            ? {
                stockId: patch.stockId ?? null,
                stockManual: patch.stockManual ?? patch.stockId != null,
              }
            : {}),
          ...('photoSource' in patch
            ? { photoSource: patch.photoSource ?? null }
            : {}),
          ...(patch.labelIds !== undefined
            ? { labelIds: [...patch.labelIds] }
            : {}),
          ...(patch.disposition !== undefined
            ? { disposition: patch.disposition }
            : {}),
          ...(guidelineLines !== undefined ? { guidelineLines } : {}),
        };
      });
      return next;
    });

    await enqueueNoteSave(noteId, async () => {
      const expectedIso =
        knownUpdatedAtIsoRef.current.get(noteId) ?? current.updatedAtIso;
      try {
        const updated = await store.updateNote(noteId, patch, {
          expectedUpdatedAtIso: expectedIso,
          expectedUpdatedAt: expectedIso
            ? undefined
            : (knownUpdatedAtRef.current.get(noteId) ?? current.updatedAt),
        });
        if (!updated) {
          setNotes((prev) =>
            prev.map((n) => (n.id === current.id ? current : n)),
          );
          setNotice('Could not save changes');
          return;
        }
        applyNoteToState(updated);
        if (pendingStockChoice) setStockChoice(pendingStockChoice);
        if (patch.labelIds) {
          setLabels(await store.listLabels());
        }
        if (before.length > 0) {
          let message = 'Updated note';
          if (patch.archived !== undefined) {
            message = patch.archived ? 'Archived note' : 'Unarchived note';
          } else if (patch.labelIds !== undefined) {
            message = 'Updated labels';
          }
          await replaceUndoAction({ kind: 'patch', message, before });
        }
      } catch (err) {
        if (isNoteUpdateConflictError(err)) {
          const serverNote = err.serverNote;
          if (serverNote) {
            rememberNoteVersion(serverNote);
            setSaveConflict({
              noteId,
              serverNote,
              pendingPatch: patch,
              localBefore: current,
            });
          } else {
            setNotes((prev) =>
              prev.map((n) => (n.id === current.id ? current : n)),
            );
            setNotice('Could not save — note was updated elsewhere');
          }
          return;
        }
        setNotes((prev) =>
          prev.map((n) => (n.id === current.id ? current : n)),
        );
        setNotice(
          'categoryId' in patch
            ? 'Could not update type'
            : 'Could not save changes',
        );
      }
    });
  }

  async function handleConflictReload() {
    if (!saveConflict) return;
    const { noteId, serverNote } = saveConflict;
    applyNoteToState(serverNote);
    setSaveConflict(null);
    setEditorEpoch((n) => n + 1);
    if (activeNoteId === noteId) {
      setNotice('Loaded the latest version');
    }
  }

  function handleConflictDismiss() {
    if (!saveConflict) return;
    const { noteId, serverNote } = saveConflict;
    // Cancel abandons our optimistic save — show the server note, not the
    // half-applied local draft that made Cancel feel like "keep typing."
    applyNoteToState(serverNote);
    setSaveConflict(null);
    setEditorEpoch((n) => n + 1);
    if (activeNoteId === noteId) {
      setNotice('Discarded your unsaved save');
    }
  }

  async function handleConflictKeepMine() {
    if (!saveConflict) return;
    const { noteId, serverNote, pendingPatch, localBefore } = saveConflict;
    setSaveConflictBusy(true);
    try {
      const updated = await store.updateNote(noteId, pendingPatch, {
        force: true,
        expectedUpdatedAtIso: serverNote.updatedAtIso,
        expectedUpdatedAt: serverNote.updatedAt,
      });
      if (!updated) {
        setNotice('Could not overwrite changes');
        return;
      }
      applyNoteToState(updated);
      if (pendingPatch.labelIds) {
        setLabels(await store.listLabels());
      }
      setSaveConflict(null);
      setNotice('Kept your version');
    } catch {
      setNotes((prev) =>
        prev.map((n) => (n.id === localBefore.id ? localBefore : n)),
      );
      setNotice('Could not overwrite changes');
    } finally {
      setSaveConflictBusy(false);
    }
  }

  async function handleTakeOverEditLock(): Promise<boolean> {
    const noteId = activeNoteId;
    if (!noteId) return false;
    const keepDraft = noteEditingRef.current;
    const next = await editLock.takeOver();
    if (next && !next.mine) return false;
    try {
      const fresh = await store.getNote(noteId);
      if (fresh && activeNoteId === noteId) {
        applyNoteToState(fresh);
        if (!keepDraft) {
          setStartNoteInEdit(true);
          setEditorEpoch((n) => n + 1);
        }
        setNotice(
          keepDraft
            ? 'Took over — your unsaved changes are still here'
            : 'Took over — loaded latest version',
        );
      }
      return true;
    } catch (err) {
      console.error('reload after take over failed', err);
      setNotice('Took over — could not reload latest version');
      return true;
    }
  }

  async function handleAddImagesToNote(
    noteId: string,
    files: FileList | File[],
  ) {
    const target =
      notesRef.current.find((n) => n.id === noteId) ??
      binnedNotesRef.current.find((n) => n.id === noteId);
    if (!target || !noteMutable(target.createdBy)) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    setImageBusyNoteId(noteId);
    setImageBusyCount(list.length);
    try {
      for (const file of list) {
        const updated = await store.addImage(noteId, file);
        if (updated) {
          markLocalNoteTouch(updated.id);
          rememberNoteVersion(updated);
          // Merge images only — keep any optimistic title/description already in state.
          setNotes((prev) =>
            prev.map((n) =>
              n.id === updated.id
                ? {
                    ...n,
                    images: updated.images,
                    updatedAt: updated.updatedAt,
                    updatedAtIso: updated.updatedAtIso,
                  }
                : n,
            ),
          );
        }
        setImageBusyCount((count) => Math.max(0, count - 1));
      }
    } catch (err) {
      console.error('add image failed', err);
      setNotice('Could not add image');
    } finally {
      setImageBusyCount(0);
      setImageBusyNoteId(null);
    }
  }

  async function handleAddImages(files: FileList | File[]) {
    const noteId = activeNoteIdRef.current;
    if (!canMutateOpenNoteRef.current || !noteId) return;
    await handleAddImagesToNote(noteId, files);
  }

  async function createNoteFromImages(files: File[]) {
    if (!canEdit) return;
    if (files.length === 0) return;
    try {
      // Create + open first; uploads continue in the background with a toast.
      const note = await store.createNote({
        ...createMetaRef.current,
        labelIds: [],
      });
      setNotes((prev) =>
        prev.some((n) => n.id === note.id) ? prev : [note, ...prev],
      );
      queueWallPulse(note.id);
      openNote(note.id);
      setSidebarOpen(false);

      setImageBusyNoteId(note.id);
      setImageBusyCount(files.length);
      for (const file of files) {
        const updated = await store.addImage(note.id, file);
        if (updated) {
          setNotes((prev) =>
            prev.map((n) =>
              n.id === updated.id
                ? {
                    ...n,
                    images: updated.images,
                    updatedAt: updated.updatedAt,
                  }
                : n,
            ),
          );
        }
        setImageBusyCount((count) => Math.max(0, count - 1));
      }
    } catch (err) {
      console.error('paste image create failed', err);
      setNotice('Could not add image');
    } finally {
      setImageBusyCount(0);
      setImageBusyNoteId(null);
    }
  }

  async function handleRemoveImage(imageId: string) {
    if (!canMutateOpenNote) return;
    if (!activeNoteId) return;
    const updated = await store.removeImage(activeNoteId, imageId);
    if (updated) {
      markLocalNoteTouch(updated.id);
      rememberNoteVersion(updated);
      setNotes((prev) =>
        prev.map((n) =>
          n.id === updated.id
            ? {
                ...n,
                images: updated.images,
                updatedAt: updated.updatedAt,
                updatedAtIso: updated.updatedAtIso,
              }
            : n,
        ),
      );
    }
  }

  async function handleReorderImages(orderedImageIds: string[]) {
    if (!canMutateOpenNote) return;
    if (!activeNoteId) return;
    const updated = await store.reorderImages(activeNoteId, orderedImageIds);
    if (updated) {
      markLocalNoteTouch(updated.id);
      rememberNoteVersion(updated);
      setNotes((prev) =>
        prev.map((n) =>
          n.id === updated.id
            ? {
                ...n,
                images: updated.images,
                updatedAt: updated.updatedAt,
                updatedAtIso: updated.updatedAtIso,
              }
            : n,
        ),
      );
    }
  }

  async function handleDelete() {
    if (!canMutateOpenNote || !activeNoteId || activeNoteIsBinned) return;
    await softDeleteWithUndo([activeNoteId]);
  }

  async function handleDeleteNotes(noteIds: string[]) {
    if (!canEdit) return;
    const ids = mutableNoteIdsAmong(noteIds);
    if (ids.length === 0) return;
    await softDeleteWithUndo(ids);
  }

  async function handleRestoreNotes(noteIds: string[]) {
    if (!isAdmin) return;
    const ids = [...new Set(noteIds)].filter(Boolean);
    if (ids.length === 0) return;
    if (activeNoteId && ids.includes(activeNoteId)) {
      setActiveNoteId(null);
    }
    for (const id of ids) markLocalNoteTouch(id);
    await store.restoreNotes(ids);
    setSelectionClearNonce((n) => n + 1);
    await refresh();
    const noteWord = ids.length === 1 ? 'note' : 'notes';
    setNotice(
      ids.length === 1
        ? 'Restored note'
        : `Restored ${ids.length} ${noteWord}`,
    );
  }

  async function handleRestoreActiveNote() {
    if (!isAdmin || !activeNoteId || !activeNoteIsBinned) return;
    await handleRestoreNotes([activeNoteId]);
  }

  function requestPurgeFromBin(noteIds: string[]) {
    if (!isAdmin) return;
    const ids = [...new Set(noteIds)].filter(Boolean);
    if (ids.length === 0) return;
    setBinPurgeIds(ids);
  }

  function requestEmptyBin() {
    if (!isAdmin) return;
    const ids = binnedNotes.map((n) => n.id);
    if (ids.length === 0) return;
    setBinPurgeIds(ids);
  }

  async function confirmPurgeFromBin() {
    if (!isAdmin || !binPurgeIds || binPurgeIds.length === 0) return;
    setBinPurgeBusy(true);
    try {
      const ids = binPurgeIds;
      if (activeNoteId && ids.includes(activeNoteId)) {
        setActiveNoteId(null);
      }
      for (const id of ids) markLocalNoteTouch(id);
      await store.purgeNotes(ids);
      setBinPurgeIds(null);
      setSelectionClearNonce((n) => n + 1);
      await refresh();
      const noteWord = ids.length === 1 ? 'note' : 'notes';
      setNotice(
        ids.length === 1
          ? 'Deleted note forever'
          : `Deleted ${ids.length} ${noteWord} forever`,
      );
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : 'Failed to empty bin',
      );
    } finally {
      setBinPurgeBusy(false);
    }
  }

  async function handleAddToCart(noteIds: string[]) {
    const ids = [...new Set(noteIds)].filter(Boolean);
    if (ids.length === 0) return;
    const nextItems = await store.addToCart(ids);
    setCartItems(nextItems);
    const noteWord = ids.length === 1 ? 'note' : 'notes';
    // Prefer the collection commit toast over any lingering undo banner.
    await replaceUndoAction(null);
    setNotice(
      ids.length === 1 ? 'Added to collection' : `Added ${ids.length} ${noteWord} to collection`,
    );
  }

  async function handleIncrementCollection(noteId: string) {
    if (!noteId) return;
    const wasEmpty = (cartQuantities[noteId] ?? 0) === 0;
    const nextItems = await store.addToCart([noteId]);
    setCartItems(nextItems);
    await replaceUndoAction(null);
    // Only toast the first add — repeated +1 taps stay quiet.
    if (wasEmpty) setNotice('Added to collection');
  }

  async function handleDecrementCollection(noteId: string) {
    if (!noteId) return;
    const qty = cartQuantities[noteId] ?? 0;
    if (qty <= 0) return;
    await replaceUndoAction(null);
    if (qty === 1) {
      setCartItems(await store.removeFromCart(noteId));
      setNotice('Removed from collection');
      return;
    }
    setCartItems(await store.setCartQuantity(noteId, qty - 1));
  }

  async function handleAddActiveToCart() {
    if (!activeNoteId) return;
    await handleAddToCart([activeNoteId]);
  }

  async function handleToggleSorted(noteId: string) {
    if (!SHOW_SORTED) return;
    const emoji: ReactionEmoji = '✅';
    await store.toggleReaction(noteId, emoji);
    setReactions(await store.listAllReactions());
  }

  async function handleCartQuantity(noteId: string, quantity: number) {
    setCartItems(await store.setCartQuantity(noteId, quantity));
  }

  async function handleRemoveFromCart(noteId: string) {
    setCartItems(await store.removeFromCart(noteId));
  }

  async function handleClearCart() {
    if (cartItems.length === 0) return;
    const snapshot = cartItems.map((item) => ({ ...item }));
    await store.clearCart();
    setCartItems([]);
    await replaceUndoAction({ kind: 'cart-clear', items: snapshot });
  }

  async function handleLinkNotes(noteIds: string[], hubId?: string) {
    if (!canEdit) {
      throw new Error('Could not link that part');
    }
    const ids = [...new Set(noteIds)].filter(Boolean);
    if (ids.length < 2) {
      throw new Error('Could not link that part');
    }
    const owned = isAdmin ? undefined : new Set(mutableNoteIdsAmong(ids));
    if (owned && owned.size === 0) {
      setNotice('You can only link notes you created');
      throw new Error('You can only link notes you created');
    }
    const { links, created } = await store.linkNotes(ids, {
      ...(owned ? { mutableNoteIds: owned } : {}),
      ...(hubId ? { hubId } : {}),
    });
    setNoteLinks(links);
    if (created.length === 0) {
      setNotice('Already linked');
      return;
    }
    await replaceUndoAction({ kind: 'note-link', pairs: created });
  }

  async function handleRemoveRelated(
    otherNoteId: string,
    kind: 'similar' | 'usedWith',
  ) {
    if (!canMutateOpenNote || !activeNoteId) return;
    if (kind === 'similar') {
      const before = similarLinks.find(
        (l) =>
          (l.noteIdA === activeNoteId && l.noteIdB === otherNoteId) ||
          (l.noteIdB === activeNoteId && l.noteIdA === otherNoteId),
      );
      const links = await store.unlinkSimilarNotes(activeNoteId, otherNoteId);
      setSimilarLinks(links);
      if (before) {
        await replaceUndoAction({ kind: 'similar-unlink', pairs: [before] });
      }
      return;
    }
    const before = noteLinks.find(
      (l) =>
        (l.noteIdA === activeNoteId && l.noteIdB === otherNoteId) ||
        (l.noteIdB === activeNoteId && l.noteIdA === otherNoteId),
    );
    const links = await store.unlinkNotes(activeNoteId, otherNoteId);
    setNoteLinks(links);
    if (before) {
      await replaceUndoAction({ kind: 'note-unlink', pairs: [before] });
    }
  }

  async function handleAddUsedWith(otherNoteId: string) {
    if (!canMutateOpenNote || !activeNoteId) {
      throw new Error('Could not link that part');
    }
    await handleLinkNotes([activeNoteId, otherNoteId]);
  }

  async function handleAddSimilar(otherNoteId: string) {
    if (!canMutateOpenNote || !activeNoteId) {
      throw new Error('Could not mark that part similar');
    }
    const ids = [activeNoteId, otherNoteId];
    const owned = isAdmin ? undefined : new Set(mutableNoteIdsAmong(ids));
    if (owned && owned.size === 0) {
      setNotice('You can only link notes you created');
      throw new Error('You can only link notes you created');
    }
    const { links, created } = await store.linkSimilarNotes(ids, {
      ...(owned ? { mutableNoteIds: owned } : {}),
    });
    setSimilarLinks(links);
    if (created.length === 0) {
      setNotice('Already marked similar');
      return;
    }
    await replaceUndoAction({ kind: 'similar-link', pairs: created });
  }

  async function handleUpdateNotes(
    noteIds: string[],
    patch: NoteFieldPatch,
    options?: { message?: string },
  ) {
    if (!canEdit) return;
    const ids = mutableNoteIdsAmong([...new Set(noteIds)].filter(Boolean));
    if (ids.length === 0) return;

    const before: Array<{ id: string; patch: NoteFieldPatch }> = [];
    const previousById = new Map<string, NoteWithUrls>();
    for (const id of ids) {
      const note = notes.find((n) => n.id === id);
      if (!note) continue;
      before.push({ id, patch: snapshotNotePatch(note, patch) });
      previousById.set(id, note);
    }
    if (before.length === 0) return;

    const now = Date.now();
    const bumpActivity = patchBumpsWallActivity(patch);
    setNotes((prev) => {
      const next = prev.map((n) => {
        if (!previousById.has(n.id)) return n;
        return {
          ...n,
          ...(patch.disposition !== undefined
            ? { disposition: patch.disposition }
            : {}),
          ...(patch.guidelineLines !== undefined
            ? { guidelineLines: patch.guidelineLines }
            : {}),
          ...('categoryId' in patch
            ? { categoryId: patch.categoryId ?? null }
            : {}),
          ...('stockId' in patch
            ? {
                stockId: patch.stockId ?? null,
                stockManual: patch.stockId != null,
              }
            : {}),
          ...('photoSource' in patch
            ? { photoSource: patch.photoSource ?? null }
            : {}),
          ...(patch.labelIds !== undefined
            ? { labelIds: [...patch.labelIds] }
            : {}),
          ...(patch.archived !== undefined
            ? { archived: patch.archived }
            : {}),
          ...(bumpActivity ? { activityAt: now } : {}),
        };
      });
      return [...next].sort(compareWallNotes);
    });

    try {
      for (const id of ids) {
        markLocalNoteTouch(id);
        const updated = await store.updateNote(id, patch);
        if (updated) {
          rememberNoteVersion(updated);
          setNotes((prev) => {
            const next = prev.map((n) => (n.id === updated.id ? updated : n));
            return [...next].sort(compareWallNotes);
          });
        }
      }
      if (patch.labelIds) {
        setLabels(await store.listLabels());
      }
      await replaceUndoAction({
        kind: 'patch',
        message:
          options?.message ??
          describeBulkPatch(before.length, patch, noteTypes, stockLocations),
        before,
      });
    } catch {
      setNotes((prev) => {
        const next = prev.map((n) => previousById.get(n.id) ?? n);
        return [...next].sort(compareWallNotes);
      });
      setNotice(
        'categoryId' in patch
          ? 'Could not update type'
          : 'Could not save changes',
      );
    }
  }

  async function handleApplyGuidelineBulk(
    noteIds: string[],
    edit: BulkGuidelineEdit,
  ) {
    if (!canEdit) return;
    const ids = mutableNoteIdsAmong([...new Set(noteIds)].filter(Boolean));
    if (ids.length === 0) return;

    const before: Array<{ id: string; patch: NoteFieldPatch }> = [];
    const updates: Array<{ id: string; guidelineLines: GuidelineLine[] }> = [];

    for (const id of ids) {
      const note = notes.find((n) => n.id === id);
      if (!note) continue;
      const current = resolveGuidelineLines(note);
      const next =
        edit.mode === 'replaceAll'
          ? normalizeGuidelineLines(edit.lines)
          : upsertGuidelineLineByWhen(current, {
              when: edit.when,
              action: edit.action,
              how: edit.how,
            });
      before.push({ id, patch: { guidelineLines: current } });
      updates.push({ id, guidelineLines: next });
    }
    if (updates.length === 0) return;

    setNotes((prev) =>
      prev.map((n) => {
        const update = updates.find((u) => u.id === n.id);
        if (!update) return n;
        return {
          ...n,
          guidelineLines: update.guidelineLines,
          disposition: primaryDispositionFromLines(update.guidelineLines),
        };
      }),
    );

    try {
      for (const entry of updates) {
        const updated = await store.updateNote(entry.id, {
          guidelineLines: entry.guidelineLines,
        });
        if (updated) {
          setNotes((prev) =>
            prev.map((n) => (n.id === updated.id ? updated : n)),
          );
        }
      }
    } catch {
      await refresh();
      setNotice('Could not save changes');
      return;
    }

    const noteWord = updates.length === 1 ? 'note' : 'notes';
    const message =
      edit.mode === 'replaceAll'
        ? edit.lines.length === 0
          ? `Cleared guidelines on ${updates.length} ${noteWord}`
          : `Replaced guidelines on ${updates.length} ${noteWord}`
        : `Set “${edit.when} → ${
            DISPOSITIONS.find((d) => d.id === edit.action)?.short ?? edit.action
          }” on ${updates.length} ${noteWord}`;

    await replaceUndoAction({
      kind: 'patch',
      message,
      before,
    });
  }

  async function handleAddLabelToNotes(noteIds: string[], labelId: string) {
    if (!canEdit) return;
    const ids = mutableNoteIdsAmong([...new Set(noteIds)].filter(Boolean));
    if (ids.length === 0) return;

    const before: Array<{ id: string; patch: NoteFieldPatch }> = [];
    const updates: Array<{ id: string; labelIds: string[] }> = [];
    for (const id of ids) {
      const note = notes.find((n) => n.id === id);
      if (!note || note.labelIds.includes(labelId)) continue;
      before.push({ id, patch: { labelIds: [...note.labelIds] } });
      updates.push({ id, labelIds: [...note.labelIds, labelId] });
    }
    if (updates.length === 0) return;

    setNotes((prev) =>
      prev.map((n) => {
        const update = updates.find((u) => u.id === n.id);
        if (!update) return n;
        return {
          ...n,
          labelIds: update.labelIds,
        };
      }),
    );

    try {
      for (const entry of updates) {
        const updated = await store.updateNote(entry.id, {
          labelIds: entry.labelIds,
        });
        if (updated) {
          setNotes((prev) =>
            prev.map((n) => (n.id === updated.id ? updated : n)),
          );
        }
      }
    } catch {
      await refresh();
      setNotice('Could not save changes');
      return;
    }

    const labelName = labels.find((l) => l.id === labelId)?.name ?? 'label';
    const noteWord = updates.length === 1 ? 'note' : 'notes';
    await replaceUndoAction({
      kind: 'patch',
      message: `Added #${labelName} to ${updates.length} ${noteWord}`,
      before,
    });
  }

  async function handleAssignNotes(
    noteIds: string[],
    target: NoteAssignTarget,
  ) {
    if (!canEdit) return;
    await handleUpdateNotes(noteIds, noteAssignPatch(target), {
      message: describeNoteAssign(noteIds, target),
    });
    setSelectionClearNonce((n) => n + 1);
  }


  async function handleCreateLabel(name: string) {
    if (!canEdit) throw new Error('View-only access');
    const label = await store.createLabel(name);
    setLabels(await store.listLabels());
    return label;
  }

  async function handleSidebarCreateLabel(name: string) {
    if (!canEdit) throw new Error('View-only access');
    const label = await handleCreateLabel(name);
    setView('notes');
    setFilterLabelIds((current) =>
      current.includes(label.id) ? current : [...current, label.id],
    );
    return label;
  }

  async function handleCreateNoteType(
    name: string,
    parentId?: string | null,
  ) {
    if (!canEdit) throw new Error('View-only access');
    const noteType = await store.createNoteType(name, parentId);
    setNoteTypes(await store.listNoteTypes());
    setView('notes');
    setFilterCategoryId(noteType.id);
    return noteType;
  }

  async function handleCreateStock(name: string) {
    if (!canEdit) throw new Error('View-only access');
    const location = await store.createStockLocation(name);
    setStockLocations(await store.listStockLocations());
    selectStock(location.id);
    return location;
  }

  async function handleSidebarCreateStock(name: string) {
    if (!canEdit) throw new Error('View-only access');
    return handleCreateStock(name);
  }

  async function handleDeleteLabel(labelId: string) {
    if (!canManageSharedTaxonomy(membership?.role)) return;
    await store.deleteLabel(labelId);
    setLabels(await store.listLabels());
    setFilterLabelIds((current) => current.filter((id) => id !== labelId));
    await refresh();
  }

  async function handleDeleteNoteType(typeId: string) {
    if (!canManageSharedTaxonomy(membership?.role)) return;
    const removeIds = noteTypeDeleteIds(noteTypes, typeId);
    await store.deleteNoteType(typeId);
    setNoteTypes(await store.listNoteTypes());
    setFilterCategoryId((current) =>
      current && removeIds.has(current) ? null : current,
    );
    if (
      createDefaults.categoryId &&
      removeIds.has(createDefaults.categoryId)
    ) {
      updateCreateDefaults({ ...createDefaults, categoryId: null });
    }
    await refresh();
  }

  const handleAddImagesRef = useRef(handleAddImages);
  handleAddImagesRef.current = handleAddImages;
  const createNoteFromImagesRef = useRef(createNoteFromImages);
  createNoteFromImagesRef.current = createNoteFromImages;
  const pasteContextRef = useRef({
    canEdit,
    pasteOpen,
    view,
    activeNoteId,
  });
  pasteContextRef.current = { canEdit, pasteOpen, view, activeNoteId };

  useEffect(() => {
    async function onPaste(e: ClipboardEvent) {
      const pasteContext = pasteContextRef.current;
      if (
        !pasteContext.canEdit ||
        pasteContext.pasteOpen ||
        pasteContext.view !== 'notes'
      ) {
        return;
      }

      const images = clipboardImageFiles(e.clipboardData);
      if (images.length === 0) return;

      // Image files win over text. Copied photos often include a caption or URL,
      // and a focused part-number field would otherwise swallow the picture.
      e.preventDefault();
      if (pasteContext.activeNoteId) {
        if (!noteEditingRef.current) {
          setNotice('Press Edit to add photos');
          return;
        }
        await handleAddImagesRef.current(images);
        return;
      }

      await createNoteFromImagesRef.current(images);
    }

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  // B toggles barcode visibility on cards / editor / collection (View options).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'b') return;
      if (isEditableTarget(e.target)) return;

      e.preventDefault();
      setViewPrefs((prev) => {
        const next = { ...prev, barcodes: !prev.barcodes };
        saveViewPrefs(next);
        return next;
      });
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const undoMessage =
    undoAction == null
      ? ''
      : undoAction.kind === 'import'
        ? `Imported ${undoAction.ids.length} note${
            undoAction.ids.length === 1 ? '' : 's'
          } · on the wall`
        : undoAction.kind === 'delete'
          ? `Moved ${undoAction.ids.length} note${
              undoAction.ids.length === 1 ? '' : 's'
            } to bin`
          : undoAction.kind === 'cart-clear'
            ? 'Cleared collection'
            : undoAction.kind === 'note-link'
              ? undoAction.pairs.length === 1
                ? 'Linked notes'
                : `Linked ${undoAction.pairs.length} connections`
              : undoAction.kind === 'note-unlink'
                ? 'Unlinked notes'
                : undoAction.kind === 'similar-link'
                  ? 'Marked notes similar'
                  : undoAction.kind === 'similar-unlink'
                    ? 'Removed similar link'
                    : undoAction.message;

  const undoToastVisible =
    undoAction != null &&
    (undoAction.kind === 'patch'
      ? undoAction.before.length > 0
      : undoAction.kind === 'cart-clear'
        ? undoAction.items.length > 0
        : undoAction.kind === 'note-link' ||
            undoAction.kind === 'note-unlink' ||
            undoAction.kind === 'similar-link' ||
            undoAction.kind === 'similar-unlink'
          ? undoAction.pairs.length > 0
          : undoAction.ids.length > 0);

  return (
    <AppShell
      sidebarOpen={sidebarOpen}
      onToggleSidebar={() => setSidebarOpen((open) => !open)}
      search={search}
      onSearchChange={setSearch}
      orTerms={orTerms}
      onOrTermsChange={setOrTerms}
      viewPrefs={viewPrefs}
      onViewPrefsChange={updateViewPrefs}
      presence={
        SHOW_ONLINE_PRESENCE ? (
          <PresenceStrip members={onlineMembers} />
        ) : null
      }
      sidebar={
        <Sidebar
          canEdit={canEdit}
          isAdmin={isAdmin}
          onEnsureVisible={() => setSidebarOpen(true)}
          onOpenMembers={isAdmin ? () => setMembersOpen(true) : undefined}
          onBackfillWallThumbs={
            isAdmin ? () => void handleBackfillWallThumbs() : undefined
          }
          wallBackfillBusy={wallBackfillBusy}
          labels={labels}
          noteTypes={noteTypes}
          stockLocations={stockLocations}
          typeCounts={typeCounts.byTypeId}
          unsetCount={typeCounts.unset}
          labelCounts={labelCounts}
          stockCounts={stockCounts.byStockId}
          unsetStockCount={stockCounts.unset}
          view={view}
          activeLabelIds={filterLabelIds}
          activeDisposition={activeDispositionFilter}
          activeCategoryId={filterCategoryId}
          activeStockId={filterStockId}
          collectionCount={cartItems.length}
          defaultCategoryId={createDefaults.categoryId}
          defaultStockId={createDefaults.stockId}
          onPinCategory={
            canEdit
              ? (categoryId) =>
                  updateCreateDefaults({ ...createDefaults, categoryId })
              : undefined
          }
          onSelectNotes={() => {
            setView('notes');
            clearAllFilters();
            setSidebarOpen(false);
          }}
          onSelectArchive={() => {
            setView('archive');
            clearAllFilters();
            setSidebarOpen(false);
          }}
          onSelectBin={
            isAdmin
              ? () => {
                  setView('bin');
                  clearAllFilters();
                  setSidebarOpen(false);
                }
              : undefined
          }
          onSelectCollection={() => {
            setView('collection');
            clearAllFilters();
            setSidebarOpen(false);
          }}
          onSelectDisposition={(disposition) => {
            setView('notes');
            setRelatedPartKey(null);
            setRelatedPartLabel(null);
            setUsedWithHubId(null);
            setUsedWithHubLabel(null);
            setFilterDisposition((current) =>
              current === disposition ? null : disposition,
            );
            setSidebarOpen(false);
          }}
          onSelectCategoryId={(categoryId) => {
            setView('notes');
            setRelatedPartKey(null);
            setRelatedPartLabel(null);
            setUsedWithHubId(null);
            setUsedWithHubLabel(null);
            setFilterCategoryId((current) =>
              current === categoryId ? null : categoryId,
            );
            setSidebarOpen(false);
          }}
          onSelectStock={(stockId) => {
            selectStock(stockId);
            // keep sidebar open for multi-hop browsing of stock
          }}
          onToggleLabel={toggleFilterLabel}
          onCreateLabel={canEdit ? handleSidebarCreateLabel : undefined}
          onCreateType={canEdit ? handleCreateNoteType : undefined}
          onCreateStock={canEdit ? handleSidebarCreateStock : undefined}
          onDeleteLabel={
            isAdmin ? (id) => handleDeleteLabel(id) : undefined
          }
          onDeleteType={
            isAdmin ? (id) => handleDeleteNoteType(id) : undefined
          }
          onAssignNotes={canEdit ? handleAssignNotes : undefined}
          onSignOut={
            isCloudConfigured()
              ? () => {
                  void signOutCloud();
                }
              : undefined
          }
        />
      }
    >
      {!ready ? (
        <p style={{ color: 'var(--text-muted)' }}>Loading notes…</p>
      ) : view === 'collection' ? (
        <CollectionView
          rows={cartRows}
          labels={labels}
          noteTypes={noteTypes}
          stockLocations={stockLocations}
          unitCount={cartUnitCount}
          showBarcodes={viewPrefs.barcodes}
          showPhotos={viewPrefs.photos}
          showDescription={viewPrefs.description}
          showSpecialCase={viewPrefs.specialCase}
          showLabels={viewPrefs.labels}
          showAge={viewPrefs.age}
          showTypeChip={viewPrefs.typeChip}
          showStock={viewPrefs.stock}
          onOpenNote={openNote}
          onOpenPhoto={openNote}
          onPartNumberCopied={(noteId) => {
            setLastCopiedNoteId(noteId);
            setNotice('Part number copied');
          }}
          lastCopiedNoteId={lastCopiedNoteId}
          onChangeQuantity={(noteId, quantity) =>
            void handleCartQuantity(noteId, quantity)
          }
          onRemove={(noteId) => void handleRemoveFromCart(noteId)}
          onClear={() => void handleClearCart()}
          onBrowseNotes={() => {
            setView('notes');
            setSidebarOpen(false);
          }}
        />
      ) : (
        <NoteGrid
          canEdit={canEdit}
          canMutateNote={(noteId) => {
            if (view === 'bin') return isAdmin;
            const note = notes.find((n) => n.id === noteId);
            return note ? noteMutable(note.createdBy) : false;
          }}
          notes={visibleNotes}
          labels={labels}
          noteTypes={noteTypes}
          view={view}
          filterLabelIds={filterLabelIds}
          filterDisposition={activeDispositionFilter}
          filterCategoryId={filterCategoryId}
          filterStockId={filterStockId}
          search={search}
          orTerms={orTerms}
          stockLocations={stockLocations}
          cartQuantities={cartQuantities}
          createDefaultsSummary={
            canEdit && view === 'notes' ? createDefaultsSummary : undefined
          }
          onUnpinCreateType={
            canEdit
              ? () =>
                  updateCreateDefaults({
                    ...createDefaults,
                    categoryId: null,
                  })
              : undefined
          }
          onUnpinCreateStock={canEdit ? () => leaveStock() : undefined}
          sortedNoteIds={sortedNoteIds}
          showBarcodes={viewPrefs.barcodes}
          showPhotos={viewPrefs.photos}
          showDescription={viewPrefs.description}
          showSpecialCase={viewPrefs.specialCase}
          showLabels={viewPrefs.labels}
          showAge={viewPrefs.age}
          showTypeChip={viewPrefs.typeChip}
          showStock={viewPrefs.stock}
          groupBy={viewPrefs.groupBy}
          onOpenNote={openNote}
          onOpenPhoto={openNote}
          onCreateNote={canEdit ? () => void handleCreateNote() : undefined}
          onPasteNotes={canEdit ? () => setPasteOpen(true) : undefined}
          onBrowseNotes={() => {
            setView('notes');
            clearAllFilters();
            setSidebarOpen(false);
          }}
          onDeleteNotes={handleDeleteNotes}
          onRestoreNotes={
            isAdmin && view === 'bin' ? handleRestoreNotes : undefined
          }
          onPurgeNotes={
            isAdmin && view === 'bin' ? requestPurgeFromBin : undefined
          }
          onEmptyBin={
            isAdmin && view === 'bin' ? requestEmptyBin : undefined
          }
          onAddToCart={handleAddToCart}
          onIncrementCollection={
            view !== 'bin' ? handleIncrementCollection : undefined
          }
          onDecrementCollection={
            view !== 'bin' ? handleDecrementCollection : undefined
          }
          onLinkNotes={canEdit && view !== 'bin' ? handleLinkNotes : undefined}
          onUpdateNotes={handleUpdateNotes}
          onApplyGuidelineBulk={handleApplyGuidelineBulk}
          onCreateLabel={canEdit ? handleCreateLabel : undefined}
          onAddLabel={handleAddLabelToNotes}
          onClearLabel={(labelId) =>
            setFilterLabelIds((current) => current.filter((id) => id !== labelId))
          }
          onClearDisposition={() => setFilterDisposition(null)}
          onClearCategory={() => setFilterCategoryId(null)}
          onClearStock={() => leaveStock()}
          onClearAllFilters={clearWallFilters}
          onClearSearch={clearSearch}
          relatedPartKey={relatedPartKey}
          relatedPartLabel={relatedPartLabel}
          onClearRelatedPart={() => {
            setRelatedPartKey(null);
            setRelatedPartLabel(null);
          }}
          relatedCountByNoteId={relatedCountByNoteId}
          onShowRelated={showRelatedForNote}
          usedWithCountByNoteId={usedWithCounts}
          onShowUsedWith={showUsedWithForNote}
          similarCountByNoteId={similarCounts}
          onShowSimilar={showSimilarForNote}
          usedWithHubId={usedWithHubId}
          usedWithHubLabel={usedWithHubLabel}
          onClearUsedWith={() => {
            setUsedWithHubId(null);
            setUsedWithHubLabel(null);
          }}
          similarHubId={similarHubId}
          similarHubLabel={similarHubLabel}
          onClearSimilar={() => {
            setSimilarHubId(null);
            setSimilarHubLabel(null);
          }}
          searchHitReasonByNoteId={searchHitReasonByNoteId}
          onPartNumberCopied={(noteId) => {
            setLastCopiedNoteId(noteId);
            setNotice('Part number copied');
          }}
          lastCopiedNoteId={lastCopiedNoteId}
          onRequestWallImageUrl={(imageId) => {
            store.prioritizeWallImages([imageId]);
          }}
          selectionClearNonce={selectionClearNonce}
          onNotesDragStart={() => {
            // Drawer sidebar on small screens covers the grid; only auto-open
            // when the sidebar is docked (desktop drag-to-assign).
            if (window.matchMedia('(min-width: 801px)').matches) {
              setSidebarOpen(true);
            }
          }}
          onDropImages={canEdit ? (files) => void createNoteFromImages(files) : undefined}
          onAddImagesToNote={
            canEdit
              ? (noteId, files) => void handleAddImagesToNote(noteId, files)
              : undefined
          }
          imageBusyCount={imageBusyCount}
          imageBusyNoteId={imageBusyNoteId}
          pulseNoteIds={wallPulseNoteIds}
          remotePulseNoteIds={remotePulseNoteIds}
          onPulseEnd={clearWallPulse}
        />
      )}

      {pasteOpen && (
        <PasteNotesDialog
          filterSummary={pasteFilterSummary}
          existingPartKeys={existingPartKeys}
          onClose={() => setPasteOpen(false)}
          onImport={handlePasteImport}
        />
      )}

      {importBurst && (
        <ImportBurst
          key={importBurst.key}
          burstKey={importBurst.key}
          count={importBurst.count}
          onDone={() => setImportBurst(null)}
        />
      )}

      {undoToastVisible && (
        <UndoToast
          message={undoMessage}
          onUndo={() => void handleUndo()}
          onDismiss={dismissUndo}
          tone={undoAction?.kind === 'delete' ? 'default' : 'success'}
        />
      )}

      {imageBusyCount > 0 && !undoToastVisible && (
        <UndoToast
          message={`Adding ${imageBusyCount} image${
            imageBusyCount === 1 ? '' : 's'
          }…`}
          durationMs={0}
          hideDismiss
        />
      )}

      {notice && !undoToastVisible && imageBusyCount === 0 && (
        <UndoToast
          message={notice}
          onDismiss={() => setNotice(null)}
          durationMs={4000}
          tone="success"
        />
      )}

      {binPurgeIds && (
        <EmptyBinDialog
          count={binPurgeIds.length}
          busy={binPurgeBusy}
          onConfirm={() => void confirmPurgeFromBin()}
          onClose={() => {
            if (!binPurgeBusy) setBinPurgeIds(null);
          }}
        />
      )}

      {membersOpen && membership && (
        <MembersDialog
          currentUserId={membership.userId}
          onClose={() => setMembersOpen(false)}
          onRoleChanged={() => {
            void ensureWorkspaceMembership().then((next) => {
              membershipRef.current = next;
              setMembership(next);
              void refresh();
            });
          }}
        />
      )}

      {stockChoice && (
        <StockChoiceDialog
          partNumber={stockChoice.partNumber}
          customer={stockChoice.customer}
          incident={stockChoice.incident}
          installation={stockChoice.installation}
          busy={stockChoiceBusy}
          onIncident={() => {
            const choice = stockChoice;
            setStockChoiceBusy(true);
            void applyStockNameToNote(choice.noteId, choice.incident).finally(
              () => {
                setStockChoiceBusy(false);
                setStockChoice(null);
              },
            );
          }}
          onInstallation={() => {
            const choice = stockChoice;
            setStockChoiceBusy(true);
            void applyStockNameToNote(choice.noteId, choice.installation).finally(
              () => {
                setStockChoiceBusy(false);
                setStockChoice(null);
              },
            );
          }}
          onDismiss={() => {
            if (!stockChoiceBusy) setStockChoice(null);
          }}
        />
      )}

      {saveConflict && (
        <SaveConflictDialog
          holderHint={
            editLockHolderLabel
              ? `by ${editLockHolderLabel}`
              : saveConflict.serverNote.updatedAt
                ? `updated ${new Date(saveConflict.serverNote.updatedAt).toLocaleString()}`
                : null
          }
          busy={saveConflictBusy}
          onReload={() => void handleConflictReload()}
          onKeepMine={() => void handleConflictKeepMine()}
          onDismiss={handleConflictDismiss}
        />
      )}

      {activeNote && (
        <WallPhotoViewer
          key={editorEpoch}
          note={activeNote}
          labels={labels}
          noteTypes={noteTypes}
          stockLocations={stockLocations}
          notes={notes}
          relatedNotes={originRelatedNotes}
          canEdit={canEditActiveNote && !activeNoteIsBinned}
          readOnly={editorReadOnly}
          startInEdit={startNoteInEdit}
          onEditingChange={(editing) => {
            noteEditingRef.current = editing;
            setNoteEditing(editing);
            if (editing) setStartNoteInEdit(false);
          }}
          canManageAsk={
            isAdmin &&
            noteEditing &&
            !editLockedByOther &&
            !editLock.checking &&
            !activeNoteIsBinned &&
            !previewingRelated
          }
          authorLabel={activeAuthorLabel}
          showBarcodes={viewPrefs.barcodes}
          cartQuantity={cartQuantities[activeNote.id] ?? 0}
          sorted={SHOW_SORTED ? sortedNoteIds.has(activeNote.id) : false}
          onToggleSorted={
            SHOW_SORTED
              ? () => void handleToggleSorted(activeNote.id)
              : undefined
          }
          imageBusyCount={
            imageBusyNoteId === activeNote.id ? imageBusyCount : 0
          }
          editLockHolder={editLockHolderLabel}
          editLockChecking={editLock.checking && canEditActiveNote}
          editLockUncertain={editLock.claimFailed && canEditActiveNote}
          canTakeOverEditLock={canEditActiveNote && editLockedByOther}
          takeOverBusy={editLock.claiming}
          onTakeOverEditLock={() => handleTakeOverEditLock()}
          onClose={(draft) => void handleCloseEditor(draft)}
          onSave={handleSaveMeta}
          onCreateLabel={handleCreateLabel}
          onAddImages={handleAddImages}
          onRemoveImage={handleRemoveImage}
          onReorderImages={handleReorderImages}
          onDelete={handleDelete}
          onRestore={
            activeNoteIsBinned && isAdmin
              ? handleRestoreActiveNote
              : undefined
          }
          onAddToCart={handleAddActiveToCart}
          onOpenRelated={(noteId) => openNote(noteId)}
          onRemoveRelated={
            !editorReadOnly && !previewingRelated
              ? handleRemoveRelated
              : undefined
          }
          onAddUsedWith={
            !editorReadOnly && !previewingRelated ? handleAddUsedWith : undefined
          }
          onAddSimilar={
            !editorReadOnly && !previewingRelated ? handleAddSimilar : undefined
          }
          browseIds={browseIds}
          originNote={originNote}
          previewing={previewingRelated}
          onOpenThisNote={() => {
            if (activeNoteId) openNote(activeNoteId, { asOrigin: true });
          }}
          onStepWall={stepWall}
          canStepWall={canStepWall}
          onPartNumberCopied={() => {
            setLastCopiedNoteId(activeNote.id);
            setNotice('Part number copied');
          }}
        />
      )}
    </AppShell>
  );
}
