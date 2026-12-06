import {
  looksLikeHeaderRow,
  parseClipboardMatrix,
} from './parsePastedNotes';
import { normalizePartNumber } from './partNumber';

export type UpdateInfoField = 'description' | 'specialCase';

export type UpdateInfoRow = {
  noteId: string;
  partNumber: string;
  /** Value when the dialog opened. */
  originalDescription: string;
  originalSpecialCase: string;
  description: string;
  specialCase: string;
};

export type UpdateInfoFieldOptions = {
  sameForAll: boolean;
  /** Shared box was edited (or Clear pressed). Empty + dirty ⇒ clear. */
  sharedDirty: boolean;
  sharedValue: string;
  onlyFillBlanks: boolean;
};

export type UpdateInfoNotePatch = {
  id: string;
  description?: string;
  specialCase?: string;
};

export type UpdateInfoPreview = {
  descriptionUpdates: number;
  descriptionClears: number;
  descriptionSkipped: number;
  specialCaseUpdates: number;
  specialCaseClears: number;
  specialCaseSkipped: number;
  notesTouched: number;
};

function trimField(value: string): string {
  return value.trim();
}

function isBlank(value: string): boolean {
  return !trimField(value);
}

/**
 * Resolve the value to apply for one field on one row.
 * Returns `undefined` when the field should be left unchanged.
 */
export function resolveUpdateInfoFieldValue(
  original: string,
  rowValue: string,
  options: UpdateInfoFieldOptions,
): string | undefined {
  const originalTrimmed = trimField(original);

  if (options.onlyFillBlanks && !isBlank(originalTrimmed)) {
    return undefined;
  }

  if (options.sameForAll) {
    const shared = trimField(options.sharedValue);
    if (!options.sharedDirty && shared === '') {
      return undefined;
    }
    const next = shared;
    if (next === originalTrimmed) return undefined;
    return next;
  }

  const next = trimField(rowValue);
  if (next === originalTrimmed) return undefined;
  return next;
}

export function buildUpdateInfoPatches(
  rows: readonly UpdateInfoRow[],
  description: UpdateInfoFieldOptions,
  specialCase: UpdateInfoFieldOptions,
): UpdateInfoNotePatch[] {
  const patches: UpdateInfoNotePatch[] = [];

  for (const row of rows) {
    const patch: UpdateInfoNotePatch = { id: row.noteId };
    const nextDescription = resolveUpdateInfoFieldValue(
      row.originalDescription,
      row.description,
      description,
    );
    const nextSpecial = resolveUpdateInfoFieldValue(
      row.originalSpecialCase,
      row.specialCase,
      specialCase,
    );
    if (nextDescription !== undefined) patch.description = nextDescription;
    if (nextSpecial !== undefined) patch.specialCase = nextSpecial;
    if (patch.description !== undefined || patch.specialCase !== undefined) {
      patches.push(patch);
    }
  }

  return patches;
}

export function previewUpdateInfoPatches(
  rows: readonly UpdateInfoRow[],
  description: UpdateInfoFieldOptions,
  specialCase: UpdateInfoFieldOptions,
): UpdateInfoPreview {
  let descriptionUpdates = 0;
  let descriptionClears = 0;
  let descriptionSkipped = 0;
  let specialCaseUpdates = 0;
  let specialCaseClears = 0;
  let specialCaseSkipped = 0;
  const touched = new Set<string>();

  for (const row of rows) {
    const nextDescription = resolveUpdateInfoFieldValue(
      row.originalDescription,
      row.description,
      description,
    );
    const nextSpecial = resolveUpdateInfoFieldValue(
      row.originalSpecialCase,
      row.specialCase,
      specialCase,
    );

    if (nextDescription === undefined) {
      descriptionSkipped += 1;
    } else if (nextDescription === '') {
      descriptionClears += 1;
      touched.add(row.noteId);
    } else {
      descriptionUpdates += 1;
      touched.add(row.noteId);
    }

    if (nextSpecial === undefined) {
      specialCaseSkipped += 1;
    } else if (nextSpecial === '') {
      specialCaseClears += 1;
      touched.add(row.noteId);
    } else {
      specialCaseUpdates += 1;
      touched.add(row.noteId);
    }
  }

  return {
    descriptionUpdates,
    descriptionClears,
    descriptionSkipped,
    specialCaseUpdates,
    specialCaseClears,
    specialCaseSkipped,
    notesTouched: touched.size,
  };
}

export function formatUpdateInfoPreview(preview: UpdateInfoPreview): string {
  const parts: string[] = [];

  const descBits: string[] = [];
  if (preview.descriptionUpdates > 0) {
    descBits.push(
      `update ${preview.descriptionUpdates} description${
        preview.descriptionUpdates === 1 ? '' : 's'
      }`,
    );
  }
  if (preview.descriptionClears > 0) {
    descBits.push(
      `clear ${preview.descriptionClears} description${
        preview.descriptionClears === 1 ? '' : 's'
      }`,
    );
  }
  if (descBits.length) parts.push(descBits.join(', '));

  const specialBits: string[] = [];
  if (preview.specialCaseUpdates > 0) {
    specialBits.push(
      `update ${preview.specialCaseUpdates} special note${
        preview.specialCaseUpdates === 1 ? '' : 's'
      }`,
    );
  }
  if (preview.specialCaseClears > 0) {
    specialBits.push(
      `clear ${preview.specialCaseClears} special note${
        preview.specialCaseClears === 1 ? '' : 's'
      }`,
    );
  }
  if (specialBits.length) parts.push(specialBits.join(', '));

  if (parts.length === 0) return 'No changes';
  return parts.join(' · ');
}

/**
 * True when every row shares the same trimmed value for the field.
 * Uses current edited values by default; pass `original` for open-state compare.
 */
export function commonFieldValue(
  rows: readonly UpdateInfoRow[],
  field: UpdateInfoField,
  source: 'current' | 'original' = 'current',
): string | null {
  if (rows.length === 0) return '';
  const key =
    field === 'description'
      ? source === 'original'
        ? 'originalDescription'
        : 'description'
      : source === 'original'
        ? 'originalSpecialCase'
        : 'specialCase';
  const first = trimField(rows[0]![key]);
  for (let i = 1; i < rows.length; i += 1) {
    if (trimField(rows[i]![key]) !== first) return null;
  }
  return first;
}

export type UpdateInfoPasteResult = {
  rows: UpdateInfoRow[];
  unmatchedPartNumbers: string[];
  matchedCount: number;
};

function clipboardLooksLikePartMatch(
  matrix: string[][],
  partKeys: ReadonlySet<string>,
): boolean {
  if (matrix.length === 0) return false;
  let hits = 0;
  for (const line of matrix) {
    const key = normalizePartNumber(line[0] ?? '');
    if (key && partKeys.has(key)) hits += 1;
  }
  return hits > 0;
}

/**
 * Paste into the update-info grid.
 * Prefers matching by part number when the clipboard’s first column hits any
 * selected part. Otherwise pastes positionally into editable columns only.
 */
export function applyPasteToUpdateInfoGrid(
  rows: UpdateInfoRow[],
  startRow: number,
  startCol: number,
  clipboardText: string,
  options: {
    onlyFillBlanksDescription: boolean;
    onlyFillBlanksSpecialCase: boolean;
  },
): UpdateInfoPasteResult {
  let matrix = parseClipboardMatrix(clipboardText);
  if (matrix.length === 0) {
    return { rows, unmatchedPartNumbers: [], matchedCount: 0 };
  }

  if (looksLikeHeaderRow(matrix[0] ?? [])) {
    matrix = matrix.slice(1);
    if (matrix.length === 0) {
      return { rows, unmatchedPartNumbers: [], matchedCount: 0 };
    }
  }

  const partKeys = new Set(
    rows
      .map((row) => normalizePartNumber(row.partNumber))
      .filter(Boolean),
  );
  const usePartMatch =
    startCol === 0 || clipboardLooksLikePartMatch(matrix, partKeys);

  if (usePartMatch) {
    return pasteByPartNumber(rows, matrix, options);
  }

  return {
    rows: pastePositional(rows, startRow, startCol, matrix, options),
    unmatchedPartNumbers: [],
    matchedCount: 0,
  };
}

function pasteByPartNumber(
  rows: UpdateInfoRow[],
  matrix: string[][],
  options: {
    onlyFillBlanksDescription: boolean;
    onlyFillBlanksSpecialCase: boolean;
  },
): UpdateInfoPasteResult {
  const indexByKey = new Map<string, number>();
  rows.forEach((row, index) => {
    const key = normalizePartNumber(row.partNumber);
    if (key && !indexByKey.has(key)) indexByKey.set(key, index);
  });

  const next = rows.map((row) => ({ ...row }));
  const unmatched: string[] = [];
  let matchedCount = 0;

  for (const line of matrix) {
    const rawPart = (line[0] ?? '').trim();
    const key = normalizePartNumber(rawPart);
    if (!key) continue;
    const index = indexByKey.get(key);
    if (index === undefined) {
      unmatched.push(rawPart);
      continue;
    }
    matchedCount += 1;
    const row = next[index]!;
    const hasDescriptionCol = line.length >= 2;
    const hasSpecialCol = line.length >= 3;

    if (hasDescriptionCol) {
      const value = (line[1] ?? '').trim();
      if (
        !(
          options.onlyFillBlanksDescription &&
          !isBlank(row.originalDescription)
        )
      ) {
        row.description = value;
      }
    }
    if (hasSpecialCol) {
      const value = (line[2] ?? '').trim();
      if (
        !(
          options.onlyFillBlanksSpecialCase &&
          !isBlank(row.originalSpecialCase)
        )
      ) {
        row.specialCase = value;
      }
    }
  }

  return { rows: next, unmatchedPartNumbers: unmatched, matchedCount };
}

function pastePositional(
  rows: UpdateInfoRow[],
  startRow: number,
  startCol: number,
  matrix: string[][],
  options: {
    onlyFillBlanksDescription: boolean;
    onlyFillBlanksSpecialCase: boolean;
  },
): UpdateInfoRow[] {
  const next = rows.map((row) => ({ ...row }));
  const col0 = Math.max(1, Math.min(startCol, 2));
  const row0 = Math.max(0, Math.min(startRow, Math.max(0, rows.length - 1)));

  for (let r = 0; r < matrix.length; r += 1) {
    const targetRow = row0 + r;
    if (targetRow >= next.length) break;
    const row = next[targetRow]!;
    const line = matrix[r] ?? [];

    for (let c = 0; c < line.length; c += 1) {
      const targetCol = col0 + c;
      if (targetCol === 1) {
        if (
          options.onlyFillBlanksDescription &&
          !isBlank(row.originalDescription)
        ) {
          continue;
        }
        row.description = (line[c] ?? '').trim();
      } else if (targetCol === 2) {
        if (
          options.onlyFillBlanksSpecialCase &&
          !isBlank(row.originalSpecialCase)
        ) {
          continue;
        }
        row.specialCase = (line[c] ?? '').trim();
      }
    }
  }

  return next;
}

export function rowsFromNotes(
  notes: ReadonlyArray<{
    id: string;
    title: string;
    description: string;
    specialCase?: string;
  }>,
): UpdateInfoRow[] {
  return notes.map((note) => {
    const description = note.description ?? '';
    const specialCase = note.specialCase ?? '';
    return {
      noteId: note.id,
      partNumber: note.title,
      originalDescription: description,
      originalSpecialCase: specialCase,
      description,
      specialCase,
    };
  });
}
