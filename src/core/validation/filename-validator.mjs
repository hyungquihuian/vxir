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
