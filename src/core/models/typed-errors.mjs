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

const STAGE_ERROR_CLASSES = Object.freeze({
  [ERROR_STAGES.READ]: VxirReadError,
  [ERROR_STAGES.PARSE]: VxirParseError,
  [ERROR_STAGES.WRITE]: VxirWriteError,
  [ERROR_STAGES.VALIDATE]: VxirValidationError,
  [ERROR_STAGES.CONFIG]: VxirConfigError,
});

/** Normalize any thrown value into a typed VxirPipelineError with the given fallback stage. */
export function toPipelineError(error, stage = ERROR_STAGES.VALIDATE, context = {}) {
  if (error instanceof VxirPipelineError) {
    return Object.keys(context).length === 0
      ? error
      : new error.constructor(error.message, error.code, {
        stage: error.stage,
        context: { ...error.context, ...context },
        cause: error.cause,
      });
  }
  const ErrorClass = STAGE_ERROR_CLASSES[stage] ?? VxirPipelineError;
  const message = error instanceof Error ? error.message : String(error);
  const code = typeof error?.code === 'string' && error.code.length > 0 ? error.code : 'UNEXPECTED_ERROR';
  return new ErrorClass(message, code, {
    stage,
    context: { ...(error?.context ?? {}), ...context },
    cause: error instanceof Error ? error : undefined,
  });
}

/** Map a pipeline error (or legacy VxirError code) to a deterministic CLI exit code. */
export function exitCodeForError(error) {
  if (error && typeof error === 'object') {
    if (typeof error.exitCode === 'number' && Number.isInteger(error.exitCode)) return error.exitCode;
    const stage = error.stage;
    if (stage === ERROR_STAGES.READ) return EXIT_CODES.READ_ERROR;
    if (stage === ERROR_STAGES.PARSE) return EXIT_CODES.PARSE_ERROR;
    if (stage === ERROR_STAGES.WRITE) return EXIT_CODES.WRITE_ERROR;
    if (stage === ERROR_STAGES.VALIDATE) return EXIT_CODES.VALIDATION_ERROR;
    if (stage === ERROR_STAGES.CONFIG) return EXIT_CODES.PARSE_ERROR;
    const code = typeof error.code === 'string' ? error.code : '';
    if (/^(MISSING_|UNREADABLE_|INVALID_UTF8|ZERO_BYTE|CONTENT_)/.test(code)) return EXIT_CODES.READ_ERROR;
    if (/^(INVALID_JSON|INVALID_CONFIG|SCHEMA_VIOLATION|MAP_MISMATCH|UNSUPPORTED_)/.test(code)) {
      return EXIT_CODES.PARSE_ERROR;
    }
    if (/^(WRITE_|ATOMIC_|TEMP_|RENAME_|TARGET_EXISTS|UNEXPECTED_ARTIFACT)/.test(code)) {
      return EXIT_CODES.WRITE_ERROR;
    }
    if (/^(USAGE_|UNKNOWN_OPTION)/.test(code)) return EXIT_CODES.USAGE_ERROR;
    if (code === 'VXIR_ERROR' || code === 'INVALID_INPUT') return EXIT_CODES.VALIDATION_ERROR;
  }
  return EXIT_CODES.UNKNOWN_ERROR;
}

/** Assert a condition, throwing a typed error for the given stage. */
export function assertTyped(condition, message, code, stage = ERROR_STAGES.VALIDATE, context = {}) {
  if (!condition) {
    const ErrorClass = STAGE_ERROR_CLASSES[stage] ?? VxirPipelineError;
    throw new ErrorClass(message, code, { context });
  }
}

export { VxirError, assert };
