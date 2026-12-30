import stockRules from '../stock-rules.json';

type StockRuleJson = {
  customer?: string;
  startsWith?: string;
  endsWith?: string;
  stock?: string;
  incident?: string;
  installation?: string;
};

type ParsedStockRule = {
  customer: string;
  kind: 'prefix' | 'suffix';
  value: string;
  length: number;
  stock: string;
  incident: string;
  installation: string;
  ambiguous: boolean;
};

export type StockGuess =
  | { kind: 'none' }
  | {
      kind: 'stock';
      stock: string;
      customer: string;
      match: string;
    }
  | {
      kind: 'choice';
      customer: string;
      match: string;
      incident: string;
      installation: string;
    };

function normalizeToken(value: string | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

function parseRules(rules: StockRuleJson[]): ParsedStockRule[] {
  const parsed: ParsedStockRule[] = [];
  for (const rule of rules) {
    const prefix = normalizeToken(rule.startsWith);
    const suffix = normalizeToken(rule.endsWith);
    const kind = prefix ? 'prefix' : suffix ? 'suffix' : null;
    const value = prefix || suffix;
    if (!kind || !value) continue;

    const incident = normalizeToken(rule.incident);
    const installation = normalizeToken(rule.installation);
    const stock = normalizeToken(rule.stock) || incident;
    const ambiguous = Boolean(incident && installation);
    if (!ambiguous && !stock) continue;

    parsed.push({
      customer: (rule.customer ?? '').trim(),
      kind,
      value,
      length: value.length,
      stock,
      incident,
      installation,
      ambiguous,
    });
  }
  return parsed;
}

const PARSED_RULES = parseRules(stockRules.stocks);

function partNumberMatches(partNumber: string, rule: ParsedStockRule): boolean {
  if (rule.kind === 'prefix') return partNumber.startsWith(rule.value);
  return partNumber.endsWith(rule.value);
}

/**
 * Guess stock from a part number using the longest matching prefix or suffix.
 * Unknown part numbers return `none` — there is no default stock fallback.
 */
export function guessStockFromPartNumber(
  partNumber: string | null | undefined,
): StockGuess {
  const pn = normalizeToken(partNumber ?? '');
  if (!pn) return { kind: 'none' };

  let best: ParsedStockRule | null = null;
  for (const rule of PARSED_RULES) {
    if (!partNumberMatches(pn, rule)) continue;
    if (!best || rule.length > best.length) best = rule;
  }
  if (!best) return { kind: 'none' };

  if (best.ambiguous) {
    return {
      kind: 'choice',
      customer: best.customer,
      match: best.value,
      incident: best.incident,
      installation: best.installation,
    };
  }

  return {
    kind: 'stock',
    stock: best.stock,
    customer: best.customer,
    match: best.value,
  };
}

export function findStockLocationByName<T extends { name: string }>(
  locations: T[],
  name: string,
): T | undefined {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return undefined;
  return locations.find((location) => location.name.trim().toLowerCase() === wanted);
}
