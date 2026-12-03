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

