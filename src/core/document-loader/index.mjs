/**
 * Document discovery, content stats, and shared configuration loading.
 *
 * Owns all filesystem access related to finding markdown source documents and
 * computing their canonical stats; scripts consume these pure-ish helpers
 * instead of duplicating directory traversal or hashing logic.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, MigrationError } from '../models/errors.mjs';
import { parseDocumentMetadata } from '../metadata-parser/index.mjs';
import {
  createSlug,
  isSafeRepoRelativePath,
  isWithinRoot,
  isValidArticlePath,
  joinRepoRelativePath,
} from '../../utils/path-utils/index.mjs';

export const SCHEMA_VERSION = '1.0.0';
export const GENERATOR = 'scripts/migrate-documents.mjs';
export const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..', '..');
export const DEFAULT_CONFIG_PATH = join(REPO_ROOT, 'config', 'path-conventions.json');
export const DEFAULT_MAP_PATH = join(REPO_ROOT, 'config', 'migration-map.json');
export const DEFAULT_MANIFEST_PATH = join(REPO_ROOT, 'manifest.json');

function readJsonFile(filePath, code = 'INVALID_CONFIG') {
  assert(existsSync(filePath), `Missing required file: ${filePath}`, 'MISSING_CONFIG');
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new MigrationError(`Invalid JSON in ${filePath}: ${error.message}`, code, error);
  }
}

/**
 * Load and validate config/path-conventions.json, normalizing legacy and current key names.
 */
export function loadConventions(configPath = DEFAULT_CONFIG_PATH) {
  const parsed = readJsonFile(configPath);
  assert(parsed && typeof parsed === 'object' && !Array.isArray(parsed),
    'Path conventions must be a JSON object', 'INVALID_CONFIG');
  const articleRoot = parsed.articleRoot ?? parsed.roots?.articles;
  assert(typeof articleRoot === 'string', 'Path conventions must define an article root', 'INVALID_CONFIG');
  assert(isSafeRepoRelativePath(articleRoot) && isWithinRoot(articleRoot, 'content'),
    `Unsafe article root: ${articleRoot}`, 'UNSAFE_PATH');
  const slug = parsed.articleSlug ?? parsed.articles?.slug ?? {};
  const maxBaseLength = Number.isInteger(slug.maxBaseLength) ? slug.maxBaseLength : 96;
  const hashLength = Number.isInteger(slug.hashLength) ? slug.hashLength : 8;
  assert(maxBaseLength > 0 && hashLength > 0 && hashLength <= 64, 'Invalid slug settings', 'INVALID_CONFIG');
  return {
    articleRoot: articleRoot.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/$/, ''),
    configPath,
    stripSurroundingBraces: slug.stripSurroundingBraces !== false,
    maxBaseLength,
    hashLength,
    delimiter: typeof slug.delimiter === 'string' ? slug.delimiter : '-',
    allowlistRootEntries: Array.isArray(parsed.paths?.allowlistRootEntries)
      ? parsed.paths.allowlistRootEntries : [],
  };
}

/** Load any JSON config file with consistent error codes. */
export function loadJson(filePath) {
  if (!existsSync(filePath)) throw new MigrationError(`Missing required file: ${filePath}`, 'MISSING_FILE');
  return readJsonFile(filePath, 'INVALID_JSON');
}

/** Compute sha256, byte length, and line count for a markdown file. */
export function readDocumentStats(filePath) {
  assert(existsSync(filePath), `Missing document file: ${filePath}`, 'MISSING_FILE');
  const buffer = readFileSync(filePath);
  const text = buffer.toString('utf8');
  const trailingNewline = text.endsWith('\n') || text.endsWith('\r');
  return {
    sha256: createHash('sha256').update(buffer).digest('hex'),
    bytes: buffer.length,
    lines: text === '' ? 0 : text.split(/\r\n|\n|\r/).length - (trailingNewline ? 1 : 0),
  };
}

/** List root-level markdown basenames that are not allowlisted docs. */
export function discoverSourceBasenames(root = REPO_ROOT, conventions = loadConventions()) {
  assert(existsSync(root) && statSync(root).isDirectory(), `Repository root not found: ${root}`, 'MISSING_ROOT');
  const allowlistedDocs = new Set(
    conventions.allowlistRootEntries.filter((name) => typeof name === 'string' && name.endsWith('.md')),
  );
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && !allowlistedDocs.has(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/** Reject pre-existing markdown artifacts in the target article root. */
export function assertArticleRootClean(root, conventions) {
  const articleRoot = conventions.articleRoot;
  const articlesDir = join(root, ...articleRoot.split('/'));
  if (!existsSync(articlesDir)) return;
  assert(statSync(articlesDir).isDirectory(), `Article root is not a directory: ${articleRoot}`, 'UNSAFE_PATH');
  for (const entry of readdirSync(articlesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      throw new MigrationError(
        `Unexpected markdown file already in article root: ${joinRepoRelativePath(articleRoot, entry.name)}`,
        'UNEXPECTED_ARTIFACT',
      );
    }
  }
}

/**
 * Inventory root-level markdown sources into canonical DocumentRecord objects.
 * Sorted deterministically with sequential doc-NNNN ids and collision checks.
 */
export function inventoryArticles(root = REPO_ROOT, conventions = loadConventions()) {
  const entries = discoverSourceBasenames(root, conventions);
  assertArticleRootClean(root, conventions);

  const seenPaths = new Map();
  const seenSlugs = new Map();
  return entries.map((sourceName, index) => {
    const slug = createSlug(sourceName, conventions);
    const relativePath = joinRepoRelativePath(conventions.articleRoot, `${slug}.md`);
    assert(isValidArticlePath(relativePath, conventions.articleRoot),
      `Generated invalid article path: ${relativePath}`, 'UNSAFE_PATH');
    assert(!seenPaths.has(relativePath), `Slug collision: ${sourceName} and ${seenPaths.get(relativePath)}`, 'SLUG_COLLISION');
    assert(!seenSlugs.has(slug), `Duplicate slug: ${slug}`, 'SLUG_COLLISION');
    seenPaths.set(relativePath, sourceName);
    seenSlugs.set(slug, sourceName);

    const { title, metadata } = parseDocumentMetadata(sourceName, {
      stripSurroundingBraces: conventions.stripSurroundingBraces,
    });
    return {
      id: `doc-${String(index + 1).padStart(4, '0')}`,
      sourcePath: sourceName,
      path: relativePath,
      slug,
      ...readDocumentStats(join(root, sourceName)),
      title,
      metadata,
    };
  });
}

/** Resolve a repository-relative article path to an OS filesystem path safely. */
export function resolveRepoPath(root, repoRelativePath) {
  assert(isSafeRepoRelativePath(repoRelativePath), `Unsafe repository path: ${repoRelativePath}`, 'UNSAFE_PATH');
  return join(root, ...repoRelativePath.split('/'));
}
