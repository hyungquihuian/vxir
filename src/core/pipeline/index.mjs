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
