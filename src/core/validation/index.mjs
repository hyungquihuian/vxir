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
