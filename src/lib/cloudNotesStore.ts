import type {
  CartItem,
  GuidelineLine,
  Label,
  Note,
  NoteAskItem,
  NoteBackground,
  NoteDisposition,
  NoteLink,
  NoteType,
  NoteTypeColor,
  NoteTypeIcon,
  NoteWithUrls,
  Reaction,
  ReactionEmoji,
  StockLocation,
} from './types';
import { DEFAULT_NOTE_TYPES, legacyCategoryToTypeId } from './types';
import { guessIconFromName, nextNoteTypeColor } from './noteTypes';
import { getSupabase } from './supabaseClient';
import {
  alwaysGuidelineLines,
  primaryDispositionFromLines,
  resolveGuidelineLines,
} from './guidelineLines';
import { normalizeAskItems } from './noteAskItems';
import { fetchLibraryOwnerId } from './workspace';
import { linkKey, normalizeLinkPair, pairsForLinkAction } from './noteLinks';
import { NOTE_PREVIEW_IMAGE_LIMIT } from './config';
import {
  forgetCachedSignedUrl,
  getCachedSignedUrls,
  putCachedSignedUrls,
} from './signedUrlCache';
import { prefetchImages } from './prefetchImages';
import { encodeWallThumb, wallDerivativePath } from './wallThumb';
import { NoteUpdateConflictError } from './noteUpdateConflict';
import { aggregateReactionRows } from './aggregateReactions';
import { parsePhotoSource } from './photoSources';
import type { PhotoSource } from './types';
import { patchBumpsWallActivity } from './noteActivity';
import { compareWallNotes } from './sortWallNotes';

const BUCKET = 'note-images';

export type UpdateNoteOptions = {
  /**
   * Only apply the update when the row's `updated_at` still matches.
   * Prefer the note's `updatedAtIso` when available.
   */
  expectedUpdatedAtIso?: string;
  /** Milliseconds fallback when ISO is unavailable (local / legacy). */
  expectedUpdatedAt?: number;
  /** Skip the version check (Keep mine / forced overwrite). */
  force?: boolean;
};

/** image id → storage path (needed to re-sign full URLs after wall hydrate). */
const storagePathByImageId = new Map<string, string>();

type NoteRow = {
  id: string;
  owner_id: string;
  created_by: string;
  title: string;
  on_part_number?: string | null;
  description: string;
  background: string;
  disposition: string;
  guideline_lines?: GuidelineLine[] | null;
  /** Legacy text category; kept for migration / read fallback. */
  category: string;
  category_id: string | null;
  stock_id: string | null;
  stock_manual?: boolean | null;
  photo_source?: string | null;
  special_case: string;
  pinned: boolean;
  archived: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  activity_at?: string | null;
  ask_items?: NoteAskItem[] | null;
};

type NoteTypeRow = {
  id: string;
  name: string;
  color: string;
  icon: string;
  parent_id: string | null;
};

type ImageRow = {
  id: string;
  note_id: string;
  storage_path: string;
  position: number;
};

type LabelRow = { id: string; name: string };
type NoteLabelRow = { note_id: string; label_id: string };
type CartRow = { note_id: string; quantity: number; added_at?: string | null };
type ReactionRow = {
  id: string;
  note_id: string;
  emoji: string;
  count: number;
  owner_id?: string;
};

function ms(iso: string | null | undefined): number {
  return iso ? new Date(iso).getTime() : Date.now();
}

function iso(msValue: number | null | undefined): string | null {
  if (msValue == null) return null;
  return new Date(msValue).toISOString();
}

/** Build a NoteWithUrls from an insert/select row without a second fetch. */
function noteFromRow(
  row: NoteRow,
  labelIds: string[] = [],
  images: NoteWithUrls['images'] = [],
): NoteWithUrls {
  const guidelineLines = resolveGuidelineLines({
    guidelineLines: row.guideline_lines,
    disposition: (row.disposition as NoteDisposition) ?? 'none',
  });
  return {
    id: row.id,
    createdBy: row.created_by || row.owner_id,
    title: row.title,
    onPartNumber: row.on_part_number ?? '',
    description: row.description,
    background: row.background as NoteBackground,
    disposition: primaryDispositionFromLines(guidelineLines),
    guidelineLines,
    categoryId: row.category_id ?? legacyCategoryToTypeId(row.category),
    stockId: row.stock_id ?? null,
    stockManual: Boolean(row.stock_manual ?? row.stock_id),
    photoSource: parsePhotoSource(row.photo_source),
    specialCase: row.special_case ?? '',
    askItems: normalizeAskItems(row.ask_items),
    pinned: row.pinned,
    archived: row.archived,
    deletedAt: row.deleted_at ? ms(row.deleted_at) : null,
    createdAt: ms(row.created_at),
    updatedAt: ms(row.updated_at),
    updatedAtIso: row.updated_at,
    activityAt: ms(row.activity_at ?? row.updated_at),
    labelIds,
    images,
  };
}

async function requireUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user) throw new Error('Not signed in');
  return data.user.id;
}

/** Shared library owner — all notes/labels/types/images use this id. */
async function requireLibraryOwnerId(): Promise<string> {
  await requireUserId();
  return fetchLibraryOwnerId();
}

/** Role is stable for a session — don't re-RPC on every thumb backfill. */
let canEditLibraryMemo: Promise<boolean> | null = null;

async function canEditLibraryRpc(): Promise<boolean> {
  if (!canEditLibraryMemo) {
    canEditLibraryMemo = (async () => {
      const { data, error } = await getSupabase().rpc('can_edit_library');
      if (error) throw new Error(error.message);
      return Boolean(data);
    })().catch((err) => {
      canEditLibraryMemo = null;
      throw err;
    });
  }
  return canEditLibraryMemo;
}

function throwIf(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

/** 12h — matches a long browsing session without re-signing constantly. */
const SIGNED_URL_TTL_SEC = 60 * 60 * 12;

/** Sign full-resolution URLs. Does not download the files. */
async function signedUrlsForPaths(
  fullPaths: string[],
): Promise<Map<string, string>> {
  const fullWanted = [...new Set(fullPaths.filter(Boolean))];
  const fullByPath = new Map<string, string>();

  const fullToSign: string[] = [];
  for (const path of fullWanted) {
    const cached = getCachedSignedUrls(path)?.full;
    if (cached) fullByPath.set(path, cached);
    else fullToSign.push(path);
  }

  if (fullToSign.length === 0) return fullByPath;

  const storage = getSupabase().storage.from(BUCKET);
  const { data: fullData, error: fullError } = await storage.createSignedUrls(
    fullToSign,
    SIGNED_URL_TTL_SEC,
  );
  throwIf(fullError);
  for (let i = 0; i < (fullData ?? []).length; i++) {
    const item = fullData![i];
    const path = item.path ?? fullToSign[i];
    if (path && item.signedUrl) {
      fullByPath.set(path, item.signedUrl);
      putCachedSignedUrls(path, { full: item.signedUrl }, SIGNED_URL_TTL_SEC);
    }
  }

  return fullByPath;
}

type ThumbProbe = 'ok' | 'missing' | 'timeout';

/**
 * Confirm a signed URL is a real image and warm the HTTP cache.
 * `createSignedUrl` can mint a token for a missing key, so a URL alone
 * is not proof the `.wall.jpg` exists.
 */
function probeWallImage(url: string, timeoutMs = 20000): Promise<ThumbProbe> {
  if (typeof window === 'undefined') return Promise.resolve('missing');
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result: ThumbProbe) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };
    const timer = window.setTimeout(() => finish('timeout'), timeoutMs);
    img.decoding = 'async';
    img.onload = () => finish('ok');
    img.onerror = () => finish('missing');
    img.src = url;
  });
}

/**
 * Batch-sign `{path}.wall.jpg` and keep only URLs that actually load.
 * A successful probe has already downloaded the small JPEG.
 */
async function signAndVerifyWallThumbs(originalPaths: string[]): Promise<{
  verified: Map<string, string>;
  missing: string[];
}> {
  const verified = new Map<string, string>();
  const missing: string[] = [];
  const unique = [...new Set(originalPaths.filter(Boolean))];
  if (unique.length === 0) return { verified, missing };

  const storage = getSupabase().storage.from(BUCKET);
  const wallPaths = unique.map((path) => wallDerivativePath(path));
  const { data, error } = await storage.createSignedUrls(
    wallPaths,
    SIGNED_URL_TTL_SEC,
  );
  throwIf(error);

  const probes = await Promise.all(
    unique.map(async (original, index) => {
      const signed = data?.[index]?.signedUrl;
      if (!signed) return { original, probe: 'missing' as ThumbProbe, signed: '' };
      const probe = await probeWallImage(signed);
      return { original, probe, signed };
    }),
  );

  for (const row of probes) {
    if (row.probe === 'ok' && row.signed) verified.set(row.original, row.signed);
    else if (row.probe === 'missing') missing.push(row.original);
  }
  return { verified, missing };
}

/** Keep `.in(...)` filters under PostgREST URL size limits. */
const NOTE_ID_IN_CHUNK = 80;

async function labelIdsByNote(
  noteIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (noteIds.length === 0) return map;
  for (let i = 0; i < noteIds.length; i += NOTE_ID_IN_CHUNK) {
    const chunk = noteIds.slice(i, i + NOTE_ID_IN_CHUNK);
    const { data, error } = await getSupabase()
      .from('note_labels')
      .select('note_id, label_id')
      .in('note_id', chunk);
    throwIf(error);
    for (const row of (data ?? []) as NoteLabelRow[]) {
      const list = map.get(row.note_id) ?? [];
      list.push(row.label_id);
      map.set(row.note_id, list);
    }
  }
  return map;
}

async function imagesByNote(
  noteIds: string[],
): Promise<Map<string, ImageRow[]>> {
  const map = new Map<string, ImageRow[]>();
  if (noteIds.length === 0) return map;
  for (let i = 0; i < noteIds.length; i += NOTE_ID_IN_CHUNK) {
    const chunk = noteIds.slice(i, i + NOTE_ID_IN_CHUNK);
    const { data, error } = await getSupabase()
      .from('note_images')
      .select('id, note_id, storage_path, position')
      .in('note_id', chunk)
      .order('position', { ascending: true });
    throwIf(error);
    for (const row of (data ?? []) as ImageRow[]) {
      storagePathByImageId.set(row.id, row.storage_path);
      const list = map.get(row.note_id) ?? [];
      list.push(row);
      map.set(row.note_id, list);
    }
  }
  // Keep positions stable after chunked fetches.
  for (const [, list] of map) {
    list.sort((a, b) => a.position - b.position);
  }
  return map;
}

type HydrateMode = 'wall' | 'full';

/** Apply session-cached signed URLs onto note images (no network). */
function applyCachedImageUrls(notes: NoteWithUrls[]): NoteWithUrls[] {
  let any = false;
  const next = notes.map((note) => {
    let noteChanged = false;
    const images = note.images.map((img) => {
      const path = storagePathByImageId.get(img.id);
      if (!path) return img;
      const cached = getCachedSignedUrls(path);
      if (!cached?.full && !cached?.thumb) return img;
      // Prefer small wall derivative (thumb) for cards; full for editor.
      const url = cached.full || cached.thumb || img.url;
      const thumbUrl = cached.thumb || cached.full || img.thumbUrl;
      if (url === img.url && thumbUrl === img.thumbUrl) return img;
      noteChanged = true;
      return { ...img, url, thumbUrl };
    });
    if (!noteChanged) return note;
    any = true;
    return { ...note, images };
  });
  return any ? next : notes;
}

async function hydrateRows(
  rows: NoteRow[],
  mode: HydrateMode = 'full',
): Promise<NoteWithUrls[]> {
  const ids = rows.map((r) => r.id);
  const [labelsMap, imagesMap] = await Promise.all([
    labelIdsByNote(ids),
    imagesByNote(ids),
  ]);

  // Wall mode is cache-only here so the grid can paint immediately.
  // Missing thumbs are filled later by resolveWallThumbs (batched).
  const fullPaths: string[] = [];

  if (mode === 'full') {
    for (const id of ids) {
      for (const img of imagesMap.get(id) ?? []) {
        fullPaths.push(img.storage_path);
      }
    }
  }

  const fullByPath =
    mode === 'full'
      ? await signedUrlsForPaths(fullPaths)
      : new Map<string, string>();

  if (mode === 'full' && fullPaths.length > 0) {
    const needThumb = fullPaths.filter((path) => {
      const cached = getCachedSignedUrls(path);
      // A thumb equal to the full URL is the legacy original fallback.
      return !cached?.thumb || cached.thumb === cached.full;
    });
    if (needThumb.length > 0) {
      const { verified } = await signAndVerifyWallThumbs(needThumb);
      for (const [path, url] of verified) {
        putCachedSignedUrls(path, { thumb: url }, SIGNED_URL_TTL_SEC);
        lazyBackfillDone.add(path);
      }
    }
  }

  const notes = rows.map((row) => {
    const imageRows = imagesMap.get(row.id) ?? [];
    const images = imageRows.map((img, index) => {
      const path = img.storage_path;
      const cached = getCachedSignedUrls(path);
      const full = fullByPath.get(path) ?? cached?.full ?? '';
      const wallThumb =
        cached?.thumb && cached.thumb !== full ? cached.thumb : '';
      const thumb = wallThumb || cached?.thumb || '';
      if (mode === 'wall') {
        // Keep slots even without URLs so cards reserve photo space + overflow.
        // Prefer the .wall.jpg thumb. Full is only present for a legacy fallback.
        const preview = wallThumb || thumb || full;
        return {
          id: img.id,
          position: img.position,
          url: index < NOTE_PREVIEW_IMAGE_LIMIT ? full || preview : full || '',
          thumbUrl: index < NOTE_PREVIEW_IMAGE_LIMIT ? preview : '',
        };
      }
      if (!full && !thumb) {
        return {
          id: img.id,
          position: img.position,
          url: '',
          thumbUrl: '',
        };
      }
      return {
        id: img.id,
        position: img.position,
        url: full || thumb,
        // Keep a distinct wall thumb so the editor strip does not pull the original.
        thumbUrl: wallThumb || thumb || full,
      };
    });
    const guidelineLines = resolveGuidelineLines({
      guidelineLines: row.guideline_lines,
      disposition: (row.disposition as NoteDisposition) ?? 'none',
    });
    const note: NoteWithUrls = {
      id: row.id,
      createdBy: row.created_by || row.owner_id,
      title: row.title,
      onPartNumber: row.on_part_number ?? '',
      description: row.description,
      background: row.background as NoteBackground,
      disposition: primaryDispositionFromLines(guidelineLines),
      guidelineLines,
      categoryId:
        row.category_id ?? legacyCategoryToTypeId(row.category),
      stockId: row.stock_id ?? null,
      stockManual: Boolean(row.stock_manual ?? row.stock_id),
      photoSource: parsePhotoSource(row.photo_source),
      specialCase: row.special_case ?? '',
      askItems: normalizeAskItems(row.ask_items),
      pinned: row.pinned,
      archived: row.archived,
      deletedAt: row.deleted_at ? ms(row.deleted_at) : null,
      createdAt: ms(row.created_at),
      updatedAt: ms(row.updated_at),
      updatedAtIso: row.updated_at,
      activityAt: ms(row.activity_at ?? row.updated_at),
      labelIds: labelsMap.get(row.id) ?? [],
      images,
    };
    return note;
  });

  return notes.sort(compareWallNotes);
}

/**
 * Wall preview signing uses batch `createSignedUrls` (one round-trip).
 * Viewport / near-viewport paths are signed before the rest of the wall.
 */
const WALL_URL_SIGN_BATCH = 24;
/** First paint: roughly one screen of card previews (one image each by default). */
const WALL_VIEWPORT_FIRST_PATHS = 24;

type WallSignState = {
  notes: NoteWithUrls[];
  onBatch?: (notes: NoteWithUrls[]) => void;
  /** Paths that should be signed before the backlog (viewport). */
  priority: string[];
  backlog: string[];
  running: boolean;
  generation: number;
};

let wallSign: WallSignState | null = null;
let wallSignGeneration = 0;

function collectMissingWallPaths(notes: NoteWithUrls[]): string[] {
  const missingPaths: string[] = [];
  const seen = new Set<string>();
  for (const note of notes) {
    for (const img of note.images.slice(0, NOTE_PREVIEW_IMAGE_LIMIT)) {
      const path = storagePathByImageId.get(img.id);
      if (!path || seen.has(path)) continue;
      seen.add(path);
      const cached = getCachedSignedUrls(path);
      // Wall can show either a .wall.jpg thumb or a full fallback.
      if (cached?.thumb || cached?.full) continue;
      missingPaths.push(path);
    }
  }
  return missingPaths;
}

/** Last notes + patch callback so lazy backfill can refresh the wall. */
let wallUrlListener: ((notes: NoteWithUrls[]) => void) | null = null;
let wallNotesSnapshot: NoteWithUrls[] | null = null;

const lazyBackfillPending = new Set<string>();
const lazyBackfillDone = new Set<string>();
const lazyBackfillFailed = new Set<string>();
let lazyBackfillActive = 0;
const LAZY_BACKFILL_CONCURRENCY = 2;

/**
 * True only if the wall object is actually fetchable.
 * createSignedUrl alone is not enough — Supabase may sign missing keys.
 */
async function fetchWallDerivativeSignedUrl(
  storagePath: string,
  ttlSec: number = SIGNED_URL_TTL_SEC,
): Promise<string | null> {
  const storage = getSupabase().storage.from(BUCKET);
  const wallPath = wallDerivativePath(storagePath);
  const { data, error } = await storage.createSignedUrl(wallPath, ttlSec);
  if (error || !data?.signedUrl) return null;
  try {
    const res = await fetch(data.signedUrl, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
    });
    // 200 / 206 = object exists; 404 = signed ghost for a missing key.
    if (res.ok || res.status === 206) return data.signedUrl;
  } catch {
    // network / CORS — treat as missing
  }
  return null;
}

/**
 * Download original → encode small JPEG → upload `{path}.wall.jpg`.
 * Returns true when the derivative exists afterward.
 */
async function createWallDerivativeForPath(
  storagePath: string,
  options?: { knownMissing?: boolean },
): Promise<boolean> {
  if (!(await canEditLibraryRpc())) return false;
  const storage = getSupabase().storage.from(BUCKET);
  const wallPath = wallDerivativePath(storagePath);

  if (!options?.knownMissing) {
    const existingUrl = await fetchWallDerivativeSignedUrl(storagePath);
    if (existingUrl) {
      putCachedSignedUrls(
        storagePath,
        { thumb: existingUrl },
        SIGNED_URL_TTL_SEC,
      );
      return true;
    }
  }

  const { data: file, error: downloadError } = await storage.download(
    storagePath,
  );
  if (downloadError || !file) return false;

  const wallBlob = await encodeWallThumb(file);
  if (!wallBlob) return false;

  const { error: uploadError } = await storage.upload(wallPath, wallBlob, {
    contentType: 'image/jpeg',
    upsert: true,
  });
  if (uploadError) return false;

  const { data: signed } = await storage.createSignedUrl(
    wallPath,
    SIGNED_URL_TTL_SEC,
  );
  if (signed?.signedUrl) {
    putCachedSignedUrls(
      storagePath,
      { thumb: signed.signedUrl },
      SIGNED_URL_TTL_SEC,
    );
  }
  return true;
}

function publishWallUrlUpdate() {
  if (!wallNotesSnapshot || !wallUrlListener) return;
  wallNotesSnapshot = applyCachedImageUrls(wallNotesSnapshot);
  if (wallSign) wallSign.notes = wallNotesSnapshot;
  wallUrlListener(wallNotesSnapshot);
}

async function pumpLazyWallBackfill(): Promise<void> {
  while (
    lazyBackfillActive < LAZY_BACKFILL_CONCURRENCY &&
    lazyBackfillPending.size > 0
  ) {
    const path = lazyBackfillPending.values().next().value as string | undefined;
    if (!path) break;
    lazyBackfillPending.delete(path);
    lazyBackfillActive += 1;
    void (async () => {
      try {
        const ok = await createWallDerivativeForPath(path, {
          knownMissing: true,
        });
        if (ok) {
          lazyBackfillDone.add(path);
          publishWallUrlUpdate();
        } else {
          lazyBackfillFailed.add(path);
          await paintOriginalFallbacks([path]);
          publishWallUrlUpdate();
        }
      } catch (err) {
        console.warn('lazy wall backfill failed', path, err);
        lazyBackfillFailed.add(path);
        try {
          await paintOriginalFallbacks([path]);
          publishWallUrlUpdate();
        } catch (fallbackErr) {
          console.warn('original fallback failed', path, fallbackErr);
        }
      } finally {
        lazyBackfillActive -= 1;
        void pumpLazyWallBackfill();
      }
    })();
  }
}

/** Queue background creation of missing `.wall.jpg` files (editors only). */
function queueLazyWallBackfill(originalPaths: string[]): void {
  let added = false;
  for (const path of originalPaths) {
    if (
      !path ||
      lazyBackfillDone.has(path) ||
      lazyBackfillFailed.has(path) ||
      lazyBackfillPending.has(path)
    ) {
      continue;
    }
    lazyBackfillPending.add(path);
    added = true;
  }
  if (added) void pumpLazyWallBackfill();
}

/**
 * Last resort for images with no `.wall.jpg`: sign and prefetch the original
 * so the card is not blank. Never used when a wall thumb exists.
 */
async function paintOriginalFallbacks(originalPaths: string[]): Promise<void> {
  const unique = [...new Set(originalPaths.filter(Boolean))].filter((path) => {
    const cached = getCachedSignedUrls(path);
    return !cached?.thumb && !cached?.full;
  });
  if (unique.length === 0) return;

  const storage = getSupabase().storage.from(BUCKET);
  const { data, error } = await storage.createSignedUrls(
    unique,
    SIGNED_URL_TTL_SEC,
  );
  throwIf(error);
  const urls: string[] = [];
  for (let i = 0; i < (data ?? []).length; i++) {
    const item = data![i];
    const path = item.path ?? unique[i];
    if (!path || !item.signedUrl) continue;
    putCachedSignedUrls(
      path,
      { full: item.signedUrl, thumb: item.signedUrl },
      SIGNED_URL_TTL_SEC,
    );
    urls.push(item.signedUrl);
  }
  prefetchImages(urls);
}

/**
 * Sign wall preview URLs for original storage paths.
 *
 * Loads `{path}.wall.jpg` only. Original bytes are fetched when that file
 * is missing: editors download once to create the thumb; viewers fall back
 * to the original so the card is not blank.
 */
async function signWallPreviewUrls(
  originalPaths: string[],
  onPainted?: () => void,
): Promise<void> {
  const unique = [...new Set(originalPaths.filter(Boolean))];
  if (unique.length === 0) return;

  const { verified, missing } = await signAndVerifyWallThumbs(unique);
  for (const [original, wallUrl] of verified) {
    putCachedSignedUrls(original, { thumb: wallUrl }, SIGNED_URL_TTL_SEC);
    lazyBackfillDone.add(original);
  }

  onPainted?.();
  if (missing.length === 0) return;

  if (await canEditLibraryRpc()) {
    // One original download, used to write the thumb — not also shown on the wall.
    queueLazyWallBackfill(missing);
    return;
  }

  await paintOriginalFallbacks(missing);
  onPainted?.();
}

function takePaths(from: string[], limit: number): string[] {
  const batch: string[] = [];
  while (from.length > 0 && batch.length < limit) {
    const path = from.shift()!;
    // Skip only when we already have something displayable.
    const cached = getCachedSignedUrls(path);
    if (cached?.thumb || cached?.full) continue;
    if (batch.includes(path)) continue;
    batch.push(path);
  }
  return batch;
}

async function pumpWallSignQueue(): Promise<void> {
  const state = wallSign;
  if (!state || state.running) return;
  state.running = true;
  const gen = state.generation;
  try {
    while (wallSign === state && state.generation === gen) {
      // Backlog stays unsigned until a card nears the viewport.
      if (state.priority.length === 0) break;
      const batch = takePaths(state.priority, WALL_URL_SIGN_BATCH);
      if (batch.length === 0) break;
      await signWallPreviewUrls(batch, () => {
        if (wallSign !== state || state.generation !== gen) return;
        state.notes = applyCachedImageUrls(state.notes);
        wallNotesSnapshot = state.notes;
        state.onBatch?.(state.notes);
      });
      if (wallSign !== state || state.generation !== gen) return;
    }
  } finally {
    if (wallSign === state) state.running = false;
  }
  // Work may have been prioritized while a batch was in flight.
  if (
    wallSign === state &&
    state.generation === gen &&
    state.priority.length > 0
  ) {
    void pumpWallSignQueue();
  }
}

/**
 * Prefer signing these note images next (cards entering the viewport).
 * No-op when URLs are already cached.
 */
export function prioritizeWallImages(imageIds: string[]): void {
  const state = wallSign;
  if (!state) return;
  let added = false;
  for (const id of imageIds) {
    const path = storagePathByImageId.get(id);
    const cached = path ? getCachedSignedUrls(path) : null;
    if (!path || cached?.thumb || cached?.full) continue;
    // Move to front of priority (dedupe).
    state.priority = state.priority.filter((p) => p !== path);
    state.backlog = state.backlog.filter((p) => p !== path);
    state.priority.unshift(path);
    added = true;
  }
  if (added) void pumpWallSignQueue();
}

/**
 * Sign missing wall preview URLs for the first screen.
 * Further images wait until `prioritizeWallImages` (card nears the viewport).
 */
export async function resolveWallThumbs(
  notes: NoteWithUrls[],
  onBatch?: (notes: NoteWithUrls[]) => void,
): Promise<NoteWithUrls[]> {
  let current = applyCachedImageUrls(notes);
  wallNotesSnapshot = current;
  wallUrlListener = onBatch ?? null;
  if (current !== notes) onBatch?.(current);

  const missingPaths = collectMissingWallPaths(current);
  const generation = ++wallSignGeneration;
  if (missingPaths.length === 0) {
    if (wallSign) wallSign = null;
    return current;
  }
  const priority = missingPaths.slice(0, WALL_VIEWPORT_FIRST_PATHS);
  const backlog = missingPaths.slice(WALL_VIEWPORT_FIRST_PATHS);
  wallSign = {
    notes: current,
    onBatch,
    priority: [...priority],
    backlog: [...backlog],
    running: false,
    generation,
  };

  await pumpWallSignQueue();

  // Keep wallSign so scrolling can still pull the backlog into priority.
  if (wallSign?.generation === generation) {
    current = applyCachedImageUrls(wallSign.notes);
    wallNotesSnapshot = current;
  }
  return current;
}

export type WallBackfillProgress = {
  done: number;
  total: number;
  created: number;
  skipped: number;
  failed: number;
};

/**
 * One-shot: create missing `.wall.jpg` files for every note image (editors).
 * Safe to re-run — existing derivatives are skipped.
 */
export async function backfillWallThumbs(
  onProgress?: (progress: WallBackfillProgress) => void,
): Promise<WallBackfillProgress> {
  if (!(await canEditLibraryRpc())) {
    throw new Error('Edit access required to backfill wall thumbs');
  }

  const supabase = getSupabase();
  const paths: string[] = [];
  const PAGE = 500;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('note_images')
      .select('storage_path')
      .range(from, from + PAGE - 1);
    throwIf(error);
    const rows = (data ?? []) as { storage_path: string }[];
    for (const row of rows) {
      if (row.storage_path) paths.push(row.storage_path);
    }
    if (rows.length < PAGE) break;
  }

  const unique = [...new Set(paths)];
  const progress: WallBackfillProgress = {
    done: 0,
    total: unique.length,
    created: 0,
    skipped: 0,
    failed: 0,
  };
  onProgress?.(progress);

  const CHECK_BATCH = 40;
  const missing: string[] = [];

  for (let i = 0; i < unique.length; i += CHECK_BATCH) {
    const batch = unique.slice(i, i + CHECK_BATCH);
    // createSignedUrls alone is not existence — Supabase may sign missing keys.
    const have = new Set<string>();
    await Promise.all(
      batch.map(async (original) => {
        const wallUrl = await fetchWallDerivativeSignedUrl(original);
        if (!wallUrl) return;
        have.add(original);
        putCachedSignedUrls(
          original,
          { thumb: wallUrl },
          SIGNED_URL_TTL_SEC,
        );
        lazyBackfillDone.add(original);
      }),
    );
    for (const original of batch) {
      if (have.has(original)) progress.skipped += 1;
      else missing.push(original);
    }
    progress.done = Math.min(unique.length, i + batch.length);
    onProgress?.({ ...progress });
  }

  progress.done = progress.skipped;
  onProgress?.({ ...progress });

  for (const path of missing) {
    try {
      const ok = await createWallDerivativeForPath(path, { knownMissing: true });
      if (ok) {
        progress.created += 1;
        lazyBackfillDone.add(path);
      } else {
        progress.failed += 1;
        lazyBackfillFailed.add(path);
      }
    } catch {
      progress.failed += 1;
      lazyBackfillFailed.add(path);
    }
    progress.done += 1;
    onProgress?.({ ...progress });
    publishWallUrlUpdate();
  }

  return progress;
}

function displayedImageUrl(img: NoteWithUrls['images'][number]): string {
  return img.thumbUrl || img.url;
}

/** True when a painted signed URL is no longer in the session cache. */
export function wallSignedUrlsAreStale(notes: NoteWithUrls[]): boolean {
  for (const note of notes) {
    for (const img of note.images) {
      if (!displayedImageUrl(img)) continue;
      const path = storagePathByImageId.get(img.id);
      if (!path) continue;
      const cached = getCachedSignedUrls(path);
      if (!cached?.thumb && !cached?.full) return true;
      // Editor / lightbox keep a distinct full URL after the original is signed.
      if (img.url && img.url !== img.thumbUrl && !cached.full) return true;
    }
  }
  return false;
}

function staleSignedUrlPaths(notes: NoteWithUrls[]): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const note of notes) {
    for (const img of note.images) {
      if (!displayedImageUrl(img)) continue;
      const path = storagePathByImageId.get(img.id);
      if (!path || seen.has(path)) continue;
      const cached = getCachedSignedUrls(path);
      const missingDisplay = !cached?.thumb && !cached?.full;
      const missingFull =
        Boolean(img.url) && img.url !== img.thumbUrl && !cached?.full;
      if (!missingDisplay && !missingFull) continue;
      seen.add(path);
      paths.push(path);
    }
  }
  return paths;
}

async function resignStoragePath(path: string): Promise<void> {
  forgetCachedSignedUrl(path);
  const { verified } = await signAndVerifyWallThumbs([path]);
  const wallUrl = verified.get(path);
  if (wallUrl) {
    putCachedSignedUrls(path, { thumb: wallUrl }, SIGNED_URL_TTL_SEC);
  } else {
    await paintOriginalFallbacks([path]);
  }
  try {
    await signedUrlsForPaths([path]);
  } catch {
    // Full original is optional for wall cards.
  }
}

async function resignStaleFullUrls(notes: NoteWithUrls[]): Promise<void> {
  const paths: string[] = [];
  for (const note of notes) {
    for (const img of note.images) {
      // Wall cards reuse the thumb as `url` until the editor signs the original.
      if (!img.url || img.url === img.thumbUrl) continue;
      const path = storagePathByImageId.get(img.id);
      if (!path) continue;
      if (!getCachedSignedUrls(path)?.full) paths.push(path);
    }
  }
  if (paths.length > 0) await signedUrlsForPaths(paths);
}

/**
 * Re-mint signed URLs that the open tab still holds after the cache expires.
 * No-op when every painted URL is still cached.
 */
export async function refreshExpiredSignedUrls(
  notes: NoteWithUrls[],
  onBatch?: (notes: NoteWithUrls[]) => void,
): Promise<NoteWithUrls[]> {
  let current = applyCachedImageUrls(notes);
  if (current !== notes) onBatch?.(current);
  if (!wallSignedUrlsAreStale(current)) {
    await resignStaleFullUrls(current);
    current = applyCachedImageUrls(current);
    if (current !== notes) onBatch?.(current);
    return current;
  }
  current = await resolveWallThumbs(current, onBatch);
  await resignStaleFullUrls(current);
  const leftover = staleSignedUrlPaths(current);
  if (leftover.length > 0) {
    const { verified, missing } = await signAndVerifyWallThumbs(leftover);
    for (const [path, wallUrl] of verified) {
      putCachedSignedUrls(path, { thumb: wallUrl }, SIGNED_URL_TTL_SEC);
    }
    if (missing.length > 0) await paintOriginalFallbacks(missing);
    await signedUrlsForPaths(leftover);
  }
  current = applyCachedImageUrls(current);
  onBatch?.(current);
  return current;
}

/**
 * Drop a failed image URL and sign it again (thumb + full when possible).
 * Used after `<img>` errors, including expired signed tokens.
 */
export async function resignNoteImage(
  imageId: string,
): Promise<{ url: string; thumbUrl: string } | null> {
  const path = storagePathByImageId.get(imageId);
  if (!path) return null;

  await resignStoragePath(path);

  const cached = getCachedSignedUrls(path);
  if (!cached?.full && !cached?.thumb) return null;
  const thumbUrl = cached.thumb || cached.full || '';
  const url = cached.full || thumbUrl;
  return { url, thumbUrl };
}

/**
 * Upgrade wall-hydrated notes to full-resolution image URLs (editor / lightbox).
 * No-op when every image already has a distinct cached full URL.
 */
export async function ensureFullImageUrls(
  note: NoteWithUrls,
): Promise<NoteWithUrls | null> {
  if (note.images.length === 0) return null;

  const paths: string[] = [];
  for (const img of note.images) {
    const path = storagePathByImageId.get(img.id);
    if (path) paths.push(path);
  }

  // Paths unknown (e.g. after hot reload) — full re-hydrate that note.
  if (paths.length !== note.images.length) {
    const fresh = await getNote(note.id);
    return fresh ?? null;
  }

  const missingFull = paths.filter((path) => !getCachedSignedUrls(path)?.full);
  if (missingFull.length > 0) {
    // Signs the original URL only. Bytes download when the lightbox mounts it.
    await signedUrlsForPaths(missingFull);
  }

  let changed = false;
  const images = note.images.map((img) => {
    const path = storagePathByImageId.get(img.id)!;
    const cached = getCachedSignedUrls(path);
    const full = cached?.full;
    if (!full) return img;
    const thumb = cached?.thumb || img.thumbUrl || full;
    if (full === img.url && thumb === img.thumbUrl) return img;
    changed = true;
    return {
      ...img,
      url: full,
      thumbUrl: thumb,
    };
  });

  return changed ? { ...note, images } : null;
}

async function replaceNoteLabels(noteId: string, labelIds: string[]) {
  const supabase = getSupabase();
  const { error: delError } = await supabase
    .from('note_labels')
    .delete()
    .eq('note_id', noteId);
  throwIf(delError);
  const unique = [...new Set(labelIds)];
  if (unique.length === 0) return;
  const { error } = await supabase.from('note_labels').insert(
    unique.map((label_id) => ({ note_id: noteId, label_id })),
  );
  throwIf(error);
}

export async function listNotes(): Promise<NoteWithUrls[]> {
  // Seed defaults only when the caller can edit (viewers must not insert).
  if (await canEditLibraryRpc()) {
    await ensureDefaultNoteTypes();
  }
  const { data, error } = await getSupabase()
    .from('notes')
    .select('*')
    .is('deleted_at', null);
  throwIf(error);
  // Wall browse: metadata + cached URLs only (fast). Call resolveWallThumbs next.
  return hydrateRows((data ?? []) as NoteRow[], 'wall');
}

/** Soft-deleted notes for the admin Bin (not shown on the wall). */
export async function listSoftDeletedNotes(): Promise<NoteWithUrls[]> {
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('notes')
    .select('*')
    .not('deleted_at', 'is', null);
  throwIf(error);
  return hydrateRows((data ?? []) as NoteRow[], 'wall');
}

export async function getNote(id: string): Promise<NoteWithUrls | undefined> {
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('notes')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  throwIf(error);
  if (!data) return undefined;
  const [note] = await hydrateRows([data as NoteRow]);
  return note;
}

/**
 * Fetch notes by id for live sync patches (includes soft-deleted so callers
 * can drop them from the wall). Wall hydrate = cache-only image URLs.
 */
export async function fetchNotesByIds(
  ids: string[],
  mode: HydrateMode = 'wall',
): Promise<NoteWithUrls[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];
  await requireUserId();
  const rows: NoteRow[] = [];
  for (let i = 0; i < unique.length; i += NOTE_ID_IN_CHUNK) {
    const chunk = unique.slice(i, i + NOTE_ID_IN_CHUNK);
    const { data, error } = await getSupabase()
      .from('notes')
      .select('*')
      .in('id', chunk);
    throwIf(error);
    rows.push(...((data ?? []) as NoteRow[]));
  }
  if (rows.length === 0) return [];
  return hydrateRows(rows, mode);
}

/** Notes touched after `sinceIso` (inclusive of soft-deletes). */
export async function listNotesChangedSince(
  sinceIso: string,
): Promise<NoteWithUrls[]> {
  if (!sinceIso) return listNotes();
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('notes')
    .select('*')
    .gt('updated_at', sinceIso);
  throwIf(error);
  const rows = (data ?? []) as NoteRow[];
  if (rows.length === 0) return [];
  return hydrateRows(rows, 'wall');
}

export async function createNote(input?: {
  title?: string;
  onPartNumber?: string;
  description?: string;
  background?: NoteBackground;
  disposition?: NoteDisposition;
  guidelineLines?: GuidelineLine[];
  categoryId?: string | null;
  stockId?: string | null;
  stockManual?: boolean;
  photoSource?: PhotoSource | null;
  specialCase?: string;
  labelIds?: string[];
}): Promise<NoteWithUrls> {
  const ownerId = await requireLibraryOwnerId();
  const userId = await requireUserId();
  await ensureDefaultNoteTypes();
  const guidelineLines =
    input?.guidelineLines != null
      ? resolveGuidelineLines({ guidelineLines: input.guidelineLines })
      : alwaysGuidelineLines(input?.disposition ?? 'none');
  const disposition = primaryDispositionFromLines(guidelineLines);
  const { data, error } = await getSupabase()
    .from('notes')
    .insert({
      owner_id: ownerId,
      created_by: userId,
      title: input?.title ?? '',
      on_part_number: input?.onPartNumber ?? '',
      description: input?.description ?? '',
      background: input?.background ?? 'default',
      disposition,
      guideline_lines: guidelineLines,
      category: 'none',
      category_id: input?.categoryId ?? null,
      stock_id: input?.stockId ?? null,
      stock_manual: input?.stockManual ?? Boolean(input?.stockId),
      photo_source: parsePhotoSource(input?.photoSource),
      special_case: input?.specialCase ?? '',
      ask_items: [],
    })
    .select('*')
    .single();
  throwIf(error);
  const row = data as NoteRow;
  const labelIds = input?.labelIds?.length ? [...input.labelIds] : [];
  if (labelIds.length) {
    await replaceNoteLabels(row.id, labelIds);
  }
  // Skip getNote round-trip — new notes have no images yet.
  return noteFromRow(row, labelIds);
}

export async function updateNote(
  id: string,
  patch: Partial<
    Pick<
      Note,
      | 'title'
      | 'onPartNumber'
      | 'description'
      | 'background'
      | 'labelIds'
      | 'pinned'
      | 'archived'
      | 'disposition'
      | 'guidelineLines'
      | 'categoryId'
      | 'stockId'
      | 'stockManual'
      | 'photoSource'
      | 'specialCase'
      | 'askItems'
    >
  >,
  options?: UpdateNoteOptions,
): Promise<NoteWithUrls | undefined> {
  await requireUserId();
  const {
    labelIds,
    specialCase,
    stockId,
    stockManual,
    categoryId,
    photoSource,
    guidelineLines,
    disposition,
    askItems,
    ...rest
  } = patch;
  const nowIso = new Date().toISOString();
  const update: Record<string, unknown> = {
    updated_at: nowIso,
  };
  if (rest.title !== undefined) update.title = rest.title;
  if (rest.onPartNumber !== undefined) update.on_part_number = rest.onPartNumber;
  if (rest.description !== undefined) update.description = rest.description;
  if (rest.background !== undefined) update.background = rest.background;
  if (rest.pinned !== undefined) update.pinned = rest.pinned;
  if (rest.archived !== undefined) update.archived = rest.archived;
  if (categoryId !== undefined) update.category_id = categoryId;
  if (stockId !== undefined) {
    update.stock_id = stockId;
    update.stock_manual = stockManual ?? stockId != null;
  } else if (stockManual !== undefined) {
    update.stock_manual = stockManual;
  }
  if (photoSource !== undefined) {
    update.photo_source = parsePhotoSource(photoSource);
  }
  if (specialCase !== undefined) update.special_case = specialCase;
  if (askItems !== undefined) update.ask_items = normalizeAskItems(askItems);
  // Wall order: only part number (title) and stock move the note up.
  if (patchBumpsWallActivity({ title: rest.title, stockId })) {
    update.activity_at = nowIso;
  }

  if (guidelineLines !== undefined) {
    const lines = resolveGuidelineLines({ guidelineLines });
    update.guideline_lines = lines;
    update.disposition = primaryDispositionFromLines(lines);
  } else if (disposition !== undefined) {
    const lines = alwaysGuidelineLines(disposition);
    update.guideline_lines = lines;
    update.disposition = primaryDispositionFromLines(lines);
  }

  const expectedIso =
    options?.expectedUpdatedAtIso ??
    (options?.expectedUpdatedAt != null
      ? iso(options.expectedUpdatedAt)
      : null);
  const useVersionCheck = Boolean(expectedIso) && !options?.force;

  let query = getSupabase().from('notes').update(update).eq('id', id);
  if (useVersionCheck && expectedIso) {
    query = query.eq('updated_at', expectedIso);
  }

  const { data, error } = await query.select('id');
  throwIf(error);

  if (useVersionCheck && (!data || data.length === 0)) {
    const latest = await getNote(id);
    throw new NoteUpdateConflictError(id, latest);
  }

  if (labelIds) await replaceNoteLabels(id, labelIds);
  return getNote(id);
}

export async function softDeleteNotes(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await requireUserId();
  const now = new Date().toISOString();
  const { error } = await getSupabase()
    .from('notes')
    .update({ deleted_at: now, updated_at: now })
    .in('id', ids)
    .is('deleted_at', null);
  throwIf(error);
}

export async function restoreNotes(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await requireUserId();
  const now = new Date().toISOString();
  const { error } = await getSupabase()
    .from('notes')
    .update({ deleted_at: null, updated_at: now })
    .in('id', ids);
  throwIf(error);
}

export async function purgeNotes(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const ownerId = await requireLibraryOwnerId();
  const supabase = getSupabase();

  const { data: images, error: imgError } = await supabase
    .from('note_images')
    .select('storage_path')
    .in('note_id', ids);
  throwIf(imgError);
  const paths = ((images ?? []) as { storage_path: string }[]).map(
    (i) => i.storage_path,
  );
  if (paths.length > 0) {
    const withWall = paths.flatMap((p) => [p, wallDerivativePath(p)]);
    await supabase.storage.from(BUCKET).remove(withWall);
  }

  const { error } = await supabase
    .from('notes')
    .delete()
    .in('id', ids)
    .eq('owner_id', ownerId);
  throwIf(error);
}

export async function purgeSoftDeletedNotes(): Promise<void> {
  if (!(await canEditLibraryRpc())) return;
  const userId = await requireUserId();
  const { data: admin, error: adminError } = await getSupabase().rpc(
    'is_library_admin',
  );
  throwIf(adminError);

  let query = getSupabase()
    .from('notes')
    .select('id')
    .not('deleted_at', 'is', null);
  // Editors only hard-delete their own soft-deleted notes (RLS + storage).
  if (!admin) {
    query = query.eq('created_by', userId);
  }
  const { data, error } = await query;
  throwIf(error);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  await purgeNotes(ids);
}

export async function deleteNote(id: string): Promise<void> {
  await purgeNotes([id]);
}

export async function addImage(
  noteId: string,
  file: File | Blob,
): Promise<NoteWithUrls | undefined> {
  const ownerId = await requireLibraryOwnerId();
  const userId = await requireUserId();
  const supabase = getSupabase();
  const imageId = crypto.randomUUID();
  const path = `${ownerId}/${noteId}/${imageId}`;

  const { data: existing, error: listError } = await supabase
    .from('note_images')
    .select('position')
    .eq('note_id', noteId)
    .order('position', { ascending: false })
    .limit(1);
  throwIf(listError);
  const nextPos =
    existing && existing.length > 0
      ? ((existing[0] as { position: number }).position ?? 0) + 1
      : 0;

  const contentType =
    file.type ||
    (file instanceof File ? file.type : '') ||
    'image/jpeg';
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { contentType });
  throwIf(uploadError);

  // Photos-style small grid tile — wall loads this instead of the original.
  try {
    const wallBlob = await encodeWallThumb(file);
    if (wallBlob) {
      const wallPath = wallDerivativePath(path);
      const { error: wallUploadError } = await supabase.storage
        .from(BUCKET)
        .upload(wallPath, wallBlob, { contentType: 'image/jpeg', upsert: true });
      if (wallUploadError) {
        console.warn('wall thumb upload failed', wallUploadError.message);
      }
    }
  } catch (err) {
    console.warn('wall thumb encode failed', err);
  }

  const { error } = await supabase.from('note_images').insert({
    id: imageId,
    note_id: noteId,
    owner_id: ownerId,
    created_by: userId,
    storage_path: path,
    position: nextPos,
  });
  throwIf(error);

  await supabase
    .from('notes')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', noteId);

  return getNote(noteId);
}

export async function removeImage(
  noteId: string,
  imageId: string,
): Promise<NoteWithUrls | undefined> {
  await requireUserId();
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('note_images')
    .select('storage_path')
    .eq('id', imageId)
    .eq('note_id', noteId)
    .maybeSingle();
  throwIf(error);
  if (data) {
    const storagePath = (data as { storage_path: string }).storage_path;
    await supabase.storage
      .from(BUCKET)
      .remove([storagePath, wallDerivativePath(storagePath)]);
  }
  const { error: delError } = await supabase
    .from('note_images')
    .delete()
    .eq('id', imageId);
  throwIf(delError);
  await supabase
    .from('notes')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', noteId);
  return getNote(noteId);
}

export async function reorderImages(
  noteId: string,
  orderedImageIds: string[],
): Promise<NoteWithUrls | undefined> {
  await requireUserId();
  const supabase = getSupabase();
  for (let i = 0; i < orderedImageIds.length; i++) {
    const { error } = await supabase
      .from('note_images')
      .update({ position: i })
      .eq('id', orderedImageIds[i])
      .eq('note_id', noteId);
    throwIf(error);
  }
  await supabase
    .from('notes')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', noteId);
  return getNote(noteId);
}

export async function listLabels(): Promise<Label[]> {
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('labels')
    .select('id, name')
    .order('name');
  throwIf(error);
  return ((data ?? []) as LabelRow[]).map((l) => ({ id: l.id, name: l.name }));
}

export async function createLabel(name: string): Promise<Label> {
  const ownerId = await requireLibraryOwnerId();
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Label name required');
  const { data, error } = await getSupabase()
    .from('labels')
    .insert({ owner_id: ownerId, name: trimmed })
    .select('id, name')
    .single();
  throwIf(error);
  const row = data as LabelRow;
  return { id: row.id, name: row.name };
}

export async function deleteLabel(id: string): Promise<void> {
  await requireUserId();
  const { error } = await getSupabase().from('labels').delete().eq('id', id);
  throwIf(error);
}

async function ensureDefaultNoteTypes(): Promise<void> {
  const ownerId = await requireLibraryOwnerId();
  const supabase = getSupabase();
  const { count, error } = await supabase
    .from('note_types')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', ownerId);
  throwIf(error);
  // Only seed on a completely empty catalog so deleted defaults stay gone.
  if ((count ?? 0) > 0) return;
  const { error: insertError } = await supabase.from('note_types').insert(
    DEFAULT_NOTE_TYPES.map((type) => ({
      id: type.id,
      owner_id: ownerId,
      name: type.name,
      color: type.color,
      icon: type.icon,
      parent_id: null,
    })),
  );
  throwIf(insertError);
}

function mapNoteTypeRow(row: NoteTypeRow): NoteType {
  return {
    id: row.id,
    name: row.name,
    color: row.color as NoteTypeColor,
    icon: row.icon as NoteTypeIcon,
    parentId: row.parent_id ?? null,
  };
}

export async function listNoteTypes(): Promise<NoteType[]> {
  if (await canEditLibraryRpc()) {
    await ensureDefaultNoteTypes();
  }
  const { data, error } = await getSupabase()
    .from('note_types')
    .select('id, name, color, icon, parent_id')
    .order('name');
  throwIf(error);
  return ((data ?? []) as NoteTypeRow[])
    .map(mapNoteTypeRow)
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
}

export async function createNoteType(
  name: string,
  parentId?: string | null,
): Promise<NoteType> {
  const ownerId = await requireLibraryOwnerId();
  await ensureDefaultNoteTypes();
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Type name required');

  let resolvedParentId: string | null = parentId ?? null;
  const supabase = getSupabase();

  if (resolvedParentId) {
    const { data: parentRow, error: parentError } = await supabase
      .from('note_types')
      .select('id, name, color, icon, parent_id')
      .eq('owner_id', ownerId)
      .eq('id', resolvedParentId)
      .maybeSingle();
    throwIf(parentError);
    if (!parentRow) throw new Error('Parent type not found');
    const parent = mapNoteTypeRow(parentRow as NoteTypeRow);
    if (parent.parentId) {
      throw new Error('Subtypes can only be added under a top-level type');
    }
  }

  const { data: existing, error: existingError } = await supabase
    .from('note_types')
    .select('id, name, color, icon, parent_id')
    .eq('owner_id', ownerId)
    .eq('name', trimmed)
    .maybeSingle();
  throwIf(existingError);
  if (existing) return mapNoteTypeRow(existing as NoteTypeRow);

  const all = await listNoteTypes();
  const parent = resolvedParentId
    ? all.find((t) => t.id === resolvedParentId) ?? null
    : null;
  const noteType: NoteType = {
    id: crypto.randomUUID(),
    name: trimmed,
    color: parent?.color ?? nextNoteTypeColor(all),
    icon: parent?.icon ?? guessIconFromName(trimmed),
    parentId: resolvedParentId,
  };
  const { data, error } = await supabase
    .from('note_types')
    .insert({
      id: noteType.id,
      owner_id: ownerId,
      name: noteType.name,
      color: noteType.color,
      icon: noteType.icon,
      parent_id: noteType.parentId,
    })
    .select('id, name, color, icon, parent_id')
    .single();
  throwIf(error);
  return mapNoteTypeRow(data as NoteTypeRow);
}

export async function deleteNoteType(id: string): Promise<void> {
  await requireUserId();
  const supabase = getSupabase();
  const all = await listNoteTypes();
  const removeIds = [id, ...all.filter((t) => t.parentId === id).map((t) => t.id)];

  const { error: clearError } = await supabase
    .from('notes')
    .update({ category_id: null, updated_at: new Date().toISOString() })
    .in('category_id', removeIds);
  throwIf(clearError);

  // Delete children first, then parent (parent_id cascade also covers this).
  const childIds = removeIds.filter((removeId) => removeId !== id);
  if (childIds.length > 0) {
    const { error: childError } = await supabase
      .from('note_types')
      .delete()
      .in('id', childIds);
    throwIf(childError);
  }
  const { error } = await supabase.from('note_types').delete().eq('id', id);
  throwIf(error);
}

export async function listStockLocations(): Promise<StockLocation[]> {
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('stock_locations')
    .select('id, name')
    .order('name');
  throwIf(error);
  return ((data ?? []) as LabelRow[]).map((l) => ({ id: l.id, name: l.name }));
}

export async function createStockLocation(name: string): Promise<StockLocation> {
  const ownerId = await requireLibraryOwnerId();
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Stock name required');
  const { data, error } = await getSupabase()
    .from('stock_locations')
    .insert({ owner_id: ownerId, name: trimmed })
    .select('id, name')
    .single();
  throwIf(error);
  const row = data as LabelRow;
  return { id: row.id, name: row.name };
}

export async function deleteStockLocation(id: string): Promise<void> {
  await requireUserId();
  const supabase = getSupabase();
  const nowIso = new Date().toISOString();
  const { error: clearError } = await supabase
    .from('notes')
    .update({
      stock_id: null,
      stock_manual: false,
      updated_at: nowIso,
      // Clearing stock is a stock edit — bump wall order.
      activity_at: nowIso,
    })
    .eq('stock_id', id);
  throwIf(clearError);
  const { error } = await supabase.from('stock_locations').delete().eq('id', id);
  throwIf(error);
}

export async function setNoteLabels(
  noteId: string,
  labelIds: string[],
): Promise<NoteWithUrls | undefined> {
  return updateNote(noteId, { labelIds: [...new Set(labelIds)] });
}

export async function listReactionsForNote(
  noteId: string,
): Promise<Reaction[]> {
  const userId = await requireUserId();
  const { data, error } = await getSupabase()
    .from('reactions')
    .select('id, note_id, emoji, count, owner_id')
    .eq('note_id', noteId);
  throwIf(error);
  return aggregateReactionRows((data ?? []) as ReactionRow[], userId);
}

export async function listAllReactions(): Promise<Reaction[]> {
  const userId = await requireUserId();
  const { data, error } = await getSupabase()
    .from('reactions')
    .select('id, note_id, emoji, count, owner_id');
  throwIf(error);
  return aggregateReactionRows((data ?? []) as ReactionRow[], userId);
}

export async function toggleReaction(
  noteId: string,
  emoji: ReactionEmoji,
): Promise<Reaction[]> {
  const ownerId = await requireUserId();
  const supabase = getSupabase();
  const { data: existing, error } = await supabase
    .from('reactions')
    .select('id, count')
    .eq('note_id', noteId)
    .eq('owner_id', ownerId)
    .eq('emoji', emoji)
    .maybeSingle();
  throwIf(error);

  if (existing) {
    const { error: delError } = await supabase
      .from('reactions')
      .delete()
      .eq('id', (existing as { id: string }).id);
    throwIf(delError);
  } else {
    const { error: insError } = await supabase.from('reactions').insert({
      note_id: noteId,
      owner_id: ownerId,
      emoji,
      count: 1,
    });
    throwIf(insError);
  }
  return listReactionsForNote(noteId);
}

function compareCartItems(a: CartItem, b: CartItem): number {
  if (a.addedAt !== b.addedAt) return a.addedAt - b.addedAt;
  return a.noteId.localeCompare(b.noteId);
}

export async function listCartItems(): Promise<CartItem[]> {
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('cart_items')
    .select('note_id, quantity, added_at')
    .order('added_at', { ascending: true });
  throwIf(error);
  return ((data ?? []) as CartRow[])
    .filter((i) => i.quantity > 0)
    .map((i) => ({
      noteId: i.note_id,
      quantity: i.quantity,
      addedAt: ms(i.added_at),
    }))
    .sort(compareCartItems);
}

export async function addToCart(
  noteIds: string[],
  amount = 1,
): Promise<CartItem[]> {
  if (noteIds.length === 0 || amount <= 0) return listCartItems();
  const ownerId = await requireUserId();
  const supabase = getSupabase();
  const base = Date.now();
  let newIndex = 0;
  for (const noteId of noteIds) {
    const { data: existing } = await supabase
      .from('cart_items')
      .select('quantity, added_at')
      .eq('owner_id', ownerId)
      .eq('note_id', noteId)
      .maybeSingle();
    const row = existing as CartRow | null;
    const quantity = (row?.quantity ?? 0) + amount;
    if (row && row.quantity > 0) {
      // Keep original added_at — only bump quantity.
      const { error } = await supabase
        .from('cart_items')
        .update({ quantity })
        .eq('owner_id', ownerId)
        .eq('note_id', noteId);
      throwIf(error);
    } else {
      const { error } = await supabase.from('cart_items').upsert({
        owner_id: ownerId,
        note_id: noteId,
        quantity,
        added_at: iso(base + newIndex++)!,
      });
      throwIf(error);
    }
  }
  return listCartItems();
}

export async function setCartQuantity(
  noteId: string,
  quantity: number,
  addedAt?: number,
): Promise<CartItem[]> {
  const ownerId = await requireUserId();
  const supabase = getSupabase();
  if (quantity <= 0) {
    const { error } = await supabase
      .from('cart_items')
      .delete()
      .eq('owner_id', ownerId)
      .eq('note_id', noteId);
    throwIf(error);
  } else {
    const { data: existing } = await supabase
      .from('cart_items')
      .select('quantity, added_at')
      .eq('owner_id', ownerId)
      .eq('note_id', noteId)
      .maybeSingle();
    const row = existing as CartRow | null;
    if (row && row.quantity > 0) {
      const { error } = await supabase
        .from('cart_items')
        .update({ quantity })
        .eq('owner_id', ownerId)
        .eq('note_id', noteId);
      throwIf(error);
    } else {
      const { error } = await supabase.from('cart_items').upsert({
        owner_id: ownerId,
        note_id: noteId,
        quantity,
        added_at: iso(addedAt != null && addedAt > 0 ? addedAt : Date.now())!,
      });
      throwIf(error);
    }
  }
  return listCartItems();
}

export async function removeFromCart(noteId: string): Promise<CartItem[]> {
  return setCartQuantity(noteId, 0);
}

export async function clearCart(): Promise<void> {
  const ownerId = await requireUserId();
  const { error } = await getSupabase()
    .from('cart_items')
    .delete()
    .eq('owner_id', ownerId);
  throwIf(error);
}

export function cartUnitCount(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

type NoteLinkRow = { note_id_a: string; note_id_b: string };

export async function listNoteLinks(): Promise<NoteLink[]> {
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('note_links')
    .select('note_id_a, note_id_b');
  throwIf(error);
  return ((data ?? []) as NoteLinkRow[])
    .map((row) => ({ noteIdA: row.note_id_a, noteIdB: row.note_id_b }))
    .sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
}

export async function linkNotes(
  noteIds: string[],
  options?: { mutableNoteIds?: ReadonlySet<string>; hubId?: string },
): Promise<{ links: NoteLink[]; created: NoteLink[] }> {
  let pairs = pairsForLinkAction(noteIds, options?.hubId);
  const owned = options?.mutableNoteIds;
  if (owned) {
    pairs = pairs.filter(
      (p) => owned.has(p.noteIdA) || owned.has(p.noteIdB),
    );
  }
  if (pairs.length === 0) {
    return { links: await listNoteLinks(), created: [] };
  }
  await requireUserId();
  const existing = await listNoteLinks();
  const existingKeys = new Set(existing.map(linkKey));
  const created = pairs.filter((p) => !existingKeys.has(linkKey(p)));
  if (created.length > 0) {
    const { error } = await getSupabase().from('note_links').upsert(
      created.map((p) => ({
        note_id_a: p.noteIdA,
        note_id_b: p.noteIdB,
      })),
      { onConflict: 'note_id_a,note_id_b', ignoreDuplicates: true },
    );
    throwIf(error);
  }
  return { links: await listNoteLinks(), created };
}

export async function unlinkNotes(
  noteIdA: string,
  noteIdB: string,
): Promise<NoteLink[]> {
  const pair = normalizeLinkPair(noteIdA, noteIdB);
  if (!pair) return listNoteLinks();
  await requireUserId();
  const { error } = await getSupabase()
    .from('note_links')
    .delete()
    .eq('note_id_a', pair.noteIdA)
    .eq('note_id_b', pair.noteIdB);
  throwIf(error);
  return listNoteLinks();
}

export async function restoreNoteLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listNoteLinks();
  await requireUserId();
  const normalized = pairs
    .map((p) => normalizeLinkPair(p.noteIdA, p.noteIdB))
    .filter((p): p is NoteLink => Boolean(p));
  if (normalized.length === 0) return listNoteLinks();
  const { error } = await getSupabase().from('note_links').upsert(
    normalized.map((p) => ({
      note_id_a: p.noteIdA,
      note_id_b: p.noteIdB,
    })),
    { onConflict: 'note_id_a,note_id_b', ignoreDuplicates: true },
  );
  throwIf(error);
  return listNoteLinks();
}

export async function removeNoteLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listNoteLinks();
  await requireUserId();
  for (const raw of pairs) {
    const pair = normalizeLinkPair(raw.noteIdA, raw.noteIdB);
    if (!pair) continue;
    const { error } = await getSupabase()
      .from('note_links')
      .delete()
      .eq('note_id_a', pair.noteIdA)
      .eq('note_id_b', pair.noteIdB);
    throwIf(error);
  }
  return listNoteLinks();
}

export async function listSimilarLinks(): Promise<NoteLink[]> {
  await requireUserId();
  const { data, error } = await getSupabase()
    .from('note_similar_links')
    .select('note_id_a, note_id_b');
  throwIf(error);
  return ((data ?? []) as NoteLinkRow[])
    .map((row) => ({ noteIdA: row.note_id_a, noteIdB: row.note_id_b }))
    .sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
}

export async function linkSimilarNotes(
  noteIds: string[],
  options?: { mutableNoteIds?: ReadonlySet<string> },
): Promise<{ links: NoteLink[]; created: NoteLink[] }> {
  let pairs = pairsForLinkAction(noteIds);
  const owned = options?.mutableNoteIds;
  if (owned) {
    pairs = pairs.filter(
      (p) => owned.has(p.noteIdA) || owned.has(p.noteIdB),
    );
  }
  if (pairs.length === 0) {
    return { links: await listSimilarLinks(), created: [] };
  }
  await requireUserId();
  const existing = await listSimilarLinks();
  const existingKeys = new Set(existing.map(linkKey));
  const created = pairs.filter((p) => !existingKeys.has(linkKey(p)));
  if (created.length > 0) {
    const { error } = await getSupabase().from('note_similar_links').upsert(
      created.map((p) => ({
        note_id_a: p.noteIdA,
        note_id_b: p.noteIdB,
      })),
      { onConflict: 'note_id_a,note_id_b', ignoreDuplicates: true },
    );
    throwIf(error);
  }
  return { links: await listSimilarLinks(), created };
}

export async function unlinkSimilarNotes(
  noteIdA: string,
  noteIdB: string,
): Promise<NoteLink[]> {
  const pair = normalizeLinkPair(noteIdA, noteIdB);
  if (!pair) return listSimilarLinks();
  await requireUserId();
  const { error } = await getSupabase()
    .from('note_similar_links')
    .delete()
    .eq('note_id_a', pair.noteIdA)
    .eq('note_id_b', pair.noteIdB);
  throwIf(error);
  return listSimilarLinks();
}

export async function restoreSimilarLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listSimilarLinks();
  await requireUserId();
  const normalized = pairs
    .map((p) => normalizeLinkPair(p.noteIdA, p.noteIdB))
    .filter((p): p is NoteLink => Boolean(p));
  if (normalized.length === 0) return listSimilarLinks();
  const { error } = await getSupabase().from('note_similar_links').upsert(
    normalized.map((p) => ({
      note_id_a: p.noteIdA,
      note_id_b: p.noteIdB,
    })),
    { onConflict: 'note_id_a,note_id_b', ignoreDuplicates: true },
  );
  throwIf(error);
  return listSimilarLinks();
}

export async function removeSimilarLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listSimilarLinks();
  await requireUserId();
  for (const raw of pairs) {
    const pair = normalizeLinkPair(raw.noteIdA, raw.noteIdB);
    if (!pair) continue;
    const { error } = await getSupabase()
      .from('note_similar_links')
      .delete()
      .eq('note_id_a', pair.noteIdA)
      .eq('note_id_b', pair.noteIdB);
    throwIf(error);
  }
  return listSimilarLinks();
}

// silence unused iso helper if tree-shaken awkwardly
void iso;
