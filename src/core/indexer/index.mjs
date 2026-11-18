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
export function fingerprintManifestArticles(root, manifest, options = {}) {
  const articleRoot = manifest.articleRoot ?? 'content/articles';
  const fingerprints = [];
  for (const doc of manifest.documents) {
    assertTyped(isSafeRepoRelativePath(doc.path), `Unsafe article path: ${doc.path}`,
      'UNSAFE_PATH', 'validate');
    const filePath = resolveRepoPath(root, doc.path);
    if (!existsSync(filePath)) {
      throw new VxirReadError(`Migrated article missing on disk: ${doc.path}`, 'MISSING_ARTICLE', {
        context: { path: doc.path },
      });
    }
    const fingerprint = readDocumentFingerprint(filePath, {
      unicodeForm: options.unicodeForm ?? 'NFC',
      label: doc.path,
    });
    assertTyped(fingerprint.sha256 === doc.sha256,
      `Content hash drift for ${doc.path}: cache cannot trust manifest sha256`,
      'CONTENT_DRIFT', 'validate', { path: doc.path });
    fingerprints.push({ ...fingerprint, path: doc.path, record: doc });
  }
  return fingerprints;
}

/**
 * Plan an incremental rebuild without writing any files.
 * Returns cache status, rebuild partition, derived documents and final index.
 */
