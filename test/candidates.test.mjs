// Several pictures from one image node: which one goes out, earlier results, and reviews of them. No model is called.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...rest) => realTimeout(fn, Math.min(ms || 0, 4), ...rest)
const tick = (ms) => new Promise((r) => realTimeout(r, ms))
const until = async (check, label = 'condition') => { for (let i = 0; i < 400; i += 1) { if (check()) return; await tick(5) } throw new Error(`timed out waiting for ${label}`) }
let mod
globalThis.window = { __IC_TEST__: true, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, __ModuleLoader__: { load(m) { mod = m } } }
new Function('window', fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'))(globalThis.window)
mod.factory(() => ({ createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(9).filter((x) => x != null && x !== '') }), Fragment: 'fragment', useRef: () => ({ current: null }), useEffect() {} }))
const T = globalThis.window.__IC_TEST__

const MEDIA = '/api/infinite-canvas/media/'
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const sse = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`)
const verdict = (score, more = {}) => ({ verdict: score >= 70 ? 'pass' : 'fail', pass: score >= 70, score, passScore: 70, criteria: [{ text: 'a', score: score / 10, weight: 1, comment: `c${score}` }], mustFailed: [], unrated: [], checks: [], summary: '', suggestions: '', ...more })
const unreadable = { error: 'x', code: 'unparseable', raw: 'Sorry', verdict: 'manual', pass: false, score: null, passScore: 70, criteria: [{ text: 'a', score: null, weight: 1 }], mustFailed: [], unrated: ['a'] }

/** `judge(file, criterion)` gives a score, a whole verdict, or 'manual'. Files are named in the order they are made. */
function make(notes, edges, judge, more = () => undefined) {
  const calls = []
  const o = { ready: () => true, videos: 0, images: 0 }
  globalThis.fetch = async (url, opts = {}) => {
    const path = String(url).replace('/api/infinite-canvas', '')
    const body = opts.body ? JSON.parse(opts.body) : undefined
    calls.push({ path, body })
    if (opts.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    const own = await more(path, body, o)
    if (own) return own
    if (path === '/video') return json({ id: `job${++o.videos}` })
    if (path.startsWith('/video/')) { const n = Number(path.slice(10)); return json(o.ready(n) ? { status: 'completed', url: `${MEDIA}v${n}.mp4` } : { status: 'in_progress' }) }
    if (path === '/image') { o.images += 1; return json({ images: Array.from({ length: Math.min(body.n || 1, o.most || 9) }, (_, i) => `${MEDIA}${'abcdefgh'[o.images - 1] || 'z'}${i + 1}.png`) }) }
    if (path === '/text') return sse(`text of ${body.prompt}`)
    if (path === '/transcribe') return json({ text: `heard ${body.audio}` })
    if (path === '/review') {
      const got = judge((body.video || body.image).replace(MEDIA, '').replace(/\.\w+$/, ''), body.criteria[0].text, body)
      return got === 'manual' ? json(unreadable, 422) : json(typeof got === 'number' ? verdict(got) : got)
    }
    return json({}, 500)
  }
  const store = T.createStore(() => ({
    version: 2, view: { x: 0, y: 0, scale: 1 },
    notes: notes.map((n) => ({ status: 'idle', outputs: {}, x: 0, y: 0, w: 1, h: 1, ...n })),
    edges: edges.map(([from, fromPort, to, toPort], i) => ({ id: `e${i}`, from, fromPort, to, toPort })),
  }))
  const toasts = []
  const engine = T.createEngine(store, T.createStore(() => ({ status: 'idle' })), { get: () => ({}), set: (s) => { if (s.msg) toasts.push(s.msg) } }, (k) => k, {})
  const get = (id) => store.get().notes.find((n) => n.id === id)
  const states = () => Object.fromEntries([...T.standing(store.get())].map(([id, i]) => [id, i.state]))
  return { store, engine, calls, o, toasts, get, states, count: (p) => calls.filter((c) => c.path === p).length, pending: () => T.summary(store.get()).pending, file: (id, port) => { const v = (get(id).outputs || {})[port] || {}; return String(v.url || (v.urls || [])[0] || v.type).replace(MEDIA, '').replace(/\.\w+$/, '') }, review: (id = 'r') => get(id).outputs.__review }
}
const video = (id = 'v', p) => ({ id, type: 'video', params: { model: 'm', prompt: id, ...p } })
const image = (id = 'i', p) => ({ id, type: 'image', params: { model: 'm', prompt: id, ...p } })
const review = (id = 'r', p) => ({ id, type: 'review', params: { model: 'm', audioModel: 'm', criteria: `${id}|1`, autoRetry: true, maxRetries: 2, ...p } })
const look = (id = 'r', p) => ({ id, type: 'review.image', params: { model: 'm', criteria: `${id}|1`, autoRetry: true, maxRetries: 2, ...p } })
const scores = (map) => (file) => map[file]
const allOf = (c) => c.store.get().notes.filter((n) => n.type !== 'note').map((n) => n.id)
const four = (id = 'i', p) => image(id, { count: '4', ...p })
const M = (name) => `${MEDIA}${name}.png`
const last = (c, path) => c.calls.filter((x) => x.path === path).at(-1).body
const passes = () => 90

test('requests made before there was a choice still count as the same', () => {
  const d = { version: 2, view: { x: 0, y: 0, scale: 1 }, notes: [
    { id: 'i', type: 'image', params: { model: 'm', prompt: 'a cup', size: '1024x1024' }, outputs: { image: { type: 'image', urls: [M('a')] } }, status: 'idle' },
    { id: 'v', type: 'video', params: { model: 'w', prompt: 'pour' } }, { id: 'l', type: 'llm', params: { model: 't', prompt: 'x' } },
    { id: 'c', type: 'condition', params: { operand: 'a' } }, { id: 'r', type: 'review.image', params: { model: 't', criteria: 'a|1' } }].map((n) => ({ outputs: {}, status: 'idle', ...n })),
  edges: [['v', 'frame'], ['l', 'image'], ['c', 'value'], ['r', 'image']].map(([to, toPort], i) => ({ id: `e${i}`, from: 'i', fromPort: 'image', to, toPort })) }
  // Written down with 2.9.0.
  assert.deepEqual(Object.fromEntries([...T.standing(d)].map(([id, x]) => [id, x.key])), { i: 'e5byhjaz6q', v: '5oubrh5hxs', l: '1bdrld461xy', c: 'afsc17rjo8', r: '1yt7md7pfmu' })
})

test('four pictures, the third is chosen, and the video is made from the third', async () => {
  const c = make([four(), video(), { id: 'l', type: 'llm', params: { model: 'm', prompt: 'x' } }, image('j')], [['i', 'image', 'v', 'frame'], ['i', 'image', 'l', 'image'], ['i', 'image', 'j', 'ref']], passes)
  await c.engine.runChanged()
  assert.equal(c.calls.find((x) => x.path === '/image').body.n, 4)
  assert.equal(c.get('i').outputs.image.urls.length, 4)
  assert.deepEqual([last(c, '/video').image, last(c, '/text').images, last(c, '/image').images], [M('a1'), [M('a1')], [M('a1')]]) // the first while none is chosen
  const before = c.calls.length
  c.engine.pickImage('i', M('a3'))
  assert.deepEqual(c.states(), { i: 'fresh', v: 'stale', l: 'stale', j: 'stale' })
  c.engine.pickImage('i', M('a1'))
  assert.deepEqual(c.states(), { i: 'fresh', v: 'fresh', l: 'fresh', j: 'fresh' }) // back again costs nothing
  assert.equal(c.calls.length, before)
  c.engine.pickImage('i', M('a3'))
  await c.engine.runChanged()
  assert.deepEqual([last(c, '/video').image, last(c, '/text').images, last(c, '/image').images], [M('a3'), [M('a3')], [M('a3')]])
  assert.deepEqual([c.count('/image'), c.count('/video'), c.pending()], [3, 2, 0])
  c.engine.pickImage('i', 'https://elsewhere/x.png')
  assert.equal(c.get('i').pick.url, M('a3'))
})

test('a condition passes the chosen picture on, and joined text names only that one', async () => {
  const c = make([four(), { id: 'c', type: 'condition', params: { op: 'not_empty' } }, video()], [['i', 'image', 'c', 'value'], ['c', 'true', 'v', 'frame']], passes)
  await c.engine.runChanged()
  c.engine.pickImage('i', M('a2'))
  await c.engine.runChanged()
  assert.deepEqual([c.get('c').outputs.true, last(c, '/video').image], [{ type: 'image', urls: [M('a2')] }, M('a2')])
})

test('the number asked for is part of the request', async () => {
  const c = make([image()], [], passes)
  await c.engine.runChanged()
  assert.equal(last(c, '/image').n, undefined)
  c.engine.setParams('i', { count: '1' })
  assert.equal(c.states().i, 'fresh')
  c.engine.setParams('i', { count: '4' })
  assert.equal(c.states().i, 'stale')
})

test('a model that makes one picture at a time is asked again for the rest', async () => {
  let [asks, good] = [0, 9]
  const c = make([four(), video()], [['i', 'image', 'v', 'frame']], passes, (p) => { if (p === '/image') { asks += 1; return asks > good ? json({ error: 'no credit' }, 502) : json({ images: [M(`only${asks}`)] }) } })
  await c.engine.runChanged()
  assert.deepEqual(c.calls.filter((x) => x.path === '/image').map((x) => x.body.n), [4, undefined, undefined, undefined])
  assert.deepEqual([c.get('i').outputs.image.urls.length, c.get('i').outputs.image.asked, c.get('i').status], [4, undefined, 'done'])
  assert.equal(c.count('/video'), 1) // after all of them have come
  // What came is kept, with the reason for the rest.
  asks = 0; good = 2; c.calls.length = 0
  await c.engine.runNode('i')
  assert.deepEqual([c.count('/image'), c.get('i').outputs.image.urls.length, c.get('i').outputs.image.asked, c.get('i').outputs.image.why, c.get('i').status, c.get('i').error], [4, 2, 4, 'no credit', 'done', null])
  assert.equal(c.states().i, 'fresh')
})

test('the last five results are kept, and going back to one costs nothing', async () => {
  const c = make([four('i', { count: '2' }), video()], [['i', 'image', 'v', 'frame']], passes)
  await c.engine.runChanged()
  assert.equal(c.get('i').results, undefined) // nothing to go back to yet
  c.engine.pickImage('i', M('a2'))
  await c.engine.runChanged()
  for (let i = 0; i < 2; i += 1) await c.engine.runNode('i')
  const sets = () => T.resultsOf(c.get('i')).map((r) => r.value.urls[0].slice(-6, -5))
  assert.deepEqual([sets(), c.file('i', 'image'), c.states().v], [['a', 'b', 'c'], 'c1', 'stale'])
  const before = c.calls.length
  c.engine.showResult('i', 0)
  assert.deepEqual([c.file('i', 'image'), c.get('i').pick.url, c.states()], ['a1', M('a2'), { i: 'fresh', v: 'fresh' }]) // with the picture that was chosen then
  assert.deepEqual(sets(), ['a', 'b', 'c'])
  c.engine.showResult('i', 2)
  assert.deepEqual([c.file('i', 'image'), c.states().v, sets()], ['c1', 'stale', ['a', 'b', 'c']])
  assert.equal(c.calls.length, before)
  c.engine.showResult('i', 0)
  for (let i = 0; i < 3; i += 1) await c.engine.runNode('i')
  assert.deepEqual(sets(), ['b', 'c', 'd', 'e', 'f'])
  // Made with other settings: shown as such.
  c.engine.setParams('i', { prompt: 'other' })
  await c.engine.runChanged()
  c.engine.showResult('i', 0)
  assert.equal(c.states().i, 'stale')
})

test('the picture of an older canvas is kept when another is asked for, and when its branch is skipped', async () => {
  const c = make([image(), video()], [['i', 'image', 'v', 'frame']], passes)
  await c.engine.runChanged()
  c.store.set(T.normalizeDoc(JSON.parse(JSON.stringify(c.store.get()))))
  await c.engine.runNode('i')
  assert.deepEqual(T.resultsOf(c.get('i')).map((r) => r.value.urls[0]), [M('a1'), M('b1')])
  const d = make([{ id: 't', type: 'note', text: 'yes' }, { id: 'c', type: 'condition', params: { op: 'contains', operand: 'yes' } }, image()], [['t', 'text', 'c', 'value'], ['c', 'true', 'i', 'prompt']], passes)
  await d.engine.runChanged()
  d.engine.update('t', { text: 'no' })
  await d.engine.runChanged()
  assert.equal(d.get('i').status, 'skipped')
  d.engine.showResult('i', 0)
  assert.equal(d.get('i').status, 'skipped')
  d.engine.update('t', { text: 'yes again' })
  await d.engine.runChanged()
  assert.deepEqual(T.resultsOf(d.get('i')).map((r) => r.value.urls[0]), [M('a1'), M('b1')])
})

test('a run that fails or is stopped leaves the pictures and the choice as they were', async () => {
  let c
  const o = { fail: false, stop: false }
  c = make([four()], [], passes, (p) => { if (p !== '/image') return; if (o.stop) { c.engine.stop(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }) } if (o.fail) return json({ error: 'busy' }, 502) })
  await c.engine.runChanged()
  c.engine.pickImage('i', M('a3'))
  for (const how of ['fail', 'stop']) {
    Object.assign(o, { fail: false, stop: false, [how]: true })
    await c.engine.runNode('i')
    assert.deepEqual([c.get('i').outputs.image.urls.length, c.get('i').pick.url, c.states().i, T.resultsOf(c.get('i')).length], [4, M('a3'), 'fresh', 1], how)
  }
})

test('a review looks at all of the pictures and passes its best one to everything that uses them', async () => {
  const c = make([four(), look(), video(), video('w')], [['i', 'image', 'r', 'image'], ['i', 'image', 'v', 'frame'], ['r', 'pass', 'w', 'frame']], scores({ a1: 75, a2: 60, a3: 95, a4: 80 }))
  await c.engine.runChanged()
  assert.deepEqual([c.count('/image'), c.count('/review'), c.count('/video')], [1, 4, 2]) // the video waited, so it was paid for once
  assert.deepEqual(c.calls.filter((x) => x.path === '/video').map((x) => x.body.image), [M('a3'), M('a3')])
  assert.deepEqual([c.get('i').pick.url, c.file('r', 'pass'), c.pending()], [M('a3'), 'a3', 0])
  assert.deepEqual(Object.values(c.states()), ['fresh', 'fresh', 'fresh', 'fresh'])
  const before = c.calls.length
  // Another one chosen on the node that made them: the review stands for that one too.
  c.engine.pickImage('i', M('a4'))
  assert.deepEqual([c.file('r', 'pass'), c.review().score, c.review().picked, c.states()], ['a4', 80, true, { i: 'fresh', r: 'fresh', v: 'stale', w: 'stale' }])
  // And the other way round.
  c.engine.pickVersion('r', M('a1'))
  assert.deepEqual([c.get('i').pick.url, c.file('r', 'pass'), c.review().versions.filter((v) => v.picked).length], [M('a1'), 'a1', 1])
  c.engine.pickVersion('r', M('a2'))
  assert.deepEqual([c.get('i').pick.url, c.file('r', 'fail')], [M('a2'), 'a2'])
  assert.equal(c.calls.length, before)
  // Judged again by other criteria, the choice stays.
  c.engine.setParams('r', { criteria: 'other|1' })
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').pick.url, c.review().url, c.count('/image')], [M('a2'), M('a2'), 1])
})

test('equally good pictures: the first; and one chosen before there was a review stays chosen', async () => {
  const links = [['i', 'image', 'r', 'image']]
  const c = make([four(), look()], links, passes)
  await c.engine.runChanged()
  assert.deepEqual([c.file('r', 'pass'), c.get('i').pick?.url ?? M('a1')], ['a1', M('a1')])
  const d = make([four(), look()], links, scores({ a1: 75, a2: 72, a3: 95, a4: 80 }))
  await d.engine.runNode('i')
  d.engine.pickImage('i', M('a2'))
  await d.engine.runChanged()
  assert.deepEqual([d.get('i').pick.url, d.file('r', 'pass'), d.states().r], [M('a2'), 'a2', 'fresh'])
})

test('two reviews of the same pictures settle on one that suits both', async () => {
  const by = { p: { a1: 90, a2: 80, a3: 20, a4: 10 }, q: { a1: 10, a2: 80, a3: 95, a4: 99 } }
  const c = make([four(), look('p', { autoRetry: false }), look('q', { autoRetry: false }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['i', 'image', 'v', 'frame']], (f, who) => by[who][f])
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').pick.url, c.file('p', 'pass'), c.file('q', 'pass'), last(c, '/video').image, c.count('/video'), c.pending()], [M('a2'), 'a2', 'a2', M('a2'), 1, 0])
})

test('pictures that are all turned down are made again, and the best of every round goes out', async () => {
  const c = make([four(), look('r', { maxRetries: 1 }), video()], [['i', 'image', 'r', 'image'], ['i', 'image', 'v', 'frame']], scores({ a1: 20, a2: 66, a3: 30, a4: 10, b1: 50, b2: 40, b3: 60, b4: 5 }))
  const cost = c.engine.costOf(allOf(c), false)
  assert.deepEqual([cost.images, cost.imageRedos, cost.videos], [8, 1, 1])
  await c.engine.runChanged()
  assert.deepEqual([c.count('/image'), c.count('/review'), c.count('/video')], [2, 8, 1])
  assert.deepEqual([c.get('i').outputs.image.urls[0], c.get('i').pick.url, c.file('r', 'fail'), last(c, '/video').image, c.pending()], [M('a1'), M('a2'), 'a2', M('a2'), 0])
  assert.equal(T.resultsOf(c.get('i')).length, 2)
  // The later round on the node itself: the review goes with it, without being asked.
  const before = c.calls.length
  c.engine.showResult('i', 1)
  assert.deepEqual([c.get('i').outputs.image.urls[0], c.review().url, c.states().r, c.calls.length], [M('b1'), M('b1'), 'fresh', before])
  c.engine.pickImage('i', M('b3'))
  await c.engine.runChanged()
  assert.deepEqual([last(c, '/video').image, c.count('/image'), c.count('/review'), c.pending()], [M('b3'), 2, 8, 0])
})

test('the best of six rounds is among the results that are kept', async () => {
  const c = make([image(), look('r', { maxRetries: 5 })], [['i', 'image', 'r', 'image']], scores({ a1: 60, b1: 1, c1: 2, d1: 3, e1: 4, f1: 5 }))
  await c.engine.runChanged()
  assert.deepEqual([c.count('/image'), c.file('i', 'image')], [6, 'a1'])
  assert.deepEqual(T.resultsOf(c.get('i')).map((r) => r.value.urls[0].slice(-6, -5)), ['a', 'c', 'd', 'e', 'f'])
})

test('a picture a person passes is the one that goes on', async () => {
  const c = make([four(), look(), video()], [['i', 'image', 'r', 'image'], ['i', 'image', 'v', 'frame']], (f) => (f === 'a3' ? 'manual' : 20))
  await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, c.review().url, c.count('/image')], ['manual', M('a3'), 1])
  c.engine.resolveReview('r', true)
  assert.deepEqual([c.get('i').pick.url, c.file('r', 'pass'), c.states().r], [M('a3'), 'a3', 'fresh'])
  await c.engine.runChanged()
  assert.deepEqual([last(c, '/video').image, c.count('/image')], [M('a3'), 1])
})

test('choosing waits until a run has ended', async () => {
  let let_go
  const c = make([four(), { id: 'l', type: 'llm', params: { model: 'm', prompt: 'x' } }], [], passes, (p) => (p === '/text' ? new Promise((r) => { let_go = () => r(sse('t')) }) : undefined))
  const run = c.engine.runChanged()
  await until(() => let_go && c.get('i').status === 'done')
  c.engine.pickImage('i', M('a3'))
  assert.deepEqual([c.get('i').pick, c.toasts], [undefined, ['afterRun']])
  let_go()
  await run
  c.engine.pickImage('i', M('a3'))
  assert.equal(c.get('i').pick.url, M('a3'))
})

test('the choice and the results survive saving, and nothing from elsewhere gets in with a file', async () => {
  const c = make([four()], [], passes)
  await c.engine.runChanged()
  await c.engine.runNode('i')
  c.engine.pickImage('i', M('b4'))
  const saved = JSON.parse(JSON.stringify(c.store.get()))
  const back = T.normalizeDoc(saved).notes[0]
  assert.deepEqual([back.pick, T.resultsOf(back).length, T.resultsOf(back)[0].value.urls[0]], [{ url: M('b4'), byHand: true }, 2, M('a1')])
  const bad = (patch) => T.normalizeDoc({ ...saved, notes: [{ ...saved.notes[0], ...patch }] }).notes[0]
  for (const results of ['x', 7, {}, [null, 3, {}, { value: 1 }, { value: { type: 'image', urls: 'no' } }, { value: { type: 'image', urls: ['https://evil/x.png'] } }, { value: { type: 'image', urls: [{}] } }]]) assert.equal(bad({ results }).results, undefined)
  const odd = bad({ results: [...Array(9)].map((_, i) => ({ value: { type: 'image', urls: [M(`q${i}`)] }, key: {}, batch: 3, pick: { url: 'https://evil/x.png' } })) }).results
  assert.deepEqual([odd.length, odd[0]], [5, { value: { type: 'image', urls: [M('q4')] }, key: '', batch: undefined, pick: undefined }])
  for (const pick of ['x', 3, [], { url: 4 }, { url: 'https://evil/x.png' }]) assert.equal(bad({ pick }).pick, undefined)
  const copy = T.readNodes(JSON.stringify(T.copyNodes(c.store.get(), ['i']))).notes[0]
  assert.deepEqual([copy.params.count, copy.results, copy.pick, copy.outputs], ['4', undefined, undefined, {}])
})

const REVIEWED = [['i', 'image', 'r', 'image'], ['i', 'image', 'v', 'frame']]
const videos = (c) => c.calls.filter((x) => x.path === '/video').map((x) => x.body.image && x.body.image.replace(MEDIA, '').replace('.png', ''))

test('while a person is being asked about the pictures, no video is made from one of them', async () => {
  const c = make([four(), look(), video()], REVIEWED, (f) => (f === 'a3' ? 'manual' : 20))
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.get('v').status, c.pending(), T.summary(c.store.get()).waiting], [[], 'idle', 0, true])
  await c.engine.runChanged() // also when run is pressed once more before the answer
  assert.deepEqual([videos(c), c.count('/image'), c.count('/review')], [[], 1, 4])
  c.engine.resolveReview('r', true)
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.pending()], [['a3'], 0])
  // One chosen by hand does not wait for anybody.
  const d = make([four(), look(), video()], REVIEWED, () => 'manual')
  await d.engine.runNode('i')
  d.engine.pickImage('i', M('a2'))
  await d.engine.runChanged()
  assert.deepEqual([videos(d), d.review().url, d.get('r').status], [['a2'], M('a2'), 'manual']) // and that is the one the review asks about
  d.engine.resolveReview('r', true)
  assert.deepEqual([d.get('i').pick.url, d.pending()], [M('a2'), 0])
})

test('while a review has not finished, no video is made either, and the next run pays for one', async () => {
  let broken = true
  const c = make([four(), look(), video()], REVIEWED, scores({ a1: 20, a2: 30, a3: 95, a4: 10 }), (p, b) => (broken && p === '/review' && b.image === M('a4') ? json({ error: 'busy' }, 502) : undefined))
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.get('v').error, c.get('r').status], [[], 'notChosen', 'error'])
  broken = false
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.count('/review'), c.pending(), c.get('v').error], [['a3'], 5, 0, null])
})

test('a picture turned down by a person: the next doubtful one is asked about, then the best of the rest goes on', async () => {
  const c = make([four(), look(), video()], REVIEWED, (f) => ({ a1: 'manual', a2: 20, a3: 66, a4: 'manual' })[f])
  await c.engine.runChanged()
  assert.equal(c.review().url, M('a1'))
  c.engine.resolveReview('r', false)
  assert.deepEqual([c.get('r').status, c.review().url], ['manual', M('a4')])
  c.engine.resolveReview('r', false)
  assert.deepEqual([c.get('r').status, c.review().url, c.get('i').pick.url], ['done', M('a3'), M('a3')])
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.count('/review'), c.pending()], [['a3'], 4, 0])
})

test('two reviews that each doubt the picture the other passed ask a person', async () => {
  const by = { p: { a1: 'manual', a2: 85, a3: 10, a4: 10 }, q: { a1: 76, a2: 'manual', a3: 52, a4: 10 } }
  const both = [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['i', 'image', 'v', 'frame']]
  const start = async () => { const c = make([four(), look('p', { autoRetry: false }), look('q', { autoRetry: false }), video()], both, (f, who) => by[who][f]); await c.engine.runChanged(); return c }
  const c = await start()
  assert.deepEqual([c.get('q').status, c.review('p').url, c.review('q').url, videos(c)], ['manual', M('a2'), M('a2'), []])
  c.engine.resolveReview('q', true)
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.review('p').url, c.pending(), c.count('/review')], [['a2'], M('a2'), 0, 8])
  const d = await start()
  d.engine.resolveReview('q', false) // now the other one is the picture nobody has turned down
  assert.deepEqual([d.get('p').status, d.review('q').url, d.review('p').url], ['manual', M('a1'), M('a1')])
  d.engine.resolveReview('p', true)
  await d.engine.runChanged()
  assert.deepEqual([videos(d), d.pending(), d.count('/review')], [['a1'], 0, 8])
  // Also when the review that cannot judge it was not run again: the video waits for the answer.
  let broken = true
  const again = { p: { a1: 'manual', a2: 'manual', a3: 99, a4: 63 }, q: { a1: 38, a2: 84, a3: 61, a4: 57 } }
  const e = make([four(), look('p', { autoRetry: false }), look('q', { autoRetry: false }), video()], both, (f, who) => again[who][f], (path, b) => (broken && path === '/review' && b.criteria[0].text === 'q' ? json({ error: 'busy' }, 502) : undefined))
  await e.engine.runChanged()
  assert.deepEqual([e.get('p').status, e.get('q').status, videos(e)], ['done', 'error', []])
  broken = false
  await e.engine.runChanged()
  assert.deepEqual([e.get('p').status, e.review('p').url, e.count('/review'), videos(e)], ['manual', M('a2'), 12, []])
  e.engine.resolveReview('p', true)
  await e.engine.runChanged()
  assert.deepEqual([videos(e), e.pending()], [['a2'], 0])
})

test('following the choice of a person, a review that cannot judge it waits, and so does what hangs on it', async () => {
  const c = make([four(), look(), video()], [['i', 'image', 'r', 'image'], ['r', 'pass', 'v', 'frame']], (f) => (f === 'a2' ? 'manual' : 95))
  await c.engine.runNode('i')
  c.engine.pickImage('i', M('a2'))
  await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, c.review().url, videos(c)], ['manual', M('a2'), []])
  c.engine.resolveReview('r', true)
  await c.engine.runChanged()
  assert.deepEqual(videos(c), ['a2'])
})

test('passing the first picture moves the other review too', async () => {
  const c = make([four(), look('p'), look('q', { autoRetry: false })], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image']], (f, who) => (who === 'p' ? 'manual' : { a1: 75, a2: 72, a3: 95, a4: 80 }[f]))
  await c.engine.runChanged()
  c.engine.resolveReview('p', true)
  assert.deepEqual([T.chosenOf(c.get('i')), c.get('i').pick.byHand, c.file('q', 'pass')], [M('a1'), true, 'a1'])
})

test('a choice made by a person in any of the three ways outlasts another review; one made by a review does not', async () => {
  const links = [['i', 'image', 'r', 'image'], ['i', 'image', 's', 'image']]
  for (const how of ['node', 'review', 'pass', 'nobody']) {
    const c = make([four(), look('r', { autoRetry: false }), look('s', { autoRetry: false, criteria: '' })], links, (f, who) => (who === 'r' ? (how === 'pass' ? (f === 'a2' ? 'manual' : 10) : { a1: 71, a2: 72, a3: 95, a4: 80 }[f]) : { a1: 99, a2: 71, a3: 71, a4: 71 }[f]))
    c.store.set((d) => ({ ...d, edges: d.edges.slice(0, 1) }))
    await c.engine.runNode('r')
    if (how === 'node') c.engine.pickImage('i', M('a2'))
    if (how === 'review') c.engine.pickVersion('r', M('a2'))
    if (how === 'pass') c.engine.resolveReview('r', true)
    // Another review takes the place of the first.
    c.store.set((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== 'r'), edges: [] }))
    c.engine.connect('i', 'image', 's', 'image')
    c.engine.setParams('s', { criteria: 's|1' })
    await c.engine.runChanged()
    assert.deepEqual([c.get('i').pick.url, c.review('s').url], how === 'nobody' ? [M('a1'), M('a1')] : [M('a2'), M('a2')], how)
  }
})

test('the winner is written down although the last attempt at the pictures failed', async () => {
  let fail = false
  const c = make([four(), look(), video()], REVIEWED, (f, who) => (who === 'r' ? { a1: 20, a2: 30, a3: 95, a4: 40 } : { a1: 20, a2: 30, a3: 75, a4: 99 })[f], (p) => (fail && p === '/image' ? json({ error: 'busy' }, 502) : undefined))
  await c.engine.runChanged()
  fail = true
  await c.engine.runNode('i')
  assert.deepEqual([c.get('i').status, c.states().i], ['error', 'fresh'])
  c.engine.setParams('r', { criteria: 'other|1' })
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').pick.url, c.review().url, videos(c), c.pending()], [M('a4'), M('a4'), ['a3', 'a4'], 0])
})

test('one of two reviews run alone still chooses among the pictures it had made', async () => {
  const by = { p: { a3: 95 }, q: { a3: 95 }, 'strict': { b3: 95 } }
  const c = make([four(), look('p', { autoRetry: false }), look('q', { maxRetries: 1 }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['i', 'image', 'v', 'frame']], (f, who) => by[who][f] || 30)
  await c.engine.runChanged()
  c.engine.setParams('q', { criteria: 'strict|1' })
  await c.engine.runNode('q')
  assert.deepEqual([c.get('i').pick.url, c.review('q').url], [M('b3'), M('b3')])
  await c.engine.runNode('v')
  assert.deepEqual(videos(c), ['a3', 'b3'])
})

test('a review that reads another one stands for the picture that one has chosen', async () => {
  const links = [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['p', 'report', 'q', 'brief'], ['i', 'image', 'v', 'frame'], ['q', 'pass', 'w', 'frame']]
  for (const redo of [false, true]) {
    const by = { p: { a1: 20, a2: 75, a3: 95, a4: 30 }, q: { a1: 20, a2: 99, a3: 75, a4: 80 } }
    const c = make([four(), look('p', { autoRetry: false }), look('q', { autoRetry: redo }), video(), video('w')], links, (f, who) => by[who][f])
    await c.engine.runChanged()
    assert.deepEqual([c.get('i').pick.url, c.review('p').url, c.review('q').url, videos(c), c.pending()], [M('a3'), M('a3'), M('a3'), ['a3', 'a3'], 0], `redo ${redo}`)
    c.calls.length = 0
    await c.engine.runChanged()
    assert.equal(c.calls.length, 0)
    c.engine.pickImage('i', M('a4'))
    await c.engine.runChanged()
    assert.deepEqual([c.get('i').pick.url, c.review('p').url, c.review('q').url, c.pending()], [M('a4'), M('a4'), M('a4'), 0])
  }
})

test('stopped while the pictures are made again, the best so far is the one passed on', async () => {
  let c
  c = make([four(), look(), video()], REVIEWED, scores({ a1: 10, a2: 20, a3: 66, a4: 30 }), (p, b, o) => { if (p === '/image' && o.images === 1) { c.engine.stop(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }) } })
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').pick.url, c.review().url], [M('a3'), M('a3')])
  c.engine.setParams('r', { autoRetry: false })
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.pending()], [['a3'], 0])
})

test('a review that comes back stands for what has been chosen since', async () => {
  const links = [...REVIEWED, ['r', 'pass', 'w', 'frame']]
  const judge = scores({ a1: 75, a2: 72, a3: 95, a4: 80 })
  for (const how of ['linked again', 'unlink undone', 'removal undone']) {
    const c = make([four(), look(), video(), video('w')], links, judge)
    await c.engine.runChanged()
    if (how === 'removal undone') c.engine.history.edit((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== 'r'), edges: d.edges.filter((e) => e.to !== 'r' && e.from !== 'r') }))
    else c.engine.history.edit((d) => ({ ...d, edges: d.edges.filter((e) => e.to !== 'r') }))
    c.engine.pickImage('i', M('a1'))
    if (how === 'linked again') c.engine.connect('i', 'image', 'r', 'image'); else c.engine.undo()
    assert.deepEqual([c.review().url, c.review().picked, c.get('i').pick.url, c.states().r, c.states().w], [M('a1'), true, M('a1'), 'fresh', 'stale'], how)
    await c.engine.runChanged()
    assert.deepEqual([videos(c).slice(2), c.count('/review')], [['a1', 'a1'], 4], how)
  }
})

test('stopping keeps the pictures that have come, without replacing those in use', async () => {
  let [c, asks, stopAt] = [null, 0, 3]
  const one = (p, b, o) => { if (p !== '/image') return; asks += 1; if (asks === stopAt) { return (async () => { await tick(15); c.engine.stop(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }) })() } if (asks > stopAt) return new Promise((_, no) => setTimeout(() => tick(20).then(() => no(Object.assign(new Error('aborted'), { name: 'AbortError' }))), 1)); return json({ images: [M(`s${asks}`)] }) }
  c = make([four(), video()], [['i', 'image', 'v', 'frame']], passes, one)
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').status, c.get('i').outputs.image.urls, c.get('i').outputs.image.asked, videos(c)], ['interrupted', [M('s1'), M('s2')], 4, []])
  asks = 10; stopAt = 99
  await c.engine.runNode('i')
  c.engine.pickImage('i', M('s13'))
  await c.engine.runChanged()
  asks = 20; stopAt = 23
  await c.engine.runNode('i')
  assert.deepEqual([c.get('i').pick.url, c.states(), T.resultsOf(c.get('i')).map((r) => r.value.urls.length)], [M('s13'), { i: 'fresh', v: 'fresh' }, [2, 4, 2]])
  c.engine.showResult('i', 2)
  assert.equal(T.chosenOf(c.get('i')), M('s21'))
})

test('pictures that were made but got lost are not bought again', async () => {
  const c = make([four()], [], passes, (p) => (p === '/image' ? json({ images: [M('a1'), M('a2'), M('a3')], lost: 1, why: 'The image could not be downloaded (503)' }) : undefined))
  await c.engine.runChanged()
  assert.deepEqual([c.count('/image'), c.get('i').outputs.image.asked, c.get('i').outputs.image.why], [1, 4, 'The image could not be downloaded (503)'])
})

test('the note about missing pictures stays when a review has chosen', async () => {
  let asks = 0
  const c = make([four(), look()], [['i', 'image', 'r', 'image']], scores({ o1: 75, o2: 95 }), (p) => (p === '/image' ? ((asks += 1) > 2 ? json({ error: 'no credit' }, 502) : json({ images: [M(`o${asks}`)] })) : undefined))
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').pick.url, c.get('i').outputs.image.asked, c.get('i').outputs.image.why, c.states().i], [M('o2'), 4, 'no credit', 'fresh'])
})

test('never more than four, and no more than were asked for', async () => {
  const c = make([four('i', { count: '99' }), video()], [['i', 'image', 'v', 'frame']], passes, (p, b, o) => { if (p === '/image') { o.images += 1; return json({ images: b.n ? [M('a1')] : [M(`x${o.images}`), M(`y${o.images}`)] }) } })
  await c.engine.runChanged()
  assert.deepEqual([c.calls.find((x) => x.path === '/image').body.n, c.count('/image'), c.get('i').outputs.image.urls.length], [4, 4, 4])
  for (const [bad, good] of [['99', '4'], [7, '4'], ['2.5', '2'], ['x', '1'], [3, '3']]) {
    assert.equal(T.normalizeDoc({ version: 2, notes: [{ id: 'i', type: 'image', x: 0, y: 0, w: 1, h: 1, params: { count: bad } }], edges: [] }).notes[0].params.count, good)
  }
  for (const strange of [{ toString: 1 }, {}, 'x', null]) {
    const n = T.normalizeDoc({ version: 2, notes: [{ id: 'i', type: 'image', x: 0, y: 0, w: 1, h: 1, params: {}, status: 'done', outputs: { image: { type: 'image', urls: [M('a'), M('b')], asked: strange, why: {} } }, results: [{ value: { type: 'image', urls: [M('c')], asked: strange, why: {} } }] }], edges: [] }).notes[0]
    assert.deepEqual([n.outputs.image, n.results[0].value], [{ type: 'image', urls: [M('a'), M('b')] }, { type: 'image', urls: [M('c')] }])
  }
})

test('a new result asked for by hand is not weighed against the old ones', async () => {
  const c = make([four(), look('r', { autoRetry: false })], [['i', 'image', 'r', 'image']], (f) => (f[0] === 'a' ? 99 : 75))
  await c.engine.runChanged()
  await c.engine.runNode('i')
  await c.engine.runChanged()
  assert.deepEqual([T.chosenOf(c.get('i')), c.review().url], [M('b1'), M('b1')])
})

test('pictures keep the number they have on the node, and rounds are told apart', async () => {
  const c = make([four(), look('r', { maxRetries: 1 })], [['i', 'image', 'r', 'image']], scores({ a1: 20, a2: 30, a3: 10, a4: 5, b1: 20, b2: 20, b3: 95, b4: 20 }))
  await c.engine.runChanged()
  assert.deepEqual(c.review().versions.map((v) => v.round), [1, 1, 1, 1, 2, 2, 2, 2])
  assert.match(c.get('r').outputs.report.text, /versionScores/)
})

test('pictures made together are dropped from the list together', async () => {
  const c = make([four(), look('r', { maxRetries: 5 })], [['i', 'image', 'r', 'image']], (f) => 10 + (f.charCodeAt(0) * 7 + Number(f[1]) * 13) % 50, (p, b, o) => { if (p === '/image') { o.images += 1; return json({ images: [1, 2, 3, 4].map((i) => M(`${String.fromCharCode(96 + o.images)}${i}`)) }) } })
  await c.engine.runChanged()
  assert.equal(c.review().versions.length, 24)
  c.engine.setParams('r', { criteria: 'other|1' })
  await c.engine.runChanged()
  const sets = new Map()
  for (const v of c.review().versions) sets.set(v.from.urls[0], (sets.get(v.from.urls[0]) || 0) + 1)
  assert.ok(c.review().versions.length <= 24 && [...sets.values()].every((n) => n === 4), JSON.stringify([...sets]))
})

test('the question says when a video would be made before the review has chosen', async () => {
  const c = make([four(), look(), video()], REVIEWED, passes)
  assert.equal(c.engine.costOf(['v'], false).early, 1)
  assert.equal(c.engine.costOf(allOf(c), false).early, 0)
  await c.engine.runChanged()
  c.engine.setParams('v', { prompt: 'other' })
  assert.equal(c.engine.costOf(['v'], false).early, 0)
  const text = JSON.stringify(T.ConfirmRun({ ask: { cost: c.engine.costOf(['v'], false) }, engine: c.engine, t: (k) => k }))
  assert.ok(!text.includes('confirmEarly') && !text.includes('confirmImages'))
  const more = JSON.stringify(T.ConfirmRun({ ask: { cost: { ...c.engine.costOf(['v'], false), early: 1, images: 4 } }, engine: c.engine, t: (k) => k }))
  assert.ok(more.includes('confirmEarly') && more.includes('confirmImages'))
})

test('the grid: a click chooses that picture, and the arrows go the right way', async () => {
  const c = make([four()], [], passes)
  for (let i = 0; i < 3; i += 1) await c.engine.runNode('i')
  const all = (el, test) => (!el || typeof el !== 'object' ? [] : [...(test(el) ? [el] : []), ...(el.children || []).flatMap((x) => all(x, test))])
  const draw = (running = false) => T.Pictures({ node: c.get('i'), value: c.get('i').outputs.image, engine: c.engine, running, t: (k) => k })
  const tiles = () => all(draw(), (x) => /dic-cand-pick/.test(x.props.className || ''))
  const arrow = (word) => all(draw(), (x) => x.props.title === word)[0].props
  const event = { currentTarget: { disabled: false } }
  tiles()[2].props.onClick()
  assert.deepEqual([c.get('i').pick.url, tiles().map((x) => x.props['aria-pressed'])], [M('c3'), [false, false, true, false]])
  assert.deepEqual([arrow('olderResult').disabled, arrow('newerResult').disabled], [false, true])
  arrow('olderResult').onClick(event)
  assert.equal(c.file('i', 'image'), 'b1')
  arrow('olderResult').onClick(event)
  assert.deepEqual([c.file('i', 'image'), arrow('olderResult').disabled], ['a1', true])
  arrow('newerResult').onClick(event)
  assert.equal(c.file('i', 'image'), 'b1')
  assert.ok(all(draw(true), (x) => /dic-cand-pick|dic-icon-btn/.test(x.props.className || '')).every((x) => x.props.disabled))
  c.store.set((d) => ({ ...d, notes: d.notes.map((n) => ({ ...n, outputs: { image: { type: 'image', urls: [M('z')], asked: 4, why: 'no credit' } } })) }))
  assert.match(JSON.stringify(draw()), /fewImagesWhy/)
})

const wait = (c) => [c.get('v').status, c.get('v').error || null, videos(c)]

test('a video behind one review waits for the other review of the same pictures', async () => {
  for (const how of ['manual', 'busy']) {
    let broken = how === 'busy'
    const by = { p: { a1: 20, a2: 90, a3: 75, a4: 20 }, q: { a1: 20, a2: 30, a3: how === 'busy' ? 95 : 'manual', a4: 20 } }
    const c = make([four(), look('p', { autoRetry: false }), look('q', { autoRetry: false }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['p', 'pass', 'v', 'frame']],
      (f, who) => by[who][f], (p, b) => (broken && p === '/review' && b.criteria[0].text === 'q' ? json({ error: 'busy' }, 502) : undefined))
    await c.engine.runChanged()
    assert.deepEqual(videos(c), [], how)
    broken = false
    if (how === 'manual') { await c.engine.runChanged(); assert.deepEqual(videos(c), []); c.engine.resolveReview('q', true) }
    await c.engine.runChanged()
    assert.deepEqual([videos(c), c.pending()], [['a3'], 0], how)
  }
})

test('a review that waits for something above it holds the video without calling it an error', async () => {
  const d = { id: 'd', type: 'decision', params: { model: 'm', options: 'x\ny', prompt: 'which' } }
  const n = { id: 'n', type: 'note', text: 'hello' }
  const c = make([n, d, four(), look(), video()], [['n', 'text', 'd', 'input'], ['d', 'chosen', 'r', 'brief'], ...REVIEWED], scores({ a1: 20, a2: 20, a3: 95, a4: 20 }), (p) => (p === '/decide' || p === '/text' || p === '/decision' ? json({ error: 'x', code: 'unparseable', raw: '?' }, 422) : undefined))
  await c.engine.runChanged()
  assert.equal(c.get('d').status, 'manual')
  assert.deepEqual(wait(c), ['idle', null, []])
  await c.engine.runChanged()
  assert.deepEqual([wait(c), c.count('/review')], [['idle', null, []], 0])
  c.engine.resolveDecision('d', 0)
  await c.engine.runChanged()
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.pending()], [['a3'], 0])
})

test('while a person is asked, what hangs on a video that is still current waits as well', async () => {
  let doubt = false
  const c = make([four(), look(), video(), review('s', { maxRetries: 2 })], [...REVIEWED, ['v', 'video', 's', 'video']], (f, who) => (f[0] === 'v' ? (who === 's' ? 90 : 10) : doubt ? { a1: 20, a2: 'manual', a3: 30, a4: 20 }[f] : { a1: 20, a2: 20, a3: 95, a4: 20 }[f]))
  await c.engine.runChanged()
  assert.deepEqual([videos(c), c.pending()], [['a3'], 0])
  doubt = true
  c.engine.setParams('r', { criteria: 'other|1' })
  c.engine.setParams('s', { criteria: 'strict|1' })
  for (let k = 0; k < 3; k += 1) await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, videos(c)], ['manual', ['a3']])
})

test('a review that compares several image nodes does not wait for the review of one of them', async () => {
  for (const how of ['manual', 'busy']) {
    const c = make([four(), image('j'), look('r', { autoRetry: false }), look('z', { autoRetry: false })], [['i', 'image', 'r', 'image'], ['i', 'image', 'z', 'image'], ['j', 'image', 'z', 'image']],
      (f, who) => (who === 'r' ? 'manual' : 80), (p, b) => (how === 'busy' && p === '/review' && b.criteria[0].text === 'r' ? json({ error: 'busy' }, 502) : undefined))
    await c.engine.runChanged()
    assert.deepEqual([c.get('z').status, c.get('z').error || null], ['done', null], how)
  }
})

test('a review above whose brief comes from the chosen picture settles', async () => {
  const llm = { id: 'l', type: 'llm', params: { model: 'm', prompt: 'describe' } }
  const c = make([four(), llm, look('r', { autoRetry: false }), video()], [['i', 'image', 'l', 'image'], ['l', 'text', 'r', 'brief'], ...REVIEWED],
    (f, who, b) => (/a1/.test(JSON.stringify({ ...b, image: '' })) ? { a1: 80, a2: 95 } : { a1: 95, a2: 80 })[f] || 20, // whichever is not the one described
    (p, b) => (p === '/text' ? sse(`this is ${JSON.stringify(b).match(/a\d/)[0]}`) : undefined))
  for (let k = 0; k < 5; k += 1) await c.engine.runChanged()
  assert.deepEqual([c.pending(), new Set(videos(c)).size === videos(c).length], [0, true], String(videos(c)))
})

test('when the review that held things up is gone, the others choose', async () => {
  for (const how of ['manual', 'busy']) {
    const both = [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['i', 'image', 'v', 'frame']]
    for (const chain of [false, true]) {
      const c = make([four(), look('p', { autoRetry: false }), look('q', { autoRetry: false }), ...(chain ? [look('s', { autoRetry: false })] : []), video()], [...both, ...(chain ? [['i', 'image', 's', 'image'], ['p', 'report', 's', 'brief']] : [])],
        (f, who) => (who === 'q' ? 'manual' : { a1: 20, a2: 30, a3: 95, a4: 40 }[f]), (p, b) => (how === 'busy' && p === '/review' && b.criteria[0].text === 'q' ? json({ error: 'busy' }, 502) : undefined))
      await c.engine.runChanged()
      assert.deepEqual(videos(c), [])
      c.engine.history.edit((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== 'q'), edges: d.edges.filter((e) => e.to !== 'q') }))
      await c.engine.runChanged()
      assert.deepEqual([videos(c), T.chosenOf(c.get('i')), c.review('p').url, c.pending()], [['a3'], M('a3'), M('a3'), 0], `${how} ${chain}`)
    }
  }
})

test('a picture chosen on the node outlasts an older choice that comes back with a review', async () => {
  // Linked again after other criteria: the older mark does not win.
  const c = make([four(), look('r', { autoRetry: false }), video()], REVIEWED, scores({ a1: 75, a2: 95, a3: 71, a4: 72 }))
  await c.engine.runChanged()
  c.engine.pickImage('i', M('a1'))
  c.engine.history.edit((d) => ({ ...d, edges: d.edges.filter((e) => e.to !== 'r') }))
  c.engine.setParams('r', { criteria: 'other|1' })
  c.engine.pickImage('i', M('a3'))
  c.engine.connect('i', 'image', 'r', 'image')
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').pick.url, c.review().url, videos(c)], [M('a3'), M('a3'), ['a2', 'a3']])
  // Turned down another one after an undo.
  const d = make([four(), look('r', { autoRetry: false }), video()], REVIEWED, (f) => (f === 'a2' ? 'manual' : 20))
  await d.engine.runChanged()
  d.engine.history.edit((x) => ({ ...x, notes: x.notes.filter((n) => n.id !== 'r'), edges: x.edges.filter((e) => e.to !== 'r') }))
  d.engine.pickImage('i', M('a3'))
  await d.engine.runChanged()
  d.engine.undo()
  if (d.get('r').status === 'manual') d.engine.resolveReview('r', false)
  await d.engine.runChanged()
  assert.deepEqual([d.get('i').pick.url, videos(d)], [M('a3'), ['a3']])
})

test('turning down the picture one had picked takes it out', async () => {
  const c = make([four(), look('r', { autoRetry: false }), video()], REVIEWED, (f) => ({ a1: 20, a2: 'manual', a3: 10, a4: 60 })[f])
  await c.engine.runNode('i')
  c.engine.pickImage('i', M('a2'))
  await c.engine.runNode('r')
  c.engine.resolveReview('r', false)
  await c.engine.runChanged()
  assert.deepEqual([videos(c), T.chosenOf(c.get('i')), c.review().url], [['a4'], M('a4'), M('a4')])
  const d = make([four(), look('r', { autoRetry: false }), video()], REVIEWED, (f) => ({ a1: 20, a2: 'manual', a3: 10, a4: 'manual' })[f])
  await d.engine.runNode('i')
  d.engine.pickImage('i', M('a2'))
  await d.engine.runNode('r')
  d.engine.resolveReview('r', false)
  await d.engine.runChanged()
  assert.deepEqual([d.review().url, videos(d)], [M('a4'), []])
  d.engine.resolveReview('r', true)
  await d.engine.runChanged()
  assert.deepEqual(videos(d), ['a4'])
  // Also against two other reviews that like it.
  const by = { p: { a1: 'manual', a2: 80, a3: 42, a4: 10 }, q: { a1: 60, a2: 'manual', a3: 82, a4: 10 }, s: { a1: 81, a2: 83, a3: 'manual', a4: 10 } }
  const e = make([four(), ...['p', 'q', 's'].map((x) => look(x, { autoRetry: false }))], ['p', 'q', 's'].map((x) => ['i', 'image', x, 'image']), (f, who) => by[who][f])
  await e.engine.runChanged()
  assert.equal(e.review('q').url, M('a2'))
  e.engine.resolveReview('q', false)
  assert.notEqual(T.chosenOf(e.get('i')), M('a2'))
})

test('a redo that fails does not take away what an earlier review had chosen', async () => {
  const by = { p: { a1: 95, a2: 20 }, q: { a1: 30, a2: 60 } }
  const c = make([four(), look('p', { autoRetry: false }), look('q'), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['p', 'report', 'q', 'brief'], ['i', 'image', 'v', 'frame']], (f, who) => by[who][f] || 10,
    (p, b, o) => (p === '/image' && o.images ? json({ error: 'no credit' }, 502) : undefined))
  await c.engine.runChanged()
  await c.engine.runChanged()
  assert.deepEqual([T.chosenOf(c.get('i')), videos(c).every((x) => x === 'a1')], [M('a1'), true], String(videos(c)))
})

test('in a chain of three reviews all stand for the same picture', async () => {
  const c = make([four(), ...['p', 'q', 's'].map((x) => look(x, { autoRetry: false })), video()], [...['p', 'q', 's'].map((x) => ['i', 'image', x, 'image']), ['p', 'report', 'q', 'brief'], ['q', 'report', 's', 'brief'], ['q', 'pass', 'v', 'frame']], (f, who) => (who === 'q' ? { a1: 75, a2: 99 } : { a1: 95, a2: 72 })[f] || 10)
  await c.engine.runChanged()
  assert.deepEqual([...['p', 'q', 's'].map((x) => c.review(x).url), videos(c), c.count('/review'), c.pending()], [M('a1'), M('a1'), M('a1'), ['a1'], 12, 0])
  await c.engine.runChanged()
  assert.equal(c.count('/review'), 12)
})

test('a reload in the middle keeps the pictures that had come', async () => {
  for (const before of [false, true]) {
    let [asks, slow, release] = [0, !before]
    const c = make([four()], [], passes, (p, b, o) => { if (p !== '/image') return; asks += 1; if (slow && asks % 10 === 4) return new Promise((r) => { release = () => r(json({ error: 'late' }, 502)) }); return json({ images: [M(`s${asks}`)] }) })
    if (before) { await c.engine.runNode('i'); asks = 10; slow = true }
    const run = c.engine.runNode('i')
    await until(() => c.get('i').came && c.get('i').came.value.urls.length === 3)
    const doc = T.normalizeDoc(JSON.parse(JSON.stringify(c.store.get())))
    const d = make([], [], passes)
    d.store.set(doc)
    d.engine.recover()
    const n = d.get('i')
    assert.deepEqual([n.came, T.resultsOf(n).at(-1).value.urls.length, n.outputs.image.urls.length, d.pending()], [undefined, 3, before ? 4 : 3, 0])
    release()
    await run
    assert.equal(c.get('i').came, undefined)
  }
})

test('stopping the first real run of a node that had been skipped', async () => {
  let [c, asks] = [null, 0]
  c = make([{ id: 'n', type: 'note', text: 'no' }, { id: 'c', type: 'condition', params: { operand: 'yes' } }, four()], [['n', 'text', 'c', 'value'], ['c', 'true', 'i', 'prompt']], passes, (p) => { if (p !== '/image') return; asks += 1; if (asks === 3) { c.engine.stop(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }) } return asks > 3 ? new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('aborted'), { name: 'AbortError' })), 1)) : json({ images: [M(`s${asks}`)] }) })
  await c.engine.runChanged()
  assert.equal(c.get('i').status, 'skipped')
  c.store.set((d) => ({ ...d, notes: d.notes.map((n) => (n.id === 'n' ? { ...n, text: 'yes' } : n)) }))
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').status, c.get('i').outputs.image.urls.length, c.pending()], ['interrupted', 2, 0])
})

test('only looking at an earlier result is not a choice', async () => {
  const c = make([four(), look('r', { autoRetry: false }), video()], REVIEWED, (f, who) => (who === 'r' ? { b3: 92 } : { b3: 40, b2: 98 })[f] || 20)
  await c.engine.runNode('i')
  await c.engine.runNode('i')
  await c.engine.runChanged()
  assert.equal(T.chosenOf(c.get('i')), M('b3'))
  c.engine.showResult('i', 0)
  c.engine.showResult('i', 1)
  assert.deepEqual([T.chosenOf(c.get('i')), !!c.review().picked, c.get('i').home], [M('b3'), false, undefined])
  c.engine.setParams('r', { criteria: 'other|1' })
  await c.engine.runChanged()
  assert.deepEqual([T.chosenOf(c.get('i')), videos(c)], [M('b2'), ['b3', 'b2']])
  // One clicked stays, also after looking elsewhere.
  c.engine.pickImage('i', M('b1'))
  c.engine.showResult('i', 0)
  c.engine.showResult('i', 1)
  assert.deepEqual([c.get('i').pick.url, c.get('i').pick.byHand], [M('b1'), true])
  for (const home of [{}, 'https://evil.example/x.png', 7, null, { url: 'https://evil.example/x.png', stood: { r: 'x' } }]) assert.equal(T.normalizeDoc({ version: 2, notes: [{ ...c.get('i'), home }], edges: [] }).notes[0].home, undefined)
})

test('the question also warns when the change is above the image node', async () => {
  const c = make([{ id: 'n', type: 'note', text: 'one' }, { id: 'l', type: 'llm', params: { model: 'm' } }, four(), look('r', { autoRetry: false }), video()], [['n', 'text', 'l', 'prompt'], ['l', 'text', 'i', 'prompt'], ...REVIEWED], passes)
  await c.engine.runChanged()
  c.store.set((d) => ({ ...d, notes: d.notes.map((n) => (n.id === 'n' ? { ...n, text: 'two' } : n)) }))
  assert.deepEqual([c.engine.costOf(['v'], false).early, c.engine.costOf(allOf(c), false).early], [1, 0])
})

test('a round of one picture is named like the rounds of several', async () => {
  const c = make([four(), look('r', { maxRetries: 1 })], [['i', 'image', 'r', 'image']], scores({ a1: 10, a2: 20, a3: 30, a4: 25, z1: 95 }), (p, b, o) => { if (p === '/image' && o.images) { o.images += 1; return o.images === 2 ? json({ images: [M('z1')] }) : json({ error: 'no credit' }, 502) } })
  await c.engine.runChanged()
  const all = c.review().versions
  assert.deepEqual(all.map((v, i) => T.nameOf(v, i, (k) => k, all)), ['pictureN', 'pictureN', 'pictureN', 'pictureN', 'roundPicture'])
})

const chained = (p = {}, q = {}) => [[four('i', { count: '2' }), look('p', { autoRetry: false, ...p }), look('q', { autoRetry: false, ...q }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['p', 'report', 'q', 'brief'], ['i', 'image', 'v', 'frame']]]
const stand = (c) => [T.chosenOf(c.get('i')), c.review('p').url, c.review('q').url].map((x) => x.replace(MEDIA, '').replace('.png', '')).join()

test('a linked pair of reviews settles on the better picture after the first had failed', async () => {
  let broken = true
  const c = make(...chained(), scores({ a1: 30, a2: 60 }), (p, b) => (broken && p === '/review' && b.criteria[0].text === 'p' ? json({ error: 'busy' }, 502) : undefined))
  await c.engine.runChanged()
  broken = false
  await c.engine.runNode('p')
  await c.engine.runChanged()
  assert.deepEqual([stand(c), videos(c), c.pending()], ['a2,a2,a2', ['a2'], 0])
})

test('running a review again by itself keeps to the choice of a person', async () => {
  const c = make(...chained({}, { autoRetry: true }), scores({ a1: 90, a2: 75 }))
  await c.engine.runChanged()
  c.engine.pickImage('i', M('a2'))
  await c.engine.runNode('p')
  await c.engine.runChanged()
  await c.engine.runChanged()
  assert.deepEqual([stand(c), videos(c), c.pending()], ['a2,a2,a2', ['a1', 'a2'], 0])
})

test('turning a picture down also moves the review that reads the report', async () => {
  const c = make(...chained(), (f, who) => (who === 'p' ? { a1: 90, a2: 'manual' }[f] : 80))
  await c.engine.runChanged()
  c.engine.pickImage('i', M('a2'))
  c.engine.resolveReview('p', false)
  assert.deepEqual([stand(c), c.pending(), c.states().v], ['a1,a1,a1', 0, 'fresh'])
})

test('a review linked again loses the error it got without a picture', async () => {
  const c = make([four('i', { count: '2' }), look('p', { autoRetry: false }), look('q', { autoRetry: false }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['q', 'pass', 'v', 'frame']], (f, who) => ({ p: { a1: 90, a2: 75 }, q: { a1: 80, a2: 72 }, other: { a1: 30, a2: 90 } })[who][f])
  await c.engine.runChanged()
  c.store.set((d) => ({ ...d, edges: d.edges.filter((e) => !(e.to === 'q')) }))
  c.engine.setParams('p', { criteria: 'other|1' })
  await c.engine.runChanged()
  assert.equal(c.get('q').error, 'needImage')
  c.engine.connect('i', 'image', 'q', 'image')
  await c.engine.runChanged()
  const [a, b, d] = stand(c).split(',')
  assert.deepEqual([a === b && b === d, c.get('q').error, c.pending()], [true, null, 0])
})

test('a review that is removed while the pictures are made has no say, and the other one chooses', async () => {
  for (const how of ['deleted', 'unlinked']) {
    let c
    c = make([four(), look('p', { autoRetry: false }), look('q', { autoRetry: false }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['i', 'image', 'v', 'frame']], scores({ a1: 30, a2: 60, a3: 90, a4: 20 }),
      (p) => { if (p === '/image') c.store.set((d) => ({ ...d, notes: how === 'deleted' ? d.notes.filter((n) => n.id !== 'p') : d.notes, edges: d.edges.filter((e) => e.to !== 'p') })) })
    await c.engine.runChanged()
    assert.deepEqual([videos(c), T.chosenOf(c.get('i'))], [['a3'], M('a3')], how)
  }
})

test('looking at an earlier result does not drop an open question', async () => {
  const c = make([four('i', { count: '2' }), look('r', { maxRetries: 1 }), video()], REVIEWED, (f) => ({ a1: 30, a2: 20, b1: 40, b2: 'manual' })[f])
  await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, c.review().url], ['manual', M('b2')])
  c.engine.showResult('i', 0)
  c.engine.showResult('i', 1)
  assert.deepEqual([c.get('r').status, c.review().url], ['manual', M('b2')])
  await c.engine.runChanged()
  assert.deepEqual(videos(c), [])
  c.engine.resolveReview('r', true)
  await c.engine.runChanged()
  assert.deepEqual(videos(c), ['b2'])
})

test('a picture turned down by a person is not the one just because both reviews could judge it', async () => {
  const by = { p: { a1: 'manual', a2: 90 }, q: { a1: 50, a2: 'manual' } }
  const c = make([four('i', { count: '2' }), look('p', { autoRetry: false }), look('q', { autoRetry: false }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['i', 'image', 'v', 'frame']], (f, who) => by[who][f])
  await c.engine.runChanged()
  assert.deepEqual([c.get('q').status, c.review('q').url], ['manual', M('a2')])
  c.engine.resolveReview('q', false)
  await c.engine.runChanged()
  assert.deepEqual([videos(c), T.chosenOf(c.get('i')), c.get('p').status], [[], M('a1'), 'manual'])
  c.engine.resolveReview('p', true)
  await c.engine.runChanged()
  assert.deepEqual(videos(c), ['a1'])
})

test('the latest choice by hand wins, also over a review that was away', async () => {
  // Back with an undo while something else is running.
  let c
  let back = false
  c = make([four('i', { count: '2' }), look('r', { autoRetry: false }), video(), video('w'), { id: 'x', type: 'llm', params: { model: 'm', prompt: 'x' } }], [...REVIEWED, ['r', 'pass', 'w', 'frame']], scores({ a1: 90, a2: 75 }), (p) => { if (back && p === '/text') { back = false; c.engine.undo() } })
  await c.engine.runChanged()
  c.engine.history.edit((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== 'r'), edges: d.edges.filter((e) => e.to !== 'r' && e.from !== 'r') }))
  c.engine.pickImage('i', M('a2'))
  back = true
  await c.engine.runNode('x', true)
  assert.ok(c.get('r'))
  await c.engine.runChanged()
  assert.deepEqual([c.review().url, videos(c)], [M('a2'), ['a1', 'a1', 'a2', 'a2']])
  // An older mark on a review that was not linked at the time.
  const d = make([four('i', { count: '2' }), look('r', { autoRetry: false }), video()], REVIEWED, (f) => ({ a: 40, b: 20, c: 20, d: 20 })[f[0]])
  await d.engine.runChanged()
  d.engine.pickImage('i', M('a1'))
  d.store.set((x) => ({ ...x, edges: x.edges.filter((e) => e.to !== 'r') }))
  d.engine.pickImage('i', M('a2'))
  d.engine.setParams('r', { criteria: 'other|1', autoRetry: true, maxRetries: 1 })
  d.engine.connect('i', 'image', 'r', 'image')
  await d.engine.runChanged()
  assert.deepEqual([T.chosenOf(d.get('i')), videos(d).at(-1)], [M('a2'), 'a2'])
})

test('the middle one of three linked reviews follows when it is run by itself', async () => {
  const c = make([four('i', { count: '2' }), ...['p', 'q', 's'].map((x) => look(x, { autoRetry: false })), video()], [...['p', 'q', 's'].map((x) => ['i', 'image', x, 'image']), ['p', 'report', 'q', 'brief'], ['q', 'report', 's', 'brief'], ['i', 'image', 'v', 'frame']], (f, who) => ({ p: { a1: 70, a2: 89 }, q: { a1: 82, a2: 49 }, s: { a1: 75, a2: 75 } })[who][f])
  await c.engine.runNode('q')
  await c.engine.runChanged()
  await c.engine.runChanged()
  assert.deepEqual([stand(c), c.review('s').url, c.pending()], ['a2,a2,a2', M('a2'), 0])
})

test('reviews that are read by another one settle on one picture first, however many they are', async () => {
  let broken = true
  const c = make([four('i', { count: '2' }), ...['p', 'q', 's'].map((x) => look(x, { autoRetry: false })), video()], [...['p', 'q', 's'].map((x) => ['i', 'image', x, 'image']), ['p', 'report', 'q', 'brief'], ['i', 'image', 'v', 'frame']], scores({ a1: 30, a2: 60 }), (p, b) => (broken && p === '/review' && b.criteria[0].text !== 's' ? json({ error: 'busy' }, 502) : undefined))
  await c.engine.runChanged()
  broken = false
  await c.engine.runNode('p')
  await c.engine.runChanged()
  assert.deepEqual([stand(c), c.review('s').url, videos(c), c.pending()], ['a2,a2,a2', M('a2'), ['a2'], 0])
})

test('looking at an earlier result and coming back leaves every review where it was', async () => {
  const by = { p: { a: 50, b1: 40, b2: 'manual' }, q: { a: 50, b1: 55, b2: 90 } }
  const c = make([four('i', { count: '2' }), look('p', { maxRetries: 1 }), look('q', { maxRetries: 1 }), video()], [['i', 'image', 'p', 'image'], ['i', 'image', 'q', 'image'], ['i', 'image', 'v', 'frame']], (f, who) => by[who][f] ?? by[who][f[0]])
  await c.engine.runChanged()
  const all = () => JSON.stringify([T.chosenOf(c.get('i')), ...['p', 'q'].map((x) => [c.get(x).status, c.review(x).url]), c.states(), c.pending()])
  const before = all()
  assert.equal(T.resultsOf(c.get('i')).length, 2)
  c.engine.showResult('i', 0)
  c.engine.showResult('i', 1)
  assert.equal(all(), before)
})

test('random canvases with failures and questions for a person: a video is never made from a picture that is still open', async () => {
  let seed = 11
  const rnd = (n) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n }
  let [asked, broke, once] = [0, 0, 0]
  for (let round = 0; round < 1200; round += 1) {
    const notes = [four('i', { count: String(2 + rnd(3)) }), video()]
    const edges = [['i', 'image', 'v', 'frame']]
    for (let k = 0; k < 1 + rnd(3); k += 1) {
      notes.push(look(`r${k}`, { autoRetry: rnd(3) === 0, maxRetries: 1 }))
      edges.push(['i', 'image', `r${k}`, 'image'])
      if (k && rnd(3) === 0) edges.push([`r${k - 1}`, 'report', `r${k}`, 'brief'])
    }
    const c = make(notes, edges, () => (rnd(4) === 0 ? 'manual' : 30 + rnd(70)), (p) => (p === '/review' && rnd(8) === 0 ? json({ error: 'busy' }, 502) : undefined))
    const linked = edges.some((e) => e[3] === 'brief')
    const byHand = new Set()
    for (let go = 0; go < 12; go += 1) {
      await c.engine.runChanged()
      const waiting = c.store.get().notes.filter((n) => n.status === 'manual')
      if (c.store.get().notes.some((n) => n.status === 'error')) { broke += 1; continue }
      if (!waiting.length) { if (!c.pending()) break; continue }
      asked += 1
      c.engine.resolveReview(waiting[0].id, rnd(2) === 0)
      const pick = c.get('i').pick
      if (pick && pick.byHand) byHand.add(pick.url.replace(MEDIA, '').replace('.png', '')) // whoever changes their mind after a run pays for another video
    }
    if (c.store.get().notes.some((n) => n.status === 'error' || n.status === 'manual')) continue
    await c.engine.runChanged()
    assert.equal(c.pending(), 0, `round ${round}`)
    assert.ok(c.states().v === 'fresh', `round ${round}`)
    if (!linked) {
      assert.ok(videos(c).slice(0, -1).every((x) => byHand.has(x)) && new Set(videos(c)).size === videos(c).length, `round ${round}: ${videos(c)}`)
      once += videos(c).length === 1 ? 1 : 0
      for (const r of notes.filter((n) => n.type === 'review.image')) assert.equal(c.review(r.id).url, T.chosenOf(c.get('i')), `round ${round} ${r.id}`)
    }
  }
  assert.ok(asked > 50 && broke > 50 && once > 300, `${asked} ${broke} ${once}`)
})

test('random canvases with several pictures: no more than announced, one picture everywhere, and an unchanged second run sends nothing', async () => {
  let seed = 7
  const rnd = (n) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n }
  let agreed = 0
  for (let round = 0; round < 250; round += 1) {
    const notes = [{ id: 't', type: 'note', text: `p${round}` }]
    const edges = []
    for (let i = 0; i < 4 + rnd(5); i += 1) {
      const id = `n${i}`
      const images = notes.filter((n) => n.type === 'image')
      const type = images.length ? ['image', 'review.image', 'review.image', 'video', 'video', 'llm'][rnd(6)] : 'image'
      const params = { model: 'm', prompt: id, criteria: `${id}|1`, count: String(1 + rnd(4)), autoRetry: rnd(3) === 0, maxRetries: 1 + rnd(2) }
      const up = images.length ? images[rnd(images.length)].id : null
      if (type === 'image') edges.push(up && rnd(2) ? [up, 'image', id, 'ref'] : ['t', 'text', id, 'prompt'])
      else edges.push([up, 'image', id, { video: 'frame', llm: 'image' }[type] || 'image'])
      notes.push({ id, type, params })
    }
    const c = make(notes, edges, () => 40 + rnd(50), (p, b, o) => { if (p === '/image') { o.pictures = (o.pictures || 0) + (b.n || 1); o.runs = (o.runs || 0) + 1; return json({ images: Array.from({ length: b.n || 1 }, (_, i) => `${MEDIA}x${o.runs}y${i}.png`) }) } })
    for (const edit of [null, 'note', 'pick', 'result']) {
      const made = c.store.get().notes.filter((n) => n.type === 'image')
      const one = made[rnd(made.length)]
      if (edit === 'note') c.engine.update('t', { text: `again ${round}` })
      if (edit === 'pick') c.engine.pickImage(one.id, one.outputs.image.urls[rnd(one.outputs.image.urls.length)])
      if (edit === 'result') c.engine.showResult(one.id, rnd(T.resultsOf(one).length))
      const cost = c.engine.costOf(allOf(c), false)
      c.calls.length = 0; c.o.pictures = 0
      await c.engine.runChanged()
      assert.ok(c.count('/video') <= (cost ? cost.videos : 0), `round ${round} ${edit}: ${c.count('/video')} videos, ${JSON.stringify(cost)}`)
      if (cost) assert.ok(c.o.pictures <= cost.images, `round ${round} ${edit}: ${c.o.pictures} pictures, ${JSON.stringify(cost)}`)
      for (const r of c.store.get().notes.filter((n) => n.type === 'review.image')) {
        const gen = c.get(edges.find((e) => e[2] === r.id)[0])
        assert.equal(c.review(r.id).url, T.chosenOf(gen), `round ${round} ${edit}: ${r.id}`)
        agreed += 1
      }
      c.calls.length = 0
      await c.engine.runChanged()
      assert.deepEqual([c.calls.map((x) => x.path), c.pending()], [[], 0], `round ${round} ${edit}`)
      assert.ok(made.every((n) => T.resultsOf(c.get(n.id)).length <= 5))
    }
  }
  assert.ok(agreed > 500)
})
