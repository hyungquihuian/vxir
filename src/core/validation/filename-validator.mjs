/**
 * Filename and boundary validation for markdown source basenames.
 *
 * Checks structural well-formedness, forbidden/unsafe characters, Chinese
 * punctuation variants, Unicode normalization, required title/source fields
 * and accepted source-name boundaries declared in config/validation-rules.json.
 */

import {
  canonicalizePunctuation,
  findChinesePunctuationVariants,
  normalizeTitle,
} from '../schema/index.mjs';
import { assertBasename, stripSurroundingBraces } from '../../utils/path-utils/index.mjs';
import { createFinding, FINDING_CODES, SEVERITY } from './findings.mjs';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const BOM = '\uFEFF';
const WIN32_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function severityFor(code, rules) {
  return rules.severity?.[code] === SEVERITY.WARNING ? SEVERITY.WARNING : SEVERITY.ERROR;
}

function push(report, rules, code, field, message, context) {
  return report.add(createFinding({
    code,
    severity: severityFor(code, rules),
    field,
    message,
    context,
  }));
}

/**
 * Validate a source path or title fragment for unsafe filesystem characters.
 * Colon is allowed only in its role as the section/title separator in a source basename.
 */
export function findUnsafeCharacters(value, rules, { allowSeparatorColon = false, allowDot = true } = {}) {
  if (typeof value !== 'string') return [];
  const forbidden = new Set(rules.source.forbiddenCharacters ?? []);
  const allowedPunctuation = new Set(Object.values(rules.source.allowedPunctuation ?? {}).flat());
  const unsafe = new Set();
  for (const char of value) {
    if (rules.source.forbidBom !== false && char === BOM) {
      unsafe.add(char);
      continue;
    }
    if (rules.title.forbidControlCharacters !== false && CONTROL_CHARACTERS.test(char)) {
      unsafe.add(char);
      continue;
    }
    if (char === ':' && allowSeparatorColon && allowedPunctuation.has('：')) {
      continue;
    }
    if (char === '.' && allowDot) {
      continue;
    }
    if (forbidden.has(char)) {
      unsafe.add(char);
    }
  }
  return [...unsafe];
}

/** Validate a required schema field (title or sourcePath) is present and usable. */
export function validateRequiredFields(record, report, rules, context = {}) {
  const title = record?.title;
  const source = record?.sourcePath ?? record?.source;
  if (title === undefined || title === null || (typeof title === 'string' && title.trim() === '')) {
    push(report, rules, FINDING_CODES.SCHEMA_REQUIRED_FIELD, 'title',
      'Required field "title" is missing or blank', context);
  } else if (typeof title !== 'string') {
    push(report, rules, FINDING_CODES.INVALID_TITLE, 'title',
      'Field "title" must be a string', context);
  } else if (normalizeTitle(title, rules).length === 0) {
    push(report, rules, FINDING_CODES.EMPTY_TITLE, 'title',
      `Title has no usable characters: ${JSON.stringify(title)}`, context);
  }
  if (source === undefined || source === null || (typeof source === 'string' && source.trim() === '')) {
    push(report, rules, FINDING_CODES.SCHEMA_REQUIRED_FIELD, 'sourcePath',
      'Required field "sourcePath" is missing or blank', context);
  } else if (typeof source !== 'string') {
    push(report, rules, FINDING_CODES.MALFORMED_FILENAME, 'sourcePath',
      'Field "sourcePath" must be a string', context);
  }
  return report;
}

/** Validate title length, control characters and unsafe path characters. */
export function validateTitle(title, report, rules, context = {}) {
  if (typeof title !== 'string') {
    push(report, rules, FINDING_CODES.INVALID_TITLE, 'title',
      'Title must be a string', context);
    return report;
  }
  const normalized = title.normalize('NFC').trim();
  if (normalized.length === 0 || normalizeTitle(title, rules).length === 0) {
    push(report, rules, FINDING_CODES.EMPTY_TITLE, 'title',
      'Title is empty after normalization', context);
    return report;
  }
  if (normalized.normalize('NFC') !== title) {
    push(report, rules, FINDING_CODES.NON_CANONICAL_UNICODE, 'title',
      'Title is not in NFC Unicode normalization form', context);
  }
  if (normalized.length < rules.title.minLength) {
    push(report, rules, FINDING_CODES.TITLE_TOO_SHORT, 'title',
      `Title is shorter than ${rules.title.minLength} characters: ${JSON.stringify(normalized)}`, context);
  }
  if (normalized.length > rules.title.maxLength) {
    push(report, rules, FINDING_CODES.TITLE_TOO_LONG, 'title',
      `Title exceeds ${rules.title.maxLength} characters (${normalized.length})`, context);
  }
  if (rules.title.forbidControlCharacters !== false && CONTROL_CHARACTERS.test(title)) {
    push(report, rules, FINDING_CODES.UNSAFE_PATH_CHARACTER, 'title',
      'Title contains control characters', { ...context, characters: ['<control>'] });
  }
  if (rules.title.forbidUnsafePathCharacters !== false) {
    const unsafe = findUnsafeCharacters(title, rules, { allowSeparatorColon: true });
    if (unsafe.length > 0) {
      push(report, rules, FINDING_CODES.UNSAFE_PATH_CHARACTER, 'title',
        `Title contains unsafe path characters: ${unsafe.map((c) => JSON.stringify(c)).join(', ')}`,
        { ...context, characters: unsafe });
    }
  }
  return report;
}
