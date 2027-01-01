// Runs the browser half's engine in Node against a scripted API. No model is called.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...rest) => realTimeout(fn, Math.min(ms || 0, 4), ...rest)
const tick = (ms) => new Promise((r) => realTimeout(r, ms))
const until = async (check, label = 'condition') => { for (let i = 0; i < 400; i += 1) { if (check()) return; await tick(5) } throw new Error(`timed out waiting for ${label}`) }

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
const sse = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`)
const wire = (route, calls) => async (url, opts = {}) => {
  const path = String(url).replace('/api/infinite-canvas', '')
  const body = opts.body ? JSON.parse(opts.body) : undefined
  calls.push({ path, body })
  if (opts.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
  const aborted = new Promise((_, reject) => opts.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
  return Promise.race([Promise.resolve(route(path, body, opts)), aborted])
}
function make(notes, edges, route, opts) {
  const calls = []
  globalThis.fetch = wire(route, calls)
  const store = T.createStore(() => ({
    version: 2, view: { x: 0, y: 0, scale: 1 },
    notes: notes.map((n) => ({ status: 'idle', outputs: {}, x: 0, y: 0, w: 1, h: 1, ...n })),
    edges: edges.map(([from, fromPort, to, toPort], i) => ({ id: `e${i}`, from, fromPort, to, toPort })),
  }))
  const engine = T.createEngine(store, T.createStore(() => ({ status: 'idle' })), T.createStore(() => ({ msg: null })), (k) => k, opts)
  return { store, engine, calls, get: (id) => store.get().notes.find((n) => n.id === id), count: (path) => calls.filter((c) => c.path === path).length }
}
const VIDEO_REVIEW = [['v', 'video', 'r', 'video']]
const reviewNotes = (p) => [{ id: 'v', type: 'video', params: { prompt: 'x' } }, { id: 'r', type: 'review', params: { criteria: 'a|1', ...p } }]
const manual = (extra) => json({ error: 'The review needs a person', code: 'unparseable', raw: 'Sorry', verdict: 'manual', pass: false, score: null, passScore: 70, criteria: [{ text: 'a', weight: 1, score: null }], mustFailed: [], unrated: ['a'], frames: [], ...extra }, 422)

test('an unreadable review makes no extra video and holds everything after it', async () => {
  let n = 0
  const c = make([...reviewNotes({ autoRetry: true, maxRetries: 5 }), { id: 'l', type: 'llm', params: {} }], [...VIDEO_REVIEW, ['r', 'report', 'l', 'prompt']],
    (p) => (p === '/video' ? json({ id: `job${++n}` }) : p.startsWith('/video/') ? json({ status: 'completed', url: '/m/1.mp4' }) : manual()))
  await c.engine.runAll()
  assert.equal(n, 1)
  assert.equal(c.get('r').status, 'manual')
  assert.deepEqual([c.get('r').outputs.pass.type, c.get('r').outputs.fail.type], ['skip', 'skip'])
  assert.equal(c.get('l').status, 'idle')
  assert.equal(c.count('/text'), 0)
  c.engine.resolveReview('r', true)
  assert.equal(c.get('r').status, 'done')
  assert.deepEqual(c.get('r').outputs.pass, { type: 'video', url: '/m/1.mp4' })
  assert.equal(c.get('r').outputs.fail.type, 'skip')
})

test('a real fail is still redone, up to the limit', async () => {
  let n = 0
  const c = make(reviewNotes({ autoRetry: true, maxRetries: 2 }), VIDEO_REVIEW,
    (p) => (p === '/video' ? json({ id: `job${++n}` }) : p.startsWith('/video/') ? json({ status: 'completed', url: `/m/${n}.mp4` })
      : json({ verdict: 'fail', pass: false, score: 10, passScore: 70, criteria: [{ text: 'a', score: 1, weight: 1 }], mustFailed: [], unrated: [], frames: [] })))
  await c.engine.runAll()
  assert.equal(n, 3)
  assert.equal(c.get('r').outputs.fail.type, 'video')
  assert.equal(c.get('v').feedback, null)
})

test('an unreadable decision takes no branch until a person picks one', async () => {
  const c = make([{ id: 'n', type: 'note', text: 'hi' }, { id: 'd', type: 'decision', params: { options: 'yes\nno' } }, { id: 'i', type: 'image', params: {} }],
    [['n', 'text', 'd', 'input'], ['d', 'o0', 'i', 'prompt']], (p) => (p === '/decide' ? json({ error: 'x', code: 'unparseable', raw: 'not sure' }, 422) : json({ images: ['/m/a.png'] })))
  await c.engine.runAll()
  assert.equal(c.get('d').status, 'manual')
  assert.equal(c.count('/image'), 0)
  c.engine.resolveDecision('d', 1)
  await c.engine.runNode('i')
  assert.equal(c.get('i').status, 'skipped')
  assert.equal(c.count('/decide'), 1)
})

test('the request id is saved before the video is asked for', async () => {
  const order = []
  const c = make([{ id: 'v', type: 'video', params: { prompt: 'x' } }], [], (p) => { if (p === '/video') order.push('send'); return p === '/video' ? json({ id: 'job1' }) : json({ status: 'completed', url: '/m/1.mp4' }) },
    { persist: async () => { order.push(c.get('v').job ? (c.get('v').job.id ? 'save id' : 'save request') : 'save') } })
  await c.engine.runAll()
  assert.deepEqual(order.slice(0, 3), ['save request', 'send', 'save id'])
  assert.equal(c.get('v').job, null)
  assert.equal(c.get('v').status, 'done')
})

for (const [when, job] of [['after the id arrived', { rid: 'vrequest1', id: 'job1' }], ['before the id arrived', { rid: 'vrequest1' }]]) {
  test(`a reload ${when} picks up the same video`, async () => {
    const c = make([{ id: 'v', type: 'video', status: 'running', job, params: { prompt: 'x' } }], [],
      (p) => (p === '/video-request/vrequest1' ? json({ id: 'job1' }) : p === '/video/job1' ? json({ status: 'completed', url: '/m/1.mp4' }) : json({}, 500)))
    c.engine.recover()
    await until(() => c.get('v').status === 'done')
    assert.equal(c.get('v').outputs.video.url, '/m/1.mp4')
    assert.equal(c.count('/video'), 0)
    assert.equal(c.get('v').job, null)
  })
}

test('a request that never reached the gateway is reported and dropped', async () => {
  const c = make([{ id: 'v', type: 'video', status: 'running', job: { rid: 'vrequest1' }, params: { prompt: 'x' } }], [], () => json({ error: 'x', code: 'unknown-request' }, 404))
  c.engine.recover()
  await until(() => c.get('v').status === 'error')
  assert.equal(c.get('v').error, 'jobNeverSent')
  assert.equal(c.get('v').job, null)
})

test('losing the gateway ends the wait but keeps the job', async () => {
  let down = true
  const c = make([{ id: 'v', type: 'video', params: { prompt: 'x' } }], [], (p) => (p === '/video' ? json({ id: 'job1' }) : down ? json({ error: 'down' }, 502) : json({ status: 'completed', url: '/m/1.mp4' })))
  await c.engine.runAll()
  assert.equal(c.get('v').status, 'error')
  assert.equal(c.get('v').job.id, 'job1')
  assert.equal(c.count('/video/job1'), T.POLL.failures)
  down = false
  await c.engine.resumeJob('v')
  assert.equal(c.get('v').status, 'done')
  assert.equal(c.count('/video'), 1)
})

test('losing the page\'s own server while polling keeps the job too', async () => {
  const c = make([{ id: 'v', type: 'video', params: { prompt: 'x' } }], [], (p) => { if (p === '/video') return json({ id: 'job1' }); throw new TypeError('Failed to fetch') })
  await c.engine.runAll()
  assert.equal(c.get('v').job.id, 'job1')
})

test('stop keeps the job, and running again with the same prompt asks for no second video', async () => {
  let ready = false
  const c = make([{ id: 'v', type: 'video', params: { prompt: 'x' } }], [], (p) => (p === '/video' ? json({ id: 'job1' }) : ready ? json({ status: 'completed', url: '/m/1.mp4' }) : json({ status: 'in_progress' })))
  const run = c.engine.runAll()
  await until(() => c.get('v').job?.id)
  c.engine.stop()
  await run
  assert.equal(c.get('v').status, 'interrupted')
  assert.equal(c.get('v').job.id, 'job1')
  ready = true
  await c.engine.runAll()
  assert.equal(c.get('v').status, 'done')
  assert.equal(c.count('/video'), 1)
})

test('a downstream run adopts a waiting video even if the prompt has changed', async () => {
  const c = make([{ id: 'v', type: 'video', status: 'interrupted', job: { rid: 'vrequest1', id: 'job1', sig: 'old' }, params: { prompt: 'new' } }, { id: 'r', type: 'review', params: { criteria: 'a|1' } }], VIDEO_REVIEW,
    (p) => (p === '/video/job1' ? json({ status: 'completed', url: '/m/1.mp4' }) : json({ verdict: 'pass', pass: true, score: 90, passScore: 70, criteria: [], mustFailed: [], unrated: [], frames: [] })))
  await c.engine.runNode('r')
  assert.equal(c.get('r').status, 'done')
  assert.equal(c.count('/video'), 0)
})

test('a run takes a resumed job over without the two fighting for the node', async () => {
  let ready = false
  const c = make([{ id: 'v', type: 'video', status: 'running', job: { rid: 'vrequest1', id: 'job1' }, params: { prompt: 'x' } }, { id: 'r', type: 'review', params: { criteria: 'a|1' } }], VIDEO_REVIEW,
    (p) => (p === '/video/job1' ? json(ready ? { status: 'completed', url: '/m/1.mp4' } : { status: 'in_progress' }) : json({ verdict: 'pass', pass: true, score: 90, passScore: 70, criteria: [], mustFailed: [], unrated: [], frames: [] })))
  c.engine.recover()
  await tick(10)
  const run = c.engine.runNode('r')
  await tick(20)
  assert.equal(c.get('v').status, 'running')
  ready = true
  await run
  assert.deepEqual([c.get('v').status, c.get('r').status], ['done', 'done'])
})

test('stopping during a redo interrupts the review instead of finishing it', async () => {
  let n = 0
  const c = make(reviewNotes({ autoRetry: true, maxRetries: 2 }), VIDEO_REVIEW,
    (p) => (p === '/video' ? json({ id: `job${++n}` }) : p === '/video/job1' ? json({ status: 'completed', url: '/m/1.mp4' }) : p === '/video/job2' ? json({ status: 'in_progress' })
      : json({ verdict: 'fail', pass: false, score: 10, passScore: 70, criteria: [{ text: 'a', score: 1, weight: 1 }], mustFailed: [], unrated: [], frames: [] })))
  const run = c.engine.runAll()
  await until(() => c.get('v').job?.id === 'job2')
  c.engine.stop()
  await run
  assert.equal(c.get('r').status, 'interrupted')
  assert.equal(c.get('v').job.id, 'job2')
  assert.equal(c.get('v').feedback, null)
})

test('half-written text is marked interrupted after a reload, not done', () => {
  const c = make([{ id: 'l', type: 'llm', status: 'running', streaming: true, outputs: { text: { type: 'text', text: 'half a sent' } } }, { id: 'q', type: 'image', status: 'queued' }], [], () => json({}))
  c.engine.recover()
  assert.equal(c.get('l').status, 'interrupted')
  assert.equal(c.get('l').error, 'interruptedPartial')
  assert.equal(c.get('q').status, 'idle')
})

test('requests of one kind are limited, and every one still runs', async () => {
  T.setLimits({ image: 2 })
  let now = 0
  let max = 0
  const c = make(Array.from({ length: 9 }, (_, i) => ({ id: `i${i}`, type: 'image', params: { prompt: 'x' } })), [], async () => { now += 1; max = Math.max(max, now); await tick(5); now -= 1; return json({ images: ['a'] }) })
  await c.engine.runAll()
  assert.equal(max, 2)
  assert.ok(c.store.get().notes.every((n) => n.status === 'done'))
})

test('stop releases queued requests and the slots they were waiting for', async () => {
  const notes = Array.from({ length: 6 }, (_, i) => ({ id: `i${i}`, type: 'image', params: { prompt: 'x' } }))
  const c = make(notes, [], () => new Promise(() => {}))
  const run = c.engine.runAll()
  await until(() => c.calls.length === 2)
  c.engine.stop()
  await run
  assert.equal(c.calls.length, 2)
  globalThis.fetch = async () => json({ images: ['a'] })
  await c.engine.runAll()
  assert.ok(c.store.get().notes.every((n) => n.status === 'done'))
})

test('runs that can make videos are confirmed, with an honest count', async () => {
  const c = make([{ id: 'n', type: 'note', text: 'x' }, { id: 'l', type: 'llm', params: {} }, ...reviewNotes({ autoRetry: true, maxRetries: 2 })], [['n', 'text', 'l', 'prompt'], ['l', 'text', 'v', 'prompt'], ...VIDEO_REVIEW], () => json({}, 500))
  c.engine.askAll()
  const { cost } = c.engine.confirm.get()
  assert.deepEqual([cost.nodes, cost.videos, cost.redos], [3, 1, 2])
  assert.equal(c.calls.length, 0)
  c.engine.answer(false)
  assert.equal(c.engine.confirm.get(), null)
  assert.equal(c.calls.length, 0)
  c.engine.askNode('l')
  assert.equal(c.engine.confirm.get(), null)
  await until(() => c.calls.length === 1)
})

test('a review that may redo its finished video is confirmed as well', () => {
  const c = make(reviewNotes({ autoRetry: true, maxRetries: 3 }), VIDEO_REVIEW, () => json({}, 500))
  c.engine.update('v', { status: 'done', outputs: { video: { type: 'video', url: '/m/1.mp4' } } })
  c.engine.askNode('r')
  assert.deepEqual([c.engine.confirm.get().cost.videos, c.engine.confirm.get().cost.redos], [0, 3])
})

test('copies of a canvas do not carry its jobs', () => {
  const copy = T.withoutRuns({ notes: [{ id: 'v', type: 'video', status: 'running', job: { rid: 'x' }, feedback: 'f' }, { id: 'd', type: 'llm', status: 'done' }] })
  assert.deepEqual(copy.notes, [{ id: 'v', type: 'video', status: 'idle', statusText: '', error: null }, { id: 'd', type: 'llm', status: 'done' }])
})

test('boards: saves stay in order, and a deleted board is not saved again', async () => {
  const saved = []
  let slow = true
  const calls = []
  globalThis.fetch = wire(async (p, body) => {
    if (p === '/boards') return json({ dir: '/x', boards: [{ id: 'b1', name: 'B', updatedAt: 1 }] })
    if (p === '/boards/b1' && !body) return json({ meta: {}, doc: { version: 2, notes: [{ id: 'n', type: 'note', text: '0', x: 0, y: 0, w: 1, h: 1 }], edges: [], view: { x: 0, y: 0, scale: 1 } } })
    if (p === '/boards/b1') { if (slow) { slow = false; await tick(60) } saved.push(body.doc.notes[0].text) }
    return json({ meta: { id: 'b1' }, ok: true })
  }, calls)
  const boards = T.createBoards((k) => k, T.createStore(() => ({ status: 'idle' })))
  await boards.start()
  const inst = boards.instance('b1')
  await until(() => inst.state.get().status === 'ready')
  inst.engine.update('n', { text: '1' }); const a = inst.flush()
  await tick(10)
  inst.engine.update('n', { text: '2' }); const b = inst.flush()
  await Promise.all([a, b])
  assert.deepEqual(saved, ['1', '2'])
  inst.engine.update('n', { text: '3' })
  await boards.remove('b1')
  await tick(40)
  assert.deepEqual(saved, ['1', '2'])
  assert.equal(calls.at(-1).path, '/boards/b1/delete')
})

const FAIL = { verdict: 'fail', pass: false, score: 10, passScore: 70, criteria: [{ text: 'a', score: 1, weight: 1 }], mustFailed: [], unrated: [], frames: [] }
const PASS = { ...FAIL, verdict: 'pass', pass: true, score: 90 }

test('two reviews of one video take turns and share a redo', async () => {
  let n = 0
  const c = make([...reviewNotes({ autoRetry: true, maxRetries: 2 }), { id: 'r2', type: 'review', params: { criteria: 'b|1', autoRetry: true, maxRetries: 2 } }], [...VIDEO_REVIEW, ['v', 'video', 'r2', 'video']],
    (p, body) => (p === '/video' ? json({ id: `job${++n}` }) : p.startsWith('/video/') ? json({ status: 'completed', url: `/m/${p.slice(-1)}.mp4` }) : json(body.video === '/m/1.mp4' ? FAIL : PASS)))
  await c.engine.runAll()
  assert.equal(n, 2)
  assert.deepEqual([c.get('v').status, c.get('r').status, c.get('r2').status], ['done', 'done', 'done'])
  assert.equal(c.get('r2').outputs.pass.url, '/m/2.mp4')
})

test('a redo that was stopped is picked up by an unchanged run', async () => {
  let n = 0
  let ready = false
  const c = make(reviewNotes({ autoRetry: true, maxRetries: 2 }), VIDEO_REVIEW,
    (p, body) => (p === '/video' ? json({ id: `job${++n}` }) : p === '/video/job1' ? json({ status: 'completed', url: '/m/1.mp4' }) : p === '/video/job2' ? json(ready ? { status: 'completed', url: '/m/2.mp4' } : { status: 'in_progress' })
      : json(body.video === '/m/1.mp4' ? FAIL : PASS)))
  const run = c.engine.runAll()
  await until(() => c.get('v').job?.id === 'job2')
  c.engine.stop()
  await run
  ready = true
  await c.engine.runAll()
  assert.equal(n, 2)
  assert.equal(c.get('r').status, 'done')
})

test('a refused redo leaves the reviewed video usable', async () => {
  let n = 0
  const c = make(reviewNotes({ autoRetry: true, maxRetries: 2 }), VIDEO_REVIEW,
    (p) => (p === '/video' ? (++n === 1 ? json({ id: 'job1' }) : json({ error: 'no credit' }, 502)) : p.startsWith('/video/') ? json({ status: 'completed', url: '/m/1.mp4' }) : json(FAIL)))
  await c.engine.runAll()
  assert.deepEqual([c.get('v').status, c.get('v').outputs.video.url, c.get('r').status], ['done', '/m/1.mp4', 'done'])
  await c.engine.runNode('r')
  assert.equal(c.count('/video'), 3) // the second run only tries its own redo
})

test('a node deleted while it waits for a slot is not paid for', async () => {
  let ready = false
  const c = make([{ id: 'a', type: 'video', params: { prompt: 'x' } }, { id: 'b', type: 'video', params: { prompt: 'y' } }], [],
    (p) => (p === '/video' ? json({ id: 'job1' }) : json(ready ? { status: 'completed', url: '/m/1.mp4' } : { status: 'in_progress' })))
  const run = c.engine.runAll()
  await until(() => c.get('b').statusText === 'slotWait' && c.get('a').job?.id)
  c.store.set((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== 'b') }))
  ready = true
  await run
  assert.equal(c.count('/video'), 1)
})

test('no video is requested when its request id cannot be saved', async () => {
  const c = make([{ id: 'v', type: 'video', params: { prompt: 'x' } }], [], () => json({ id: 'job1' }), { persist: async () => false })
  await c.engine.runAll()
  assert.deepEqual([c.count('/video'), c.get('v').status, c.get('v').error, c.get('v').job], [0, 'error', 'jobNotSaved', null])
})

test('the job being replaced is only dropped once the new one exists', async () => {
  let refuse = true
  const old = { rid: 'vrequest1', id: 'job1', sig: 'old' }
  const c = make([{ id: 'v', type: 'video', status: 'interrupted', job: old, params: { prompt: 'new' } }], [],
    (p) => (p === '/video' ? (refuse ? json({ error: 'down' }, 502) : json({ id: 'job2' })) : json({ status: 'in_progress' })))
  await c.engine.runAll()
  assert.deepEqual(c.get('v').job, old)
  refuse = false
  const run = c.engine.runAll()
  await until(() => c.get('v').job?.id === 'job2')
  assert.equal(c.get('v').job.prev, undefined)
  c.engine.stop()
  await run
})

test('a job the gateway has forgotten does not block the next run', async () => {
  const c = make([{ id: 'v', type: 'video', params: { prompt: 'x' } }], [], (p) => (p === '/video' ? json({ id: `job${c.count('/video')}` }) : p === '/video/job1' ? json({ error: 'not found' }, 404) : json({ status: 'completed', url: '/m/2.mp4' })))
  await c.engine.runAll()
  assert.deepEqual([c.get('v').status, c.get('v').job.gone], ['error', true])
  assert.equal(c.engine.costOf(['v'], true).videos, 1)
  await c.engine.runAll()
  assert.deepEqual([c.get('v').status, c.count('/video')], ['done', 2])
})

test('the question is asked again when the run has become more expensive', async () => {
  const c = make([{ id: 'v', type: 'video', status: 'running', job: { rid: 'vrequest1', id: 'job1' }, params: { prompt: 'x' } }], [], () => json({ status: 'completed', url: '/m/1.mp4' }))
  c.engine.askNode('v')
  assert.deepEqual([c.engine.confirm.get().cost.videos, c.engine.confirm.get().cost.replace], [0, 1])
  c.engine.recover()
  await until(() => c.get('v').status === 'done')
  c.engine.answer(true)
  assert.equal(c.engine.confirm.get().cost.videos, 1)
  assert.equal(c.count('/video'), 0)
})

test('queued nodes get their old status back, unless their inputs are newer', async () => {
  const notes = [{ id: 'l', type: 'llm', status: 'queued', was: 'error', ranAt: 1 }, { id: 'v', type: 'video', status: 'queued', was: 'done', ranAt: 5, outputs: { video: { type: 'video', url: '/m/1.mp4' } } }]
  const c = make(notes, [['l', 'text', 'v', 'prompt']], () => json({}))
  c.engine.recover()
  assert.deepEqual([c.get('l').status, c.get('v').status, c.get('v').was], ['error', 'done', undefined])
  const d = make([{ ...notes[0], was: 'done', ranAt: 9 }, notes[1]], [['l', 'text', 'v', 'prompt']], () => json({}))
  d.engine.recover()
  assert.equal(d.get('v').status, 'idle')
})

test('stopping while a question for a person is asked again keeps the question', async () => {
  const pending = { __pending: { type: 'meta', options: ['yes', 'no'], input: 'hi', raw: '?' } }
  const c = make([{ id: 'n', type: 'note', text: 'hi' }, { id: 'd', type: 'decision', status: 'manual', outputs: pending, params: { options: 'yes\nno' } }], [['n', 'text', 'd', 'input']], () => new Promise(() => {}))
  const run = c.engine.runNode('d')
  await until(() => c.count('/decide') === 1)
  c.engine.stop()
  await run
  assert.equal(c.get('d').status, 'manual')
  c.engine.resolveDecision('d', 0)
  assert.equal(c.get('d').status, 'done')
})

test('nothing above a reused result is run or counted', async () => {
  const c = make([...reviewNotes({}), { id: 'l', type: 'llm', params: { prompt: 'x' } }], [...VIDEO_REVIEW, ['r', 'report', 'l', 'prompt']], () => sse('ok'))
  c.engine.update('v', { status: 'error' })
  c.engine.update('r', { status: 'done', outputs: { report: { type: 'text', text: 'fine' } } })
  assert.equal(c.engine.costOf(['l'], false), null)
  await c.engine.runNode('l')
  assert.equal(c.get('l').status, 'done')
  assert.equal(c.count('/video'), 0)
})

test('a canvas from someone else cannot make the browser open other sites', () => {
  const own = '/api/infinite-canvas/media/a.png'
  const doc = T.normalizeDoc({ version: 2, edges: [], notes: [
    { id: 'a', type: 'input.image', params: { url: 'https://evil.example/x.png' } },
    { id: 'b', type: 'image', status: 'done', params: { prompt: 'see https://example.com' }, outputs: { image: { type: 'image', urls: [own, '//evil.example/x'] } } },
    { id: 'c', type: 'image', status: 'done', params: {}, outputs: { image: { type: 'image', urls: [own] } } },
  ] })
  assert.equal(doc.notes[0].params.url, '')
  assert.deepEqual([doc.notes[1].outputs, doc.notes[1].status, doc.notes[1].params.prompt], [{}, 'idle', 'see https://example.com'])
  assert.deepEqual(doc.notes[2].outputs.image.urls, [own])
})

test('a kept video is announced as a new one when a model feeding it runs again', () => {
  const job = { rid: 'vrequest1', id: 'job1', sig: 'x' }
  const c = make([{ id: 'i', type: 'image', params: { prompt: 'x' } }, { id: 'v', type: 'video', status: 'interrupted', job, params: { prompt: 'x' } }], [['i', 'image', 'v', 'frame']], () => json({}))
  const all = c.engine.costOf(['i', 'v'], true)
  assert.deepEqual([all.videos, all.remade, all.replace], [1, 1, 0])
  c.engine.update('i', { status: 'done' })
  const one = c.engine.costOf(['v'], false)
  assert.deepEqual([one.videos, one.remade, one.replace], [0, 0, 1])
})

test('every text key exists in both languages', () => {
  const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const at = (lang) => { const m = new RegExp(`\\n\\s+['"]?${lang}['"]?: \\{`).exec(src); let i = src.indexOf('{', m.index); const from = i; let depth = 0; let q = null; for (; i < src.length; i += 1) { const ch = src[i]; if (q) { if (ch === '\\\\') i += 1; else if (ch === q) q = null } else if (ch === "'" || ch === '"' || ch === '`') q = ch; else if (ch === '{') depth += 1; else if (ch === '}') { depth -= 1; if (!depth) break } } return Object.keys(new Function('return ' + src.slice(from, i + 1))()) }
  const [zh, en] = [at('zh'), at('en')].map((keys) => keys.sort())
  assert.deepEqual(zh, en)
  for (const [, key] of src.matchAll(/\bt\('([\w.]+)'\)/g)) assert.ok(zh.includes(key), key)
  for (const [, key] of src.matchAll(/\btf\(t, '([\w.]+)'/g)) assert.ok(zh.includes(key), key)
})
