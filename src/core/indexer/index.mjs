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
} from '../search/index.mjs';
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
export function planIncrementalIndex(root, options = {}) {
  const config = options.config ?? loadIndexConfig();
  const manifest = options.manifest ?? loadManifest(root);
  const articleRoot = manifest.articleRoot ?? 'content/articles';
  const cachePath = options.cachePath ?? join(root, ...config.cache.path.split('/'));
  const cacheStatus = loadCache(cachePath, { version: options.cacheVersion ?? CACHE_VERSION });
  const cache = cacheStatus.ok ? cacheStatus.cache : createCache(options.cacheVersion ?? CACHE_VERSION);
  const fingerprints = fingerprintManifestArticles(root, manifest, {
    unicodeForm: config.cache.normalizeUnicode ?? 'NFC',
  });
  const partition = planIncrementalRebuild(fingerprints, cache, {
    mtimeToleranceMs: options.mtimeToleranceMs ?? config.cache.mtimeToleranceMs,
  });

  const searchOptions = {
    ...config.search,
    normalization: config.normalization,
    articleRoot,
  };
  const derived = new Map();
  const buildFor = (fingerprint) => {
    const document = buildSearchDocument(
      { ...fingerprint.record, mtimeMs: fingerprint.mtimeMs },
      fingerprint.text,
      searchOptions,
    );
    derived.set(fingerprint.path, document);
  };
  for (const fingerprint of [...partition.added, ...partition.changed]) buildFor(fingerprint);
  // Refreshed entries keep their cached derived document; only mtime changes.
  for (const fingerprint of partition.refreshed) {
    const cached = partition.entries[fingerprint.path];
    derived.set(fingerprint.path, { ...cached, mtimeMs: fingerprint.mtimeMs });
  }
  for (const fingerprint of partition.unchanged) {
    derived.set(fingerprint.path, partition.entries[fingerprint.path]);
  }

  const fingerprintsByPath = new Map(fingerprints.map((f) => [f.path, f]));
  const documents = fingerprints.map((fingerprint) => derived.get(fingerprint.path));
  const index = assembleSearchIndex(documents, {
    config,
    articleRoot,
    incremental: cacheStatus.ok,
    cache: {
      version: cache.version,
      hashAlgorithm: cache.hashAlgorithm,
      mtimeToleranceMs: options.mtimeToleranceMs ?? config.cache.mtimeToleranceMs,
    },
    builtAt: options.builtAt,
    includeNearDuplicates: options.includeNearDuplicates,
  });

  const entries = Object.create(null);
  for (const fingerprint of fingerprints) {
    const document = derived.get(fingerprint.path);
    entries[fingerprint.path] = createCacheEntry(fingerprint, document, {
      includeMtime: true,
    });
  }
  const nextCache = { version: cache.version, hashAlgorithm: cache.hashAlgorithm, entries };
  return {
    config,
    manifest,
    cachePath,
    indexPath: options.indexPath ?? join(root, ...config.search.path.split('/')),
    cacheStatus,
    partition,
    documents,
    index,
    cache: nextCache,
    fingerprintsByPath,
    stats: {
      total: fingerprints.length,
      unchanged: partition.unchanged.length,
      refreshed: partition.refreshed.length,
      added: partition.added.length,
      changed: partition.changed.length,
      removed: partition.removed.length,
      nearDuplicateGroups: index.stats.nearDuplicateGroups,
    },
  };
}

/** Execute an incremental rebuild, writing cache and search index atomically. */
export function runIncrementalIndex(root, options = {}) {
  const { dryRun = false, check = false } = options;
  const plan = planIncrementalIndex(root, options);
  if (dryRun || check) return { ...plan, applied: false, written: [] };

  const written = [];
  if (options.writeCache !== false) {
    writeCache(plan.cachePath, plan.cache);
    written.push(plan.cachePath);
  }
  if (options.writeIndex !== false) {
    writeSearchIndex(root, plan.index, options.indexRelativePath ?? plan.config.search.path);
    written.push(plan.indexPath);
  }
  return { ...plan, applied: true, written };
}

/** Verify a persisted search index against its cache and on-disk article set. */
export function verifySearchIndex(root, options = {}) {
  const config = options.config ?? loadIndexConfig();
  const indexPath = options.indexPath ?? join(root, ...config.search.path.split('/'));
  if (!existsSync(indexPath)) {
    throw new VxirReadError(`Missing search index: ${indexPath}`, 'MISSING_INDEX', {
      context: { path: indexPath },
    });
  }
  const { readUtf8Json } = requireJson();
  const index = readUtf8Json(indexPath);
  validateSearchIndex(index, { articleRoot: config.articleRoot ?? 'content/articles' });
  const articlePaths = discoverArticlePaths(root, index.articleRoot);
  const indexedPaths = index.documents.map((doc) => doc.path);
  const missing = articlePaths.filter((path) => !indexedPaths.includes(path));
  const stale = indexedPaths.filter((path) => !articlePaths.includes(path));
  return {
    ok: missing.length === 0 && stale.length === 0,
    count: index.count,
    schemaVersion: index.schemaVersion,
    missing,
    stale,
  };
}

function requireJson() {
  return { readUtf8Json: readJsonHelper };
}

function readJsonHelper(filePath) {
  const { readUtf8Json } = { readUtf8Json: cachedReadUtf8Json };
  return readUtf8Json(filePath);
}

import { readUtf8Json as cachedReadUtf8Json } from '../../utils/io-utils/index.mjs';

/** Load an existing search index if present, returning null when missing. */
export function loadExistingIndex(root, repoRelativePath = 'config/search-index.json') {
  if (!existsSync(join(root, ...repoRelativePath.split('/')))) return null;
  return cachedReadUtf8Json(join(root, ...repoRelativePath.split('/')));
}

export { SEARCH_INDEX_SCHEMA_VERSION, writeJsonAtomic };
