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
