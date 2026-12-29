// The /vob-dash pane. The only file that touches the mods API.
import type { Elements, EngineInterface, On } from 'claude-code'
import { clean, parseResult, type Ctx, type ToolResult } from './api'
import { importScreen } from './screen_import'
import { progressScreen } from './screen_progress'
import { publicScreen } from './screen_public'
import { setsScreen } from './screen_sets'
import { settingsScreen } from './screen_settings'
import { studyScreen } from './screen_study'
import { testsScreen } from './screen_tests'
import { wordsScreen } from './screen_words'
import type { El, Screen } from './views'

const PANE = 'vob-dash'

const TABS: { id: string; name: string; screen: Screen }[] = [
  { id: 'words', name: 'Từ vựng', screen: wordsScreen },
  { id: 'import', name: 'Import', screen: importScreen },
  { id: 'study', name: 'Ôn tập', screen: studyScreen },
  { id: 'tests', name: 'Kiểm tra', screen: testsScreen },
  { id: 'sets', name: 'Bộ đề', screen: setsScreen },
  { id: 'public', name: 'Kho công khai', screen: publicScreen },
  { id: 'progress', name: 'Tiến độ', screen: progressScreen },
  { id: 'settings', name: 'Cài đặt', screen: settingsScreen },
]

let tab = 'progress'
/** A command the prompt did not take; shown until another tab is chosen. */
let unfilled = ''

const screenOf = (id: string) => TABS.find((t) => t.id === id)!.screen

async function callTool<T>($: EngineInterface, tool: string, args: Record<string, unknown>): Promise<ToolResult<T>> {
  try {
    const connection = await $.mcp.connect('vob')
    if (!connection.isConnected) return { ok: false, code: connection.reason, message: clean(connection.message) }
    return parseResult<T>(await $.mcp.call(connection.server, tool, args))
  } catch (err) {
    return { ok: false, code: 'transport', message: clean(err instanceof Error ? err.message : err) }
  }
}

function makeCtx($: EngineInterface): Ctx {
  return {
    call: <T,>(tool: string, args: Record<string, unknown> = {}) => callTool<T>($, tool, args),
    redraw: () => {
      $.ui.invalidate('ui.render')
    },
    focus: async (key) => {
      await $.ui.focus({ requestId: PANE, key })
    },
    toast: (text) => {
      $.ui.toast(text)
    },
    fillPrompt: async (text) => {
      const { isFilled } = await $.prompt.fill({ text })
      unfilled = isFilled ? '' : text
      if (!isFilled) {
        $.ui.invalidate('ui.render')
        return false
      }
      screenOf(tab).leave?.()
      await $.ui.close({ id: PANE })
      $.ui.toast('Enter để chạy')
      return true
    },
    now: () => $.clock.now(),
    every: (ms, fn) => $.clock.every(ms, fn),
    readFile: async (path, length) => (await $.fs.read(path, { as: 'bytes', length })).base64,
  }
}

async function show($: EngineInterface, id: string): Promise<void> {
  screenOf(tab).leave?.()
  tab = id
  unfilled = ''
  const ctx = makeCtx($)
  ctx.redraw()
  // Every screen draws `reload`, so the focus always has a target.
  await ctx.focus('reload')
  await screenOf(id).load(ctx)
}

export function register(on: On) {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'vob-dash', description: 'Mở bảng học từ vựng vob' })
    return next(e)
  })

  on('command.run', { command: 'vob-dash' }, async ($) => {
    await $.ui.open({ id: PANE, title: 'vob', focus: true, closeOnEscape: true })
    unfilled = ''
    await screenOf(tab).load(makeCtx($))
    return {}
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    screenOf(tab).leave?.()
    return next(e)
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const E = $.ui.resolve(e) as Elements['terminal'] as El
    const screen = screenOf(tab)
    return (
      <E.Box flexDirection="column">
        <E.Box flexWrap="wrap" columnGap={2}>
          {TABS.map((t, i) =>
            t.id === tab
              ? <E.Text key={`active-${t.id}`} inverse bold color="claude">{` ${i + 1}: ${t.name} `}</E.Text>
              : <E.Button key={`tab-${t.id}`} plain hotkey={String(i + 1)} label={t.name} onPress={() => show($, t.id)} />,
          )}
        </E.Box>
        <E.Box marginTop={1} flexDirection="column">
          {unfilled && <E.Text color="warning">⚠ Không điền được prompt, hãy gõ lệnh: {unfilled}</E.Text>}
          {screen.render({ ...makeCtx($), E })}
        </E.Box>
        <E.Box marginTop={1}>
          <E.Text dimColor wrap="truncate-end">
            {e.props.isFocused ? '1-8 chuyển mục · ↑↓ di chuyển · Enter chọn · Esc đóng' : 'click hoặc ctrl+x tab để dùng phím'}
          </E.Text>
        </E.Box>
      </E.Box>
    )
  })
}
