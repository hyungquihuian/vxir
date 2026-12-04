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

/** Parse CLI arguments into normalized options, throwing a usage error on bad input. */
export function parsePipelineArgs(argv = process.argv.slice(2)) {
  const options = {
    root: REPO_ROOT,
    mode: 'full',
    check: false,
    dryRun: false,
    quiet: false,
    reportPath: null,
  };
  for (const arg of argv) {
    if (arg === '--check') { options.check = true; options.dryRun = true; continue; }
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    if (arg === '--quiet') { options.quiet = true; continue; }
    if (arg.startsWith('--root=')) { options.root = resolve(arg.slice('--root='.length)); continue; }
    if (arg.startsWith('--mode=')) { options.mode = arg.slice('--mode='.length); continue; }
    if (arg.startsWith('--report=')) { options.reportPath = resolve(arg.slice('--report='.length)); continue; }
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    throw new VxirValidationError(`Unknown option: ${arg}`, 'UNKNOWN_OPTION', {
      stage: ERROR_STAGES.VALIDATE,
    });
  }
  if (!PIPELINE_MODES.includes(options.mode)) {
    throw new VxirValidationError(`Invalid mode: ${options.mode} (expected ${PIPELINE_MODES.join(', ')})`,
      'INVALID_MODE', { stage: ERROR_STAGES.VALIDATE });
  }
  if (!existsSync(options.root)) {
    throw new VxirConfigError(`Repository root not found: ${options.root}`, 'MISSING_ROOT', {
      stage: ERROR_STAGES.CONFIG,
    });
  }
  return options;
}

/** Build a deterministic CLI summary and error report object for a run. */
export function buildRunReport(plan, options, indexResult = null) {
  return {
    ok: plan.errorReport.ok,
    mode: options.mode,
    check: options.check,
    dryRun: options.dryRun,
    applied: Boolean(plan.applied),
    exitCode: plan.errorReport.ok ? EXIT_CODES.OK : plan.errorReport.exitCode,
    documents: plan.documents.length,
    errorReport: plan.errorReport.toJSON(),
    written: plan.written ?? [],
    index: indexResult ? {
      incremental: indexResult.index.incremental,
      stats: indexResult.stats,
      written: indexResult.written,
    } : null,
  };
}

/** Execute the full CLI pipeline and return `{ report, exitCode }`. */
