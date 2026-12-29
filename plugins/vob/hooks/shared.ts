// ISO 639-1 codes, copied from vob packages/shared/src/languages.ts (the mod cannot import @vob/shared).
export const LANGUAGE_CODES: readonly string[] = [
  'aa', 'ab', 'ae', 'af', 'ak', 'am', 'an', 'ar', 'as', 'av', 'ay', 'az',
  'ba', 'be', 'bg', 'bi', 'bm', 'bn', 'bo', 'br', 'bs', 'ca', 'ce', 'ch',
  'co', 'cr', 'cs', 'cu', 'cv', 'cy', 'da', 'de', 'dv', 'dz', 'ee', 'el',
  'en', 'eo', 'es', 'et', 'eu', 'fa', 'ff', 'fi', 'fj', 'fo', 'fr', 'fy',
  'ga', 'gd', 'gl', 'gn', 'gu', 'gv', 'ha', 'he', 'hi', 'ho', 'hr', 'ht',
  'hu', 'hy', 'hz', 'ia', 'id', 'ie', 'ig', 'ii', 'ik', 'io', 'is', 'it',
  'iu', 'ja', 'jv', 'ka', 'kg', 'ki', 'kj', 'kk', 'kl', 'km', 'kn', 'ko',
  'kr', 'ks', 'ku', 'kv', 'kw', 'ky', 'la', 'lb', 'lg', 'li', 'ln', 'lo',
  'lt', 'lu', 'lv', 'mg', 'mh', 'mi', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt',
  'my', 'na', 'nb', 'nd', 'ne', 'ng', 'nl', 'nn', 'no', 'nr', 'nv', 'ny',
  'oc', 'oj', 'om', 'or', 'os', 'pa', 'pi', 'pl', 'ps', 'pt', 'qu', 'rm',
  'rn', 'ro', 'ru', 'rw', 'sa', 'sc', 'sd', 'se', 'sg', 'si', 'sk', 'sl',
  'sm', 'sn', 'so', 'sq', 'sr', 'ss', 'st', 'su', 'sv', 'sw', 'ta', 'te',
  'tg', 'th', 'ti', 'tk', 'tl', 'tn', 'to', 'tr', 'ts', 'tt', 'tw', 'ty',
  'ug', 'uk', 'ur', 'uz', 've', 'vi', 'vo', 'wa', 'wo', 'xh', 'yi', 'yo',
  'za', 'zh', 'zu',
]

// Copied from vob packages/shared/src/part-of-speech.ts.
export const PART_OF_SPEECH_CODES: readonly string[] = [
  'noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'interjection',
  'determiner', 'article', 'numeral', 'particle', 'auxiliary verb', 'modal verb', 'phrasal verb',
  'idiom', 'phrase', 'prefix', 'suffix', 'abbreviation',
]

// The CSV template and its limits, from vob apps/web/src/lib/schemas/csv-import.ts.
export const CSV_COLUMNS: readonly string[] = [
  'text', 'language', 'pronunciation', 'contextSentence', 'source', 'topics', 'partOfSpeech',
  'definition', 'nativeMeaning', 'examples', 'collocations', 'synonyms', 'antonyms',
]
export const MAX_CSV_ROWS = 500
export const MAX_CSV_BYTES = 1_048_576

// Copied from vob packages/shared/src/typed-answer.ts (CORE-02 4.2.4).
const unify = (input: string) =>
  input.normalize('NFC').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()

export function normalizeText(input: string): string {
  return unify(input.toLowerCase())
}

export type DiffSegment = { type: 'same' | 'del' | 'ins'; text: string }

/** Levenshtein table over code points, ignoring case. */
function distances(typed: string[], answer: string[]): number[][] {
  const table = [[0, ...answer.map((_, j) => j + 1)]]
  for (let i = 1; i <= typed.length; i++) {
    const row = [i]
    for (let j = 1; j <= answer.length; j++) {
      const cost = typed[i - 1]!.toLowerCase() === answer[j - 1]!.toLowerCase() ? 0 : 1
      row.push(Math.min(table[i - 1]![j - 1]! + cost, table[i - 1]![j]! + 1, row[j - 1]! + 1))
    }
    table.push(row)
  }
  return table
}

/** `del` is typed but not wanted, `ins` is wanted but not typed. */
function segmentsOf(typed: string[], answer: string[], table: number[][]): DiffSegment[] {
  const steps: DiffSegment[] = []
  let i = typed.length
  let j = answer.length
  // Walked backwards: a substitution pushes `ins` first so it reads `del` then `ins`.
  while (i > 0 || j > 0) {
    const same = i > 0 && j > 0 && typed[i - 1]!.toLowerCase() === answer[j - 1]!.toLowerCase()
    if (same && table[i]![j] === table[i - 1]![j - 1]) {
      steps.push({ type: 'same', text: typed[--i]! })
      j--
    } else if (i > 0 && j > 0 && table[i]![j] === table[i - 1]![j - 1]! + 1) {
      steps.push({ type: 'ins', text: answer[--j]! }, { type: 'del', text: typed[--i]! })
    } else if (i > 0 && table[i]![j] === table[i - 1]![j]! + 1) {
      steps.push({ type: 'del', text: typed[--i]! })
    } else {
      steps.push({ type: 'ins', text: answer[--j]! })
    }
  }
  // Neighbouring edits are grouped so that a wrong stretch reads as one `del` and one `ins`.
  const segments: DiffSegment[] = []
  let removed = ''
  let added = ''
  const flush = () => {
    if (removed) segments.push({ type: 'del', text: removed })
    if (added) segments.push({ type: 'ins', text: added })
    removed = added = ''
  }
  for (const step of steps.reverse()) {
    if (step.type === 'del') removed += step.text
    else if (step.type === 'ins') added += step.text
    else {
      flush()
      const last = segments.at(-1)
      if (last?.type === 'same') last.text += step.text
      else segments.push({ ...step })
    }
  }
  flush()
  return segments
}

/**
 * Whether the typed text is one of the accepted answers; if not, how it differs from the closest
 * one (the first on a tie).
 */
export function checkTyped(typed: string, accepted: string[]): { exact: boolean; diff: DiffSegment[] } {
  const normalized = normalizeText(typed)
  if (accepted.some((answer) => normalizeText(answer) === normalized)) return { exact: true, diff: [] }
  const own = Array.from(unify(typed))
  let best: { distance: number; answer: string[]; table: number[][] } | undefined
  for (const candidate of accepted) {
    const answer = Array.from(unify(candidate))
    const table = distances(own, answer)
    const distance = table[own.length]![answer.length]!
    if (!best || distance < best.distance) best = { distance, answer, table }
  }
  return { exact: false, diff: best ? segmentsOf(own, best.answer, best.table) : [] }
}
