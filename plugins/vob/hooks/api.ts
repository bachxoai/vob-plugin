// Pure types and parsing for the vob MCP tools. Nothing here touches the mods API.
import type { McpToolResult } from 'claude-code'

export type Failure = { ok: false; code: string; message: string; field?: string }
export type ToolResult<T = unknown> = { ok: true; data: T } | Failure

/** What a screen may do. Only register.tsx touches the mods API. */
export type Ctx = {
  call<T>(tool: string, args?: Record<string, unknown>): Promise<ToolResult<T>>
  redraw(): void
  focus(key: string): Promise<void>
  toast(text: string): void
  /**
   * Puts a command in the prompt and closes the pane; the person presses Enter. False when the
   * prompt could not be filled: the pane then shows the command to type.
   */
  fillPrompt(text: string): Promise<boolean>
  /** Milliseconds since the epoch. */
  now(): Promise<number>
  /** Runs `fn` every `ms` until cancelled. */
  every(ms: number, fn: () => void): { cancel(): void }
  /** The first `length` bytes of a local file, base64 encoded. */
  readFile(path: string, length: number): Promise<string>
}

/**
 * Keeps one screen's calls in order: an answer that a newer request replaced comes back as null,
 * and only one write runs at a time.
 */
export function makeRequests() {
  let generation = 0
  let isBusy = false
  return {
    /** Drops the answers still on the way. */
    reset() {
      generation++
    },
    async read<T>(ctx: Ctx, tool: string, args: Record<string, unknown> = {}): Promise<ToolResult<T> | null> {
      const mine = ++generation
      const result = await ctx.call<T>(tool, args)
      return mine === generation ? result : null
    },
    async write<T>(ctx: Ctx, tool: string, args: Record<string, unknown>): Promise<ToolResult<T> | null> {
      if (isBusy) return null
      isBusy = true
      const mine = generation
      try {
        const result = await ctx.call<T>(tool, args)
        return mine === generation ? result : null
      } finally {
        isBusy = false
      }
    },
  }
}

/** Codes after which the request may have reached the server: only the same body goes again. */
export const isRetryable = (code: string) => code === 'transport' || code === 'parse' || code === 'internal'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (id: string) => UUID.test(id)

/** A skill command about `session`, `test` or `set` work; an id that is no UUID never reaches the prompt. */
export async function askAgent(ctx: Ctx, skill: string, kind: 'session' | 'test' | 'set', ...ids: string[]) {
  if (!ids.every(isUuid)) return ctx.toast('Mã không hợp lệ, hãy tải lại.')
  await ctx.fillPrompt(`/vob:${skill} ${[kind, ...ids].join(':')}`)
}

/** The one outcome of a batch tool called with a single item; an item error becomes a failure. */
export function firstResult<T extends { status: string }>(result: ToolResult<{ results: unknown[] }>): ToolResult<T> {
  if (!result.ok) return result
  const item = result.data.results?.[0] as (T & { error?: { code?: unknown; message?: unknown } }) | undefined
  if (!item) return { ok: false, code: 'parse', message: 'Phản hồi trống' }
  if (item.status !== 'error') return { ok: true, data: item }
  return { ok: false, code: String(item.error?.code ?? 'internal'), message: clean(item.error?.message ?? 'Lỗi không rõ') }
}

/** Strips control characters from server text; `multiline` keeps newlines. */
export function clean(text: unknown, multiline = false): string {
  const value = String(text ?? '')
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) => (multiline && c === '\n' ? c : ''))
}

/** The vob tools answer with JSON in a text block, errors as `{ code, message, field? }`. */
export function parseResult<T>(result: McpToolResult): ToolResult<T> {
  const block = result.content.filter((c) => c.type === 'text').at(-1)
  let data: any
  try {
    data = JSON.parse(block?.text ?? '')
  } catch {
    return { ok: false, code: 'parse', message: clean(block?.text).slice(0, 200) || 'Phản hồi trống' }
  }
  if (!result.isError) return { ok: true, data: data as T }
  return {
    ok: false,
    code: String(data?.code ?? 'internal'),
    message: clean(data?.message ?? 'Lỗi không rõ'),
    field: data?.field === undefined ? undefined : clean(data.field),
  }
}
