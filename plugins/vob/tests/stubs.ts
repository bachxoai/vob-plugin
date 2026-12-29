// Stubs shared by the study, test and set screen tests.
import { mock } from 'claude-code/testing'

export const PANE = {
  plugin: 'vob',
  component: 'Pane' as const,
  requestId: 'vob-dash',
  surface: 'terminal' as const,
  viewport: { columns: 120, rows: 40 },
  props: { title: 'vob', isFocused: true, bodyColumns: 80, placement: 'inline' as const, scroll: { offset: 0, bodyRows: 30 }, view: {} },
}
export const ID = '11111111-1111-4111-8111-111111111111'
export const ID2 = '22222222-2222-4222-8222-222222222222'

/** A tool answer that is an error. */
export const fail = (code: string) => ({ __error: { code, message: code } })

export const run = ($: any) =>
  $.command.run({ command: 'vob-dash', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })

/** Opens `tab`; `answers` maps a tool to its JSON answer. */
export async function open($: any, on: any, tab: string, answers: Record<string, (args: any) => unknown>, isFilled = true) {
  const calls: { tool: string; args: any }[] = []
  const filled: string[] = []
  const clock = mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.focus', { plugin: '*' }, () => ({}))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.fill', (_$: any, e: any) => {
    filled.push(e.text)
    return { isFilled }
  })
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:vob:vob' } }))
  on('mcp.call', (_$: any, e: any) => {
    calls.push({ tool: e.tool, args: e.args })
    const progress = () => ({ retentionRate: null, streakDays: 0, levelCounts: [0, 0, 0, 0, 0], forecast: [], hardWords: [], hardWordCount: 0 })
    const data: any = (answers[e.tool] ?? (e.tool === 'get_progress' ? progress : () => ({})))(e.args)
    const isError = Boolean(data?.__error)
    return { value: { isError, content: [{ type: 'text', text: JSON.stringify(isError ? data.__error : data) }] } }
  })
  await run($)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: `tab-${tab}` })
  const of = (tool: string) => calls.filter((c) => c.tool === tool).map((c) => c.args)
  return { ui, of, filled, clock, calls }
}
