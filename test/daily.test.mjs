// Names, folded settings, long lists, links through a condition and what is in view. No model is called.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...rest) => realTimeout(fn, Math.min(ms || 0, 4), ...rest)
const storage = {}
let mod
globalThis.window = {
  __IC_TEST__: true,
  localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = v }, removeItem: (k) => { delete storage[k] } },
  __ModuleLoader__: { load(m) { mod = m } },
}
new Function('window', fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'))(globalThis.window)
mod.factory(() => ({ createElement() {} }))
const T = globalThis.window.__IC_TEST__
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const t = (k) => k
function make(notes, edges = [], route = () => json({ images: ['/api/infinite-canvas/media/a.png'] }), models = { status: 'idle' }) {
  const calls = []
  const toasts = []
  globalThis.fetch = async (url, opts = {}) => { const path = String(url).replace('/api/infinite-canvas', ''); calls.push(path); return route(path, opts.body ? JSON.parse(opts.body) : undefined) }
  const store = T.createStore(() => ({
    version: 2, view: { x: 0, y: 0, scale: 1 },
    notes: notes.map((n) => ({ status: 'idle', outputs: {}, x: 0, y: 0, w: 1, h: 1, ...(n.type === 'note' ? {} : { params: {} }), ...n })),
    edges: edges.map(([from, fromPort, to, toPort], i) => ({ id: `e${i}`, from, fromPort, to, toPort })),
  }))
  const engine = T.createEngine(store, T.createStore(() => models), { get: () => ({}), set: (s) => { if (s.msg) toasts.push(s.msg) } }, t, {})
  const get = (id) => store.get().notes.find((n) => n.id === id)
  const links = () => store.get().edges.map((e) => `${e.from}.${e.fromPort}>${e.to}.${e.toPort}`)
  return { store, engine, calls, toasts, get, links }
}
const note = { id: 'n', type: 'note', text: 'hi' }
const cond = (id = 'c') => ({ id, type: 'condition', params: { op: 'not_empty' } })
const pic = { id: 'i', type: 'image', params: { model: 'm', prompt: 'x' } }

test('a condition gives out the type it is given, also through another one', () => {
  const c = make([note, cond('a'), cond('b')], [['n', 'text', 'a', 'value'], ['a', 'true', 'b', 'value']])
  const d = c.store.get()
  assert.deepEqual(['a', 'b'].map((id) => T.flowType(d, c.get(id), 'false')), ['text', 'text'])
  assert.equal(T.flowType({ ...d, edges: [] }, c.get('a'), 'true'), 'any')
  const loop = { ...d, edges: [{ id: '1', from: 'a', fromPort: 'true', to: 'b', toPort: 'value' }, { id: '2', from: 'b', fromPort: 'true', to: 'a', toPort: 'value' }] }
  assert.equal(T.flowType(loop, c.get('a'), 'true'), 'any') // a damaged file must not hang the page
  assert.equal(T.misfit(loop, c.get('a')), null)
})

test('text through a condition cannot be linked to a reference picture, in whichever order the links are made', () => {
  const c = make([note, cond(), pic], [['n', 'text', 'c', 'value']])
  assert.equal(c.engine.connect('c', 'true', 'i', 'ref'), false)
  assert.equal(c.engine.connect('c', 'true', 'i', 'prompt'), true)
  const late = make([note, cond('a'), cond('b'), pic])
  assert.equal(late.engine.connect('b', 'true', 'i', 'ref'), true) // nothing goes in yet
  assert.equal(late.engine.connect('a', 'true', 'b', 'value'), true)
  assert.equal(late.engine.connect('n', 'text', 'a', 'value'), false)
  assert.deepEqual([c.toasts, late.toasts], [['badLink'], ['badPass']])
  assert.deepEqual(late.links(), ['b.true>i.ref', 'a.true>b.value'])
})

test('a wrong link from an older canvas is kept, and running says what is wrong instead of leaving it out', async () => {
  const c = make([note, cond(), pic], [['n', 'text', 'c', 'value'], ['c', 'true', 'i', 'ref']])
  assert.equal(T.normalizeDoc(c.store.get()).edges.length, 2)
  await c.engine.runAll()
  assert.deepEqual([c.get('c').status, c.get('i').status, c.get('i').error, c.calls.length], ['done', 'error', 'wrongInput', 0])
})

test('a picture made before its wrong link was noticed is not taken for current, and is again once the link is gone', async () => {
  const next = { id: 'l', type: 'image', params: { model: 'm', prompt: 'y' } }
  const c = make([note, cond(), pic, next], [['n', 'text', 'i', 'prompt'], ['n', 'text', 'c', 'value'], ['i', 'image', 'l', 'ref']])
  await c.engine.runAll()
  assert.deepEqual([c.get('i').error, c.get('l').error, c.get('l').status], [null, null, 'done'])
  const sound = c.store.get().edges
  c.store.set((d) => ({ ...d, edges: [...d.edges, { id: 'w', from: 'c', fromPort: 'true', to: 'i', toPort: 'ref' }] })) // as an older version allowed
  c.calls.length = 0
  for (let k = 0; k < 2; k++) { await c.engine.runChanged(); const { badly, state } = T.standing(c.store.get()).get('i'); assert.deepEqual([c.get('i').status, badly, state], ['done', true, 'stale']) }
  assert.deepEqual([c.calls.filter((x) => /^.image/.test(x)), T.standing(c.store.get()).get('l').state], [[], 'maybe'])
  c.store.set((d) => ({ ...d, edges: sound }))
  assert.equal(T.standing(c.store.get()).get('i').holds, true)
  assert.deepEqual([c.get('i').status, c.get('i').error], ['done', null], 'nothing is left of the complaint')
  await c.engine.runChanged()
  assert.deepEqual([c.calls.filter((x) => /^.image/.test(x)), c.get('l').status], [[], 'done'])
})

test('a question for a person outlives a wrong link', async () => {
  const look = { id: 'r', type: 'review.image', params: { model: 'm', criteria: 'a', redo: false } }
  const c = make([{ id: 'p', type: 'input.image', params: { url: '/api/infinite-canvas/media/p.png' } }, note, cond(), look], [['p', 'image', 'r', 'image'], ['n', 'text', 'c', 'value']], () => json({ verdict: 'manual', url: '/api/infinite-canvas/media/p.png', items: [], raw: '?', frames: [] }))
  await c.engine.runAll()
  assert.equal(c.get('r').status, 'manual')
  const sound = c.store.get().edges
  c.store.set((d) => ({ ...d, edges: [...d.edges, { id: 'w', from: 'c', fromPort: 'true', to: 'r', toPort: 'image' }] }))
  c.calls.length = 0
  await c.engine.runChanged()
  assert.deepEqual([T.standing(c.store.get()).get('r').badly, c.get('r').status], [true, 'manual'])
  c.store.set((d) => ({ ...d, edges: sound }))
  await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, T.standing(c.store.get()).get('r').state, c.calls.filter((x) => x === '/review')], ['manual', 'waiting', []])
})

test('a condition that still holds what it was given before makes no link wrong', async () => {
  const c = make([note, { id: 'p', type: 'input.image', params: { url: '/api/infinite-canvas/media/p.png' } }, cond(), pic], [['n', 'text', 'c', 'value']])
  await c.engine.runAll()
  assert.deepEqual([c.engine.connect('p', 'image', 'c', 'value'), c.engine.connect('c', 'true', 'i', 'ref')], [true, true])
  const at = T.standing(c.store.get()).get('i')
  assert.deepEqual([c.links().length, at.badly, at.state], [2, false, 'maybe'])
})

test('a copy of a wrong link stays with the right ones beside it', () => {
  const edges = [['c', 'true', 'i', 'ref'], ['c', 'true', 'l', 'prompt'], ['n', 'text', 'c', 'value']]
  for (const order of [edges, edges.slice().reverse()]) {
    const c = make([note, cond(), pic, { id: 'l', type: 'llm', params: { model: 'm' } }], order)
    const copy = T.readNodes(JSON.stringify(T.copyNodes(c.store.get(), ['n', 'c', 'i', 'l'])))
    assert.deepEqual(copy.edges.map((e) => `${e.fromPort}>${e.toPort}`), order.map(([, a, , b]) => `${a}>${b}`))
  }
  const c = make([note, pic])
  const clip = T.copyNodes(c.store.get(), ['n', 'i'])
  assert.deepEqual(T.readNodes({ ...clip, edges: [{ from: 'n', fromPort: 'text', to: 'i', toPort: 'ref' }] }).edges, [], 'types that are plainly different are still left out')
})

test('a branch that was not taken is no wrong link', async () => {
  const c = make([note, { ...cond(), params: { op: 'empty' } }, pic], [['n', 'text', 'c', 'value'], ['c', 'true', 'i', 'ref']])
  await c.engine.runAll()
  assert.notEqual(c.get('i').error, 'wrongInput')
})

test('a name can be given, copied and undone, and asks for nothing to be made again', async () => {
  const c = make([pic])
  await c.engine.runAll()
  const { key } = c.get('i')
  c.engine.edit('i', { title: '  Cover ' })
  assert.deepEqual([T.standing(c.store.get()).get('i').state, c.get('i').key], ['fresh', key])
  assert.equal(T.titleOf(c.get('i'), t), 'Cover')
  const [copy] = T.readNodes(JSON.stringify(T.copyNodes(c.store.get(), ['i']))).notes
  assert.equal(copy.title, 'Cover')
  assert.equal(T.withoutRuns(c.store.get()).notes[0].title, '  Cover ')
  c.engine.undo('i') // from the field itself
  assert.equal(T.titleOf(c.get('i'), t), 'mod.image')
  assert.ok(!('title' in c.get('i')))
})

test('a name from a file is text of a sensible length, or nothing', () => {
  const load = (title) => T.normalizeDoc({ version: 2, edges: [], notes: [{ id: 'i', type: 'image', params: {}, title }] }).notes[0].title
  assert.deepEqual([{ a: 1 }, 7, '   ', ' ok ', null].map(load), [undefined, undefined, undefined, 'ok', undefined])
  assert.equal(load('x'.repeat(500)).length, 80)
  const pasted = T.readNodes({ kind: 'dsh-infinite-canvas/nodes', notes: [{ id: 'a', type: 'image', params: {}, title: { toString: 1 } }] })
  assert.ok(!('title' in pasted.notes[0]))
})

test('settings make room once there is something to show, and running again forgets what was opened by hand', async () => {
  const c = make([pic])
  assert.equal(T.hasShown(c.get('i')), false)
  await c.engine.runAll()
  assert.equal(T.hasShown(c.get('i')), true)
  const before = c.store.get()
  c.engine.fold('i', true)
  assert.equal(c.store.get(), before) // not part of the canvas: nothing to save, nothing for another window to clash with
  assert.deepEqual(c.engine.folds.get(), { i: true })
  await c.engine.runAll()
  assert.deepEqual(c.engine.folds.get(), {})
  assert.equal(T.hasShown({ type: 'image', status: 'skipped', outputs: { image: { type: 'skip' } } }), false)
  assert.equal(T.hasShown({ type: 'input.image', outputs: {}, params: { url: 'x' } }), false)
  assert.equal(T.hasShown({ type: 'decision', status: 'manual', outputs: {} }), true)
  assert.equal(T.hasShown({ type: 'decision', status: 'error', outputs: { __pending: { text: '?' } } }), false, 'asked again and failed: the question is no result')
})

test('the line that stands for the settings names the model, the text and what was chosen', () => {
  const c = make([])
  const models = { image: [{ id: 'p/long-id', name: 'Nice' }] }
  const brief = (type, params) => T.briefOf({ type, params }, models, c.engine, t)
  assert.equal(brief('image', { model: 'p/long-id', prompt: '\n a cup \nmore', size: 'auto', count: '1' }), 'Nice · a cup')
  assert.equal(brief('image', { model: 'gone/other', size: '1024x1024', count: '3' }), 'other · 1024x1024 · picturesN')
  assert.deepEqual([brief('llm', { model: 'm', system: 'a poet', prompt: 'write' }), brief('llm', { model: 'm', system: 'a poet' })], ['m · write', 'm · a poet'])
  assert.equal(brief('condition', { op: 'contains', operand: 'x' }), 'op.contains · x')
  assert.equal(brief('condition', { op: 'empty', operand: 'x' }), 'op.empty')
  assert.equal(brief('review', { model: 'a/b', criteria: 'clear | 2\nmore', audioModel: 'zz' }), 'b · threshold · clear | 2')
  assert.equal(brief('decision', { model: 'm', question: 'ok?', options: 'yes\nno' }), 'm · ok?', 'a branch would read like the answer')
  assert.equal(brief('speech', { model: 'local:say', voice: 'Anna', text: 'hi' }), 'local:say · Anna · hi')
  assert.equal(brief('frame', { at: 'time', moment: 7 }), 'opt.at.time · secondsN')
  for (const odd of [5, true, ['a'], { a: 1 }]) for (const type of ['image', 'llm', 'speech', 'decision']) assert.equal(typeof brief(type, { model: odd, voice: odd }), 'string', 'a file may hold anything')
})

test('a search finds every word, in either language, and lists nothing twice', () => {
  const groups = [{ id: 'r', again: true, items: [{ id: 'a/one', label: 'One' }] }, { id: 'a', items: [{ id: 'a/one', label: 'One' }, { id: 'a/two', label: 'Two' }] }, { id: 'b', items: [{ id: 'b/one', label: 'One mini' }] }]
  const ids = (q) => T.matching(groups, q).flatMap((g) => g.items.map((x) => x.id))
  assert.deepEqual(ids('  '), ['a/one', 'a/one', 'a/two', 'b/one'])
  assert.deepEqual([ids('one'), ids('ＯＮＥ b/'), ids('nothing')], [['a/one', 'b/one'], ['b/one'], []])
  const items = [{ id: 1, label: 'Film cut', sub: 'image' }, { id: 2, label: 'Image' }]
  assert.deepEqual([T.firstOf(items, 'image', 1), T.firstOf(items, '', 2), T.firstOf(items, '', 9), T.firstOf([], 'x')], [1, 1, 0, 0])
})

test('models used last come first, whichever canvas they were chosen in', () => {
  const models = { status: 'ready', text: ['a/1', 'a/2', 'b/3', 'b/4', 'b/5', 'b/6', 'b/7'].map((id) => ({ id, name: id.slice(2) })) }
  const one = make([{ id: 'l', type: 'llm' }], [], undefined, models)
  const two = make([{ id: 'l', type: 'llm' }], [], undefined, models)
  one.engine.rememberModel('text', 'a/1')
  two.engine.rememberModel('image', 'x')
  one.engine.rememberModel('text', 'b/3')
  two.engine.rememberModel('text', 'a/1')
  assert.deepEqual(one.engine.recentModels('text'), ['a/1', 'b/3'])
  assert.deepEqual(JSON.parse(storage['dsh-infinite-canvas:prefs']), { text: 'a/1', image: 'x' })
  for (const id of ['b/4', 'b/5', 'b/6', 'b/7', 'gone/8']) one.engine.rememberModel('text', id)
  assert.equal(two.engine.recentModels('text').length, 5)
  const { groups, pick, value } = T.choicesOf(two.get('l'), 'model', models, two.engine, t)
  assert.deepEqual(groups.map((g) => [g.id, g.items.length]), [[' recent', 4], ['a', 2], ['b', 5]]) // one of them is not offered any more
  assert.equal(value, two.engine.defaultModel('text'))
  pick('a/2')
  assert.deepEqual([two.get('l').params.model, one.engine.recentModels('text')[0]], ['a/2', 'a/2'])
  for (const junk of ['"x"', '[1]', '{"text":"abc"}', '{"text":[1,{},"a/1"]}', 'not json']) {
    storage['dsh-infinite-canvas:recent-models'] = junk
    assert.deepEqual(one.engine.recentModels('text'), junk.includes('a/1') ? ['a/1'] : [])
  }
})

test('voices are found in the same way', () => {
  const c = make([{ id: 's', type: 'speech', params: { model: 'local:say' } }])
  const { groups, pick } = T.choicesOf(c.get('s'), 'voice', { voices: [{ id: 'Anna', lang: 'de_DE' }, { id: 'Tingting', lang: 'zh_CN' }, { id: 'Alex', lang: 'en_US' }, { id: 'Anna', lang: 'de_DE' }] }, c.engine, t) // macOS lists some of its voices twice
  assert.deepEqual(groups.map((g) => g.items.map((x) => x.id)), [[''], ['Tingting'], ['Alex'], ['Anna']])
  pick('Tingting')
  assert.deepEqual(T.choicesOf(c.get('s'), 'voice', { status: 'loading' }, c.engine, t).groups[0].items.map((x) => x.id), ['', 'Tingting'], 'the one in use, also while the list is not there')
  assert.equal(c.get('s').params.voice, 'Tingting')
})

test('a link let go over nothing offers what it fits, and what is added is linked as one step', () => {
  const offered = (type) => T.modulesFor(type).flatMap(([, types]) => types)
  assert.ok(!offered('text').some((x) => x === 'note' || x.startsWith('input.')))
  assert.deepEqual(offered('audio'), ['stt', 'compose', 'condition'])
  assert.deepEqual(offered('vector'), ['condition'])
  assert.equal(offered().length, Object.keys(T.MODULES).length)
  for (const type of ['text', 'image', 'audio', 'video', 'vector', 'list', 'number', 'any']) for (const m of offered(type)) assert.ok(T.portFor({ type: m }, type), `${type} ${m}`)
  assert.equal(T.portFor({ type: 'rerank' }, 'list').id, 'docs') // the very type before one that will do
  assert.equal(T.portFor({ type: 'rerank' }, 'text').id, 'query')
  assert.equal(T.portFor({ type: 'rerank' }, 'text', (id) => id === 'query').id, 'docs')
  const c = make([note])
  const group = {}
  c.engine.history.edit((d) => ({ ...d, notes: [...d.notes, { ...pic, status: 'idle', outputs: {} }] }), group)
  c.engine.connect('n', 'text', 'i', T.portFor(pic, 'text').id, group)
  assert.deepEqual([c.links(), c.engine.history.can().undo], [['n.text>i.prompt'], 1])
  c.engine.undo()
  assert.deepEqual([c.store.get().notes.length, c.links()], [1, []])
})

test('fitting keeps clear of the toolbar, and begins at the upper left when it is too much', () => {
  const inset = { top: 66, left: 32, right: 32, bottom: 48 }
  for (const at of [{ left: -300, top: -900, right: 5000, bottom: 1200 }, { left: 10, top: 10, right: 210, bottom: 130 }, { left: 0, top: 0, right: 100, bottom: 9000 }]) {
    const v = T.viewOf(at, 1400, 800, inset)
    const [x0, y0, x1, y1] = [at.left * v.scale + v.x, at.top * v.scale + v.y, at.right * v.scale + v.x, at.bottom * v.scale + v.y]
    assert.ok(x0 >= 31.9 && y0 >= 65.9 && v.scale <= 1.2, JSON.stringify(v))
    if (v.scale > 0.2) assert.ok(x1 <= 1368.1 && y1 <= 752.1, JSON.stringify([x1, y1]))
  }
  const far = T.viewOf({ left: 0, top: 0, right: 90000, bottom: 90000 }, 1400, 800, inset)
  assert.deepEqual([far.x, far.y], [32, 66])
  assert.ok(T.viewOf({ left: 0, top: 0, right: 0, bottom: 0 }, 100, 50, inset).scale > 0) // a page with no room at all
})
