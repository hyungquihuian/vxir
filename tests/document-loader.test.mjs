import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VxirError, MigrationError } from '../src/core/models/errors.mjs';
import {
  REPO_ROOT,
  SCHEMA_VERSION,
  DEFAULT_CONFIG_PATH,
  loadConventions,
  loadJson,
  readDocumentStats,
  discoverSourceBasenames,
  assertArticleRootClean,
  inventoryArticles,
  resolveRepoPath,
} from '../src/core/document-loader/index.mjs';
import { parseDocumentMetadata as barrelMetadata } from '../src/core/index.mjs';
import { normalizeRepoRelativePath as barrelPath } from '../src/utils/index.mjs';

function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), 'vxir-loader-'));
  try {
    mkdirSync(join(root, 'config'), { recursive: true });
    copyFileSync(DEFAULT_CONFIG_PATH, join(root, 'config', 'path-conventions.json'));
    copyFileSync(join(REPO_ROOT, 'config', 'document-manifest.schema.json'),
      join(root, 'config', 'document-manifest.schema.json'));
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
