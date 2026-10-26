/**
 * Shared error type and assertion helper for vxir core modules.
 */

export class VxirError extends Error {
  constructor(message, code = 'VXIR_ERROR', cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'VxirError';
    this.code = code;
  }
}

/** Backwards-compatible alias used by the migration scripts and tests. */
export const MigrationError = VxirError;

export function assert(condition, message, code = 'INVALID_INPUT', cause) {
  if (!condition) throw new VxirError(message, code, cause);
}
