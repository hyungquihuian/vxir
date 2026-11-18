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

