import { clean, type Ctx, type Failure } from './api'
import { Action, ErrorView, type RenderCtx, type Screen } from './views'

type Progress = {
  retentionRate: number | null
  streakDays: number
  levelCounts: number[]
  forecast: { date: string; count: number }[]
  hardWords: { wordId: string; text: string; language: string | null }[]
  hardWordCount: number
}

const LEVELS = ['Mới', 'Nhận ra', 'Nhớ lại', 'Hiểu', 'Dùng']
const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const BAR = 20

let data: Progress | null = null
let error: Failure | null = null
let generation = 0

async function load(ctx: Ctx): Promise<void> {
  const mine = ++generation
  data = null
  error = null
  ctx.redraw()
  const result = await ctx.call<Progress>('get_progress')
  if (mine !== generation) return
  if (result.ok) data = result.data
  else error = result
  ctx.redraw()
}

const bar = (value: number, max: number) => '█'.repeat(max > 0 ? Math.ceil((value / max) * BAR) : 0)

function render(ctx: RenderCtx) {
  const { E } = ctx
  const p = data
  const isEmpty = p && p.levelCounts.every((n) => n === 0) && p.retentionRate === null && p.streakDays === 0
  return (
    <E.Box flexDirection="column">
      <Action E={E} id="reload" label={error ? 'Thử lại' : 'Tải lại'} hotkey="r" autoFocus onPress={() => load(ctx)} />
      {error && <ErrorView E={E} error={error} />}
      {!p && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {isEmpty && <E.Text dimColor>Chưa có tiến độ. Lưu vài từ và ôn chúng.</E.Text>}
      {p && !isEmpty && (
        <E.Box flexDirection="column">
          <E.Text>Tỷ lệ ghi nhớ (30 ngày): {p.retentionRate === null ? 'chưa có lượt ôn' : `${Math.round(p.retentionRate * 100)}%`}</E.Text>
          <E.Text>Chuỗi ngày học: {p.streakDays} ngày</E.Text>
          <E.Box marginTop={1} flexDirection="column">
            <E.Text bold color="claude">Số nghĩa theo cấp</E.Text>
            {LEVELS.map((name, level) => (
              <E.Text key={`level-${level}`} wrap="truncate-end">
                {`L${level} ${name}`.padEnd(12)} {bar(p.levelCounts[level] ?? 0, Math.max(...p.levelCounts))} {p.levelCounts[level] ?? 0}
              </E.Text>
            ))}
          </E.Box>
          <E.Box marginTop={1} flexDirection="column">
            <E.Text bold color="claude">Lượt ôn 7 ngày tới</E.Text>
            {p.forecast.map((day, i) => (
              <E.Text key={`day-${i}`} wrap="truncate-end">
                {(i === 0 ? 'Hôm nay' : WEEKDAYS[new Date(`${clean(day.date)}T00:00:00Z`).getUTCDay()] ?? '').padEnd(8)} {bar(day.count, Math.max(...p.forecast.map((d) => d.count)))} {day.count}
              </E.Text>
            ))}
          </E.Box>
          {p.hardWordCount > 0 && (
            <E.Box marginTop={1} flexDirection="column">
              <E.Text bold color="claude">Từ khó ({p.hardWordCount})</E.Text>
              {p.hardWords.map((word) => (
                <E.Text key={`hard-${word.wordId}`} wrap="truncate-end">
                  • {clean(word.text)}{word.language ? ` (${clean(word.language)})` : ''}
                </E.Text>
              ))}
            </E.Box>
          )}
        </E.Box>
      )}
    </E.Box>
  )
}

export const progressScreen: Screen = { load, render }
