import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'vob',
  component: 'Pane' as const,
  requestId: 'vob-dash',
  surface: 'terminal' as const,
  viewport: { columns: 120, rows: 40 },
  props: { title: 'vob', isFocused: true, bodyColumns: 80, placement: 'inline' as const, scroll: { offset: 0, bodyRows: 30 }, view: {} },
}
// "text,language\nrun,en\n"
const BASE64 = 'dGV4dCxsYW5ndWFnZQpydW4sZW4K'

async function open($: any, on: any, summary: object) {
  const calls: any[] = []
  const reads: string[] = []
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.focus', { plugin: '*' }, () => ({}))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.read', (_$: any, e: any) => {
    reads.push(e.path)
    return { value: { base64: BASE64 } }
  })
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:vob:vob' } }))
  on('mcp.call', (_$: any, e: any) => {
    if (e.tool === 'import_words') calls.push(e.args)
    const data = e.tool !== 'import_words' ? { retentionRate: null, streakDays: 0, levelCounts: [0, 0, 0, 0, 0], forecast: [], hardWords: [], hardWordCount: 0 }
      : e.args.mode === 'save' ? { savedWordCount: 1, savedMeaningCount: 1, skippedRowCount: 0 }
      : summary
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(data) }] } }
  })
  await $.command.run({ command: 'vob-dash', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab-import' })
  return { ui, calls, reads }
}

test('[TC-19] previews the bytes, saves the same string only on press', async ($, on) => {
  const { ui, calls, reads } = await open($, on, { rowCount: 1, newCount: 0, duplicateCount: 1, invalidCount: 0, rows: [{ rowNumber: 2, text: 'run', status: 'duplicate' }] })
  await ui.input({ key: 'path', text: '/tmp/words.csv' })
  expect(calls).toEqual([{ csvBase64: BASE64, mode: 'preview' }])
  expect(await ui.find({ type: 'Text', text: /run,en/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /công khai với người dùng khác/ })).toBeDefined()
  await ui.press({ key: 'dup-add' })
  await ui.press({ key: 'save' })
  expect(calls[1]).toEqual({ csvBase64: BASE64, mode: 'save', onDuplicate: 'add_meanings' })
  expect(reads).toHaveLength(1)
})

test('[TC-20] invalid rows block saving', async ($, on) => {
  const { ui, calls } = await open($, on, { rowCount: 1, newCount: 0, duplicateCount: 0, invalidCount: 1, rows: [{ rowNumber: 2, text: 'run', status: 'invalid', errors: [{ field: 'definition', code: 'required' }] }] })
  await ui.input({ key: 'path', text: '/tmp/words.csv' })
  expect(await ui.find({ type: 'Text', text: /definition \(required\)/ })).toBeDefined()
  expect(await ui.find({ key: 'save' })).toBeUndefined()
  expect(calls).toHaveLength(1)
})

test('[TC-20] refuses a file that is not .csv', async ($, on) => {
  const { ui, calls, reads } = await open($, on, {})
  await ui.input({ key: 'path', text: '/tmp/words.txt' })
  expect(await ui.find({ type: 'Text', text: /file \.csv/ })).toBeDefined()
  expect(reads).toHaveLength(0)
  expect(calls).toHaveLength(0)
})

test('[TC-21] a file over 1 MB is not sent', async ($, on) => {
  const calls: string[] = []
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.focus', { plugin: '*' }, () => ({}))
  // 1_048_577 bytes once decoded.
  on('fs.read', () => ({ value: { base64: 'A'.repeat(1_398_104) + 'AA==' } }))
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:vob:vob' } }))
  on('mcp.call', (_$: any, e: any) => {
    calls.push(e.tool)
    return { value: { isError: false, content: [{ type: 'text', text: '{"levelCounts":[0,0,0,0,0],"forecast":[],"hardWords":[]}' }] } }
  })
  await $.command.run({ command: 'vob-dash', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab-import' })
  await ui.input({ key: 'path', text: '/tmp/big.csv' })
  expect(await ui.find({ type: 'Text', text: /lớn hơn 1 MB/ })).toBeDefined()
  expect(calls).not.toContain('import_words')
})
