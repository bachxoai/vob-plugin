// What follows finished work: graded answers, the ones still waiting and suggested words.
// Shared by study results, test reports and set results.
import { askAgent, clean, firstResult, type Failure } from './api'
import { RATINGS, type Rating, type Suggestion } from './run'
import { Action, ErrorView, type RenderCtx } from './views'

export type GradedAnswer = {
  questionId: string
  exerciseType: string
  word: string
  definition: string
  nativeSentence: string | null
  answerText: string | null
  correctedText: string
  feedback: string
  rating: Rating
  canChangeRating: boolean
}

export type Work = {
  answers?: GradedAnswer[]
  pendingCount: number
  suggestions: Suggestion[]
  canSuggest: boolean
  /** What the grading skill is pointed at. */
  target: ['session' | 'test' | 'set', ...string[]]
}

let error: Failure | null = null
const busy = new Set<string>()

export const resetWork = () => {
  error = null
}

async function changeRating(ctx: RenderCtx, answer: GradedAnswer, rating: Rating) {
  if (rating === answer.rating || busy.has(answer.questionId)) return
  busy.add(answer.questionId)
  error = null
  const result = await ctx.call('change_rating', { questionId: answer.questionId, rating })
  busy.delete(answer.questionId)
  if (result.ok) {
    answer.rating = rating
    ctx.toast('Đã đổi mức.')
  } else error = result
  ctx.redraw()
}

async function addSuggestion(ctx: RenderCtx, item: Suggestion) {
  if (busy.has(item.id)) return
  busy.add(item.id)
  error = null
  const meaning = {
    partOfSpeech: item.partOfSpeech,
    definition: item.definition,
    ...(item.nativeMeaning ? { nativeMeaning: item.nativeMeaning } : {}),
    examples: item.example ? [item.example] : [],
  }
  const result = firstResult<{ status: string; wordId?: string }>(
    await ctx.call('add_word', { items: [{ word: { text: item.word, language: item.language }, meanings: [meaning] }] }),
  )
  busy.delete(item.id)
  if (result.ok) {
    // A duplicate is already in the library, which is what was asked.
    item.wordId = result.data.wordId ?? item.id
    ctx.toast(result.data.status === 'duplicate' ? 'Từ đã có trong thư viện.' : 'Đã thêm từ.')
  } else error = result
  ctx.redraw()
}

export function workView(ctx: RenderCtx, work: Work) {
  const { E } = ctx
  const [kind, ...ids] = work.target
  const grade = () => askAgent(ctx, 'grade-answers', kind, ...ids)
  return (
    <E.Box flexDirection="column">
      {error && <ErrorView E={E} error={error} />}
      {work.pendingCount > 0 && (
        <E.Box flexDirection="column" marginTop={1}>
          <E.Text color="warning">{work.pendingCount} câu chờ chấm.</E.Text>
          <Action E={E} id="grade" label="Nhờ agent chấm" hotkey="g" onPress={grade} />
        </E.Box>
      )}
      {(work.answers?.length ?? 0) > 0 && <E.Text bold color="claude">Câu đã chấm</E.Text>}
      {work.answers?.map((answer, i) => (
        <E.Box key={`graded-${answer.questionId}`} flexDirection="column" marginTop={1}>
          <E.Text bold>{i + 1}. {clean(answer.word)} · {answer.rating}</E.Text>
          <E.Text dimColor>{clean(answer.nativeSentence ?? answer.definition, true)}</E.Text>
          {answer.exerciseType !== 'E12' && answer.answerText && <E.Text>Bạn viết: {clean(answer.answerText, true)}</E.Text>}
          <E.Text>Sửa: {clean(answer.correctedText, true)}</E.Text>
          <E.Text>Nhận xét: {clean(answer.feedback, true)}</E.Text>
          {answer.canChangeRating ? (
            <E.Box columnGap={2} flexWrap="wrap">
              {RATINGS.map((rating) => (
                <E.Button key={`rate-${answer.questionId}-${rating}`} plain
                  label={`${answer.rating === rating ? '(●)' : '( )'} ${rating}`}
                  onPress={() => changeRating(ctx, answer, rating)} />
              ))}
            </E.Box>
          ) : (
            <E.Text dimColor>Từ đã bị xoá, không đổi mức được.</E.Text>
          )}
        </E.Box>
      ))}
      {work.suggestions.length > 0 && <E.Text bold color="claude">Từ gợi ý</E.Text>}
      {work.suggestions.map((item) => (
        <E.Box key={`suggestion-${item.id}`} flexDirection="column" marginTop={1}>
          <E.Text bold>{clean(item.word)} <E.Text dimColor>{clean(item.partOfSpeech)}</E.Text></E.Text>
          <E.Text>{clean(item.definition, true)}</E.Text>
          {item.nativeMeaning && <E.Text>{clean(item.nativeMeaning, true)}</E.Text>}
          <E.Text dimColor>Lý do: {clean(item.reason)}</E.Text>
          {item.wordId === null
            ? <E.Button key={`suggest-${item.id}`} label="Thêm vào thư viện" onPress={() => addSuggestion(ctx, item)} />
            : <E.Text color="success">✓ Đã có trong thư viện</E.Text>}
        </E.Box>
      ))}
      {work.suggestions.length === 0 && work.canSuggest && work.pendingCount === 0 && (
        <Action E={E} id="ask-suggest" label="Xin gợi ý từ" hotkey="w" onPress={grade} />
      )}
    </E.Box>
  )
}
