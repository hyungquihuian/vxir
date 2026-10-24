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
