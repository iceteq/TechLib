export type NoteBackground =
  | 'default'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'pink'
  | 'gray';

/** What to do with the product on this note. */
export type NoteDisposition =
  | 'none'
  | 'stock'
  | 'repair'
  | 'config'
  | 'scrap';

/** Outcome actions used in When → Then guideline lines (no "none"). */
export type GuidelineAction = Exclude<NoteDisposition, 'none'>;

/**
 * One decision rule: if `when`, do `action` (optional `how` procedure).
 * Example: Broken → Repair; Obsolete → Scrap (log serial).
 */
export interface GuidelineLine {
  id: string;
  /** Short condition, e.g. "Broken", "Uninstall", "Always". */
  when: string;
  action: GuidelineAction;
  /** Optional procedure, e.g. "log serial → customer bin". */
  how: string;
}

export const GUIDELINE_ACTIONS: GuidelineAction[] = [
  'stock',
  'repair',
  'config',
  'scrap',
];

export type NoteTypeColor =
  | 'blue'
  | 'teal'
  | 'green'
  | 'amber'
  | 'orange'
  | 'rose'
  | 'violet'
  | 'slate';

export type NoteTypeIcon =
  | 'monitor'
  | 'computer'
  | 'printer'
  | 'network'
  | 'scanner'
  | 'cables'
  | 'other'
  | 'package';

/** Sentinel filter value: notes with no type set. */
export const UNSET_TYPE_FILTER = '__unset__';

/** Sentinel filter value: notes with no stock location set. */
export const UNSET_STOCK_FILTER = '__unset_stock__';

export type ReactionEmoji = '👍' | '❤️' | '🔥' | '✅';

/** Where the note’s main reference photo came from. */
export type PhotoSource = 'po' | 'pick' | 'return';

export interface NoteImage {
  id: string;
  position: number;
}

export interface NoteImageWithUrl extends NoteImage {
  /** Full-resolution signed (or blob) URL — editor / lightbox. */
  url: string;
  /**
   * Smaller wall preview URL (storage transform when available).
   * Falls back to `url` when transforms are unavailable.
   */
  thumbUrl: string;
}

/** One short admin Q&A pin (question + optional AI answer). */
export interface NoteAskItem {
  id: string;
  question: string;
  answer: string;
  answeredAt: number | null;
}

export interface Note {
  id: string;
  /**
   * User id of the note author. Editors may only edit/delete their own notes;
   * admins may edit/delete any. Local mode uses `"local"`.
   */
  createdBy: string;
  /** Warehouse part number (shown as “Part number” in the UI). */
  title: string;
  /**
   * Model or part number printed on the physical part.
   * Shown as “På delen” in the UI. Empty when unset.
   */
  onPartNumber: string;
  description: string;
  background: NoteBackground;
  /**
   * Legacy single guideline. Kept in sync with `guidelineLines`
   * (primary / Always action, or `none` when empty).
   */
  disposition: NoteDisposition;
  /** If → then decision lines (source of truth for guidelines). */
  guidelineLines: GuidelineLine[];
  /** Admin-curated short asks (max 3); answers from OpenAI. */
  askItems: NoteAskItem[];
  /** User-defined product type id, or null when unset. */
  categoryId: string | null;
  /** Single stock location (bay/shelf code), or null when unset. */
  stockId: string | null;
  /**
   * True when a person chose the stock (or chose a create-place stock).
   * Part-number guesses must not replace or clear a manual stock.
   * Choosing “No stock” clears this so a later guess may fill it.
   */
  stockManual: boolean;
  /**
   * Source of the main (first) reference photo.
   * Applies to the note as a whole — not per image.
   */
  photoSource: PhotoSource | null;
  /**
   * Extra definitions / notes for the guideline
   * (e.g. what “obsolete” means for this part).
   */
  specialCase: string;
  pinned: boolean;
  archived: boolean;
  /** Soft-delete timestamp; null when active. */
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
  /**
   * Exact server `updated_at` timestamptz (ISO). Used for optimistic
   * concurrency so WHERE updated_at = … matches Postgres precision.
   * Local mode may omit this and use `updatedAt` ms instead.
   */
  updatedAtIso?: string;
  /**
   * Wall order clock (ms). Advances on create and when part number (`title`)
   * or stock (`stockId`) changes — not on other edits. Falls back to
   * `updatedAt` when missing (pre-migration / legacy local rows).
   */
  activityAt: number;
  labelIds: string[];
  images: NoteImage[];
}

export interface NoteWithUrls extends Omit<Note, 'images'> {
  images: NoteImageWithUrl[];
}

export interface Label {
  id: string;
  name: string;
}

/** User-defined product type (Monitor, Printer, custom, …). */
export interface NoteType {
  id: string;
  name: string;
  color: NoteTypeColor;
  icon: NoteTypeIcon;
  /**
   * Optional parent type id for one-level subtypes
   * (e.g. Cables → Network cable). Null for top-level types.
   */
  parentId: string | null;
}

/** User-defined stock location (e.g. 3209, 3209b). */
export interface StockLocation {
  id: string;
  name: string;
}

export interface Reaction {
  id: string;
  noteId: string;
  emoji: ReactionEmoji;
  /** Team total (sum of per-user rows) after aggregation. */
  count: number;
  /** True when the current user contributed to this emoji on the note. */
  mine?: boolean;
}

export type NotesView = 'notes' | 'archive' | 'collection' | 'bin';

export interface CartItem {
  noteId: string;
  quantity: number;
  /** First-add time (ms). Quantity changes keep this; remove/re-add gets a new value. */
  addedAt: number;
}

/** Undirected note edge. Always stored with noteIdA < noteIdB. Used for used-with and similar links. */
export interface NoteLink {
  noteIdA: string;
  noteIdB: string;
}

/**
 * Emojis shown in the reaction bar when `SHOW_REACTIONS` is on.
 * ✅ sorted is toggled separately in the editor (also gated by SHOW_SORTED).
 */
export const REACTION_EMOJIS: ReactionEmoji[] = ['👍', '❤️', '🔥'];

export const DISPOSITIONS: {
  id: NoteDisposition;
  label: string;
  short: string;
}[] = [
  { id: 'none', label: 'No guideline', short: 'No guideline' },
  { id: 'stock', label: 'Return to stock', short: 'Stock' },
  { id: 'repair', label: 'Go to repair', short: 'Repair' },
  {
    id: 'config',
    label: 'Send to configuration center',
    short: 'Config',
  },
  { id: 'scrap', label: 'Throw away', short: 'Scrap' },
];

export const NOTE_TYPE_COLORS: NoteTypeColor[] = [
  'blue',
  'teal',
  'green',
  'amber',
  'orange',
  'rose',
  'violet',
  'slate',
];

/** Seeded types; ids match legacy category enum values for migration. */
export const DEFAULT_NOTE_TYPES: NoteType[] = [
  { id: 'monitor', name: 'Monitor', color: 'blue', icon: 'monitor', parentId: null },
  { id: 'computer', name: 'Computer', color: 'violet', icon: 'computer', parentId: null },
  { id: 'printer', name: 'Printer', color: 'amber', icon: 'printer', parentId: null },
  { id: 'network', name: 'Network', color: 'teal', icon: 'network', parentId: null },
  { id: 'scanner', name: 'Scanner', color: 'green', icon: 'scanner', parentId: null },
  { id: 'cables', name: 'Cables', color: 'orange', icon: 'cables', parentId: null },
  { id: 'other', name: 'Other', color: 'slate', icon: 'other', parentId: null },
];

const LEGACY_CATEGORY_IDS = new Set(DEFAULT_NOTE_TYPES.map((t) => t.id));

/** Map legacy `category` string field → type id (or null). */
export function legacyCategoryToTypeId(
  value: string | undefined | null,
): string | null {
  if (!value || value === 'none') return null;
  if (value === 'accessories') return 'other';
  if (LEGACY_CATEGORY_IDS.has(value)) return value;
  return null;
}
