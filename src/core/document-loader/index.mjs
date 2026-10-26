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

