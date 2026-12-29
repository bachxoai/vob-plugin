import { expect, test } from 'claude-code/testing'
import { fail, ID, open, run } from './stubs'

const E2 = { kind: 'choice', stem: 'run', options: ['a', 'b'] }
const testOf = (extra: object = {}) => ({
  id: ID, type: 'custom', status: 'in_progress', startedAt: '2026-12-29T00:00:00Z', remainingSeconds: 60,
  questionCount: 1, answeredCount: 0, skippedCount: 0, agentExercises: null,
  questions: [{ id: 'q1', status: 'unanswered', exerciseType: 'E2', part: null, position: 0, prompt: E2 }], ...extra,
})
const REPORT = {
  testId: ID, type: 'custom', submittedAt: '2026-12-29T00:00:00Z', score: { correct: 1, total: 2 }, levelScores: [], previous: null,
  wrong: [], relearn: [], missingData: [], answers: [], pending: [], canSuggest: true,
  graded: [{ questionId: 'g1', exerciseType: 'E10', word: 'run', definition: 'd', nativeSentence: null, answerText: 'x', correctedText: 'y', feedback: 'z', rating: 'Hard', canChangeRating: true }],
  suggestions: [{ id: 's1', word: 'jog', language: 'en', partOfSpeech: 'verb', definition: 'run slowly', nativeMeaning: null, example: 'I jog', reason: 'r', wordId: null }],
}
const LIST = {
  inProgress: [{ id: ID, type: 'custom', createdAt: '2026-12-29T00:00:00Z', answeredCount: 0, questionCount: 1, remainingSeconds: 60, isPaused: false }],
  submitted: [], nextCursor: null,
}

async function take($: any, on: any, map: Record<string, (args: any) => unknown> = {}) {
  const opened = await open($, on, 'tests', {
    list_tests: () => LIST, get_test: () => testOf(), get_test_report: () => REPORT, ...map,
  })
  await opened.ui.press({ key: `row-${ID}` })
  return opened
}

test('[TC-33] reopening a timed test leaves one timer that submits once', async ($, on) => {
  let remaining = 60
  const { ui, of, clock } = await take($, on, { get_test: () => testOf({ remainingSeconds: remaining }) })
  await clock.advance(5000)
  expect(await ui.find({ type: 'Text', text: /0:55/ })).toBeDefined()
  await ui.press({ key: 'tab-progress' })
  await clock.advance(5000)
  await run($)
  await ui.press({ key: 'tab-tests' })
  await clock.advance(1000)
  expect(await ui.find({ type: 'Text', text: /0:49/ })).toBeDefined()
  expect(of('get_test')).toHaveLength(1)
  remaining = 0
  await clock.advance(60000)
  expect(of('submit_test')).toHaveLength(1)
  expect(await ui.find({ key: 'report' })).toBeDefined()
})

test('[TC-34] pause stops the clock, resume restarts it', async ($, on) => {
  const { ui, clock } = await take($, on, { pause_test: () => ({ remainingSeconds: 60 }), resume_test: () => testOf({ remainingSeconds: 60 }) })
  await ui.press({ key: 'pause' })
  await clock.advance(10000)
  expect(await ui.find({ type: 'Text', text: /1:00 \(tạm dừng\)/ })).toBeDefined()
  await ui.press({ key: 'resume-test' })
  await clock.advance(2000)
  expect(await ui.find({ type: 'Text', text: /0:58/ })).toBeDefined()
})

test('[TC-35] submit and discard ask first', async ($, on) => {
  const { ui, of } = await take($, on)
  await ui.press({ key: 'discard' })
  expect(of('discard_test')).toHaveLength(0)
  await ui.press({ key: 'keep' })
  await ui.press({ key: 'submit' })
  expect(of('submit_test')).toHaveLength(0)
  await ui.press({ key: 'confirm' })
  expect(of('submit_test')).toEqual([{ testId: ID }])
  expect(await ui.find({ type: 'Text', text: /50%/ })).toBeDefined()
})

test('[TC-36] test_submitted shows the report, where a rating changes and a word is added', async ($, on) => {
  const { ui, of, filled } = await take($, on, {
    answer_question: () => fail('test_submitted'),
    add_word: () => ({ results: [{ index: 0, status: 'created', wordId: 'w2' }] }),
  })
  await ui.press({ key: 'choice-0' })
  expect(of('get_test_report')).toHaveLength(1)
  await ui.press({ key: 'rate-g1-Easy' })
  expect(of('change_rating')).toEqual([{ questionId: 'g1', rating: 'Easy' }])
  await ui.press({ key: 'suggest-s1' })
  expect(of('add_word')[0].items[0].meanings[0].examples).toEqual(['I jog'])
  expect(filled).toEqual([])
})

test('[TC-39] missing exercises are asked from the agent before the questions', async ($, on) => {
  let prompt: object | null = null
  const { ui, filled } = await take($, on, {
    get_test: () => testOf({
      agentExercises: { ready: 0, total: 1 },
      questions: [{ id: 'q1', status: 'unanswered', exerciseType: 'E9', part: null, position: 0, prompt }],
    }),
  })
  await ui.press({ key: 'make' })
  expect(filled).toEqual([`/vob:make-questions test:${ID}`])
  prompt = E2
  await run($)
  await ui.press({ key: 'continue' })
  expect(await ui.find({ key: 'choice-0' })).toBeDefined()
})
