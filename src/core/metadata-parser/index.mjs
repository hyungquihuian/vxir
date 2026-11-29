/**
 * Title and metadata parsing from canonical markdown source basenames.
 *
 * Source naming patterns observed in the baseline corpus:
 *   {YYYY<section>：<topic>-<outlet>.md   -> year, section, topic, outlet
 *   {<section>：<topic>-<outlet>.md       -> section, topic, outlet
 *   {YYYY<section><topic>-<outlet>.md    -> year, combined section, outlet as topic
 *   {<section>-<topic>-<outlet>.md        -> section, topic, outlet
 */

import { assert } from '../models/errors.mjs';
import { assertBasename, stripSurroundingBraces } from '../../utils/path-utils/index.mjs';

const YEAR_PREFIX = /^(\d{4})/;

function findColon(stem) {
  const fullwidth = stem.indexOf('：');
  return fullwidth >= 0 ? fullwidth : stem.indexOf(':');
}

/**
 * Parse a source filename into a display title and optional document metadata.
 *
 * @param {string} sourceName - Original repository-root markdown basename.
 * @param {{ stripSurroundingBraces?: boolean }} [options]
 * @returns {{ title: string, metadata: { year?: string, section?: string, topic?: string, outlet?: string } }}
 */
export function parseDocumentMetadata(sourceName, options = {}) {
  const stem = assertBasename(sourceName);
  const cleaned = (options.stripSurroundingBraces === false ? stem : stripSurroundingBraces(stem)).trim();
  assert(cleaned.length > 0, `Filename has no usable title: ${sourceName}`, 'INVALID_FILENAME');

  const yearMatch = cleaned.match(YEAR_PREFIX);
  const year = yearMatch ? yearMatch[1] : undefined;
  const separatorIndex = findColon(cleaned);

  let section;
  let remainder;
  if (separatorIndex >= 0) {
    section = cleaned.slice(0, separatorIndex).trim();
    remainder = cleaned.slice(separatorIndex + 1).trim();
  } else {
    const dash = cleaned.lastIndexOf('-');
    section = dash > 0 ? cleaned.slice(0, dash).trim() : cleaned;
    remainder = dash > 0 ? cleaned.slice(dash + 1).trim() : '';
  }
  if (remainder === '') remainder = section;

  const outletDash = remainder.lastIndexOf('-');
  const topic = (outletDash > 0 ? remainder.slice(0, outletDash) : remainder).trim();
  const outlet = (outletDash > 0 ? remainder.slice(outletDash + 1) : '').trim();
  const title = separatorIndex >= 0 ? (topic || section) : (outlet || section);

  assert(title && title.length > 0, `Unable to derive a title from: ${sourceName}`, 'INVALID_TITLE');

  const metadata = {};
  if (year) metadata.year = year;
  if (section) metadata.section = section;
  if (topic) metadata.topic = topic;
  if (outlet) metadata.outlet = outlet;
  return { title, metadata };
}

/** Derive just the display title from a source basename. */
export function parseDocumentTitle(sourceName, options = {}) {
  return parseDocumentMetadata(sourceName, options).title;
}

/** Normalize optional metadata by removing blank values and validating known keys. */
export function normalizeDocumentMetadata(input) {
  if (input === undefined || input === null) return {};
  assert(typeof input === 'object' && !Array.isArray(input), 'Document metadata must be an object', 'INVALID_METADATA');
  const allowed = new Set(['year', 'section', 'topic', 'outlet']);
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    assert(allowed.has(key), `Unsupported metadata field: ${key}`, 'INVALID_METADATA');
    if (value === undefined || value === null || value === '') continue;
    assert(typeof value === 'string', `Metadata ${key} must be a string`, 'INVALID_METADATA');
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (key === 'year') {
      assert(/^\d{4}$/.test(trimmed), `Invalid metadata year: ${trimmed}`, 'INVALID_METADATA');
    }
    result[key] = trimmed;
  }
  return result;
}
