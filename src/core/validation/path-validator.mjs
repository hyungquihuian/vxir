/**
 * Repository-relative article path boundary and unsafe-character validation.
 */

import { isSafeRepoRelativePath, isWithinRoot } from '../../utils/path-utils/index.mjs';
import { findUnsafeCharacters } from './filename-validator.mjs';
import { createFinding, FINDING_CODES, SEVERITY } from './findings.mjs';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const WIN32_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..+)?$/i;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

/** Validate a canonical repository-relative article path against path rules. */
export function validateArticlePath(path, report, rules, context = {}) {
  if (typeof path !== 'string' || path.trim() === '') {
    report.add(createFinding({
      code: FINDING_CODES.UNSAFE_PATH,
      severity: SEVERITY.ERROR,
      field: 'path',
      message: 'Article path is missing or empty',
      context,
    }));
    return report;
  }
  const root = rules.path.root ?? 'content/articles';
  const reasons = [];
  if (rules.path.forbidAbsolute !== false
    && (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path))) {
    reasons.push('absolute paths are forbidden');
  }
  if (rules.path.forbidBackslashes !== false && path.includes('\\')) {
    reasons.push('backslashes are forbidden');
  }
  if (rules.path.forbidParentTraversal !== false && !isSafeRepoRelativePath(path)) {
    reasons.push('parent/current directory traversal is forbidden');
  }
  if (!isWithinRoot(path, root)) {
    reasons.push(`path must reside under ${root}`);
  }
  if (rules.path.forbidControlCharacters !== false && CONTROL_CHARACTERS.test(path)) {
    reasons.push('control characters are forbidden');
  }
  if (path.length > (rules.path.maxLength ?? 240)) {
    reasons.push(`path exceeds ${rules.path.maxLength ?? 240} characters`);
  }
  const segments = path.split('/');
  for (const segment of segments) {
    if (rules.path.forbidWin32ReservedNames !== false && WIN32_RESERVED.test(segment)) {
      reasons.push(`reserved Windows name in segment "${segment}"`);
    }
    if (rules.path.forbidTrailingDotOrSpace !== false && /[. ]$/.test(segment)) {
      reasons.push(`segment "${segment}" ends with a dot or space`);
    }
  }
  const unsafe = findUnsafeCharacters(path, rules, { allowSeparatorColon: false, allowDot: false });
  if (unsafe.length > 0) {
    reasons.push(`unsafe characters: ${unsafe.map((c) => JSON.stringify(c)).join(', ')}`);
  }
  if (!path.endsWith('.md')) {
    reasons.push('article path must end with .md');
  }
  const slug = path.slice(root.length + 1, -3);
  if (!HEX_SHA256.test(slug.slice(-8))) {
    reasons.push('article slug must end with an 8-character sha256 suffix');
  }
  if (reasons.length > 0) {
    report.add(createFinding({
      code: reasons.some((r) => r.startsWith('unsafe characters')) || reasons.some((r) => r.includes('forbidden'))
        ? FINDING_CODES.UNSAFE_PATH_CHARACTER
        : FINDING_CODES.UNSAFE_PATH,
      severity: SEVERITY.ERROR,
      field: 'path',
      message: `Invalid article path ${JSON.stringify(path)}: ${reasons.join('; ')}`,
      context: { ...context, reasons },
    }));
  }
  return report;
}

/** Validate that a sha256 digest is a lowercase 64-character hex string. */
export function validateSha256(value, report, rules, context = {}) {
  if (!HEX_SHA256.test(value)) {
    report.add(createFinding({
      code: FINDING_CODES.SCHEMA_REQUIRED_FIELD,
      severity: SEVERITY.ERROR,
      field: 'sha256',
      message: `Invalid sha256 digest for ${context.id ?? 'document'}`,
      context,
    }));
  }
  return report;
}
