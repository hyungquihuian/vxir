/**
 * UTF-8 normalization and atomic filesystem IO helpers.
 *
 * Output files are written into a temporary sibling file, flushed via fsync,
 * and renamed over the target so a crash or serialization failure never leaves
 * a partially written manifest or index behind.
 */

import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { VxirParseError, VxirReadError, VxirWriteError, assertTyped } from '../../core/models/typed-errors.mjs';
import { isSafeRepoRelativePath } from '../path-utils/index.mjs';

export const UTF8_BOM = '\uFEFF';

/** Decode a Buffer as strict UTF-8, rejecting malformed byte sequences and BOM markers. */
export function decodeUtf8(buffer, options = {}) {
  const { allowBom = true, label = 'document' } = options;
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) {
    throw new VxirReadError(`Expected a Buffer or Uint8Array for ${label}`, 'INVALID_UTF8_INPUT', {
      context: { label },
    });
  }
  const view = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(view);
  } catch (error) {
    throw new VxirReadError(`Invalid UTF-8 bytes in ${label}: ${error.message}`, 'INVALID_UTF8', {
      context: { label },
      cause: error,
    });
  }
  if (!allowBom && text.startsWith(UTF8_BOM)) {
    throw new VxirReadError(`UTF-8 BOM is not allowed in ${label}`, 'UTF8_BOM', {
      context: { label },
    });
  }
  return stripUtf8Bom(text);
}

/** Remove a leading UTF-8 BOM and normalize line endings and Unicode form to NFC. */
export function normalizeUtf8Text(text, options = {}) {
  const { unicodeForm = 'NFC', eol = '\n', trim = false } = options;
  assertTyped(typeof text === 'string', 'Expected a UTF-8 text string', 'INVALID_UTF8_INPUT', 'read');
  assertTyped(['NFC', 'NFD', 'NFKC', 'NFKD'].includes(unicodeForm),
    `Unsupported Unicode normalization form: ${unicodeForm}`, 'INVALID_CONFIG', 'config');
  let normalized = stripUtf8Bom(text).replace(/\r\n?/g, eol).normalize(unicodeForm);
  if (trim) normalized = normalized.trim();
  return normalized;
}

/** Strip a leading BOM from a decoded string. */
export function stripUtf8Bom(text) {
  return typeof text === 'string' && text.startsWith(UTF8_BOM) ? text.slice(1) : text;
}

/** Read a file strictly as UTF-8 with consistent typed read errors. */
