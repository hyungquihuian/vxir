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

/** Extract normalized markdown headings with their original level and text. */
export function extractHeadings(text, options = {}) {
  const maxHeadings = options.maxHeadings ?? 64;
  const maxHeadingLength = options.maxHeadingLength ?? 160;
  const headings = [];
  const plain = stripMarkup(text, options);
  for (const line of plain.split('\n')) {
    const match = line.match(HEADING_LINE);
    if (!match) continue;
    const raw = match[2].replace(MARKDOWN_LINK, '$1').trim();
    const headingText = raw.slice(0, maxHeadingLength);
    headings.push({
      level: match[1].length,
      text: headingText,
      normalized: normalizeSearchText(headingText, options.normalization),
    });
    if (headings.length >= maxHeadings) break;
  }
  return headings;
}

/** Collect unique normalized tags from tag lines, inline #tags, and metadata. */
export function extractTags(text, metadata = {}, options = {}) {
  const maxTags = options.maxTags ?? 32;
  const maxTagLength = options.maxTagLength ?? 48;
  const normalizeOptions = options.normalization;
  const found = new Set();
  const add = (value) => {
    const normalized = normalizeSearchText(value, normalizeOptions);
    if (normalized.length > 0 && normalized.length <= maxTagLength) found.add(normalized);
  };

  for (const key of ['section', 'topic', 'outlet']) {
    if (typeof metadata[key] === 'string') add(metadata[key]);
  }
  for (const line of stripMarkup(text, options).split('\n')) {
    const tagLine = line.match(TAG_LINE);
    if (tagLine) {
      for (const piece of tagLine[1].split(/[,，、;；|]/)) add(piece);
    }
    for (const match of line.matchAll(INLINE_TAG)) add(match[2]);
  }
  return [...found].sort((a, b) => a.localeCompare(b, 'en')).slice(0, maxTags);
}

/** Generate deterministic lowercase tokens from CJK bigrams and latin words. */
export function extractTokens(text, options = {}) {
  const maxTokens = options.maxTokens ?? 256;
  const maxTokenLength = options.maxTokenLength ?? 48;
  const minTokenLength = options.minTokenLength ?? 2;
  const ngramSize = options.cjkNgramSize ?? 2;
  const normalizeOptions = options.normalization;
  const tokens = new Set();
  const add = (value) => {
    const normalized = normalizeSearchText(value, normalizeOptions);
    if (normalized.length >= minTokenLength && normalized.length <= maxTokenLength) tokens.add(normalized);
  };

  const plain = stripMarkup(text, options);
  for (const match of plain.matchAll(LATIN_RUN)) add(match[0]);
  for (const run of plain.matchAll(CJK_RUN)) {
    const chars = [...run[0]];
    if (chars.length < ngramSize) {
      if (chars.length >= minTokenLength) add(chars.join(''));
      continue;
    }
    for (let i = 0; i <= chars.length - ngramSize; i += 1) {
      add(chars.slice(i, i + ngramSize).join(''));
    }
  }
  return [...tokens].sort((a, b) => a.localeCompare(b, 'en')).slice(0, maxTokens);
}

/** Build a short plain-text excerpt from the article body. */
export function extractExcerpt(text, options = {}) {
  const maxLength = options.excerptLength ?? 240;
  const plain = stripMarkup(text, options)
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= maxLength ? plain : `${plain.slice(0, maxLength).trimEnd()}…`;
}

/**
 * Build the searchable entry for one article.
 * `fingerprint` supplies canonical sha256/bytes/lines/mtimeMs/text from the cache layer.
 */
export function buildSearchDocument(record, text, options = {}) {
  assertTyped(record && typeof record === 'object', 'Search document requires a manifest record',
    'INVALID_INPUT', 'validate');
  assertTyped(typeof record.path === 'string' && isSafeRepoRelativePath(record.path),
    `Unsafe article path: ${record.path}`, 'UNSAFE_PATH', 'validate');
  assertTyped(isValidArticlePath(record.path, options.articleRoot ?? 'content/articles'),
    `Misplaced article path: ${record.path}`, 'UNSAFE_PATH', 'validate');
  assertTyped(isSha256(record.sha256), `Invalid sha256 for ${record.id}`, 'SCHEMA_VIOLATION', 'validate');

  const search = options.search ?? {};
  const normalizedText = normalizeUtf8Text(String(text ?? ''), { unicodeForm: 'NFC' });
  const title = String(record.title ?? '').trim();
  const normalizedTitle = normalizeSearchText(title, options.normalization);
  const headings = extractHeadings(normalizedText, { ...search, normalization: options.normalization });
  const tags = extractTags(normalizedText, record.metadata ?? {}, { ...search, normalization: options.normalization });
  const tokens = extractTokens(`${title}\n${normalizedTitle}\n${normalizedText}`, {
    ...search,
    normalization: options.normalization,
  });
  const excerpt = extractExcerpt(normalizedText, { ...search, normalization: options.normalization });

  const document = {
    id: record.id,
    path: record.path,
    slug: record.slug,
    sha256: record.sha256,
    bytes: record.bytes,
    lines: record.lines,
    title,
    normalizedTitle,
    headings,
    tags,
    tokens,
    excerpt,
  };
  if (typeof record.sourcePath === 'string' && record.sourcePath.length > 0) {
    document.sourcePath = record.sourcePath;
  }
  if (typeof record.mtimeMs === 'number' && Number.isFinite(record.mtimeMs)) {
    document.mtimeMs = record.mtimeMs;
  }
  const metadata = record.metadata && typeof record.metadata === 'object' ? record.metadata : {};
  const cleanMetadata = {};
  for (const key of ['year', 'section', 'topic', 'outlet']) {
    if (typeof metadata[key] === 'string' && metadata[key].trim()) {
      cleanMetadata[key] = metadata[key].trim();
    }
  }
  if (Object.keys(cleanMetadata).length > 0) document.metadata = cleanMetadata;
  return document;
}

/** Build a complete deterministic search index from manifest records and a text resolver. */
export function buildSearchIndex(records, resolveText, options = {}) {
  assertTyped(Array.isArray(records), 'Records must be an array', 'INVALID_INPUT', 'validate');
  assertTyped(typeof resolveText === 'function', 'A text resolver function is required',
    'INVALID_INPUT', 'validate');
  const config = options.config ?? loadIndexConfig();
  const buildOptions = {
    ...config.search,
    normalization: config.normalization,
    articleRoot: options.articleRoot ?? 'content/articles',
  };
  const documents = records.map((record) => buildSearchDocument(
    { ...record, mtimeMs: options.mtimeMsByPath?.[record.path] },
    resolveText(record),
    buildOptions,
  ));
  return assembleSearchIndex(documents, { config, ...options });
}

/** Assemble the final index envelope, stats and near-duplicate groups from entries. */
export function assembleSearchIndex(documents, options = {}) {
  assertTyped(Array.isArray(documents), 'Documents must be an array', 'INVALID_INPUT', 'validate');
  const config = options.config ?? loadIndexConfig();
  const search = config.search ?? {};
  const ordered = [...documents].sort((a, b) => a.path.localeCompare(b.path, 'en'));

  const nearDups = config.nearDuplicate?.enabled === false
    ? { groups: [], assignments: new Map(), comparedPairs: 0 }
    : detectNearDuplicateTitles(ordered, { config });
  const finalDocuments = ordered.map((entry, index) => {
    const normalizedTitle = normalizeSearchText(entry.title ?? '', config.normalization);
    const duplicateOf = nearDups.assignments.get(index);
    const doc = { ...entry, normalizedTitle };
    if (!duplicateOf) delete doc.nearDuplicateOf;
    else if (duplicateOf !== entry.path) doc.nearDuplicateOf = duplicateOf;
    return doc;
  });

  const stats = {
    documentCount: finalDocuments.length,
    headingCount: finalDocuments.reduce((sum, doc) => sum + (doc.headings?.length ?? 0), 0),
    tagCount: finalDocuments.reduce((sum, doc) => sum + (doc.tags?.length ?? 0), 0),
    tokenCount: finalDocuments.reduce((sum, doc) => sum + (doc.tokens?.length ?? 0), 0),
    nearDuplicateGroups: nearDups.groups.length,
  };
  const index = {
    schemaVersion: SEARCH_INDEX_SCHEMA_VERSION,
    generator: SEARCH_INDEX_GENERATOR,
    sourceRoot: '.',
    articleRoot: options.articleRoot ?? 'content/articles',
  };
  if (options.builtAt !== undefined) index.builtAt = String(options.builtAt);
  if (options.incremental !== undefined) index.incremental = Boolean(options.incremental);
  if (options.cache) {
    index.cache = {
      version: options.cache.version,
      hashAlgorithm: options.cache.hashAlgorithm,
      mtimeToleranceMs: options.cache.mtimeToleranceMs,
    };
  }
  if (options.stats !== false) index.stats = stats;
  if (nearDups.groups.length > 0 || options.includeNearDuplicates) {
    index.nearDuplicates = nearDups.groups;
  }
  index.count = finalDocuments.length;
  index.documents = finalDocuments;
  return index;
}

/** Validate the structure of a generated search index against its contract. */
export function validateSearchIndex(index, options = {}) {
  const articleRoot = options.articleRoot ?? 'content/articles';
  assertTyped(index && typeof index === 'object' && !Array.isArray(index),
    'Search index must be an object', 'SCHEMA_VIOLATION', 'validate');
  assertTyped(index.schemaVersion === SEARCH_INDEX_SCHEMA_VERSION,
    `Unsupported search index schemaVersion: ${index.schemaVersion}`, 'SCHEMA_VIOLATION', 'validate');
  assertTyped(index.sourceRoot === '.' && index.articleRoot === articleRoot,
    'Search index roots must match conventions', 'SCHEMA_VIOLATION', 'validate');
  assertTyped(Array.isArray(index.documents) && index.count === index.documents.length,
    'Search index count mismatch', 'COUNT_MISMATCH', 'validate');
  const ids = new Set();
  const paths = new Set();
  for (const doc of index.documents) {
    assertTyped(doc && typeof doc === 'object', 'Index document must be an object',
      'SCHEMA_VIOLATION', 'validate');
    assertTyped(typeof doc.id === 'string' && /^doc-[0-9]{4,}$/.test(doc.id) && !ids.has(doc.id),
      `Invalid or duplicate id: ${doc.id}`, 'SCHEMA_VIOLATION', 'validate');
    ids.add(doc.id);
    assertTyped(isValidArticlePath(doc.path, articleRoot) && !paths.has(doc.path),
      `Invalid or duplicate path: ${doc.path}`, 'UNSAFE_PATH', 'validate');
    paths.add(doc.path);
    assertTyped(isSha256(doc.sha256), `Invalid sha256 for ${doc.id}`, 'SCHEMA_VIOLATION', 'validate');
    assertTyped(typeof doc.title === 'string' && doc.title.length > 0 && typeof doc.normalizedTitle === 'string',
      `Invalid title for ${doc.id}`, 'SCHEMA_VIOLATION', 'validate');
    assertTyped(Array.isArray(doc.headings) && Array.isArray(doc.tags) && Array.isArray(doc.tokens)
      && typeof doc.excerpt === 'string', `Missing search fields for ${doc.id}`,
    'SCHEMA_VIOLATION', 'validate');
  }
  return true;
}

/** Persist a validated search index atomically to a repository-relative path. */
export function writeSearchIndex(root, index, repoRelativePath = 'config/search-index.json') {
  assertTyped(isSafeRepoRelativePath(repoRelativePath),
    `Unsafe repository output path: ${repoRelativePath}`, 'UNSAFE_PATH', 'write');
  validateSearchIndex(index);
  return writeJsonAtomic(join(root, ...repoRelativePath.split('/')), index);
}

/** Discover canonical article paths currently present in the article root. */
export function discoverArticlePaths(root, articleRoot = 'content/articles') {
  const dir = join(root, ...articleRoot.split('/'));
  if (!existsSync(dir)) return [];
  assertTyped(statSync(dir).isDirectory(), `Article root is not a directory: ${articleRoot}`,
    'UNSAFE_PATH', 'validate');
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => `${articleRoot}/${entry.name}`)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

export { normalizeTitle };
