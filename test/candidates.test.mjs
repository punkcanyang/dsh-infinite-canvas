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
mod.factory(() => ({ createElement() {} }))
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
  c = make([four()], [], passes, (p) => { if (p !== '/image') return; if (o.stop) c.engine.stop(); if (o.fail) return json({ error: 'busy' }, 502) })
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
