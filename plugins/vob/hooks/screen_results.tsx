// Results of past study sessions: the list and one session.
import { clean, type Ctx, type Failure } from './api'
import { resetWork, workView, type GradedAnswer } from './graded'
import type { Suggestion } from './run'
import { Action, ErrorView, type RenderCtx } from './views'

type Session = {
  id: string
  openedOn: string
  pendingCount: number
  gradedCount: number
  hasResults: boolean
  cancelledWords: string[]
}

type Results = {
  openedOn: string
  pendingCount: number
  answers: GradedAnswer[]
  cancelledConversation: { word: string; definition: string }[]
  canSuggest: boolean
  suggestions: Suggestion[]
}

let sessions: Session[] | null = null
let cursor: string | null = null
/** The session shown; null for the list. */
let shown: string | null = null
let results: Results | null = null
let error: Failure | null = null
let generation = 0
let back: (ctx: Ctx) => unknown = () => {}

export async function openResults(ctx: Ctx, sessionId: string | null, onBack: (ctx: Ctx) => unknown) {
  back = onBack
  shown = sessionId
  sessions = null
  cursor = null
  resetWork()
  await reloadResults(ctx)
}

export async function reloadResults(ctx: Ctx, more = false) {
  const mine = ++generation
  error = null
  results = null
  if (!more) sessions = null
  ctx.redraw()
  if (shown) {
    const result = await ctx.call<Results>('get_study_results', { sessionId: shown })
    if (mine !== generation) return
    if (result.ok) results = result.data
    else error = result
  } else {
    const result = await ctx.call<{ sessions: Session[]; nextCursor: string | null }>(
      'list_study_sessions',
      more && cursor ? { cursor } : {},
    )
    if (mine !== generation) return
    if (result.ok) {
      sessions = [...(more ? (sessions ?? []) : []), ...result.data.sessions]
      cursor = result.data.nextCursor
    } else error = result
  }
  ctx.redraw()
}

export function renderResults(ctx: RenderCtx) {
  const { E } = ctx
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label={error ? 'Thử lại' : 'Tải lại'} hotkey="r" autoFocus onPress={() => reloadResults(ctx)} />
        <Action E={E} id="back" label="Quay lại" hotkey="b"
          onPress={() => (shown ? openResults(ctx, null, back) : back(ctx))} />
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {!error && !(shown ? results : sessions) && <E.Text dimColor>Đang tải…</E.Text>}
      {!shown && sessions?.length === 0 && <E.Text dimColor>Chưa có phiên nào cần chấm hay gợi ý.</E.Text>}
      {!shown && sessions?.map((s) => (
        <E.Button key={`row-${s.id}`} plain
          label={`${clean(s.openedOn)} · chờ chấm ${s.pendingCount} · đã chấm ${s.gradedCount}`}
          onPress={() => openResults(ctx, s.id, back)} />
      ))}
      {!shown && sessions && cursor && <Action E={E} id="more" label="Tải thêm" hotkey="m" onPress={() => reloadResults(ctx, true)} />}
      {shown && results && (
        <E.Box flexDirection="column">
          <E.Text bold>Phiên {clean(results.openedOn)}: {results.answers.length} câu đã chấm</E.Text>
          {workView(ctx, { ...results, target: ['session', shown] })}
          {results.cancelledConversation.length > 0 && <E.Text color="warning">Hội thoại đã quá hạn:</E.Text>}
          {results.cancelledConversation.map((item, i) => (
            <E.Text key={`cancelled-${i}`}>• {clean(item.word)}: {clean(item.definition)}</E.Text>
          ))}
        </E.Box>
      )}
    </E.Box>
  )
}
