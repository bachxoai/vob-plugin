// Pure state of the three learning flows, moved from the vob web client (lib/study, lib/tests,
// lib/exercise-sets). Nothing here touches the mods API.

export const RATINGS = ['Again', 'Hard', 'Good', 'Easy'] as const
export type Rating = (typeof RATINGS)[number]

export type QuestionPart = 'review' | 'new' | 'retry' | 'sentences'

type Card = { word?: string; pronunciation?: string; contextSentence?: string; definition?: string; partOfSpeech?: string }
type Relation = 'synonym' | 'antonym'

export type Prompt = { card?: Card; group?: number } & (
  | { kind: 'self_rate'; word: string; partOfSpeech: string }
  | { kind: 'choice'; stem: string; relation?: Relation; options: string[] }
  | { kind: 'typed'; stem: string; relation?: Relation; hint: { first: string; length: number } }
  | { kind: 'written'; word: string; definition: string; nativeSentence?: string; hintWords?: string[] }
  | { kind: 'conversation'; word: string; definition: string }
)

export type Explain = {
  word?: string
  definition: string
  nativeMeaning?: string
  examples?: string[]
  related?: string[]
  note?: string
  others?: { option: string; text: string }[]
}

export type Question = {
  id: string
  status: 'unanswered' | 'answered' | 'pending' | 'graded' | 'cancelled'
  exerciseType: string
  part: QuestionPart | null
  position: number
  prompt: Prompt | null
}

export type AnswerBody = { choiceIndex?: number; text?: string; rating?: Rating; skipped?: true; hintUsed?: boolean }

export type Reveal = {
  correctText: string | null
  correctIndex?: number
  accepted?: string[]
  explain: Explain
  missingFields: string[]
  wordId: string | null
}

export type AnswerResult = {
  outcome: 'correct' | 'partial' | 'incorrect' | 'retry' | 'saved'
  status: Question['status']
  reveal: Reveal | null
  retryQuestion: Question | null
  session: { currentPart: QuestionPart; finished: boolean } | null
  sentenceQuestions: Question[]
}

export type Conversation = {
  position: number
  items: { questionId: string; word: string; definition: string; status: 'pending' | 'graded' | 'cancelled' }[]
}

export type StudySession = {
  id: string
  openedOn: string
  dayEndsAt: string
  useAgent: boolean
  status: 'active' | 'finished' | 'ended'
  currentPart: QuestionPart
  parts: { part: QuestionPart; total: number; remaining: number }[]
  questions: (Question & { exerciseType: string })[]
  agentExercises: { ready: number; total: number } | null
  conversation: Conversation | null
  summary: { reviewCount: number; newCount: number; pendingCount: number; gradedCount: number; canSuggest: boolean }
  startedGroups?: number[]
}

/** What the question on screen needs; study, test and set runs all have it. */
export type QuestionRun = {
  queue: Question[]
  index: number
  phase: string
  /** Body sent for the current question; while set, no other answer is accepted. */
  answer: { body: AnswerBody; status: 'sending' | 'failed' | 'saved' } | null
  result: AnswerResult | null
}

/** `send` of every flow: a failed save may have reached the server, so only the same body goes again. */
function sending<R extends QuestionRun>(run: R, body: AnswerBody): R {
  if (run.phase !== 'question' || (run.answer && run.answer.status !== 'failed')) return run
  return { ...run, answer: { body: run.answer?.body ?? body, status: 'sending' } }
}

function sendFailed<R extends QuestionRun>(run: R, keep: boolean): R {
  if (!run.answer) return run
  return { ...run, answer: keep ? { ...run.answer, status: 'failed' } : null }
}

// ---- study ----

export type Run = QuestionRun & {
  sessionId: string
  parts: StudySession['parts']
  /** Queue index the conversation comes before; null once passed or when there is none. */
  talk: number | null
  conversation: Conversation['items']
  dayEndsAt: string
  phase: 'match' | 'question' | 'feedback' | 'conversation'
  /** Questions whose cards are matched before the current one. */
  intro: Question[]
  /** Groups of new words answered before this run began. */
  started: number[]
  presentFailed: boolean
}

export type StudyState =
  | { view: 'loading' }
  | { view: 'loadError' }
  | { view: 'start' }
  | { view: 'nothingDue' }
  | { view: 'resume'; session: StudySession }
  | { view: 'prep'; session: StudySession }
  | { view: 'run'; run: Run }
  | { view: 'ending'; sessionId: string; failed: boolean }
  | { view: 'finished'; session: StudySession }

export type StudyAction =
  | { type: 'loading' | 'loadFailed' | 'nothingDue' | 'matched' | 'next' | 'continueTalk' | 'endFailed' | 'endRetry' }
  | { type: 'loaded'; session: StudySession | null }
  | { type: 'prepare'; session: StudySession }
  | { type: 'start'; session: StudySession; talked?: boolean }
  | { type: 'presented'; questionId: string; question: Question }
  | { type: 'presentFailed' | 'presentRetry'; questionId: string }
  | { type: 'send'; questionId: string; body: AnswerBody }
  | { type: 'sendFailed'; questionId: string; keep: boolean }
  | { type: 'answered'; questionId: string; result: AnswerResult }
  | { type: 'finished'; session: StudySession }

const PARTS: (QuestionPart | null)[] = ['new', 'review', 'retry', 'sentences']

export const needsExercises = (session: StudySession) =>
  session.questions.some(({ exerciseType }) => exerciseType === 'E9' || exerciseType === 'E11')

export const conversationPending = ({ conversation }: StudySession) =>
  conversation?.items.some(({ status }) => status === 'pending') ?? false

export const currentQuestion = (run: QuestionRun): Question => run.queue[run.index]!

type Place = Omit<Run, 'phase' | 'intro' | 'answer' | 'result' | 'presentFailed'>

/** What comes before the current question: the matching of its new words, or nothing. */
function opening({ queue, index, started }: Place): Pick<Run, 'phase' | 'intro'> {
  const question = queue[index]!
  const nothing = { phase: 'question' as const, intro: [] }
  if (question.part !== 'new') return nothing
  const group = question.prompt?.group
  if (group !== undefined && started.includes(group)) return nothing
  const previous = queue[index - 1]
  if (previous?.part === 'new' && previous.prompt?.group === group) return nothing
  const intro = queue.filter(
    (q) => q.part === 'new' && q.prompt?.group === group && q.prompt?.card?.word && q.prompt.card.definition,
  )
  return intro.length ? { phase: 'match', intro } : nothing
}

function at(place: Place): StudyState {
  const question = place.queue[place.index]
  const talking = place.talk === place.index
  if (!question && !talking) return { view: 'ending', sessionId: place.sessionId, failed: false }
  const { phase, intro } = talking ? { phase: 'conversation' as const, intro: [] } : opening(place)
  return { view: 'run', run: { ...place, phase, intro, answer: null, result: null, presentFailed: false } }
}

function startRun(session: StudySession, talked: boolean): StudyState {
  // An E9 or E11 without a prompt is fetched when it is reached.
  const queue = session.questions
    .filter(({ part, prompt }) => PARTS.includes(part) && prompt?.kind !== 'conversation')
    .sort((a, b) => PARTS.indexOf(a.part) - PARTS.indexOf(b.part) || a.position - b.position)
  let talk: number | null = null
  if (!talked && conversationPending(session)) {
    const { position } = session.conversation!
    // Its place is among the reviews; the new words before them are done first.
    const after = queue.findIndex(
      (q) => q.part === 'retry' || q.part === 'sentences' || (q.part === 'review' && q.position > position),
    )
    talk = after < 0 ? queue.length : after
  }
  const conversation = session.conversation?.items.filter((i) => i.status === 'pending') ?? []
  const { id: sessionId, parts, dayEndsAt } = session
  return at({ sessionId, parts, queue, index: 0, talk, conversation, dayEndsAt, started: session.startedGroups ?? [] })
}

const advance = (run: Run) => at({ ...run, index: run.index + 1 })

/** Position of the current question within its part; the conversation shows the part just done. */
export function progressOf(run: Run): { part: QuestionPart; position: number; total: number } {
  if (run.phase === 'conversation') {
    const done = run.index ? progressOf({ ...run, index: run.index - 1, phase: 'question' }).total : 0
    return { part: 'sentences', position: done, total: done }
  }
  const part = currentQuestion(run).part!
  const inPart = (questions: Question[]) => questions.filter((q) => q.part === part).length
  const reached = inPart(run.queue.slice(0, run.index + 1))
  // The server does not count re-asked questions down, so the queue does.
  const counts = run.parts.find((entry) => entry.part === part)
  if (part === 'retry' || !counts) return { part, position: reached, total: inPart(run.queue) }
  return { part, position: counts.total - counts.remaining + reached, total: counts.total }
}

export const questionsLeft = (session: StudySession) =>
  session.parts.reduce((sum, { remaining }) => sum + remaining, 0)

/** The run of the current question, or null when `questionId` is not that question. */
function runOf(state: StudyState, questionId: string): Run | null {
  if (state.view !== 'run' || state.run.phase === 'conversation') return null
  return currentQuestion(state.run).id === questionId ? state.run : null
}

export function studyReducer(state: StudyState, action: StudyAction): StudyState {
  switch (action.type) {
    case 'loading':
      return { view: 'loading' }
    case 'nothingDue':
      return { view: 'nothingDue' }
    case 'prepare':
      return { view: 'prep', session: action.session }
    case 'loadFailed':
      return { view: 'loadError' }
    case 'loaded':
      return action.session ? { view: 'resume', session: action.session } : { view: 'start' }
    case 'start':
      return startRun(action.session, action.talked ?? false)
    case 'continueTalk':
      return state.view === 'run' && state.run.phase === 'conversation' ? at({ ...state.run, talk: null }) : state
    case 'presented': {
      const run = runOf(state, action.questionId)
      if (!run) return state
      const queue = run.queue.map((q, i) => (i === run.index ? action.question : q))
      return { view: 'run', run: { ...run, queue } }
    }
    case 'presentFailed':
    case 'presentRetry': {
      const run = runOf(state, action.questionId)
      if (!run) return state
      return { view: 'run', run: { ...run, presentFailed: action.type === 'presentFailed' } }
    }
    case 'matched':
      return state.view === 'run' && state.run.phase === 'match'
        ? { view: 'run', run: { ...state.run, phase: 'question' } }
        : state
    case 'send': {
      const run = runOf(state, action.questionId)
      return run ? { view: 'run', run: sending(run, action.body) } : state
    }
    case 'sendFailed': {
      const run = runOf(state, action.questionId)
      return run ? { view: 'run', run: sendFailed(run, action.keep) } : state
    }
    case 'answered': {
      const run = runOf(state, action.questionId)
      if (!run?.answer) return state
      const { result } = action
      if (result.outcome === 'retry') return { view: 'run', run: { ...run, answer: null, result } }
      // A resent answer gets the open sentence questions again.
      const queued = new Set(run.queue.map((q) => q.id))
      const added = [result.retryQuestion, ...result.sentenceQuestions].filter(
        (q): q is Question => q !== null && !queued.has(q.id),
      )
      const queue = added.length ? [...run.queue, ...added] : run.queue
      const kind = currentQuestion(run).prompt?.kind
      // Neither has feedback to show: the user rated it, or the agent grades it later.
      if (kind === 'self_rate' || kind === 'written') return advance({ ...run, queue })
      const answer = { ...run.answer, status: 'saved' as const }
      return { view: 'run', run: { ...run, queue, answer, result, phase: 'feedback' } }
    }
    case 'next':
      return state.view === 'run' && state.run.phase === 'feedback' ? advance(state.run) : state
    case 'endFailed':
    case 'endRetry':
      return state.view === 'ending' ? { ...state, failed: action.type === 'endFailed' } : state
    case 'finished':
      return state.view === 'ending' ? { view: 'finished', session: action.session } : state
  }
}

// ---- matching the new words with their definitions ----

export type Pair = { word: string; definition: string; pronunciation?: string; partOfSpeech?: string }

/** The rows whose definition (by row) is right: same word and part of speech, or same text. */
export function rightPicks(pairs: Pair[], picks: ReadonlyMap<number, number>): Set<number> {
  const right = [...picks].filter(([row, picked]) => {
    const own = pairs[row]!
    const other = pairs[picked]!
    return (other.word === own.word && other.partOfSpeech === own.partOfSpeech) || other.definition === own.definition
  })
  return new Set(right.map(([row]) => row))
}

/** The definition shown in each row at first: sorted, rotated by one if that answers everything. */
export function initialOrder(pairs: Pair[]): number[] {
  const order = pairs.map((_, row) => row).sort((a, b) => pairs[a]!.definition.localeCompare(pairs[b]!.definition))
  const solved = rightPicks(pairs, new Map(order.entries())).size === pairs.length
  return solved ? [...order.slice(1), ...order.slice(0, 1)] : order
}

// ---- test ----

export type TestType = 'weekly' | 'retention' | 'hard_words' | 'custom'

export type Test = {
  id: string
  type: TestType
  status: 'in_progress' | 'paused' | 'submitted'
  startedAt: string | null
  remainingSeconds: number | null
  questionCount: number
  answeredCount: number
  skippedCount: number
  questions: Question[]
  agentExercises: { ready: number; total: number } | null
}

export type TestRun = QuestionRun & {
  type: TestType
  questionCount: number
  phase: 'question' | 'feedback'
  answered: number
  skipped: number
  /** Seconds left; null for a test without a clock. */
  remaining: number | null
  paused: boolean
  /** False for a test opened while paused: the server sends no questions then. */
  loaded: boolean
  /** Waiting for the agent's exercises; the questions come after `Continue`. */
  preparing: boolean
  unstarted: boolean
  agentExercises: Test['agentExercises']
  presentFailed: boolean
}

export type TestState = { view: 'loading' | 'loadError' | 'timeUp' } | { view: 'run'; run: TestRun }

export type TestAction =
  | { type: 'loading' | 'loadFailed' | 'timeUp' | 'next' | 'presentRetry' }
  | { type: 'loaded' | 'resumed'; test: Test; prep?: boolean }
  | { type: 'presented'; questionId: string; question: Question }
  | { type: 'presentFailed'; questionId: string }
  | { type: 'send'; questionId: string; body: AnswerBody }
  | { type: 'sendFailed'; questionId: string; keep: boolean }
  | { type: 'answered'; questionId: string; result: AnswerResult }
  | { type: 'tick' | 'paused'; remaining: number | null }

/** Only E9 and E11 can be without a prompt. */
export const needsPrep = (test: Test) =>
  test.status === 'in_progress' && test.questions.some((q) => q.prompt === null)

function toRun(test: Test, preparing = false): TestRun {
  return {
    type: test.type,
    questionCount: test.questionCount,
    queue: [...test.questions].sort((a, b) => a.position - b.position),
    index: 0,
    phase: 'question',
    answer: null,
    result: null,
    answered: test.answeredCount - test.skippedCount,
    skipped: test.skippedCount,
    // Nothing counts down on the preparation of a test that has not started.
    remaining: preparing && !test.startedAt ? null : test.remainingSeconds,
    paused: test.status === 'paused',
    loaded: test.status !== 'paused',
    preparing,
    unstarted: test.type === 'custom' && !test.startedAt,
    agentExercises: test.agentExercises,
    presentFailed: false,
  }
}

export const positionOf = (run: TestRun) =>
  run.queue[run.index] ? run.questionCount - run.queue.length + run.index + 1 : run.questionCount

export const unansweredCount = (run: TestRun) => run.questionCount - run.answered - run.skipped

const advanceTest = (run: TestRun): TestRun => ({ ...run, index: run.index + 1, phase: 'question', answer: null, result: null })

function testRunReducer(run: TestRun, action: TestAction): TestRun {
  const isCurrent = 'questionId' in action && run.queue[run.index]?.id === action.questionId
  switch (action.type) {
    case 'tick':
      return action.remaining === run.remaining ? run : { ...run, remaining: action.remaining }
    case 'paused':
      return { ...run, paused: true, remaining: action.remaining }
    case 'resumed':
      return run.loaded ? { ...run, paused: false, remaining: action.test.remainingSeconds } : toRun(action.test, action.prep)
    case 'presented':
      return { ...run, presentFailed: false, queue: run.queue.map((q) => (q.id === action.questionId ? action.question : q)) }
    case 'presentFailed':
      return isCurrent ? { ...run, presentFailed: true } : run
    case 'presentRetry':
      return { ...run, presentFailed: false }
    case 'next':
      return run.phase === 'feedback' ? advanceTest(run) : run
    case 'send':
      return isCurrent ? sending(run, action.body) : run
    case 'sendFailed':
      return isCurrent ? sendFailed(run, action.keep) : run
    case 'answered': {
      if (!isCurrent || !run.answer) return run
      const { result } = action
      if (result.outcome === 'retry') return { ...run, answer: null, result }
      const skipped = run.answer.body.skipped === true
      const counted = { ...run, answered: run.answered + (skipped ? 0 : 1), skipped: run.skipped + (skipped ? 1 : 0) }
      // Weekly and retention tests answer `saved`: nothing is shown before submission.
      if (run.queue[run.index]!.prompt?.kind === 'self_rate' || result.outcome === 'saved') return advanceTest(counted)
      return { ...counted, answer: { ...run.answer, status: 'saved' }, result, phase: 'feedback' }
    }
    default:
      return run
  }
}

export function testReducer(state: TestState, action: TestAction): TestState {
  switch (action.type) {
    case 'loading':
      return { view: 'loading' }
    case 'loadFailed':
      return { view: 'loadError' }
    case 'timeUp':
      return { view: 'timeUp' }
    case 'loaded':
      return { view: 'run', run: toRun(action.test, action.prep) }
    default: {
      if (state.view !== 'run') return state
      const run = testRunReducer(state.run, action)
      return run === state.run ? state : { view: 'run', run }
    }
  }
}

// ---- exercise set ----

export type SetQuestion = Omit<Question, 'status' | 'part'> & {
  status: 'unanswered' | 'answered' | 'pending' | 'graded'
  part: null
  result: {
    outcome: AnswerResult['outcome']
    reveal: Reveal | null
    answerText: string | null
    rating: Rating | null
    correctedText: string | null
    feedback: string | null
  } | null
}

export type Suggestion = {
  id: string
  word: string
  language: string
  partOfSpeech: string
  definition: string
  nativeMeaning: string | null
  example: string | null
  reason: string
  wordId: string | null
}

export type ExerciseSet = {
  id: string
  title: string | null
  attemptId: string
  number: number
  openAttemptId: string | null
  questions: SetQuestion[]
  canSuggest: boolean
  suggestions: Suggestion[]
}

export type SetState =
  | { view: 'loading' }
  | { view: 'failed' }
  | { view: 'run'; set: ExerciseSet; run: QuestionRun }
  | { view: 'ending'; set: ExerciseSet }
  | { view: 'result'; set: ExerciseSet }

export type SetAction =
  | { type: 'loading' | 'next' | 'loadFailed' }
  | { type: 'loaded'; set: ExerciseSet }
  | { type: 'send'; questionId: string; body: AnswerBody }
  | { type: 'sendFailed'; questionId: string; keep: boolean }
  | { type: 'answered'; questionId: string; result: AnswerResult }

const isOpen = (question: { status: string }) => question.status === 'unanswered'

/** At the first unanswered question from `from`, or past the last one. */
function atSet(set: ExerciseSet, from: number): SetState {
  const index = set.questions.findIndex((question, i) => i >= from && isOpen(question))
  if (index < 0) return { view: 'ending', set }
  const queue = set.questions as unknown as Question[]
  return { view: 'run', set, run: { queue, index, phase: 'question', answer: null, result: null } }
}

export function setReducer(state: SetState, action: SetAction): SetState {
  switch (action.type) {
    case 'loading':
      return { view: 'loading' }
    case 'loadFailed':
      return { view: 'failed' }
    case 'loaded':
      return action.set.questions.some(isOpen) ? atSet(action.set, 0) : { view: 'result', set: action.set }
    case 'next':
      return state.view === 'run' && state.run.phase === 'feedback' ? atSet(state.set, state.run.index + 1) : state
    default: {
      if (state.view !== 'run' || currentQuestion(state.run).id !== action.questionId) return state
      const { run } = state
      if (action.type === 'send') return { ...state, run: sending(run, action.body) }
      if (action.type === 'sendFailed') return { ...state, run: sendFailed(run, action.keep) }
      if (!run.answer) return state
      const { result } = action
      if (result.outcome === 'retry') return { ...state, run: { ...run, answer: null, result } }
      // The agent grades a written answer later, so there is nothing to show now.
      if (currentQuestion(run).prompt?.kind === 'written') return atSet(state.set, run.index + 1)
      return { ...state, run: { ...run, answer: { ...run.answer, status: 'saved' }, result, phase: 'feedback' } }
    }
  }
}
