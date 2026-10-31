/**
 * Content schema and boundary validators for vxir documents and manifests.
 *
 * Produces structured ValidationReport findings instead of throwing on the
 * first problem, so callers receive every schema violation, punctuation
 * warning, zero-byte file and duplicate normalized title in a single pass.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadValidationRules, normalizeTitle } from '../schema/index.mjs';
import { isSafeRepoRelativePath } from '../../utils/path-utils/index.mjs';
import { FINDING_CODES, SEVERITY, ValidationReport, createFinding, formatFinding } from './findings.mjs';
import { validateRequiredFields, validateSourceFilename, validateTitle } from './filename-validator.mjs';
import { validateArticlePath, validateSha256 } from './path-validator.mjs';

export * from './findings.mjs';
export * from './filename-validator.mjs';
export * from './path-validator.mjs';
export { loadValidationRules, normalizeTitle } from '../schema/index.mjs';

/** Validate an in-memory document record (title, sourcePath, path, stats). */
export function validateDocumentRecord(record, options = {}) {
  const rules = options.rules ?? loadValidationRules();
  const report = options.report ?? new ValidationReport();
  const context = {
    id: record?.id,
    sourcePath: record?.sourcePath,
    path: record?.path,
  };
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    report.add(createFinding({
      code: FINDING_CODES.SCHEMA_REQUIRED_FIELD,
      severity: SEVERITY.ERROR,
      field: 'document',
      message: 'Document entry must be a JSON object',
      context,
    }));
    return report;
  }
  validateRequiredFields(record, report, rules, context);
  if (typeof record.title === 'string') validateTitle(record.title, report, rules, context);
  if (typeof record.sourcePath === 'string') validateSourceFilename(record.sourcePath, report, rules, context);
  if (record.path !== undefined) validateArticlePath(record.path, report, rules, context);
  if (record.sha256 !== undefined) validateSha256(record.sha256, report, rules, context);
  if (record.bytes !== undefined) {
    if (!Number.isInteger(record.bytes) || record.bytes < 0) {
      report.add(createFinding({
        code: FINDING_CODES.SCHEMA_REQUIRED_FIELD,
        severity: SEVERITY.ERROR,
        field: 'bytes',
        message: `Invalid byte size: ${String(record.bytes)}`,
        context,
      }));
    } else if (record.bytes < rules.content.minBytes) {
      report.add(createFinding({
        code: FINDING_CODES.ZERO_BYTE_MARKDOWN,
        severity: rules.content.zeroBytePolicy === 'error' ? SEVERITY.ERROR : SEVERITY.WARNING,
        field: 'bytes',
        message: `Zero-byte markdown is not allowed: ${record.sourcePath ?? record.id ?? 'document'}`,
        context,
      }));
    } else if (record.bytes > rules.content.maxBytes) {
      report.add(createFinding({
        code: FINDING_CODES.CONTENT_TOO_LARGE,
        severity: SEVERITY.ERROR,
        field: 'bytes',
        message: `Document exceeds ${rules.content.maxBytes} bytes: ${record.bytes}`,
        context,
      }));
    }
  }
  return report;
}

/**
 * Validate a markdown file's on-disk content: zero-byte, size ceiling and UTF-8 decoding.
 * Returns the read Buffer (or null when unreadable) alongside the report.
 */
export function validateMarkdownContent(filePath, options = {}) {
  const rules = options.rules ?? loadValidationRules();
  const report = options.report ?? new ValidationReport();
  const context = { path: options.repoPath ?? filePath, sourcePath: options.sourcePath };
  if (!existsSync(filePath)) {
    report.add(createFinding({
      code: FINDING_CODES.UNSAFE_PATH,
      severity: SEVERITY.ERROR,
      field: 'content',
      message: `Markdown file not found: ${context.path}`,
      context,
    }));
    return { report, buffer: null };
  }
  let buffer;
  try {
    buffer = readFileSync(filePath);
  } catch (error) {
    report.add(createFinding({
      code: FINDING_CODES.UNSAFE_PATH,
      severity: SEVERITY.ERROR,
      field: 'content',
      message: `Unable to read markdown file ${context.path}: ${error.message}`,
      context,
    }));
    return { report, buffer: null };
  }
  if (buffer.length < rules.content.minBytes) {
    report.add(createFinding({
      code: FINDING_CODES.ZERO_BYTE_MARKDOWN,
      severity: rules.content.zeroBytePolicy === 'error' ? SEVERITY.ERROR : SEVERITY.WARNING,
      field: 'content',
      message: `Zero-byte markdown file: ${context.path}`,
      context,
    }));
  }
  if (buffer.length > rules.content.maxBytes) {
    report.add(createFinding({
      code: FINDING_CODES.CONTENT_TOO_LARGE,
      severity: SEVERITY.ERROR,
      field: 'content',
      message: `Markdown file exceeds ${rules.content.maxBytes} bytes (${buffer.length}): ${context.path}`,
      context,
    }));
  }
  if (rules.content.requireUtf8 !== false) {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    try {
      decoder.decode(buffer);
    } catch (error) {
      report.add(createFinding({
        code: FINDING_CODES.INVALID_UTF8,
        severity: SEVERITY.ERROR,
        field: 'content',
        message: `Markdown file is not valid UTF-8: ${context.path}`,
        context: { ...context, detail: error.message },
      }));
    }
  }
  return { report, buffer };
}

/** Detect duplicate normalized titles and duplicate source/path entries across a corpus. */
export function detectDuplicates(records, options = {}) {
  const rules = options.rules ?? loadValidationRules();
  const report = options.report ?? new ValidationReport();
  const seenTitles = new Map();
  const seenSources = new Map();
  const seenPaths = new Map();
  const duplicatePolicySeverity = rules.title.duplicatePolicy === 'warn'
    ? SEVERITY.WARNING
    : SEVERITY.ERROR;

  for (const record of records) {
    if (!record || typeof record !== 'object') continue;
    const context = { id: record.id, sourcePath: record.sourcePath, path: record.path };
    const key = normalizeTitle(record.title ?? '', rules);
    if (key.length > 0) {
      if (seenTitles.has(key)) {
        report.add(createFinding({
          code: FINDING_CODES.DUPLICATE_NORMALIZED_TITLE,
          severity: duplicatePolicySeverity,
          field: 'title',
          message: `Normalized title "${key}" duplicates ${seenTitles.get(key)}`,
          context: { ...context, normalizedTitle: key, firstSeen: seenTitles.get(key) },
        }));
      } else {
        seenTitles.set(key, record.sourcePath ?? record.id ?? record.path ?? 'document');
      }
    }
    if (typeof record.sourcePath === 'string' && record.sourcePath.length > 0) {
      if (seenSources.has(record.sourcePath)) {
        report.add(createFinding({
          code: FINDING_CODES.DUPLICATE_SOURCE,
          severity: SEVERITY.ERROR,
          field: 'sourcePath',
          message: `Duplicate sourcePath: ${record.sourcePath}`,
          context,
        }));
      } else {
        seenSources.set(record.sourcePath, record.id);
      }
    }
    if (typeof record.path === 'string' && record.path.length > 0) {
      if (seenPaths.has(record.path)) {
        report.add(createFinding({
          code: FINDING_CODES.DUPLICATE_PATH,
          severity: SEVERITY.ERROR,
          field: 'path',
          message: `Duplicate article path: ${record.path}`,
          context,
        }));
      } else {
        seenPaths.set(record.path, record.id);
      }
    }
  }
  return report;
}

/** Validate every document in a manifest-like object and return a structured report. */
export function validateContentSchema(manifest, options = {}) {
  const rules = options.rules ?? loadValidationRules();
  const report = options.report ?? new ValidationReport();
  const required = ['schemaVersion', 'generator', 'sourceRoot', 'articleRoot', 'migrationMap',
    'pathConventions', 'documentSchema', 'count', 'documents'];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    report.add(createFinding({
      code: FINDING_CODES.SCHEMA_REQUIRED_FIELD,
      severity: SEVERITY.ERROR,
      field: 'manifest',
      message: 'Manifest must be a JSON object',
    }));
    return report;
  }
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(manifest, key)
      || manifest[key] === undefined || manifest[key] === null || manifest[key] === '') {
      report.add(createFinding({
        code: FINDING_CODES.SCHEMA_REQUIRED_FIELD,
        severity: SEVERITY.ERROR,
        field: key,
        message: `Manifest missing required field: ${key}`,
      }));
    }
  }
  if (!Array.isArray(manifest.documents)) {
    report.add(createFinding({
      code: FINDING_CODES.SCHEMA_REQUIRED_FIELD,
      severity: SEVERITY.ERROR,
      field: 'documents',
      message: 'Manifest documents must be an array',
    }));
    return report;
  }
  if (manifest.count !== manifest.documents.length) {
    report.add(createFinding({
      code: FINDING_CODES.SCHEMA_REQUIRED_FIELD,
      severity: SEVERITY.ERROR,
      field: 'count',
      message: `Manifest count ${String(manifest.count)} does not match documents length ${manifest.documents.length}`,
    }));
  }
  for (const record of manifest.documents) {
    validateDocumentRecord(record, { rules, report });
  }
  detectDuplicates(manifest.documents, { rules, report });
  return report;
}

/** Validate a single source basename plus optional on-disk bytes and return a report. */
export function validateSourceDocument(sourceName, options = {}) {
  const rules = options.rules ?? loadValidationRules();
  const report = options.report ?? new ValidationReport();
  const context = { sourcePath: sourceName, id: options.id };
  validateSourceFilename(sourceName, report, rules, context);
  if (typeof options.title === 'string') {
    validateTitle(options.title, report, rules, context);
  }
  if (options.path !== undefined) {
    validateArticlePath(options.path, report, rules, context);
  }
  if (options.contentPath) {
    validateMarkdownContent(options.contentPath, {
      rules,
      report,
      sourcePath: sourceName,
      repoPath: options.repoPath,
    });
  } else if (options.bytes !== undefined) {
    validateDocumentRecord({ sourcePath: sourceName, title: options.title, bytes: options.bytes }, { rules, report });
  }
  return report;
}

/** Convenience: render all findings in a report as lines for CLI output. */
export function formatReport(report) {
  return report.findings.map(formatFinding);
}

export function isSafeValidationPath(value) {
  return isSafeRepoRelativePath(value);
}
