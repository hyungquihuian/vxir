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

/** Base class for all stage-aware vxir errors. */
export class VxirPipelineError extends VxirError {
  constructor(message, code, { stage = ERROR_STAGES.VALIDATE, context = {}, cause } = {}) {
    super(message, code, cause);
    this.name = new.target.name;
    this.stage = stage;
    this.context = { ...context };
  }

  /** Serialize into a JSON-safe diagnostic record. */
  toJSON() {
    return {
      name: this.name,
      code: this.code,
      stage: this.stage,
      message: this.message,
      context: this.context,
      cause: this.cause instanceof Error ? this.cause.message : undefined,
    };
  }
}

/** Failure while reading or decoding a config, source document, or artifact. */
export class VxirReadError extends VxirPipelineError {
  constructor(message, code = 'READ_FAILED', options = {}) {
    super(message, code, { stage: ERROR_STAGES.READ, ...options });
  }
}

/** Failure while parsing metadata, JSON, or manifest structure. */
export class VxirParseError extends VxirPipelineError {
  constructor(message, code = 'PARSE_FAILED', options = {}) {
    super(message, code, { stage: ERROR_STAGES.PARSE, ...options });
  }
}

/** Failure while creating, renaming, or atomically persisting output. */
export class VxirWriteError extends VxirPipelineError {
  constructor(message, code = 'WRITE_FAILED', options = {}) {
    super(message, code, { stage: ERROR_STAGES.WRITE, ...options });
  }
}

/** Structured validation failure with an attached ValidationReport. */
export class VxirValidationError extends VxirPipelineError {
  constructor(message, code = 'VALIDATION_FAILED', options = {}) {
    super(message, code, { stage: ERROR_STAGES.VALIDATE, ...options });
  }
}

/** Invalid configuration file, missing config key, or unsafe configured path. */
export class VxirConfigError extends VxirPipelineError {
  constructor(message, code = 'INVALID_CONFIG', options = {}) {
    super(message, code, { stage: ERROR_STAGES.CONFIG, ...options });
  }
}

