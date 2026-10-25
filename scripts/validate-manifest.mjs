#!/usr/bin/env node
/**
 * Validate manifest.json, config/migration-map.json and the on-disk article tree
 * against config/document-manifest.schema.json and config/path-conventions.json.
 *
 * Usage: node scripts/validate-manifest.mjs
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MigrationError, assert } from '../src/core/models/errors.mjs';
import { REPO_ROOT, loadConventions, loadJson, resolveRepoPath } from '../src/core/document-loader/index.mjs';
import { validateManifest } from './migrate-documents.mjs';

export function loadJson(filePath) {
  if (!existsSync(filePath)) throw new MigrationError(`Missing required file: ${filePath}`, 'MISSING_FILE');
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new MigrationError(`Invalid JSON in ${filePath}: ${error.message}`, 'INVALID_JSON');
  }
}

function assert(condition, message, code = 'VALIDATION_ERROR') {
  if (!condition) throw new MigrationError(message, code);
}

export function validateBaseline(root = REPO_ROOT) {
  const configDir = join(root, 'config');
  const conventions = loadConventions(join(configDir, 'path-conventions.json'));
  const schema = loadJson(join(configDir, 'document-manifest.schema.json'));
  const manifest = loadJson(join(root, 'manifest.json'));
  const migrationMap = loadJson(join(configDir, 'migration-map.json'));

  assert(schema.$schema === 'https://json-schema.org/draft/2020-12/schema', 'Unexpected schema dialect', 'SCHEMA_ERROR');
  assert(schema.properties?.documents?.items?.required?.length >= 8, 'Schema is incomplete', 'SCHEMA_ERROR');
  assert(validateManifest(manifest), 'Manifest validation failed', 'SCHEMA_VIOLATION');

  assert(migrationMap.schemaVersion === manifest.schemaVersion, 'Migration map version mismatch', 'MAP_MISMATCH');
  assert(migrationMap.articleRoot === manifest.articleRoot, 'Migration map root mismatch', 'MAP_MISMATCH');
  assert(Array.isArray(migrationMap.entries) && migrationMap.entries.length === manifest.count,
    'Migration map entry count mismatch', 'MAP_MISMATCH');

  for (let i = 0; i < manifest.documents.length; i += 1) {
    const doc = manifest.documents[i];
    const entry = migrationMap.entries[i];
    assert(entry && entry.id === doc.id && entry.sourcePath === doc.sourcePath
      && entry.targetPath === doc.path && entry.sha256 === doc.sha256 && entry.bytes === doc.bytes,
    `Migration map entry ${i} does not match manifest document ${doc.id}`, 'MAP_MISMATCH');
    assert(!existsSync(join(root, doc.sourcePath)),
      `Source article still present at root: ${doc.sourcePath}`, 'UNMIGRATED_SOURCE');
    const target = join(root, ...doc.path.split('/'));
    assert(existsSync(target), `Migrated article missing on disk: ${doc.path}`, 'MISSING_ARTICLE');
    const onDisk = readFileSync(target);
    assert(onDisk.length === doc.bytes, `Byte size drift: ${doc.path}`, 'CONTENT_DRIFT');
  }
  return { count: manifest.count, schemaVersion: manifest.schemaVersion };
}

if (process.argv[1] && process.argv[1].endsWith('validate-manifest.mjs')) {
  const summary = validateBaseline();
  process.stdout.write(`Manifest OK: ${summary.count} articles (schema ${summary.schemaVersion})\n`);
}
