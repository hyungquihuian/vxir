import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  REPO_ROOT, MigrationError, loadConventions, createSlug, parseDocumentMetadata,
  readDocumentStats, inventoryArticles, buildManifest, buildMigrationMap,
  validateManifest, planMigration, executeMigration,
} from '../scripts/migrate-documents.mjs';
import { loadJson, validateBaseline } from '../scripts/validate-manifest.mjs';

function withFixture(files, fn) {
  const root = mkdtempSync(join(tmpdir(), 'vxir-baseline-'));
  try {
    copyFileSync(join(REPO_ROOT, 'config', 'path-conventions.json'), join(root, 'path-conventions.json'));
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(root, name), content, 'utf8');
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const FIXTURE_CONVENTIONS = {
  articleRoot: 'content/articles',
  stripSurroundingBraces: true,
  maxBaseLength: 96,
  hashLength: 8,
  delimiter: '-',
};

test('createSlug is deterministic for unicode/braced filenames', () => {
  const name = '{2026百科见闻：665彩票入口-恒锐财经.md';
  const first = createSlug(name, FIXTURE_CONVENTIONS);
  assert.equal(first, createSlug(name, FIXTURE_CONVENTIONS));
  const expectedHash = createHash('sha256').update(name, 'utf8').digest('hex').slice(0, 8);
  assert.equal(first, `2026百科见闻-665彩票入口-恒锐财经-${expectedHash}`);
  assert.ok(!first.includes('{') && !first.includes('：') && !first.endsWith('.md'));
});

test('createSlug truncates long bases and keeps hash suffix', () => {
  const name = `${'甲'.repeat(300)}.md`;
  const slug = createSlug(name, { ...FIXTURE_CONVENTIONS, maxBaseLength: 24 });
  const hash = createHash('sha256').update(name, 'utf8').digest('hex').slice(0, 8);
  assert.equal(slug.length, 24 + 1 + 8);
  assert.ok(slug.endsWith(`-${hash}`));
});

test('createSlug rejects unsafe or non-markdown inputs', () => {
  assert.throws(() => createSlug('../evil.md', FIXTURE_CONVENTIONS), MigrationError);
  assert.throws(() => createSlug('a/b.md', FIXTURE_CONVENTIONS), MigrationError);
  assert.throws(() => createSlug('note.txt', FIXTURE_CONVENTIONS), MigrationError);
  assert.throws(() => createSlug('{}.md', FIXTURE_CONVENTIONS), MigrationError);
});

test('parseDocumentMetadata extracts year, section, topic and outlet', () => {
  assert.deepEqual(parseDocumentMetadata('{2026百科见闻：665彩票入口-恒锐财经.md'), {
    title: '665彩票入口',
    metadata: { year: '2026', section: '2026百科见闻', topic: '665彩票入口', outlet: '恒锐财经' },
  });
  const dashed = parseDocumentMetadata('{1分钟解读：8811cm彩票官网-鼎鼎财经.md');
  assert.equal(dashed.title, '8811cm彩票官网');
  assert.equal(dashed.metadata.outlet, '鼎鼎财经');
});

test('readDocumentStats handles empty files, CRLF and trailing newlines', () => {
  const root = mkdtempSync(join(tmpdir(), 'vxir-stats-'));
  try {
    const empty = join(root, 'empty.md');
    const crlf = join(root, 'crlf.md');
    writeFileSync(empty, '');
    writeFileSync(crlf, 'a\r\nb\nc\n');
    assert.equal(readDocumentStats(empty).lines, 0);
    assert.equal(readDocumentStats(empty).bytes, 0);
    assert.equal(readDocumentStats(crlf).lines, 3);
    assert.match(readDocumentStats(crlf).sha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('inventoryArticles sorts deterministically and assigns unique ids', () => {
  withFixture({
    '{2026乙：主题B-来源.md': 'B\n',
    '{2026甲：主题A-来源.md': 'A\n',
  }, (root) => {
    const docs = inventoryArticles(root, loadConventions(join(root, 'path-conventions.json')));
    assert.equal(docs.length, 2);
    assert.equal(docs[0].id, 'doc-0001');
    assert.equal(docs[1].id, 'doc-0002');
    assert.deepEqual(docs.map((d) => d.sourcePath), [
      '{2026乙：主题B-来源.md', '{2026甲：主题A-来源.md',
    ]);
    assert.notEqual(docs[0].path, docs[1].path);
  });
});

test('inventoryArticles ignores unrelated root files and detects unexpected article artifacts', () => {
  withFixture({
    'CHANGELOG.md': '# Changes\n',
    '{2026甲：主题A-来源.md': 'A\n',
  }, (root) => {
    const conventions = loadConventions(join(root, 'path-conventions.json'));
    assert.equal(inventoryArticles(root, conventions).length, 1);
    mkdirSync(join(root, 'content', 'articles'), { recursive: true });
    writeFileSync(join(root, 'content', 'articles', 'stray.md'), 'x');
    assert.throws(() => inventoryArticles(root, conventions), MigrationError);
  });
});

test('validateManifest enforces schema invariants', () => {
  const docs = [{
    id: 'doc-0001', sourcePath: '{2026甲：主题A-来源.md',
    path: 'content/articles/2026甲-主题a-来源-12345678.md',
    slug: '2026甲-主题a-来源-12345678', sha256: 'a'.repeat(64),
    bytes: 2, lines: 1, title: '主题A',
  }];
  const manifest = buildManifest(docs, loadConventions());
  assert.equal(validateManifest(manifest), true);
  assert.deepEqual(buildMigrationMap(docs, loadConventions()).entries[0].targetPath, docs[0].path);

  const cases = [
    (m) => { m.count = 99; },
    (m) => { m.documents[0].path = '../escape.md'; },
    (m) => { m.documents[0].sha256 = 'not-a-hash'; },
    (m) => { m.documents[0].id = 'bad-id'; },
    (m) => { m.documents[0].slug = 'different-slug'; },
    (m) => { delete m.documents[0].title; },
  ];
  for (const mutate of cases) {
    const copy = structuredClone(manifest);
    mutate(copy);
    assert.throws(() => validateManifest(copy), MigrationError);
  }
});

test('loadConventions reports missing or malformed config', () => {
  const root = mkdtempSync(join(tmpdir(), 'vxir-config-'));
  try {
    assert.throws(() => loadConventions(join(root, 'missing.json')), MigrationError);
    const bad = join(root, 'bad.json');
    writeFileSync(bad, '{not json');
    assert.throws(() => loadConventions(bad), MigrationError);
    writeFileSync(bad, JSON.stringify({ roots: { articles: '../outside' } }));
    assert.throws(() => loadConventions(bad), MigrationError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('executeMigration moves files and persists manifest and migration map', () => {
  withFixture({
    '{2026甲：主题A-来源.md': 'alpha\n',
    '{2026乙：主题B-来源.md': 'beta\n',
  }, (root) => {
    // Provide the script-local config files used by executeMigration defaults.
    const configDir = join(root, 'config');
    mkdirSync(configDir, { recursive: true });
    copyFileSync(join(root, 'path-conventions.json'), join(configDir, 'path-conventions.json'));
    const before = planMigration(root, loadConventions(join(configDir, 'path-conventions.json')));
    assert.equal(before.documents.length, 2);

    const dry = executeMigration(root, { dryRun: true });
    assert.equal(dry.moves.length, 2);
    assert.ok(existsSync(join(root, '{2026甲：主题A-来源.md')));
    assert.equal(existsSync(join(root, 'config', 'migration-map.json')), false);

    // Move config into place expected by executeMigration and run for real.
    const result = executeMigration(root);
    assert.equal(result.documents.length, 2);
    assert.equal(existsSync(join(root, '{2026甲：主题A-来源.md')), false);
    const alpha = result.documents.find((doc) => doc.sourcePath === '{2026甲：主题A-来源.md');
    assert.equal(readFileSync(join(root, ...alpha.path.split('/')), 'utf8'), 'alpha\n');
    assert.equal(existsSync(join(root, 'config', 'migration-map.json')), true);
    assert.equal(existsSync(join(root, 'manifest.json')), true);
  });
});

test('baseline migration on disk is complete and verifiable', () => {
  const summary = validateBaseline();
  assert.ok(summary.count >= 500);
  const manifest = loadJson(join(REPO_ROOT, 'manifest.json'));
  const schema = loadJson(join(REPO_ROOT, 'config', 'document-manifest.schema.json'));
  assert.equal(manifest.count, manifest.documents.length);
  assert.equal(manifest.schemaVersion, schema.$id ? '1.0.0' : manifest.schemaVersion);
  assert.equal(readdirSync(join(REPO_ROOT, 'content', 'articles')).length, manifest.count);
  assert.equal(
    readdirSync(REPO_ROOT).filter((f) => f.endsWith('.md') && f !== 'README.md' && f !== 'CHANGELOG.md').length,
    0,
  );
  const ids = new Set(manifest.documents.map((d) => d.id));
  assert.equal(ids.size, manifest.count);
  assert.equal(resolve(REPO_ROOT, 'config', 'document-manifest.schema.json'),
    join(REPO_ROOT, 'config', 'document-manifest.schema.json'));
});
