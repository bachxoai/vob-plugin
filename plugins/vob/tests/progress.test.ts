import { expect, test } from 'claude-code/testing'
import { clean } from '../hooks/api'

const PANE = {
  plugin: 'vob',
  component: 'Pane' as const,
  requestId: 'vob-dash',
  surface: 'terminal' as const,
  viewport: { columns: 120, rows: 40 },
  props: { title: 'vob', isFocused: true, bodyColumns: 80, placement: 'inline' as const, scroll: { offset: 0, bodyRows: 30 }, view: {} },
}
const RUN = {
  command: 'vob-dash',
  args: '',
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: true, columns: 120 },
}
const PROGRESS = {
  retentionRate: 0.82,
  streakDays: 5,
  levelCounts: [3, 2, 1, 0, 4],
  forecast: [{ date: '2026-12-29', count: 7 }, { date: '2026-12-30', count: 2 }],
  hardWords: [{ wordId: 'w1', text: 'obfus\u001bcate', language: 'en' }],
  hardWordCount: 1,
}

const text = (value: string, isError = false) => ({ value: { isError, content: [{ type: 'text', text: value }] } })

/** Stubs the pane and the connection; `answer` stands in for `mcp.call`. */
function stubs(on: any, answer: () => unknown, connection: object = { isConnected: true, server: 'plugin:vob:vob' }) {
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('mcp.connect', () => ({ value: connection }))
  on('mcp.call', answer)
}

async function open($: any) {
  await $.command.run(RUN)
  return $.ui.mount(PANE)
}

test('[TC-05] draws the figures of get_progress', async ($, on) => {
  stubs(on, () => text(JSON.stringify(PROGRESS)))
  const ui = await open($)
  expect(await ui.find({ type: 'Text', text: /82%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /5 ngày/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /obfuscate/ })).toBeDefined()
})

test('[TC-06] auth refusal shows how to sign in', async ($, on) => {
  stubs(on, () => text('{}'), { isConnected: false, reason: 'auth', message: 'needs sign-in' })
  const ui = await open($)
  expect(await ui.find({ type: 'Text', text: /Authenticate/ })).toBeDefined()
  expect(await ui.find({ key: 'reload' })).toBeDefined()
})

test('[TC-07] a tool error shows its message', async ($, on) => {
  stubs(on, () => text(JSON.stringify({ code: 'internal', message: 'Internal error' }), true))
  const ui = await open($)
  expect(await ui.find({ type: 'Text', text: /Internal error/ })).toBeDefined()
})

test('[TC-07] a refused call shows an error with retry', async ($, on) => {
  stubs(on, () => ({ deny: 'blocked by policy' }))
  const ui = await open($)
  expect(await ui.find({ type: 'Text', text: /✗.*blocked by policy/ })).toBeDefined()
  expect(await ui.find({ key: 'reload' })).toBeDefined()
})

test('[TC-07] text that is not JSON shows an error, retry loads again', async ($, on) => {
  let answer = 'not json'
  stubs(on, () => text(answer))
  on('ui.focus', { plugin: '*' }, () => ({}))
  const ui = await open($)
  expect(await ui.find({ type: 'Text', text: /✗ not json/ })).toBeDefined()
  answer = JSON.stringify(PROGRESS)
  await ui.press({ key: 'reload' })
  expect(await ui.find({ type: 'Text', text: /82%/ })).toBeDefined()
})

test('[TC-08] clean drops control characters and keeps newlines on request', () => {
  expect(clean('a\u001b[31mb\nc\u009b')).toBe('a[31mbc')
  expect(clean('a\nb\u001b', true)).toBe('a\nb')
})

test('[TC-06] an unconfigured server points at server_url', async ($, on) => {
  stubs(on, () => text('{}'), { isConnected: false, reason: 'failed', message: 'no url' })
  const ui = await open($)
  expect(await ui.find({ type: 'Text', text: /server_url/ })).toBeDefined()
  expect(await ui.find({ key: 'reload' })).toBeDefined()
})
