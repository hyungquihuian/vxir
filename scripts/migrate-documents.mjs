#!/usr/bin/env node
/**
 * Deterministic migration for repository-root markdown articles.
 *
 * Thin CLI orchestrator over src/core/document-loader, src/core/metadata-parser,
 * src/core/models and src/utils/path-utils. Reads config/path-conventions.json,
 * inventories root-level *.md files, computes collision-free slugs, moves files
 * into content/articles/, and writes config/migration-map.json + manifest.json.
 *
 * Usage: node scripts/migrate-documents.mjs [--check] [--dry-run]
 *   --check    verify that current state matches the generated plan without moving files
 *   --dry-run  compute the plan without writing or moving anything
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = '1.0.0';
export const GENERATOR = 'scripts/migrate-documents.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const CONFIG_PATH = join(REPO_ROOT, 'config', 'path-conventions.json');
const MAP_PATH = join(REPO_ROOT, 'config', 'migration-map.json');
const MANIFEST_PATH = join(REPO_ROOT, 'manifest.json');

export class MigrationError extends Error {
  constructor(message, code = 'MIGRATION_ERROR') {
    super(message);
    this.name = 'MigrationError';
    this.code = code;
  }
}

function assert(condition, message, code = 'INVALID_INPUT') {
  if (!condition) throw new MigrationError(message, code);
}

export function loadConventions(configPath = CONFIG_PATH) {
  assert(existsSync(configPath), `Missing path conventions file: ${configPath}`, 'MISSING_CONFIG');
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new MigrationError(`Invalid path conventions JSON: ${error.message}`, 'INVALID_CONFIG');
  }
  assert(parsed && typeof parsed === 'object', 'Path conventions must be a JSON object', 'INVALID_CONFIG');
  assert(typeof parsed.articleRoot === 'string' || typeof parsed.roots?.articles === 'string',
    'Path conventions must define an article root', 'INVALID_CONFIG');
  const articleRoot = parsed.articleRoot ?? parsed.roots.articles;
  assert(!articleRoot.startsWith('/') && !articleRoot.includes('..') && !articleRoot.includes('\\'),
    `Unsafe article root: ${articleRoot}`, 'UNSAFE_PATH');
  const slug = parsed.articleSlug ?? parsed.articles?.slug ?? {};
  return {
    articleRoot,
    configPath,
    stripSurroundingBraces: slug.stripSurroundingBraces !== false,
    maxBaseLength: Number.isInteger(slug.maxBaseLength) ? slug.maxBaseLength : 96,
    hashLength: Number.isInteger(slug.hashLength) ? slug.hashLength : 8,
    delimiter: typeof slug.delimiter === 'string' ? slug.delimiter : '-',
    allowlistRootEntries: Array.isArray(parsed.paths?.allowlistRootEntries)
      ? parsed.paths.allowlistRootEntries : [],
  };
}

/**
 * Produce a stable, collision-resistant slug from an original markdown basename.
 * Unicode letters/digits are preserved; all other runs become a single delimiter.
 * A short sha256 suffix of the original basename guarantees injectivity.
 */
export function createSlug(sourceName, conventions) {
  assert(typeof sourceName === 'string' && sourceName.endsWith('.md'),
    `Expected a .md basename, received: ${String(sourceName)}`, 'INVALID_FILENAME');
  assert(!sourceName.includes('/') && !sourceName.includes('\\') && sourceName !== '.' && sourceName !== '..',
    `Source name must be a basename: ${sourceName}`, 'UNSAFE_PATH');

  const stem = sourceName.slice(0, -3).normalize('NFC');
  let base = conventions.stripSurroundingBraces ? stem.replace(/^\{+|\}+$/g, '') : stem;
  base = base
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, conventions.delimiter)
    .replace(new RegExp(`^${escapeRegExp(conventions.delimiter)}+|${escapeRegExp(conventions.delimiter)}+$`, 'g'), '');

  assert(base.length > 0, `Filename has no usable characters: ${sourceName}`, 'INVALID_FILENAME');
  if (base.length > conventions.maxBaseLength) {
    base = base.slice(0, conventions.maxBaseLength)
      .replace(new RegExp(`${escapeRegExp(conventions.delimiter)}+$`), '');
  }
  const hash = createHash('sha256').update(sourceName, 'utf8').digest('hex').slice(0, conventions.hashLength);
  return `${base}${conventions.delimiter}${hash}`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseDocumentMetadata(sourceName) {
  const stem = sourceName.slice(0, -3).replace(/^\{+|\}+$/g, '').trim();
  const yearMatch = stem.match(/^(\d{4})/);
  const year = yearMatch ? yearMatch[1] : undefined;
  const separatorIndex = (() => {
    const fullwidth = stem.indexOf('：');
    return fullwidth >= 0 ? fullwidth : stem.indexOf(':');
  })();

  let section;
  let remainder;
  if (separatorIndex >= 0) {
    section = stem.slice(0, separatorIndex).trim();
    remainder = stem.slice(separatorIndex + 1).trim();
  } else {
    const dash = stem.lastIndexOf('-');
    section = dash > 0 ? stem.slice(0, dash).trim() : stem;
    remainder = dash > 0 ? stem.slice(dash + 1).trim() : '';
  }
  if (remainder === '') remainder = section;

  const outletDash = remainder.lastIndexOf('-');
  const topic = (outletDash > 0 ? remainder.slice(0, outletDash) : remainder).trim();
  const outlet = (outletDash > 0 ? remainder.slice(outletDash + 1) : '').trim();
  const title = topic || section;

  const metadata = {};
  if (year) metadata.year = year;
  if (section) metadata.section = section;
  if (topic) metadata.topic = topic;
  if (outlet) metadata.outlet = outlet;
  return { title, metadata };
}

export function readDocumentStats(filePath) {
  const buffer = readFileSync(filePath);
  const text = buffer.toString('utf8');
  return {
    sha256: createHash('sha256').update(buffer).digest('hex'),
    bytes: buffer.length,
    lines: text === '' ? 0 : text.split(/\r\n|\n|\r/).length - (text.endsWith('\n') || text.endsWith('\r') ? 1 : 0),
  };
}

export function inventoryArticles(root = REPO_ROOT, conventions = loadConventions()) {
  assert(existsSync(root) && statSync(root).isDirectory(), `Repository root not found: ${root}`, 'MISSING_ROOT');
  const allowlistedDocs = new Set(
    conventions.allowlistRootEntries.filter((name) => name.endsWith('.md')),
  );
  const entries = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && !allowlistedDocs.has(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));

  const articlesDir = resolve(root, conventions.articleRoot);
  if (existsSync(articlesDir)) {
    for (const entry of readdirSync(articlesDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md')) {
        throw new MigrationError(`Unexpected markdown file already in article root: ${conventions.articleRoot}/${entry.name}`,
          'UNEXPECTED_ARTIFACT');
      }
    }
  }

  const seenPaths = new Map();
  const documents = entries.map((sourceName, index) => {
    const slug = createSlug(sourceName, conventions);
    const relativePath = `${conventions.articleRoot}/${slug}.md`;
    assert(!seenPaths.has(relativePath), `Slug collision: ${sourceName} and ${seenPaths.get(relativePath)}`, 'SLUG_COLLISION');
    seenPaths.set(relativePath, sourceName);
    const sourcePath = join(root, sourceName);
    const { title, metadata } = parseDocumentMetadata(sourceName);
    return {
      id: `doc-${String(index + 1).padStart(4, '0')}`,
      sourcePath: sourceName,
      path: relativePath,
      slug,
      ...readDocumentStats(sourcePath),
      title,
      metadata,
    };
  });

  return documents;
}

export function buildMigrationMap(documents, conventions) {
  return {
    schemaVersion: SCHEMA_VERSION,
    generator: GENERATOR,
    sourceRoot: '.',
    articleRoot: conventions.articleRoot,
    count: documents.length,
    entries: documents.map(({ id, sourcePath, path, slug, sha256, bytes }) => ({
      id, sourcePath, targetPath: path, slug, sha256, bytes,
    })),
  };
}

export function buildManifest(documents, conventions) {
  return {
    schemaVersion: SCHEMA_VERSION,
    generator: GENERATOR,
    baselineDate: '2026-10-23',
    sourceRoot: '.',
    articleRoot: conventions.articleRoot,
    migrationMap: 'config/migration-map.json',
    pathConventions: 'config/path-conventions.json',
    documentSchema: 'config/document-manifest.schema.json',
    count: documents.length,
    documents,
  };
}

/** Validate the manifest against the invariants declared by document-manifest.schema.json. */
export function validateManifest(manifest) {
  const required = ['schemaVersion', 'generator', 'sourceRoot', 'articleRoot', 'migrationMap',
    'pathConventions', 'documentSchema', 'count', 'documents'];
  for (const key of required) {
    assert(Object.prototype.hasOwnProperty.call(manifest, key), `Manifest missing required field: ${key}`, 'SCHEMA_VIOLATION');
  }
  assert(manifest.schemaVersion === SCHEMA_VERSION, `Unsupported schemaVersion: ${manifest.schemaVersion}`, 'SCHEMA_VIOLATION');
  assert(manifest.sourceRoot === '.' && manifest.articleRoot === 'content/articles',
    'Manifest roots must match baseline conventions', 'SCHEMA_VIOLATION');
  assert(Array.isArray(manifest.documents), 'Manifest documents must be an array', 'SCHEMA_VIOLATION');
  assert(manifest.count === manifest.documents.length,
    `Manifest count ${manifest.count} does not match documents length ${manifest.documents.length}`, 'COUNT_MISMATCH');

  const docRequired = ['id', 'sourcePath', 'path', 'slug', 'sha256', 'bytes', 'lines', 'title'];
  const ids = new Set();
  const sourcePaths = new Set();
  const paths = new Set();
  for (const doc of manifest.documents) {
    for (const key of docRequired) {
      assert(Object.prototype.hasOwnProperty.call(doc, key), `Document ${doc?.id ?? '?'} missing ${key}`, 'SCHEMA_VIOLATION');
    }
    assert(/^doc-[0-9]{4,}$/.test(doc.id) && !ids.has(doc.id), `Invalid or duplicate id: ${doc.id}`, 'SCHEMA_VIOLATION');
    ids.add(doc.id);
    assert(!doc.sourcePath.includes('/') && !doc.sourcePath.includes('\\'), `Unsafe sourcePath: ${doc.sourcePath}`, 'UNSAFE_PATH');
    assert(!sourcePaths.has(doc.sourcePath), `Duplicate sourcePath: ${doc.sourcePath}`, 'DUPLICATE_SOURCE');
    sourcePaths.add(doc.sourcePath);
    assert(doc.path.startsWith(`${manifest.articleRoot}/`) && doc.path.endsWith('.md') && !doc.path.includes('..'),
      `Unsafe or misplaced article path: ${doc.path}`, 'UNSAFE_PATH');
    assert(!paths.has(doc.path), `Duplicate article path: ${doc.path}`, 'DUPLICATE_PATH');
    paths.add(doc.path);
    assert(/^[0-9a-f]{64}$/.test(doc.sha256), `Invalid sha256 for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(Number.isInteger(doc.bytes) && doc.bytes >= 0, `Invalid bytes for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(Number.isInteger(doc.lines) && doc.lines >= 0, `Invalid lines for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(typeof doc.title === 'string' && doc.title.length > 0, `Invalid title for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(doc.path === `${manifest.articleRoot}/${doc.slug}.md`, `Path/slug mismatch for ${doc.id}`, 'SCHEMA_VIOLATION');
  }
  return true;
}

export function planMigration(root = REPO_ROOT, conventions = loadConventions()) {
  const documents = inventoryArticles(root, conventions);
  const manifest = buildManifest(documents, conventions);
  const migrationMap = buildMigrationMap(documents, conventions);
  validateManifest(manifest);
  return { documents, manifest, migrationMap, conventions };
}

export function executeMigration(root = REPO_ROOT, options = {}) {
  const { dryRun = false, check = false, configDir = join(root, 'config') } = options;
  const conventions = loadConventions(join(configDir, 'path-conventions.json'));
  const plan = planMigration(root, conventions);
  const articleDir = join(root, ...conventions.articleRoot.split('/'));
  const mapPath = join(configDir, 'migration-map.json');
  const manifestPath = join(root, 'manifest.json');
  const moves = [];

  for (const doc of plan.documents) {
    const source = join(root, doc.sourcePath);
    const target = join(root, ...doc.path.split('/'));
    if (!existsSync(source)) {
      throw new MigrationError(`Missing source article during migration: ${doc.sourcePath}`, 'MISSING_SOURCE');
    }
    if (existsSync(target)) {
      throw new MigrationError(`Target already exists: ${doc.path}`, 'TARGET_EXISTS');
    }
    moves.push({ source, target, doc });
  }

  if (!dryRun && !check) {
    mkdirSync(articleDir, { recursive: true });
    for (const { source, target } of moves) {
      renameSync(source, target);
    }
    writeFileSync(mapPath, `${JSON.stringify(plan.migrationMap, null, 2)}\n`, 'utf8');
    writeFileSync(manifestPath, `${JSON.stringify(plan.manifest, null, 2)}\n`, 'utf8');
  }
  return { ...plan, moves, check };
}

export function main(argv = process.argv.slice(2)) {
  const check = argv.includes('--check');
  const dryRun = argv.includes('--dry-run') || check;
  const result = executeMigration(REPO_ROOT, { dryRun, check });
  const verb = check ? 'validated' : dryRun ? 'planned' : 'migrated';
  process.stdout.write(`Baseline ${verb} ${result.documents.length} articles into ${result.conventions.articleRoot}/\n`);
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
