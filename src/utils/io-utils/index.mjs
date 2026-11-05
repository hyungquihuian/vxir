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
export function readUtf8File(filePath, options = {}) {
  if (!existsSync(filePath)) {
    throw new VxirReadError(`Missing required file: ${filePath}`, 'MISSING_FILE', {
      context: { path: filePath },
    });
  }
  let buffer;
  try {
    buffer = readFileSync(filePath);
  } catch (error) {
    throw new VxirReadError(`Unable to read file ${filePath}: ${error.message}`, 'UNREADABLE_FILE', {
      context: { path: filePath },
      cause: error,
    });
  }
  return decodeUtf8(buffer, { ...options, label: options.label ?? filePath });
}

/** Read and parse a UTF-8 JSON file, returning typed read/parse errors. */
export function readUtf8Json(filePath, options = {}) {
  const text = readUtf8File(filePath, { allowBom: true, label: options.label ?? filePath });
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new VxirParseError(`Invalid JSON in ${filePath}: ${error.message}`, 'INVALID_JSON', {
      context: { path: filePath },
      cause: error,
    });
  }
}

/** Serialize JSON deterministically with a trailing newline. */
export function serializeJson(value) {
  assertTyped(value !== undefined, 'Cannot serialize undefined as JSON', 'INVALID_JSON', 'write');
  try {
    const json = JSON.stringify(value, null, 2);
    assertTyped(typeof json === 'string', 'JSON serialization produced no output', 'INVALID_JSON', 'write');
    return `${json}\n`;
  } catch (error) {
    throw new VxirWriteError(`Unable to serialize JSON: ${error.message}`, 'SERIALIZE_FAILED', {
      cause: error,
    });
  }
}

/** Generate a collision-resistant sibling temp path for an atomic write. */
export function createTempPath(filePath) {
  const token = randomBytes(6).toString('hex');
  return `${filePath}.${process.pid}.${token}.tmp`;
}

/**
 * Atomically write UTF-8 text to filePath via a sibling temp file + fsync + rename.
 * On any failure the temp file is removed and the original target is untouched.
 */
export function writeFileAtomic(filePath, content, options = {}) {
  const { encoding = 'utf8', mode = 0o666 } = options;
  assertTyped(typeof filePath === 'string' && filePath.length > 0,
    'Output path must be a non-empty string', 'INVALID_OUTPUT_PATH', 'write');
  assertTyped(typeof content === 'string' || Buffer.isBuffer(content),
    'Atomic write content must be a string or Buffer', 'INVALID_OUTPUT_CONTENT', 'write');
  const dir = dirname(filePath);
  const tempPath = createTempPath(filePath);
  let fd;
  try {
    mkdirSync(dir, { recursive: true });
    fd = openSync(tempPath, 'wx', mode);
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, encoding);
    let offset = 0;
    while (offset < buffer.length) {
      offset += writeSync(fd, buffer, offset, buffer.length - offset);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tempPath, filePath);
    return filePath;
  } catch (error) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore secondary close failure */ }
    }
    try { unlinkSync(tempPath); } catch { /* temp file may never have been created */ }
    throw new VxirWriteError(`Atomic write failed for ${filePath}: ${error.message}`,
      error?.code === 'EEXIST' ? 'TEMP_COLLISION' : 'ATOMIC_WRITE_FAILED', {
        context: { path: filePath, tempPath },
        cause: error instanceof Error ? error : undefined,
      });
  }
}

/** Atomically write a deterministic JSON document to a repository-relative or absolute path. */
export function writeJsonAtomic(filePath, value, options = {}) {
  const content = serializeJson(value);
  return writeFileAtomic(filePath, content, options);
}

/** Validate that a repository-relative output path stays inside the repository root. */
export function assertSafeOutputPath(root, repoRelativePath) {
  assertTyped(isSafeRepoRelativePath(repoRelativePath),
    `Unsafe repository output path: ${repoRelativePath}`, 'UNSAFE_PATH', 'write');
  return join(root, ...repoRelativePath.split('/'));
}

/** Remove a temporary artifact if present, ignoring missing files. */
export function cleanupTempFile(tempPath) {
  if (tempPath && existsSync(tempPath)) {
    try { rmSync(tempPath, { force: true }); } catch { /* best-effort cleanup */ }
  }
}
