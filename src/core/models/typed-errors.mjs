/**
 * Typed error hierarchy for vxir core and CLI IO boundaries.
 *
 * All errors thrown by the document pipeline derive from VxirError and carry a
 * stable machine-readable `code`, an optional `stage` (read | parse | write |
 * validate | config) and a `context` object for structured diagnostics and
 * per-document error reports.
 */

import { VxirError, assert } from './errors.mjs';

/** Deterministic process exit codes for CLI failure classes. */
export const EXIT_CODES = Object.freeze({
  OK: 0,
  READ_ERROR: 2,
  PARSE_ERROR: 3,
  WRITE_ERROR: 4,
  VALIDATION_ERROR: 5,
  USAGE_ERROR: 6,
  UNKNOWN_ERROR: 1,
});

/** Pipeline stages associated with typed failures. */
export const ERROR_STAGES = Object.freeze({
  READ: 'read',
  PARSE: 'parse',
  WRITE: 'write',
  VALIDATE: 'validate',
  CONFIG: 'config',
});
