// Review v2: which version goes out, who waits for it, and reviewing pictures. No model is called.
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
    if (path === '/image') { o.images += 1; return json({ images: [`${MEDIA}i${o.images}.png`] }) }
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

test('of versions scoring 65, 50 and 30, the one with 65 goes to everybody', async () => {
  const c = make([video(), review(), { id: 'c', type: 'condition', params: { op: 'not_empty' } }, { id: 'f', type: 'condition', params: { op: 'not_empty' } }],
    [['v', 'video', 'r', 'video'], ['v', 'video', 'c', 'value'], ['r', 'fail', 'f', 'value']], scores({ v1: 65, v2: 50, v3: 30 }))
  await c.engine.runChanged()
  assert.equal(c.count('/video'), 3)
  assert.deepEqual([c.file('v', 'video'), c.file('r', 'fail'), c.file('c', 'true'), c.file('f', 'true')], ['v1', 'v1', 'v1', 'v1'])
  assert.deepEqual([c.review().score, c.get('r').outputs.score.value, c.review().video.url], [65, 65, `${MEDIA}v1.mp4`])
  assert.deepEqual(c.review().versions.map((v) => [v.score, v.criteria[0].comment]), [[65, 'c65'], [50, 'c50'], [30, 'c30']])
  assert.match(c.get('r').outputs.report.text, /versionScores/)
  assert.deepEqual(c.states(), { v: 'fresh', r: 'fresh', c: 'fresh', f: 'fresh' })
  c.calls.length = 0
  c.store.set(T.normalizeDoc(JSON.parse(JSON.stringify(c.store.get()))))
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
})

test('fewer missed must-pass items beat a higher score, and of two equals the later goes out', async () => {
  const must = (score, n, checks = []) => verdict(score, { verdict: 'fail', pass: false, mustFailed: Array(n).fill('x'), checks })
  const c = make([video(), review('r', { maxRetries: 3 })], [['v', 'video', 'r', 'video']], scores({ v1: must(95, 1), v2: must(40, 0), v3: must(80, 0, [{ id: 'ratio', ok: false }]), v4: must(40, 0) }))
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.file('r', 'fail')], ['v4', 'v4'])
})

test('other nodes that use the video wait, except the ones its review depends on', async () => {
  const c = make([video(), review(), { id: 's', type: 'condition', params: { op: 'not_empty' } }, { id: 'f', type: 'frame', params: { at: 'last' } }, { id: 'sum', type: 'llm', params: { model: 'm', prompt: 'describe' } }, { id: 'x', type: 'condition', params: { op: 'not_empty' } }],
    [['v', 'video', 'r', 'video'], ['v', 'video', 's', 'value'], ['s', 'true', 'f', 'video'], ['f', 'image', 'sum', 'image'], ['sum', 'text', 'r', 'brief'], ['v', 'video', 'x', 'value']], scores({ v1: 20, v2: 90 }), (p, body) => (p === '/frame' ? json({ url: body.video.replace('.mp4', '.png') }) : undefined))
  const seen = {}
  const stop = c.store.subscribe ? c.store.subscribe(() => { for (const id of ['s', 'x']) { const f = c.file(id, 'true'); if (f.startsWith('v')) (seen[id] ||= new Set()).add(f) } }) : null
  await c.engine.runChanged()
  if (stop) stop()
  assert.deepEqual([c.file('v', 'video'), c.file('x', 'true'), c.states().x, c.get('r').status], ['v2', 'v2', 'fresh', 'done'])
  if (stop) assert.deepEqual([[...seen.x], [...seen.s]], [['v2'], ['v1']]) // x never saw the first one, s had to
})

test('stopping between versions loses none, and the run after it still compares them', async () => {
  const c = make([video(), review('r', { maxRetries: 1 })], [['v', 'video', 'r', 'video']], scores({ v1: 65, v2: 50, v3: 20 }))
  c.o.ready = (n) => n !== 2
  const run = c.engine.runChanged()
  await until(() => c.get('v').job?.id === 'job2')
  c.engine.stop()
  await run
  assert.deepEqual([c.get('r').status, c.review().score, c.file('v', 'video')], ['interrupted', 65, 'v1'])
  c.store.set(T.normalizeDoc(JSON.parse(JSON.stringify(c.store.get()))))
  c.o.ready = () => true
  c.engine.setParams('r', { autoRetry: true }) // no change
  const cost = c.engine.costOf(allOf(c), false)
  const before = c.count('/video')
  await c.engine.runChanged()
  assert.ok(c.count('/video') - before <= cost.videos + cost.redos)
  assert.equal(c.file('v', 'video'), 'v1')
  assert.deepEqual(c.review().versions.map((v) => v.url.slice(-6, -4)).slice(0, 2), ['v1', 'v2'])
  assert.equal(c.pending(), 0)
})

test('another result asked for by hand is not swapped for an older version', async () => {
  const c = make([video(), review()], [['v', 'video', 'r', 'video']], scores({ v1: 65, v2: 50, v3: 30, v4: 40, v5: 35, v6: 20 }))
  await c.engine.runChanged()
  await c.engine.runNode('v')
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.review().versions.length], ['v4', 3])
})

test('only versions of the same request are compared', async () => {
  const c = make([video(), review('r', { maxRetries: 1 })], [['v', 'video', 'r', 'video']], scores({ v1: 65, v2: 30 }), (p, body, o) => { if (p === '/review' && o.videos === 1) c.engine.setParams('v', { prompt: 'changed meanwhile' }) })
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.states().v], ['v2', 'fresh'])
})

test('two reviews of one video settle on a version both have judged', async () => {
  const table = { a: { v1: 60, v2: 95, v3: 40 }, b: { v1: 60, v2: 10, v3: 55 } }
  const c = make([video(), review('a'), review('b'), { id: 'c', type: 'condition', params: { op: 'not_empty' } }], [['v', 'video', 'a', 'video'], ['v', 'video', 'b', 'video'], ['v', 'video', 'c', 'value']], (file, who) => table[who][file] ?? 5)
  const cost = c.engine.costOf(allOf(c), false)
  await c.engine.runChanged()
  const at = c.file('v', 'video')
  assert.deepEqual([c.review('a').video.url, c.review('b').video.url, c.file('c', 'true')], [`${MEDIA}${at}.mp4`, `${MEDIA}${at}.mp4`, at])
  assert.equal(at, 'v2') // one of them passes it
  assert.ok(c.count('/video') <= cost.videos + cost.redos)
  assert.equal(c.pending(), 0)
})

test('picking another version by hand moves the generator and every review of it, and costs nothing', async () => {
  const c = make([video(), review('a'), review('b', { autoRetry: false }), { id: 'c', type: 'condition', params: { op: 'not_empty' } }], [['v', 'video', 'a', 'video'], ['v', 'video', 'b', 'video'], ['v', 'video', 'c', 'value']], (file) => ({ v1: 65, v2: 50, v3: 30 })[file])
  await c.engine.runChanged()
  assert.equal(c.file('v', 'video'), 'v1')
  const other = c.review('a').versions.find((v) => v.score === 30).url
  c.calls.length = 0
  c.engine.pickVersion('a', other)
  assert.deepEqual([c.file('v', 'video'), c.file('a', 'fail'), c.review('a').picked, c.review('a').score], ['v3', 'v3', true, 30])
  assert.deepEqual([c.states().v, c.states().a, c.states().c], ['fresh', 'fresh', 'stale'])
  await c.engine.runChanged()
  assert.deepEqual([c.count('/video'), c.file('c', 'true'), c.file('v', 'video')], [0, 'v3', 'v3'])
  // Raising the limit does not overrule a choice made by hand.
  c.engine.setParams('a', { maxRetries: 5 })
  assert.equal(c.states().a, 'fresh')
  // Once the generator has made something else, an older version is not put in its place.
  await c.engine.runNode('v')
  const made = c.file('v', 'video')
  c.engine.pickVersion('a', `${MEDIA}v1.mp4`)
  assert.deepEqual([c.file('v', 'video'), c.toasts.at(-1)], [made, 'videoChanged'])
})

test('an unreadable version stays in question, and the earlier ones can be picked instead', async () => {
  const c = make([video(), review(), { id: 'l', type: 'llm', params: { model: 'm' } }], [['v', 'video', 'r', 'video'], ['r', 'report', 'l', 'prompt']], scores({ v1: 65, v2: 'manual', v3: 99 }))
  await c.engine.runChanged()
  assert.deepEqual([c.count('/video'), c.get('r').status, c.file('v', 'video'), c.count('/text')], [2, 'manual', 'v2', 0])
  c.engine.pickVersion('r', `${MEDIA}v1.mp4`)
  assert.deepEqual([c.get('r').status, c.file('v', 'video'), c.file('r', 'fail')], ['done', 'v1', 'v1'])
  c.engine.pickVersion('r', `${MEDIA}v2.mp4`)
  assert.equal(c.get('r').status, 'manual')
  c.engine.resolveReview('r', true)
  assert.deepEqual([c.get('r').status, c.file('r', 'pass'), c.states().r, c.review().versions.length], ['done', 'v2', 'fresh', 2])
  c.engine.pickVersion('r', `${MEDIA}v1.mp4`)
  c.engine.pickVersion('r', `${MEDIA}v2.mp4`)
  assert.deepEqual([c.get('r').status, c.review().byHand], ['done', true]) // the decision is remembered
})

test('a refused redo leaves the versions there are', async () => {
  const c = make([video(), review()], [['v', 'video', 'r', 'video']], scores({ v1: 65, v2: 50 }), (p, b, o) => (p === '/video' && o.videos === 2 ? json({ error: 'no credit' }, 502) : undefined))
  await c.engine.runChanged()
  assert.deepEqual([c.get('v').status, c.file('v', 'video'), c.get('r').status, c.review().versions.length], ['done', 'v1', 'done', 2])
  assert.equal(c.review().history.at(-1).error, 'no credit')
  assert.equal(c.pending(), 0)
})

test('a review saved by 2.7.0 opens as up to date and is not run again', async () => {
  const doc = { version: 2, view: { x: 0, y: 0, scale: 1 }, edges: [{ id: 'e', from: 'v', fromPort: 'video', to: 'r', toPort: 'video' }], notes: [
    { ...video(), status: 'done', outputs: { video: { type: 'video', url: `${MEDIA}v1.mp4` } }, x: 0, y: 0, w: 1, h: 1, ranAt: 1 },
    { ...review(), status: 'done', ranAt: 2, x: 0, y: 0, w: 1, h: 1, outputs: { pass: { type: 'skip' }, fail: { type: 'video', url: `${MEDIA}v1.mp4` }, __review: { type: 'meta', ...verdict(40), attempts: 3, total: 3, history: [{ attempt: 1, score: 40, video: `${MEDIA}v1.mp4` }], video: { type: 'video', url: `${MEDIA}v1.mp4` } } } }] }
  const c = make([], [], () => 90)
  c.store.set(T.normalizeDoc(doc))
  assert.deepEqual([c.states().v, c.states().r], ['fresh', 'fresh'])
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
  c.engine.pickVersion('r', 'nonsense')
  // The same request as before the measured requirements existed.
  const key = c.get('r').key
  c.engine.setParams('r', { ratio: 'any', minVolume: '', minSeconds: 0 })
  assert.equal(T.standing(c.store.get()).get('r').key, key)
  c.engine.setParams('r', { ratio: '9:16' })
  assert.equal(c.states().r, 'stale')
})

test('versions in a canvas file may only point at this plugin\'s own files', () => {
  const make1 = (url) => T.normalizeDoc({ version: 2, edges: [], notes: [{ ...review(), status: 'done', outputs: { __review: { type: 'meta', ...verdict(40), versions: [{ url: `${MEDIA}a.mp4` }, { url, from: { type: 'video', url } }] } } }] }).notes[0]
  assert.equal(make1('https://evil.example/x.mp4').outputs.__review, undefined)
  assert.ok(make1(`${MEDIA}b.mp4`).outputs.__review)
  const c = make([{ ...review(), status: 'done', outputs: { __review: { type: 'meta', versions: [null, 5, { url: 7 }, {}] } } }, { ...look('q'), status: 'done', outputs: { __review: { versions: 'x', image: 3 } } }], [], () => 1)
  for (const id of ['r', 'q']) for (const url of [undefined, 'x', 7]) c.engine.pickVersion(id, url)
  assert.ok(T.normalizeDoc(c.store.get()))
})

test('measured requirements go along only when they are set', async () => {
  const sent = []
  const c = make([video(), review('r', { autoRetry: false, minSeconds: 5, maxSeconds: '8', ratio: '9:16', minVolume: 35 })], [['v', 'video', 'r', 'video']], (f, w, body) => { sent.push(body.want); return 90 })
  await c.engine.runChanged()
  c.engine.setParams('r', { minSeconds: '', maxSeconds: 0, ratio: 'any', audioCheck: false })
  await c.engine.runChanged()
  assert.deepEqual(sent, [{ minSeconds: 5, maxSeconds: 8, ratio: '9:16', minVolume: -35 }, undefined])
  c.engine.setParams('r', { minSeconds: 9, maxSeconds: 3 })
  await c.engine.runChanged()
  assert.deepEqual([c.get('r').error, c.count('/review')], ['badSeconds', 2])
})

test('an unmet requirement is told to the generator', async () => {
  const c = make([video(), review('r', { maxRetries: 1 })], [['v', 'video', 'r', 'video']], (f) => (f === 'v1' ? verdict(90, { verdict: 'fail', pass: false, checks: [{ id: 'ratio', ok: false, got: '1280×720', want: '9:16' }] }) : 90))
  await c.engine.runChanged()
  assert.match(c.calls.filter((x) => x.path === '/video')[1].body.prompt, /feedbackPrefix\n- checkRatio/)
  assert.deepEqual([c.file('v', 'video'), c.file('r', 'pass')], ['v2', 'v2'])
})

test('an image review has the picture redone and gives everybody the best one', async () => {
  const c = make([image(), look(), video('v', { prompt: 'move' })], [['i', 'image', 'r', 'image'], ['i', 'image', 'v', 'frame']], scores({ i1: 55, i2: 50, i3: 30 }))
  const cost = c.engine.costOf(allOf(c), false)
  assert.deepEqual([cost.videos, cost.redos, cost.imageRedos, cost.counts['review.image']], [1, 0, 2, 1])
  await c.engine.runChanged()
  assert.deepEqual([c.count('/image'), c.count('/video')], [3, 1]) // the video waited, so it was paid for once
  assert.equal(c.calls.find((x) => x.path === '/video').body.image, `${MEDIA}i1.png`)
  assert.deepEqual([c.file('i', 'image'), c.file('r', 'fail'), c.pending()], ['i1', 'i1', 0])
  assert.match(c.calls.filter((x) => x.path === '/image')[1].body.prompt, /feedbackPrefix/)
  assert.deepEqual([c.calls.find((x) => x.path === '/review').body.images, c.calls.find((x) => x.path === '/review').body.video], [undefined, undefined])
})

test('reviewing pictures alone asks for no confirmation; with a video below it does', () => {
  const c = make([image(), look()], [['i', 'image', 'r', 'image']], () => 90)
  assert.equal(c.engine.costOf(['i', 'r'], false), null)
})

test('several pictures are ranked and the best one that passes goes out', async () => {
  const notes = [image('a'), image('b'), { id: 'u', type: 'input.image', params: { url: `${MEDIA}u.png` } }, look()]
  const links = [['a', 'image', 'r', 'image'], ['b', 'image', 'r', 'image'], ['u', 'image', 'r', 'image']]
  const c = make(notes, links, scores({ i1: 75, i2: 92, u: 40 }))
  await c.engine.runChanged()
  assert.deepEqual([c.count('/review'), c.file('r', 'pass'), c.review().score, c.review().versions.length], [3, 'i2', 92, 3])
  assert.deepEqual([c.states().r, c.count('/image')], ['fresh', 2])
  const other = c.review().versions.find((v) => v.score === 40).url
  c.engine.pickVersion('r', other)
  assert.deepEqual([c.file('r', 'fail'), c.states().r, c.file('a', 'image'), c.file('b', 'image')], ['u', 'fresh', 'i1', 'i2'])
  // One unreadable picture does not stop another from passing, but with no pass a person decides and nothing is redone.
  const d = make(notes, links, (f) => (f === 'u' ? 'manual' : 75))
  await d.engine.runChanged()
  assert.equal(d.get('r').status, 'done')
  const e = make([image('i'), look()], [['i', 'image', 'r', 'image']], (f) => (f === 'i1' ? 20 : f === 'i2' ? 'manual' : 99), (p, b, o) => (p === '/image' ? json({ images: [`${MEDIA}i1.png`, `${MEDIA}i2.png`] }) : undefined))
  await e.engine.runChanged()
  assert.deepEqual([e.get('r').status, e.review().url, e.count('/image')], ['manual', `${MEDIA}i2.png`, 1])
  e.engine.resolveReview('r', true)
  assert.deepEqual([e.get('r').status, e.file('r', 'pass'), e.states().r], ['done', 'i2', 'fresh'])
})

test('pictures from several sources fail without being redone', async () => {
  const c = make([image('a'), image('b'), look()], [['a', 'image', 'r', 'image'], ['b', 'image', 'r', 'image']], () => 20)
  assert.equal(c.engine.costOf(allOf(c), false), null)
  await c.engine.runChanged()
  assert.deepEqual([c.count('/image'), c.get('r').status, c.review().history.at(-1).error, c.pending()], [2, 'done', 'cannotRedoImage', 0])
})

test('a set of pictures is handed back whole', async () => {
  const c = make([image(), look('r', { maxRetries: 1 })], [['i', 'image', 'r', 'image']], scores({ a1: 30, b1: 60, a2: 50, b2: 20 }), (p, b, o) => (p === '/image' ? json({ images: ((o.images += 1), [`${MEDIA}a${o.images}.png`, `${MEDIA}b${o.images}.png`]) }) : undefined))
  await c.engine.runChanged()
  assert.deepEqual([c.get('i').outputs.image.urls.map((u) => u.slice(-6, -4)), c.file('r', 'fail'), c.states().r], [['a1', 'b1'], 'b1', 'fresh'])
  c.engine.pickVersion('r', `${MEDIA}a2.png`)
  assert.deepEqual([c.get('i').outputs.image.urls.map((u) => u.slice(-6, -4)), c.file('r', 'fail'), c.states().r], [['a2', 'b2'], 'a2', 'fresh'])
})

const reload = (c) => c.store.set(T.normalizeDoc(JSON.parse(JSON.stringify(c.store.get()))))
const two = (extra = []) => [['v', 'video', 'a', 'video'], ['v', 'video', 'b', 'video'], ...extra]

test('a version is filed under the request it was made from, also when that is edited while it is judged', async () => {
  let c
  c = make([video(), review('b', { autoRetry: false }), review('a', { maxRetries: 1 })], two(), (f, who) => ({ a: { v1: 50, v2: 50 }, b: { v1: 99, v2: 20 } })[who][f],
    async (p, body, o) => {
      if (p !== '/review' || o.videos !== 1) return
      if (body.criteria[0].text === 'a') c.engine.setParams('v', { prompt: 'NEW' })
      else await until(() => o.videos === 2 && c.file('v', 'video') === 'v2')
    })
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.states().v], ['v2', 'fresh'])
  assert.deepEqual(c.review('b').versions.map((v) => v.url), [`${MEDIA}v2.mp4`])
  const [first, second] = c.review('a').versions
  assert.notEqual(first.made, second.made)
  c.engine.pickVersion('a', `${MEDIA}v1.mp4`)
  assert.equal(c.states().v, 'stale') // it answers the old prompt
})

test('reviews run one at a time do not bring back what was replaced by hand', async () => {
  const c = make([video(), review('a'), review('b')], two(), (f) => ({ v1: 65, v2: 50, v3: 30, v4: 40, v5: 35, v6: 20 })[f] ?? 10)
  await c.engine.runChanged()
  assert.equal(c.file('v', 'video'), 'v1')
  await c.engine.runNode('v')
  await c.engine.runNode('a')
  assert.equal(c.file('v', 'video'), 'v4')
  await c.engine.runNode('b')
  assert.equal(c.file('v', 'video'), 'v4')
})

test('a review run alone respects a pick and what the other reviews have said', async () => {
  const c = make([video(), review('a'), review('b', { autoRetry: false })], two(), (f, who) => ({ a: { v1: 65, v2: 50, v3: 30 }, b: { v1: 90, v2: 90, v3: 90 } })[who][f] ?? 10)
  await c.engine.runChanged()
  c.engine.pickVersion('a', `${MEDIA}v3.mp4`)
  await c.engine.askAgain('b')
  await until(() => !c.engine.isRunning())
  assert.deepEqual([c.file('v', 'video'), c.review('a').picked, c.review('b').picked, c.states().a, c.pending()], ['v3', true, true, 'fresh', 0])

  const d = make([video(), review('r', { maxRetries: 1 }), review('b')], [['v', 'video', 'r', 'video'], ['v', 'video', 'b', 'video']], (f, who) => ({ r: { v1: 80, v2: 75 }, b: { v1: 10, v2: 95 } })[who][f] ?? 5)
  await d.engine.runChanged()
  assert.equal(d.file('v', 'video'), 'v2')
  await d.engine.askAgain('r')
  await until(() => !d.engine.isRunning())
  assert.deepEqual([d.file('v', 'video'), d.states().b, d.count('/video')], ['v2', 'fresh', 2])
})

test('judging again a version that was picked keeps it unless a new one passes', async () => {
  const go = async (last) => {
    const c = make([video(), review()], [['v', 'video', 'r', 'video']], (f) => ({ v1: 65, v2: 50, v3: 30, v4: 20, v5: last })[f])
    await c.engine.runChanged()
    c.engine.pickVersion('r', `${MEDIA}v3.mp4`)
    c.engine.askAgain('r'); c.engine.answer(true)
    await until(() => !c.engine.isRunning())
    return c.file('v', 'video')
  }
  assert.deepEqual([await go(25), await go(95)], ['v3', 'v5'])
})

test('a video still being made does not replace a version picked meanwhile', async () => {
  const c = make([video(), review()], [['v', 'video', 'r', 'video']], scores({ v1: 65, v2: 50, v3: 90 }))
  c.o.ready = (n) => n !== 3
  const run = c.engine.runChanged()
  await until(() => c.get('v').job?.id === 'job3')
  c.engine.stop()
  await run
  c.engine.pickVersion('r', `${MEDIA}v1.mp4`)
  c.o.ready = () => true
  reload(c)
  c.engine.recover()
  await tick(40)
  assert.deepEqual([c.file('v', 'video'), c.states().v, c.states().r, c.pending()], ['v1', 'fresh', 'fresh', 0])
  assert.equal(c.get('v').job.id, 'job3')
  await c.engine.resumeJob('v') // still there to be fetched by hand
  assert.equal(c.file('v', 'video'), 'v3')
})

test('a version a person passed is not replaced by one that failed', async () => {
  const c = make([video(), review('r', { maxRetries: 1 }), { id: 's', type: 'note', text: 'brief' }, { id: 'x', type: 'template', params: { template: '{{a}}' } }], [['v', 'video', 'r', 'video'], ['s', 'text', 'x', 'a'], ['x', 'text', 'r', 'brief']],
    (f) => (f === 'v1' ? 60 : { ...unreadable, checks: [{ id: 'ratio', ok: false, got: '1×1', want: '9:16' }] }))
  await c.engine.runChanged()
  assert.equal(c.get('r').status, 'manual')
  c.engine.resolveReview('r', true)
  c.engine.setParams('x', { template: '{{a}} ' })
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.file('r', 'pass'), c.count('/review')], ['v2', 'v2', 2])
  // Another review that fails it may have it redone, but without success the approved one stays.
  const table = { a: { v1: 65, v2: 'manual' }, b: { v1: 90, v2: 30 } }
  let down = true
  const d = make([video(), review('a', { maxRetries: 1 }), review('b')], two(), (f, who) => table[who][f] ?? 5, (p, body, o) => (p === '/review' && body.criteria[0].text === 'b' && o.videos === 2 && down ? json({ error: 'down' }, 502) : undefined))
  await d.engine.runChanged()
  assert.deepEqual([d.get('a').status, d.file('v', 'video')], ['manual', 'v2'])
  d.engine.resolveReview('a', true)
  down = false
  await d.engine.runChanged()
  assert.deepEqual([d.file('v', 'video'), d.review('a').byHand], ['v2', true])
})

test('where a review that may have it redone reads another one, the newest version stays and every run asks first', async () => {
  const c = make([image(), look('a'), look('b')], [['i', 'image', 'a', 'image'], ['i', 'image', 'b', 'image'], ['a', 'report', 'b', 'brief']], () => 30)
  assert.equal(c.engine.costOf(allOf(c), false).imageRedos, 4)
  // Both pass the second version, so nothing more is bought, whatever the first one scored.
  for (const redoA of [true, false]) {
    const table = { a: { v1: 90 }, b: { v1: 50 } }
    const d = make([video(), review('a', { maxRetries: 1, autoRetry: redoA }), review('b', { maxRetries: 1 })], two([['a', 'report', 'b', 'brief']]), (f, who) => table[who][f] ?? (who === 'a' ? 80 : 95))
    for (let k = 0; k < 5; k += 1) await d.engine.runChanged()
    assert.deepEqual([d.count('/video'), d.file('v', 'video'), d.pending()], [2, 'v2', 0])
  }
  // A reader that cannot have it redone does not stand in the way: the first review settles, then it judges that version.
  const e = make([video(), review('a'), review('b', { autoRetry: false })], two([['a', 'report', 'b', 'brief']]), (f, who) => (who === 'b' ? 10 : { v1: 65, v2: 50, v3: 30 }[f]))
  await e.engine.runChanged()
  assert.deepEqual([e.file('v', 'video'), e.review('b').video.url, e.pending()], ['v1', `${MEDIA}v1.mp4`, 0])
  const table = { a: { v1: 50, v2: 90 }, b: { v1: 90, v2: 90 }, c: { v1: 65, v2: 50 } }
  const g = make([video(), review('a'), review('b', { autoRetry: false }), review('c', { autoRetry: false })], [...two([['a', 'report', 'b', 'brief']]), ['v', 'video', 'c', 'video']], (f, who) => table[who][f] ?? 5)
  await g.engine.runChanged()
  assert.deepEqual([g.count('/video'), g.file('v', 'video'), g.pending()], [2, 'v2', 0])
})

test('a new video whose review request fails is kept, with the error, and only judged again', async () => {
  let down = true
  const c = make([video(), review('r', { maxRetries: 1 })], [['v', 'video', 'r', 'video']], scores({ v1: 30, v2: 90 }), (p, body) => (p === '/review' && body.video.includes('v2') && down ? json({ error: 'gateway' }, 502) : undefined))
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.get('r').status, c.get('r').error], ['v2', 'error', 'gateway'])
  down = false
  await c.engine.runChanged()
  assert.deepEqual([c.count('/video'), c.file('r', 'pass'), c.pending()], [2, 'v2', 0])
})

test('the last thing a person chose stays, whoever else has judged it', async () => {
  const again = async (c, id) => { c.engine.askAgain(id); c.engine.answer(true); await until(() => !c.engine.isRunning()) }
  // b was linked later and has not seen the version picked.
  const c = make([video(), review('a', { maxRetries: 1 }), review('b', { autoRetry: false })], [['v', 'video', 'a', 'video']], scores({ v1: 60, v2: 50, v3: 40 }))
  await c.engine.runChanged()
  c.store.set((d) => ({ ...d, edges: [...d.edges, { id: 'late', from: 'v', fromPort: 'video', to: 'b', toPort: 'video' }] }))
  await c.engine.runChanged()
  c.engine.pickVersion('a', `${MEDIA}v2.mp4`)
  await again(c, 'a')
  assert.equal(c.file('v', 'video'), 'v2')
  // b could not read the version picked: the question stays open.
  const d = make([video(), review('a', { maxRetries: 1 }), review('b', { autoRetry: false })], two(), (f, who) => (who === 'b' && f === 'v1' ? 'manual' : { v1: 20, v2: 50, v3: 10 }[f]))
  await d.engine.runChanged()
  d.engine.pickVersion('a', `${MEDIA}v1.mp4`)
  await again(d, 'a')
  assert.deepEqual([d.file('v', 'video'), d.get('b').status], ['v1', 'manual'])
  // Passed by hand, then another one picked after all.
  const e = make([video(), review('a', { maxRetries: 1, autoRetry: false }), review('b', { maxRetries: 1 })], two(), (f, who) => (who === 'a' && f === 'v1' ? 'manual' : { v1: 20, v2: 50, v3: 10 }[f]))
  await e.engine.runChanged()
  e.engine.pickVersion('b', `${MEDIA}v1.mp4`)
  e.engine.resolveReview('a', true)
  e.engine.pickVersion('b', `${MEDIA}v2.mp4`)
  await again(e, 'b')
  assert.deepEqual([e.file('v', 'video'), e.review('a').picked, e.review('a').versions.filter((v) => v.picked).length], ['v2', true, 1])
})

test('running one review alone leaves the newest version to a review whose request failed before', async () => {
  for (const pick of [false, true]) {
    let down = true
    const c = make([video(), review('a', { maxRetries: 1 }), review('b', { autoRetry: false })], two(), (f, who) => ({ a: { v1: 60, v2: 65, v3: 62 }, b: { v1: 20, v2: 95, v3: 95 } })[who][f],
      (p, body) => (p === '/review' && body.video.includes('v2') && body.criteria[0].text === 'b' && down ? json({ error: 'gateway' }, 502) : undefined))
    await c.engine.runChanged()
    assert.deepEqual([c.file('v', 'video'), c.get('b').error], ['v2', 'gateway'])
    down = false
    if (pick) c.engine.pickVersion('a', `${MEDIA}v1.mp4`)
    const error = c.get('b').error
    c.engine.askAgain('a'); c.engine.answer(true)
    await until(() => !c.engine.isRunning())
    assert.deepEqual([c.count('/video'), c.file('v', 'video'), c.get('b').error], [3, pick ? 'v1' : 'v3', error])
    await c.engine.runChanged()
    assert.deepEqual([c.count('/video'), c.file('v', 'video'), c.pending()], [3, pick ? 'v1' : 'v3', 0])
  }
})

test('running alone a review that another one reads does not bring back what that one failed', async () => {
  for (const a2 of [60, 80]) {
    const c = make([video(), review('a', { autoRetry: false }), review('b', { maxRetries: 1 })], two([['a', 'report', 'b', 'brief']]), (f, who) => ({ a: { v1: 90, v2: a2 }, b: { v1: 40, v2: 90 } })[who][f] ?? 95)
    await c.engine.runChanged()
    c.engine.askNode('a')
    await until(() => !c.engine.isRunning())
    await c.engine.runChanged()
    await c.engine.runChanged()
    assert.deepEqual([c.count('/video'), c.file('v', 'video'), c.pending()], [2, 'v2', 0])
  }
})

test('a version picked by hand is not dropped when there are too many', async () => {
  const c = make([video(), review('r', { maxRetries: 5 })], [['v', 'video', 'r', 'video']], (f) => (f === 'v1' ? 5 : 20))
  await c.engine.runChanged()
  c.engine.pickVersion('r', `${MEDIA}v1.mp4`)
  for (let k = 0; k < 5; k += 1) { c.engine.askAgain('r'); c.engine.answer(true); await until(() => !c.engine.isRunning()) }
  assert.ok(c.count('/video') > 24)
  assert.deepEqual([c.file('v', 'video'), c.review().versions.length, c.review().versions.some((v) => v.picked)], ['v1', 24, true])
})

test('the newest version also waits for a review whose very first request failed', async () => {
  let down = true
  const c = make([video(), review('a', { maxRetries: 1 }), review('b', { autoRetry: false })], two(), (f, who) => ({ a: { v1: 60, v2: 50, v3: 40 }, b: { v1: 20, v2: 95, v3: 95 } })[who][f],
    (p, body) => (p === '/review' && body.criteria[0].text === 'b' && down ? json({ error: 'gateway' }, 502) : undefined))
  await c.engine.runChanged()
  c.engine.askAgain('a'); c.engine.answer(true)
  await until(() => !c.engine.isRunning())
  assert.deepEqual([c.count('/video'), c.file('v', 'video'), c.get('b').error], [3, 'v3', 'gateway'])
  down = false
  await c.engine.runChanged()
  assert.deepEqual([c.count('/video'), c.file('v', 'video'), c.pending()], [3, 'v3', 0])
})

test('a newer version that passes takes the place of a picked one while another review is in error', async () => {
  let down = false
  const c = make([video(), review('a', { maxRetries: 1 }), review('b', { maxRetries: 1 })], two(), (f, who) => ({ a: { v1: 90, v2: 50, v3: 40, v4: 90 }, b: { v1: 90, v4: 95 } })[who][f] ?? 10,
    (p, body) => (p === '/review' && body.criteria[0].text === 'b' && down ? json({ error: 'gateway' }, 502) : undefined))
  await c.engine.runChanged()
  down = true
  c.engine.askAgain('v'); c.engine.answer(true)
  await until(() => !c.engine.isRunning())
  await c.engine.runChanged()
  c.engine.pickVersion('a', `${MEDIA}v2.mp4`)
  c.engine.askAgain('a'); c.engine.answer(true)
  await until(() => !c.engine.isRunning())
  assert.equal(c.file('v', 'video'), 'v4')
  down = false
  await c.engine.runChanged()
  assert.deepEqual([c.count('/video'), c.file('v', 'video'), c.pending()], [4, 'v4', 0])
})

test('a picked version is kept by every review of it, so that runs settle', async () => {
  const c = make([video(), review('a'), review('b')], two(), (f) => (f === 'v4' ? 5 : 20))
  await c.engine.runChanged()
  const again = async (id) => { c.engine.askAgain(id); c.engine.answer(true); await until(() => !c.engine.isRunning()) }
  await again('a')
  c.engine.pickVersion('a', `${MEDIA}v4.mp4`)
  await c.engine.runChanged()
  for (let k = 0; k < 12; k += 1) await again('b')
  assert.ok(c.review('b').versions.some((v) => v.picked && v.url.endsWith('v4.mp4')))
  await c.engine.runChanged()
  const made = c.count('/video')
  await c.engine.runChanged()
  assert.deepEqual([c.count('/video'), c.file('v', 'video'), c.pending()], [made, 'v4', 0])
})

test('a video set aside and then wanted again is picked up after a reload', async () => {
  const c = make([video(), review()], [['v', 'video', 'r', 'video']], scores({ v1: 65, v2: 50, v3: 90 }))
  c.o.ready = (n) => n !== 3
  const run = c.engine.runChanged()
  await until(() => c.get('v').job?.id === 'job3')
  c.engine.stop(); await run
  c.engine.pickVersion('r', `${MEDIA}v1.mp4`)
  c.engine.runNode('v')
  await tick(20)
  const saved = JSON.parse(JSON.stringify(c.store.get()))
  c.engine.dispose()
  c.o.ready = () => true
  const d = make([], [], () => 90)
  d.store.set(T.normalizeDoc(saved))
  d.engine.recover()
  await until(() => d.file('v', 'video') === 'v3')
  assert.equal(d.count('/video'), 0)
})

test('the best version is still chosen when the run was stopped just before that', async () => {
  let c
  c = make([video(), review('a'), review('b', { autoRetry: false }), { id: 'x', type: 'condition', params: { op: 'not_empty' } }], two([['v', 'video', 'x', 'value']]), (f, who) => (who === 'b' ? 90 : { v1: 65, v2: 50, v3: 30 }[f]),
    (p, body) => { if (p === '/review' && body.criteria[0].text === 'b' && body.video.includes('v3') && !c.stopped) { c.stopped = true; c.engine.stop(); throw Object.assign(new Error('x'), { name: 'AbortError' }) } })
  await c.engine.runChanged()
  assert.equal(c.file('v', 'video'), 'v3')
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.file('x', 'true'), c.count('/video'), c.pending()], ['v1', 'v1', 3, 0])
})

test('an old canvas without a model in its video still compares the first version', async () => {
  const c = make([{ ...video(), params: { prompt: 'v' } }, review()], [['v', 'video', 'r', 'video']], scores({ v0: 65, v1: 30, v2: 20 }))
  c.store.set(T.normalizeDoc({ ...c.store.get(), notes: c.store.get().notes.map((n) => (n.id === 'v' ? { ...n, status: 'done', outputs: { video: { type: 'video', url: `${MEDIA}v0.mp4` } } } : n)) }))
  await c.engine.runChanged()
  assert.equal(c.file('v', 'video'), 'v0')
})

test('versions judged by earlier criteria stay within reach, and numbers stay with their version', async () => {
  const c = make([video(), review()], [['v', 'video', 'r', 'video']], scores({ v1: 65, v2: 50, v3: 30 }))
  await c.engine.runChanged()
  c.engine.setParams('r', { passScore: 60, autoRetry: false })
  await c.engine.runChanged()
  assert.deepEqual(c.review().versions.map((v) => [v.n, v.url.slice(-6, -4), v.asked === c.review().asked]), [[1, 'v1', true], [2, 'v2', false], [3, 'v3', false]])
  c.engine.pickVersion('r', `${MEDIA}v3.mp4`)
  assert.deepEqual([c.file('v', 'video'), c.states().v, c.states().r], ['v3', 'fresh', 'stale'])
  await c.engine.runChanged()
  assert.deepEqual([c.file('v', 'video'), c.states().r, c.count('/video')], ['v3', 'fresh', 3])
})

test('one failed picture does not waste the answers for the others, and the run can be stopped until all are in', async () => {
  const notes = [...Array(8).keys()].map((i) => ({ id: `u${i}`, type: 'input.image', params: { url: `${MEDIA}u${i}.png` } }))
  let down = true
  const c = make([...notes, look('r')], notes.map((n) => [n.id, 'image', 'r', 'image']), (f) => 70 + Number(f.slice(1)), (p, b) => (p === '/review' && b.image.includes('u1') && down ? json({ error: 'busy' }, 502) : undefined))
  await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, c.get('r').error, c.count('/review')], ['error', 'busy', 8])
  down = false
  await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, c.file('r', 'pass'), c.count('/review'), c.review().versions.length], ['done', 'u7', 9, 8])
  await c.engine.askAgain('r')
  await until(() => !c.engine.isRunning())
  assert.equal(c.count('/review'), 17) // asked for by hand: all of them
  // Only the criteria changed, so another picture can still be picked.
  c.engine.setParams('r', { passScore: 75 })
  c.engine.pickVersion('r', `${MEDIA}u2.png`)
  assert.equal(c.review().url, `${MEDIA}u2.png`)
})

test('removing a second link to the same picture does not block a decision', async () => {
  const c = make([{ id: 'u', type: 'input.image', params: { url: `${MEDIA}u.png` } }, { id: 'w', type: 'input.image', params: { url: `${MEDIA}u.png` } }, look()], [['u', 'image', 'r', 'image'], ['w', 'image', 'r', 'image']], () => 'manual')
  await c.engine.runChanged()
  c.store.set((d) => ({ ...d, edges: d.edges.slice(0, 1) }))
  c.engine.resolveReview('r', true)
  assert.deepEqual([c.get('r').status, c.states().r], ['done', 'fresh'])
})

test('damaged reviews in a file are repaired and stop nothing', async () => {
  const wrong = [5, 'x', {}, [null], [[]], null, true]
  for (const bad of wrong) {
    for (const key of ['checks', 'versions', 'criteria', 'history', 'frames', 'mustFailed', 'unrated', 'image', 'video', 'from', 'audio', 'summary', 'suggestions', 'score', 'n', 'made']) {
      const r = { type: 'meta', ...verdict(40), total: 1, url: `${MEDIA}v1.mp4`, video: { type: 'video', url: `${MEDIA}v1.mp4` }, versions: [{ ...verdict(40), url: `${MEDIA}v1.mp4`, from: { type: 'video', url: `${MEDIA}v1.mp4` }, [key]: bad }], [key]: bad }
      for (const node of [review('r', { maxRetries: 1 }), { ...look('r'), params: { model: 'm', criteria: 'a' } }]) {
        const c = make([video(), image()], [['v', 'video', 'r', 'video']], () => 20)
        c.store.set(T.normalizeDoc({ ...c.store.get(), notes: [...c.store.get().notes.map((n) => (n.id === 'v' ? { ...n, status: 'done', outputs: { video: r.versions?.[0]?.from || { type: 'video', url: `${MEDIA}v1.mp4` } } } : n)), { ...node, status: 'done', x: 0, y: 0, w: 1, h: 1, outputs: { __review: r } }] }))
        for (const url of [`${MEDIA}v1.mp4`, 'x']) c.engine.pickVersion('r', url)
        c.engine.resolveReview('r', true)
        await c.engine.runNode('r')
      }
    }
  }
  const good = { type: 'meta', ...verdict(40), versions: [{ ...verdict(40), url: `${MEDIA}a.mp4`, n: 1, from: { type: 'video', url: `${MEDIA}a.mp4` } }], audio: { checked: true, hasAudio: true, meanVolume: -20, transcript: 'x' }, history: [{ attempt: 1, score: 40, video: `${MEDIA}a.mp4` }], video: { type: 'video', url: `${MEDIA}a.mp4` } }
  const note = { ...review(), status: 'done', key: 'k', x: 0, y: 0, w: 1, h: 1, outputs: { __review: good } }
  assert.deepEqual(T.normalizeDoc({ version: 2, edges: [], notes: [note] }).notes[0].outputs.__review, good)
})
