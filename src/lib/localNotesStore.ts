import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  CartItem,
  Label,
  Note,
  NoteBackground,
  NoteDisposition,
  NoteLink,
  NoteType,
  NoteWithUrls,
  Reaction,
  ReactionEmoji,
  StockLocation,
  GuidelineLine,
} from './types';
import { DEFAULT_NOTE_TYPES, legacyCategoryToTypeId } from './types';
import { guessIconFromName, nextNoteTypeColor } from './noteTypes';
import {
  alwaysGuidelineLines,
  primaryDispositionFromLines,
  resolveGuidelineLines,
} from './guidelineLines';
import { normalizeAskItems } from './noteAskItems';
import { linkKey, normalizeLinkPair, pairsForLinkAction } from './noteLinks';
import { NoteUpdateConflictError } from './noteUpdateConflict';
import { parsePhotoSource } from './photoSources';
import { noteActivityAt, patchBumpsWallActivity } from './noteActivity';
import { compareWallNotes } from './sortWallNotes';

interface TechLibDB extends DBSchema {
  notes: {
    key: string;
    value: Note;
    indexes: { 'by-updated': number };
  };
  labels: {
    key: string;
    value: Label;
    indexes: { 'by-name': string };
  };
  stockLocations: {
    key: string;
    value: StockLocation;
    indexes: { 'by-name': string };
  };
  noteTypes: {
    key: string;
    value: NoteType;
    indexes: { 'by-name': string };
  };
  imageBlobs: {
    key: string;
    value: {
      id: string;
      noteId: string;
      blob: Blob;
      mimeType: string;
    };
  };
  reactions: {
    key: string;
    value: Reaction;
    indexes: { 'by-note': string };
  };
  cartItems: {
    key: string;
    value: CartItem;
  };
  noteLinks: {
    key: string;
    value: NoteLink & { id: string };
  };
  similarLinks: {
    key: string;
    value: NoteLink & { id: string };
  };
}

const DB_NAME = 'techlib';
const DB_VERSION = 8;

let dbPromise: Promise<IDBPDatabase<TechLibDB>> | null = null;
const urlCache = new Map<string, string>();

function uid(): string {
  return crypto.randomUUID();
}

function normalizeNote(note: Note & { category?: string }): Note {
  const legacy = note.category;
  const categoryId =
    note.categoryId != null
      ? note.categoryId
      : legacyCategoryToTypeId(legacy);
  const guidelineLines = resolveGuidelineLines({
    guidelineLines: note.guidelineLines,
    disposition: note.disposition,
  });
  return {
    id: note.id,
    createdBy: note.createdBy || 'local',
    title: note.title,
    onPartNumber: note.onPartNumber ?? '',
    description: note.description,
    background: note.background,
    disposition: primaryDispositionFromLines(guidelineLines),
    guidelineLines,
    askItems: normalizeAskItems(note.askItems),
    categoryId,
    stockId: note.stockId ?? null,
    stockManual: Boolean(note.stockManual ?? note.stockId),
    photoSource: parsePhotoSource(note.photoSource),
    specialCase: note.specialCase ?? '',
    pinned: Boolean(note.pinned),
    archived: Boolean(note.archived),
    deletedAt: note.deletedAt ?? null,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    activityAt: noteActivityAt(note),
    labelIds: note.labelIds ?? [],
    images: note.images ?? [],
  };
}

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<TechLibDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const notes = db.createObjectStore('notes', { keyPath: 'id' });
          notes.createIndex('by-updated', 'updatedAt');

          const labels = db.createObjectStore('labels', { keyPath: 'id' });
          labels.createIndex('by-name', 'name', { unique: true });

          db.createObjectStore('imageBlobs', { keyPath: 'id' });
        }

        if (oldVersion < 2) {
          if (!db.objectStoreNames.contains('reactions')) {
            const reactions = db.createObjectStore('reactions', {
              keyPath: 'id',
            });
            reactions.createIndex('by-note', 'noteId');
          }
        }

        if (oldVersion < 3) {
          if (!db.objectStoreNames.contains('cartItems')) {
            db.createObjectStore('cartItems', { keyPath: 'noteId' });
          }
        }

        if (oldVersion < 4) {
          if (!db.objectStoreNames.contains('stockLocations')) {
            const stock = db.createObjectStore('stockLocations', {
              keyPath: 'id',
            });
            stock.createIndex('by-name', 'name', { unique: true });
          }
        }

        if (oldVersion < 5) {
          if (!db.objectStoreNames.contains('noteTypes')) {
            const types = db.createObjectStore('noteTypes', {
              keyPath: 'id',
            });
            types.createIndex('by-name', 'name', { unique: true });
          }
        }

        if (oldVersion < 6) {
          if (!db.objectStoreNames.contains('noteLinks')) {
            db.createObjectStore('noteLinks', { keyPath: 'id' });
          }
        }

        if (oldVersion < 7) {
          if (!db.objectStoreNames.contains('similarLinks')) {
            db.createObjectStore('similarLinks', { keyPath: 'id' });
          }
        }
      },
    });
  }
  return dbPromise;
}

function getOrCreateUrl(imageId: string, blob: Blob): string {
  const existing = urlCache.get(imageId);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  urlCache.set(imageId, url);
  return url;
}

function revokeUrl(imageId: string) {
  const url = urlCache.get(imageId);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(imageId);
  }
}

async function hydrateNote(note: Note): Promise<NoteWithUrls> {
  const db = await getDb();
  const normalized = normalizeNote(note);
  const images = await Promise.all(
    [...normalized.images]
      .sort((a, b) => a.position - b.position)
      .map(async (img) => {
        const record = await db.get('imageBlobs', img.id);
        if (!record) {
          return { ...img, url: '', thumbUrl: '' };
        }
        const url = getOrCreateUrl(img.id, record.blob);
        return { ...img, url, thumbUrl: url };
      }),
  );

  return { ...normalized, images: images.filter((i) => i.url) };
}

function sortNotes(notes: NoteWithUrls[]): NoteWithUrls[] {
  return [...notes].sort(compareWallNotes);
}

export async function listNotes(): Promise<NoteWithUrls[]> {
  await ensureDefaultNoteTypes();
  const db = await getDb();
  const notes = await db.getAll('notes');
  const active = notes
    .map(normalizeNote)
    .filter((note) => note.deletedAt == null);
  const hydrated = await Promise.all(active.map(hydrateNote));
  return sortNotes(hydrated);
}

/** Soft-deleted notes for the admin Bin (not shown on the wall). */
export async function listSoftDeletedNotes(): Promise<NoteWithUrls[]> {
  const db = await getDb();
  const notes = await db.getAll('notes');
  const deleted = notes
    .map(normalizeNote)
    .filter((note) => note.deletedAt != null);
  const hydrated = await Promise.all(deleted.map(hydrateNote));
  return sortNotes(hydrated);
}

/** Local blob URLs are already full-resolution — nothing to upgrade. */
export async function ensureFullImageUrls(
  _note: NoteWithUrls,
): Promise<NoteWithUrls | null> {
  return null;
}

/** Local mode already has blob URLs on listNotes — nothing to resolve. */
export async function resolveWallThumbs(
  notes: NoteWithUrls[],
  _onBatch?: (notes: NoteWithUrls[]) => void,
): Promise<NoteWithUrls[]> {
  return notes;
}

/** Local blob URLs are already present — nothing to prioritize. */
export function prioritizeWallImages(_imageIds: string[]): void {}

/** Local blob URLs do not expire. */
export function wallSignedUrlsAreStale(_notes: NoteWithUrls[]): boolean {
  return false;
}

/** Local blob URLs do not expire. */
export async function refreshExpiredSignedUrls(
  notes: NoteWithUrls[],
  _onBatch?: (notes: NoteWithUrls[]) => void,
): Promise<NoteWithUrls[]> {
  return notes;
}

/** Local blob URLs do not need re-signing. */
export async function resignNoteImage(
  _imageId: string,
): Promise<{ url: string; thumbUrl: string } | null> {
  return null;
}

export type WallBackfillProgress = {
  done: number;
  total: number;
  created: number;
  skipped: number;
  failed: number;
};

/** Local mode has no separate wall derivatives. */
export async function backfillWallThumbs(
  onProgress?: (progress: WallBackfillProgress) => void,
): Promise<WallBackfillProgress> {
  const progress: WallBackfillProgress = {
    done: 0,
    total: 0,
    created: 0,
    skipped: 0,
    failed: 0,
  };
  onProgress?.(progress);
  return progress;
}

export async function getNote(id: string): Promise<NoteWithUrls | undefined> {
  const db = await getDb();
  const note = await db.get('notes', id);
  if (!note) return undefined;
  return hydrateNote(note);
}

/** Local / single-user: return matching notes (including soft-deleted). */
export async function fetchNotesByIds(
  ids: string[],
  _mode?: 'wall' | 'full',
): Promise<NoteWithUrls[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];
  const db = await getDb();
  const out: NoteWithUrls[] = [];
  for (const id of unique) {
    const note = await db.get('notes', id);
    if (note) out.push(await hydrateNote(note));
  }
  return out;
}

/** Local mode has no remote peers — empty delta. */
export async function listNotesChangedSince(
  _sinceIso: string,
): Promise<NoteWithUrls[]> {
  return [];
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
  photoSource?: import('./types').PhotoSource | null;
  specialCase?: string;
  labelIds?: string[];
}): Promise<NoteWithUrls> {
  await ensureDefaultNoteTypes();
  const db = await getDb();
  const now = Date.now();
  const guidelineLines =
    input?.guidelineLines != null
      ? resolveGuidelineLines({ guidelineLines: input.guidelineLines })
      : alwaysGuidelineLines(input?.disposition ?? 'none');
  const note: Note = {
    id: uid(),
    createdBy: 'local',
    title: input?.title ?? '',
    onPartNumber: input?.onPartNumber ?? '',
    description: input?.description ?? '',
    background: input?.background ?? 'default',
    disposition: primaryDispositionFromLines(guidelineLines),
    guidelineLines,
    askItems: [],
    categoryId: input?.categoryId ?? null,
    stockId: input?.stockId ?? null,
    stockManual: input?.stockManual ?? Boolean(input?.stockId),
    photoSource: parsePhotoSource(input?.photoSource),
    specialCase: input?.specialCase ?? '',
    pinned: false,
    archived: false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    activityAt: now,
    labelIds: input?.labelIds ?? [],
    images: [],
  };
  await db.put('notes', note);
  return hydrateNote(note);
}

export type UpdateNoteOptions = {
  expectedUpdatedAtIso?: string;
  expectedUpdatedAt?: number;
  force?: boolean;
};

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
  const db = await getDb();
  const existing = await db.get('notes', id);
  if (!existing) return undefined;

  const base = normalizeNote(existing);
  if (!options?.force) {
    const expectedMs =
      options?.expectedUpdatedAt ??
      (options?.expectedUpdatedAtIso
        ? Date.parse(options.expectedUpdatedAtIso)
        : null);
    if (
      expectedMs != null &&
      Number.isFinite(expectedMs) &&
      base.updatedAt !== expectedMs
    ) {
      throw new NoteUpdateConflictError(id, await hydrateNote(base));
    }
  }
  let guidelineLines = base.guidelineLines;
  let disposition = base.disposition;

  if (patch.guidelineLines !== undefined) {
    guidelineLines = resolveGuidelineLines({
      guidelineLines: patch.guidelineLines,
    });
    disposition = primaryDispositionFromLines(guidelineLines);
  } else if (patch.disposition !== undefined) {
    guidelineLines = alwaysGuidelineLines(patch.disposition);
    disposition = primaryDispositionFromLines(guidelineLines);
  }

  const {
    guidelineLines: _gl,
    disposition: _d,
    askItems,
    photoSource,
    ...rest
  } = patch;
  const now = Date.now();
  const titleChanged =
    patch.title !== undefined && patch.title !== base.title;
  const stockChanged =
    'stockId' in patch && (patch.stockId ?? null) !== base.stockId;
  const bumpActivity =
    patchBumpsWallActivity(patch) && (titleChanged || stockChanged);
  const next: Note = {
    ...base,
    ...rest,
    ...(askItems !== undefined ? { askItems: normalizeAskItems(askItems) } : {}),
    ...(photoSource !== undefined
      ? { photoSource: parsePhotoSource(photoSource) }
      : {}),
    ...('stockId' in patch
      ? {
          stockId: patch.stockId ?? null,
          stockManual:
            patch.stockManual ?? (patch.stockId != null),
        }
      : {}),
    guidelineLines,
    disposition,
    updatedAt: now,
    activityAt: bumpActivity ? now : noteActivityAt(base),
  };
  await db.put('notes', next);
  return hydrateNote(next);
}

export async function softDeleteNotes(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const now = Date.now();
  for (const id of ids) {
    const existing = await db.get('notes', id);
    if (!existing) continue;
    const normalized = normalizeNote(existing);
    if (normalized.deletedAt != null) continue;
    await db.put('notes', {
      ...normalized,
      deletedAt: now,
      updatedAt: now,
    });
  }
}

export async function restoreNotes(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const now = Date.now();
  for (const id of ids) {
    const existing = await db.get('notes', id);
    if (!existing) continue;
    const normalized = normalizeNote(existing);
    if (normalized.deletedAt == null) continue;
    await db.put('notes', {
      ...normalized,
      deletedAt: null,
      updatedAt: now,
    });
  }
}

/** Hard-delete notes (and images/reactions). Used after undo window expires. */
export async function purgeNotes(ids: string[]): Promise<void> {
  for (const id of ids) {
    await deleteNote(id);
  }
}

/** Remove any soft-deleted notes left behind (e.g. after a crash). */
export async function purgeSoftDeletedNotes(): Promise<void> {
  const db = await getDb();
  const notes = await db.getAll('notes');
  for (const note of notes) {
    if (normalizeNote(note).deletedAt != null) {
      await deleteNote(note.id);
    }
  }
}

export async function deleteNote(id: string): Promise<void> {
  const db = await getDb();
  const note = await db.get('notes', id);
  if (!note) return;

  for (const img of note.images ?? []) {
    revokeUrl(img.id);
    await db.delete('imageBlobs', img.id);
  }

  const reactions = await db.getAllFromIndex('reactions', 'by-note', id);
  for (const reaction of reactions) {
    await db.delete('reactions', reaction.id);
  }

  const cart = await db.get('cartItems', id);
  if (cart) await db.delete('cartItems', id);

  const links = await db.getAll('noteLinks');
  for (const link of links) {
    if (link.noteIdA === id || link.noteIdB === id) {
      await db.delete('noteLinks', link.id);
    }
  }

  const similar = await db.getAll('similarLinks');
  for (const link of similar) {
    if (link.noteIdA === id || link.noteIdB === id) {
      await db.delete('similarLinks', link.id);
    }
  }

  await db.delete('notes', id);
}

export async function addImage(
  noteId: string,
  file: File | Blob,
): Promise<NoteWithUrls | undefined> {
  const db = await getDb();
  const note = await db.get('notes', noteId);
  if (!note) return undefined;
  const normalized = normalizeNote(note);

  const imageId = uid();
  const position =
    normalized.images.length === 0
      ? 0
      : Math.max(...normalized.images.map((i) => i.position)) + 1;

  await db.put('imageBlobs', {
    id: imageId,
    noteId,
    blob: file,
    mimeType: file.type || 'image/jpeg',
  });

  const next: Note = {
    ...normalized,
    images: [...normalized.images, { id: imageId, position }],
    updatedAt: Date.now(),
  };
  await db.put('notes', next);
  return hydrateNote(next);
}

export async function removeImage(
  noteId: string,
  imageId: string,
): Promise<NoteWithUrls | undefined> {
  const db = await getDb();
  const note = await db.get('notes', noteId);
  if (!note) return undefined;
  const normalized = normalizeNote(note);

  revokeUrl(imageId);
  await db.delete('imageBlobs', imageId);

  const remaining = normalized.images
    .filter((i) => i.id !== imageId)
    .sort((a, b) => a.position - b.position)
    .map((img, index) => ({ ...img, position: index }));

  const next: Note = {
    ...normalized,
    images: remaining,
    updatedAt: Date.now(),
  };
  await db.put('notes', next);
  return hydrateNote(next);
}

export async function reorderImages(
  noteId: string,
  orderedImageIds: string[],
): Promise<NoteWithUrls | undefined> {
  const db = await getDb();
  const note = await db.get('notes', noteId);
  if (!note) return undefined;
  const normalized = normalizeNote(note);

  const byId = new Map(normalized.images.map((img) => [img.id, img]));
  const reordered = orderedImageIds
    .map((id, position) => {
      const img = byId.get(id);
      if (!img) return null;
      return { ...img, position };
    })
    .filter((img): img is NonNullable<typeof img> => img !== null);

  // Keep any images missing from the payload at the end.
  for (const img of normalized.images) {
    if (!orderedImageIds.includes(img.id)) {
      reordered.push({ ...img, position: reordered.length });
    }
  }

  const next: Note = {
    ...normalized,
    images: reordered,
    updatedAt: Date.now(),
  };
  await db.put('notes', next);
  return hydrateNote(next);
}

export async function listLabels(): Promise<Label[]> {
  const db = await getDb();
  const labels = await db.getAll('labels');
  return labels.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createLabel(name: string): Promise<Label> {
  const db = await getDb();
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Label name is required');

  const existing = await db.getAllFromIndex('labels', 'by-name', trimmed);
  if (existing[0]) return existing[0];

  const label: Label = { id: uid(), name: trimmed };
  await db.put('labels', label);
  return label;
}

export async function deleteLabel(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('labels', id);

  const notes = await db.getAll('notes');
  for (const note of notes) {
    const normalized = normalizeNote(note);
    if (!normalized.labelIds.includes(id)) continue;
    await db.put('notes', {
      ...normalized,
      labelIds: normalized.labelIds.filter((lid) => lid !== id),
      updatedAt: Date.now(),
    });
  }
}

export async function setNoteLabels(
  noteId: string,
  labelIds: string[],
): Promise<NoteWithUrls | undefined> {
  return updateNote(noteId, { labelIds: [...new Set(labelIds)] });
}

async function ensureDefaultNoteTypes(): Promise<void> {
  const db = await getDb();
  const existing = await db.getAll('noteTypes');
  // Only seed on a completely empty catalog so deleted defaults stay gone.
  if (existing.length === 0) {
    for (const seed of DEFAULT_NOTE_TYPES) {
      await db.put('noteTypes', seed);
    }
  } else {
    // Backfill parentId for types stored before subtypes existed.
    for (const raw of existing) {
      if (raw.parentId === undefined) {
        await db.put('noteTypes', { ...raw, parentId: null });
      }
    }
  }

  const notes = await db.getAll('notes');
  for (const raw of notes) {
    const note = raw as Note & { category?: string };
    if (note.categoryId != null) continue;
    if (!('category' in note) && note.categoryId === null) continue;
    const migrated = legacyCategoryToTypeId(note.category);
    const { category: _drop, ...rest } = note;
    await db.put('notes', {
      ...normalizeNote(rest as Note & { category?: string }),
      categoryId: migrated,
    });
  }
}

function normalizeNoteType(raw: NoteType): NoteType {
  return {
    id: raw.id,
    name: raw.name,
    color: raw.color,
    icon: raw.icon,
    parentId: raw.parentId ?? null,
  };
}

export async function listNoteTypes(): Promise<NoteType[]> {
  await ensureDefaultNoteTypes();
  const db = await getDb();
  const types = await db.getAll('noteTypes');
  return types
    .map(normalizeNoteType)
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
}

export async function createNoteType(
  name: string,
  parentId?: string | null,
): Promise<NoteType> {
  await ensureDefaultNoteTypes();
  const db = await getDb();
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Type name is required');

  let resolvedParentId: string | null = parentId ?? null;
  if (resolvedParentId) {
    const parent = await db.get('noteTypes', resolvedParentId);
    if (!parent) throw new Error('Parent type not found');
    if (parent.parentId) {
      throw new Error('Subtypes can only be added under a top-level type');
    }
  }

  const existing = await db.getAllFromIndex('noteTypes', 'by-name', trimmed);
  if (existing[0]) return normalizeNoteType(existing[0]);

  const all = (await db.getAll('noteTypes')).map(normalizeNoteType);
  const parent = resolvedParentId
    ? all.find((t) => t.id === resolvedParentId) ?? null
    : null;
  const noteType: NoteType = {
    id: uid(),
    name: trimmed,
    color: parent?.color ?? nextNoteTypeColor(all),
    icon: parent?.icon ?? guessIconFromName(trimmed),
    parentId: resolvedParentId,
  };
  await db.put('noteTypes', noteType);
  return noteType;
}

export async function deleteNoteType(id: string): Promise<void> {
  const db = await getDb();
  const all = (await db.getAll('noteTypes')).map(normalizeNoteType);
  const removeIds = new Set<string>([id]);
  for (const type of all) {
    if (type.parentId === id) removeIds.add(type.id);
  }

  const notes = await db.getAll('notes');
  for (const note of notes) {
    const normalized = normalizeNote(note);
    if (!normalized.categoryId || !removeIds.has(normalized.categoryId)) {
      continue;
    }
    await db.put('notes', {
      ...normalized,
      categoryId: null,
      updatedAt: Date.now(),
    });
  }

  for (const removeId of removeIds) {
    await db.delete('noteTypes', removeId);
  }
}

export async function listStockLocations(): Promise<StockLocation[]> {
  const db = await getDb();
  const locations = await db.getAll('stockLocations');
  return locations.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
}

export async function createStockLocation(name: string): Promise<StockLocation> {
  const db = await getDb();
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Stock name is required');

  const existing = await db.getAllFromIndex('stockLocations', 'by-name', trimmed);
  if (existing[0]) return existing[0];

  const location: StockLocation = { id: uid(), name: trimmed };
  await db.put('stockLocations', location);
  return location;
}

export async function deleteStockLocation(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('stockLocations', id);

  const notes = await db.getAll('notes');
  for (const note of notes) {
    const normalized = normalizeNote(note);
    if (normalized.stockId !== id) continue;
    const now = Date.now();
    await db.put('notes', {
      ...normalized,
      stockId: null,
      stockManual: false,
      updatedAt: now,
      activityAt: now,
    });
  }
}

function withMineFlag(reactions: Reaction[]): Reaction[] {
  return reactions.map((r) => ({ ...r, mine: true }));
}

export async function listReactionsForNote(noteId: string): Promise<Reaction[]> {
  const db = await getDb();
  return withMineFlag(await db.getAllFromIndex('reactions', 'by-note', noteId));
}

export async function listAllReactions(): Promise<Reaction[]> {
  const db = await getDb();
  return withMineFlag(await db.getAll('reactions'));
}

/** Single-user toggle: add reaction or remove it. */
export async function toggleReaction(
  noteId: string,
  emoji: ReactionEmoji,
): Promise<Reaction[]> {
  const db = await getDb();
  const existing = (await db.getAllFromIndex('reactions', 'by-note', noteId)).find(
    (r) => r.emoji === emoji,
  );

  if (existing) {
    await db.delete('reactions', existing.id);
  } else {
    await db.put('reactions', {
      id: uid(),
      noteId,
      emoji,
      count: 1,
    });
  }

  return listReactionsForNote(noteId);
}

function compareCartItems(a: CartItem, b: CartItem): number {
  if (a.addedAt !== b.addedAt) return a.addedAt - b.addedAt;
  return a.noteId.localeCompare(b.noteId);
}

/** Ensure older IndexedDB rows without addedAt get a stable order once. */
async function backfillCartAddedAt(
  items: Array<CartItem & { addedAt?: number }>,
): Promise<CartItem[]> {
  const db = await getDb();
  const missing = items.filter((item) => item.addedAt == null || item.addedAt <= 0);
  if (missing.length === 0) {
    return items
      .filter((item) => item.quantity > 0)
      .map((item) => ({
        noteId: item.noteId,
        quantity: item.quantity,
        addedAt: item.addedAt,
      }))
      .sort(compareCartItems);
  }

  // Preserve the previous noteId order for legacy rows.
  const ordered = [...items].sort((a, b) => a.noteId.localeCompare(b.noteId));
  const base = Date.now() - ordered.length;
  const next: CartItem[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    const addedAt =
      item.addedAt != null && item.addedAt > 0 ? item.addedAt : base + i;
    const normalized = {
      noteId: item.noteId,
      quantity: item.quantity,
      addedAt,
    };
    if (item.addedAt == null || item.addedAt <= 0) {
      await db.put('cartItems', normalized);
    }
    if (normalized.quantity > 0) next.push(normalized);
  }
  return next.sort(compareCartItems);
}

export async function listCartItems(): Promise<CartItem[]> {
  const db = await getDb();
  const items = await db.getAll('cartItems');
  return backfillCartAddedAt(items);
}

/** Add each noteId once (or +amount). Same note collapses by increasing quantity. */
export async function addToCart(
  noteIds: string[],
  amount = 1,
): Promise<CartItem[]> {
  if (noteIds.length === 0 || amount <= 0) return listCartItems();
  const db = await getDb();
  const base = Date.now();
  let newIndex = 0;
  for (const noteId of noteIds) {
    const existing = await db.get('cartItems', noteId);
    if (existing && existing.quantity > 0) {
      await db.put('cartItems', {
        noteId,
        quantity: existing.quantity + amount,
        addedAt:
          existing.addedAt != null && existing.addedAt > 0
            ? existing.addedAt
            : base + newIndex++,
      });
    } else {
      await db.put('cartItems', {
        noteId,
        quantity: amount,
        addedAt: base + newIndex++,
      });
    }
  }
  return listCartItems();
}

export async function setCartQuantity(
  noteId: string,
  quantity: number,
  addedAt?: number,
): Promise<CartItem[]> {
  const db = await getDb();
  if (quantity <= 0) {
    await db.delete('cartItems', noteId);
  } else {
    const existing = await db.get('cartItems', noteId);
    await db.put('cartItems', {
      noteId,
      quantity,
      addedAt:
        existing?.addedAt != null && existing.addedAt > 0
          ? existing.addedAt
          : addedAt != null && addedAt > 0
            ? addedAt
            : Date.now(),
    });
  }
  return listCartItems();
}

export async function removeFromCart(noteId: string): Promise<CartItem[]> {
  const db = await getDb();
  await db.delete('cartItems', noteId);
  return listCartItems();
}

export async function clearCart(): Promise<void> {
  const db = await getDb();
  const items = await db.getAll('cartItems');
  for (const item of items) {
    await db.delete('cartItems', item.noteId);
  }
}

export function cartUnitCount(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

export async function listNoteLinks(): Promise<NoteLink[]> {
  const db = await getDb();
  const links = await db.getAll('noteLinks');
  return links
    .map(({ noteIdA, noteIdB }) => ({ noteIdA, noteIdB }))
    .sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
}

/** Link notes as used-with pairs (star around hub when 3+). Returns newly created pairs. */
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
  const db = await getDb();
  const created: NoteLink[] = [];
  for (const pair of pairs) {
    const id = linkKey(pair);
    const existing = await db.get('noteLinks', id);
    if (!existing) {
      await db.put('noteLinks', { id, ...pair });
      created.push(pair);
    }
  }
  return { links: await listNoteLinks(), created };
}

export async function unlinkNotes(
  noteIdA: string,
  noteIdB: string,
): Promise<NoteLink[]> {
  const pair = normalizeLinkPair(noteIdA, noteIdB);
  if (!pair) return listNoteLinks();
  const db = await getDb();
  await db.delete('noteLinks', linkKey(pair));
  return listNoteLinks();
}

/** Re-create specific pairs (undo unlink / restore). */
export async function restoreNoteLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listNoteLinks();
  const db = await getDb();
  for (const raw of pairs) {
    const pair = normalizeLinkPair(raw.noteIdA, raw.noteIdB);
    if (!pair) continue;
    await db.put('noteLinks', { id: linkKey(pair), ...pair });
  }
  return listNoteLinks();
}

/** Remove specific pairs (undo link). */
export async function removeNoteLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listNoteLinks();
  const db = await getDb();
  for (const raw of pairs) {
    const pair = normalizeLinkPair(raw.noteIdA, raw.noteIdB);
    if (!pair) continue;
    await db.delete('noteLinks', linkKey(pair));
  }
  return listNoteLinks();
}

export async function listSimilarLinks(): Promise<NoteLink[]> {
  const db = await getDb();
  const links = await db.getAll('similarLinks');
  return links
    .map(({ noteIdA, noteIdB }) => ({ noteIdA, noteIdB }))
    .sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
}

/** Link notes as similar pairs. Returns newly created pairs. */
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
  const db = await getDb();
  const created: NoteLink[] = [];
  for (const pair of pairs) {
    const id = linkKey(pair);
    const existing = await db.get('similarLinks', id);
    if (!existing) {
      await db.put('similarLinks', { id, ...pair });
      created.push(pair);
    }
  }
  return { links: await listSimilarLinks(), created };
}

export async function unlinkSimilarNotes(
  noteIdA: string,
  noteIdB: string,
): Promise<NoteLink[]> {
  const pair = normalizeLinkPair(noteIdA, noteIdB);
  if (!pair) return listSimilarLinks();
  const db = await getDb();
  await db.delete('similarLinks', linkKey(pair));
  return listSimilarLinks();
}

export async function restoreSimilarLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listSimilarLinks();
  const db = await getDb();
  for (const raw of pairs) {
    const pair = normalizeLinkPair(raw.noteIdA, raw.noteIdB);
    if (!pair) continue;
    await db.put('similarLinks', { id: linkKey(pair), ...pair });
  }
  return listSimilarLinks();
}

export async function removeSimilarLinks(
  pairs: NoteLink[],
): Promise<NoteLink[]> {
  if (pairs.length === 0) return listSimilarLinks();
  const db = await getDb();
  for (const raw of pairs) {
    const pair = normalizeLinkPair(raw.noteIdA, raw.noteIdB);
    if (!pair) continue;
    await db.delete('similarLinks', linkKey(pair));
  }
  return listSimilarLinks();
}
