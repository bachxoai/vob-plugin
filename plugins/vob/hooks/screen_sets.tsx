// Exercise sets: the list, the request for a new one, the attempts of a set and doing one.
import { clean, isRetryable, type Ctx, type Failure } from './api'
import { resetWork, workView } from './graded'
import { Explanation, focusKey, questionView, resetQuestion } from './question'
import { setReducer, type AnswerBody, type AnswerResult, type ExerciseSet, type SetAction, type SetState } from './run'
import { checkTyped } from './shared'
import { Action, day, ErrorView, type RenderCtx, type Screen } from './views'

type Summary = {
  id: string
  title: string | null
  topics: string[]
  createdAt: string
  questionCount: number
  answeredCount: number
  correctCount: number
  pendingCount: number
  autoCount: number
}
type Attempt = { id: string; number: number; finishedAt: string | null; answeredCount: number; pendingCount: number; correctCount: number; autoCount: number }
type Detail = { id: string; title: string | null; createdAt: string; questionCount: number; openAttemptId: string | null; attempts: Attempt[] }

/** The ten exercise types of a set, as vob apps/web/src/lib/exercise-sets/prompt.ts lists them. */
const SET_TYPES = ['E2', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E13']
const MAX_COUNT = 50

let view: 'list' | 'create' | 'detail' | 'confirm' | 'take' = 'list'
let sets: Summary[] | null = null
let cursor: string | null = null
let setId = ''
let detail: Detail | null = null
let doomed: Attempt | null = null
let attemptId = ''
let state: SetState = { view: 'loading' }
let topics: { topicId: string; name: string }[] | null = null
let chosenTopics = new Set<string>()
let types = new Set(SET_TYPES)
let count = '20'
let error: Failure | null = null
let notice = ''
let isStarting = false
let generation = 0

const dispatch = (action: SetAction) => {
  state = setReducer(state, action)
}

function show(ctx: Ctx, next: typeof view) {
  view = next
  error = null
  ctx.redraw()
}

async function fetchList(ctx: Ctx, more = false) {
  const mine = ++generation
  if (!more) {
    sets = null
    cursor = null
  }
  show(ctx, 'list')
  const result = await ctx.call<{ sets: Summary[]; nextCursor: string | null }>('list_sets', more && cursor ? { cursor } : {})
  if (mine !== generation) return
  if (result.ok) {
    sets = [...(more ? (sets ?? []) : []), ...result.data.sets]
    cursor = result.data.nextCursor
  } else error = result
  ctx.redraw()
}

async function openCreate(ctx: Ctx) {
  const mine = ++generation
  notice = ''
  topics = null
  show(ctx, 'create')
  await ctx.focus('create')
  const result = await ctx.call<{ topics: { topicId: string; name: string }[] }>('list_topics')
  if (mine !== generation) return
  if (result.ok) topics = result.data.topics
  else error = result
  ctx.redraw()
}

async function create(ctx: Ctx) {
  const n = Number(count.trim())
  notice = !Number.isInteger(n) || n < 1 || n > MAX_COUNT
    ? `Số câu từ 1 đến ${MAX_COUNT}.`
    : types.size === 0 ? 'Chọn ít nhất một dạng câu.' : ''
  if (notice) return ctx.redraw()
  // Names, not ids: the agent filters by name. Cleaned to one line and JSON encoded.
  const names = (topics ?? []).filter((t) => chosenTopics.has(t.topicId)).map((t) => clean(t.name))
  await ctx.fillPrompt(`/vob:create-set ${JSON.stringify({
    count: n,
    types: types.size < SET_TYPES.length ? SET_TYPES.filter((t) => types.has(t)) : undefined,
    topics: names.length ? names : undefined,
  })}`)
}

async function openSet(ctx: Ctx, id: string) {
  const mine = ++generation
  setId = id
  detail = null
  notice = ''
  show(ctx, 'detail')
  const result = await ctx.call<Detail>('get_set', { setId: id })
  if (mine !== generation) return
  if (!result.ok && result.code === 'not_found') return gone(ctx)
  if (result.ok) detail = result.data
  else error = result
  ctx.redraw()
  await ctx.focus('back')
}

async function gone(ctx: Ctx) {
  await fetchList(ctx)
  notice = 'Bộ đề không còn tồn tại.'
  ctx.redraw()
  await ctx.focus('reload')
}

async function openAttempt(ctx: Ctx, id: string) {
  const mine = ++generation
  attemptId = id
  resetQuestion()
  resetWork()
  dispatch({ type: 'loading' })
  show(ctx, 'take')
  const result = await ctx.call<ExerciseSet>('get_set_attempt', { setId, attemptId: id })
  if (mine !== generation) return
  if (!result.ok && result.code === 'not_found') return openSet(ctx, setId)
  if (result.ok) dispatch({ type: 'loaded', set: result.data })
  else {
    error = result
    dispatch({ type: 'loadFailed' })
  }
  await settle(ctx)
}

/** Reads the result once the last question is done, else moves the focus. */
async function settle(ctx: Ctx): Promise<void> {
  ctx.redraw()
  if (state.view === 'ending') return openAttempt(ctx, attemptId)
  if (state.view === 'run') return ctx.focus(focusKey(state.run))
}

async function start(ctx: Ctx) {
  if (isStarting) return
  isStarting = true
  const mine = generation
  error = null
  const result = await ctx.call<{ id: string }>('start_set_attempt', { setId })
  isStarting = false
  if (mine !== generation) return
  if (result.ok) return openAttempt(ctx, result.data.id)
  // Started elsewhere: the list of attempts shows it.
  if (result.code === 'attempt_open') return openSet(ctx, setId)
  error = result
  ctx.redraw()
}

async function remove(ctx: Ctx) {
  const target = doomed
  if (!target) return
  doomed = null
  const mine = generation
  const result = await ctx.call('delete_set_attempt', { setId, attemptId: target.id })
  if (mine !== generation) return
  // One already gone counts as deleted.
  if (!result.ok && result.code !== 'not_found') {
    doomed = target
    error = result
    return ctx.redraw()
  }
  ctx.toast(`Đã xoá lượt ${target.number}.`)
  await openSet(ctx, setId)
}

async function send(ctx: Ctx, questionId: string, body: AnswerBody) {
  if (state.view !== 'run' || state.run.phase !== 'question') return
  const { run } = state
  const question = run.queue[run.index]!
  const status = run.answer?.status
  if (question.id !== questionId || status === 'sending' || status === 'saved') return
  const sent = run.answer?.body ?? body
  const mine = generation
  error = null
  dispatch({ type: 'send', questionId, body: sent })
  ctx.redraw()
  const result = await ctx.call<AnswerResult>('answer_set_question', { setId, attemptId, questionId, ...sent })
  if (mine !== generation) return
  if (result.ok) {
    dispatch({ type: 'answered', questionId, result: result.data })
    if (question.prompt?.kind === 'written' && !sent.skipped) ctx.toast('Đã lưu, chờ chấm.')
    return settle(ctx)
  }
  if (result.code === 'not_found') return openSet(ctx, setId)
  error = result
  dispatch({ type: 'sendFailed', questionId, keep: isRetryable(result.code) })
  ctx.redraw()
}

async function load(ctx: Ctx) {
  // A run in memory goes on.
  if (view === 'take' && state.view === 'run') return settle(ctx)
  if (view === 'take') return openAttempt(ctx, attemptId)
  if (view === 'detail' || view === 'confirm') return openSet(ctx, setId)
  if (view === 'create') return openCreate(ctx)
  return fetchList(ctx)
}

const titleOf = (set: { title: string | null; createdAt: string }) => (set.title ? clean(set.title) : `Bộ đề ${day(set.createdAt)}`)

function renderList(ctx: RenderCtx) {
  const { E } = ctx
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label={error ? 'Thử lại' : 'Tải lại'} hotkey="r" autoFocus onPress={() => fetchList(ctx)} />
        <Action E={E} id="new-set" label="Tạo bộ đề" hotkey="a" onPress={() => openCreate(ctx)} />
      </E.Box>
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {error && <ErrorView E={E} error={error} />}
      {!sets && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {sets?.length === 0 && <E.Text dimColor>Chưa có bộ đề.</E.Text>}
      {sets?.map((s) => (
        <E.Button key={`row-${s.id}`} plain onPress={() => openSet(ctx, s.id)}
          label={`${titleOf(s)} · ${s.answeredCount}/${s.questionCount} câu${s.autoCount ? ` · đúng ${s.correctCount}/${s.autoCount}` : ''}${s.pendingCount ? ' · chờ chấm' : ''}`} />
      ))}
      {sets && cursor && <Action E={E} id="more" label="Tải thêm" hotkey="m" onPress={() => fetchList(ctx, true)} />}
    </E.Box>
  )
}

function renderCreate(ctx: RenderCtx) {
  const { E } = ctx
  const toggle = (set: Set<string>, value: string) => {
    if (!set.delete(value)) set.add(value)
    ctx.redraw()
  }
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => fetchList(ctx)} />
        <Action E={E} id="create" label="Nhờ agent tạo" hotkey="a" onPress={() => create(ctx)} />
      </E.Box>
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {error && <ErrorView E={E} error={error} />}
      <E.Input key="count" label="Số câu" value={count} submitLabel="tạo"
        onInput={(v: string) => { count = v }}
        onSubmit={(v: string) => { count = v; return create(ctx) }} />
      <E.Text dimColor>Dạng câu:</E.Text>
      <E.Box columnGap={2} flexWrap="wrap">
        {SET_TYPES.map((type) => (
          <E.Button key={`type-${type}`} plain label={`${types.has(type) ? '[x]' : '[ ]'} ${type}`} onPress={() => toggle(types, type)} />
        ))}
      </E.Box>
      <E.Text dimColor>Chủ đề (không chọn là mọi chủ đề):</E.Text>
      {!topics && !error && <E.Text dimColor>Đang tải…</E.Text>}
      <E.Box columnGap={2} flexWrap="wrap">
        {topics?.map((t) => (
          <E.Button key={`topic-${t.topicId}`} plain label={`${chosenTopics.has(t.topicId) ? '[x]' : '[ ]'} ${clean(t.name)}`}
            onPress={() => toggle(chosenTopics, t.topicId)} />
        ))}
      </E.Box>
    </E.Box>
  )
}

function renderDetail(ctx: RenderCtx) {
  const { E } = ctx
  const d = detail
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label="Tải lại" hotkey="r" autoFocus onPress={() => openSet(ctx, setId)} />
        <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => fetchList(ctx)} />
        {d && !d.openAttemptId && (
          <Action E={E} id="start" label={d.attempts.length ? 'Làm lại' : 'Làm bài'} hotkey="s" onPress={() => start(ctx)} />
        )}
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {!d && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {d && <E.Text bold>{titleOf(d)} · {d.questionCount} câu</E.Text>}
      {d?.attempts.length === 0 && <E.Text dimColor>Chưa làm lượt nào.</E.Text>}
      {d?.attempts.map((a) => (
        <E.Box key={`attempt-${a.id}`} columnGap={2} flexWrap="wrap">
          <E.Button key={`row-${a.id}`} plain onPress={() => openAttempt(ctx, a.id)}
            label={`Lượt ${a.number} · ${a.finishedAt === null ? 'làm tiếp' : 'xem kết quả'} · ${a.answeredCount}/${d.questionCount}${a.autoCount ? ` · đúng ${a.correctCount}/${a.autoCount}` : ''}${a.pendingCount ? ' · chờ chấm' : ''}`} />
          <E.Button key={`del-${a.id}`} label={`Xoá lượt ${a.number}`}
            onPress={() => { doomed = a; show(ctx, 'confirm'); return ctx.focus('keep') }} />
        </E.Box>
      ))}
    </E.Box>
  )
}

/** The label of one result, as the web client tones it; a written answer has no key to judge by. */
function verdict({ status, result }: ExerciseSet['questions'][number]): string {
  const { reveal, rating, outcome, answerText } = result!
  if (!reveal) return status === 'pending' ? 'Chờ chấm' : rating ? '' : 'Đã bỏ qua'
  // A right answer typed after the hint is stored as `partial` but reads as correct.
  const accepted = reveal.accepted ?? (reveal.correctText ? [reveal.correctText] : [])
  if (outcome === 'partial' && !(answerText && checkTyped(answerText, accepted).exact)) return '≈ Gần đúng'
  return rating === 'Again' ? '✗ Sai' : '✓ Đúng'
}

function renderResult(ctx: RenderCtx, set: ExerciseSet) {
  const { E } = ctx
  const auto = set.questions.filter((q) => q.prompt?.kind !== 'written')
  const correct = auto.filter((q) => q.result?.rating && q.result.rating !== 'Again').length
  return (
    <E.Box flexDirection="column">
      {auto.length > 0 && <E.Text bold>Tự chấm: đúng {correct}/{auto.length}</E.Text>}
      {workView(ctx, {
        pendingCount: set.questions.filter((q) => q.status === 'pending').length,
        suggestions: set.suggestions, canSuggest: set.canSuggest, target: ['set', setId, attemptId],
      })}
      {set.openAttemptId === null && <Action E={E} id="start" label="Làm lại" hotkey="s" onPress={() => start(ctx)} />}
      {set.questions.map((q) => {
        const r = q.result
        if (!r) return null
        return (
          <E.Box key={`result-${q.id}`} flexDirection="column" marginTop={1}>
            <E.Text bold>
              {q.position + 1}. {verdict(q)}
              {q.status === 'graded' ? ` · agent chấm ${r.rating}` : ''}
            </E.Text>
            {q.prompt && 'stem' in q.prompt && <E.Text>{clean(q.prompt.stem, true)}</E.Text>}
            {q.prompt && 'word' in q.prompt && <E.Text>{clean(q.prompt.word)}</E.Text>}
            <E.Text>Bạn trả lời: {r.answerText === null ? '(bỏ qua)' : clean(r.answerText, true)}</E.Text>
            {r.reveal?.correctText && <E.Text>Đáp án: {clean(r.reveal.correctText, true)}</E.Text>}
            {r.correctedText && <E.Text>Sửa: {clean(r.correctedText, true)}</E.Text>}
            {r.feedback && <E.Text>Nhận xét: {clean(r.feedback, true)}</E.Text>}
            {r.reveal && <Explanation E={E} explain={r.reveal.explain} />}
          </E.Box>
        )
      })}
    </E.Box>
  )
}

function renderTake(ctx: RenderCtx) {
  const { E } = ctx
  const s = state
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label="Tải lại" hotkey="r" autoFocus onPress={() => openAttempt(ctx, attemptId)} />
        <Action E={E} id="back" label="Các lượt" hotkey="q" onPress={() => openSet(ctx, setId)} />
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {(s.view === 'loading' || s.view === 'ending') && <E.Text dimColor>Đang tải…</E.Text>}
      {s.view === 'run' && (
        <E.Box flexDirection="column">
          <E.Text bold color="claude">{titleOf({ ...s.set, createdAt: '' })} · lượt {s.set.number} · {s.run.index + 1}/{s.run.queue.length}</E.Text>
          {questionView(ctx, s.run, {
            send: (id, body) => send(ctx, id, body),
            next: () => { dispatch({ type: 'next' }); return settle(ctx) },
          })}
        </E.Box>
      )}
      {s.view === 'result' && renderResult(ctx, s.set)}
    </E.Box>
  )
}

function render(ctx: RenderCtx) {
  const { E } = ctx
  if (view === 'create') return renderCreate(ctx)
  if (view === 'detail') return renderDetail(ctx)
  if (view === 'take') return renderTake(ctx)
  if (view === 'confirm') {
    return (
      <E.Box flexDirection="column">
        <E.Text color="warning">⚠ Xoá lượt {doomed?.number}? Câu trả lời và từ gợi ý của lượt này sẽ mất.</E.Text>
        <E.Box columnGap={1}>
          <Action E={E} id="keep" label="Giữ lại" hotkey="n" onPress={() => openSet(ctx, setId)} />
          <Action E={E} id="confirm" label="Xoá" hotkey="y" danger onPress={() => remove(ctx)} />
        </E.Box>
        {error && <ErrorView E={E} error={error} />}
      </E.Box>
    )
  }
  return renderList(ctx)
}

export const setsScreen: Screen = { load, render }
