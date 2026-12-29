import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'vob',
  component: 'Pane' as const,
  requestId: 'vob-dash',
  surface: 'terminal' as const,
  viewport: { columns: 120, rows: 40 },
  props: { title: 'vob', isFocused: true, bodyColumns: 80, placement: 'inline' as const, scroll: { offset: 0, bodyRows: 30 }, view: {} },
}

test('[TC-09] saves only on press, with the edited values', async ($, on) => {
  const calls: { tool: string; args: unknown }[] = []
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.focus', { plugin: '*' }, () => ({}))
  on('ui.toast', () => ({ value: undefined }))
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:vob:vob' } }))
  on('mcp.call', (_$, e) => {
    calls.push({ tool: e.tool, args: e.args })
    const data =
      e.tool === 'save_settings' ? e.args
      : e.tool === 'get_settings' ? { dailyNewLimit: 10, nativeLanguage: 'vi', newWordsPerGroup: 7 }
      : { retentionRate: null, streakDays: 0, levelCounts: [0, 0, 0, 0, 0], forecast: [], hardWords: [], hardWordCount: 0 }
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(data) }] } }
  })
  await $.command.run({
    command: 'vob-dash',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 120 },
  })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab-settings' })

  await ui.input({ key: 'limit', text: '99' })
  await ui.press({ key: 'save' })
  expect(await ui.find({ type: 'Text', text: /từ 5 đến 30/ })).toBeDefined()

  await ui.input({ key: 'limit', text: '12' })
  await ui.input({ key: 'language', text: 'JA' })
  expect(calls.filter((c) => c.tool === 'save_settings')).toHaveLength(0)
  await ui.press({ key: 'save' })
  expect(calls.filter((c) => c.tool === 'save_settings')).toEqual([
    { tool: 'save_settings', args: { dailyNewLimit: 12, nativeLanguage: 'ja' } },
  ])
})
