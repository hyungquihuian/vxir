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

test('assertBasename and stripSurroundingBraces validate filename boundaries', () => {
  assert.equal(assertBasename('{2026主题.md'), '{2026主题');
  assert.equal(stripSurroundingBraces('{{{2026主题}}}'), '2026主题');
  assert.throws(() => assertBasename('../evil.md'));
  assert.throws(() => assertBasename('a/b.md'));
  assert.throws(() => assertBasename('note.txt'));
  assert.throws(() => assertBasename('.md'));
});

test('createSlug is deterministic for unicode and braces and injectable via sha256', () => {
  const name = '{2026百科见闻：665彩票入口-恒锐财经.md';
  const slug = createSlug(name, CONVENTIONS);
  const hash = createHash('sha256').update(name, 'utf8').digest('hex').slice(0, 8);
  assert.equal(slug, `2026百科见闻-665彩票入口-恒锐财经-${hash}`);
  assert.equal(slug, createSlug(name, CONVENTIONS));
  const other = createSlug('{2026百科见闻：665彩票入口-恒锐财经!.md', CONVENTIONS);
  assert.notEqual(slug, other);
});

test('createSlug enforces maxBaseLength and rejects malformed conventions', () => {
  const name = `${'甲'.repeat(300)}.md`;
  const slug = createSlug(name, { ...CONVENTIONS, maxBaseLength: 24, delimiter: '_' });
  const hash = createHash('sha256').update(name, 'utf8').digest('hex').slice(0, 8);
  assert.equal(slug.length, 24 + 1 + 8);
  assert.ok(slug.endsWith(`_${hash}`));
  assert.throws(() => createSlug(name, { ...CONVENTIONS, maxBaseLength: 0 }));
  assert.throws(() => createSlug(name, { ...CONVENTIONS, hashLength: 100 }));
  assert.throws(() => createSlug(name, { ...CONVENTIONS, delimiter: '/' }));
  assert.throws(() => createSlug('{}.md', CONVENTIONS));
});

test('isValidArticlePath and isSha256 match the manifest schema constraints', () => {
  assert.equal(isValidArticlePath('content/articles/2026甲-主题-12345678.md'), true);
  assert.equal(isValidArticlePath('content/articles/../escape.md'), false);
  assert.equal(isValidArticlePath('content/other/2026甲-主题-12345678.md'), false);
  assert.equal(isValidArticlePath('content/articles/主题.txt'), false);
  assert.equal(isValidArticlePath('content/articles/主题 with space.md'), false);
  assert.equal(isSha256('a'.repeat(64)), true);
  assert.equal(isSha256('A'.repeat(64)), false);
  assert.equal(isSha256('abc'), false);
  assert.equal(escapeRegExp('a+b(c)'), 'a\\+b\\(c\\)');
});
