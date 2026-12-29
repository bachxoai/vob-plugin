// The question on screen, shared by study, tests and sets. It never shows an answer the server
// has not handed out; a self-rated card is turned only when the person presses.
import { clean, type Failure } from './api'
import { RATINGS, type AnswerBody, type Explain, type Question, type QuestionRun } from './run'
import { checkTyped } from './shared'
import { Action, diffText, ErrorView, type El, type RenderCtx } from './views'

const INSTRUCTIONS: Record<string, string> = {
  E1: 'Nhớ lại nghĩa của từ rồi tự đánh giá.',
  E2: 'Chọn định nghĩa đúng.',
  E4: 'Chọn từ đúng với định nghĩa.',
  E5: 'Gõ từ đúng với định nghĩa.',
  E6: 'Điền từ vào chỗ trống.',
  E7: 'Chọn kết hợp từ đúng.',
  E9: 'Chọn từ hợp nhất với câu.',
  E10: 'Đặt một câu với từ này.',
  E11: 'Dịch câu, dùng từ cần học.',
  E13: 'Dịch đoạn văn, dùng các từ cần học.',
  chooseSynonym: 'Chọn từ đồng nghĩa.',
  chooseAntonym: 'Chọn từ trái nghĩa.',
  typeSynonym: 'Gõ một từ đồng nghĩa.',
  typeAntonym: 'Gõ một từ trái nghĩa.',
}

const OUTCOMES = { correct: ['success', '✓ Đúng'], partial: ['warning', '≈ Gần đúng'], incorrect: ['error', '✗ Sai'] } as const

const RATING_KEYS = ['a', 'h', 'g', 'y']
const CHOICE_KEYS = ['a', 'b', 'c', 'd']

/** What the person has typed or opened on the current question; dropped with the question. */
type Local = { id: string; text: string; hinted: boolean; words: boolean; card: Explain | null; error: Failure | null; notice: string }

let local: Local | null = null

function localOf(id: string): Local {
  if (local?.id !== id) local = { id, text: '', hinted: false, words: false, card: null, error: null, notice: '' }
  return local
}

/** Drops what was typed: a new run may ask the same question again. */
export const resetQuestion = () => {
  local = null
}

export type QuestionActions = {
  send(questionId: string, body: AnswerBody): unknown
  next(): unknown
}

/** The control that takes the focus on the current question. */
export function focusKey(run: QuestionRun): string {
  if (run.phase === 'feedback') return 'next-question'
  const prompt = run.queue[run.index]?.prompt
  if (prompt?.kind === 'choice') return 'choice-0'
  if (prompt?.kind === 'self_rate') return 'reveal'
  return 'answer'
}

export function Explanation({ E, explain }: { E: El; explain: Explain }) {
  const rows: [string, string | undefined][] = [
    ['Từ', explain.word],
    ['Định nghĩa', explain.definition],
    ['Nghĩa', explain.nativeMeaning],
    ['Ví dụ', explain.examples?.join('\n  • ')],
    ['Liên quan', explain.related?.join(', ')],
    ['Vì sao', explain.note],
  ]
  return (
    <E.Box flexDirection="column">
      {rows.map(([label, value]) => value && <E.Text key={label}>{label}: {clean(value, true)}</E.Text>)}
      {explain.others?.map((other, i) => (
        <E.Text key={`other-${i}`} dimColor>{clean(other.option)}: {clean(other.text, true)}</E.Text>
      ))}
    </E.Box>
  )
}

async function reveal(ctx: RenderCtx, state: Local) {
  state.error = null
  const result = await ctx.call<{ explain: Explain }>('reveal_question', { questionId: state.id })
  if (local !== state) return
  if (result.ok) state.card = result.data.explain
  else state.error = result
  ctx.redraw()
  if (result.ok) await ctx.focus('rate-Good')
}

function SelfRate(ctx: RenderCtx, question: Question, run: QuestionRun, actions: QuestionActions) {
  const { E } = ctx
  const prompt = question.prompt as Extract<Question['prompt'], { kind: 'self_rate' }>
  const state = localOf(question.id)
  return (
    <E.Box flexDirection="column">
      <E.Text bold>{clean(prompt.word)} <E.Text dimColor>{clean(prompt.partOfSpeech)}</E.Text></E.Text>
      {state.error && <ErrorView E={E} error={state.error} />}
      {state.card ? (
        <E.Box flexDirection="column">
          <Explanation E={E} explain={state.card} />
          <E.Box columnGap={1} flexWrap="wrap">
            {RATINGS.map((rating, i) => (
              <Action E={E} key={rating} id={`rate-${rating}`} label={rating} hotkey={RATING_KEYS[i]}
                onPress={() => (run.answer ? undefined : actions.send(question.id, { rating }))} />
            ))}
          </E.Box>
        </E.Box>
      ) : (
        <Action E={E} id="reveal" label="Xem đáp án" hotkey="v" onPress={() => reveal(ctx, state)} />
      )}
    </E.Box>
  )
}

/** The current question; once graded it stays in place with its result. */
export function questionView(ctx: RenderCtx, run: QuestionRun, actions: QuestionActions) {
  const { E } = ctx
  const question = run.queue[run.index]!
  const prompt = question.prompt!
  const state = localOf(question.id)
  const graded = run.phase === 'feedback'
  const reveal = graded ? run.result?.reveal : undefined
  const relation = 'relation' in prompt ? prompt.relation : undefined
  const instruction = relation
    ? INSTRUCTIONS[`${prompt.kind === 'typed' ? 'type' : 'choose'}${relation === 'synonym' ? 'Synonym' : 'Antonym'}`]
    : INSTRUCTIONS[question.exerciseType]
  const body = run.answer?.body
  const skip = () => actions.send(question.id, { skipped: true })
  const submit = (text: string) => {
    if (graded) return
    if (!run.answer && !text.trim()) {
      state.notice = 'Hãy nhập câu trả lời.'
      return ctx.redraw()
    }
    state.notice = ''
    return actions.send(question.id, { text, ...(prompt.kind === 'typed' ? { hintUsed: state.hinted } : {}) })
  }
  const input = (
    <E.Input key="answer" label="Trả lời" value={body?.text ?? state.text} submitLabel="gửi"
      onInput={(v: string) => { state.text = v }}
      onSubmit={(v: string) => { state.text = v; return submit(v) }} />
  )

  let outcome: keyof typeof OUTCOMES | undefined
  let diff: string | undefined
  if (graded && run.result && run.result.outcome in OUTCOMES) {
    outcome = run.result.outcome as keyof typeof OUTCOMES
    const correct = reveal?.accepted ?? (reveal?.correctText ? [reveal.correctText] : [])
    if (prompt.kind === 'typed' && body?.text && correct.length) {
      const typed = checkTyped(body.text, correct)
      // A right answer typed after the hint is stored as `partial` but reads as correct.
      if (typed.exact && outcome === 'partial') outcome = 'correct'
      if (!typed.exact) {
        diff = diffText(typed.diff)
      }
    }
  }

  return (
    <E.Box flexDirection="column">
      {instruction && <E.Text dimColor>{instruction}</E.Text>}
      {prompt.kind === 'self_rate' && SelfRate(ctx, question, run, actions)}
      {(prompt.kind === 'choice' || prompt.kind === 'typed') && <E.Text bold>{clean(prompt.stem, true)}</E.Text>}
      {prompt.kind === 'choice' && (
        <E.Box flexDirection="column">
          {prompt.options.map((option, i) => {
            const mark = !graded
              ? body?.choiceIndex === i ? '● ' : ''
              : reveal?.correctIndex === i ? '✓ ' : body?.choiceIndex === i ? '✗ ' : ''
            return (
              <E.Button key={`choice-${i}`} plain hotkey={CHOICE_KEYS[i]} label={`${mark}${clean(option)}`}
                onPress={() => (run.answer ? undefined : actions.send(question.id, { choiceIndex: i }))} />
            )
          })}
        </E.Box>
      )}
      {prompt.kind === 'typed' && !graded && (
        <E.Box flexDirection="column">
          {input}
          {state.hinted && <E.Text color="warning">Gợi ý: bắt đầu bằng "{clean(prompt.hint.first)}", {prompt.hint.length} ký tự</E.Text>}
          {run.result?.outcome === 'retry' && !run.answer && <E.Text color="warning">⚠ Đó là từ đồng nghĩa, thử từ khác.</E.Text>}
        </E.Box>
      )}
      {prompt.kind === 'written' && (
        <E.Box flexDirection="column">
          {!prompt.hintWords && <E.Text bold>{clean(prompt.word)}</E.Text>}
          {!prompt.hintWords && <E.Text>{clean(prompt.definition, true)}</E.Text>}
          {prompt.nativeSentence && <E.Text>{clean(prompt.nativeSentence, true)}</E.Text>}
          {prompt.hintWords && state.words && <E.Text>Các từ: {prompt.hintWords.map((w) => clean(w)).join(', ')}</E.Text>}
          {input}
        </E.Box>
      )}
      {state.notice && <E.Text color="warning">⚠ {state.notice}</E.Text>}
      {outcome && <E.Text color={OUTCOMES[outcome][0]}>{body?.skipped ? '✗ Đã bỏ qua' : OUTCOMES[outcome][1]}</E.Text>}
      {graded && body?.text !== undefined && <E.Text>Bạn gõ: {clean(body.text)}</E.Text>}
      {diff && <E.Text>So sánh: {diff}</E.Text>}
      {reveal?.correctText && <E.Text>Đáp án: {clean(reveal.correctText, true)}</E.Text>}
      {reveal && <Explanation E={E} explain={reveal.explain} />}
      {reveal && reveal.missingFields.length > 0 && (
        <E.Text dimColor>Từ này còn thiếu: {reveal.missingFields.map((f) => clean(f)).join(', ')} (bổ sung ở mục Từ vựng)</E.Text>
      )}
      <E.Box columnGap={1} flexWrap="wrap">
        {graded && <Action E={E} id="next-question" label="Câu tiếp" hotkey="n" onPress={() => actions.next()} />}
        {!graded && prompt.kind === 'typed' && !state.hinted && (
          <Action E={E} id="hint" label="Gợi ý" hotkey="i" onPress={() => { state.hinted = true; ctx.redraw() }} />
        )}
        {!graded && prompt.kind === 'written' && prompt.hintWords && (
          <Action E={E} id="words" label="Hiện từ" hotkey="i" onPress={() => { state.words = !state.words; ctx.redraw() }} />
        )}
        {!graded && prompt.kind !== 'self_rate' && !run.answer && <Action E={E} id="skip" label="Bỏ qua" hotkey="s" onPress={skip} />}
        {run.answer?.status === 'failed' && (
          <Action E={E} id="resend" label="Gửi lại" hotkey="t" onPress={() => actions.send(question.id, run.answer!.body)} />
        )}
      </E.Box>
      {run.answer?.status === 'sending' && <E.Text dimColor>Đang gửi…</E.Text>}
    </E.Box>
  )
}
