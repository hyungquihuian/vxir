/**
 * Incremental indexer orchestrating content-hash caching, mtime checks,
 * searchable index generation and near-duplicate detection.
 *
 * Uses manifest.json as the authoritative document list, fingerprints each
 * article on disk, reuses cached search entries for unchanged content, and
 * atomically writes both config/index-cache.json and config/search-index.json.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assertTyped, VxirReadError } from '../models/typed-errors.mjs';
import { loadIndexConfig } from '../schema/index.mjs';
import {
  CACHE_VERSION,
  createCache,
  createCacheEntry,
  loadCache,
  planIncrementalRebuild,
  readDocumentFingerprint,
  writeCache,
} from '../cache/index.mjs';
import {
  SEARCH_INDEX_SCHEMA_VERSION,
  assembleSearchIndex,
  buildSearchDocument,
  discoverArticlePaths,
  loadManifest,
  validateSearchIndex,
  writeSearchIndex,
} from './index.mjs';
import { resolveRepoPath } from '../document-loader/index.mjs';
import { readUtf8Json, writeJsonAtomic } from '../../utils/io-utils/index.mjs';
import { isSafeRepoRelativePath } from '../../utils/path-utils/index.mjs';

/** Compute a fingerprint for every manifest document, checking boundaries. */
