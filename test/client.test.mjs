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

test('a downstream run adopts a waiting video while its request is the same, and asks for a new one when it is not', async () => {
  let n = 0
  const c = make([{ id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }, { id: 'r', type: 'review', params: { criteria: 'a|1' } }], VIDEO_REVIEW,
    (p) => (p === '/video' ? json({ id: `job${++n}` }) : p.startsWith('/video/') ? json(n === 2 || ready ? { status: 'completed', url: `/m/${p.slice(-1)}.mp4` } : { status: 'in_progress' }) : json(PASS)))
  let ready = false
  const run = c.engine.runNode('v')
  await until(() => c.get('v').job?.id)
  c.engine.stop()
  await run
  ready = true
  const before = c.store.get()
  assert.equal(c.engine.costOf(['r'], false), null)
  await c.engine.runNode('r')
  assert.deepEqual([c.get('r').status, n], ['done', 1])
  c.store.set(before)
  c.engine.setParams('v', { prompt: 'y' })
  const cost = c.engine.costOf(['r'], false)
  assert.deepEqual([cost.videos, cost.remade, cost.adopt], [1, 1, 0])
  await c.engine.runNode('r')
  assert.deepEqual([c.get('r').status, n, c.get('v').outputs.video.url], ['done', 2, '/m/2.mp4'])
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
    return json({ meta: { id: 'b1' }, rev: 'r', ok: true })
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
  inst.engine.update('n', { text: '4' })
  await tick(40)
  assert.deepEqual(saved, ['1', '2', '3'], 'saved as it was, so that it can be restored whole')
  assert.equal(calls.filter((c) => c.path.startsWith('/boards/')).at(-1).path, '/boards/b1/delete')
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
  // The job was started with another prompt. Once it has arrived, the node is out of date and a new video would be needed.
  const c = make([{ id: 'v', type: 'video', status: 'running', job: { rid: 'vrequest1', id: 'job1' }, params: { prompt: 'x' } }, { id: 'r', type: 'review', params: { criteria: 'a|1', autoRetry: true, maxRetries: 1 } }], VIDEO_REVIEW,
    () => json({ status: 'completed', url: '/m/1.mp4' }))
  c.engine.askNode('r')
  assert.deepEqual([c.engine.confirm.get().cost.videos, c.engine.confirm.get().cost.adopt], [0, 1])
  c.engine.recover()
  await until(() => c.get('v').status === 'done')
  c.engine.setParams('v', { prompt: 'y' })
  c.engine.answer(true)
  assert.equal(c.engine.confirm.get().cost.videos, 1)
  assert.equal(c.count('/video'), 0)
})

test('queued nodes get their old status back, and an older canvas knows which of them are out of date', () => {
  const edges = [{ id: 'e', from: 'l', fromPort: 'text', to: 'v', toPort: 'prompt' }]
  const notes = (l) => [{ id: 'l', type: 'llm', params: { prompt: 'x' }, outputs: { text: { type: 'text', text: 'hi' } }, ...l }, { id: 'v', type: 'video', status: 'queued', was: 'done', ranAt: 5, outputs: { video: { type: 'video', url: '/api/infinite-canvas/media/a.mp4' } } }]
  for (const [l, state] of [[{ status: 'queued', was: 'done', ranAt: 1 }, 'fresh'], [{ status: 'done', ranAt: 9 }, 'stale']]) {
    const c = make([], [], () => json({}))
    c.store.set(T.normalizeDoc({ version: 2, notes: notes(l), edges }))
    c.engine.recover()
    assert.deepEqual([c.get('l').status, c.get('v').status, c.get('v').was], ['done', 'done', undefined])
    assert.equal(T.standing(c.store.get()).get('v').state, state)
  }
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
  let refuse = false
  const c = make([...reviewNotes({}), { id: 'l', type: 'llm', params: { prompt: 'x' } }], [...VIDEO_REVIEW, ['r', 'report', 'l', 'prompt']],
    (p) => (p === '/video' ? (refuse ? json({ error: 'no credit' }, 502) : json({ id: 'job1' })) : p === '/video/job1' ? json({ status: 'completed', url: '/m/1.mp4' }) : p === '/review' ? json(PASS) : sse('ok')))
  await c.engine.runNode('r')
  refuse = true
  await c.engine.runNode('v') // another version was asked for and refused; the one that was reviewed is still there
  assert.equal(c.get('v').status, 'error')
  assert.equal(c.engine.costOf(['l'], false), null)
  await c.engine.runNode('l')
  assert.equal(c.get('l').status, 'done')
  assert.deepEqual([c.count('/video'), c.count('/review')], [2, 1])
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
  assert.deepEqual([all.videos, all.remade, all.adopt], [1, 1, 0])
  c.engine.update('i', { status: 'done' })
  c.engine.update('v', { job: { ...job, sig: T.standing(c.store.get()).get('v').key } })
  assert.equal(c.engine.costOf(['v'], false), null) // the same request: it is picked up, at no cost
})

// ---- running only what has changed

const MEDIA = '/api/infinite-canvas/media/'
/** Brief -> prompt -> video -> review on one side, slogans -> voice-over -> speech on the other. */
function studio(answers = {}) {
  let n = 0
  const c = make([
    { id: 'brief', type: 'note', text: 'coffee' }, { id: 'slogans', type: 'note', text: 'slow drip' },
    { id: 'l', type: 'llm', params: { model: 'm', prompt: 'write a prompt' } }, { id: 'v', type: 'video', params: { model: 'm' } },
    { id: 'r', type: 'review', params: { model: 'm', audioModel: 'm', criteria: 'a|1' } },
    { id: 'vo', type: 'llm', params: { model: 'm', prompt: 'write a line' } }, { id: 's', type: 'speech', params: { model: 'm' } },
  ], [['brief', 'text', 'l', 'prompt'], ['l', 'text', 'v', 'prompt'], ['v', 'video', 'r', 'video'], ['brief', 'text', 'r', 'brief'], ['slogans', 'text', 'vo', 'prompt'], ['vo', 'text', 's', 'text']],
  (p, body) => (p === '/text' ? sse(answers.text ? answers.text(body) : `re: ${body.prompt}`) : p === '/video' ? json({ id: `job${++n}` }) : p.startsWith('/video/') ? json({ status: 'completed', url: `${MEDIA}${p.slice(-1)}.mp4` })
    : p === '/review' ? json(answers.review ? answers.review(body) : PASS) : p === '/speech' ? json({ url: `${MEDIA}${body.input.length}.wav` }) : json({}, 500)))
  const states = () => Object.fromEntries([...T.standing(c.store.get())].filter(([, i]) => i.node.type !== 'note').map(([id, i]) => [id, i.state]))
  const sent = () => c.calls.map((x) => x.path).filter((p) => !p.startsWith('/video/'))
  return { ...c, states, sent, pending: () => T.summary(c.store.get()).pending }
}

test('running again with nothing changed sends nothing', async () => {
  const c = studio()
  assert.equal(c.pending(), 5)
  await c.engine.runChanged()
  assert.deepEqual(c.sent().sort(), ['/review', '/speech', '/text', '/text', '/video'])
  assert.deepEqual([c.pending(), c.engine.costOf(['l', 'v', 'r', 'vo', 's'], false)], [0, null])
  c.calls.length = 0
  await c.engine.runChanged()
  c.engine.askChanged()
  await tick(10)
  assert.equal(c.calls.length, 0)
  // Nor after the canvas has been saved and opened again.
  c.store.set(T.normalizeDoc(JSON.parse(JSON.stringify(c.store.get()))))
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
})

test('changing the slogans leaves the video side alone', async () => {
  const c = studio()
  await c.engine.runChanged()
  c.calls.length = 0
  c.engine.update('slogans', { text: 'even slower' })
  assert.deepEqual(c.states(), { l: 'fresh', v: 'fresh', r: 'fresh', vo: 'stale', s: 'maybe' })
  assert.equal(c.pending(), 1)
  c.engine.askChanged()
  assert.equal(c.engine.confirm.get(), null)
  await until(() => c.pending() === 0 && !c.engine.isRunning())
  assert.deepEqual(c.sent(), ['/text', '/speech'])
})

test('a run stops where the new answer is the same as the old one', async () => {
  const c = studio({ text: () => 'always the same' })
  await c.engine.runChanged()
  c.calls.length = 0
  c.engine.setParams('l', { prompt: 'write it differently' })
  assert.deepEqual([c.states().l, c.states().v, c.states().r], ['stale', 'maybe', 'maybe'])
  const cost = c.engine.costOf(['l', 'v', 'r', 'vo', 's'], false)
  assert.deepEqual([cost.videos, cost.maybe], [1, 1]) // it may cost a video, and says so
  await c.engine.runChanged()
  assert.deepEqual(c.sent(), ['/text'])
  assert.deepEqual([c.get('v').status, c.states().v, c.states().r], ['done', 'fresh', 'fresh'])
})

test('running up to a node brings everything above it up to date', async () => {
  const c = studio()
  await c.engine.runChanged()
  c.calls.length = 0
  c.engine.update('brief', { text: 'tea' })
  await c.engine.runNode('v')
  assert.deepEqual(c.sent(), ['/text', '/video'])
  assert.match(c.calls.find((x) => x.path === '/video').body.prompt, /tea/)
})

test('another result can be asked for without touching what is above it', async () => {
  const c = studio()
  await c.engine.runChanged()
  c.calls.length = 0
  c.engine.askAgain('v')
  assert.equal(c.engine.confirm.get().cost.videos, 1)
  c.engine.answer(true)
  await until(() => !c.engine.isRunning())
  assert.deepEqual(c.sent(), ['/video'])
  assert.deepEqual([c.states().v, c.states().r, c.pending()], ['fresh', 'stale', 1]) // the review has not seen this one
})

test('a change made while the node runs still shows as out of date afterwards', async () => {
  let release
  const c = make([{ id: 'i', type: 'image', params: { model: 'm', prompt: 'x' } }], [], () => new Promise((r) => { release = () => r(json({ images: ['/m/a.png'] })) }))
  const run = c.engine.runChanged()
  await until(() => release)
  c.engine.setParams('i', { prompt: 'y' })
  release()
  await run
  assert.deepEqual([c.get('i').status, T.standing(c.store.get()).get('i').state], ['done', 'stale'])
})

test('a video picked up after its prompt was edited is out of date', async () => {
  let ready = false
  const c = make([{ id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }], [], (p) => (p === '/video' ? json({ id: 'job1' }) : json(ready ? { status: 'completed', url: '/m/1.mp4' } : { status: 'in_progress' })))
  const run = c.engine.runChanged()
  await until(() => c.get('v').job?.id)
  c.engine.stop()
  await run
  ready = true
  c.engine.setParams('v', { prompt: 'y' })
  await c.engine.resumeJob('v')
  assert.deepEqual([c.get('v').status, T.standing(c.store.get()).get('v').state], ['done', 'stale'])
  c.engine.setParams('v', { prompt: 'x' })
  assert.equal(T.standing(c.store.get()).get('v').state, 'fresh')
})

test('a review that had its video redone is up to date, and so is the video', async () => {
  const c = studio({ review: (b) => (b.video.endsWith('1.mp4') ? FAIL : PASS) })
  c.engine.setParams('r', { autoRetry: true, maxRetries: 2 })
  await c.engine.runChanged()
  assert.equal(c.count('/video'), 2)
  assert.deepEqual([c.states().v, c.states().r, c.pending()], ['fresh', 'fresh', 0])
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
})

test('a failed review is only tried again once it may redo more than it did', async () => {
  const c = studio({ review: () => FAIL })
  await c.engine.runChanged()
  assert.equal(c.states().r, 'fresh')
  c.engine.setParams('r', { autoRetry: true, maxRetries: 1 })
  assert.equal(c.states().r, 'stale')
})

test('settings that change nothing in the request change nothing on the canvas', async () => {
  const c = studio()
  await c.engine.runChanged()
  c.engine.setParams('r', { useFeedback: true })
  c.engine.setParams('s', { rate: 300 }) // only the Mac's own voices take a speed
  c.engine.update('v', { x: 500, w: 300, color: 'blue' })
  assert.equal(c.pending(), 0)
})

test('another default model does not make finished results out of date', async () => {
  const models = { text: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }] }
  const c = make([{ id: 'l', type: 'llm', params: { prompt: 'x' } }], [], (p) => (p === '/models' ? json(models) : sse('ok')))
  await c.engine.runChanged()
  c.engine.rememberModel('text', 'b')
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
})

test('an older canvas opens as up to date, and edits are noticed from then on', async () => {
  const c = studio()
  await c.engine.runChanged()
  const old = JSON.parse(JSON.stringify(c.store.get()))
  for (const n of old.notes) delete n.key
  c.store.set(T.normalizeDoc(old))
  c.calls.length = 0
  await c.engine.runChanged()
  assert.deepEqual([c.calls.length, c.pending()], [0, 0])
  c.engine.update('brief', { text: 'tea' })
  assert.deepEqual([c.states().l, c.states().v, c.states().r, c.states().vo], ['stale', 'maybe', 'stale', 'fresh'])
})

test('a branch that is not taken costs nothing and becomes out of date when the decision changes', async () => {
  let pick = 0
  const c = make([{ id: 'n', type: 'note', text: 'hi' }, { id: 'd', type: 'decision', params: { model: 'm', options: 'yes\nno' } }, { id: 'a', type: 'image', params: { model: 'm', prompt: 'A' } }, { id: 'b', type: 'image', params: { model: 'm', prompt: 'B' } }],
    [['n', 'text', 'd', 'input'], ['d', 'o0', 'a', 'prompt'], ['d', 'o1', 'b', 'prompt']],
    (p, body) => (p === '/decide' ? json({ index: pick, choice: body.options[pick], reason: '' }) : json({ images: [`${MEDIA}x.png`] })))
  await c.engine.runChanged()
  assert.deepEqual([c.get('a').status, c.get('b').status, T.summary(c.store.get()).pending], ['done', 'skipped', 0])
  pick = 1
  c.engine.update('n', { text: 'changed' })
  await c.engine.runChanged()
  assert.deepEqual([c.get('a').status, c.get('b').status, c.count('/image'), T.summary(c.store.get()).pending], ['skipped', 'done', 2, 0])
})

test('run everything still runs everything', async () => {
  const c = studio()
  await c.engine.runChanged()
  c.calls.length = 0
  await c.engine.runAll()
  assert.deepEqual(c.sent().sort(), ['/review', '/speech', '/text', '/text', '/video'])
})

// ---- what the review of this change turned up

const videoOnly = (extra = {}) => { let n = 0; const o = { refuse: false, ready: true, ...extra }; return [o, (p, body) => (p === '/video' ? (o.refuse ? json({ error: 'no credit' }, 502) : json({ id: `job${++n}` })) : p.startsWith('/video/') ? json(o.ready ? { status: 'completed', url: `${o.at || '/m/'}${p.slice(10)}.mp4` } : { status: 'in_progress' }) : p === '/review' ? json(o.review ? o.review(body) : PASS) : p === '/text' ? sse('same') : json({ images: ['/m/a.png'] }))] }
const look = (c) => Object.fromEntries([...T.standing(c.store.get())].map(([id, i]) => [id, i.state]))
const pendingOf = (c) => T.summary(c.store.get()).pending

test('another version that is refused, stopped or discarded leaves the current one current', async () => {
  const [o, route] = videoOnly()
  const c = make(reviewNotes({}), VIDEO_REVIEW, route)
  await c.engine.runChanged()
  o.refuse = true
  await c.engine.runNode('v')
  assert.deepEqual([c.get('v').status, c.get('v').error, look(c), pendingOf(c)], ['error', 'no credit', { v: 'fresh', r: 'fresh' }, 0])
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
  c.engine.askAgain('r') // a second opinion on the same video, and nothing else
  await until(() => !c.engine.isRunning())
  assert.deepEqual(c.calls.map((x) => x.path), ['/review'])
  Object.assign(o, { refuse: false, ready: false })
  const run = c.engine.runNode('v')
  await until(() => c.get('v').job?.id)
  c.engine.stop()
  await run
  assert.equal(pendingOf(c), 1) // the video asked for can still be picked up
  c.engine.discardJob('v')
  assert.deepEqual([c.get('v').status, c.get('v').outputs.video.url, look(c), pendingOf(c)], ['done', '/m/1.mp4', { v: 'fresh', r: 'fresh' }, 0])
})

test('undoing an edit that could not be run needs no run', async () => {
  const [o, route] = videoOnly()
  const c = make(reviewNotes({}), VIDEO_REVIEW, route)
  await c.engine.runChanged()
  o.refuse = true
  c.engine.setParams('v', { prompt: 'y' })
  await c.engine.runChanged()
  assert.deepEqual([c.get('v').status, look(c).v], ['error', 'stale'])
  c.engine.setParams('v', { prompt: 'x' })
  assert.deepEqual([look(c), pendingOf(c)], [{ v: 'fresh', r: 'fresh' }, 0])
})

test('stopping a full rerun leaves the nodes that were still waiting as they were', async () => {
  const [o, route] = videoOnly()
  const c = make(['a', 'b', 'c'].map((id) => ({ id, type: 'video', params: { model: 'm', prompt: id } })), [], route)
  await c.engine.runAll()
  o.ready = false
  const run = c.engine.runAll()
  await until(() => c.get('a').job?.id)
  c.engine.stop()
  await run
  assert.deepEqual([c.get('a').status, c.get('b').status, c.get('c').status], ['interrupted', 'done', 'done'])
  assert.equal(c.engine.costOf(['a', 'b', 'c'], false), null)
})

for (const [name, accepts, both] of [['one that may redo it and one that may not', { a: [2], b: [1, 2] }, false], ['two that never agree', { a: [2, 4, 6], b: [1, 3, 5] }, true], ['two that always fail', { a: [], b: [] }, true]]) {
  test(`reviews of one video finish on the same version: ${name}`, async () => {
    const [, route] = videoOnly({ review: (b) => (accepts[b.criteria[0].text].includes(Number(/(\d+)\.mp4/.exec(b.video)[1])) ? PASS : FAIL) })
    const review = (id, auto) => ({ id, type: 'review', params: { model: 'm', audioModel: 'm', criteria: `${id}|1`, autoRetry: auto, maxRetries: 1 } })
    const c = make([{ id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }, review('a', true), review('b', both), { id: 'i', type: 'image', params: { model: 'm' } }],
      [['v', 'video', 'a', 'video'], ['v', 'video', 'b', 'video'], ['b', 'report', 'i', 'prompt']], route)
    const cost = c.engine.costOf(['a', 'b', 'i'], false)
    await c.engine.runChanged()
    assert.ok(c.count('/video') <= cost.videos + cost.redos)
    assert.equal(c.count('/image'), 1) // what follows waits for the last version
    assert.deepEqual(['a', 'b'].map((id) => c.get(id).outputs.__review.video.url), Array(2).fill(c.get('v').outputs.video.url))
    c.calls.length = 0
    await c.engine.runChanged()
    assert.deepEqual([pendingOf(c), c.calls.length], [0, 0])
  })
}

test('redos allowed during a run are left for the next one', async () => {
  const [, route] = videoOnly({ review: () => FAIL })
  const c = make(reviewNotes({}), VIDEO_REVIEW, (p, body) => { if (p === '/video') c.engine.setParams('r', { autoRetry: true, maxRetries: 5 }); return route(p, body) })
  await c.engine.runChanged()
  assert.deepEqual([c.count('/video'), look(c).r, c.engine.costOf(['r'], false).redos], [1, 'stale', 5])
})

test('a skipped decision hands on a skip from options added later', async () => {
  const c = make([{ id: 'n', type: 'note', text: 'hi' }, { id: 'd1', type: 'decision', params: { model: 'm', options: 'yes\nno' } }, { id: 'd2', type: 'decision', params: { model: 'm', options: 'a\nb' } }, { id: 'v', type: 'video', params: { model: 'm', prompt: 'own' } }],
    [['n', 'text', 'd1', 'input'], ['d1', 'o1', 'd2', 'input']], (p) => (p === '/decide' ? json({ index: 0, reason: '' }) : json({}, 500)))
  await c.engine.runNode('d2')
  c.engine.setParams('d2', { options: 'a\nb\nc' })
  c.store.set((d) => ({ ...d, edges: [...d.edges, { id: 'new', from: 'd2', fromPort: 'o2', to: 'v', toPort: 'prompt' }] }))
  assert.equal(c.engine.costOf(['v'], false), null)
  await c.engine.runChanged()
  assert.deepEqual([c.get('v').status, c.count('/video')], ['skipped', 0])
})

test('nothing below an open question counts as up to date', async () => {
  let clear = true
  const c = make([{ id: 'n', type: 'note', text: 'hi' }, { id: 'd', type: 'decision', params: { model: 'm', options: 'yes\nno' } }, { id: 'm', type: 'note', text: 'more' }, { id: 'p', type: 'template', params: { template: '{{a}}{{b}}!' } }], [['n', 'text', 'd', 'input'], ['d', 'o0', 'p', 'a'], ['m', 'text', 'p', 'b']],
    () => (clear ? json({ index: 1, reason: 'why' }) : json({ error: 'x', code: 'unparseable', raw: '?' }, 422)))
  await c.engine.runChanged()
  clear = false
  c.engine.update('n', { text: 'changed' })
  await c.engine.runChanged()
  assert.deepEqual([c.get('d').status, look(c).d, look(c).p], ['manual', 'waiting', 'maybe'])
})

test('a decision by hand counts for the settings it was made under', async () => {
  const c = make([...reviewNotes({ model: 'm', audioModel: 'm' }), { id: 'l', type: 'llm', params: { model: 'm', prompt: 'x' } }], [...VIDEO_REVIEW, ['r', 'report', 'l', 'prompt']],
    (p) => (p === '/video' ? json({ id: `job${c.count('/video')}` }) : p.startsWith('/video/') ? json({ status: 'completed', url: `/m/${p.slice(7)}.mp4` }) : p === '/text' ? sse('ok') : manual()))
  await c.engine.runChanged()
  c.engine.setParams('r', { passScore: 50 })
  c.engine.resolveReview('r', true)
  assert.equal(look(c).r, 'fresh')
  await c.engine.runChanged()
  assert.deepEqual([c.count('/review'), c.get('l').status, c.get('r').outputs.__review.byHand], [1, 'done', true])
  // Not for a video the person has not seen.
  await c.engine.runNode('r')
  await c.engine.runNode('v')
  c.engine.resolveReview('r', true)
  assert.equal(c.get('r').status, 'manual')
})

test('copying a canvas during a run keeps its finished results', async () => {
  const [o, route] = videoOnly({ at: MEDIA })
  const c = make([{ id: 'l', type: 'llm', params: { model: 'm', prompt: 'x' } }, { id: 'v', type: 'video', params: { model: 'm' } }], [['l', 'text', 'v', 'prompt']], route)
  await c.engine.runChanged()
  o.ready = false
  const run = c.engine.runAll()
  const copy = T.normalizeDoc(JSON.parse(JSON.stringify(T.withoutRuns(c.store.get()))))
  c.engine.stop()
  await run
  assert.deepEqual(copy.notes.map((n) => [n.id, n.status, T.standing(copy).get(n.id).state]), [['l', 'done', 'fresh'], ['v', 'done', 'fresh']])
})

test('a video without a chosen model is still current when it is picked up later', async () => {
  let answer
  const c = make([{ id: 'v', type: 'video', params: { prompt: 'x' } }], [], (p) => (p === '/video' ? new Promise((r) => { answer = r }) : p.startsWith('/video-request/') ? json({ id: 'job1' }) : json({ status: 'completed', url: '/m/1.mp4' })))
  const run = c.engine.runChanged()
  await until(() => answer)
  c.engine.stop()
  await run
  await c.engine.resumeJob('v')
  assert.deepEqual([c.get('v').status, look(c).v], ['done', 'fresh'])
})

test('older canvases: what the saved file shows to be outdated opens as outdated', () => {
  const url = (n) => ({ type: 'video', url: `/api/infinite-canvas/media/${n}.mp4` })
  const text = (ranAt) => ({ id: 'l', type: 'llm', status: 'done', ranAt, outputs: { text: { type: 'text', text: 'hi' } } })
  const open = (notes, edges) => { const d = T.normalizeDoc({ version: 2, notes, edges: edges.map(([from, fromPort, to, toPort], i) => ({ id: `e${i}`, from, fromPort, to, toPort })) }); return Object.fromEntries([...T.standing(d)].map(([id, i]) => [id, i.state])) }
  const v = { id: 'v', type: 'video', status: 'done', ranAt: 5, outputs: { video: url(2) } }
  assert.equal(open([text(1), v], [['l', 'text', 'v', 'prompt']]).v, 'fresh')
  assert.equal(open([text(9), v], [['l', 'text', 'v', 'prompt']]).v, 'stale')
  const r = (n) => ({ id: 'r', type: 'review', status: 'done', params: { criteria: 'a' }, outputs: { pass: url(n), __review: { type: 'meta', pass: true, video: url(n) } }, ranAt: 9 })
  assert.deepEqual([open([v, r(1)], VIDEO_REVIEW).r, open([v, r(2)], VIDEO_REVIEW).r], ['stale', 'fresh'])
})

test('odd values in a hand-written file do not keep a canvas from opening', () => {
  const doc = T.normalizeDoc({ version: 2, notes: [{ id: 'n', type: 'note', text: 5 }, { id: 'l', type: 'llm' }, { id: 'x', type: 'from.the.future' }, { id: 'k', type: 'rerank', status: 'done', outputs: { ranked: { type: 'list', items: [null, { text: 7 }] } } }, { id: 't', type: 'template' }],
    edges: [{ id: 'a', from: 'n', fromPort: 'text', to: 'l', toPort: 'prompt' }, { id: 'b', from: 'gone', fromPort: 'text', to: 'l', toPort: 'prompt' }, { id: 'c', from: 'k', fromPort: 'ranked', to: 't', toPort: 'a' }] })
  assert.equal(doc.notes.length, 5)
  assert.ok(T.summary(doc))
})

test('a loop in a damaged file is reported and nothing is sent', async () => {
  const [, route] = videoOnly()
  const c = make([{ id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }, { id: 'a', type: 'template', params: {} }, { id: 'b', type: 'template', params: {} }], [['a', 'text', 'b', 'a'], ['b', 'text', 'a', 'a']], route)
  await c.engine.runChanged()
  await tick(20)
  assert.deepEqual([c.calls.length, c.get('v').status], [0, 'idle'])
})

const relink = (c, to, port, from, fromPort) => c.store.set((d) => ({ ...d, edges: [...d.edges.filter((e) => !(e.to === to && e.toPort === port)), ...(from ? [{ id: `x${to}${from}`, from, fromPort, to, toPort: port }] : [])] }))
const reviewOf = (id, p) => ({ id, type: 'review', params: { model: 'm', audioModel: 'm', criteria: `${id}|1`, ...p } })
const aVideo = (id) => ({ id, type: 'video', params: { model: 'm', prompt: id } })

test('moving a review to another video during a run ends the run', async () => {
  let judge
  const c = make([aVideo('v'), aVideo('w'), reviewOf('a', { autoRetry: true, maxRetries: 1 }), reviewOf('b')], [['v', 'video', 'a', 'video'], ['v', 'video', 'b', 'video']], videoOnly({})[1])
  const plain = globalThis.fetch
  globalThis.fetch = async (url, opts) => {
    const answer = await plain(url, opts)
    if (!String(url).endsWith('/review') || judge === null || JSON.parse(opts.body).criteria[0].text !== 'a') return answer
    return new Promise((resolve) => { judge = () => { judge = null; resolve(json(FAIL)) } })
  }
  const run = c.engine.runChanged()
  await until(() => judge && c.get('b').status === 'done' && c.get('w').status === 'done')
  relink(c, 'b', 'video', 'w', 'video')
  judge()
  let ended = false
  run.then(() => { ended = true })
  for (let i = 0; i < 100 && !ended; i += 1) await tick(5)
  c.engine.stop() // without the fix it would go on for ever
  await run
  assert.ok(ended)
  assert.ok(c.count('/review') <= 4, `${c.count('/review')} reviews`)
  await c.engine.runChanged()
  assert.deepEqual([pendingOf(c), c.get('b').outputs.__review.video.url], [0, c.get('w').outputs.video.url])
})

test('a review below an open question waits, also when it shares its video', async () => {
  let clear = true
  const [, route] = videoOnly({ review: (b) => (b.criteria[0].text === 'a' && !/1\.mp4/.test(b.video) ? FAIL : PASS) })
  const c = make([{ id: 'n', type: 'note', text: 'hi' }, { id: 'd', type: 'decision', params: { model: 'm', options: 'yes\nno' } }, aVideo('v'), reviewOf('a', { autoRetry: true, maxRetries: 1 }), reviewOf('b', { autoRetry: true, maxRetries: 2 })],
    [['n', 'text', 'd', 'input'], ['d', 'reason', 'b', 'brief'], ['v', 'video', 'a', 'video'], ['v', 'video', 'b', 'video']],
    (p, body) => (p === '/decide' ? (clear ? json({ index: 0, reason: 'why' }) : json({ error: 'x', code: 'unparseable', raw: '?' }, 422)) : route(p, body)))
  await c.engine.runChanged()
  clear = false
  c.engine.update('n', { text: 'changed' })
  c.engine.setParams('v', { prompt: 'other' })
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.get('d').status, 'manual')
  assert.ok(c.calls.filter((x) => x.path === '/review').every((x) => x.body.criteria[0].text === 'a'))
})

test('a video linked to a review during a run is not redone until that has been asked about', async () => {
  const [, route] = videoOnly({ review: () => FAIL })
  const c = make([aVideo('v'), { id: 'l', type: 'llm', params: { model: 'm', prompt: 'x' } }, reviewOf('r', { autoRetry: true, maxRetries: 5 })], [['l', 'text', 'r', 'brief']],
    (p, body) => { if (p === '/text') relink(c, 'r', 'video', 'v', 'video'); return route(p, body) })
  await c.engine.runNode('v')
  await c.engine.runChanged()
  assert.equal(c.count('/video'), 1)
  const cost = c.engine.costOf(['r'], false)
  assert.equal(cost.redos, 5)
  await c.engine.runChanged()
  assert.equal(c.count('/video'), 6)
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
})

test('a review that feeds itself does not keep other videos from settling', async () => {
  const [, route] = videoOnly({ review: (b) => (b.criteria[0].text === 'p' && /1\.mp4|2\.mp4/.test(b.video) ? FAIL : PASS) })
  const c = make([aVideo('x'), reviewOf('p', { autoRetry: true, maxRetries: 2 }), reviewOf('q'), aVideo('v'), reviewOf('r1', { autoRetry: true, maxRetries: 1 }), reviewOf('r2')],
    [['x', 'video', 'p', 'video'], ['x', 'video', 'q', 'video'], ['v', 'video', 'r1', 'video'], ['v', 'video', 'r2', 'video'], ['r1', 'report', 'r2', 'brief']], route)
  await c.engine.runChanged()
  assert.equal(c.get('q').outputs.__review.video.url, c.get('x').outputs.video.url)
  assert.equal(pendingOf(c), 0)
})

test('a kept job counts as a new video when a redo may change its prompt', async () => {
  const [o, route] = videoOnly()
  const c = make([aVideo('v'), reviewOf('r', { autoRetry: true, maxRetries: 1 }), { id: 'c', type: 'condition', params: { op: 'not_empty' } }, { id: 'f', type: 'frame', params: { at: 'last' } }, { id: 'w', type: 'video', params: { model: 'm', prompt: 'w' } }],
    [['v', 'video', 'r', 'video'], ['v', 'video', 'c', 'value'], ['c', 'true', 'f', 'video'], ['f', 'image', 'w', 'frame']], (p, body) => (p === '/frame' ? json({ url: body.video.replace('.mp4', '.png') }) : route(p, body)))
  await c.engine.runNode('f')
  o.ready = false
  const run = c.engine.runNode('w')
  await until(() => c.get('w').job?.id)
  c.engine.stop()
  await run
  Object.assign(o, { ready: true, review: () => FAIL })
  const cost = c.engine.costOf(['v', 'r', 'c', 'f', 'w'], false)
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.count('/video'), 2)
  assert.ok(c.count('/video') <= cost.videos + cost.redos, JSON.stringify(cost))
})

test('a job kept from another prompt neither replaces nor spoils the current video', async () => {
  const [o, route] = videoOnly()
  const c = make([aVideo('v')], [], route)
  await c.engine.runChanged()
  o.ready = false
  c.engine.setParams('v', { prompt: 'y' })
  const run = c.engine.runChanged()
  await until(() => c.get('v').job?.id === 'job2')
  c.engine.stop()
  await run
  o.ready = true
  c.engine.setParams('v', { prompt: 'v' })
  assert.deepEqual([look(c).v, pendingOf(c)], ['fresh', 0])
  c.engine.recover()
  await tick(20)
  assert.deepEqual([c.get('v').outputs.video.url, c.get('v').job.id], ['/m/1.mp4', 'job2'])
  c.engine.setParams('v', { prompt: 'y' })
  await c.engine.runChanged()
  assert.deepEqual([c.get('v').outputs.video.url, c.count('/video')], ['/m/2.mp4', 2])
})

test('a refused redo is not taken for one that is on its way because of an older kept job', async () => {
  const [o, route] = videoOnly()
  const c = make([aVideo('v'), reviewOf('r', { autoRetry: true, maxRetries: 2 })], [['v', 'video', 'r', 'video']], route)
  await c.engine.runNode('v')
  o.ready = false
  c.engine.setParams('v', { prompt: 'y' })
  const run = c.engine.runNode('v')
  await until(() => c.get('v').job?.id)
  c.engine.stop()
  await run
  c.engine.setParams('v', { prompt: 'v' })
  Object.assign(o, { refuse: true, review: () => FAIL })
  await c.engine.runChanged()
  assert.deepEqual([look(c), pendingOf(c), c.get('r').status, c.get('v').job.id], [{ v: 'fresh', r: 'fresh' }, 0, 'done', 'job2'])
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
})

const keptJob = async (o, c, prompt = 'y') => { // ask for a video with another prompt and stop waiting for it
  o.ready = false
  c.engine.setParams('v', { prompt })
  const run = c.engine.runNode('v')
  await until(() => c.get('v').job?.id)
  c.engine.stop()
  await run
  o.ready = true
}
const reopen = (c, route) => { const file = JSON.parse(JSON.stringify(c.store.get())); const d = make([], [], route); d.store.set(T.normalizeDoc(file)); return d }

test('a redo that gives up an older kept job says so beforehand', async () => {
  const [o, route] = videoOnly({ review: () => FAIL })
  const c = make([aVideo('v'), reviewOf('a', { autoRetry: true, maxRetries: 1 }), reviewOf('b', { autoRetry: true, maxRetries: 1 })], [['v', 'video', 'a', 'video'], ['v', 'video', 'b', 'video']], route)
  await c.engine.runNode('v')
  await keptJob(o, c)
  c.engine.setParams('v', { prompt: 'v' })
  const cost = c.engine.costOf(['v', 'a', 'b'], false)
  assert.deepEqual([cost.videos, cost.remade, cost.redos, cost.adopt], [0, 1, 2, 0])
})

test('a redo the gateway has forgotten is not waited for', async () => {
  const [, route] = videoOnly({ review: () => FAIL })
  const c = make([aVideo('v'), reviewOf('r', { autoRetry: true, maxRetries: 1 })], [['v', 'video', 'r', 'video']], (p, body) => (p === '/video/job2' ? json({ error: 'not found' }, 404) : route(p, body)))
  for (let i = 0; i < 3; i += 1) await c.engine.runChanged()
  assert.deepEqual([c.get('r').status, c.get('v').outputs.video.url, pendingOf(c)], ['done', '/m/1.mp4', 0])
  c.calls.length = 0
  await c.engine.runChanged()
  assert.equal(c.calls.length, 0)
})

test('reopening fetches the video that was being waited for, not one that was set aside', async () => {
  const [o, route] = videoOnly({ at: MEDIA })
  const c = make([aVideo('v')], [], route)
  await c.engine.runNode('v')
  await keptJob(o, c)
  c.engine.setParams('v', { prompt: 'z' })
  let d = reopen(c, route)
  d.engine.recover()
  await tick(30)
  assert.deepEqual([d.get('v').outputs.video.url, d.get('v').job.id], [`${MEDIA}1.mp4`, 'job2'])
  // The page closed while the video was being made, with the prompt edited since.
  c.engine.setParams('v', { prompt: 'y' })
  c.engine.update('v', { status: 'running' })
  c.engine.setParams('v', { prompt: 'z' })
  d = reopen(c, route)
  d.engine.recover()
  await until(() => !d.get('v').job)
  assert.equal(d.get('v').outputs.video.url, `${MEDIA}2.mp4`)
})

test('a refused redo leaves a video without a chosen model current', async () => {
  const [o, route] = videoOnly({ at: MEDIA, review: () => FAIL })
  const c = make([{ id: 'v', type: 'video', status: 'done', params: { prompt: 'x' }, outputs: { video: { type: 'video', url: `${MEDIA}0.mp4` } } }, reviewOf('r', { autoRetry: true, maxRetries: 1 })], [['v', 'video', 'r', 'video']], route)
  c.store.set((d) => T.normalizeDoc(d))
  o.refuse = true
  await c.engine.runChanged()
  assert.deepEqual([look(c).v, pendingOf(c)], ['fresh', 0])
})

test('a branch is not picked by hand for a question that has lost its text', async () => {
  const c = make([{ id: 'n', type: 'note', text: 'hi' }, { id: 'd', type: 'decision', params: { model: 'm', options: 'yes\nno' } }], [['n', 'text', 'd', 'input']], () => json({ error: 'x', code: 'unparseable', raw: '?' }, 422))
  await c.engine.runChanged()
  c.engine.update('n', { text: '' })
  c.engine.resolveDecision('d', 0)
  assert.equal(c.get('d').status, 'manual')
  c.engine.update('n', { text: 'hello' })
  c.engine.resolveDecision('d', 0)
  assert.deepEqual([c.get('d').status, c.get('d').outputs.o0.text], ['done', 'hello'])
})

test('discarding the job of a skipped video leaves it skipped', () => {
  const c = make([{ ...aVideo('v'), status: 'skipped', job: { rid: 'vrequest1', id: 'job1' }, outputs: { video: { type: 'skip' } } }], [], () => json({}))
  assert.equal(T.withoutRuns(c.store.get()).notes[0].status, 'skipped')
  c.engine.discardJob('v')
  assert.equal(c.get('v').status, 'skipped')
})

test('random canvases: no more videos than announced, and an unchanged second run sends nothing', async () => {
  let seed = 7
  const rnd = (n) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n }
  for (let round = 0; round < 120; round += 1) {
    const notes = [{ id: 'n0', type: 'note', text: 'hi' }, { id: 'n1', type: 'note', text: 'there' }]
    const edges = []
    const size = 3 + rnd(7)
    // A review whose brief depends on the very video it may have redone feeds itself; that is asked about on every run.
    const above = (id, seen = new Set([id])) => { for (const [from, , to] of edges) if (to === id && !seen.has(from)) { seen.add(from); above(from, seen) } return seen }
    for (let i = 2; i < size + 2; i += 1) {
      const type = ['llm', 'image', 'video', 'video', 'review', 'review', 'template', 'condition', 'decision'][rnd(9)]
      const id = `n${i}`
      const params = { model: 'm', audioModel: 'm', prompt: `p${i}`, criteria: `c${i}|1`, autoRetry: rnd(2) === 1, maxRetries: 1 + rnd(3), options: 'a\nb', op: 'not_empty' }
      const from = (types) => { const ok = notes.filter((n) => types.includes(n.type)); return ok.length ? ok[rnd(ok.length)] : null }
      const out = { note: 'text', llm: 'text', template: 'text', review: 'report', decision: ['o0', 'o1'][rnd(2)] }
      const text = from(Object.keys(out))
      if (type === 'review') { const v = from(['video']); if (!v) continue; edges.push([v.id, 'video', id, 'video']); if (rnd(2) && !above(text.id).has(v.id)) edges.push([text.id, out[text.type], id, 'brief']) }
      else edges.push([text.id, out[text.type], id, { template: 'a', condition: 'value', decision: 'input' }[type] || 'prompt'])
      notes.push({ id, type, params })
    }
    let n = 0
    const c = make(notes, edges, (p, body) => (p === '/video' ? json({ id: `job${++n}` }) : p.startsWith('/video/') ? json({ status: 'completed', url: `/m/${p.slice(10)}.mp4` })
      : p === '/review' ? json(rnd(3) ? FAIL : PASS) : p === '/text' ? sse(`t${rnd(3)}`) : p === '/decide' ? json({ index: rnd(2), reason: '' }) : json({ images: [`/m/${rnd(3)}.png`] })))
    const all = c.store.get().notes.filter((x) => x.type !== 'note').map((x) => x.id)
    for (const edit of [null, 'n0', 'n1']) {
      if (edit) c.engine.update(edit, { text: `changed ${round}` })
      const cost = c.engine.costOf(all, false)
      n = 0
      c.calls.length = 0
      await c.engine.runChanged()
      assert.ok(c.count('/video') <= (cost ? cost.videos + cost.redos : 0), `round ${round}: ${c.count('/video')} videos, ${JSON.stringify(cost)} announced`)
      assert.ok(c.store.get().notes.every((x) => !['queued', 'running'].includes(x.status)))
      c.calls.length = 0
      await c.engine.runChanged()
      assert.deepEqual(c.calls.map((x) => x.path), [], `round ${round}`)
      // What is left can only be a node with nothing to work on, such as a decision without any text.
      const left = c.store.get().notes.filter((x) => T.outline(c.store.get(), all, false).get(x.id) === 'run')
      assert.ok(left.every((x) => x.status === 'error'), `round ${round}`)
    }
  }
})

// ------------------------------------------------------------ undo, copies

const VIDEO_JOB = (o = {}) => (p) => (p === '/video' ? json({ id: 'job1' }) : p.startsWith('/video/') ? (o.ready === false ? json({ status: 'in_progress' }) : json({ status: 'completed', url: `${MEDIA}1.mp4` })) : json({ images: [`${MEDIA}a.png`] }))
const drop = (c, ...ids) => c.engine.history.edit((d) => ({ ...d, notes: d.notes.filter((n) => !ids.includes(n.id)), edges: d.edges.filter((e) => !ids.includes(e.from) && !ids.includes(e.to)) }))
const wait = (ms) => { const now = Date.now; const at = now() + ms; Date.now = () => at; return () => { Date.now = now } }

test('undoing a deletion brings back the node, its result and its links in their old order', async () => {
  const c = make([{ id: 'a', type: 'note', text: 'A' }, { id: 'b', type: 'note', text: 'B' }, { id: 'i', type: 'image', params: { model: 'm' } }, { id: 'l', type: 'llm', params: { model: 'm', prompt: 'x' } }],
    [['a', 'text', 'i', 'prompt'], ['b', 'text', 'i', 'prompt'], ['i', 'image', 'l', 'image']], (p) => (p === '/text' ? sse('t') : json({ images: [`${MEDIA}a.png`] })))
  await c.engine.runAll()
  const before = c.store.get()
  drop(c, 'a')
  assert.notEqual(T.summary(c.store.get()).pending, 0)
  drop(c, 'i')
  assert.deepEqual([c.engine.undo().ids, c.engine.undo().ids, c.engine.undo()], [['i'], ['a'], null])
  assert.deepEqual(c.store.get(), before)
  const sent = c.calls.length
  await c.engine.runChanged()
  assert.equal(c.calls.length, sent)
  c.engine.redo(); c.engine.redo()
  assert.deepEqual(c.store.get().notes.map((n) => n.id), ['b', 'l'])
  assert.equal(c.engine.redo(), null)
})

test('undo leaves results, jobs, the view and filled-in models alone', async () => {
  const c = make([{ id: 'n', type: 'note', text: 'one' }, { id: 'i', type: 'image', params: {} }], [['n', 'text', 'i', 'prompt']], VIDEO_JOB())
  c.engine.edit('n', { text: 'two' })
  c.engine.edit('i', { x: 50 })
  await c.engine.runAll()
  c.store.set((d) => ({ ...d, view: { x: 9, y: 9, scale: 2 } }))
  const made = c.get('i')
  c.engine.undo()
  assert.deepEqual(c.get('i'), { ...made, x: 0 })
  assert.equal(pendingOf(c), 0)
  c.engine.undo()
  assert.equal(c.get('n').text, 'one')
  assert.deepEqual([c.get('i').outputs, c.get('i').params.model, c.store.get().view.scale], [made.outputs, made.params.model, 2])
  assert.equal(look(c).i, 'stale')
  c.engine.redo()
  assert.equal(look(c).i, 'fresh')
})

test('typing and dragging are one step each, and steps are limited to 100', () => {
  const c = make([{ id: 'n', type: 'note', text: '' }, { id: 'm', type: 'note', text: '' }], [], () => json({}))
  const type = (id, text) => c.engine.edit(id, { text }, `${id}:text`)
  type('n', 'a'); type('n', 'ab'); type('m', 'x'); type('n', 'abc')
  assert.equal(c.engine.history.can().undo, 3)
  let back = wait(5000)
  type('n', 'abcd')
  assert.equal(c.engine.history.can().undo, 4)
  type('n', 'abc') // typed and taken back: nothing left to undo
  assert.equal(c.engine.history.can().undo, 3)
  const drag = {}
  c.engine.edit('n', { x: 5 }, drag)
  back(); back = wait(60000)
  c.engine.edit('n', { x: 9 }, drag)
  back()
  assert.equal(c.engine.history.can().undo, 4)
  c.engine.undo()
  assert.equal(c.get('n').x, 0)
  c.engine.edit('n', { x: 0 })
  assert.equal(c.engine.history.can().redo, 1, 'an edit that changes nothing is no step')
  for (let i = 1; i <= 150; i += 1) c.engine.edit('n', { x: i })
  let n = 0
  while (c.engine.undo()) n += 1
  assert.deepEqual([n, c.get('n').x], [100, 50])
})

test('a field only undoes its own node', () => {
  const c = make([{ id: 'n', type: 'note', text: 'a' }, { id: 'i', type: 'image', params: { prompt: 'p' } }], [], () => json({}))
  c.engine.edit('n', { x: 5 })
  c.engine.setParams('i', { prompt: 'q' })
  assert.equal(c.engine.undo('n'), null)
  assert.ok(c.engine.undo('i'))
  assert.equal(c.get('i').params.prompt, 'p')
  assert.equal(c.engine.undo('n'), null, 'moving a node is not typing')
  assert.ok(c.engine.undo())
  assert.equal(c.engine.redo('i'), null)
})

test('undoing a choice of model leads back to the one that was shown, even if that was only the default', async () => {
  const c = make([{ id: 'i', type: 'image', params: { prompt: 'p' } }], [], VIDEO_JOB())
  const shown = c.engine.defaultModel('image')
  c.engine.setParams('i', { model: 'other' }); c.engine.rememberModel('image', 'other')
  try {
    c.engine.undo()
    assert.equal(c.get('i').params.model, shown)
  } finally { c.engine.rememberModel('image', undefined) }
})

test('a result that arrives for a deleted node is there when the deletion is undone', async () => {
  let send
  const c = make([{ id: 'i', type: 'image', params: { model: 'm', prompt: 'x' } }, { id: 'j', type: 'image', params: { model: 'm', prompt: 'y' } }], [['i', 'image', 'j', 'ref']],
    () => new Promise((r) => { send = () => r(json({ images: [`${MEDIA}a.png`] })) }))
  const run = c.engine.runAll()
  await until(() => send)
  drop(c, 'i', 'j')
  send()
  await run
  c.engine.undo()
  assert.deepEqual([c.get('i').status, c.get('i').outputs.image.urls, look(c).i], ['done', [`${MEDIA}a.png`], 'fresh'])
  assert.equal(c.get('j').status, 'idle', 'its turn came while it was gone')
  assert.equal(c.engine.history.away.size, 0)
})

test('a video asked for before its node was deleted is picked up again after undo', async () => {
  const o = { ready: false }
  const c = make([{ id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }], [], VIDEO_JOB(o))
  const run = c.engine.runAll()
  await until(() => c.count('/video/job1') > 1)
  drop(c, 'v')
  await run
  assert.equal(c.store.get().notes.length, 0)
  o.ready = true
  c.engine.undo()
  await until(() => c.get('v').status === 'done', 'the video')
  assert.deepEqual([c.count('/video'), c.get('v').outputs.video.url, c.get('v').job, c.get('v').resume, look(c).v], [1, `${MEDIA}1.mp4`, null, undefined, 'fresh'])
})

test('redo brings back a pasted node with what it has made since', async () => {
  const c = make([{ id: 'i', type: 'image', params: { model: 'm', prompt: 'x' } }], [], VIDEO_JOB())
  const { notes } = T.readNodes(T.copyNodes(c.store.get(), ['i']))
  c.engine.history.edit((d) => ({ ...d, notes: [...d.notes, ...notes] }))
  await c.engine.runAll()
  const made = c.get(notes[0].id)
  assert.equal(made.status, 'done')
  c.engine.undo()
  assert.equal(c.store.get().notes.length, 1)
  c.engine.redo()
  assert.deepEqual(c.get(notes[0].id), made)
})

test('a video whose deletion is undone is fetched, also while a run goes on or right after it was asked for', async () => {
  const o = { ready: false }
  const c = make([{ id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }, { id: 'w', type: 'video', params: { model: 'm', prompt: 'y' } }], [], VIDEO_JOB(o))
  const run = c.engine.runAll()
  await until(() => c.count('/video/job1') > 1)
  drop(c, 'v')
  await until(() => c.engine.history.away.get('v').resume)
  c.engine.undo()
  assert.ok(c.engine.isRunning())
  o.ready = true
  await run
  await until(() => c.get('v').status === 'done', 'the video')
  assert.deepEqual([c.get('w').status, c.count('/video')], ['done', 2])

  let send
  const e = make([{ id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }], [], (p) => (p === '/video' ? new Promise((r) => { send = () => r(json({ id: 'job7' })) }) : json({ status: 'completed', url: `${MEDIA}7.mp4` })))
  const first = T.POLL.first
  T.POLL.first = 40
  try {
    const ran = e.engine.runAll()
    await until(() => send)
    drop(e, 'v')
    send()
    await until(() => e.engine.history.away.get('v').job.id)
    await tick(5)
    e.engine.undo()
    await ran
    await until(() => e.get('v').status === 'done', 'the video asked for just before')
    assert.equal(e.count('/video'), 1)
  } finally { T.POLL.first = first }
})

test('a recording finished after its node was deleted is there when that is undone', () => {
  const c = make([{ id: 'a', type: 'input.audio', params: { url: `${MEDIA}old.webm` } }], [], () => json({}))
  drop(c, 'a')
  c.engine.setParams('a', { url: `${MEDIA}new.webm`, name: 'new' })
  c.engine.undo()
  assert.equal(c.get('a').params.url, `${MEDIA}new.webm`)
})

test('text composed with an input method is one step, apart from what was typed long before', () => {
  const c = make([{ id: 'n', type: 'note', text: '' }], [], () => json({}))
  const { history } = c.engine
  const type = (text) => c.engine.edit('n', { text }, 'n:text')
  type('a')
  let back = wait(3000)
  history.compose(true); type('an'); back(); back = wait(9000); type('ani'); back(); back = wait(20000); type('a你'); history.compose(false); type('a你')
  back()
  assert.equal(history.can().undo, 2)
  c.engine.undo()
  assert.equal(c.get('n').text, 'a')
  c.engine.redo()
  back = wait(60000); type('a你b'); back()
  assert.equal(history.can().undo, 3)
})

test('a gesture that comes to nothing keeps what could be redone, and a real one does not', () => {
  const c = make([{ id: 'n', type: 'note', text: '' }, { id: 'l', type: 'llm', params: {} }], [['n', 'text', 'l', 'prompt']], () => json({}))
  const { history } = c.engine
  history.edit((d) => ({ ...d, notes: [...d.notes, { id: 'p', type: 'note', text: 'pasted', x: 0, y: 0, w: 1, h: 1, outputs: {} }] }))
  c.engine.undo()
  const link = {}
  history.edit((d) => ({ ...d, edges: [] }), link)
  history.cancel(link)
  assert.deepEqual([history.can(), c.store.get().edges.length], [{ undo: 0, redo: 1 }, 1])
  const drag = {}
  c.engine.edit('n', { x: 5 }, drag); c.engine.edit('n', { x: 9 }, drag); c.engine.edit('n', { x: 0 }, drag)
  assert.deepEqual(history.can(), { undo: 0, redo: 1 })
  c.engine.redo()
  assert.equal(c.get('p').text, 'pasted')
  c.engine.undo()
  c.engine.edit('n', { x: 5 }, {}); c.engine.edit('n', { w: 50, h: 60 }); c.engine.edit('n', { color: '#a8e6c1' })
  assert.deepEqual([history.can(), history.away.size], [{ undo: 3, redo: 0 }, 0])
  c.engine.undo(); c.engine.undo()
  assert.deepEqual([c.get('n').w, c.get('n').h, c.get('n').color], [1, 1, undefined])
})

test('restoring a canvas shows the restored file, not what this window knew of it', async () => {
  let text = 'v1'
  const calls = []
  globalThis.fetch = wire(async (p, body) => {
    if (p === '/boards') return json({ dir: '/x', boards: [{ id: 'b1', name: 'B', updatedAt: 1 }] })
    if (p === '/boards/b1' && !body) return json({ meta: {}, doc: { version: 2, notes: [{ id: 'n', type: 'note', text, x: 0, y: 0, w: 1, h: 1 }], edges: [], view: { x: 0, y: 0, scale: 1 } } })
    return json({ meta: { id: 'b1', name: 'B' }, boards: [] })
  }, calls)
  const boards = T.createBoards((k) => k, T.createStore(() => ({ status: 'idle' })))
  await boards.start()
  await until(() => boards.instance('b1').state.get().status === 'ready')
  text = 'v2' // edited and deleted in another window
  await boards.restore('b1-1767225600000.json', 'B')
  await until(() => boards.instance('b1').state.get().status === 'ready')
  assert.equal(boards.instance('b1').store.get().notes[0].text, 'v2')
  assert.equal(calls.filter((c) => c.path === '/boards/b1' && c.body).length, 0)
})

test('a link put back where it was leaves no trace', () => {
  const c = make([{ id: 'a', type: 'note', text: 'A' }, { id: 'b', type: 'note', text: 'B' }, { id: 'l', type: 'llm', params: {} }], [['a', 'text', 'l', 'prompt'], ['b', 'text', 'l', 'prompt']], () => json({}))
  const before = c.store.get()
  const drag = {}
  const pick = (g) => c.engine.history.edit((d) => ({ ...d, edges: d.edges.slice(1) }), g)
  pick(drag); c.engine.history.cancel(drag)
  assert.deepEqual([c.store.get().edges, c.engine.history.can()], [before.edges, { undo: 0, redo: 0 }])
  const other = {}
  pick(other)
  assert.ok(c.engine.connect('a', 'text', 'l', 'image', other) === false)
  assert.ok(c.engine.connect('a', 'text', 'l', 'prompt', other))
  assert.equal(c.engine.history.can().undo, 1)
  c.engine.undo()
  assert.deepEqual(c.store.get().edges, before.edges)
})

test('copies carry settings and inner links, and nothing that came from a run', async () => {
  const c = make([{ id: 'n', type: 'note', text: 'hi', color: '#a8e6c1', x: 3, y: 4, w: 220, h: 150 }, { id: 'v', type: 'video', params: { model: 'm', prompt: 'x', seconds: '8' }, w: 360, h: 540 }, reviewOf('r')],
    [['n', 'text', 'v', 'prompt'], ['v', 'video', 'r', 'video']], (p) => (p === '/review' ? json(PASS) : VIDEO_JOB()(p)))
  await c.engine.runAll()
  const text = JSON.stringify(T.copyNodes(c.store.get(), ['n', 'v']))
  for (const word of ['outputs', 'status', 'job', 'ranAt', '"key"', '.mp4']) assert.ok(!text.includes(word), word)
  const { notes: [n, v], edges } = T.readNodes(text)
  assert.ok(!['n', 'v', 'r'].includes(n.id) && !['n', 'v', 'r'].includes(v.id) && n.id !== v.id)
  assert.deepEqual([n.text, n.color, n.x, n.y, v.params, v.status, v.outputs], ['hi', '#a8e6c1', 3, 4, { model: 'm', prompt: 'x', seconds: '8' }, 'idle', {}])
  assert.deepEqual(edges.map(({ id, ...e }) => e), [{ from: n.id, fromPort: 'text', to: v.id, toPort: 'prompt' }])
})

test('every setting of every module survives a copy', () => {
  for (const [type, mod] of Object.entries(T.MODULES)) {
    const params = Object.fromEntries((mod.params || []).map((p) => [p.key, p.kind === 'toggle' ? false : p.kind === 'number' ? 5 : p.kind === 'upload' ? `${MEDIA}a.png` : p.key === 'count' ? '3' : 'v']))
    const [copy] = T.readNodes(T.copyNodes({ notes: [{ id: 'x', type, x: 0, y: 0, w: 300, h: 300, params }], edges: [] }, ['x'])).notes
    assert.deepEqual(copy.params || {}, params, type)
  }
})

test('what is pasted is not trusted', () => {
  const clip = (notes, edges = []) => T.readNodes(JSON.stringify({ kind: 'dsh-infinite-canvas/nodes', notes, edges }))
  for (const text of ['', 'hello', '{"kind":"dsh-infinite-canvas/nodes"', '{"kind":"dsh-infinite-canvas/nodes","notes":3}', '[]', 'null', '"dsh-infinite-canvas/nodes"']) assert.equal(T.readNodes(text), null, text)
  assert.equal(clip([null, 3, { id: 'a', type: 'constructor' }, { id: 'b', type: '__proto__' }, { type: 'note' }]), null)
  const { notes: [n, i, l] } = clip([
    { id: 'n', type: 'note', text: { a: 1 }, color: 'url(https://evil.example/x.png)', x: 'calc(1px)', y: 1e99, w: -5, h: null },
    { id: 'i', type: 'input.image', params: { url: 'https://evil.example/y.png', name: 'y' } },
    { id: 'l', type: 'llm', status: 'done', key: 'k', ranAt: 5, job: { id: 'job9', rid: 'r' }, feedback: 'f', outputs: { text: { type: 'text', text: 'no' } }, params: { prompt: 'ok', system: { toString: 1 }, extra: 'x' } }])
  assert.deepEqual([n.text, n.color, n.x, n.y, n.w, n.h], ['', '#ffe08a', 0, 1e6, 200, 150])
  assert.equal(i.params.url, '')
  assert.deepEqual([l.params, l.outputs, l.status, l.key, l.job, l.ranAt, l.feedback], [{ prompt: 'ok' }, {}, 'idle', undefined, undefined, undefined, undefined])
  // Links: unknown ports, wrong types, loops, a second one into a single port.
  const { notes, edges } = clip(['a', 'b', 'v', 'w', 'r'].map((id) => ({ id, type: id === 'r' ? 'review' : id < 'c' ? 'llm' : 'video' })), [
    null, { from: 'a', fromPort: 'text', to: 'b', toPort: 'prompt' }, { from: 'b', fromPort: 'text', to: 'a', toPort: 'prompt' }, { from: 'a', fromPort: 'text', to: 'a', toPort: 'prompt' },
    { from: 'a', fromPort: 'nope', to: 'b', toPort: 'prompt' }, { from: 'a', fromPort: 'text', to: 'r', toPort: 'video' }, { from: 'a', fromPort: 'text', to: 'zz', toPort: 'prompt' },
    { from: 'v', fromPort: 'video', to: 'r', toPort: 'video' }, { from: 'w', fromPort: 'video', to: 'r', toPort: 'video' }])
  const name = Object.fromEntries(notes.map((x, k) => [x.id, 'abvwr'[k]]))
  assert.deepEqual(edges.map((e) => name[e.from] + name[e.to]), ['ab', 'wr'])
})

test('a canvas file cannot load something through a colour', () => {
  const open = (color) => T.normalizeDoc({ version: 2, notes: [{ id: 'n', type: 'note', text: '', color, x: 0, y: 0, w: 1, h: 1 }], edges: [], view: { x: 0, y: 0, scale: 1 } }).notes[0].color
  assert.deepEqual(['url(https://evil.example/x.png)', 'red;x', { a: 1 }, '#A8E6C1', undefined].map(open), ['#ffe08a', '#ffe08a', '#ffe08a', '#A8E6C1', undefined])
})

test('random edits: undoing everything leads back to the start, and redoing everything to the end, whatever runs do in between', async () => {
  let seed = 7
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n) }
  const byHand = (d) => JSON.parse(JSON.stringify({ edges: d.edges, notes: d.notes.map(({ id, type, x, y, w, h, text, color, params }) => ({ id, type, x, y, w, h, text, color, params })) }))
  for (let round = 0; round < 60; round += 1) {
    const c = make(Array.from({ length: 6 }, (_, i) => (i < 2 ? { id: `n${i}`, type: 'note', text: `t${i}` } : { id: `n${i}`, type: i === 5 ? 'video' : 'llm', params: { model: 'm', prompt: `p${i}` } })),
      [['n0', 'text', 'n2', 'prompt'], ['n1', 'text', 'n2', 'prompt'], ['n2', 'text', 'n3', 'prompt'], ['n2', 'text', 'n5', 'prompt']], async (p) => { await tick(rnd(3)); return p === '/text' ? sse(`r${rnd(5)}`) : VIDEO_JOB()(p) })
    const start = byHand(c.store.get())
    const runs = []
    for (let k = 0; k < 14; k += 1) {
      const { notes, edges } = c.store.get()
      const pick = notes[rnd(notes.length)]
      const what = rnd(12)
      if (!pick) { c.engine.undo(); continue }
      if (what === 0) drop(c, pick.id)
      else if (what === 1) { const copied = T.readNodes(T.copyNodes(c.store.get(), notes.filter(() => rnd(2)).map((n) => n.id))); if (copied) c.engine.history.edit((d) => ({ ...d, notes: [...d.notes, ...copied.notes], edges: [...d.edges, ...copied.edges] })) }
      else if (what === 2) c.engine.edit(pick.id, { x: rnd(99), y: rnd(99) })
      else if (what === 3) { if (pick.type === 'note') c.engine.edit(pick.id, { text: `t${rnd(9)}` }, `${pick.id}:text`); else c.engine.setParams(pick.id, { prompt: rnd(4) ? `p${rnd(9)}` : undefined }) }
      else if (what === 4) c.engine.connect(pick.id, outPort(pick), notes[rnd(notes.length)].id, 'prompt')
      else if (what === 5 && edges.length) { const e = edges[rnd(edges.length)]; c.engine.history.edit((d) => ({ ...d, edges: d.edges.filter((x) => x !== e) })) }
      else if (what === 6) c.engine.undo()
      else if (what === 7) c.engine.redo()
      else if (what === 8) c.engine.stop()
      else if (what === 9) { // a drag, now and then with something else in between, that may end where it began
        const drag = {}
        c.engine.edit(pick.id, { x: pick.x + 7 }, drag)
        if (!rnd(3)) c.engine.edit(pick.id, { w: 100 + rnd(9) }, `${pick.id}:w`)
        c.engine.edit(pick.id, { x: rnd(2) ? pick.x : pick.x + 3 }, drag)
      } else if (what === 10 && edges.length) { // a link picked up, and put back, moved or dropped
        const [link, e, canRedo] = [{}, edges[rnd(edges.length)], c.engine.history.can().redo]
        c.engine.history.edit((d) => ({ ...d, edges: d.edges.filter((x) => x !== e) }), link)
        if (rnd(3)) { c.engine.history.cancel(link); assert.deepEqual([c.store.get().edges, c.engine.history.can().redo], [edges, canRedo]) } else c.engine.connect(e.from, e.fromPort, notes[rnd(notes.length)].id, 'prompt', link)
      }
      else runs.push(c.engine.runChanged())
      if (rnd(2)) await tick(1)
    }
    while (c.engine.redo());
    const end = byHand(c.store.get())
    let steps = 0
    while (c.engine.undo()) steps += 1
    assert.deepEqual(byHand(c.store.get()), start, `round ${round}: back to the start`)
    while (c.engine.redo());
    assert.deepEqual(byHand(c.store.get()), end, `round ${round}: forward to the end`)
    await Promise.all(runs)
    await until(() => !c.engine.isRunning())
    while (c.engine.undo());
    await until(() => ![...c.store.get().notes, ...c.engine.history.away.values()].some((n) => n.status === 'running'), 'nothing left running')
    assert.deepEqual([...c.store.get().notes, ...c.engine.history.away.values()].filter((n) => n.status === 'queued' || n.streaming).map((n) => [n.id, n.status]), [], `round ${round}, ${steps} steps`)
  }
})
const outPort = (n) => T.outputsOf(n)[0].id

test('every text key exists in both languages', () => {
  const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const at = (lang) => { const m = new RegExp(`\\n\\s+['"]?${lang}['"]?: \\{`).exec(src); let i = src.indexOf('{', m.index); const from = i; let depth = 0; let q = null; for (; i < src.length; i += 1) { const ch = src[i]; if (q) { if (ch === '\\\\') i += 1; else if (ch === q) q = null } else if (ch === "'" || ch === '"' || ch === '`') q = ch; else if (ch === '{') depth += 1; else if (ch === '}') { depth -= 1; if (!depth) break } } return Object.keys(new Function('return ' + src.slice(from, i + 1))()) }
  const [zh, en] = [at('zh'), at('en')].map((keys) => keys.sort())
  assert.deepEqual(zh, en)
  for (const [, key] of src.matchAll(/\bt\('([\w.]+)'\)/g)) assert.ok(zh.includes(key), key)
  for (const [, key] of src.matchAll(/\btf\(t, '([\w.]+)'/g)) assert.ok(zh.includes(key), key)
})

// ------------------------------------------------------------ films

const V = (n) => `${MEDIA}${n}.mp4`
const upl = (id, type, url, name) => ({ id, type, params: { url, name } })
const ndjson = (...rows) => new Response(rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson' } })
const FILM = { url: `${MEDIA}film-1.mp4`, seconds: 8, width: 2, height: 2, fps: 24, lufs: -14, held: 0, tempo: 1, cut: 0, srt: '1\n00:00:00,000 --> 00:00:01,000\nhi\n', srtUrl: `${MEDIA}film-1.srt` }
const filmOf = (params, edges = [['a', 'video', 'f', 'video'], ['b', 'video', 'f', 'video'], ['n', 'audio', 'f', 'voice'], ['t', 'text', 'f', 'subtitle']], route = () => ndjson({ progress: 3 }, { progress: 60 }, { film: FILM })) => make(
  [upl('a', 'input.video', V('a')), upl('b', 'input.video', V('b')), upl('n', 'input.audio', `${MEDIA}n.m4a`), { id: 't', type: 'note', text: 'hi' }, { id: 'f', type: 'compose', params }], edges, route)

test('a film is asked for with its clips in order, and gives a video and subtitles', async () => {
  const c = filmOf({})
  const said = []
  c.store.subscribe(() => said.push(c.get('f').statusText))
  await c.engine.runAll()
  assert.deepEqual(c.calls.find((x) => x.path === '/compose').body, { clips: [V('a'), V('b')], voices: [`${MEDIA}n.m4a`], subtitles: ['hi'], transition: 'cut', ratio: 'auto', fit: 'pad', longVoice: 'freeze', clipVolume: 100 })
  const { video, srt, __film } = c.get('f').outputs
  assert.deepEqual([c.get('f').status, video, srt.text, __film.url, __film.clips, T.standing(c.store.get()).get('f').state], ['done', { type: 'video', url: FILM.url }, FILM.srt, FILM.srtUrl, 2, 'fresh'])
  assert.ok(said.includes('composing'))
  await c.engine.runChanged()
  assert.equal(c.count('/compose'), 1)
  assert.equal(c.engine.costOf(['f'], true), null) // nothing here costs anything
})

test('no subtitles leave that branch out; what went wrong is said', async () => {
  const c = filmOf({}, [['a', 'video', 'f', 'video']], () => ndjson({ film: { ...FILM, srt: '', srtUrl: null } }))
  await c.engine.runAll()
  assert.deepEqual([c.get('f').outputs.srt.type, c.get('f').outputs.__film.url], ['skip', undefined])
  for (const [route, want] of [[() => ndjson({ progress: 1 }, { error: 'ffmpeg: no', code: 'x' }), 'ffmpeg: no'], [() => ndjson({ progress: 1 }), 'filmLost'], [() => json({ error: 'gone', code: 'file-gone' }, 422), 'gone']]) {
    const bad = filmOf({}, undefined, route)
    await bad.engine.runAll()
    assert.deepEqual([bad.get('f').status, bad.get('f').error], ['error', want])
  }
  const none = filmOf({}, [['n', 'audio', 'f', 'voice']])
  await none.engine.runAll()
  assert.deepEqual([none.get('f').error, none.count('/compose')], ['needVideo', 0])
})

test('moving a clip changes the order it is asked for in, as one step to undo', async () => {
  const c = make([...['a', 'b', 'c'].map((x) => upl(x, 'input.video', V(x))), { id: 'f', type: 'compose', params: {} }, { id: 'g', type: 'compose', params: {} }],
    [['a', 'video', 'f', 'video'], ['a', 'video', 'g', 'video'], ['b', 'video', 'f', 'video'], ['c', 'video', 'f', 'video'], ['b', 'video', 'g', 'video']], () => ndjson({ film: FILM }))
  const order = (id) => T.standing(c.store.get()).get(id).inputs.video.map((v) => v.url.slice(-5, -4)).join('')
  await c.engine.runAll()
  const drag = {}
  c.engine.moveLink('f', 'video', 0, 1, drag)
  c.engine.moveLink('f', 'video', 1, 2, drag)
  assert.deepEqual([order('f'), order('g')], ['bca', 'ab'])
  assert.equal(T.standing(c.store.get()).get('f').state, 'stale')
  assert.equal(T.standing(c.store.get()).get('g').state, 'fresh')
  c.engine.undo()
  assert.deepEqual([order('f'), c.engine.history.can().undo, T.standing(c.store.get()).get('f').state], ['abc', 0, 'fresh'])
  c.engine.redo()
  assert.equal(order('f'), 'bca')
  c.engine.moveLink('f', 'video', 2, 5)
  c.engine.moveLink('f', 'video', -1, 0)
  assert.equal(order('f'), 'bca')
})

test('a setting that makes no difference does not ask for the film again', async () => {
  const c = filmOf({})
  await c.engine.runAll()
  const state = (params) => { c.engine.setParams('f', params); return T.standing(c.store.get()).get('f').state }
  assert.equal(state({ musicVolume: 30 }), 'fresh') // no music
  assert.equal(state({ fade: 1 }), 'fresh') // no dissolve
  assert.equal(state({ clipVolume: undefined }), 'fresh') // empty means what it says in the field
  assert.equal(state({ transition: 'fade' }), 'stale')
  assert.equal(state({ transition: 'cut' }), 'fresh')
  assert.equal(state({ longVoice: 'trim' }), 'stale')
})

test('grabbing the same frame again leaves the paid video after it alone', async () => {
  const c = make([upl('a', 'input.video', V('a')), { id: 'g', type: 'frame', params: {} }, { id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }],
    [['a', 'video', 'g', 'video'], ['g', 'image', 'v', 'frame']], (p, body, o) => (p === '/frame' ? json({ url: `${MEDIA}frame-1.png` }) : VIDEO_JOB()(p, body, o)))
  await c.engine.runAll()
  assert.deepEqual(c.calls[0].body, { video: V('a'), at: 'last' })
  assert.equal(c.calls.find((x) => x.path === '/video').body.image, `${MEDIA}frame-1.png`)
  await c.engine.runNode('g', true)
  assert.equal(T.standing(c.store.get()).get('v').state, 'fresh')
  await c.engine.runChanged()
  assert.equal(c.count('/video'), 1)
})

test('a film waits for the review of its clip, and is cut from the version that is kept', async () => {
  let n = 0
  let reviews = 0
  const c = make([...reviewNotes({ model: 'm', autoRetry: true, maxRetries: 1 }), { id: 'f', type: 'compose', params: {} }], [...VIDEO_REVIEW, ['v', 'video', 'f', 'video']], (p) => {
    if (p === '/video') return json({ id: `job${++n}` })
    if (p.startsWith('/video/')) return json({ status: 'completed', url: V(n) })
    if (p === '/compose') return ndjson({ film: FILM })
    reviews += 1
    return json({ ...PASS, ...(reviews === 1 ? { verdict: 'fail', pass: false, score: 20 } : {}) })
  })
  await c.engine.runAll()
  assert.deepEqual(c.calls.filter((x) => x.path === '/compose').map((x) => x.body.clips), [[V(2)]])
})

test('an uploaded file is sent as it is', async () => {
  const sent = []
  const c = make([{ id: 'a', type: 'input.video', params: {} }], [], () => json({}))
  globalThis.fetch = async (path, o) => { sent.push([path, o]); return sent.length > 1 ? json({ error: 'no', code: 'unsupported' }, 415) : json({ url: V('a') }) }
  const blob = new Blob(['abc'], { type: 'video/mp4' })
  assert.equal((await c.engine.uploadFile(blob)).url, V('a'))
  assert.ok(sent[0][1].body === blob && sent[0][1].headers['content-type'] === 'video/mp4' && sent[0][1].headers['x-infinite-canvas'] === '1')
  await assert.rejects(c.engine.uploadFile(blob), /no/)
})

test('film and frame links from someone else are not opened', () => {
  const doc = (outputs) => T.normalizeDoc({ version: 2, view: { x: 0, y: 0, scale: 1 }, edges: [], notes: [{ id: 'f', type: 'compose', x: 0, y: 0, w: 1, h: 1, status: 'done', params: {}, outputs }] }).notes[0]
  assert.deepEqual(doc({ video: { type: 'video', url: FILM.url }, __film: { type: 'meta', url: 'https://evil.example/a.srt' } }).outputs, {})
  assert.ok(doc({ video: { type: 'video', url: FILM.url }, __film: { type: 'meta', url: FILM.srtUrl } }).outputs.video)
})

test('undoing an order change says which node it concerned', () => {
  const c = make([...['a', 'b', 'c'].map((x) => upl(x, 'input.video', V(x))), { id: 'f', type: 'compose', params: {} }, { id: 'g', type: 'compose', params: {} }],
    [['a', 'video', 'f', 'video'], ['a', 'video', 'g', 'video'], ['b', 'video', 'f', 'video']], () => json({}))
  c.engine.moveLink('f', 'video', 0, 1)
  assert.deepEqual([...new Set(c.engine.undo().near)], ['f'])
  assert.deepEqual([...new Set(c.engine.redo().near)], ['f'])
})

test('a change to the subtitles alone makes no new video below the film', async () => {
  const c = make([upl('a', 'input.video', V('a')), { id: 't', type: 'note', text: 'Hello thre.' }, { id: 'f', type: 'compose', params: {} }, { id: 'g', type: 'frame', params: {} }, { id: 'v', type: 'video', params: { model: 'm', prompt: 'x' } }],
    [['a', 'video', 'f', 'video'], ['t', 'text', 'f', 'subtitle'], ['f', 'video', 'g', 'video'], ['g', 'image', 'v', 'frame']],
    (p, body, o) => (p === '/compose' ? ndjson({ film: { ...FILM, srt: body.subtitles[0] } }) : p === '/frame' ? json({ url: `${MEDIA}frame-1.png` }) : VIDEO_JOB()(p, body, o)))
  await c.engine.runAll()
  c.engine.edit('t', { text: 'Hello three.' })
  await c.engine.runChanged()
  assert.deepEqual([c.count('/compose'), c.count('/frame'), c.count('/video'), c.get('f').outputs.srt.text], [2, 1, 1, 'Hello three.'])
})
