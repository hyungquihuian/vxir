/**
 * Content-hash cache with mtime verification for incremental index rebuilds.
 *
 * The cache stores the derived search entry alongside the normalized content
 * sha256, byte/line counts and file mtime. A cached entry is reused only when
 * the content hash matches; mtime drift with an identical hash marks the entry
 * for a cheap metadata refresh (no re-parsing). Corrupt or version-mismatched
 * cache files degrade to a full rebuild instead of aborting the CLI.
 */

import { statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { VxirParseError, VxirReadError, assertTyped } from '../models/typed-errors.mjs';
import { decodeUtf8, normalizeUtf8Text, readUtf8File, writeJsonAtomic } from '../../utils/io-utils/index.mjs';
import { isSha256 } from '../../utils/path-utils/index.mjs';

export const CACHE_VERSION = '1.0.0';
export const CACHE_HASH_ALGORITHM = 'sha256';
export const DEFAULT_MTIME_TOLERANCE_MS = 2;

/** Compute the canonical sha256 of normalized UTF-8 markdown text. */
export function hashContent(textOrBuffer, options = {}) {
  const unicodeForm = options.unicodeForm ?? 'NFC';
  let text;
  if (Buffer.isBuffer(textOrBuffer) || textOrBuffer instanceof Uint8Array) {
    text = decodeUtf8(textOrBuffer, { allowBom: false, label: options.label ?? 'document' });
  } else {
    assertTyped(typeof textOrBuffer === 'string', 'Expected text or Buffer for content hashing',
      'INVALID_UTF8_INPUT', 'read');
    text = textOrBuffer;
  }
  const normalized = normalizeUtf8Text(text, { unicodeForm });
  return createHash(CACHE_HASH_ALGORITHM).update(Buffer.from(normalized, 'utf8')).digest('hex');
}

/** Read a markdown file and compute its normalized fingerprint and mtime. */
export function readDocumentFingerprint(filePath, options = {}) {
  const buffer = readUtf8File(filePath, { allowBom: false, label: options.label ?? filePath });
  const text = normalizeUtf8Text(decodeUtf8(buffer, { allowBom: false, label: options.label ?? filePath }), {
    unicodeForm: options.unicodeForm ?? 'NFC',
  });
  const normalizedBuffer = Buffer.from(text, 'utf8');
  const trailingNewline = text.endsWith('\n') || text.endsWith('\r');
  let mtimeMs;
  try {
    mtimeMs = statSync(filePath).mtimeMs;
  } catch (error) {
    throw new VxirReadError(`Unable to stat ${filePath}: ${error.message}`, 'UNREADABLE_FILE', {
      context: { path: filePath },
      cause: error,
    });
  }
  return {
    sha256: createHash(CACHE_HASH_ALGORITHM).update(normalizedBuffer).digest('hex'),
    bytes: normalizedBuffer.length,
    lines: text === '' ? 0 : text.split(/\r\n|\n|\r/).length - (trailingNewline ? 1 : 0),
    mtimeMs,
    text,
  };
}

/** Create an empty cache structure for a given version. */
export function createCache(version = CACHE_VERSION) {
  return {
    version,
    hashAlgorithm: CACHE_HASH_ALGORITHM,
    entries: {},
  };
}

/**
 * Load a cache file, returning `{ cache, ok, reason }`.
 * Missing, malformed, or version-mismatched caches yield an empty cache with ok=false.
 */
export function loadCache(filePath, options = {}) {
  const expectedVersion = options.version ?? CACHE_VERSION;
  let parsed;
  try {
    parsed = readUtf8JsonOrThrow(filePath);
  } catch (error) {
    return { cache: createCache(expectedVersion), ok: false, reason: error.code ?? 'CACHE_READ_FAILED' };
  }
  return normalizeCache(parsed, expectedVersion);
}

function readUtf8JsonOrThrow(filePath) {
  const text = readUtf8File(filePath, { allowBom: true, label: filePath });
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new VxirParseError(`Invalid JSON in cache ${filePath}: ${error.message}`, 'INVALID_JSON', {
      context: { path: filePath },
      cause: error,
    });
  }
}

/** Validate the shape of a parsed cache and normalize it to a safe object map. */
export function normalizeCache(parsed, expectedVersion = CACHE_VERSION) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { cache: createCache(expectedVersion), ok: false, reason: 'CACHE_INVALID_SHAPE' };
  }
  if (parsed.version !== expectedVersion || parsed.hashAlgorithm !== CACHE_HASH_ALGORITHM) {
    return { cache: createCache(expectedVersion), ok: false, reason: 'CACHE_VERSION_MISMATCH' };
  }
  if (!parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
    return { cache: createCache(expectedVersion), ok: false, reason: 'CACHE_INVALID_ENTRIES' };
  }
  const entries = Object.create(null);
  for (const [key, value] of Object.entries(parsed.entries)) {
    if (!isValidCacheEntry(value)) {
      return { cache: createCache(expectedVersion), ok: false, reason: `CACHE_INVALID_ENTRY:${key}` };
    }
    entries[key] = value;
  }
  return { cache: { version: expectedVersion, hashAlgorithm: CACHE_HASH_ALGORITHM, entries }, ok: true, reason: null };
}

function isValidCacheEntry(entry) {
  return entry && typeof entry === 'object' && !Array.isArray(entry)
    && isSha256(entry.sha256)
    && Number.isInteger(entry.bytes) && entry.bytes >= 0
    && Number.isInteger(entry.lines) && entry.lines >= 0
    && typeof entry.mtimeMs === 'number' && Number.isFinite(entry.mtimeMs) && entry.mtimeMs >= 0
    && entry.document && typeof entry.document === 'object' && !Array.isArray(entry.document)
    && typeof entry.document.path === 'string';
}

/** Compare a cached entry with a live fingerprint, respecting mtime tolerance. */
export function isCacheEntryValid(entry, fingerprint, options = {}) {
  if (!isValidCacheEntry(entry)) return false;
  const tolerance = Number.isFinite(options.mtimeToleranceMs) ? Math.max(0, options.mtimeToleranceMs)
    : DEFAULT_MTIME_TOLERANCE_MS;
  if (entry.sha256 !== fingerprint.sha256) return false;
  if (entry.bytes !== fingerprint.bytes || entry.lines !== fingerprint.lines) return false;
  return Math.abs(entry.mtimeMs - fingerprint.mtimeMs) <= tolerance;
}

/** Build a cache entry from a fingerprint and its derived search document. */
export function createCacheEntry(fingerprint, document, options = {}) {
  assertTyped(document && typeof document === 'object', 'Cache requires a derived document',
    'INVALID_CACHE_ENTRY', 'write');
  assertTyped(typeof fingerprint?.sha256 === 'string' && isSha256(fingerprint.sha256),
    'Cache requires a sha256 fingerprint', 'INVALID_CACHE_ENTRY', 'write');
  const stored = options.includeMtime ? { ...document, mtimeMs: fingerprint.mtimeMs } : { ...document };
  return {
    sha256: fingerprint.sha256,
    bytes: fingerprint.bytes,
    lines: fingerprint.lines,
    mtimeMs: fingerprint.mtimeMs,
    document: stored,
  };
}

/**
 * Partition live documents into unchanged, refreshed (hash-equal, mtime drifted),
 * added, and changed groups. Cached keys absent from live input are reported as
 * removed so stale entries can be pruned.
 */
export function planIncrementalRebuild(fingerprints, cache, options = {}) {
  assertTyped(Array.isArray(fingerprints), 'Fingerprints must be an array', 'INVALID_INPUT', 'validate');
  const entries = cache?.entries ?? {};
  const tolerance = options.mtimeToleranceMs;
  const liveKeys = new Set();
  const result = {
    unchanged: [],
    refreshed: [],
    added: [],
    changed: [],
    removed: [],
    entries: Object.create(null),
  };

  for (const fingerprint of fingerprints) {
    assertTyped(fingerprint && typeof fingerprint.path === 'string', 'Fingerprint requires a path',
      'INVALID_INPUT', 'validate');
    assertTyped(isSha256(fingerprint.sha256), `Invalid sha256 fingerprint for ${fingerprint.path}`,
      'INVALID_INPUT', 'validate');
    liveKeys.add(fingerprint.path);
    const cached = entries[fingerprint.path];
    if (!cached) {
      result.added.push(fingerprint);
      continue;
    }
    const sameContent = cached.sha256 === fingerprint.sha256
      && cached.bytes === fingerprint.bytes
      && cached.lines === fingerprint.lines;
    if (!sameContent) {
      result.changed.push(fingerprint);
      continue;
    }
    result.entries[fingerprint.path] = cached.document;
    if (isCacheEntryValid(cached, fingerprint, { mtimeToleranceMs: tolerance })) {
      result.unchanged.push(fingerprint);
    } else {
      result.refreshed.push(fingerprint);
    }
  }

  for (const key of Object.keys(entries)) {
    if (!liveKeys.has(key)) result.removed.push(key);
  }
  result.removed.sort((a, b) => a.localeCompare(b, 'en'));
  return result;
}

/** Persist a cache atomically with deterministic key ordering. */
export function writeCache(filePath, cache) {
  const ordered = Object.keys(cache.entries ?? {}).sort((a, b) => a.localeCompare(b, 'en'));
  const entries = Object.create(null);
  for (const key of ordered) entries[key] = cache.entries[key];
  return writeJsonAtomic(filePath, {
    version: cache.version ?? CACHE_VERSION,
    hashAlgorithm: cache.hashAlgorithm ?? CACHE_HASH_ALGORITHM,
    entries,
  });
}

/** Resolve the default cache path relative to a repository root. */
export function resolveCachePath(root, repoRelativePath = 'config/index-cache.json') {
  return join(root, ...repoRelativePath.split('/'));
}
