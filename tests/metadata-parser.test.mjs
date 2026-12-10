import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDocumentMetadata,
  parseDocumentTitle,
  normalizeDocumentMetadata,
} from '../src/core/metadata-parser/index.mjs';

test('parseDocumentMetadata handles colon-delimited source basenames', () => {
  assert.deepEqual(parseDocumentMetadata('{2026百科见闻：665彩票入口-恒锐财经.md'), {
    title: '665彩票入口',
    metadata: { year: '2026', section: '2026百科见闻', topic: '665彩票入口', outlet: '恒锐财经' },
  });
  assert.deepEqual(parseDocumentMetadata('{1分钟解读：8811cm彩票官网-鼎鼎财经.md'), {
    title: '8811cm彩票官网',
    metadata: { section: '1分钟解读', topic: '8811cm彩票官网', outlet: '鼎鼎财经' },
  });
});

test('parseDocumentMetadata handles ascii colon, dash-only and no-outlet names', () => {
  assert.deepEqual(parseDocumentMetadata('{2026速览:主题A-来源B.md'), {
    title: '主题A',
    metadata: { year: '2026', section: '2026速览', topic: '主题A', outlet: '来源B' },
  });
  assert.deepEqual(parseDocumentMetadata('{2026甲-主题A-来源B.md'), {
    title: '2026甲-主题A',
    metadata: { year: '2026', section: '2026甲-主题A', topic: '来源B' },
  });
  assert.deepEqual(parseDocumentMetadata('{2026甲-主题A.md'), {
    title: '2026甲-主题A',
    metadata: { year: '2026', section: '2026甲-主题A', topic: '2026甲-主题A' },
  });
});

test('parseDocumentMetadata honors stripSurroundingBraces option', () => {
  const result = parseDocumentMetadata('{2026甲：主题-来源.md', { stripSurroundingBraces: false });
  assert.equal(result.metadata.section, '{2026甲');
  assert.equal(result.title, '主题');
  assert.equal(parseDocumentTitle('{2026甲：主题-来源.md'), '主题');
});

test('parseDocumentMetadata rejects unsafe or empty inputs', () => {
  assert.throws(() => parseDocumentMetadata('../evil.md'));
  assert.throws(() => parseDocumentMetadata('note.txt'));
  assert.throws(() => parseDocumentMetadata('{}.md'));
  assert.throws(() => parseDocumentMetadata('{: .md'));
});

test('normalizeDocumentMetadata trims values and validates allowed keys', () => {
  assert.deepEqual(normalizeDocumentMetadata(undefined), {});
  assert.deepEqual(normalizeDocumentMetadata({ year: ' 2026 ', topic: ' A ', outlet: '' }), {
    year: '2026', topic: 'A',
  });
  assert.throws(() => normalizeDocumentMetadata({ year: '26' }));
  assert.throws(() => normalizeDocumentMetadata({ unknown: 'x' }));
  assert.throws(() => normalizeDocumentMetadata({ topic: 123 }));
  assert.throws(() => normalizeDocumentMetadata([]));
});
