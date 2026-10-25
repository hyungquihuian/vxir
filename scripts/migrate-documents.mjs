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

import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MigrationError, assert } from '../src/core/models/errors.mjs';
import {
  GENERATOR,
  REPO_ROOT,
  SCHEMA_VERSION,
  DEFAULT_CONFIG_PATH,
  DEFAULT_MAP_PATH,
  DEFAULT_MANIFEST_PATH,
  loadConventions,
  inventoryArticles,
  resolveRepoPath,
} from '../src/core/document-loader/index.mjs';
import { createSlug, isSha256, isValidArticlePath, normalizeRepoRelativePath } from '../src/utils/path-utils/index.mjs';
import { parseDocumentMetadata, normalizeDocumentMetadata } from '../src/core/metadata-parser/index.mjs';

export {
  MigrationError,
  REPO_ROOT,
  SCHEMA_VERSION,
  GENERATOR,
  loadConventions,
  createSlug,
  parseDocumentMetadata,
  normalizeDocumentMetadata,
  inventoryArticles,
};
export { loadJson, readDocumentStats, discoverSourceBasenames, assertArticleRootClean } from '../src/core/document-loader/index.mjs';

export function buildMigrationMap(documents, conventions) {
  assert(Array.isArray(documents), 'Documents must be an array', 'INVALID_INPUT');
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
  assert(Array.isArray(documents), 'Documents must be an array', 'INVALID_INPUT');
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
  assert(manifest && typeof manifest === 'object' && !Array.isArray(manifest),
    'Manifest must be a JSON object', 'SCHEMA_VIOLATION');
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
    assert(doc && typeof doc === 'object' && !Array.isArray(doc), 'Document entry must be an object', 'SCHEMA_VIOLATION');
    for (const key of docRequired) {
      assert(Object.prototype.hasOwnProperty.call(doc, key), `Document ${doc?.id ?? '?'} missing ${key}`, 'SCHEMA_VIOLATION');
    }
    assert(typeof doc.id === 'string' && /^doc-[0-9]{4,}$/.test(doc.id) && !ids.has(doc.id),
      `Invalid or duplicate id: ${doc.id}`, 'SCHEMA_VIOLATION');
    ids.add(doc.id);
    assert(typeof doc.sourcePath === 'string' && doc.sourcePath.length > 0
      && normalizeRepoRelativePath(doc.sourcePath) === doc.sourcePath
      && !doc.sourcePath.includes('/') && !doc.sourcePath.includes('\\'),
    `Unsafe sourcePath: ${doc.sourcePath}`, 'UNSAFE_PATH');
    assert(!sourcePaths.has(doc.sourcePath), `Duplicate sourcePath: ${doc.sourcePath}`, 'DUPLICATE_SOURCE');
    sourcePaths.add(doc.sourcePath);
    assert(isValidArticlePath(doc.path, manifest.articleRoot),
      `Unsafe or misplaced article path: ${doc.path}`, 'UNSAFE_PATH');
    assert(!paths.has(doc.path), `Duplicate article path: ${doc.path}`, 'DUPLICATE_PATH');
    paths.add(doc.path);
    assert(isSha256(doc.sha256), `Invalid sha256 for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(Number.isInteger(doc.bytes) && doc.bytes >= 0, `Invalid bytes for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(Number.isInteger(doc.lines) && doc.lines >= 0, `Invalid lines for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(typeof doc.title === 'string' && doc.title.length > 0, `Invalid title for ${doc.id}`, 'SCHEMA_VIOLATION');
    assert(doc.path === `${manifest.articleRoot}/${doc.slug}.md`, `Path/slug mismatch for ${doc.id}`, 'SCHEMA_VIOLATION');
    if (doc.metadata !== undefined) {
      assert(typeof doc.metadata === 'object' && doc.metadata !== null && !Array.isArray(doc.metadata),
        `Invalid metadata for ${doc.id}`, 'SCHEMA_VIOLATION');
      normalizeDocumentMetadata(doc.metadata);
      if (doc.metadata.year !== undefined) {
        assert(/^\d{4}$/.test(doc.metadata.year), `Invalid metadata year for ${doc.id}`, 'SCHEMA_VIOLATION');
      }
    }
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
  const articleDir = resolveRepoPath(root, conventions.articleRoot);
  const mapPath = join(configDir, 'migration-map.json');
  const manifestPath = join(root, 'manifest.json');
  const moves = [];

  for (const doc of plan.documents) {
    const source = resolveRepoPath(root, doc.sourcePath);
    const target = resolveRepoPath(root, doc.path);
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

export { DEFAULT_CONFIG_PATH, DEFAULT_MAP_PATH, DEFAULT_MANIFEST_PATH };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
