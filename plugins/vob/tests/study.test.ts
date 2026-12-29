import { expect, test } from 'claude-code/testing'
import { initialOrder, rightPicks, studyReducer, type StudySession } from '../hooks/run'
import { fail, ID, ID2, open, run } from './stubs'

const question = (id: string, part: string, prompt: object | null, position = 0, exerciseType = 'E1') =>
  ({ id, status: 'unanswered', exerciseType, part, position, prompt })
const E1 = { kind: 'self_rate', word: 'run', partOfSpeech: 'verb' }
const TYPED = { kind: 'typed', stem: 'move fast', hint: { first: 'r', length: 3 } }
const session = (questions: any[], extra: object = {}): StudySession => ({
  id: ID, openedOn: '2026-12-29', dayEndsAt: '2099-01-01T00:00:00Z', useAgent: false, status: 'active', currentPart: 'review',
  parts: [{ part: 'review', total: questions.length, remaining: questions.length }], questions, agentExercises: null,
  conversation: null, summary: { reviewCount: 1, newCount: 0, pendingCount: 0, gradedCount: 0, canSuggest: false }, ...extra,
})
const answered = (extra: object = {}) =>
  ({ outcome: 'correct', status: 'answered', reveal: null, retryQuestion: null, session: null, sentenceQuestions: [], ...extra })

function answers(questions: any[], more: Record<string, (args: any) => unknown> = {}) {
  return {
    get_study_session: () => ({ session: null }),
    open_study_session: () => ({ session: session(questions), nothingDue: false }),
    ...more,
  }
}

async function start($: any, on: any, map: Record<string, (args: any) => unknown>, isFilled = true) {
  const opened = await open($, on, 'study', map, isFilled)
  await opened.ui.press({ key: 'start' })
  return opened
}

test('[TC-25] parts come in order and new words are matched first', () => {
  const card = (word: string) => ({ ...E1, group: 0, card: { word, definition: `${word}-def` } })
  const state = studyReducer({ view: 'loading' }, {
    type: 'start',
    session: session([question('s', 'sentences', E1, 0), question('r', 'review', E1, 1), question('n1', 'new', card('a'), 2), question('n2', 'new', card('b'), 3)]),
  })
  expect(state.view === 'run' && state.run.queue.map((q) => q.id)).toEqual(['n1', 'n2', 'r', 's'])
  expect(state.view === 'run' && state.run.phase).toBe('match')
  const pairs = [{ word: 'a', definition: 'x' }, { word: 'b', definition: 'y' }]
  expect(rightPicks(pairs, new Map(initialOrder(pairs).entries())).size).toBe(0)
})

test('[TC-25] the matching screen leads to the question', async ($, on) => {
  const card = (word: string) => ({ ...E1, group: 0, card: { word, definition: `${word}-def` } })
  const { ui } = await start($, on, answers([question('n1', 'new', card('a')), question('n2', 'new', card('b'), 1)]))
  expect(await ui.find({ key: 'pick-1' })).toBeDefined()
  await ui.press({ key: 'skip-match' })
  expect(await ui.find({ key: 'reveal' })).toBeDefined()
})

test('[TC-26] a self-rated card hides its answer until asked, and Again is re-asked after reopening', async ($, on) => {
  const { ui, of } = await start($, on, answers([question('q1', 'review', E1)], {
    reveal_question: () => ({ explain: { definition: 'move fast' } }),
    answer_question: () => answered({ retryQuestion: question('q2', 'retry', E1) }),
  }))
  expect(of('open_study_session')).toEqual([{ useAgent: false, practice: true }])
  expect(await ui.find({ type: 'Text', text: /move fast/ })).toBeUndefined()
  expect(of('reveal_question')).toHaveLength(0)
  await ui.press({ key: 'reveal' })
  expect(await ui.find({ type: 'Text', text: /move fast/ })).toBeDefined()
  await ui.press({ key: 'rate-Again' })
  expect(of('answer_question')).toEqual([{ questionId: 'q1', rating: 'Again' }])
  await ui.press({ key: 'tab-progress' })
  await run($)
  await ui.press({ key: 'tab-study' })
  expect(await ui.find({ type: 'Text', text: /Hỏi lại/ })).toBeDefined()
  expect(of('open_study_session')).toHaveLength(1)
  expect(of('get_study_session')).toHaveLength(1)
})

test('[TC-27] a synonym keeps the question, a hint is reported, feedback shows the answer', async ($, on) => {
  const { ui, of } = await start($, on, answers([question('q1', 'review', TYPED, 0, 'E5')], {
    answer_question: (args) => (args.text === 'sprint'
      ? answered({ outcome: 'retry', status: 'unanswered' })
      : answered({ outcome: 'partial', reveal: { correctText: 'run', explain: { definition: 'move fast' }, missingFields: [], wordId: 'w' } })),
  }))
  await ui.input({ key: 'answer', text: 'sprint' })
  expect(await ui.find({ type: 'Text', text: /đồng nghĩa/ })).toBeDefined()
  await ui.press({ key: 'hint' })
  await ui.input({ key: 'answer', text: 'run' })
  expect(of('answer_question').at(-1)).toEqual({ questionId: 'q1', text: 'run', hintUsed: true })
  expect(await ui.find({ type: 'Text', text: /✓ Đúng/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Đáp án: run/ })).toBeDefined()
  await ui.press({ key: 'next-question' })
})

test('[TC-28] transport keeps the body, not_found reads the session again', async ($, on) => {
  let code = 'internal'
  const choice = { kind: 'choice', stem: 'run', options: ['a', 'b'] }
  const { ui, of } = await start($, on, answers([question('q1', 'review', choice, 0, 'E2')], { answer_question: () => fail(code) }))
  await ui.press({ key: 'choice-1' })
  await ui.press({ key: 'choice-0' })
  expect(of('answer_question')).toHaveLength(1)
  code = 'not_found'
  await ui.press({ key: 'resend' })
  expect(of('answer_question')).toEqual([{ questionId: 'q1', choiceIndex: 1 }, { questionId: 'q1', choiceIndex: 1 }])
  expect(of('get_study_session')).toHaveLength(2)
  expect(await ui.find({ key: 'start' })).toBeDefined()
})

test('[TC-29] the end of a session and its results: grade, change rating, add a word', async ($, on) => {
  const done = session([], {
    status: 'finished', summary: { reviewCount: 1, newCount: 0, pendingCount: 1, gradedCount: 1, canSuggest: false },
  })
  const { ui, of, filled } = await start($, on, answers([question('q1', 'review', E1)], {
    reveal_question: () => ({ explain: { definition: 'd' } }),
    answer_question: () => answered(),
    get_study_session: (args) => ({ session: args.sessionId === ID ? done : null }),
    get_study_results: () => ({
      openedOn: '2026-12-29', pendingCount: 0, cancelledConversation: [], canSuggest: true,
      answers: [{ questionId: ID2, exerciseType: 'E10', word: 'run', definition: 'd', nativeSentence: null, answerText: 'I run', correctedText: 'I run.', feedback: 'ok', rating: 'Good', canChangeRating: true }],
      suggestions: [{ id: 'g1', word: 'jog', language: 'en', partOfSpeech: 'verb', definition: 'run slowly', nativeMeaning: null, example: null, reason: 'r', wordId: null }],
    }),
    add_word: () => ({ results: [{ index: 0, status: 'created', wordId: 'w2' }] }),
    list_study_sessions: () => ({ sessions: [], nextCursor: null }),
  }))
  await ui.press({ key: 'reveal' })
  await ui.press({ key: 'rate-Good' })
  await ui.press({ key: 'results' })
  await ui.press({ key: `rate-${ID2}-Easy` })
  expect(of('change_rating')).toEqual([{ questionId: ID2, rating: 'Easy' }])
  await ui.press({ key: 'suggest-g1' })
  expect(of('add_word')).toEqual([{ items: [{ word: { text: 'jog', language: 'en' }, meanings: [{ partOfSpeech: 'verb', definition: 'run slowly', examples: [] }] }] }])
  await ui.press({ key: 'back' })
  await ui.press({ key: 'back' })
  await ui.press({ key: 'grade' })
  expect(filled).toEqual([`/vob:grade-answers session:${ID}`])
})

test('[TC-30] a prompt that is not filled shows the command', async ($, on) => {
  const e11 = question('q1', 'sentences', null, 0, 'E11')
  const { ui, filled } = await start($, on, answers([e11]), false)
  await ui.press({ key: 'make' })
  expect(filled).toEqual([`/vob:make-questions session:${ID}`])
  expect(await ui.find({ type: 'Text', text: /hãy gõ lệnh: \/vob:make-questions/ })).toBeDefined()
})

test('[TC-31] the conversation is asked before the day ends, refused after', async ($, on) => {
  let dayEndsAt = '2099-01-01T00:00:00Z'
  const conversation = { position: 0, items: [{ questionId: ID2, word: 'run', definition: 'd', status: 'pending' }] }
  const made = () => session([question('q1', 'review', E1, 1)], { conversation, dayEndsAt })
  const { ui, filled } = await start($, on, answers([], {
    open_study_session: () => ({ session: made(), nothingDue: false }),
  }))
  await ui.press({ key: 'talk' })
  expect(filled).toEqual([`/vob:conversation session:${ID}`])

  dayEndsAt = '1969-01-01T00:00:00Z'
  await run($)
  await ui.press({ key: 'reload' })
  await ui.press({ key: 'start' })
  await ui.press({ key: 'talk' })
  expect(filled).toHaveLength(1)
})

test('[TC-32] an open session offers to continue', async ($, on) => {
  const { ui, of } = await open($, on, 'study', {
    get_study_session: () => ({ session: session([question('q1', 'review', E1)]) }),
  })
  await ui.press({ key: 'resume' })
  expect(await ui.find({ key: 'reveal' })).toBeDefined()
  expect(of('open_study_session')).toHaveLength(0)
})

test('[TC-32] nothing due says so', async ($, on) => {
  const { ui } = await start($, on, answers([], { open_study_session: () => ({ session: null, nothingDue: true }) }))
  expect(await ui.find({ type: 'Text', text: /không có gì để học/ })).toBeDefined()
})
