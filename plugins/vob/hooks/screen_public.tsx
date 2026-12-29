// The public word store. Its content is written by other people: drawn as Text only, never in a prompt.
import { clean, firstResult, makeRequests, type Ctx, type Failure } from './api'
import { Action, diffText, ErrorView, Meaning, type MeaningView, type RenderCtx, type Screen } from './views'

type Item = { id: string; text: string; language: string | null; pronunciation: string | null; definition: string | null }
type PublicWord = {
  wordId: string
  text: string
  language: string | null
  pronunciation: string | null
  version: string
  truncated: boolean
  meanings: MeaningView[]
}
type Question = { wordId: string; language: string | null; partOfSpeech: string | null; stem: string; nativeMeaning: string | null }
type Answer = {
  outcome: 'correct' | 'incorrect' | 'synonym' | 'skipped'
  accepted?: string[]
  diff?: { type: 'same' | 'del' | 'ins'; text: string }[]
}
type Copied = {
  status: 'created' | 'meanings_added' | 'duplicate'
  added?: number
  skipped?: number
  word?: { text: string; meanings: MeaningView[] }
}

type Practice = {
  /** What `practice_public_words` was asked, to start the next round. */
  args: Record<string, unknown>
  questions: Question[] | null
  index: number
  correct: number
  text: string
  answer: Answer | null
  isSending: boolean
}

let view: 'list' | 'detail' | 'duplicate' | 'practice' = 'list'
let q = ''
let language = ''
let items: Item[] | null = null
let cursor: string | null = null
let word: PublicWord | null = null
let existing: Copied['word'] | null = null
let practice: Practice | null = null
let error: Failure | null = null
let notice = ''
const requests = makeRequests()

function show(ctx: Ctx, next: typeof view) {
  view = next
  error = null
  ctx.redraw()
}

function search(): Record<string, unknown> {
  return {
    ...(q.trim() ? { q: q.trim() } : {}),
    ...(language.trim() ? { language: language.trim().toLowerCase() } : {}),
  }
}

async function fetchList(ctx: Ctx, more = false) {
  if (!more) {
    items = null
    cursor = null
  }
  show(ctx, 'list')
  const args = { ...search(), ...(more && cursor ? { cursor } : {}) }
  const result = await requests.read<{ items: Item[]; nextCursor: string | null }>(ctx, 'list_public_words', args)
  if (!result) return
  if (result.ok) {
    items = [...(more ? (items ?? []) : []), ...result.data.items]
    cursor = result.data.nextCursor
  } else error = result
  ctx.redraw()
}

async function fail(ctx: Ctx, failure: Failure) {
  if (failure.code === 'not_found') {
    notice = 'Từ này không còn công khai, đã tải lại danh sách.'
    await fetchList(ctx)
    return ctx.focus('reload')
  }
  error = failure
  ctx.redraw()
}

async function openWord(ctx: Ctx, wordId: string) {
  word = null
  show(ctx, 'detail')
  const result = await requests.read<PublicWord>(ctx, 'get_public_word', { wordId })
  if (!result) return
  if (!result.ok) return fail(ctx, result)
  word = result.data
  ctx.redraw()
  await ctx.focus('copy')
}

async function backToList(ctx: Ctx) {
  const left = word?.wordId
  notice = ''
  await fetchList(ctx)
  await ctx.focus(left && items?.some((i) => i.id === left) ? `row-${left}` : 'reload')
}

async function copy(ctx: Ctx, target: PublicWord, onDuplicate?: 'add_meanings') {
  notice = ''
  error = null
  const item = { wordId: target.wordId, version: target.version, ...(onDuplicate ? { onDuplicate } : {}) }
  const result = await requests.write<{ results: unknown[] }>(ctx, 'copy_public_words', { items: [item] })
  if (!result) return
  const copied = firstResult<Copied>(result)
  if (!copied.ok) {
    if (copied.code !== 'public_word_changed') return fail(ctx, copied)
    await openWord(ctx, target.wordId)
    notice = 'Từ này vừa được sửa. Xem lại nội dung rồi sao chép.'
    return ctx.redraw()
  }
  const { data } = copied
  if (data.status === 'duplicate') {
    existing = data.word
    show(ctx, 'duplicate')
    return ctx.focus('dup-cancel')
  }
  ctx.toast(data.status === 'created' ? 'Đã sao chép vào thư viện.' : `Đã thêm ${data.added} nghĩa, bỏ qua ${data.skipped}.`)
  show(ctx, 'detail')
}

async function startPractice(ctx: Ctx, args: Record<string, unknown>) {
  const round: Practice = { args, questions: null, index: 0, correct: 0, text: '', answer: null, isSending: false }
  practice = round
  notice = ''
  show(ctx, 'practice')
  await ctx.focus('back')
  const result = await requests.read<{ questions: Question[] }>(ctx, 'practice_public_words', args)
  if (!result) return
  if (!result.ok) return fail(ctx, result)
  round.questions = result.data.questions
  ctx.redraw()
  if (round.questions.length) await ctx.focus('answer')
}

/** `text` null means the learner gives up on the word. */
async function answer(ctx: Ctx, text: string | null) {
  const round = practice
  const question = round?.questions?.[round.index]
  if (!round || !question || round.isSending) return
  if (text !== null && !text.trim()) {
    notice = 'Nhập câu trả lời hoặc bỏ qua.'
    return ctx.redraw()
  }
  notice = ''
  error = null
  round.isSending = true
  const result = await requests.write<Answer>(ctx, 'answer_public_practice',
    text === null ? { wordId: question.wordId, skipped: true } : { wordId: question.wordId, text: text.trim() })
  round.isSending = false
  if (!result || practice !== round) return
  if (!result.ok) return fail(ctx, result)
  round.answer = result.data
  if (result.data.outcome === 'correct') round.correct++
  ctx.redraw()
  await ctx.focus(result.data.outcome === 'synonym' ? 'answer' : 'next-question')
}

async function load(ctx: Ctx) {
  q = ''
  language = ''
  word = null
  notice = ''
  await fetchList(ctx)
}

function renderList(ctx: RenderCtx) {
  const { E } = ctx
  const submit = async () => {
    await fetchList(ctx)
    await ctx.focus('reload')
  }
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label={error ? 'Thử lại' : 'Tải lại'} hotkey="r" autoFocus onPress={() => fetchList(ctx)} />
        <Action E={E} id="find" label="Tìm" hotkey="f" onPress={() => ctx.focus('q')} />
        <Action E={E} id="practice" label="Luyện nhanh" hotkey="p" onPress={() => startPractice(ctx, search())} />
      </E.Box>
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      <E.Input key="q" label="Tìm" placeholder="một phần của từ" value={q} submitLabel="tìm"
        onInput={(v: string) => { q = v }} onSubmit={(v: string) => { q = v; return submit() }} />
      <E.Input key="language" label="Ngôn ngữ" placeholder="mã, ví dụ en" value={language} submitLabel="lọc"
        onInput={(v: string) => { language = v }} onSubmit={(v: string) => { language = v; return submit() }} />
      {error && <ErrorView E={E} error={error} />}
      {!items && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {items?.length === 0 && <E.Text dimColor>Không có từ nào.</E.Text>}
      {items?.map((item) => (
        <E.Button key={`row-${item.id}`} plain onPress={() => { notice = ''; return openWord(ctx, item.id) }}
          label={[clean(item.text), item.language ? `(${clean(item.language)})` : '', clean(item.definition).slice(0, 60)].filter(Boolean).join(' ')} />
      ))}
      {items && cursor && <Action E={E} id="more" label="Tải thêm" hotkey="m" onPress={() => fetchList(ctx, true)} />}
    </E.Box>
  )
}

function renderDetail(ctx: RenderCtx) {
  const { E } = ctx
  const w = word
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        {w && <Action E={E} id="copy" label="Sao chép" hotkey="c" onPress={() => copy(ctx, w)} />}
        <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => backToList(ctx)} />
        {w && <Action E={E} id="practice" label="Luyện từ này" hotkey="p" onPress={() => startPractice(ctx, { wordId: w.wordId })} />}
      </E.Box>
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {error && <ErrorView E={E} error={error} />}
      {!w && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {w && (
        <E.Box flexDirection="column">
          <E.Text bold>{clean(w.text)} {clean(w.pronunciation)} {w.language ? `(${clean(w.language)})` : ''}</E.Text>
          {w.truncated && (
            <E.Text color="warning">⚠ Chỉ hiện 10 nghĩa đầu. Sao chép lấy mọi nghĩa, kể cả phần không hiện.</E.Text>
          )}
          {w.meanings.map((m, i) => <Meaning E={E} key={`sense-${i}`} meaning={m} number={i + 1} />)}
        </E.Box>
      )}
    </E.Box>
  )
}

function renderDuplicate(ctx: RenderCtx) {
  const { E } = ctx
  const back = () => {
    show(ctx, 'detail')
    return ctx.focus('copy')
  }
  return (
    <E.Box flexDirection="column">
      <E.Text color="warning">⚠ Bạn đã có từ "{clean(existing?.text)}".</E.Text>
      <E.Box columnGap={1}>
        <Action E={E} id="dup-cancel" label="Huỷ" hotkey="n" onPress={back} />
        <Action E={E} id="dup-add" label="Thêm nghĩa" hotkey="y" onPress={() => copy(ctx, word!, 'add_meanings')} />
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      <E.Text dimColor>Từ bạn đang có (sửa ở mục Từ vựng):</E.Text>
      {existing?.meanings.map((m, i) => <Meaning E={E} key={`own-${i}`} meaning={m} number={i + 1} />)}
    </E.Box>
  )
}

function renderPractice(ctx: RenderCtx) {
  const { E } = ctx
  const p = practice!
  const question = p.questions?.[p.index]
  const result = p.answer
  const isOpen = !result || result.outcome === 'synonym'
  const next = async () => {
    p.index++
    p.text = ''
    p.answer = null
    notice = ''
    ctx.redraw()
    await ctx.focus(p.index < p.questions!.length ? 'answer' : 'again')
  }
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => backToList(ctx)} />
        {question && isOpen && <Action E={E} id="skip" label="Bỏ qua" hotkey="s" onPress={() => answer(ctx, null)} />}
        {question && !isOpen && <Action E={E} id="next-question" label="Câu tiếp" hotkey="n" onPress={next} />}
      </E.Box>
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {error && <ErrorView E={E} error={error} />}
      {!p.questions && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {p.questions?.length === 0 && <E.Text dimColor>Không có câu nào để luyện.</E.Text>}
      {p.questions && p.questions.length > 0 && !question && (
        <E.Box flexDirection="column">
          <E.Text bold>Đúng {p.correct}/{p.questions.length}</E.Text>
          <Action E={E} id="again" label="Luyện tiếp" hotkey="a" onPress={() => startPractice(ctx, p.args)} />
        </E.Box>
      )}
      {question && (
        <E.Box flexDirection="column">
          <E.Text dimColor>Câu {p.index + 1}/{p.questions!.length} {clean(question.partOfSpeech)} {clean(question.language)}</E.Text>
          <E.Text bold>{clean(question.stem, true)}</E.Text>
          {question.nativeMeaning && <E.Text>{clean(question.nativeMeaning, true)}</E.Text>}
          {isOpen && (
            <E.Input key="answer" label="Trả lời" value={p.text} submitLabel="kiểm tra"
              onInput={(v: string) => { p.text = v }}
              onSubmit={(v: string) => { p.text = v; return answer(ctx, v) }} />
          )}
          {result?.outcome === 'synonym' && <E.Text color="warning">⚠ Đó là từ đồng nghĩa, thử từ khác.</E.Text>}
          {result?.outcome === 'correct' && <E.Text color="success">✓ Đúng</E.Text>}
          {result?.outcome === 'incorrect' && <E.Text color="error">✗ Chưa đúng: {clean(p.text)}</E.Text>}
          {result?.outcome === 'skipped' && <E.Text dimColor>Đã bỏ qua</E.Text>}
          {result?.diff && (
            <E.Text>
              So sánh: {diffText(result.diff)}
            </E.Text>
          )}
          {result?.accepted && <E.Text>Đáp án: {result.accepted.map((a) => clean(a)).join(', ')}</E.Text>}
        </E.Box>
      )}
    </E.Box>
  )
}

function render(ctx: RenderCtx) {
  if (view === 'detail') return renderDetail(ctx)
  if (view === 'duplicate') return renderDuplicate(ctx)
  if (view === 'practice') return renderPractice(ctx)
  return renderList(ctx)
}

export const publicScreen: Screen = { load, render }
