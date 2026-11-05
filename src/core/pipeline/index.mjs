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
