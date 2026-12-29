// Draw-only pieces shared by the screens. Elements come in as `E`.
import type { Elements, RenderChildren } from 'claude-code'
import { clean, type Ctx, type Failure } from './api'
import type { DiffSegment } from './shared'

export type El = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Input'>
export type RenderCtx = Ctx & { E: El }

export type Screen = {
  load(ctx: Ctx): Promise<void>
  /** The pane closed or another tab is shown. */
  leave?(): void
  render(ctx: RenderCtx): RenderChildren
}

/** The date part of a server timestamp. */
export const day = (value: string) => clean(value).slice(0, 10)

/** `[-x]` is typed but not wanted, `[+x]` is wanted but not typed. */
export const diffText = (diff: DiffSegment[]) =>
  diff.map((s) => (s.type === 'same' ? clean(s.text) : s.type === 'del' ? `[-${clean(s.text)}]` : `[+${clean(s.text)}]`)).join('')

const CONFIGURE = 'Mở /plugin → cấu hình vob → server_url (địa chỉ /mcp lấy từ web vob), rồi kiểm tra server.'

const HINTS: Record<string, string> = {
  auth: 'Đăng nhập: /mcp → vob → Authenticate',
  unlisted: CONFIGURE,
  failed: CONFIGURE,
  disabled: CONFIGURE,
}

export function ErrorView({ E, error }: { E: El; error: Failure }) {
  const hint = HINTS[error.code]
  return (
    <E.Box flexDirection="column">
      <E.Text color="error">✗ {error.message}</E.Text>
      {hint && <E.Text color="warning">{hint}</E.Text>}
    </E.Box>
  )
}

/** The action bar button; `reload` is on every screen state so the focus always has a target. */
export function Action({ E, id, label, hotkey, autoFocus, danger, onPress }: {
  E: El; id: string; label: string; hotkey?: string; autoFocus?: boolean; danger?: boolean; onPress: () => unknown
}) {
  return (
    <E.Box borderStyle="round" borderColor={danger ? 'red' : 'blue'} paddingX={1}>
      <E.Button key={id} plain hotkey={hotkey} label={label} autoFocus={autoFocus ? true : undefined} onPress={onPress} />
    </E.Box>
  )
}

export const PUBLIC_NOTICE =
  'Từ đã lưu là công khai với người dùng khác (không gồm câu ngữ cảnh, nguồn, chủ đề).'

export type MeaningView = {
  partOfSpeech?: string | null
  definition?: string | null
  nativeMeaning?: string | null
  examples?: string[]
  collocations?: string[]
  synonyms?: (string | { text: string })[]
  antonyms?: (string | { text: string })[]
}

const LISTS = [
  ['examples', 'Ví dụ'],
  ['collocations', 'Kết hợp từ'],
  ['synonyms', 'Đồng nghĩa'],
  ['antonyms', 'Trái nghĩa'],
] as const

/** One meaning of a word; every list item on its own line. */
export function Meaning({ E, meaning, number }: { E: El; meaning: MeaningView; number: number }) {
  return (
    <E.Box flexDirection="column" marginTop={1}>
      <E.Text bold color="claude">Nghĩa {number} {clean(meaning.partOfSpeech)}</E.Text>
      <E.Text>{clean(meaning.definition, true)}</E.Text>
      {meaning.nativeMeaning && <E.Text>{clean(meaning.nativeMeaning, true)}</E.Text>}
      {LISTS.map(([field, label]) => (meaning[field]?.length ?? 0) > 0 && (
        <E.Box key={field} flexDirection="column">
          <E.Text dimColor>{label}:</E.Text>
          {meaning[field]!.map((item, i) => (
            <E.Text key={`${field}-${i}`}>  • {clean(typeof item === 'string' ? item : item.text)}</E.Text>
          ))}
        </E.Box>
      ))}
    </E.Box>
  )
}
