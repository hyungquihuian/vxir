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
  const segments = normalized.split(POSIX_SEPARATOR);
  for (const segment of segments) {
    assert(segment !== '..' && segment !== '.', `Parent or current directory traversal is forbidden: ${input}`, 'UNSAFE_PATH');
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
