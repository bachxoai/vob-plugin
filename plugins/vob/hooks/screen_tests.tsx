// Tests: the list, taking one with its clock, and the report of a submitted one.
import { askAgent, clean, isRetryable, type Ctx, type Failure } from './api'
import { resetWork, workView, type GradedAnswer } from './graded'
import { Explanation, focusKey, questionView, resetQuestion } from './question'
import {
  needsPrep, positionOf, testReducer, unansweredCount, type AnswerBody, type AnswerResult,
  type Prompt, type Question, type Reveal, type Suggestion, type Test, type TestAction, type TestRun,
  type TestState, type TestType,
} from './run'
import { Action, day, ErrorView, type RenderCtx, type Screen } from './views'

type Score = { correct: number; total: number }
type TestList = {
  inProgress: { id: string; type: TestType; createdAt: string; answeredCount: number; questionCount: number; remainingSeconds: number | null; isPaused: boolean }[]
  submitted: { id: string; type: TestType; submittedAt: string; score: Score; pendingCount: number }[]
  nextCursor: string | null
}
type WordRef = { wordId: string; word: string }
type Report = {
  testId: string
  type: TestType
  submittedAt: string
  score: Score
  levelScores: (Score & { level: number })[]
  previous: { submittedAt: string; score: Score } | null
  wrong: { questionId: string; word: string; correctText: string | null }[]
  relearn: WordRef[]
  missingData: (WordRef & { fields: string[] })[]
  answers: { questionId: string; word: string; prompt: Prompt | null; answerText: string | null; skipped: boolean; correct: boolean; reveal: Reveal }[]
  graded: GradedAnswer[]
  pending: { questionId: string; word: string; answerText: string | null }[]
  canSuggest: boolean
  suggestions: Suggestion[]
}

const TYPES: Record<TestType, string> = {
  weekly: 'Ôn tập tuần', retention: 'Kiểm tra ghi nhớ', hard_words: 'Luyện từ khó', custom: 'Thi tự chọn',
}
const TICK_MS = 1000
// How close to the deadline a `test_submitted` still counts as running out of time.
const TIME_UP_MARGIN_MS = 2000
const RELOAD_CODES = ['test_paused', 'test_not_started', 'question_cancelled', 'not_found']

let view: 'list' | 'take' | 'report' = 'list'
let list: TestList | null = null
let testId = ''
let state: TestState = { view: 'loading' }
let report: Report | null = null
let dialog: 'submit' | 'discard' | null = null
let error: Failure | null = null
let notice = ''
let presenting = ''
let deadline: number | null = null
let timer: { cancel(): void } | null = null
/** Bumped by `stopClock`: a tick of a cancelled timer changes nothing. */
let clock = 0
let isExpiring = false
/** `Continue` was used, so a reload does not show the preparation again. */
let continued = false
let generation = 0

const dispatch = (action: TestAction) => {
  state = testReducer(state, action)
}

function stopClock() {
  clock++
  timer?.cancel()
  timer = null
}

/** At most one timer, only while the clock of the shown test runs. */
function runClock(ctx: Ctx) {
  stopClock()
  if (view !== 'take' || state.view !== 'run' || state.run.paused || state.run.remaining === null || deadline === null) return
  const mine = clock
  timer = ctx.every(TICK_MS, () => void tick(ctx, mine))
}

async function arm(ctx: Ctx, seconds: number | null) {
  deadline = seconds === null ? null : (await ctx.now()) + seconds * 1000
}

async function tick(ctx: Ctx, mine: number) {
  const now = await ctx.now()
  if (mine !== clock || deadline === null) return
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000))
  dispatch({ type: 'tick', remaining })
  ctx.redraw()
  if (remaining === 0) await expire(ctx)
}

/** The clock reached zero. The server is read first: the test may be paused elsewhere. */
async function expire(ctx: Ctx) {
  if (isExpiring) return
  isExpiring = true
  stopClock()
  dialog = null
  const mine = generation
  try {
    const result = await ctx.call<Test>('get_test', { testId })
    if (mine !== generation) return
    if (!result.ok) return failLoad(ctx, result)
    const test = result.data
    if (test.status === 'paused') {
      dispatch({ type: 'paused', remaining: test.remainingSeconds })
      return ctx.redraw()
    }
    if (test.status !== 'submitted') {
      if (test.remainingSeconds) {
        await arm(ctx, test.remainingSeconds)
        return runClock(ctx)
      }
      const sent = await ctx.call('submit_test', { testId })
      if (mine !== generation) return
      if (!sent.ok && sent.code !== 'test_submitted') return failLoad(ctx, sent)
    }
    dispatch({ type: 'timeUp' })
    ctx.redraw()
    await ctx.focus('report')
  } finally {
    isExpiring = false
  }
}

function failLoad(ctx: Ctx, failure: Failure) {
  stopClock()
  error = failure
  dispatch({ type: 'loadFailed' })
  ctx.redraw()
}

async function fetchList(ctx: Ctx, more = false) {
  stopClock()
  const mine = ++generation
  view = 'list'
  error = null
  dialog = null
  const cursor = more ? list?.nextCursor : null
  if (!more) list = null
  ctx.redraw()
  const result = await ctx.call<TestList>('list_tests', cursor ? { cursor } : {})
  if (mine !== generation) return
  if (result.ok) {
    list = more && list
      ? { ...result.data, inProgress: list.inProgress, submitted: [...list.submitted, ...result.data.submitted] }
      : result.data
  } else error = result
  ctx.redraw()
}

async function openReport(ctx: Ctx, id: string): Promise<void> {
  stopClock()
  const mine = ++generation
  view = 'report'
  testId = id
  report = null
  error = null
  dialog = null
  resetWork()
  ctx.redraw()
  const result = await ctx.call<Report>('get_test_report', { testId: id })
  if (mine !== generation) return
  if (result.ok) report = result.data
  else if (result.code === 'test_not_submitted') return openTest(ctx, id)
  else error = result
  ctx.redraw()
  await ctx.focus('reload')
}

/** The server refuses answers until the clock runs. */
const needsStart = (test: Test) => test.type === 'custom' && test.status === 'in_progress' && !test.startedAt
const prepOf = (test: Test) => !continued && needsPrep(test)

async function openTest(ctx: Ctx, id: string): Promise<void> {
  if (id !== testId) continued = false
  stopClock()
  const mine = ++generation
  view = 'take'
  testId = id
  error = null
  dialog = null
  resetQuestion()
  dispatch({ type: 'loading' })
  ctx.redraw()
  const result = await ctx.call<Test>('get_test', { testId: id })
  if (mine !== generation) return
  if (!result.ok) return failLoad(ctx, result)
  const test = result.data
  if (test.status === 'submitted') return openReport(ctx, id)
  const prep = prepOf(test)
  // The clock of a test that is being prepared waits for `Continue`.
  if (!prep && needsStart(test)) {
    const started = await ctx.call('start_test', { testId: id })
    if (mine !== generation) return
    if (!started.ok) return failLoad(ctx, started)
  }
  await arm(ctx, prep && !test.startedAt ? null : test.remainingSeconds)
  dispatch({ type: 'loaded', test, prep })
  await settle(ctx)
}

/** Fetches a question without a prompt, restarts the clock and moves the focus. */
async function settle(ctx: Ctx): Promise<void> {
  ctx.redraw()
  runClock(ctx)
  if (state.view !== 'run') return
  const { run } = state
  if (run.paused) return ctx.focus('resume-test')
  if (run.preparing) return ctx.focus('continue')
  const question = run.queue[run.index]
  if (!question) return ctx.focus('submit')
  if (question.prompt) return ctx.focus(focusKey(run))
  if (run.presentFailed || presenting === question.id) return
  presenting = question.id
  const mine = generation
  const result = await ctx.call<Question>('present_question', { questionId: question.id })
  presenting = ''
  if (mine !== generation) return
  if (!result.ok && (await recover(ctx, result))) return
  if (!result.ok) error = result
  dispatch(result.ok
    ? { type: 'presented', questionId: question.id, question: result.data }
    : { type: 'presentFailed', questionId: question.id })
  return settle(ctx)
}

/** Deals with an answer that says the test changed elsewhere; false for any other error. */
async function recover(ctx: Ctx, failure: Failure): Promise<boolean> {
  if (failure.code === 'test_submitted') {
    const now = await ctx.now()
    if (deadline !== null && deadline - now <= TIME_UP_MARGIN_MS) {
      stopClock()
      dialog = null
      dispatch({ type: 'timeUp' })
      ctx.redraw()
      await ctx.focus('report')
    } else await openReport(ctx, testId)
    return true
  }
  if (!RELOAD_CODES.includes(failure.code)) return false
  await openTest(ctx, testId)
  return true
}

async function send(ctx: Ctx, questionId: string, body: AnswerBody) {
  if (state.view !== 'run' || state.run.phase !== 'question') return
  const { run } = state
  const question = run.queue[run.index]
  const status = run.answer?.status
  if (question?.id !== questionId || status === 'sending' || status === 'saved') return
  const sent = run.answer?.body ?? body
  const mine = generation
  error = null
  dispatch({ type: 'send', questionId, body: sent })
  ctx.redraw()
  const result = await ctx.call<AnswerResult>('answer_question', { questionId, ...sent })
  if (mine !== generation) return
  if (result.ok) {
    dispatch({ type: 'answered', questionId, result: result.data })
    if (question.prompt?.kind === 'written' && !sent.skipped) ctx.toast('Đã lưu, chờ chấm.')
    return settle(ctx)
  }
  if (await recover(ctx, result)) return
  error = result
  dispatch({ type: 'sendFailed', questionId, keep: isRetryable(result.code) })
  ctx.redraw()
}

/** Runs a user action on the shown test; `apply` is skipped once the screen moved on. */
async function act<T>(ctx: Ctx, tool: string, apply: (data: T) => unknown) {
  const mine = generation
  error = null
  const result = await ctx.call<T>(tool, { testId })
  if (mine !== generation) return
  if (result.ok) return apply(result.data)
  if (await recover(ctx, result)) return
  error = result
  runClock(ctx)
  ctx.redraw()
}

const pause = (ctx: Ctx) => {
  stopClock()
  return act<{ remainingSeconds: number | null }>(ctx, 'pause_test', ({ remainingSeconds }) => {
    dispatch({ type: 'paused', remaining: remainingSeconds ?? null })
    return settle(ctx)
  })
}

const resume = (ctx: Ctx) =>
  act<Test>(ctx, 'resume_test', async (test) => {
    await arm(ctx, test.remainingSeconds)
    dispatch({ type: 'resumed', test, prep: prepOf(test) })
    return settle(ctx)
  })

/** Rereads the test being prepared; `go` leaves the preparation for the questions. */
async function refreshPrep(ctx: Ctx, go: boolean) {
  const mine = generation
  const result = await ctx.call<Test>('get_test', { testId })
  if (mine !== generation || (!go && continued)) return
  if (!result.ok) return failLoad(ctx, result)
  const test = result.data
  if (test.status === 'submitted') return openReport(ctx, testId)
  if (go) {
    if (needsStart(test)) {
      const started = await ctx.call('start_test', { testId })
      if (mine !== generation) return
      if (!started.ok) return failLoad(ctx, started)
    }
    continued = true
  }
  // Only `Continue` leaves the preparation, even once every exercise is ready.
  const prep = !go && test.status === 'in_progress'
  await arm(ctx, prep && !test.startedAt ? null : test.remainingSeconds)
  dispatch({ type: 'loaded', test, prep })
  await settle(ctx)
}

async function ask(ctx: Ctx, next: 'submit' | 'discard') {
  dialog = next
  ctx.redraw()
  await ctx.focus('keep')
}

function confirmDialog(ctx: Ctx) {
  const chosen = dialog
  dialog = null
  stopClock()
  if (chosen === 'submit') return act(ctx, 'submit_test', () => openReport(ctx, testId))
  return act(ctx, 'discard_test', async () => {
    ctx.toast('Đã huỷ bài kiểm tra.')
    await fetchList(ctx)
    await ctx.focus('reload')
  })
}

async function load(ctx: Ctx) {
  if (view === 'report') return openReport(ctx, testId)
  // A run in memory goes on; its deadline is kept, only the timer is new.
  if (view === 'take' && state.view === 'run') return state.run.preparing ? refreshPrep(ctx, false) : settle(ctx)
  if (view === 'take') return openTest(ctx, testId)
  return fetchList(ctx)
}

const percent = ({ correct, total }: Score) => (total > 0 ? Math.round((correct / total) * 100) : null)
const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

function renderList(ctx: RenderCtx) {
  const { E } = ctx
  return (
    <E.Box flexDirection="column">
      <Action E={E} id="reload" label={error ? 'Thử lại' : 'Tải lại'} hotkey="r" autoFocus onPress={() => fetchList(ctx)} />
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {error && <ErrorView E={E} error={error} />}
      {!list && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {list && !list.inProgress.length && !list.submitted.length && <E.Text dimColor>Chưa có bài kiểm tra.</E.Text>}
      {(list?.inProgress.length ?? 0) > 0 && <E.Text bold color="claude">Đang làm</E.Text>}
      {list?.inProgress.map((t) => (
        <E.Button key={`row-${t.id}`} plain onPress={() => openTest(ctx, t.id)}
          label={`${TYPES[t.type]} ${day(t.createdAt)} · ${t.answeredCount}/${t.questionCount}${t.remainingSeconds === null ? '' : ` · còn ${clockText(t.remainingSeconds)}`}${t.isPaused ? ' · tạm dừng' : ''}`} />
      ))}
      {(list?.submitted.length ?? 0) > 0 && <E.Text bold color="claude">Đã nộp</E.Text>}
      {list?.submitted.map((t) => (
        <E.Button key={`row-${t.id}`} plain onPress={() => openReport(ctx, t.id)}
          label={`${TYPES[t.type]} ${day(t.submittedAt)} · ${percent(t.score) === null ? 'chưa có điểm' : `${percent(t.score)}%`}${t.pendingCount ? ' · chờ chấm' : ''}`} />
      ))}
      {list?.nextCursor && <Action E={E} id="more" label="Tải thêm" hotkey="m" onPress={() => fetchList(ctx, true)} />}
    </E.Box>
  )
}

function renderRun(ctx: RenderCtx, run: TestRun) {
  const { E } = ctx
  const question = run.queue[run.index]
  const timed = run.remaining !== null
  if (dialog) {
    const unanswered = unansweredCount(run)
    return (
      <E.Box flexDirection="column">
        <E.Text color="warning">
          {dialog === 'submit'
            ? `⚠ Nộp bài?${unanswered > 0 ? ` Còn ${unanswered} câu chưa trả lời.` : ''}`
            : '⚠ Huỷ bài? Câu trả lời sẽ mất và không có điểm.'}
        </E.Text>
        <E.Box columnGap={1}>
          <Action E={E} id="keep" label="Làm tiếp" hotkey="n" onPress={() => { dialog = null; return settle(ctx) }} />
          <Action E={E} id="confirm" label={dialog === 'submit' ? 'Nộp' : 'Huỷ bài'} hotkey="y" danger={dialog === 'discard'} onPress={() => confirmDialog(ctx)} />
        </E.Box>
      </E.Box>
    )
  }
  return (
    <E.Box flexDirection="column">
      <E.Text bold color="claude">
        {TYPES[run.type]} {run.preparing ? '' : `${positionOf(run)}/${run.questionCount}`}
        {timed ? ` · ⏱ ${clockText(run.remaining!)}${run.paused ? ' (tạm dừng)' : ''}` : ''}
      </E.Text>
      {run.paused ? (
        <Action E={E} id="resume-test" label="Làm tiếp bài" hotkey="s" onPress={() => resume(ctx)} />
      ) : run.preparing ? (
        <E.Box flexDirection="column">
          <E.Text>Câu cần agent viết: đã có {run.agentExercises?.ready ?? 0}/{run.agentExercises?.total ?? 0}</E.Text>
          {run.unstarted && <E.Text dimColor>Đồng hồ chạy khi bấm Tiếp tục.</E.Text>}
          <E.Box columnGap={1} flexWrap="wrap">
            <Action E={E} id="make" label="Nhờ agent viết câu" hotkey="a" onPress={() => askAgent(ctx, 'make-questions', 'test', testId)} />
            <Action E={E} id="continue" label="Tiếp tục" hotkey="n" onPress={() => refreshPrep(ctx, true)} />
          </E.Box>
        </E.Box>
      ) : !question ? (
        <E.Text>Đã trả lời hết: {run.answered} câu, bỏ qua {run.skipped}. Nộp bài để xem điểm.</E.Text>
      ) : !question.prompt ? (
        run.presentFailed
          ? <Action E={E} id="answer" label="Tải lại câu hỏi" hotkey="t" onPress={() => { error = null; dispatch({ type: 'presentRetry' }); return settle(ctx) }} />
          : <E.Text dimColor>Đang tải…</E.Text>
      ) : questionView(ctx, run, {
        send: (id, body) => send(ctx, id, body),
        next: () => { dispatch({ type: 'next' }); return settle(ctx) },
      })}
      <E.Box columnGap={1} flexWrap="wrap">
        {timed && !run.paused && <Action E={E} id="pause" label="Tạm dừng" hotkey="p" onPress={() => pause(ctx)} />}
        {!run.paused && !run.preparing && <Action E={E} id="submit" label="Nộp bài" hotkey="u" onPress={() => ask(ctx, 'submit')} />}
        {!run.paused && !run.preparing && <Action E={E} id="discard" label="Huỷ bài" hotkey="x" danger onPress={() => ask(ctx, 'discard')} />}
      </E.Box>
    </E.Box>
  )
}

function renderTake(ctx: RenderCtx) {
  const { E } = ctx
  const s = state
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label="Tải lại" hotkey="r" autoFocus onPress={() => openTest(ctx, testId)} />
        <Action E={E} id="back" label="Đóng bài" hotkey="q" onPress={() => fetchList(ctx)} />
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {s.view === 'loading' && <E.Text dimColor>Đang tải…</E.Text>}
      {s.view === 'timeUp' && (
        <E.Box flexDirection="column">
          <E.Text color="warning">Hết giờ, bài đã được nộp.</E.Text>
          <Action E={E} id="report" label="Xem báo cáo" hotkey="v" onPress={() => openReport(ctx, testId)} />
        </E.Box>
      )}
      {s.view === 'run' && renderRun(ctx, s.run)}
    </E.Box>
  )
}

function renderReport(ctx: RenderCtx) {
  const { E } = ctx
  const r = report
  const now = r ? percent(r.score) : null
  const before = r?.previous ? percent(r.previous.score) : null
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label="Tải lại" hotkey="r" autoFocus onPress={() => openReport(ctx, testId)} />
        <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => fetchList(ctx)} />
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {!r && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {r && (
        <E.Box flexDirection="column">
          <E.Text bold>{TYPES[r.type]} · nộp {day(r.submittedAt)}</E.Text>
          <E.Text>
            Điểm: {now === null ? 'chưa có' : `${now}% (${r.score.correct}/${r.score.total})`}
            {now !== null && before !== null ? ` · so bài trước ${now - before >= 0 ? '+' : ''}${now - before}` : ''}
          </E.Text>
          {r.pending.length > 0 && <E.Text dimColor>Điểm sẽ đổi sau khi chấm.</E.Text>}
          {r.levelScores.map((l) => <E.Text key={`level-${l.level}`}>L{l.level}: {l.correct}/{l.total}</E.Text>)}
          <E.Text bold color="claude">Câu sai</E.Text>
          {r.wrong.length === 0 && <E.Text dimColor>Không có.</E.Text>}
          {r.wrong.map((w) => (
            <E.Text key={`wrong-${w.questionId}`}>• {clean(w.word)}{w.correctText ? `: ${clean(w.correctText)}` : ''}</E.Text>
          ))}
          {r.relearn.length > 0 && <E.Text>Nên học lại: {r.relearn.map((w) => clean(w.word)).join(', ')}</E.Text>}
          {r.missingData.map((w) => (
            <E.Text key={`missing-${w.wordId}`} dimColor>{clean(w.word)} thiếu: {w.fields.map((f) => clean(f)).join(', ')}</E.Text>
          ))}
          {workView(ctx, {
            answers: r.graded, pendingCount: r.pending.length, suggestions: r.suggestions, canSuggest: r.canSuggest,
            target: ['test', testId],
          })}
          {r.pending.map((p) => (
            <E.Text key={`pending-${p.questionId}`}>Chờ chấm: {clean(p.word)}{p.answerText ? ` · ${clean(p.answerText)}` : ''}</E.Text>
          ))}
          {r.answers.length > 0 && <E.Text bold color="claude">Đáp án</E.Text>}
          {r.answers.map((a, i) => (
            <E.Box key={`answer-${a.questionId}`} flexDirection="column" marginTop={1}>
              <E.Text color={a.correct ? 'success' : 'error'}>
                {i + 1}. {a.correct ? '✓' : '✗'} {clean(a.word)}{a.skipped ? ' (bỏ qua)' : ''}
              </E.Text>
              {a.prompt && 'stem' in a.prompt && <E.Text>{clean(a.prompt.stem, true)}</E.Text>}
              {a.answerText !== null && <E.Text>Bạn trả lời: {clean(a.answerText, true)}</E.Text>}
              {a.reveal.correctText !== null && <E.Text>Đáp án: {clean(a.reveal.correctText, true)}</E.Text>}
              <Explanation E={E} explain={a.reveal.explain} />
            </E.Box>
          ))}
        </E.Box>
      )}
    </E.Box>
  )
}

function render(ctx: RenderCtx) {
  if (view === 'report') return renderReport(ctx)
  if (view === 'take') return renderTake(ctx)
  return renderList(ctx)
}

export const testsScreen: Screen = { load, leave: stopClock, render }
