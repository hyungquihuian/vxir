/**
 * Declarative validation-rules loader and normalized field helpers.
 *
 * config/validation-rules.json is the single source of truth for accepted
 * filename, title, path and content boundaries. All validators consume the
 * normalized shape produced here so CLI, library and tests agree.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from '../models/errors.mjs';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(MODULE_DIR, '..', '..', '..');
export const DEFAULT_RULES_PATH = join(REPO_ROOT, 'config', 'validation-rules.json');

