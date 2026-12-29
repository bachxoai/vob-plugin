import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'vob',
  component: 'Pane' as const,
  requestId: 'vob-dash',
  surface: 'terminal' as const,
  viewport: { columns: 120, rows: 40 },
  props: { title: 'vob', isFocused: true, bodyColumns: 80, placement: 'inline' as const, scroll: { offset: 0, bodyRows: 30 }, view: {} },
}
const WORD = {
  wordId: 'p1', text: 'run', language: 'en', pronunciation: null, version: 'v1', truncated: true,
  meanings: [{ partOfSpeech: 'verb', definition: 'move fast', nativeMeaning: null, examples: [], collocations: [], synonyms: [], antonyms: [] }],
}

async function open($: any, on: any, answers: Record<string, (args: any) => unknown> = {}) {
  const calls: { tool: string; args: any }[] = []
  const defaults: Record<string, (args: any) => unknown> = {
    list_public_words: () => ({ items: [{ id: 'p1', text: 'run', language: 'en', pronunciation: null, definition: 'move fast' }], nextCursor: null }),
    get_public_word: () => WORD,
    get_progress: () => ({ retentionRate: null, streakDays: 0, levelCounts: [0, 0, 0, 0, 0], forecast: [], hardWords: [], hardWordCount: 0 }),
  }
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.focus', { plugin: '*' }, () => ({}))
  on('ui.toast', () => ({ value: undefined }))
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:vob:vob' } }))
  on('mcp.call', (_$: any, e: any) => {
    calls.push({ tool: e.tool, args: e.args })
    const data = (answers[e.tool] ?? defaults[e.tool] ?? (() => ({})))(e.args)
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(data) }] } }
  })
  await $.command.run({ command: 'vob-dash', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab-public' })
  const of = (tool: string) => calls.filter((c) => c.tool === tool).map((c) => c.args)
  return { ui, of }
}

test('[TC-22] shows the truncated note and copies with the version seen', async ($, on) => {
  const { ui, of } = await open($, on, { copy_public_words: () => ({ results: [{ index: 0, status: 'created', wordId: 'w9' }] }) })
  await ui.press({ key: 'row-p1' })
  expect(await ui.find({ type: 'Text', text: /Sao chép lấy mọi nghĩa/ })).toBeDefined()
  await ui.press({ key: 'copy' })
  expect(of('copy_public_words')).toEqual([{ items: [{ wordId: 'p1', version: 'v1' }] }])
})

test('[TC-22] a changed word is loaded again', async ($, on) => {
  const { ui, of } = await open($, on, {
    copy_public_words: () => ({ results: [{ index: 0, status: 'error', error: { code: 'public_word_changed', message: 'This word has changed' } }] }),
  })
  await ui.press({ key: 'row-p1' })
  await ui.press({ key: 'copy' })
  expect(of('get_public_word')).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: /vừa được sửa/ })).toBeDefined()
})

test('[TC-24] a synonym keeps the question open', async ($, on) => {
  const { ui, of } = await open($, on, {
    practice_public_words: () => ({ questions: [{ wordId: 'p1', language: 'en', partOfSpeech: 'verb', stem: 'move fast', nativeMeaning: null }] }),
    answer_public_practice: (args) => (args.text === 'sprint' ? { outcome: 'synonym' } : { outcome: 'correct', accepted: ['run'] }),
  })
  await ui.press({ key: 'practice' })
  await ui.input({ key: 'answer', text: 'sprint' })
  expect(await ui.find({ type: 'Text', text: /đồng nghĩa/ })).toBeDefined()
  expect(await ui.find({ key: 'answer' })).toBeDefined()
  expect(await ui.find({ key: 'next-question' })).toBeUndefined()
  await ui.input({ key: 'answer', text: 'run' })
  expect(await ui.find({ key: 'next-question' })).toBeDefined()
  expect(of('answer_public_practice')).toEqual([{ wordId: 'p1', text: 'sprint' }, { wordId: 'p1', text: 'run' }])
})

test('[TC-23] a duplicate copy offers to add the meanings', async ($, on) => {
  const { ui, of } = await open($, on, {
    copy_public_words: (args) => ({
      results: [args.items[0].onDuplicate
        ? { index: 0, status: 'meanings_added', added: 1, skipped: 0 }
        : { index: 0, status: 'duplicate', word: { text: 'run', meanings: [] } }],
    }),
  })
  await ui.press({ key: 'row-p1' })
  await ui.press({ key: 'copy' })
  await ui.press({ key: 'dup-add' })
  expect(of('copy_public_words').at(-1)).toEqual({ items: [{ wordId: 'p1', version: 'v1', onDuplicate: 'add_meanings' }] })
})

test('[TC-24] a skipped word ends the round with its score', async ($, on) => {
  const { ui, of } = await open($, on, {
    practice_public_words: () => ({ questions: [{ wordId: 'p1', language: 'en', partOfSpeech: 'verb', stem: 'move fast', nativeMeaning: null }] }),
    answer_public_practice: () => ({ outcome: 'skipped', accepted: ['run'] }),
  })
  await ui.press({ key: 'practice' })
  await ui.press({ key: 'skip' })
  expect(of('answer_public_practice')).toEqual([{ wordId: 'p1', skipped: true }])
  await ui.press({ key: 'next-question' })
  expect(await ui.find({ type: 'Text', text: /Đúng 0\/1/ })).toBeDefined()
})
