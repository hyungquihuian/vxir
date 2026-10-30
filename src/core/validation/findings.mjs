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
