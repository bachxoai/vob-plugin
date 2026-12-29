import { clean, makeRequests, type Ctx, type Failure } from './api'
import { CSV_COLUMNS, MAX_CSV_BYTES, MAX_CSV_ROWS } from './shared'
import { Action, ErrorView, PUBLIC_NOTICE, type RenderCtx, type Screen } from './views'

type Summary = { rowCount: number; newCount: number; duplicateCount: number; invalidCount: number }
type Problem = {
  rowNumber: number
  text: string
  status: 'duplicate' | 'invalid'
  errors?: { field: string; code: string }[]
  duplicateOfRow?: number
}
type Saved = { savedWordCount: number; savedMeaningCount: number; skippedRowCount: number }

/** The bytes the person previewed; saving sends exactly these, without reading the file again. */
type Preview = Summary & { path: string; base64: string; lines: string[]; rows: Problem[] }

const LINES_PER_PAGE = 20

let path = ''
let preview: Preview | null = null
let page = 0
let addMeanings = false
let saved: Saved | null = null
let error: Failure | null = null
let notice = ''
let busy = ''
/** Bumped by every preview and reset, so that a slow file read cannot bring an older one back. */
let run = 0
const requests = makeRequests()

async function load(ctx: Ctx) {
  requests.reset()
  run++
  path = ''
  preview = null
  saved = null
  error = null
  notice = ''
  busy = ''
  ctx.redraw()
}

const byteLength = (base64: string) => (base64.length / 4) * 3 - (base64.match(/=*$/)?.[0].length ?? 0)

function linesOf(base64: string): string[] {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const lines = new TextDecoder('utf-8').decode(bytes).split(/\r\n|\r|\n/)
  while (lines.length && !lines.at(-1)) lines.pop()
  return lines
}

async function runPreview(ctx: Ctx) {
  if (busy) return
  const file = path.trim()
  const mine = ++run
  requests.reset()
  preview = null
  saved = null
  error = null
  notice = /\.csv$/i.test(file) ? '' : 'Nhập đường dẫn tới một file .csv.'
  if (notice) return ctx.redraw()
  busy = 'Đang xem trước…'
  ctx.redraw()
  let base64: string
  try {
    base64 = await ctx.readFile(file, MAX_CSV_BYTES + 1)
  } catch (err) {
    if (mine !== run) return
    busy = ''
    notice = `Không đọc được file: ${clean(err instanceof Error ? err.message : err)}`
    return ctx.redraw()
  }
  if (mine !== run) return
  if (byteLength(base64) > MAX_CSV_BYTES) {
    busy = ''
    notice = 'File lớn hơn 1 MB.'
    return ctx.redraw()
  }
  const result = await requests.read<Summary & { rows: Problem[] }>(ctx, 'import_words', { csvBase64: base64, mode: 'preview' })
  if (!result) return
  busy = ''
  if (result.ok) {
    preview = { ...result.data, path: file, base64, lines: linesOf(base64) }
    page = 0
    addMeanings = false
  } else error = result
  ctx.redraw()
}

async function save(ctx: Ctx) {
  const current = preview
  if (!current || current.invalidCount > 0 || busy) return
  busy = 'Đang lưu…'
  error = null
  ctx.redraw()
  const result = await requests.write<Saved>(ctx, 'import_words', {
    csvBase64: current.base64,
    mode: 'save',
    ...(addMeanings ? { onDuplicate: 'add_meanings' } : {}),
  })
  if (!result) return
  busy = ''
  if (result.ok) {
    saved = result.data
    preview = null
    ctx.toast('Đã import.')
    ctx.redraw()
    return ctx.focus('reload')
  }
  error = result
  ctx.redraw()
}

function renderPreview(ctx: RenderCtx, p: Preview) {
  const { E } = ctx
  const pages = Math.max(1, Math.ceil(p.lines.length / LINES_PER_PAGE))
  const turn = (by: number) => {
    page = Math.min(pages - 1, Math.max(0, page + by))
    ctx.redraw()
  }
  const choice = (id: string, value: boolean, label: string) => (
    <E.Button key={id} plain label={`${addMeanings === value ? '(●)' : '( )'} ${label}`}
      onPress={() => { addMeanings = value; ctx.redraw() }} />
  )
  return (
    <E.Box flexDirection="column">
      <E.Text bold color="claude">Nội dung {clean(p.path)} (trang {page + 1}/{pages})</E.Text>
      {p.lines.slice(page * LINES_PER_PAGE, (page + 1) * LINES_PER_PAGE).map((line, i) => (
        <E.Text key={`line-${i}`}>{page * LINES_PER_PAGE + i + 1}: {clean(line.replace(/\t/g, ' '))}</E.Text>
      ))}
      {pages > 1 && (
        <E.Box columnGap={1}>
          <Action E={E} id="prev" label="Trang trước" hotkey="j" onPress={() => turn(-1)} />
          <Action E={E} id="next" label="Trang sau" hotkey="k" onPress={() => turn(1)} />
        </E.Box>
      )}
      <E.Box marginTop={1} flexDirection="column">
        <E.Text>{p.rowCount} dòng · {p.newCount} mới · {p.duplicateCount} trùng · {p.invalidCount} lỗi</E.Text>
        {p.rows.map((row) => (
          <E.Text key={`row-${row.rowNumber}`} color={row.status === 'invalid' ? 'error' : 'warning'}>
            {row.status === 'invalid' ? '✗' : '⚠'} dòng {row.rowNumber} {clean(row.text)}:{' '}
            {row.errors?.map((e) => `${clean(e.field)} (${clean(e.code)})`).join(', ') ??
              (row.duplicateOfRow ? `trùng dòng ${row.duplicateOfRow}` : 'đã có trong thư viện')}
          </E.Text>
        ))}
      </E.Box>
      {p.invalidCount > 0 && <E.Text color="warning">Còn dòng lỗi: sửa file rồi xem trước lại.</E.Text>}
      {p.duplicateCount > 0 && (
        <E.Box flexDirection="column">
          <E.Text bold>Dòng trùng (áp dụng cho cả file)</E.Text>
          {choice('dup-skip', false, 'Bỏ qua')}
          {choice('dup-add', true, 'Thêm nghĩa')}
        </E.Box>
      )}
      <E.Text dimColor>Ở đây không ghi đè và không chọn theo từng dòng được như trên web.</E.Text>
      <E.Text dimColor>{PUBLIC_NOTICE}</E.Text>
      {p.invalidCount === 0 && <Action E={E} id="save" label="Lưu" hotkey="s" onPress={() => save(ctx)} />}
    </E.Box>
  )
}

function render(ctx: RenderCtx) {
  const { E } = ctx
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label="Làm lại" hotkey="r" autoFocus onPress={() => load(ctx)} />
        <Action E={E} id="path-focus" label="Nhập đường dẫn" hotkey="f" onPress={() => ctx.focus('path')} />
        <Action E={E} id="preview" label="Xem trước" hotkey="p" onPress={() => runPreview(ctx)} />
      </E.Box>
      <E.Input key="path" label="File CSV" placeholder="/đường/dẫn/words.csv" value={path} submitLabel="xem trước"
        onInput={(v: string) => { path = v }}
        onSubmit={async (v: string) => { path = v; await runPreview(ctx); await ctx.focus('preview') }} />
      <E.Text dimColor>Cột: {CSV_COLUMNS.join(',')}</E.Text>
      <E.Text dimColor>Tối đa {MAX_CSV_ROWS} dòng, 1 MB; nhiều giá trị trong một ô cách nhau bằng |.</E.Text>
      {busy && <E.Text dimColor>{busy}</E.Text>}
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {error && <ErrorView E={E} error={error} />}
      {saved && (
        <E.Text color="success">
          ✓ Đã lưu {saved.savedWordCount} từ, {saved.savedMeaningCount} nghĩa; bỏ qua {saved.skippedRowCount} dòng.
        </E.Text>
      )}
      {preview && renderPreview(ctx, preview)}
    </E.Box>
  )
}

export const importScreen: Screen = { load, render }
