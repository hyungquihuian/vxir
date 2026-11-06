/**
 * Recoverable per-document pipeline for migrating markdown sources.
 *
 * Unlike inventoryArticles (which fails fast on the first bad document), this
 * orchestrator evaluates every discovered source independently and collects
 * typed errors into a DocumentErrorReport. Outputs (manifest.json and
 * config/migration-map.json) are only written atomically when the run has no
 * errors, guaranteeing that a failing article never leaves partial outputs.
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  ERROR_STAGES,
  VxirParseError,
  VxirReadError,
  VxirWriteError,
  exitCodeForError,
  toPipelineError,
} from '../models/typed-errors.mjs';
import { validateMarkdownContent } from '../validation/index.mjs';
import { loadValidationRules } from '../schema/index.mjs';
import {
  decodeUtf8,
  normalizeUtf8Text,
  readUtf8File,
  writeJsonAtomic,
} from '../../utils/io-utils/index.mjs';
import {
  createSlug,
  isValidArticlePath,
} from '../../utils/path-utils/index.mjs';
import { parseDocumentMetadata } from '../metadata-parser/index.mjs';
import { GENERATOR, SCHEMA_VERSION, loadConventions, discoverSourceBasenames } from '../document-loader/index.mjs';

/** Structured record of one per-document failure. */
export function createDocumentError({ sourcePath, stage, code, message, cause }) {
  return { sourcePath, stage, code, message, cause };
}

/** Collect recoverable per-document errors and expose a deterministic summary. */
export class DocumentErrorReport {
  constructor(errors = []) {
    this.errors = [...errors];
  }

  add(error) {
    this.errors.push(error);
    return error;
  }

  get ok() {
    return this.errors.length === 0;
  }

  get count() {
    return this.errors.length;
  }

  byStage(stage) {
    return this.errors.filter((error) => error.stage === stage);
  }

  /** Highest-priority CLI exit code implied by the collected errors. */
  get exitCode() {
    if (this.ok) return 0;
    return Math.max(...this.errors.map((error) => exitCodeForError(error)));
  }

  toJSON() {
    return {
      ok: this.ok,
      errorCount: this.count,
      exitCode: this.exitCode,
      errors: this.errors.map((error) => ({ ...error })),
    };
  }

  format() {
    if (this.ok) return 'No document errors.';
    return this.errors
      .map((error) => `[${error.stage}] ${error.code} (${error.sourcePath ?? 'unknown'}): ${error.message}`)
      .join('\n');
  }
}

/** Read, decode, and normalize one source document with strict UTF-8 checks. */
export function readNormalizedDocument(filePath, options = {}) {
  let buffer;
  try {
    buffer = readUtf8File(filePath, {
      allowBom: options.allowBom !== false,
      label: options.sourcePath ?? filePath,
    });
    const text = decodeUtf8(buffer, { allowBom: false, label: options.sourcePath ?? filePath });
    return normalizeUtf8Text(text, { unicodeForm: options.unicodeForm ?? 'NFC' });
  } catch (error) {
    throw toPipelineError(error, ERROR_STAGES.READ, { sourcePath: options.sourcePath });
  }
}

/** Build a canonical DocumentRecord from a validated source basename. */
export function processDocument(sourceName, root, conventions, options = {}) {
  const context = { sourcePath: sourceName };
  const rules = options.rules ?? loadValidationRules();
  let buffer;
  try {
    buffer = readUtf8File(join(root, sourceName), { allowBom: false, label: sourceName });
  } catch (error) {
    throw toPipelineError(error, ERROR_STAGES.READ, context);
  }
  const { report } = validateMarkdownContent(join(root, sourceName), {
    rules,
    sourcePath: sourceName,
    repoPath: sourceName,
  });
  const contentError = report.errors[0];
  if (contentError) {
    const stage = contentError.code === 'INVALID_UTF8' ? ERROR_STAGES.READ : ERROR_STAGES.VALIDATE;
    throw new VxirReadError(contentError.message, contentError.code, { context });
  }

  let slug;
  let title;
  let metadata;
  try {
    slug = createSlug(sourceName, conventions);
    ({ title, metadata } = parseDocumentMetadata(sourceName, {
      stripSurroundingBraces: conventions.stripSurroundingBraces,
    }));
  } catch (error) {
    throw new VxirParseError(error.message, error.code ?? 'PARSE_FAILED', { context, cause: error });
  }

  const path = `${conventions.articleRoot}/${slug}.md`;
  if (!isValidArticlePath(path, conventions.articleRoot)) {
    throw new VxirReadError(`Generated invalid article path: ${path}`, 'UNSAFE_PATH', { context });
  }

  const text = normalizeUtf8Text(decodeUtf8(buffer, { allowBom: false, label: sourceName }));
  const normalizedBuffer = Buffer.from(text, 'utf8');
  const trailingNewline = text.endsWith('\n') || text.endsWith('\r');
  return {
    sourcePath: sourceName,
    path,
    slug,
    title,
    metadata,
    sha256: createHash('sha256').update(normalizedBuffer).digest('hex'),
    bytes: normalizedBuffer.length,
    lines: text === '' ? 0 : text.split(/\r\n|\n|\r/).length - (trailingNewline ? 1 : 0),
    source: join(root, sourceName),
    target: join(root, ...path.split('/')),
    normalizedText: text,
  };
}

/** Build the manifest object using the same schema fields as scripts/migrate-documents.mjs. */
export function buildPipelineManifest(documents, conventions, metadata = {}) {
  const records = documents.map((document, index) => ({
    id: document.id ?? `doc-${String(index + 1).padStart(4, '0')}`,
    sourcePath: document.sourcePath,
    path: document.path,
    slug: document.slug,
    sha256: document.sha256,
    bytes: document.bytes,
    lines: document.lines,
    title: document.title,
    metadata: document.metadata,
  }));
  return {
    schemaVersion: SCHEMA_VERSION,
    generator: GENERATOR,
    sourceRoot: '.',
    articleRoot: conventions.articleRoot,
    migrationMap: 'config/migration-map.json',
    pathConventions: 'config/path-conventions.json',
    documentSchema: 'config/document-manifest.schema.json',
    count: records.length,
    documents: records,
    ...metadata,
  };
}

/** Build the migration map corresponding to a list of pipeline documents. */
export function buildPipelineMigrationMap(documents, conventions) {
  return {
    schemaVersion: SCHEMA_VERSION,
    generator: GENERATOR,
    sourceRoot: '.',
    articleRoot: conventions.articleRoot,
    count: documents.length,
    entries: documents.map((doc) => ({
      id: doc.id,
      sourcePath: doc.sourcePath,
      targetPath: doc.path,
      slug: doc.slug,
      sha256: doc.sha256,
      bytes: doc.bytes,
    })),
  };
}

/**
 * Plan a migration with per-document error collection.
 * Returns documents, manifest, migrationMap, conventions, errorReport and exitCode.
 */
export function planDocumentPipeline(root, options = {}) {
  const configDir = options.configDir ?? join(root, 'config');
  const conventions = options.conventions ?? loadConventions(join(configDir, 'path-conventions.json'));
  const rules = options.rules ?? loadValidationRules();
  const report = new DocumentErrorReport();
  const basenames = discoverSourceBasenames(root, conventions);
  const seenPaths = new Map();
  const seenSources = new Map();
  const documents = [];

  for (const sourceName of basenames) {
    try {
      const doc = processDocument(sourceName, root, conventions, { rules });
      if (seenPaths.has(doc.path)) {
        throw new VxirWriteError(`Slug collision: ${sourceName} and ${seenPaths.get(doc.path)}`,
          'SLUG_COLLISION', { context: { sourcePath: sourceName } });
      }
      if (seenSources.has(doc.sourcePath)) {
        throw new VxirWriteError(`Duplicate sourcePath: ${doc.sourcePath}`, 'DUPLICATE_SOURCE',
          { context: { sourcePath: sourceName } });
      }
      seenPaths.set(doc.path, sourceName);
      seenSources.set(doc.sourcePath, sourceName);
      documents.push(doc);
    } catch (error) {
      const typed = toPipelineError(error, ERROR_STAGES.VALIDATE, { sourcePath: sourceName });
      report.add(createDocumentError({
        sourcePath: sourceName,
        stage: typed.stage,
        code: typed.code,
        message: typed.message,
        cause: typed.cause instanceof Error ? typed.cause.message : undefined,
      }));
    }
  }

  documents.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath, 'en'));
  const numbered = documents.map((doc, index) => ({ ...doc, id: `doc-${String(index + 1).padStart(4, '0')}` }));
  const manifest = buildPipelineManifest(numbered, conventions);
  const migrationMap = buildPipelineMigrationMap(numbered, conventions);
  return {
    documents: numbered,
    manifest,
    migrationMap,
    conventions,
    errorReport: report,
    exitCode: report.exitCode,
  };
}

/**
 * Execute the migration atomically: either all documents move and both JSON
 * outputs are persisted, or the repository state is rolled back untouched.
 */
export function executeDocumentPipeline(root, options = {}) {
  const { dryRun = false, check = false } = options;
  const plan = planDocumentPipeline(root, options);
  if (!plan.errorReport.ok || dryRun || check) {
    return { ...plan, applied: false, written: [] };
  }

  const configDir = options.configDir ?? join(root, 'config');
  const articleDir = join(root, ...plan.conventions.articleRoot.split('/'));
  const mapPath = join(configDir, 'migration-map.json');
  const manifestPath = join(root, 'manifest.json');
  const completedMoves = [];
  const written = [];
  try {
    mkdirSync(articleDir, { recursive: true });
    for (const doc of plan.documents) {
      if (!existsSync(doc.source)) {
        throw new VxirReadError(`Missing source article during migration: ${doc.sourcePath}`,
          'MISSING_SOURCE', { context: { sourcePath: doc.sourcePath } });
      }
      if (existsSync(doc.target)) {
        throw new VxirWriteError(`Target already exists: ${doc.path}`, 'TARGET_EXISTS',
          { context: { sourcePath: doc.sourcePath, path: doc.path } });
      }
    }
    for (const doc of plan.documents) {
      renameSync(doc.source, doc.target);
      completedMoves.push(doc);
    }
    writeJsonAtomic(mapPath, plan.migrationMap);
    written.push(mapPath);
    writeJsonAtomic(manifestPath, plan.manifest);
    written.push(manifestPath);
    return { ...plan, applied: true, written };
  } catch (error) {
    for (const doc of completedMoves.reverse()) {
      try { renameSync(doc.target, doc.source); } catch { /* best-effort rollback */ }
    }
    const typed = toPipelineError(error, ERROR_STAGES.WRITE);
    throw typed;
  }
}
