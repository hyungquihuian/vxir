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

test('normalizeRepoRelativePath converts windows separators and collapses slashes', () => {
  assert.equal(normalizeRepoRelativePath('content\\articles\\\\a.md'), 'content/articles/a.md');
  assert.equal(normalizeRepoRelativePath('./content//articles/a.md'), 'content/articles/a.md');
  assert.equal(normalizeRepoRelativePath('  README.md  '), 'README.md');
});

test('normalizeRepoRelativePath rejects absolute paths and traversal', () => {
  const unsafe = [
    '/etc/passwd',
    '\\windows\\system32',
    'C:\\outside.md',
    '../escape.md',
    'content/../../escape.md',
    'content/./../articles/a.md',
    '',
    '   ',
    42,
  ];
  for (const value of unsafe) {
    assert.equal(isSafeRepoRelativePath(value), false, `Expected rejection: ${String(value)}`);
    assert.throws(() => normalizeRepoRelativePath(value));
  }
  assert.equal(isSafeRepoRelativePath('content/articles/a.md'), true);
});

test('joinRepoRelativePath and isWithinRoot enforce root containment', () => {
  assert.equal(joinRepoRelativePath('content', 'articles', 'a.md'), 'content/articles/a.md');
  assert.equal(isWithinRoot('content/articles/a.md', 'content/articles'), true);
  assert.equal(isWithinRoot('content/articles', 'content/articles'), true);
  assert.equal(isWithinRoot('content/other/a.md', 'content/articles'), false);
  assert.equal(isWithinRoot('../content/articles/a.md', 'content/articles'), false);
  assert.throws(() => joinRepoRelativePath('content', '../escape.md'));
});
