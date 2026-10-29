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

/**
 * Validate an original markdown source basename.
 *
 * Accepted sources use the canonical form `{<section>：<topic>-<outlet>.md or
 * {<section>-<topic>-<outlet>.md, with optional surrounding braces, Unicode
 * letters/digits, and Chinese punctuation variants listed in validation-rules.json.
 */
export function validateSourceFilename(sourceName, report, rules, context = {}) {
  if (typeof sourceName !== 'string' || sourceName.length === 0) {
    push(report, rules, FINDING_CODES.EMPTY_SOURCE, 'sourcePath',
      'Source filename is missing or empty', context);
    return report;
  }
  const extension = rules.source.extension ?? '.md';
  if (!sourceName.endsWith(extension)) {
    push(report, rules, FINDING_CODES.INVALID_FILENAME_EXTENSION, 'sourcePath',
      `Source filename must end with ${extension}: ${sourceName}`, context);
  }
  if (sourceName.includes('/') || sourceName.includes('\\') || sourceName.startsWith('.')
    || sourceName === '..' || /^[A-Za-z]:/.test(sourceName)) {
    push(report, rules, FINDING_CODES.UNSAFE_PATH, 'sourcePath',
      `Source must be a bare basename without directory or traversal components: ${sourceName}`, context);
    return report;
  }
  if (sourceName.normalize('NFC') !== sourceName) {
    push(report, rules, FINDING_CODES.NON_CANONICAL_UNICODE, 'sourcePath',
      'Source filename is not in NFC Unicode normalization form', context);
  }
  if (rules.source.forbidBom !== false && sourceName.includes(BOM)) {
    push(report, rules, FINDING_CODES.UNSAFE_PATH_CHARACTER, 'sourcePath',
      'Source filename contains a BOM character', { ...context, characters: [BOM] });
  }
  if (CONTROL_CHARACTERS.test(sourceName)) {
    push(report, rules, FINDING_CODES.UNSAFE_PATH_CHARACTER, 'sourcePath',
      'Source filename contains control characters', { ...context, characters: ['<control>'] });
  }
  if (rules.source.forbidLeadingOrTrailingWhitespace !== false && sourceName.trim() !== sourceName) {
    push(report, rules, FINDING_CODES.MALFORMED_FILENAME, 'sourcePath',
      `Source filename has leading or trailing whitespace: ${JSON.stringify(sourceName)}`, context);
  }
  const stem = sourceName.slice(0, -extension.length);
  const cleaned = rules.source.stripSurroundingBraces === false
    ? stem
    : stripSurroundingBraces(stem);
  if (stem.length < rules.source.minStemLength || cleaned.trim().length < rules.source.minStemLength) {
    push(report, rules, FINDING_CODES.MALFORMED_FILENAME, 'sourcePath',
      `Source filename stem is too short (minimum ${rules.source.minStemLength}): ${sourceName}`, context);
  }
  if (stem.length > rules.source.maxStemLength) {
    push(report, rules, FINDING_CODES.MALFORMED_FILENAME, 'sourcePath',
      `Source filename stem exceeds ${rules.source.maxStemLength} characters (${stem.length})`, context);
  }
  if (WIN32_RESERVED.test(cleaned.trim())) {
    push(report, rules, FINDING_CODES.MALFORMED_FILENAME, 'sourcePath',
      `Source filename uses a reserved Windows device name: ${sourceName}`, context);
  }
  const trimmedCleaned = cleaned.trim();
  if (trimmedCleaned.endsWith('.') || trimmedCleaned.endsWith(' ')) {
    push(report, rules, FINDING_CODES.MALFORMED_FILENAME, 'sourcePath',
      `Source filename stem ends with a dot or space: ${sourceName}`, context);
  }
  if (normalizeTitle(cleaned, rules).length === 0) {
    push(report, rules, FINDING_CODES.MALFORMED_FILENAME, 'sourcePath',
      `Source filename has no usable title characters: ${sourceName}`, context);
  }
  const unsafe = findUnsafeCharacters(sourceName, rules, { allowSeparatorColon: true });
  if (unsafe.length > 0) {
    push(report, rules, FINDING_CODES.UNSAFE_PATH_CHARACTER, 'sourcePath',
      `Source filename contains unsafe characters: ${unsafe.map((c) => JSON.stringify(c)).join(', ')}`,
      { ...context, characters: unsafe });
  }
  const variants = findChinesePunctuationVariants(sourceName, rules);
  if (variants.length > 0) {
    push(report, rules, FINDING_CODES.CHINESE_PUNCTUATION_VARIANT, 'sourcePath',
      `Source filename uses Chinese/fullwidth punctuation variants: ${variants.join(' ')} (canonical: ${canonicalizePunctuation(sourceName, rules)})`,
      { ...context, variants, canonical: canonicalizePunctuation(sourceName, rules) });
  }
  return report;
}
