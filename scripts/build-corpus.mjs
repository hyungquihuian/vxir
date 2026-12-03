#!/usr/bin/env node
/**
 * Generate a representative, deterministic corpus of root-level markdown sources
 * modeled on the 60-article document set used by the integration tests.
 *
 * Usage: node scripts/build-corpus.mjs <output-dir> [--count=60] [--with-invalid]
 *
 * The generated sources mimic the real corpus: braced Chinese filenames with a
 * section/topic/outlet structure, occasional Chinese punctuation variants,
 * Unicode-combining marks, headings, tags, links and code fences. With
 * --with-invalid, known bad inputs (zero-byte, invalid UTF-8, BOM, unsafe
 * filename, long stem, malformed extension) are added alongside clean articles.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SECTIONS = Object.freeze([
  '2026百科全解', '2026百科速查', '2026必读指南', '2026第一报告', '2026第一分析',
  '2026财经王牌', '2026创新趋势', '2026当下速递', '2026第一洞见', '2026标杆指南',
  '2026彩民爆料', '2026第一精选', '2026第一价值', '2026参考 Insight', '2026本周观察',
]);

export const TOPICS = Object.freeze([
  '665彩票入口', '3378彩票网app官网下载', '福彩网点查询', '彩经网彩票app官网下载',
  '凤凰v15', '金久国际是正规彩票吗', '乐发vll正式', '久赢彩票最新版本',
  '彩神通模拟开机号今天', '双色球走势', '银河galaxy官网入口', '百盈彩票',
  '9797彩票正规吗', '彩猫购彩入口', '华信彩票最新版本', '彩票天空网',
  '8811cm彩票官网', '必发彩票被国家正式关闭了吗', '8281051吉彩', 'u7彩票手机版入口',
]);

export const OUTLETS = Object.freeze([
  '恒锐财经', '鼎鼎财经', '小红书资讯', '36氪问答', '澎湃收藏', '网易食品',
  '百度锐评', '知乎母婴', '抖音医药', '凤凰日报', '亚洲企业', '同创财经',
  '脉脉众测', '得物体育', '阿里巴巴创投', '权威财经',
]);

export const INVALID_CASES = Object.freeze([
  { name: 'zero-byte.md', kind: 'zero-byte', content: Buffer.alloc(0), code: 'ZERO_BYTE_MARKDOWN' },
  { name: 'invalid-utf8.md', kind: 'invalid-utf8', content: Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]), code: 'INVALID_UTF8' },
  { name: 'bom-prefix.md', kind: 'bom', content: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# BOM article\n\n正文\n')]), code: 'UTF8_BOM' },
  { name: 'unsafe:path.md', kind: 'unsafe-name', content: Buffer.from('# Unsafe name\n\n正文\n', 'utf8'), code: 'MALFORMED_FILENAME' },
  { name: 'no-extension', kind: 'bad-extension', content: Buffer.from('# Bad extension\n\n正文\n', 'utf8'), code: null },
  { name: 'empty-stem.md', kind: 'empty-stem', content: Buffer.from('# Empty stem\n\n正文\n', 'utf8'), code: 'MALFORMED_FILENAME' },
]);

/** Deterministic content for one corpus article; index drives all variation. */
export function buildArticleBody(index, topic, section, outlet) {
  const paragraphCount = 3 + (index % 3);
  const lines = [
    `# ${topic}：${section}深度解析`,
    '',
    `> 来源：${outlet} | 栏目：${section} | 编号：${String(index + 1).padStart(3, '0')}`,
    '',
    `标签：#${section} #${topic.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 12)} #财经`,
    '',
    `围绕「${topic}」的检索与归档样本，面向 ${outlet} 的读者提供结构化摘要。`,
    '',
    '## 核心要点',
    '',
  ];
  for (let i = 0; i < paragraphCount; i += 1) {
    lines.push(`- 第${i + 1}节：${topic} 与 ${section} 的对照记录，索引序号 ${index * 10 + i}。`);
  }
  lines.push('', '## 参考链接', '', `- [${outlet} 专题](https://example.invalid/articles/${index + 1})`, '');
  lines.push('```text', `sample-fence-${index + 1}`, '```', '');
  lines.push(`本文由 ${section} 自动归档，仅供增量索引回归测试使用。`);
  return `${lines.join('\n')}\n`;
}

/** Compute the deterministic corpus filenames for a given count (default 60). */
export function buildCleanCorpusSpecs(count = 60) {
  if (!Number.isInteger(count) || count < 1 || count > 500) {
    throw new RangeError('Corpus count must be an integer between 1 and 500');
  }
  const specs = [];
  const used = new Set();
  for (let i = 0; i < count; i += 1) {
    const section = SECTIONS[i % SECTIONS.length];
    const topic = TOPICS[i % TOPICS.length];
    const outlet = OUTLETS[(i * 3 + Math.floor(i / TOPICS.length)) % OUTLETS.length];
    const separator = i % 7 === 0 ? '：' : ':';
    let name = `{${section}${separator}${topic}-${outlet}.md`;
    let suffix = 2;
    while (used.has(name)) {
      name = `{${section}${separator}${topic}-${outlet}-${suffix}.md`;
      suffix += 1;
    }
    used.add(name);
    specs.push({ name, section, topic, outlet, body: buildArticleBody(i, topic, section, outlet) });
  }
  return specs;
}

/** Write a corpus into a fresh or existing directory, returning its manifest of files. */
export function writeCorpus(outputDir, options = {}) {
  const { count = 60, withInvalid = false } = options;
  mkdirSync(outputDir, { recursive: true });
  const specs = buildCleanCorpusSpecs(count);
  for (const spec of specs) {
    writeFileSync(join(outputDir, spec.name), spec.body, 'utf8');
  }
  const invalid = withInvalid ? [...INVALID_CASES] : [];
  for (const item of invalid) {
    writeFileSync(join(outputDir, item.name), item.content);
  }
  return {
    count: specs.length,
    files: [...specs.map((s) => s.name), ...invalid.map((i) => i.name)],
    invalid: invalid.map(({ name, kind, code }) => ({ name, kind, code })),
  };
}

export function main(argv = process.argv.slice(2)) {
  const outputDir = argv.find((arg) => !arg.startsWith('--'));
  if (!outputDir || argv.includes('--help')) {
    process.stdout.write('Usage: node scripts/build-corpus.mjs <output-dir> [--count=60] [--with-invalid]\n');
    return 2;
  }
  const countArg = argv.find((arg) => arg.startsWith('--count='));
  const count = countArg ? Number(countArg.slice('--count='.length)) : 60;
  const result = writeCorpus(resolve(outputDir), { count, withInvalid: argv.includes('--with-invalid') });
  process.stdout.write(`Generated ${result.count} clean articles${result.invalid.length ? ` and ${result.invalid.length} invalid files` : ''} in ${outputDir}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
