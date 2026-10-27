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

const DEFAULT_RULES = {
  schemaVersion: '1.0.0',
  title: {
    minLength: 2,
    maxLength: 120,
    requireNonEmptyAfterNormalization: true,
    normalization: ['nfc', 'trim', 'collapse-whitespace', 'strip-surrounding-braces'],
    forbidControlCharacters: true,
    forbidUnsafePathCharacters: true,
    duplicatePolicy: 'warn',
  },
  source: {
    extension: '.md',
    stripSurroundingBraces: true,
    minStemLength: 2,
    maxStemLength: 120,
    allowedPunctuation: {
      colon: ['：', ':'],
      dash: ['-'],
      parentheses: ['(', ')', '（', '）'],
      comma: [',', '，'],
      apostrophe: ["'", '’'],
      fullStop: ['.'],
      underscore: ['_'],
      ideographicComma: ['、'],
      semicolon: [';', '；'],
    },
    chinesePunctuationVariants: { '：': ':', '，': ',', '（': '(', '）': ')', '；': ';', '、': ',', '’': "'" },
    forbiddenCharacters: ['\\', '/', '\u0000', '|', '<', '>', '"', '?', '*', ':', '[', ']'],
    forbiddenDotSegments: ['.', '..'],
    forbidLeadingOrTrailingWhitespace: true,
    forbidBom: true,
  },
  path: {
    root: 'content/articles',
    separator: '/',
    forbidAbsolute: true,
    forbidParentTraversal: true,
    forbidBackslashes: true,
    forbidDrivePrefix: true,
    forbidControlCharacters: true,
    forbidWin32ReservedNames: true,
    forbidTrailingDotOrSpace: true,
    maxLength: 240,
  },
  content: {
    minBytes: 1,
    maxBytes: 10485760,
    zeroBytePolicy: 'error',
    requireUtf8: true,
  },
  severity: {},
};

/** Deep-merge plain objects so partial config overrides stay safe. */
function mergeDefaults(defaults, overrides) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return defaults;
  const result = { ...defaults };
  for (const [key, value] of Object.entries(overrides)) {
    result[key] = (defaults[key] && typeof defaults[key] === 'object' && !Array.isArray(defaults[key]))
      ? mergeDefaults(defaults[key], value)
      : value;
  }
  return result;
}

/** Load config/validation-rules.json with defaults for any omitted section. */
