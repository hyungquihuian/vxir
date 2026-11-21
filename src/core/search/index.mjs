/**
 * Deterministic searchable index generation from normalized markdown articles.
 *
 * Produces a JSON document with normalized headings, tags, search tokens,
 * excerpt, and article metadata derived from manifest.json. Output is
 * byte-stable: keys are inserted in fixed order, collections are sorted, and
 * no wall-clock timestamps are emitted unless explicitly supplied.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { assertTyped, VxirReadError } from '../models/typed-errors.mjs';
import { loadIndexConfig, normalizeTitle } from '../schema/index.mjs';
import { readUtf8Json, writeJsonAtomic, normalizeUtf8Text } from '../../utils/io-utils/index.mjs';
import { isSafeRepoRelativePath, isSha256, isValidArticlePath } from '../../utils/path-utils/index.mjs';
import { normalizeSearchText } from './near-duplicate.mjs';

export const SEARCH_INDEX_SCHEMA_VERSION = '1.0.0';
export const SEARCH_INDEX_GENERATOR = 'scripts/build-search-index.mjs';

const HEADING_LINE = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const MARKDOWN_LINK = /\[([^\]]+)\]\([^)]*\)/g;
const MARKDOWN_EMPHASIS = /[*_`~]+/g;
const TAG_LINE = /^(?:标签|关键词|tags?)\s*[:：]\s*(.+)$/i;
const INLINE_TAG = /(?:^|[\s,，、;；])([#＃])([\p{L}\p{N}_-]{1,48})/gu;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const LATIN_RUN = /[A-Za-z0-9][A-Za-z0-9_+-]*/g;

/** Load and validate manifest.json from a repository root. */
export function loadManifest(root, manifestRelativePath = 'manifest.json') {
  const filePath = join(root, ...manifestRelativePath.split('/'));
  if (!existsSync(filePath)) {
    throw new VxirReadError(`Missing required file: ${filePath}`, 'MISSING_FILE', {
      context: { path: filePath },
    });
  }
  const manifest = readUtf8Json(filePath);
  assertTyped(manifest && typeof manifest === 'object' && !Array.isArray(manifest),
    'Manifest must be a JSON object', 'SCHEMA_VIOLATION', 'validate');
  assertTyped(Array.isArray(manifest.documents), 'Manifest documents must be an array',
    'SCHEMA_VIOLATION', 'validate');
  assertTyped(manifest.count === manifest.documents.length,
    `Manifest count ${manifest.count} does not match documents length ${manifest.documents.length}`,
    'COUNT_MISMATCH', 'validate');
  return manifest;
}

/** Strip fenced code blocks and inline markup to plain searchable text. */
export function stripMarkup(text, options = {}) {
  let lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  if (options.stripCodeFences !== false) {
    const cleaned = [];
    let inFence = false;
    for (const line of lines) {
      if (/^\s{0,3}(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (!inFence) cleaned.push(line);
    }
    lines = cleaned;
  }
  return lines
    .map((line) => line.replace(MARKDOWN_LINK, '$1').replace(MARKDOWN_EMPHASIS, ''))
    .join('\n');
}
