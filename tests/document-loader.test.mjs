import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VxirError, MigrationError } from '../src/core/models/errors.mjs';
import {
  REPO_ROOT,
  SCHEMA_VERSION,
  DEFAULT_CONFIG_PATH,
  loadConventions,
  loadJson,
  readDocumentStats,
  discoverSourceBasenames,
  assertArticleRootClean,
  inventoryArticles,
  resolveRepoPath,
} from '../src/core/document-loader/index.mjs';
import { parseDocumentMetadata as barrelMetadata } from '../src/core/index.mjs';
import { normalizeRepoRelativePath as barrelPath } from '../src/utils/index.mjs';

function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), 'vxir-loader-'));
  try {
    mkdirSync(join(root, 'config'), { recursive: true });
    copyFileSync(DEFAULT_CONFIG_PATH, join(root, 'config', 'path-conventions.json'));
    copyFileSync(join(REPO_ROOT, 'config', 'document-manifest.schema.json'),
      join(root, 'config', 'document-manifest.schema.json'));
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('shared error codes and barrel exports are consistent', () => {
  assert.equal(MigrationError, VxirError);
  const error = new VxirError('boom', 'INVALID_INPUT');
  assert.equal(error.code, 'INVALID_INPUT');
  assert.equal(error.name, 'VxirError');
  assert.equal(SCHEMA_VERSION, '1.0.0');
  assert.equal(barrelMetadata('{2026甲：主题-来源.md').title, '主题');
  assert.equal(barrelPath('a\\b.md'), 'a/b.md');
});

test('loadConventions normalizes config and validates article root safety', () => {
  const conventions = loadConventions();
  assert.equal(conventions.articleRoot, 'content/articles');
  assert.equal(conventions.stripSurroundingBraces, true);
  assert.equal(conventions.maxBaseLength, 96);
  assert.equal(conventions.hashLength, 8);
  assert.ok(conventions.allowlistRootEntries.includes('README.md'));

  fixture((root) => {
    const path = join(root, 'config', 'path-conventions.json');
    writeFileSync(path, JSON.stringify({ roots: { articles: 'content\\articles' }, articleSlug: {
      stripSurroundingBraces: false, maxBaseLength: 20, hashLength: 6, delimiter: '_',
    } }));
    const custom = loadConventions(path);
    assert.equal(custom.articleRoot, 'content/articles');
    assert.equal(custom.stripSurroundingBraces, false);
    assert.equal(custom.delimiter, '_');

    writeFileSync(path, JSON.stringify({ roots: { articles: '../outside' } }));
    assert.throws(() => loadConventions(path), (err) => err instanceof VxirError && err.code === 'UNSAFE_PATH');
    writeFileSync(path, JSON.stringify({ roots: { articles: 'scripts' } }));
    assert.throws(() => loadConventions(path), (err) => err instanceof VxirError && err.code === 'UNSAFE_PATH');
    writeFileSync(path, '{not json');
    assert.throws(() => loadConventions(path), (err) => err instanceof VxirError && err.code === 'INVALID_CONFIG');
  });
});

test('loadJson reports missing and malformed files with distinct codes', () => {
  fixture((root) => {
    const missing = join(root, 'nope.json');
    assert.throws(() => loadJson(missing), (err) => err.code === 'MISSING_FILE');
    const bad = join(root, 'bad.json');
    writeFileSync(bad, '{bad');
    assert.throws(() => loadJson(bad), (err) => err.code === 'INVALID_JSON');
    writeFileSync(bad, '{"ok":true}');
    assert.deepEqual(loadJson(bad), { ok: true });
  });
});

test('readDocumentStats handles empty, CRLF, and final-newline files', () => {
  fixture((root) => {
    const empty = join(root, 'empty.md');
    const crlf = join(root, 'crlf.md');
    const noNewline = join(root, 'no-newline.md');
    writeFileSync(empty, '');
    writeFileSync(crlf, 'a\r\nb\nc\n');
    writeFileSync(noNewline, 'a\nb');
    assert.equal(readDocumentStats(empty).lines, 0);
    assert.equal(readDocumentStats(empty).bytes, 0);
    assert.equal(readDocumentStats(crlf).lines, 3);
    assert.equal(readDocumentStats(noNewline).lines, 2);
    assert.equal(readDocumentStats(crlf).sha256, createHash('sha256').update('a\r\nb\nc\n').digest('hex'));
    assert.throws(() => readDocumentStats(join(root, 'missing.md')), (err) => err.code === 'MISSING_FILE');
  });
});

test('discoverSourceBasenames respects allowlist and deterministic sorting', () => {
  fixture((root) => {
    const conventions = loadConventions(join(root, 'config', 'path-conventions.json'));
    writeFileSync(join(root, 'README.md'), '# docs');
    writeFileSync(join(root, 'CHANGELOG.md'), '# changes');
    writeFileSync(join(root, '{2026乙：主题B-来源.md'), 'B\n');
    writeFileSync(join(root, '{2026甲：主题A-来源.md'), 'A\n');
    mkdirSync(join(root, 'content', 'articles'), { recursive: true });
    writeFileSync(join(root, 'content', 'articles', '{2026丙：主题C-来源.md'), 'C\n');
    assert.deepEqual(discoverSourceBasenames(root, conventions), [
      '{2026乙：主题B-来源.md', '{2026甲：主题A-来源.md',
    ]);
  });
});

test('assertArticleRootClean rejects stray markdown only in article root', () => {
  fixture((root) => {
    const conventions = loadConventions(join(root, 'config', 'path-conventions.json'));
    assert.doesNotThrow(() => assertArticleRootClean(root, conventions));
    mkdirSync(join(root, 'content', 'articles'), { recursive: true });
    writeFileSync(join(root, 'content', 'articles', 'stray.md'), 'x');
    assert.throws(() => assertArticleRootClean(root, conventions),
      (err) => err instanceof VxirError && err.code === 'UNEXPECTED_ARTIFACT');
  });
});

test('inventoryArticles builds complete DocumentRecord entries', () => {
  fixture((root) => {
    const conventions = loadConventions(join(root, 'config', 'path-conventions.json'));
    writeFileSync(join(root, '{2026甲：主题A-来源.md'), 'A\n');
    const docs = inventoryArticles(root, conventions);
    assert.equal(docs.length, 1);
    const [doc] = docs;
    assert.equal(doc.id, 'doc-0001');
    assert.equal(doc.sourcePath, '{2026甲：主题A-来源.md');
    const expectedHash = createHash('sha256').update(doc.sourcePath, 'utf8').digest('hex').slice(0, 8);
    assert.equal(doc.slug, `2026甲-主题a-来源-${expectedHash}`);
    assert.ok(doc.path.startsWith('content/articles/'));
    assert.ok(doc.path.endsWith(`${doc.slug}.md`));
    assert.equal(doc.title, '主题A');
    assert.deepEqual(doc.metadata, { year: '2026', section: '2026甲', topic: '主题A', outlet: '来源' });
    assert.equal(doc.bytes, 2);
    assert.equal(doc.lines, 1);
    assert.equal(readDocumentStats(resolveRepoPath(root, doc.sourcePath)).sha256, doc.sha256);
  });
});

test('resolveRepoPath blocks traversal outside the repository root', () => {
  fixture((root) => {
    assert.equal(resolveRepoPath(root, 'content/articles/a.md'), join(root, 'content', 'articles', 'a.md'));
    assert.throws(() => resolveRepoPath(root, '../outside.md'), (err) => err.code === 'UNSAFE_PATH');
    assert.throws(() => resolveRepoPath(root, 'C:\\outside.md'), (err) => err.code === 'UNSAFE_PATH');
  });
});
