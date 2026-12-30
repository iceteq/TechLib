import { relatedIdsByPartNumber } from './partNumber';
import { relatedIdsFromLinks } from './noteLinks';
import type { NoteLink, NoteWithUrls } from './types';

function orderByWallThenTitle(
  ids: string[],
  wallIds: string[],
  notesById: Map<string, NoteWithUrls>,
): string[] {
  const wallIndex = new Map(wallIds.map((id, index) => [id, index]));
  return [...ids].sort((a, b) => {
    const aWall = wallIndex.get(a);
    const bWall = wallIndex.get(b);
    if (aWall != null && bWall != null && aWall !== bWall) return aWall - bWall;
    if (aWall != null && bWall == null) return -1;
    if (aWall == null && bWall != null) return 1;
    const aTitle = notesById.get(a)?.title ?? '';
    const bTitle = notesById.get(b)?.title ?? '';
    return aTitle.localeCompare(bTitle, undefined, { sensitivity: 'base' });
  });
}

/**
 * Related-set browse order for the note opened from the wall:
 * the opened note, other notes with the same part number, similar notes,
 * then used-with notes. Wall neighbors are a separate up/down axis.
 */
export function buildNoteBrowseOrder(args: {
  originId: string;
  notes: NoteWithUrls[];
  noteLinks: NoteLink[];
  similarLinks?: NoteLink[];
  wallIds: string[];
}): string[] {
  const { originId, notes, noteLinks, similarLinks = [], wallIds } = args;
  const notesById = new Map(
    notes
      .filter((note) => note.deletedAt == null)
      .map((note) => [note.id, note]),
  );
  const origin = notesById.get(originId);
  if (!origin) return wallIds.includes(originId) ? [originId] : [originId];

  const samePart = orderByWallThenTitle(
    relatedIdsByPartNumber(notes, originId, origin.title),
    wallIds,
    notesById,
  );
  const samePartSet = new Set(samePart);
  const similar = orderByWallThenTitle(
    relatedIdsFromLinks(similarLinks, originId).filter(
      (id) => id !== originId && !samePartSet.has(id) && notesById.has(id),
    ),
    wallIds,
    notesById,
  );
  const similarSet = new Set(similar);
  const usedWith = orderByWallThenTitle(
    relatedIdsFromLinks(noteLinks, originId).filter(
      (id) =>
        id !== originId &&
        !samePartSet.has(id) &&
        !similarSet.has(id) &&
        notesById.has(id),
    ),
    wallIds,
    notesById,
  );

  return [originId, ...samePart, ...similar, ...usedWith];
}

export function wrapIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (index + delta + length) % length;
}
