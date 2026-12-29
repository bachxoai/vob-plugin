import { clean, type Ctx, type Failure } from './api'
import { LANGUAGE_CODES } from './shared'
import { Action, ErrorView, type RenderCtx, type Screen } from './views'

type Settings = { dailyNewLimit: number; nativeLanguage: string }

// The draft holds what the person typed; null until loaded.
let draft: { limit: string; language: string } | null = null
let error: Failure | null = null
let notice = ''
let generation = 0
let isSaving = false

const toDraft = (s: Settings) => ({ limit: String(s.dailyNewLimit), language: clean(s.nativeLanguage) })

async function load(ctx: Ctx): Promise<void> {
  const mine = ++generation
  draft = null
  error = null
  notice = ''
  ctx.redraw()
  const result = await ctx.call<Settings>('get_settings')
  if (mine !== generation) return
  if (result.ok) draft = toDraft(result.data)
  else error = result
  ctx.redraw()
}

function invalid(values: { limit: string; language: string }): string {
  const limit = Number(values.limit)
  if (!Number.isInteger(limit) || limit < 5 || limit > 30) return 'Số từ mới mỗi ngày: nhập số nguyên từ 5 đến 30.'
  if (!LANGUAGE_CODES.includes(values.language)) return 'Tiếng mẹ đẻ: nhập mã ISO 639-1, ví dụ vi, en, ja.'
  return ''
}

async function save(ctx: Ctx): Promise<void> {
  if (!draft || isSaving) return
  notice = invalid(draft)
  error = null
  if (notice) return ctx.redraw()
  isSaving = true
  const mine = generation
  ctx.redraw()
  const result = await ctx.call<Settings>('save_settings', {
    dailyNewLimit: Number(draft.limit),
    nativeLanguage: draft.language,
  })
  isSaving = false
  if (mine === generation) {
    if (result.ok) {
      draft = toDraft(result.data)
      ctx.toast('Đã lưu cài đặt.')
    } else error = result
  }
  ctx.redraw()
}

function languageName(code: string): string {
  if (!LANGUAGE_CODES.includes(code)) return ''
  try {
    return new Intl.DisplayNames(['vi'], { type: 'language' }).of(code) ?? ''
  } catch {
    return ''
  }
}

function render(ctx: RenderCtx) {
  const { E } = ctx
  const values = draft
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1}>
        <Action E={E} id="reload" label={error && !values ? 'Thử lại' : 'Tải lại'} hotkey="r" autoFocus onPress={() => load(ctx)} />
        {values && <Action E={E} id="save" label={isSaving ? 'Đang lưu…' : 'Lưu'} hotkey="s" onPress={() => save(ctx)} />}
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {!values && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {values && (
        <E.Box flexDirection="column">
          <E.Input key="limit" label="Số từ mới mỗi ngày" value={values.limit} submitLabel="xong"
            onInput={(v: string) => { values.limit = v.trim() }}
            onSubmit={(v: string) => { values.limit = v.trim(); ctx.redraw(); return ctx.focus('save') }} />
          <E.Input key="language" label="Tiếng mẹ đẻ (mã)" value={values.language} submitLabel="xong"
            onInput={(v: string) => { values.language = v.trim().toLowerCase(); ctx.redraw() }}
            onSubmit={(v: string) => { values.language = v.trim().toLowerCase(); ctx.redraw(); return ctx.focus('save') }} />
          <E.Text dimColor>{languageName(values.language)}</E.Text>
        </E.Box>
      )}
    </E.Box>
  )
}

export const settingsScreen: Screen = { load, render }
