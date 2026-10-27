import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  escapeRegExp,
  normalizeRepoRelativePath,
  isSafeRepoRelativePath,
  joinRepoRelativePath,
  assertBasename,
  isWithinRoot,
  stripSurroundingBraces,
  createSlug,
  isValidArticlePath,
  isSha256,
} from '../src/utils/path-utils/index.mjs';

const CONVENTIONS = {
  stripSurroundingBraces: true,
  maxBaseLength: 96,
  hashLength: 8,
  delimiter: '-',
};
