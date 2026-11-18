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
