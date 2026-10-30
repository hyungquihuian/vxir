/**
 * Structured validation findings shared by all content validators.
 *
 * Every finding carries a stable machine-readable code, severity, field path,
 * human message and optional context so callers can filter, aggregate or render
 * diagnostics without parsing free-form error strings.
 */

export const SEVERITY = Object.freeze({
  ERROR: 'error',
  WARNING: 'warning',
});

export const FINDING_CODES = Object.freeze({
  SCHEMA_REQUIRED_FIELD: 'SCHEMA_REQUIRED_FIELD',
  EMPTY_TITLE: 'EMPTY_TITLE',
  EMPTY_SOURCE: 'EMPTY_SOURCE',
  TITLE_TOO_SHORT: 'TITLE_TOO_SHORT',
  TITLE_TOO_LONG: 'TITLE_TOO_LONG',
  INVALID_TITLE: 'INVALID_TITLE',
  ZERO_BYTE_MARKDOWN: 'ZERO_BYTE_MARKDOWN',
  CONTENT_TOO_LARGE: 'CONTENT_TOO_LARGE',
  INVALID_UTF8: 'INVALID_UTF8',
  MALFORMED_FILENAME: 'MALFORMED_FILENAME',
  INVALID_FILENAME_EXTENSION: 'INVALID_FILENAME_EXTENSION',
  UNSAFE_PATH_CHARACTER: 'UNSAFE_PATH_CHARACTER',
  UNSAFE_PATH: 'UNSAFE_PATH',
  CHINESE_PUNCTUATION_VARIANT: 'CHINESE_PUNCTUATION_VARIANT',
  NON_CANONICAL_UNICODE: 'NON_CANONICAL_UNICODE',
  DUPLICATE_NORMALIZED_TITLE: 'DUPLICATE_NORMALIZED_TITLE',
  DUPLICATE_SOURCE: 'DUPLICATE_SOURCE',
  DUPLICATE_PATH: 'DUPLICATE_PATH',
});

/** Create a single structured finding. */
export function createFinding({ code, severity = SEVERITY.ERROR, field, message, context = {} }) {
  if (!Object.values(FINDING_CODES).includes(code)) {
    throw new Error(`Unknown validation finding code: ${code}`);
  }
  if (!Object.values(SEVERITY).includes(severity)) {
    throw new Error(`Unknown validation finding severity: ${severity}`);
  }
  return { code, severity, field, message, context };
}

/** Collect findings in order and compute an aggregate status + counts. */
export class ValidationReport {
  constructor(findings = []) {
    this.findings = [...findings];
  }

  add(finding) {
    this.findings.push(finding);
    return finding;
  }

  addAll(findings) {
    for (const finding of findings) this.add(finding);
    return this;
  }

  get errors() {
    return this.findings.filter((f) => f.severity === SEVERITY.ERROR);
  }

  get warnings() {
    return this.findings.filter((f) => f.severity === SEVERITY.WARNING);
  }

  get ok() {
    return this.errors.length === 0;
  }

  get status() {
    if (this.errors.length > 0) return 'fail';
    return this.warnings.length > 0 ? 'warn' : 'pass';
  }

  toJSON() {
    return {
      status: this.status,
      errorCount: this.errors.length,
      warningCount: this.warnings.length,
      findings: this.findings.map((finding) => ({ ...finding, context: { ...finding.context } })),
    };
  }
}

/** Human-readable one-line rendering of a finding, including key context. */
export function formatFinding(finding) {
  const scope = finding.context?.id ?? finding.context?.sourcePath ?? finding.context?.path ?? 'document';
  return `[${finding.severity}] ${finding.code} (${scope}): ${finding.message}`;
}
