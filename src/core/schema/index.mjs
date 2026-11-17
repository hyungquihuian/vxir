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
import { CACHE_VERSION } from '../cache/index.mjs';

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
export function loadValidationRules(rulesPath = DEFAULT_RULES_PATH) {
  if (!existsSync(rulesPath)) {
    throw new Error(`Missing validation rules file: ${rulesPath}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(rulesPath, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON in ${rulesPath}: ${error.message}`, { cause: error });
  }
  assert(parsed && typeof parsed === 'object' && !Array.isArray(parsed),
    'Validation rules must be a JSON object', 'INVALID_CONFIG');
  const rules = mergeDefaults(DEFAULT_RULES, parsed);
  assert(Number.isInteger(rules.title.minLength) && rules.title.minLength >= 1, 'Invalid title.minLength', 'INVALID_CONFIG');
  assert(Number.isInteger(rules.title.maxLength) && rules.title.maxLength >= rules.title.minLength,
    'Invalid title.maxLength', 'INVALID_CONFIG');
  assert(typeof rules.source.extension === 'string' && rules.source.extension.startsWith('.'),
    'Invalid source.extension', 'INVALID_CONFIG');
  assert(Number.isInteger(rules.content.minBytes) && rules.content.minBytes >= 0,
    'Invalid content.minBytes', 'INVALID_CONFIG');
  assert(Number.isInteger(rules.content.maxBytes) && rules.content.maxBytes >= rules.content.minBytes,
    'Invalid content.maxBytes', 'INVALID_CONFIG');
  return rules;
}

/** Normalize a title for duplicate detection: NFC, case-folded, whitespace/punctuation collapsed. */
export function normalizeTitle(title, rules = loadValidationRules()) {
  if (typeof title !== 'string') return '';
  const punctuation = Object.values(rules.source.chinesePunctuationVariants ?? {});
  const allPunctuation = new Set([
    ...Object.values(rules.source.allowedPunctuation ?? {}).flat(),
    ...punctuation,
  ]);
  let normalized = title.normalize('NFC').trim().toLowerCase();
  if (rules.title.normalization?.includes('strip-surrounding-braces')) {
    normalized = normalized.replace(/^\{+|\}+$/g, '');
  }
  normalized = normalized.replace(/\s+/g, ' ');
  normalized = [...normalized].map((char) => (allPunctuation.has(char) || /[\s\p{P}\p{S}]/u.test(char) ? '' : char)).join('');
  return normalized;
}

/** Fold Chinese/fullwidth punctuation variants into their canonical ASCII counterpart. */
export function canonicalizePunctuation(value, rules = loadValidationRules()) {
  if (typeof value !== 'string') return '';
  const variants = rules.source.chinesePunctuationVariants ?? {};
  return [...value.normalize('NFC')].map((char) => variants[char] ?? char).join('');
}

/** Return the punctuation variants present in a string that have a canonical ASCII form. */
export function findChinesePunctuationVariants(value, rules = loadValidationRules()) {
  if (typeof value !== 'string') return [];
  const variants = rules.source.chinesePunctuationVariants ?? {};
  return [...new Set([...value].filter((char) => variants[char] !== undefined))];
}

export { DEFAULT_RULES };
