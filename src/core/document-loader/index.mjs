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
    articleRoot: articleRoot.replace(/\/$/, ''),
    configPath,
    stripSurroundingBraces: slug.stripSurroundingBraces !== false,
    maxBaseLength,
    hashLength,
    delimiter: typeof slug.delimiter === 'string' ? slug.delimiter : '-',
    allowlistRootEntries: Array.isArray(parsed.paths?.allowlistRootEntries)
      ? parsed.paths.allowlistRootEntries : [],
  };
}
