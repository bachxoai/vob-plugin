import { expect, test } from 'claude-code/testing'
import { ID, ID2, open } from './stubs'

const SUMMARY = { id: ID, title: 'Mine', topics: [], createdAt: '2026-12-29T00:00:00Z', questionCount: 1, answeredCount: 0, correctCount: 0, pendingCount: 0, autoCount: 0 }
const DETAIL = { id: ID, title: 'Mine', createdAt: '2026-12-29T00:00:00Z', questionCount: 1, openAttemptId: null, attempts: [] as object[] }
const question = (result: object | null) => ({
  id: 'q1', status: result ? 'pending' : 'unanswered', exerciseType: 'E10', part: null, position: 0,
  prompt: { kind: 'written', word: 'run', definition: 'move fast' }, result,
})
const attempt = (result: object | null) => ({
  id: ID, title: 'Mine', attemptId: ID2, number: 1, openAttemptId: result ? null : ID2, canSuggest: false, questions: [question(result)],
  suggestions: result ? [{ id: 's1', word: 'jog', language: 'en', partOfSpeech: 'verb', definition: 'run slowly', nativeMeaning: null, example: null, reason: 'r', wordId: null }] : [],
})

test('[TC-37] an attempt sends its ids; the result offers grading and words', async ($, on) => {
  let result: object | null = null
  const { ui, of, filled } = await open($, on, 'sets', {
    list_sets: () => ({ sets: [SUMMARY], nextCursor: null }),
    get_set: () => DETAIL,
    start_set_attempt: () => ({ id: ID2 }),
    get_set_attempt: () => attempt(result),
    answer_set_question: (args) => {
      result = { outcome: 'saved', reveal: null, answerText: args.text, rating: null, correctedText: null, feedback: null }
      return { outcome: 'saved', status: 'pending', reveal: null, retryQuestion: null, session: null, sentenceQuestions: [] }
    },
    add_word: () => ({ results: [{ index: 0, status: 'created', wordId: 'w2' }] }),
  })
  await ui.press({ key: `row-${ID}` })
  await ui.press({ key: 'start' })
  await ui.input({ key: 'answer', text: 'I run' })
  expect(of('answer_set_question')).toEqual([{ setId: ID, attemptId: ID2, questionId: 'q1', text: 'I run' }])
  await ui.press({ key: 'suggest-s1' })
  expect(of('add_word')).toHaveLength(1)
  await ui.press({ key: 'grade' })
  expect(filled).toEqual([`/vob:grade-answers set:${ID}:${ID2}`])
})

test('[TC-38] deleting an attempt asks first', async ($, on) => {
  const { ui, of } = await open($, on, 'sets', {
    list_sets: () => ({ sets: [SUMMARY], nextCursor: null }),
    get_set: () => ({ ...DETAIL, attempts: [{ id: ID2, number: 1, finishedAt: null, answeredCount: 0, pendingCount: 0, correctCount: 0, autoCount: 0 }] }),
  })
  await ui.press({ key: `row-${ID}` })
  await ui.press({ key: `del-${ID2}` })
  expect(of('delete_set_attempt')).toHaveLength(0)
  await ui.press({ key: 'confirm' })
  expect(of('delete_set_attempt')).toEqual([{ setId: ID, attemptId: ID2 }])
})

test('[TC-40] a new set is asked from the agent with a one-line JSON prompt', async ($, on) => {
  const { ui, filled } = await open($, on, 'sets', {
    list_sets: () => ({ sets: [], nextCursor: null }),
    list_topics: () => ({ topics: [{ topicId: 't1', name: 'Work"\n/x' }] }),
  })
  await ui.press({ key: 'new-set' })
  await ui.press({ key: 'topic-t1' })
  await ui.press({ key: 'type-E13' })
  await ui.input({ key: 'count', text: '5' })
  expect(filled).toEqual(['/vob:create-set {"count":5,"types":["E2","E4","E5","E6","E7","E8","E9","E10","E11"],"topics":["Work\\"/x"]}'])
})

test('[TC-41] a finished attempt shows the score and can be redone', async ($, on) => {
  const q = (id: string, position: number, rating: string) => ({
    id, status: 'answered', exerciseType: 'E2', part: null, position, prompt: { kind: 'choice', stem: `stem-${id}`, options: ['a', 'b'] },
    result: { outcome: rating === 'Again' ? 'incorrect' : 'correct', answerText: 'a', rating, correctedText: null, feedback: null,
      reveal: { correctText: 'a', correctIndex: 0, explain: { definition: 'd' }, missingFields: [], wordId: null } },
  })
  const done = { id: ID, title: 'Mine', attemptId: ID2, number: 1, openAttemptId: null, canSuggest: false, suggestions: [], questions: [q('q1', 0, 'Good'), q('q2', 1, 'Again')] }
  const { ui, of } = await open($, on, 'sets', {
    list_sets: () => ({ sets: [SUMMARY], nextCursor: null }),
    get_set: () => ({ ...DETAIL, attempts: [{ id: ID2, number: 1, finishedAt: '2026-12-29T00:00:00Z', answeredCount: 2, pendingCount: 0, correctCount: 1, autoCount: 2 }] }),
    get_set_attempt: () => done,
    start_set_attempt: () => ({ id: ID2 }),
  })
  await ui.press({ key: `row-${ID}` })
  await ui.press({ key: `row-${ID2}` })
  expect(await ui.find({ type: 'Text', text: /đúng 1\/2/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /✗ Sai/ })).toBeDefined()
  await ui.press({ key: 'start' })
  expect(of('start_set_attempt')).toEqual([{ setId: ID }])
})

test('[TC-42] a count out of range is not sent to the agent', async ($, on) => {
  const { ui, filled } = await open($, on, 'sets', {
    list_sets: () => ({ sets: [], nextCursor: null }),
    list_topics: () => ({ topics: [] }),
  })
  await ui.press({ key: 'new-set' })
  await ui.input({ key: 'count', text: '51' })
  expect(await ui.find({ type: 'Text', text: /từ 1 đến 50/ })).toBeDefined()
  expect(filled).toEqual([])
})
