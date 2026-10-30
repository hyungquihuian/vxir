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

