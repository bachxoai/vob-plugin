// Add and edit form of one word; screen_words.tsx opens it and gets control back through `done`.
import { clean, firstResult, makeRequests, type Ctx, type Failure } from './api'
import { PART_OF_SPEECH_CODES } from './shared'
import { Action, ErrorView, PUBLIC_NOTICE, type RenderCtx } from './views'

export type Topic = { topicId: string; name: string }

export type Word = {
  id: string
  text: string
  language: string | null
  pronunciation: string | null
  contextSentence: string | null
  source: string | null
  topics: { id: string; name: string }[]
  isDraft: boolean
  isSuspended: boolean
  isHard: boolean
  meanings: {
    id: string
    level: number | null
    partOfSpeech: string | null
    definition: string | null
    nativeMeaning: string | null
    examples: string[]
    collocations: string[]
    synonyms: { text: string }[]
    antonyms: { text: string }[]
  }[]
}

/** Called when the form is left; `wordId` is the word to show, null for the list. */
export type Done = (ctx: Ctx, wordId: string | null) => unknown

const WORD_FIELDS = [
  ['text', 'Từ'],
  ['language', 'Ngôn ngữ (mã)'],
  ['pronunciation', 'Phát âm'],
  ['contextSentence', 'Câu ngữ cảnh'],
  ['source', 'Nguồn'],
] as const

const MEANING_FIELDS = [
  ['partOfSpeech', 'Từ loại'],
  ['definition', 'Định nghĩa'],
  ['nativeMeaning', 'Nghĩa tiếng mẹ đẻ'],
  ['examples', 'Ví dụ (a|b)'],
  ['collocations', 'Kết hợp từ (a|b)'],
  ['synonyms', 'Đồng nghĩa (a|b)'],
  ['antonyms', 'Trái nghĩa (a|b)'],
] as const

const LIST_FIELDS = new Set<string>(['examples', 'collocations', 'synonyms', 'antonyms'])
const MAX_MEANINGS = 10

type MeaningDraft = Record<(typeof MEANING_FIELDS)[number][0], string> & { id?: string }
type Draft = Record<(typeof WORD_FIELDS)[number][0], string> & {
  topics: string
  topicIds: string[]
  meanings: MeaningDraft[]
}

type Form = {
  draft: Draft
  /** The word as loaded; only what differs from it is sent. Null when adding. */
  original: Draft | null
  wordId: string | null
  topics: Topic[]
  duplicate: { wordId: string; text: string; allMeaningsExist: boolean } | null
}

let form: Form | null = null
let error: Failure | null = null
let notice = ''
let isSaving = false
let done: Done = () => {}
const requests = makeRequests()

const emptyMeaning = (): MeaningDraft => ({
  partOfSpeech: '', definition: '', nativeMeaning: '', examples: '', collocations: '', synonyms: '', antonyms: '',
})

const emptyDraft = (): Draft => ({
  text: '', language: '', pronunciation: '', contextSentence: '', source: '',
  topics: '', topicIds: [], meanings: [emptyMeaning()],
})

const joined = (items: (string | { text: string })[]) =>
  items.map((i) => clean(typeof i === 'string' ? i : i.text)).join(' | ')

const split = (value: string) => value.split('|').map((s) => s.trim()).filter(Boolean)

const toDraft = (word: Word): Draft => ({
  text: clean(word.text),
  language: clean(word.language),
  pronunciation: clean(word.pronunciation),
  contextSentence: clean(word.contextSentence, true),
  source: clean(word.source, true),
  topics: '',
  topicIds: word.topics.map((t) => t.id),
  meanings: word.meanings.map((m) => ({
    id: m.id,
    partOfSpeech: clean(m.partOfSpeech),
    definition: clean(m.definition, true),
    nativeMeaning: clean(m.nativeMeaning, true),
    examples: joined(m.examples),
    collocations: joined(m.collocations),
    synonyms: joined(m.synonyms),
    antonyms: joined(m.antonyms),
  })),
})

async function start(ctx: Ctx, next: Form, onDone: Done) {
  requests.reset()
  form = next
  error = null
  notice = ''
  done = onDone
  ctx.redraw()
  await ctx.focus('save')
}

export async function openAdd(ctx: Ctx, onDone: Done) {
  await start(ctx, { draft: emptyDraft(), original: null, wordId: null, topics: [], duplicate: null }, onDone)
}

export async function openEdit(ctx: Ctx, word: Word, onDone: Done) {
  const next: Form = { draft: toDraft(word), original: toDraft(word), wordId: word.id, topics: [], duplicate: null }
  await start(ctx, next, onDone)
  const result = await requests.read<{ topics: Topic[] }>(ctx, 'list_topics')
  if (!result) return
  if (result.ok) next.topics = result.data.topics
  else error = result
  ctx.redraw()
}

/** Non-blank values only, lists split: what `add_word` and a new meaning take. */
function filled(values: Record<string, unknown>, names: readonly (readonly [string, string])[]) {
  const out: Record<string, unknown> = {}
  for (const [name] of names) {
    const value = String(values[name] ?? '').trim()
    if (value) out[name] = LIST_FIELDS.has(name) ? split(value) : value
  }
  return out
}

/** Changed values only; `""` or `[]` clears the field. */
function changed(next: Record<string, unknown>, old: Record<string, unknown>, names: readonly (readonly [string, string])[]) {
  const out: Record<string, unknown> = {}
  for (const [name] of names) {
    const value = String(next[name]).trim()
    if (value !== String(old[name]).trim()) out[name] = LIST_FIELDS.has(name) ? split(value) : value
  }
  return out
}

/** The `edit_word` arguments, or null when nothing changed. */
function edits({ draft, original, wordId }: Form): Record<string, unknown> | null {
  const word = changed(draft, original!, WORD_FIELDS)
  const sameTopics = [...draft.topicIds].sort().join() === [...original!.topicIds].sort().join()
  if (!sameTopics) word.topicIds = draft.topicIds
  const meanings = draft.meanings.flatMap((m) => {
    const old = original!.meanings.find((o) => o.id === m.id)
    if (!m.id || !old) {
      const added = filled(m, MEANING_FIELDS)
      return Object.keys(added).length ? [added] : []
    }
    const diff = changed(m, old, MEANING_FIELDS)
    return Object.keys(diff).length ? [{ id: m.id, ...diff }] : []
  })
  if (meanings.length) word.meanings = meanings
  return Object.keys(word).length ? { wordId, ...word } : null
}

function badPartOfSpeech({ draft, original }: Form): string {
  const bad = draft.meanings.find((m) => {
    const value = m.partOfSpeech.trim()
    const old = original?.meanings.find((o) => o.id === m.id)?.partOfSpeech
    return value && value !== old && !PART_OF_SPEECH_CODES.includes(value)
  })
  return bad ? `Từ loại "${bad.partOfSpeech}" không hợp lệ.` : ''
}

type Added = {
  status: 'created' | 'meanings_added' | 'duplicate'
  wordId?: string
  added?: number
  skipped?: number
  word?: { wordId: string; text: string }
  allMeaningsExist?: boolean
}

async function save(ctx: Ctx, onDuplicate?: 'add_meanings') {
  const current = form
  if (!current || isSaving) return
  error = null
  notice = badPartOfSpeech(current)
  if (notice) return ctx.redraw()

  let args: Record<string, unknown> | null
  if (current.original) {
    args = edits(current)
    if (!args) {
      notice = 'Không có thay đổi.'
      return ctx.redraw()
    }
  } else {
    const { draft } = current
    const topics = split(draft.topics)
    const item = {
      word: { ...filled(draft, WORD_FIELDS), ...(topics.length ? { topics } : {}) },
      meanings: draft.meanings.map((m) => filled(m, MEANING_FIELDS)),
      ...(onDuplicate ? { onDuplicate } : {}),
    }
    args = { items: [item] }
  }

  isSaving = true
  ctx.redraw()
  const result = await requests.write<any>(ctx, current.original ? 'edit_word' : 'add_word', args)
  isSaving = false
  if (!result || form !== current) return ctx.redraw()

  if (current.original) {
    if (result.ok) {
      ctx.toast('Đã lưu từ.')
      return done(ctx, current.wordId)
    }
    // Deleted elsewhere: back to the list, which reloads.
    if (result.code === 'not_found') return done(ctx, null)
    error = result
    return ctx.redraw()
  }

  const added = firstResult<Added>(result)
  if (!added.ok) {
    error = added
    return ctx.redraw()
  }
  const { data } = added
  if (data.status === 'duplicate') {
    current.duplicate = { wordId: data.word!.wordId, text: data.word!.text, allMeaningsExist: !!data.allMeaningsExist }
    ctx.redraw()
    return ctx.focus('dup-cancel')
  }
  ctx.toast(data.status === 'created' ? 'Đã lưu từ.' : `Đã thêm ${data.added} nghĩa, bỏ qua ${data.skipped}.`)
  return done(ctx, data.wordId!)
}

export function renderForm(ctx: RenderCtx) {
  const { E } = ctx
  const current = form
  if (!current) return null
  const { draft, original, duplicate } = current

  if (duplicate) {
    return (
      <E.Box flexDirection="column">
        <E.Text color="warning">⚠ Bạn đã có từ "{clean(duplicate.text)}".</E.Text>
        {duplicate.allMeaningsExist && <E.Text dimColor>Mọi nghĩa vừa nhập đã có.</E.Text>}
        <E.Box columnGap={1} flexWrap="wrap">
          <Action E={E} id="dup-cancel" label="Huỷ" hotkey="n"
            onPress={() => { current.duplicate = null; ctx.redraw(); return ctx.focus('save') }} />
          <Action E={E} id="dup-add" label="Thêm nghĩa" hotkey="y" onPress={() => save(ctx, 'add_meanings')} />
          <Action E={E} id="dup-open" label="Mở từ cũ" hotkey="o" onPress={() => done(ctx, duplicate.wordId)} />
        </E.Box>
        {error && <ErrorView E={E} error={error} />}
      </E.Box>
    )
  }

  const input = (key: string, label: string, target: Record<string, any>, name: string) => (
    <E.Input key={key} label={label} value={target[name]} submitLabel="xong"
      onInput={(v: string) => { target[name] = v }}
      onSubmit={(v: string) => { target[name] = v; ctx.redraw(); return ctx.focus('save') }} />
  )

  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="save" label={isSaving ? 'Đang lưu…' : 'Lưu'} hotkey="s" onPress={() => save(ctx)} />
        {draft.meanings.length < MAX_MEANINGS && (
          <Action E={E} id="add-meaning" label="Thêm nghĩa" hotkey="m"
            onPress={() => { draft.meanings.push(emptyMeaning()); ctx.redraw(); return ctx.focus(`m${draft.meanings.length - 1}-partOfSpeech`) }} />
        )}
        <Action E={E} id="cancel" label="Huỷ" hotkey="b" onPress={() => { requests.reset(); isSaving = false; return done(ctx, current.wordId) }} />
      </E.Box>
      <E.Text dimColor>{PUBLIC_NOTICE}</E.Text>
      {error && <ErrorView E={E} error={error} />}
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {WORD_FIELDS.map(([name, label]) => input(`f-${name}`, label, draft, name))}
      {!original && input('f-topics', 'Chủ đề (a|b)', draft, 'topics')}
      {original && current.topics.map((t) => (
        <E.Button key={`topic-${t.topicId}`} plain
          label={`${draft.topicIds.includes(t.topicId) ? '[x]' : '[ ]'} ${clean(t.name)}`}
          onPress={() => {
            draft.topicIds = draft.topicIds.includes(t.topicId)
              ? draft.topicIds.filter((id) => id !== t.topicId)
              : [...draft.topicIds, t.topicId]
            ctx.redraw()
          }} />
      ))}
      <E.Text dimColor>Từ loại: {PART_OF_SPEECH_CODES.join(', ')}</E.Text>
      {draft.meanings.map((m, i) => (
        <E.Box key={`meaning-${i}`} flexDirection="column" marginTop={1}>
          <E.Text bold color="claude">Nghĩa {i + 1}</E.Text>
          {MEANING_FIELDS.map(([name, label]) => input(`m${i}-${name}`, label, m, name))}
          {!m.id && draft.meanings.length > 1 && (
            <E.Button key={`drop-${i}`} label={`Bỏ nghĩa ${i + 1}`}
              onPress={() => { draft.meanings.splice(i, 1); ctx.redraw(); return ctx.focus('save') }} />
          )}
        </E.Box>
      ))}
    </E.Box>
  )
}
