/**
 * Deterministic text normalization and near-duplicate title detection.
 *
 * Normalization applies NFKC, lowercase, whitespace collapse, Chinese/ASCII
 * punctuation unification and punctuation stripping so that cosmetic variants
 * of the same title collapse to the same key. Near-duplicate detection uses
 * character bigram Dice similarity plus ordered containment to catch nearly
 * identical titles that differ by a short prefix, suffix or punctuation span.
 */

import { loadIndexConfig } from '../schema/index.mjs';
import { assertTyped } from '../models/typed-errors.mjs';

const DEFAULT_PUNCTUATION_VARIANTS = Object.freeze({
  '：': ':', '，': ',', '（': '(', '）': ')', '；': ';', '、': ',', '’': "'", '“': '"', '”': '"',
});

/** Normalize a title or heading into a stable comparison/search key. */
export function normalizeSearchText(input, options = {}) {
  if (typeof input !== 'string') return '';
  const variants = options.punctuationVariants ?? DEFAULT_PUNCTUATION_VARIANTS;
  let text = input.normalize(options.unicodeForm ?? 'NFKC');
  if (options.lowercase !== false) text = text.toLowerCase();
  text = text.replace(/[\uFEFF\u200B-\u200D\u2060]/g, '');
  let unified = '';
  for (const char of text) unified += variants[char] ?? char;
  if (options.collapseWhitespace !== false) unified = unified.replace(/\s+/g, ' ').trim();
  if (options.stripPunctuation !== false) {
    unified = unified.replace(/[\p{P}\p{S}]+/gu, '').replace(/\s+/g, ' ').trim();
  }
  return unified;
}

/** Extract character bigrams from a normalized string. */
export function characterBigrams(normalized) {
  if (typeof normalized !== 'string' || normalized.length === 0) return [];
  if (normalized.length === 1) return [normalized];
  const grams = [];
  for (let i = 0; i < normalized.length - 1; i += 1) {
    grams.push(normalized.slice(i, i + 2));
  }
  return grams;
}

/** Multiset of bigrams to preserve repeated-character signal. */
function bigramCounts(normalized) {
  const counts = new Map();
  for (const gram of characterBigrams(normalized)) {
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return counts;
}

function intersectionSize(a, b) {
  let total = 0;
  for (const [gram, count] of a) total += Math.min(count, b.get(gram) ?? 0);
  return total;
}

function multisetSize(counts) {
  let total = 0;
  for (const count of counts.values()) total += count;
  return total;
}

function roundScore(value) {
  return Math.round(value * 10000) / 10000;
}

/** Compute Dice similarity and ordered containment for two normalized strings. */
export function titleSimilarity(normalizedA, normalizedB) {
  if (typeof normalizedA !== 'string' || typeof normalizedB !== 'string') {
    return { dice: 0, containment: 0, score: 0, reason: 'dice' };
  }
  if (normalizedA === normalizedB && normalizedA.length > 0) {
    return { dice: 1, containment: 1, score: 1, reason: 'dice' };
  }
  const countsA = bigramCounts(normalizedA);
  const countsB = bigramCounts(normalizedB);
  const sizeA = multisetSize(countsA);
  const sizeB = multisetSize(countsB);
  if (sizeA === 0 || sizeB === 0) return { dice: 0, containment: 0, score: 0, reason: 'dice' };
  const shared = intersectionSize(countsA, countsB);
  const dice = (2 * shared) / (sizeA + sizeB);
  const containment = shared / Math.min(sizeA, sizeB);
  // Dice is the primary metric; containment > dice means one title is nearly
  // a subsequence of the other (e.g. an extra prefix/suffix), so use it with
  // a small penalty to avoid flagging unrelated short titles.
  const adjustedContainment = containment * 0.95;
  const useContainment = adjustedContainment > dice && Math.min(sizeA, sizeB) >= 3;
  return {
    dice: roundScore(dice),
    containment: roundScore(containment),
    score: roundScore(useContainment ? adjustedContainment : dice),
    reason: useContainment ? 'containment' : 'dice',
  };
}

/** Group near-duplicate title variants using a deterministic union-find over pairs. */
export function detectNearDuplicateTitles(records, options = {}) {
  assertTyped(Array.isArray(records), 'Records must be an array', 'INVALID_INPUT', 'validate');
  const config = options.config ?? loadIndexConfig();
  const nearDup = config.nearDuplicate ?? {};
  const threshold = options.threshold ?? nearDup.threshold ?? 0.86;
  const minTitleLength = options.minTitleLength ?? nearDup.minTitleLength ?? 4;
  const maxPairs = options.maxPairs ?? nearDup.maxPairs ?? 250000;
  const normalizeOptions = config.normalization ?? {};

  const candidates = records
    .map((record, index) => {
      const title = record?.title ?? record?.normalizedTitle ?? '';
      const normalizedTitle = record?.normalizedTitle ?? normalizeSearchText(title, normalizeOptions);
      return {
        index,
        id: record?.id,
        path: record?.path,
        normalizedTitle,
        eligible: normalizedTitle.length >= minTitleLength,
      };
    })
    .filter((candidate) => candidate.eligible);

  const parent = candidates.map((_, index) => index);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const pairs = [];
  let compared = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      if (compared >= maxPairs) break;
      compared += 1;
      const a = candidates[i];
      const b = candidates[j];
      if (a.normalizedTitle === b.normalizedTitle) {
        union(i, j);
        pairs.push({ a, b, ...titleSimilarity(a.normalizedTitle, b.normalizedTitle) });
        continue;
      }
      const similarity = titleSimilarity(a.normalizedTitle, b.normalizedTitle);
      if (similarity.score >= threshold) {
        union(i, j);
        pairs.push({ a, b, ...similarity });
      }
    }
    if (compared >= maxPairs) break;
  }

  const groupsByRoot = new Map();
  for (let i = 0; i < candidates.length; i += 1) {
    const root = find(i);
    if (!groupsByRoot.has(root)) groupsByRoot.set(root, []);
    groupsByRoot.get(root).push(candidates[i]);
  }

  const groups = [];
  const byIndex = new Map();
  for (const members of groupsByRoot.values()) {
    if (members.length < 2) continue;
    members.sort((a, b) => a.index - b.index);
    const memberPairs = pairs.filter((pair) => members.some((m) => m.index === pair.a.index)
      && members.some((m) => m.index === pair.b.index));
    const best = memberPairs.reduce((acc, pair) => (pair.score > acc.score ? pair : acc), memberPairs[0]);
    const group = {
      ids: members.map((m) => m.id).filter(Boolean),
      paths: members.map((m) => m.path).filter(Boolean),
      score: best?.score ?? 1,
      normalizedTitle: best?.a.normalizedTitle ?? members[0].normalizedTitle,
      reason: best?.reason ?? 'dice',
    };
    groups.push(group);
    for (const member of members) byIndex.set(member.index, group);
  }
  groups.sort((a, b) => a.paths.join('|').localeCompare(b.paths.join('|'), 'en'));
  for (const group of groups) group.ids.sort((a, b) => String(a).localeCompare(String(b), 'en'));
  for (const group of groups) group.paths.sort((a, b) => String(a).localeCompare(String(b), 'en'));

  const assignments = new Map();
  for (const [index, group] of byIndex) {
    assignments.set(index, group.paths[0] ?? group.ids[0]);
  }
  return { groups, assignments, comparedPairs: compared };
}
