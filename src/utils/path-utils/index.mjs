/**
 * Path normalization, repository-relative safety checks, and deterministic slugs.
 *
 * All paths handled here are POSIX-style repository-relative strings. Filesystem
 * paths derived from them are always joined segment-by-segment after validation.
 */

import { createHash } from 'node:crypto';
import { assert } from '../../core/models/errors.mjs';

export const POSIX_SEPARATOR = '/';
const HEX_SHA256 = /^[0-9a-f]{64}$/;
const SAFE_PATH_SEGMENT = /^[A-Za-z0-9\-_\p{L}\p{N}]+$/u;

/** Escape a literal string for use inside a regular expression. */
export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Normalize Windows separators and redundant slashes to a POSIX relative path. */
export function normalizeRepoRelativePath(input) {
  assert(typeof input === 'string', `Expected a path string, received: ${String(input)}`, 'INVALID_PATH');
  const trimmed = input.trim();
  assert(trimmed.length > 0, 'Path must not be empty', 'INVALID_PATH');
  assert(!trimmed.startsWith('/') && !trimmed.startsWith('\\') && !/^[A-Za-z]:/.test(trimmed),
    `Absolute paths are forbidden: ${input}`, 'UNSAFE_PATH');

  const normalized = trimmed.replace(/\\/g, POSIX_SEPARATOR).replace(/\/{2,}/g, POSIX_SEPARATOR);
  const segments = normalized.split(POSIX_SEPARATOR).filter((segment) => segment !== '.');
  for (const segment of segments) {
    assert(segment !== '..', `Parent or current directory traversal is forbidden: ${input}`, 'UNSAFE_PATH');
  }
  return segments.join(POSIX_SEPARATOR);
}

/** Check that a value is a safe, repository-relative path or path prefix. */
export function isSafeRepoRelativePath(input) {
  try {
    normalizeRepoRelativePath(input);
    return true;
  } catch {
    return false;
  }
}

/** Join POSIX segments under a validated repository-relative root. */
export function joinRepoRelativePath(root, ...segments) {
  const safeRoot = normalizeRepoRelativePath(root).replace(/\/$/, '');
  const safeSegments = segments.map((segment) => normalizeRepoRelativePath(segment));
  return [safeRoot, ...safeSegments].join(POSIX_SEPARATOR);
}

/** Validate a bare filename with no directory components. */
export function assertBasename(name, extension = '.md') {
  assert(typeof name === 'string' && name.endsWith(extension),
    `Expected a ${extension} basename, received: ${String(name)}`, 'INVALID_FILENAME');
  assert(!name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..',
    `Source name must be a basename: ${name}`, 'UNSAFE_PATH');
  const stem = name.slice(0, -extension.length);
  assert(stem.length > 0, `Filename has no stem: ${name}`, 'INVALID_FILENAME');
  return stem;
}

/** Check that a path stays within an allowed repository-relative directory root. */
export function isWithinRoot(path, root) {
  const normalizedRoot = normalizeRepoRelativePath(root).replace(/\/$/, '');
  let normalizedPath;
  try {
    normalizedPath = normalizeRepoRelativePath(path);
  } catch {
    return false;
  }
  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}${POSIX_SEPARATOR}`);
}

/** Strip braces surrounding a filename stem when configured to do so. */
export function stripSurroundingBraces(stem) {
  return stem.replace(/^\{+|\}+$/g, '');
}

/**
 * Produce a stable, collision-resistant slug from an original markdown basename.
 * Unicode letters/digits are preserved; all other runs become a single delimiter.
 * A short sha256 suffix of the original basename guarantees injectivity.
 *
 * @param {string} sourceName
 * @param {{ stripSurroundingBraces: boolean, maxBaseLength: number, hashLength: number, delimiter: string }} conventions
 * @returns {string}
 */
export function createSlug(sourceName, conventions) {
  assertBasename(sourceName);
  assert(conventions && typeof conventions === 'object', 'Slug conventions must be an object', 'INVALID_CONFIG');
  const {
    stripSurroundingBraces: stripBraces = true,
    maxBaseLength = 96,
    hashLength = 8,
    delimiter = '-',
  } = conventions;
  assert(Number.isInteger(maxBaseLength) && maxBaseLength > 0, `Invalid maxBaseLength: ${maxBaseLength}`, 'INVALID_CONFIG');
  assert(Number.isInteger(hashLength) && hashLength > 0 && hashLength <= 64, `Invalid hashLength: ${hashLength}`, 'INVALID_CONFIG');
  assert(typeof delimiter === 'string' && delimiter.length > 0 && !/[\/\\\s]/.test(delimiter),
    `Invalid slug delimiter: ${delimiter}`, 'INVALID_CONFIG');

  const stem = sourceName.slice(0, -3).normalize('NFC');
  let base = stripBraces ? stripSurroundingBraces(stem) : stem;
  base = base
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, delimiter)
    .replace(new RegExp(`^${escapeRegExp(delimiter)}+|${escapeRegExp(delimiter)}+$`, 'g'), '');

  assert(base.length > 0, `Filename has no usable characters: ${sourceName}`, 'INVALID_FILENAME');
  if (base.length > maxBaseLength) {
    base = base.slice(0, maxBaseLength)
      .replace(new RegExp(`${escapeRegExp(delimiter)}+$`), '');
  }
  const hash = createHash('sha256').update(sourceName, 'utf8').digest('hex').slice(0, hashLength);
  return `${base}${delimiter}${hash}`;
}

/** Validate the canonical article path pattern declared by the manifest schema. */
export function isValidArticlePath(path, articleRoot = 'content/articles') {
  if (!isSafeRepoRelativePath(path) || !isWithinRoot(path, articleRoot)) return false;
  const relative = path.slice(articleRoot.length + 1);
  if (!relative.endsWith('.md')) return false;
  return SAFE_PATH_SEGMENT.test(relative.slice(0, -3));
}

/** Validate a lowercase 64-character sha256 digest. */
export function isSha256(value) {
  return typeof value === 'string' && HEX_SHA256.test(value);
}
