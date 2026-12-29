// The study session: start or resume, preparation, matching, questions, conversation, the end.
// A run in memory is kept across pane and tab changes: reading a session again would lose the
// re-asked questions and may close it.
import { askAgent, clean, isRetryable, type Ctx, type Failure } from './api'
import { focusKey, questionView, resetQuestion } from './question'
import {
  currentQuestion, initialOrder, needsExercises, progressOf, questionsLeft, rightPicks, studyReducer,
  conversationPending, type AnswerBody, type AnswerResult, type Pair, type Question, type Run,
  type StudyAction, type StudySession, type StudyState,
} from './run'
import { openResults, reloadResults, renderResults } from './screen_results'
import { Action, ErrorView, type RenderCtx, type Screen } from './views'

const PARTS = { new: 'Từ mới', review: 'Ôn tập', retry: 'Hỏi lại (chỉ để luyện)', sentences: 'Đặt câu' }

let state: StudyState = { view: 'loading' }
let isResults = false
let useAgent = false
let isOpening = false
let presenting = ''
let error: Failure | null = null
let notice = ''
/** Bumped on every reread; older answers are dropped. */
let generation = 0
/** Sessions whose conversation screen was passed. */
const talked = new Set<string>()
let match: { id: string; order: number[]; checked: Set<number>; selected: number | null } | null = null

const dispatch = (action: StudyAction) => {
  state = studyReducer(state, action)
}

const startAction = (session: StudySession): StudyAction => ({ type: 'start', session, talked: talked.has(session.id) })

const read = (ctx: Ctx, sessionId: string) =>
  ctx.call<{ session: StudySession | null }>('get_study_session', { sessionId })

/** Does what the new state asks for and moves the focus. */
async function settle(ctx: Ctx): Promise<void> {
  ctx.redraw()
  const mine = generation
  if (state.view === 'ending' && !state.failed) {
    // By id: `current` is null once the session is finished.
    const result = await read(ctx, state.sessionId)
    if (mine !== generation) return
    dispatch(result.ok && result.data.session ? { type: 'finished', session: result.data.session } : { type: 'endFailed' })
    if (!result.ok) error = result
    ctx.redraw()
    return ctx.focus('reload')
  }
  if (state.view !== 'run') return
  const { run } = state
  if (run.phase === 'conversation') return ctx.focus('talk')
  if (run.phase === 'match') return ctx.focus('check')
  const question = currentQuestion(run)
  if (question.prompt) return ctx.focus(focusKey(run))
  if (run.presentFailed || presenting === question.id) return
  presenting = question.id
  const result = await ctx.call<Question>('present_question', { questionId: question.id })
  presenting = ''
  if (mine !== generation) return
  // The word was deleted mid-session.
  if (!result.ok && result.code === 'not_found') return reread(ctx)
  if (!result.ok) error = result
  dispatch(result.ok
    ? { type: 'presented', questionId: question.id, question: result.data }
    : { type: 'presentFailed', questionId: question.id })
  return settle(ctx)
}

/** Reads the current session again: the start or resume screen. */
async function reread(ctx: Ctx) {
  const mine = ++generation
  isResults = false
  error = null
  notice = ''
  match = null
  resetQuestion()
  dispatch({ type: 'loading' })
  ctx.redraw()
  const result = await read(ctx, 'current')
  if (mine !== generation) return
  if (result.ok) dispatch({ type: 'loaded', session: result.data.session })
  else {
    error = result
    dispatch({ type: 'loadFailed' })
  }
  ctx.redraw()
  await ctx.focus(state.view === 'resume' ? 'resume' : state.view === 'start' ? 'start' : 'reload')
}

async function open(ctx: Ctx) {
  if (isOpening || state.view !== 'start') return
  isOpening = true
  error = null
  const mine = generation
  ctx.redraw()
  const result = await ctx.call<{ session: StudySession | null; nothingDue: boolean }>(
    'open_study_session', { useAgent, practice: true },
  )
  isOpening = false
  if (mine !== generation) return
  if (!result.ok) {
    error = result
    return ctx.redraw()
  }
  const { session, nothingDue } = result.data
  resetQuestion()
  if (!session || nothingDue) dispatch({ type: 'nothingDue' })
  else if (needsExercises(session)) dispatch({ type: 'prepare', session })
  else dispatch(startAction(session))
  await settle(ctx)
}

/** `Continue` on the resume screen. */
async function resume(ctx: Ctx) {
  const mine = ++generation
  error = null
  const result = await read(ctx, 'current')
  if (mine !== generation) return
  if (!result.ok) {
    error = result
    return ctx.redraw()
  }
  const { session } = result.data
  resetQuestion()
  dispatch(session ? startAction(session) : { type: 'loaded', session })
  await settle(ctx)
}

/** Rereads the session being prepared; `go` leaves the preparation for the questions. */
async function refreshPrep(ctx: Ctx, go: boolean) {
  if (state.view !== 'prep') return
  const mine = generation
  const result = await read(ctx, state.session.id)
  if (mine !== generation || state.view !== 'prep') return
  if (!result.ok) {
    if (result.code === 'not_found') return reread(ctx)
    error = result
    return ctx.redraw()
  }
  const { session } = result.data
  if (session?.status !== 'active') {
    await reread(ctx)
    notice = 'Phiên học trước đã kết thúc.'
    return ctx.redraw()
  }
  error = null
  resetQuestion()
  dispatch(go ? startAction(session) : { type: 'prepare', session })
  await settle(ctx)
}

async function send(ctx: Ctx, questionId: string, body: AnswerBody) {
  if (state.view !== 'run' || state.run.phase !== 'question') return
  const { run } = state
  const question = currentQuestion(run)
  const status = run.answer?.status
  if (question.id !== questionId || status === 'sending' || status === 'saved') return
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
  // The word was deleted mid-session.
  if (result.code === 'not_found') return reread(ctx)
  error = result
  dispatch({ type: 'sendFailed', questionId, keep: isRetryable(result.code) })
  ctx.redraw()
}

/** The day of the session is over, so its conversation is no longer accepted. */
async function talk(ctx: Ctx, sessionId: string, dayEndsAt: string) {
  if ((await ctx.now()) >= Date.parse(dayEndsAt)) {
    ctx.toast('Đã hết ngày học, không nhận hội thoại nữa.')
    return reread(ctx)
  }
  await askAgent(ctx, 'conversation', 'session', sessionId)
}

const results = (ctx: Ctx, sessionId: string | null) => {
  isResults = true
  return openResults(ctx, sessionId, (back) => {
    isResults = false
    back.redraw()
    return back.focus('reload')
  })
}

async function load(ctx: Ctx) {
  if (isResults) return reloadResults(ctx)
  if (state.view === 'run' || state.view === 'ending') return settle(ctx)
  if (state.view === 'prep') return refreshPrep(ctx, false)
  if (state.view === 'finished') {
    const mine = generation
    const result = await read(ctx, state.session.id)
    if (mine !== generation || state.view !== 'finished') return
    if (result.ok && result.data.session) state = { view: 'finished', session: result.data.session }
    return ctx.redraw()
  }
  return reread(ctx)
}

function matchView(ctx: RenderCtx, run: Run) {
  const { E } = ctx
  const pairs: Pair[] = run.intro.map(({ prompt }) => {
    const { word, definition, pronunciation, partOfSpeech } = prompt!.card!
    return { word: word!, definition: definition!, pronunciation, partOfSpeech }
  })
  const id = run.intro[0]!.id
  if (match?.id !== id) match = { id, order: initialOrder(pairs), checked: new Set(), selected: null }
  const m = match
  const right = rightPicks(pairs, new Map(m.order.entries()))
  const locked = (row: number) => m.checked.has(row) && right.has(row)
  const done = pairs.every((_, row) => locked(row))
  const pick = (row: number) => {
    if (locked(row)) return
    if (m.selected === null || m.selected === row) m.selected = m.selected === row ? null : row
    else {
      const from = m.selected
      ;[m.order[from], m.order[row]] = [m.order[row]!, m.order[from]!]
      m.checked.delete(from)
      m.checked.delete(row)
      m.selected = null
    }
    ctx.redraw()
  }
  const leave = () => {
    dispatch({ type: 'matched' })
    return settle(ctx)
  }
  return (
    <E.Box flexDirection="column">
      <E.Text dimColor>Ghép từ với định nghĩa: chọn hai định nghĩa để đổi chỗ.</E.Text>
      {pairs.map((pair, row) => (
        <E.Box key={`pair-${row}`} columnGap={2}>
          <E.Box width={24} flexShrink={0} flexDirection="column">
            <E.Text bold>{clean(pair.word)}</E.Text>
            {(pair.partOfSpeech || pair.pronunciation) && (
              <E.Text dimColor>{clean(pair.partOfSpeech)} {clean(pair.pronunciation)}</E.Text>
            )}
          </E.Box>
          <E.Box flexShrink={1}>
            <E.Button key={`pick-${row}`} plain onPress={() => pick(row)}
              label={`${m.selected === row ? '▶ ' : ''}${m.checked.has(row) ? (right.has(row) ? '✓ ' : '✗ ') : ''}${clean(pairs[m.order[row]!]!.definition)}`} />
          </E.Box>
        </E.Box>
      ))}
      <E.Box columnGap={1}>
        {done ? (
          <Action E={E} id="check" label="Tiếp tục" hotkey="n" onPress={leave} />
        ) : (
          <E.Box columnGap={1}>
            <Action E={E} id="check" label="Kiểm tra" hotkey="c"
              onPress={() => { m.checked = new Set(m.order.keys()); m.selected = null; ctx.redraw() }} />
            <Action E={E} id="skip-match" label="Bỏ qua" hotkey="s" onPress={leave} />
          </E.Box>
        )}
      </E.Box>
    </E.Box>
  )
}

function runView(ctx: RenderCtx, run: Run) {
  const { E } = ctx
  const { part, position, total } = progressOf(run)
  const header = <E.Text bold color="claude">{PARTS[part]} {total > 0 ? `${position}/${total}` : ''}</E.Text>
  if (run.phase === 'conversation') {
    return (
      <E.Box flexDirection="column">
        {header}
        <E.Text>Hội thoại với agent, dùng các từ sau (làm trong hôm nay):</E.Text>
        <E.Text>{run.conversation.map((i) => clean(i.word)).join(', ')}</E.Text>
        <E.Box columnGap={1}>
          <Action E={E} id="talk" label="Nhờ agent hội thoại" hotkey="a" onPress={() => talk(ctx, run.sessionId, run.dayEndsAt)} />
          <Action E={E} id="continue-talk" label="Tiếp tục" hotkey="n"
            onPress={() => { talked.add(run.sessionId); dispatch({ type: 'continueTalk' }); return settle(ctx) }} />
        </E.Box>
      </E.Box>
    )
  }
  const question = currentQuestion(run)
  return (
    <E.Box flexDirection="column">
      {header}
      {!question.prompt ? (
        run.presentFailed
          ? <Action E={E} id="answer" label="Tải lại câu hỏi" hotkey="t"
              onPress={() => { error = null; dispatch({ type: 'presentRetry', questionId: question.id }); return settle(ctx) }} />
          : <E.Text dimColor>Đang tải…</E.Text>
      ) : run.phase === 'match' ? matchView(ctx, run) : questionView(ctx, run, {
        send: (id, body) => send(ctx, id, body),
        next: () => { dispatch({ type: 'next' }); return settle(ctx) },
      })}
    </E.Box>
  )
}

function finishedView(ctx: RenderCtx, session: StudySession) {
  const { E } = ctx
  const { id, dayEndsAt, summary } = session
  const { reviewCount, newCount, pendingCount, gradedCount, canSuggest } = summary
  return (
    <E.Box flexDirection="column">
      <E.Text bold color="success">Xong phiên học.</E.Text>
      <E.Text>Ôn {reviewCount} · nghĩa mới {newCount}{pendingCount > 0 ? ` · chờ chấm ${pendingCount}` : ''}</E.Text>
      <E.Box columnGap={1} flexWrap="wrap">
        {(pendingCount > 0 || canSuggest) && (
          <Action E={E} id="grade" label={pendingCount > 0 ? 'Nhờ agent chấm' : 'Xin gợi ý từ'} hotkey="g"
            onPress={() => askAgent(ctx, 'grade-answers', 'session', id)} />
        )}
        {conversationPending(session) && (
          <Action E={E} id="talk" label="Nhờ agent hội thoại" hotkey="a" onPress={() => talk(ctx, id, dayEndsAt)} />
        )}
        {(gradedCount > 0 || canSuggest) && <Action E={E} id="results" label="Xem kết quả" hotkey="v" onPress={() => results(ctx, id)} />}
        <Action E={E} id="done" label="Xong" hotkey="x" onPress={() => reread(ctx)} />
      </E.Box>
    </E.Box>
  )
}

function render(ctx: RenderCtx) {
  if (isResults) return renderResults(ctx)
  const { E } = ctx
  const s = state
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label="Tải lại" hotkey="r" autoFocus onPress={() => (s.view === 'prep' ? refreshPrep(ctx, false) : reread(ctx))} />
        {(s.view === 'start' || s.view === 'resume') && (
          <Action E={E} id="history" label="Kết quả các phiên" hotkey="k" onPress={() => results(ctx, null)} />
        )}
      </E.Box>
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {error && <ErrorView E={E} error={error} />}
      {s.view === 'loading' && <E.Text dimColor>Đang tải…</E.Text>}
      {s.view === 'nothingDue' && <E.Text dimColor>Hôm nay không có gì để học. Thêm từ ở mục Từ vựng.</E.Text>}
      {s.view === 'start' && (
        <E.Box flexDirection="column">
          <E.Button key="use-agent" plain label={`${useAgent ? '[x]' : '[ ]'} Dùng agent cho bài viết và hội thoại`}
            onPress={() => { useAgent = !useAgent; ctx.redraw() }} />
          <Action E={E} id="start" label="Bắt đầu" hotkey="s" onPress={() => open(ctx)} />
          {isOpening && <E.Text dimColor>Đang mở phiên…</E.Text>}
        </E.Box>
      )}
      {s.view === 'resume' && (
        <E.Box flexDirection="column">
          <E.Text>
            {PARTS[s.session.currentPart]} · còn {questionsLeft(s.session)} câu{s.session.useAgent ? ' · dùng agent' : ''}
          </E.Text>
          <Action E={E} id="resume" label="Học tiếp" hotkey="s" onPress={() => resume(ctx)} />
        </E.Box>
      )}
      {s.view === 'prep' && (
        <E.Box flexDirection="column">
          <E.Text>Câu cần agent viết: đã có {s.session.agentExercises?.ready ?? 0}/{s.session.agentExercises?.total ?? 0}</E.Text>
          <E.Box columnGap={1} flexWrap="wrap">
            <Action E={E} id="make" label="Nhờ agent viết câu" hotkey="a" onPress={() => askAgent(ctx, 'make-questions', 'session', s.session.id)} />
            <Action E={E} id="continue" label="Tiếp tục" hotkey="n" onPress={() => refreshPrep(ctx, true)} />
          </E.Box>
        </E.Box>
      )}
      {s.view === 'ending' && (s.failed
        ? <Action E={E} id="retry-end" label="Thử lại" hotkey="t" onPress={() => { error = null; dispatch({ type: 'endRetry' }); return settle(ctx) }} />
        : <E.Text dimColor>Đang tải…</E.Text>)}
      {s.view === 'run' && runView(ctx, s.run)}
      {s.view === 'finished' && finishedView(ctx, s.session)}
    </E.Box>
  )
}

export const studyScreen: Screen = { load, render }
