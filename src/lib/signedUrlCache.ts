/**
 * Session-scoped cache for Supabase signed image URLs.
 * Reusing the same URL string lets the browser HTTP-cache image bytes
 * across reloads and scroll-away / scroll-back.
 */

export type CachedSignedUrls = {
  full?: string;
  thumb?: string;
  /** Epoch ms — earliest remaining URL expiry (skewed before real expiry). */
  expiresAt: number;
  fullExpiresAt?: number;
  thumbExpiresAt?: number;
};

/**
 * Bump when wall URL strategy changes so stale / broken thumbs are dropped.
 * v3 could cache signed URLs for missing `.wall.jpg` objects (404 at fetch).
 * v4 stored the original signed URL as the thumb and prefetched it.
 * v5 could keep a 60s existence-check URL as if it lasted the 12h display TTL.
 */
const STORAGE_KEY = 'techlib.signedUrlCache.v6';
const LEGACY_STORAGE_KEYS = [
  'techlib.signedUrlCache.v1',
  'techlib.signedUrlCache.v2',
  'techlib.signedUrlCache.v3',
  'techlib.signedUrlCache.v4',
  'techlib.signedUrlCache.v5',
];
/** Drop cache entries this long before the signed TTL ends. */
const EXPIRY_SKEW_MS = 60 * 60 * 1000; // 1h

const memory = new Map<string, CachedSignedUrls>();
let hydrated = false;

function canUseSessionStorage(): boolean {
  try {
    return typeof sessionStorage !== 'undefined';
  } catch {
    return false;
  }
}

function skewForTtlMs(ttlMs: number): number {
  return Math.min(EXPIRY_SKEW_MS, Math.floor(Math.max(ttlMs, 0) / 2));
}

function decodeJwtExpMs(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const pad =
      normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const json = JSON.parse(atob(normalized + pad)) as { exp?: unknown };
    return typeof json.exp === 'number' ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Read the JWT `exp` from a Supabase signed URL, if present. */
export function signedUrlExpiryMs(url: string): number | null {
  try {
    const token = new URL(url, 'https://local.invalid').searchParams.get(
      'token',
    );
    if (!token) return null;
    return decodeJwtExpMs(token);
  } catch {
    return null;
  }
}

function cacheExpiryForUrl(url: string, ttlSec: number): number {
  const ttlMs = Math.max(60, ttlSec) * 1000;
  let expiresAt = Date.now() + ttlMs - skewForTtlMs(ttlMs);
  const jwtExp = signedUrlExpiryMs(url);
  if (jwtExp != null) {
    const remaining = jwtExp - Date.now();
    expiresAt = Math.min(expiresAt, jwtExp - skewForTtlMs(remaining));
  }
  return expiresAt;
}

function liveUrlExpiry(
  url: string | undefined,
  recorded: number | undefined,
  fallback: number,
): number | undefined {
  if (!url) return undefined;
  let expiresAt = recorded ?? fallback;
  const jwtExp = signedUrlExpiryMs(url);
  if (jwtExp != null) {
    const remaining = jwtExp - Date.now();
    expiresAt = Math.min(expiresAt, jwtExp - skewForTtlMs(remaining));
  }
  return expiresAt;
}

function pruneEntry(
  entry: CachedSignedUrls,
  now: number,
): CachedSignedUrls | null {
  const fullExp = liveUrlExpiry(entry.full, entry.fullExpiresAt, entry.expiresAt);
  const thumbExp = liveUrlExpiry(
    entry.thumb,
    entry.thumbExpiresAt,
    entry.expiresAt,
  );
  const full =
    entry.full && fullExp != null && fullExp > now ? entry.full : undefined;
  const thumb =
    entry.thumb && thumbExp != null && thumbExp > now ? entry.thumb : undefined;
  if (!full && !thumb) return null;
  const expiresAt = Math.min(
    full && fullExp != null ? fullExp : Number.POSITIVE_INFINITY,
    thumb && thumbExp != null ? thumbExp : Number.POSITIVE_INFINITY,
  );
  return {
    full,
    thumb,
    expiresAt,
    fullExpiresAt: full ? fullExp : undefined,
    thumbExpiresAt: thumb ? thumbExp : undefined,
  };
}

function hydrateFromSession() {
  if (hydrated) return;
  hydrated = true;
  if (!canUseSessionStorage()) return;
  try {
    for (const key of LEGACY_STORAGE_KEYS) {
      sessionStorage.removeItem(key);
    }
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedSignedUrls>;
    const now = Date.now();
    for (const [path, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry.expiresAt !== 'number') continue;
      const pruned = pruneEntry(entry, now);
      if (!pruned) continue;
      memory.set(path, pruned);
    }
  } catch {
    // ignore corrupt cache
  }
}

function persistToSession() {
  if (!canUseSessionStorage()) return;
  try {
    const now = Date.now();
    const out: Record<string, CachedSignedUrls> = {};
    for (const [path, entry] of memory) {
      const pruned = pruneEntry(entry, now);
      if (!pruned) {
        memory.delete(path);
        continue;
      }
      memory.set(path, pruned);
      out[path] = pruned;
    }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    // quota / private mode — memory cache still works
  }
}

export function getCachedSignedUrls(path: string): CachedSignedUrls | null {
  hydrateFromSession();
  const entry = memory.get(path);
  if (!entry) return null;
  const pruned = pruneEntry(entry, Date.now());
  if (!pruned) {
    memory.delete(path);
    persistToSession();
    return null;
  }
  if (
    pruned.full !== entry.full ||
    pruned.thumb !== entry.thumb ||
    pruned.expiresAt !== entry.expiresAt
  ) {
    memory.set(path, pruned);
  }
  return pruned;
}

export function putCachedSignedUrls(
  path: string,
  patch: { full?: string; thumb?: string },
  ttlSec: number,
): void {
  hydrateFromSession();
  const prev = memory.get(path);
  const prunedPrev = prev ? pruneEntry(prev, Date.now()) : null;
  const full = patch.full ?? prunedPrev?.full;
  const thumb = patch.thumb ?? prunedPrev?.thumb;
  const fullExpiresAt = patch.full
    ? cacheExpiryForUrl(patch.full, ttlSec)
    : prunedPrev?.fullExpiresAt;
  const thumbExpiresAt = patch.thumb
    ? cacheExpiryForUrl(patch.thumb, ttlSec)
    : prunedPrev?.thumbExpiresAt;
  if (!full && !thumb) {
    memory.delete(path);
    persistToSession();
    return;
  }
  const expiresAt = Math.min(
    full && fullExpiresAt != null ? fullExpiresAt : Number.POSITIVE_INFINITY,
    thumb && thumbExpiresAt != null
      ? thumbExpiresAt
      : Number.POSITIVE_INFINITY,
  );
  memory.set(path, {
    full,
    thumb,
    expiresAt,
    fullExpiresAt,
    thumbExpiresAt,
  });
  persistToSession();
}

export function forgetCachedSignedUrl(path: string): void {
  hydrateFromSession();
  memory.delete(path);
  persistToSession();
}
