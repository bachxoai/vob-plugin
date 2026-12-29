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
  id: 'w1', text: 'run', language: 'en', pronunciation: 'rʌn', contextSentence: null, source: null,
  topics: [], isDraft: false, isSuspended: false, isHard: false,
  meanings: [{ id: 'm1', level: 1, partOfSpeech: 'verb', definition: 'move fast', nativeMeaning: 'chạy', examples: ['a | b'], collocations: [], synonyms: [], antonyms: [] }],
}
const LIST = { items: [{ id: 'w1', text: 'run', language: 'en', definition: 'move fast', isDraft: false, isSuspended: false, isHard: false }], nextCursor: null }

/** Opens the words tab; `answers` maps a tool to its JSON answer. */
async function open($: any, on: any, answers: Record<string, (args: any) => unknown> = {}) {
  const calls: { tool: string; args: any }[] = []
  const defaults: Record<string, (args: any) => unknown> = { get_progress: () => ({ retentionRate: null, streakDays: 0, levelCounts: [0, 0, 0, 0, 0], forecast: [], hardWords: [], hardWordCount: 0 }), list_words: () => LIST, get_word: () => WORD, list_topics: () => ({ topics: [] }) }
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
  await ui.press({ key: 'tab-words' })
  const of = (tool: string) => calls.filter((c) => c.tool === tool).map((c) => c.args)
  return { ui, of }
}

test('[TC-10] lists words and filters them', async ($, on) => {
  const { ui, of } = await open($, on)
  expect(await ui.find({ key: 'row-w1' })).toBeDefined()
  await ui.input({ key: 'q', text: 'ru' })
  await ui.press({ key: 'flag-hard' })
  expect(of('list_words').at(-1)).toEqual({ q: 'ru', hard: 'true' })
})

test('[TC-14] deletes a word only after confirming', async ($, on) => {
  const { ui, of } = await open($, on)
  await ui.press({ key: 'row-w1' })
  await ui.press({ key: 'delete' })
  expect(of('delete_word')).toHaveLength(0)
  await ui.press({ key: 'keep' })
  await ui.press({ key: 'delete' })
  await ui.press({ key: 'confirm' })
  expect(of('delete_word')).toEqual([{ wordId: 'w1' }])
})

test('[TC-16] suspends a word', async ($, on) => {
  const { ui, of } = await open($, on)
  await ui.press({ key: 'row-w1' })
  await ui.press({ key: 'suspend' })
  expect(of('set_word_suspended')).toEqual([{ wordId: 'w1', suspended: true }])
})

test('[TC-12] a duplicate add offers to add meanings and resends', async ($, on) => {
  const { ui, of } = await open($, on, {
    add_word: (args) => ({
      results: [args.items[0].onDuplicate
        ? { index: 0, status: 'meanings_added', wordId: 'w1', added: 1, skipped: 0 }
        : { index: 0, status: 'duplicate', word: { wordId: 'w1', text: 'run' }, allMeaningsExist: false }],
    }),
  })
  await ui.press({ key: 'add' })
  expect(await ui.find({ type: 'Text', text: /công khai với người dùng khác/ })).toBeDefined()
  await ui.input({ key: 'f-text', text: 'run' })
  await ui.input({ key: 'f-language', text: 'en' })
  await ui.input({ key: 'm0-partOfSpeech', text: 'verb' })
  await ui.input({ key: 'm0-definition', text: 'operate' })
  await ui.input({ key: 'm0-examples', text: 'x | y' })
  await ui.press({ key: 'save' })
  expect(await ui.find({ key: 'dup-open' })).toBeDefined()
  await ui.press({ key: 'dup-add' })
  const word = { text: 'run', language: 'en' }
  const meanings = [{ partOfSpeech: 'verb', definition: 'operate', examples: ['x', 'y'] }]
  expect(of('add_word')).toEqual([
    { items: [{ word, meanings }] },
    { items: [{ word, meanings, onDuplicate: 'add_meanings' }] },
  ])
})

test('[TC-13] edit sends only what changed, "" clears', async ($, on) => {
  const { ui, of } = await open($, on)
  await ui.press({ key: 'row-w1' })
  await ui.press({ key: 'edit' })
  await ui.input({ key: 'f-pronunciation', text: '' })
  await ui.input({ key: 'm0-definition', text: 'to move fast' })
  await ui.press({ key: 'save' })
  expect(of('edit_word')).toEqual([{ wordId: 'w1', pronunciation: '', meanings: [{ id: 'm1', definition: 'to move fast' }] }])
})

test('[TC-17] creates and deletes a topic', async ($, on) => {
  const { ui, of } = await open($, on, { list_topics: () => ({ topics: [{ topicId: 't1', name: 'Work' }] }) })
  await ui.press({ key: 'topics' })
  await ui.input({ key: 'topic-name', text: 'Travel' })
  expect(of('create_topic')).toEqual([{ name: 'Travel' }])
  await ui.press({ key: 'topic-row-t1' })
  await ui.press({ key: 'delete' })
  expect(of('delete_topic')).toHaveLength(0)
  await ui.press({ key: 'confirm' })
  expect(of('delete_topic')).toEqual([{ topicId: 't1' }])
})

test('[TC-11] load more sends the cursor and appends', async ($, on) => {
  const { ui, of } = await open($, on, {
    list_words: (args) => (args.cursor
      ? { items: [{ ...LIST.items[0], id: 'w2', text: 'jog' }], nextCursor: null }
      : { ...LIST, nextCursor: 'c1' }),
  })
  await ui.press({ key: 'more' })
  expect(of('list_words').at(-1)).toEqual({ cursor: 'c1' })
  expect(await ui.find({ key: 'row-w1' })).toBeDefined()
  expect(await ui.find({ key: 'row-w2' })).toBeDefined()
  expect(await ui.find({ key: 'more' })).toBeUndefined()
})

test('[TC-15] deleting a meaning asks first and warns on the last one', async ($, on) => {
  const { ui, of } = await open($, on, { delete_meaning: () => ({ wordDeleted: true }) })
  await ui.press({ key: 'row-w1' })
  await ui.press({ key: 'del-meaning-m1' })
  expect(await ui.find({ type: 'Text', text: /nghĩa cuối/ })).toBeDefined()
  expect(of('delete_meaning')).toHaveLength(0)
  await ui.press({ key: 'confirm' })
  expect(of('delete_meaning')).toEqual([{ wordId: 'w1', meaningId: 'm1' }])
})

test('[TC-17] renames a topic', async ($, on) => {
  const { ui, of } = await open($, on, { list_topics: () => ({ topics: [{ topicId: 't1', name: 'Work' }] }) })
  await ui.press({ key: 'topics' })
  await ui.press({ key: 'topic-row-t1' })
  await ui.input({ key: 'topic-name', text: 'Office' })
  expect(of('rename_topic')).toEqual([{ topicId: 't1', name: 'Office' }])
})

test('[TC-18] enrich puts the skill command in the prompt', async ($, on) => {
  const filled: string[] = []
  on('ui.close', () => ({ value: undefined }))
  on('prompt.fill', (_$: any, e: any) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  const id = '11111111-1111-4111-8111-111111111111'
  const { ui } = await open($, on, {
    list_words: () => ({ items: [{ ...LIST.items[0], id }], nextCursor: null }),
    get_word: () => ({ ...WORD, id }),
  })
  await ui.press({ key: `row-${id}` })
  await ui.press({ key: 'enrich' })
  expect(filled).toEqual([`/vob:enrich-word ${id}`])
})
