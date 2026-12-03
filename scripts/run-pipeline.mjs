#!/usr/bin/env node
/**
 * End-to-end CLI entry point for the vxir document pipeline.
 *
 * Runs the recoverable document pipeline over root-level markdown sources,
 * validates the resulting manifest and migration map, and optionally executes
 * the incremental search-index rebuild over the migrated articles.
 *
 * Usage:
 *   node scripts/run-pipeline.mjs [--root=<dir>] [--mode=migrate|index|full]
 *                                 [--check] [--dry-run] [--report=<path>]
 *                                 [--index-only] [--quiet]
 *
 * Exit codes (see src/core/models/typed-errors.mjs):
 *   0  success / clean check
 *   2  read error (missing, unreadable, invalid UTF-8, zero-byte)
 *   3  parse/config error
 *   4  write/atomic output error
 *   5  validation error
 *   6  usage error
 *   1  unexpected error
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ERROR_STAGES,
  EXIT_CODES,
  VxirConfigError,
  VxirValidationError,
  exitCodeForError,
  toPipelineError,
} from '../src/core/models/typed-errors.mjs';
import { executeDocumentPipeline, planDocumentPipeline } from '../src/core/pipeline/index.mjs';
import { loadConventions, REPO_ROOT } from '../src/core/document-loader/index.mjs';
import { runIncrementalIndex, verifySearchIndex } from '../src/core/indexer/index.mjs';
import { loadIndexConfig } from '../src/core/schema/index.mjs';
import { validateManifest } from './migrate-documents.mjs';

export const PIPELINE_MODES = Object.freeze(['migrate', 'index', 'full']);
