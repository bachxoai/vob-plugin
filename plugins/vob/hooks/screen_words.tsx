import { clean, isUuid, makeRequests, type Ctx, type Failure } from './api'
import { openAdd, openEdit, renderForm, type Topic, type Word } from './screen_word_form'
import { Action, ErrorView, Meaning, type RenderCtx, type Screen } from './views'

type Item = {
  id: string
  text: string
  language: string | null
  definition: string | null
  isDraft: boolean
  isSuspended: boolean
  isHard: boolean
}

type Confirm = { question: string; back: View; run: (ctx: Ctx) => Promise<void> }
type View = 'list' | 'detail' | 'confirm' | 'topics' | 'topic' | 'form'

const FLAGS = [
  ['hard', 'Từ khó'],
  ['draft', 'Bản nháp'],
  ['suspended', 'Tạm dừng'],
] as const

const emptyFilters = () => ({
  q: '', language: '', level: '', topic: null as Topic | null, hard: false, draft: false, suspended: false,
})

let view: View = 'list'
let filters = emptyFilters()
let items: Item[] | null = null
let cursor: string | null = null
let word: Word | null = null
let topics: Topic[] | null = null
let topic: Topic | null = null
let topicName = ''
let confirm: Confirm | null = null
let error: Failure | null = null
let notice = ''
const requests = makeRequests()

function show(ctx: Ctx, next: View) {
  view = next
  error = null
  ctx.redraw()
}

async function fetchList(ctx: Ctx, more = false) {
  if (!more) {
    items = null
    cursor = null
  }
  show(ctx, 'list')
  const args: Record<string, unknown> = {}
  if (filters.q.trim()) args.q = filters.q.trim()
  if (filters.language.trim()) args.language = filters.language.trim().toLowerCase()
  if (filters.level.trim()) args.level = filters.level.trim()
  if (filters.topic) args.topicId = filters.topic.topicId
  for (const [flag] of FLAGS) if (filters[flag]) args[flag] = 'true'
  if (more && cursor) args.cursor = cursor
  const result = await requests.read<{ items: Item[]; nextCursor: string | null }>(ctx, 'list_words', args)
  if (!result) return
  if (result.ok) {
    items = [...(more ? (items ?? []) : []), ...result.data.items]
    cursor = result.data.nextCursor
  } else error = result
  ctx.redraw()
}

/** A word or topic deleted elsewhere: say so and draw the list again. */
async function gone(ctx: Ctx) {
  notice = 'Mục này không còn tồn tại, đã tải lại danh sách.'
  await fetchList(ctx)
  await ctx.focus('reload')
}

async function fail(ctx: Ctx, failure: Failure) {
  if (failure.code === 'not_found') return gone(ctx)
  error = failure
  ctx.redraw()
}

async function openWord(ctx: Ctx, wordId: string) {
  notice = ''
  word = null
  show(ctx, 'detail')
  const result = await requests.read<Word>(ctx, 'get_word', { wordId })
  if (!result) return
  if (!result.ok) return fail(ctx, result)
  word = result.data
  ctx.redraw()
  await ctx.focus('edit')
}

async function backToList(ctx: Ctx) {
  const left = word?.id
  notice = ''
  await fetchList(ctx)
  await ctx.focus(left && items?.some((i) => i.id === left) ? `row-${left}` : 'reload')
}

const afterForm = (ctx: Ctx, wordId: string | null) => (wordId ? openWord(ctx, wordId) : backToList(ctx))

async function add(ctx: Ctx) {
  notice = ''
  show(ctx, 'form')
  await openAdd(ctx, afterForm)
}

async function edit(ctx: Ctx, target: Word) {
  show(ctx, 'form')
  await openEdit(ctx, target, afterForm)
}

async function setSuspended(ctx: Ctx, target: Word) {
  const result = await requests.write(ctx, 'set_word_suspended', { wordId: target.id, suspended: !target.isSuspended })
  if (!result) return
  if (!result.ok) return fail(ctx, result)
  target.isSuspended = !target.isSuspended
  ctx.redraw()
}

async function enrich(ctx: Ctx, wordId: string) {
  if (!isUuid(wordId)) return ctx.toast('Mã không hợp lệ, hãy tải lại.')
  await ctx.fillPrompt(`/vob:enrich-word ${wordId}`)
}

async function ask(ctx: Ctx, next: Confirm) {
  confirm = next
  show(ctx, 'confirm')
  await ctx.focus('keep')
}

async function afterDelete(ctx: Ctx, message: string) {
  ctx.toast(message)
  await fetchList(ctx)
  await ctx.focus(items?.[0] ? `row-${items[0].id}` : 'reload')
}

const askDeleteWord = (ctx: Ctx, target: Word) =>
  ask(ctx, {
    question: `Xoá từ "${clean(target.text)}"? Mất mọi nghĩa, tiến độ học và câu hỏi chưa trả lời.`,
    back: 'detail',
    run: async () => {
      const result = await requests.write(ctx, 'delete_word', { wordId: target.id })
      if (!result) return
      if (!result.ok) return fail(ctx, result)
      await afterDelete(ctx, `Đã xoá "${clean(target.text)}".`)
    },
  })

const askDeleteMeaning = (ctx: Ctx, target: Word, meaningId: string, number: number) =>
  ask(ctx, {
    question:
      `Xoá nghĩa ${number} của "${clean(target.text)}"? Mất tiến độ học và câu hỏi chưa trả lời của nghĩa này.` +
      (target.meanings.length === 1 ? ' Đây là nghĩa cuối: xoá nó là xoá cả từ.' : ''),
    back: 'detail',
    run: async () => {
      const result = await requests.write<{ wordDeleted: boolean }>(ctx, 'delete_meaning', { wordId: target.id, meaningId })
      if (!result) return
      if (!result.ok) return fail(ctx, result)
      if (result.data.wordDeleted) return afterDelete(ctx, `Đã xoá "${clean(target.text)}".`)
      ctx.toast(`Đã xoá nghĩa ${number}.`)
      await openWord(ctx, target.id)
    },
  })

async function openTopics(ctx: Ctx) {
  notice = ''
  topics = null
  topicName = ''
  show(ctx, 'topics')
  await ctx.focus('back')
  const result = await requests.read<{ topics: Topic[] }>(ctx, 'list_topics')
  if (!result) return
  if (result.ok) topics = result.data.topics
  else error = result
  ctx.redraw()
}

function openTopic(ctx: Ctx, target: Topic) {
  topic = target
  topicName = clean(target.name)
  show(ctx, 'topic')
  return ctx.focus('filter-topic')
}

async function saveTopic(ctx: Ctx, tool: 'create_topic' | 'rename_topic') {
  const name = topicName.trim()
  if (!name) return
  const args = tool === 'rename_topic' ? { topicId: topic!.topicId, name } : { name }
  const result = await requests.write(ctx, tool, args)
  if (!result) return
  if (!result.ok) return fail(ctx, result)
  ctx.toast(tool === 'create_topic' ? 'Đã tạo chủ đề.' : 'Đã đổi tên chủ đề.')
  await openTopics(ctx)
}

const askDeleteTopic = (ctx: Ctx, target: Topic) =>
  ask(ctx, {
    question: `Xoá chủ đề "${clean(target.name)}"? Các từ vẫn còn, chỉ mất liên kết với chủ đề.`,
    back: 'topic',
    run: async () => {
      const result = await requests.write(ctx, 'delete_topic', { topicId: target.topicId })
      if (!result) return
      if (!result.ok) return fail(ctx, result)
      if (filters.topic?.topicId === target.topicId) filters.topic = null
      ctx.toast(`Đã xoá chủ đề "${clean(target.name)}".`)
      await openTopics(ctx)
    },
  })

async function load(ctx: Ctx) {
  filters = emptyFilters()
  notice = ''
  word = null
  await fetchList(ctx)
}

function renderList(ctx: RenderCtx) {
  const { E } = ctx
  const field = (key: 'q' | 'language' | 'level', label: string, placeholder: string) => (
    <E.Input key={key} label={label} placeholder={placeholder} value={filters[key]} submitLabel="lọc"
      onInput={(v: string) => { filters[key] = v }}
      onSubmit={async (v: string) => { filters[key] = v; await fetchList(ctx); await ctx.focus('reload') }} />
  )
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="reload" label={error ? 'Thử lại' : 'Tải lại'} hotkey="r" autoFocus onPress={() => fetchList(ctx)} />
        <Action E={E} id="add" label="Thêm từ" hotkey="a" onPress={() => add(ctx)} />
        <Action E={E} id="find" label="Tìm" hotkey="f" onPress={() => ctx.focus('q')} />
        <Action E={E} id="topics" label="Chủ đề" hotkey="t" onPress={() => openTopics(ctx)} />
      </E.Box>
      {notice && <E.Text color="warning">⚠ {notice}</E.Text>}
      {field('q', 'Tìm', 'một phần của từ')}
      {field('language', 'Ngôn ngữ', 'mã, ví dụ en')}
      {field('level', 'Cấp', '0-4')}
      <E.Box columnGap={2} flexWrap="wrap">
        {FLAGS.map(([flag, label]) => (
          <E.Button key={`flag-${flag}`} plain label={`${filters[flag] ? '[x]' : '[ ]'} ${label}`}
            onPress={() => { filters[flag] = !filters[flag]; return fetchList(ctx) }} />
        ))}
        {filters.topic && (
          <E.Button key="clear-topic" plain label={`[x] Chủ đề: ${clean(filters.topic.name)}`}
            onPress={() => { filters.topic = null; return fetchList(ctx) }} />
        )}
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {!items && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {items?.length === 0 && <E.Text dimColor>Không có từ nào.</E.Text>}
      {items?.map((item) => (
        <E.Button key={`row-${item.id}`} plain onPress={() => openWord(ctx, item.id)}
          label={[
            clean(item.text),
            item.language ? `(${clean(item.language)})` : '',
            item.isDraft ? '[nháp]' : '',
            item.isSuspended ? '[tạm dừng]' : '',
            item.isHard ? '[khó]' : '',
            clean(item.definition).slice(0, 60),
          ].filter(Boolean).join(' ')} />
      ))}
      {items && cursor && <Action E={E} id="more" label="Tải thêm" hotkey="m" onPress={() => fetchList(ctx, true)} />}
    </E.Box>
  )
}

function renderDetail(ctx: RenderCtx) {
  const { E } = ctx
  const w = word
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        {w && <Action E={E} id="edit" label="Sửa" hotkey="e" onPress={() => edit(ctx, w)} />}
        <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => backToList(ctx)} />
        {w && <Action E={E} id="suspend" label={w.isSuspended ? 'Tiếp tục học' : 'Tạm dừng'} hotkey="p" onPress={() => setSuspended(ctx, w)} />}
        {w && <Action E={E} id="enrich" label="Bổ sung" hotkey="g" onPress={() => enrich(ctx, w.id)} />}
        {w && <Action E={E} id="delete" label="Xoá từ" hotkey="d" danger onPress={() => askDeleteWord(ctx, w)} />}
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {!w && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {w && (
        <E.Box flexDirection="column">
          <E.Text bold>{clean(w.text)} {clean(w.pronunciation)} {w.language ? `(${clean(w.language)})` : ''}</E.Text>
          {(w.isDraft || w.isSuspended || w.isHard) && (
            <E.Text color="warning">
              {[w.isDraft && 'bản nháp', w.isSuspended && 'tạm dừng', w.isHard && 'từ khó'].filter(Boolean).join(' · ')}
            </E.Text>
          )}
          {w.contextSentence && <E.Text>Ngữ cảnh: {clean(w.contextSentence, true)}</E.Text>}
          {w.source && <E.Text>Nguồn: {clean(w.source, true)}</E.Text>}
          {w.topics.length > 0 && <E.Text>Chủ đề: {w.topics.map((t) => clean(t.name)).join(', ')}</E.Text>}
          {w.meanings.map((m, i) => (
            <E.Box key={`sense-${m.id}`} flexDirection="column">
              <Meaning E={E} meaning={m} number={i + 1} />
              {m.level !== null && <E.Text dimColor>Cấp L{m.level}</E.Text>}
              <E.Button key={`del-meaning-${m.id}`} label={`Xoá nghĩa ${i + 1}`} onPress={() => askDeleteMeaning(ctx, w, m.id, i + 1)} />
            </E.Box>
          ))}
        </E.Box>
      )}
    </E.Box>
  )
}

function renderConfirm(ctx: RenderCtx) {
  const { E } = ctx
  const c = confirm!
  return (
    <E.Box flexDirection="column">
      <E.Text color="warning">⚠ {c.question}</E.Text>
      <E.Box columnGap={1}>
        <Action E={E} id="keep" label="Giữ lại" hotkey="n" onPress={() => { show(ctx, c.back); return ctx.focus(c.back === 'detail' ? 'edit' : 'filter-topic') }} />
        <Action E={E} id="confirm" label="Xoá" hotkey="y" danger onPress={() => c.run(ctx)} />
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
    </E.Box>
  )
}

function renderTopics(ctx: RenderCtx) {
  const { E } = ctx
  const nameInput = (tool: 'create_topic' | 'rename_topic') => (
    <E.Input key="topic-name" label={tool === 'create_topic' ? 'Chủ đề mới' : 'Tên chủ đề'} value={topicName} submitLabel="lưu"
      onInput={(v: string) => { topicName = v }}
      onSubmit={(v: string) => { topicName = v; return saveTopic(ctx, tool) }} />
  )
  if (view === 'topic') {
    const t = topic!
    return (
      <E.Box flexDirection="column">
        <E.Box columnGap={1} flexWrap="wrap">
          <Action E={E} id="filter-topic" label="Xem từ" hotkey="v" onPress={async () => { filters.topic = t; await fetchList(ctx); await ctx.focus('reload') }} />
          <Action E={E} id="rename" label="Đổi tên" hotkey="s" onPress={() => saveTopic(ctx, 'rename_topic')} />
          <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => openTopics(ctx)} />
          <Action E={E} id="delete" label="Xoá chủ đề" hotkey="d" danger onPress={() => askDeleteTopic(ctx, t)} />
        </E.Box>
        {error && <ErrorView E={E} error={error} />}
        {nameInput('rename_topic')}
      </E.Box>
    )
  }
  return (
    <E.Box flexDirection="column">
      <E.Box columnGap={1} flexWrap="wrap">
        <Action E={E} id="back" label="Quay lại" hotkey="b" onPress={() => backToList(ctx)} />
        <Action E={E} id="new-topic" label="Thêm chủ đề" hotkey="a" onPress={() => ctx.focus('topic-name')} />
      </E.Box>
      {error && <ErrorView E={E} error={error} />}
      {nameInput('create_topic')}
      {!topics && !error && <E.Text dimColor>Đang tải…</E.Text>}
      {topics?.length === 0 && <E.Text dimColor>Chưa có chủ đề.</E.Text>}
      {topics?.map((t) => (
        <E.Button key={`topic-row-${t.topicId}`} plain label={clean(t.name)} onPress={() => openTopic(ctx, t)} />
      ))}
    </E.Box>
  )
}

function render(ctx: RenderCtx) {
  if (view === 'form') return renderForm(ctx)
  if (view === 'detail') return renderDetail(ctx)
  if (view === 'confirm') return renderConfirm(ctx)
  if (view === 'topics' || view === 'topic') return renderTopics(ctx)
  return renderList(ctx)
}

export const wordsScreen: Screen = { load, render }
