import type {
  Label,
  NoteDisposition,
  NoteLink,
  NoteType,
  NoteWithUrls,
  NotesView,
  Reaction,
  StockLocation,
} from './types';
import { DISPOSITIONS, UNSET_STOCK_FILTER, UNSET_TYPE_FILTER } from './types';
import { noteTypeLabel, noteTypePathLabel, noteMatchesTypeFilter } from './noteTypes';
import {
  guidelineLinesSearchText,
  noteMatchesDispositionFilter,
  resolveGuidelineLines,
} from './guidelineLines';
import { noteActivityAt } from './noteActivity';
import { relatedIdsFromLinks } from './noteLinks';

/** Rank for notes included only because they are used with a title hit. */
export const USED_WITH_SEARCH_RANK = 65;

export type SearchHitReason = 'part' | 'usedWith' | 'similar' | 'mentioned';

function searchTokens(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/** One search term per line; trims, drops empties, dedupes case-insensitively. */
export function parseSearchList(text: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const term = line.trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms;
}

/**
 * When a list (OR) search is active, optionally treat the search-bar draft as an
 * extra ephemeral term so results preview before Enter commits it.
 */
export function resolveListSearch(
  search: string,
  orTerms: string[],
): { search: string; orTerms: string[] } {
  if (orTerms.length === 0) {
    return { search, orTerms };
  }
  const draft = search.trim();
  if (!draft) {
    return { search: '', orTerms };
  }
  const exists = orTerms.some(
    (term) => term.toLowerCase() === draft.toLowerCase(),
  );
  return {
    search: '',
    orTerms: exists ? orTerms : [...orTerms, draft],
  };
}

/** Best rank for one token against a note; -1 = no match. */
function tokenSearchRank(
  note: NoteWithUrls,
  labels: Label[],
  stockLocations: StockLocation[],
  noteTypes: NoteType[],
  token: string,
): number {
  const title = note.title.toLowerCase();
  if (title === token) return 100;
  if (title.startsWith(token)) return 90;
  if (title.includes(token)) return 80;

  const onPart = (note.onPartNumber ?? '').trim().toLowerCase();
  if (onPart) {
    if (onPart === token) return 96;
    if (onPart.startsWith(token)) return 86;
    if (onPart.includes(token)) return 76;
  }

  const description = note.description.toLowerCase();
  if (description.includes(token)) return 50;

  if ((note.specialCase ?? '').toLowerCase().includes(token)) return 40;

  const lines = resolveGuidelineLines(note);
  const lineText = guidelineLinesSearchText(lines).toLowerCase();
  if (lineText.includes(token)) return 38;

  const disposition = DISPOSITIONS.find(
    (d) => d.id === (note.disposition ?? 'none'),
  );
  if (disposition) {
    if (
      disposition.label.toLowerCase().includes(token) ||
      disposition.short.toLowerCase().includes(token) ||
      (disposition.id !== 'none' && disposition.id.includes(token))
    ) {
      return 35;
    }
  }

  const typeName = noteTypePathLabel(noteTypes, note.categoryId);
  if (typeName && typeName.toLowerCase().includes(token)) return 30;
  const typeOnly = noteTypeLabel(noteTypes, note.categoryId);
  if (typeOnly && typeOnly.toLowerCase().includes(token)) return 30;

  const stock = stockLocations.find((s) => s.id === note.stockId);
  if (stock && stock.name.toLowerCase().includes(token)) return 30;

  const noteLabels = labels.filter((l) => note.labelIds.includes(l.id));
  if (
    noteLabels.some((l) => {
      const name = l.name.toLowerCase();
      return name.includes(token) || `#${name}`.includes(token);
    })
  ) {
    return 20;
  }

  return -1;
}

export function matchesNoteSearch(
  note: NoteWithUrls,
  labels: Label[],
  stockLocations: StockLocation[],
  noteTypes: NoteType[],
  query: string,
  orTerms: string[] = [],
): boolean {
  return (
    noteSearchRank(note, labels, stockLocations, noteTypes, query, orTerms) >=
    0
  );
}

/**
 * Higher is better; -1 means no match.
 * Space-separated terms are ANDed across fields (order independent),
 * so "computer 3209b" and "3209b computer" both match a Computer in stock 3209b.
 * When `orTerms` is non-empty, each term is ranked with AND semantics and the
 * best rank wins (match any).
 */
export function noteSearchRank(
  note: NoteWithUrls,
  labels: Label[],
  stockLocations: StockLocation[],
  noteTypes: NoteType[],
  query: string,
  orTerms: string[] = [],
): number {
  if (orTerms.length > 0) {
    let best = -1;
    for (const term of orTerms) {
      const rank = noteSearchRankAnd(
        note,
        labels,
        stockLocations,
        noteTypes,
        term,
      );
      if (rank > best) best = rank;
    }
    return best;
  }
  return noteSearchRankAnd(note, labels, stockLocations, noteTypes, query);
}

function noteSearchRankAnd(
  note: NoteWithUrls,
  labels: Label[],
  stockLocations: StockLocation[],
  noteTypes: NoteType[],
  query: string,
): number {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return 0;

  const phrase = tokens.join(' ');
  const title = note.title.toLowerCase();
  if (title === phrase) return 100;
  if (title.startsWith(phrase)) return 95;
  if (title.includes(phrase)) return 90;

  const onPart = (note.onPartNumber ?? '').trim().toLowerCase();
  if (onPart) {
    if (onPart === phrase) return 96;
    if (onPart.startsWith(phrase)) return 91;
    if (onPart.includes(phrase)) return 86;
  }

  let total = 0;
  for (const token of tokens) {
    const rank = tokenSearchRank(
      note,
      labels,
      stockLocations,
      noteTypes,
      token,
    );
    if (rank < 0) return -1;
    total += rank;
  }

  // Prefer fewer tokens that hit title hard; average keeps multi-term comparable.
  return Math.round(total / tokens.length);
}

function identifierMatchesTerm(value: string, term: string): boolean {
  const tokens = searchTokens(term);
  if (tokens.length === 0) return false;
  const hay = value.toLowerCase();
  if (!hay) return false;
  const phrase = tokens.join(' ');
  if (hay === phrase || hay.startsWith(phrase) || hay.includes(phrase)) {
    return true;
  }
  return tokens.every((token) => hay.includes(token));
}

function titleMatchesTerm(note: NoteWithUrls, term: string): boolean {
  if (identifierMatchesTerm(note.title, term)) return true;
  return identifierMatchesTerm(note.onPartNumber ?? '', term);
}

/** True when the part number, or the number on the part, matches the query. */
export function noteTitleMatchesSearch(
  note: NoteWithUrls,
  query: string,
  orTerms: string[] = [],
): boolean {
  if (orTerms.length > 0) {
    return orTerms.some((term) => titleMatchesTerm(note, term));
  }
  return titleMatchesTerm(note, query);
}

function noteInView(note: NoteWithUrls, view: NotesView): boolean {
  if (view === 'collection') return false;
  if (view !== 'bin') {
    if (view === 'archive' ? !note.archived : note.archived) return false;
  }
  return true;
}

function proseMentionsQuery(
  note: NoteWithUrls,
  query: string,
  orTerms: string[],
): boolean {
  const terms = orTerms.length > 0 ? orTerms : [query];
  const hay = [
    note.description,
    note.specialCase ?? '',
    guidelineLinesSearchText(resolveGuidelineLines(note)),
  ]
    .join('\n')
    .toLowerCase();
  return terms.some((term) => {
    const tokens = searchTokens(term);
    if (tokens.length === 0) return false;
    return tokens.every((token) => hay.includes(token));
  });
}

/**
 * Why a search result appeared. Null when search is inactive or the note
 * matched on a non-prose field (label, type, stock) without a title hit.
 */
export function searchHitReason(
  note: NoteWithUrls,
  query: string,
  orTerms: string[],
  options: {
    links: NoteLink[];
    similarLinks?: NoteLink[];
    notesById: Map<string, NoteWithUrls>;
  },
): SearchHitReason | null {
  if (!query.trim() && orTerms.length === 0) return null;
  if (noteTitleMatchesSearch(note, query, orTerms)) return 'part';
  const neighborIds = relatedIdsFromLinks(options.links, note.id);
  for (const id of neighborIds) {
    const neighbor = options.notesById.get(id);
    if (neighbor && noteTitleMatchesSearch(neighbor, query, orTerms)) {
      return 'usedWith';
    }
  }
  const similarIds = relatedIdsFromLinks(options.similarLinks ?? [], note.id);
  for (const id of similarIds) {
    const neighbor = options.notesById.get(id);
    if (neighbor && noteTitleMatchesSearch(neighbor, query, orTerms)) {
      return 'similar';
    }
  }
  if (proseMentionsQuery(note, query, orTerms)) return 'mentioned';
  return null;
}

function usedWithNeighborIds(
  notes: NoteWithUrls[],
  links: NoteLink[],
  query: string,
  orTerms: string[],
  view: NotesView,
): Set<string> {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const ids = new Set<string>();
  if (!query.trim() && orTerms.length === 0) return ids;
  for (const note of notes) {
    if (note.deletedAt != null && view !== 'bin') continue;
    if (!noteInView(note, view)) continue;
    if (!noteTitleMatchesSearch(note, query, orTerms)) continue;
    for (const neighborId of relatedIdsFromLinks(links, note.id)) {
      const neighbor = byId.get(neighborId);
      if (!neighbor) continue;
      if (neighbor.deletedAt != null && view !== 'bin') continue;
      if (!noteInView(neighbor, view)) continue;
      ids.add(neighborId);
    }
  }
  return ids;
}

export function filterNotes(
  notes: NoteWithUrls[],
  labels: Label[],
  stockLocations: StockLocation[],
  noteTypes: NoteType[],
  options: {
    labelIds: string[];
    search: string;
    /** When non-empty, match any term (each term keeps space-AND semantics). */
    orTerms?: string[];
    view: NotesView;
    disposition: NoteDisposition | null;
    /** Type id, UNSET_TYPE_FILTER for no type, or null for any. */
    categoryId: string | null;
    /** Stock id, UNSET_STOCK_FILTER for no stock, or null for any. */
    stockId: string | null;
    /**
     * When set and a search is active, also include used-with neighbors of
     * notes whose part number matches the query.
     */
    noteLinks?: NoteLink[];
    /** When a search is active, also include similar neighbors of part hits. */
    similarLinks?: NoteLink[];
  },
): NoteWithUrls[] {
  const orTerms = options.orTerms ?? [];
  const q = options.search.trim();
  const hasQuery = orTerms.length > 0 || Boolean(q);
  const neighborIds = new Set<string>();
  if (hasQuery && options.noteLinks) {
    for (const id of usedWithNeighborIds(
      notes,
      options.noteLinks,
      options.search,
      orTerms,
      options.view,
    )) {
      neighborIds.add(id);
    }
  }
  if (hasQuery && options.similarLinks) {
    for (const id of usedWithNeighborIds(
      notes,
      options.similarLinks,
      options.search,
      orTerms,
      options.view,
    )) {
      neighborIds.add(id);
    }
  }

  const filtered = notes.filter((note) => {
    if (!noteInView(note, options.view)) return false;
    const isUsedWithNeighbor = neighborIds.has(note.id);
    if (
      options.labelIds.length > 0 &&
      !options.labelIds.every((id) => note.labelIds.includes(id))
    ) {
      if (!isUsedWithNeighbor) return false;
    }
    if (
      options.disposition &&
      !noteMatchesDispositionFilter(note, options.disposition)
    ) {
      if (!isUsedWithNeighbor) return false;
    }
    if (options.categoryId === UNSET_TYPE_FILTER) {
      if (note.categoryId && !isUsedWithNeighbor) return false;
    } else if (
      options.categoryId &&
      !noteMatchesTypeFilter(note.categoryId, options.categoryId, noteTypes)
    ) {
      if (!isUsedWithNeighbor) return false;
    }
    if (options.stockId === UNSET_STOCK_FILTER) {
      if (note.stockId && !isUsedWithNeighbor) return false;
    } else if (options.stockId && note.stockId !== options.stockId) {
      if (!isUsedWithNeighbor) return false;
    }
    if (!hasQuery) return true;
    if (isUsedWithNeighbor) return true;
    return matchesNoteSearch(
      note,
      labels,
      stockLocations,
      noteTypes,
      options.search,
      orTerms,
    );
  });

  if (!hasQuery) {
    return [...filtered].sort(
      (a, b) => noteActivityAt(b) - noteActivityAt(a),
    );
  }

  const rankFor = (note: NoteWithUrls): number => {
    const direct = noteSearchRank(
      note,
      labels,
      stockLocations,
      noteTypes,
      q,
      orTerms,
    );
    if (neighborIds.has(note.id)) {
      return Math.max(direct, USED_WITH_SEARCH_RANK);
    }
    return direct;
  };

  return [...filtered].sort((a, b) => {
    const rankA = rankFor(a);
    const rankB = rankFor(b);
    if (rankB !== rankA) return rankB - rankA;
    return noteActivityAt(b) - noteActivityAt(a);
  });
}

export function reactionsForNote(
  reactions: Reaction[],
  noteId: string,
): Reaction[] {
  return reactions.filter((r) => r.noteId === noteId);
}

/**
 * ✅ “sorted / handled” mark for the wall and editor.
 * Team-visible: any member’s ✅ counts (aggregated `count` > 0).
 */
export function noteIsSorted(reactions: Reaction[], noteId: string): boolean {
  return reactions.some(
    (r) => r.noteId === noteId && r.emoji === '✅' && r.count > 0,
  );
}

export function dispositionLabel(id: NoteDisposition | null): string | null {
  if (!id) return null;
  return DISPOSITIONS.find((d) => d.id === id)?.short || null;
}

export function categoryLabel(
  categoryId: string | null,
  noteTypes: NoteType[],
): string | null {
  if (!categoryId || categoryId === UNSET_TYPE_FILTER) {
    return categoryId === UNSET_TYPE_FILTER ? 'No type' : null;
  }
  return noteTypePathLabel(noteTypes, categoryId);
}

export function stockLabel(
  stockId: string | null,
  stockLocations: StockLocation[],
): string | null {
  if (!stockId || stockId === UNSET_STOCK_FILTER) {
    return stockId === UNSET_STOCK_FILTER ? 'No stock' : null;
  }
  return stockLocations.find((s) => s.id === stockId)?.name ?? null;
}

/** Counts of active (non-archived, non-deleted) notes per type + unset. */
export function countNotesByType(notes: NoteWithUrls[]): {
  byTypeId: Record<string, number>;
  unset: number;
} {
  const byTypeId: Record<string, number> = {};
  let unset = 0;
  for (const note of notes) {
    if (note.archived || note.deletedAt != null) continue;
    if (!note.categoryId) {
      unset += 1;
      continue;
    }
    byTypeId[note.categoryId] = (byTypeId[note.categoryId] ?? 0) + 1;
  }
  return { byTypeId, unset };
}

/** Counts of active notes per label id. */
export function countNotesByLabel(
  notes: NoteWithUrls[],
): Record<string, number> {
  const byLabelId: Record<string, number> = {};
  for (const note of notes) {
    if (note.archived || note.deletedAt != null) continue;
    for (const labelId of note.labelIds) {
      byLabelId[labelId] = (byLabelId[labelId] ?? 0) + 1;
    }
  }
  return byLabelId;
}

/** Counts of active notes per stock location id + unset. */
export function countNotesByStock(notes: NoteWithUrls[]): {
  byStockId: Record<string, number>;
  unset: number;
} {
  const byStockId: Record<string, number> = {};
  let unset = 0;
  for (const note of notes) {
    if (note.archived || note.deletedAt != null) continue;
    if (!note.stockId) {
      unset += 1;
      continue;
    }
    byStockId[note.stockId] = (byStockId[note.stockId] ?? 0) + 1;
  }
  return { byStockId, unset };
}
