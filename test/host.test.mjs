// Runs the Host half against a fake gateway on a random local port. No model is called.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { apply, jsonObjects, judge, parseChoice, parseReview, parseScore } from '../index.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-test-'))
const data = path.join(home, 'infinite-canvas')
const replies = []
const seen = []
let gate = () => null
let gateway
let server
let base
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', r))

before(async () => {
  process.env.DSH_HOME = home
  gateway = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const call = { url: req.url, method: req.method, body, closed: false }
    seen.push(call)
    res.on('close', () => { call.closed = !res.writableFinished })
    if (await gate(call, req, res)) return
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: replies.length ? replies.shift() : '' } }] }))
  })
  await listen(gateway)
  let handler
  apply({ effect: (f) => f(), webServer: { register: (r) => { handler = r.handler } } }, { baseURL: `http://127.0.0.1:${gateway.address().port}`, limits: { image: 3, video: 'x' } })
  server = http.createServer((q, s) => handler(q, s))
  await listen(server)
  base = `http://127.0.0.1:${server.address().port}/api/infinite-canvas`
})
after(() => { server.closeAllConnections(); server.close(); gateway.closeAllConnections(); gateway.close(); fs.rmSync(home, { recursive: true, force: true }) })

const post = async (p, body, opts = {}) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-infinite-canvas': '1' }, body: JSON.stringify(body), ...opts }); return { status: r.status, ...(await r.json()) } }
const get = async (p) => { const r = await fetch(base + p); return { status: r.status, ...(await r.json()) } }
const reset = () => { replies.length = 0; seen.length = 0; gate = () => null }
const send = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); return true }

test('parseChoice never guesses', () => {
  const yn = ['是', '否']
  for (const text of ['不是', '我不確定，資訊不足', '', '{"index": 7}', '{"index": null}', '{"index": "是", "choice": "否"}', '{"index": 0, "choice": "否"}', 'I cannot help']) assert.equal(parseChoice(text, yn), null, text)
  assert.equal(parseChoice('{"index": 1, "reason": "x"}', yn).index, 1)
  assert.equal(parseChoice('```json\n{"index":"0"}\n```', yn).index, 0)
  assert.equal(parseChoice('{"choice":"否"}', yn).index, 1)
  assert.equal(parseChoice(' 否 ', yn).index, 1)
  assert.equal(parseChoice('<think>{"index":0}</think>{"index":1}', yn).index, 1)
  assert.equal(parseChoice('1', ['1', '2']), null)
})

test('jsonObjects copes with prose, braces in strings and broken JSON', () => {
  assert.deepEqual(jsonObjects('a {b} {"x":"}{"} tail {"y":{"z":1}}'), [{ x: '}{' }, { y: { z: 1 } }])
  assert.deepEqual(jsonObjects('{"x": 1'), [])
})

test('parseScore takes 0-10 only', () => {
  for (const [v, want] of [[7, 7], ['8', 8], ['8.5/10', 8.5], [0, 0], [85, null], [-1, null], [null, null], ['', null], [true, null], ['good', null], [undefined, null]]) assert.equal(parseScore(v), want, String(v))
})

test('parseReview leaves gaps as gaps', () => {
  const r = (criteria) => parseReview(JSON.stringify({ criteria }), 2)
  assert.deepEqual(r([{ index: 0, score: 10 }]).scores.map((s) => s.score), [10, null])
  assert.deepEqual(r([{ index: 1, score: 3 }, { index: 2, score: 9 }]).scores.map((s) => s.score), [3, 9])
  assert.deepEqual(r([{ score: 3 }, { score: 9 }]).scores.map((s) => s.score), [3, 9])
  assert.equal(r([{ score: 3 }]), null)
  assert.deepEqual(r([{ index: 0, score: 9 }, { index: 0, score: 2 }, { index: 1, score: 5 }]).scores.map((s) => s.score), [null, 5])
  assert.equal(r([{ index: 0, score: 90 }, { index: 1, score: 80 }]), null)
  assert.equal(parseReview('Sorry, I can only describe these images.', 2), null)
})

test('judge: an unrated must-pass item needs a person; an unrated ordinary one does not count', () => {
  const c = (must) => [{ text: 'a', weight: 1, must }, { text: 'b', weight: 3, must: false }]
  const s = (...xs) => xs.map((score) => ({ score, comment: '' }))
  assert.deepEqual([judge(c(false), s(null, 8), 70).verdict, judge(c(false), s(null, 8), 70).score], ['pass', 80])
  assert.equal(judge(c(true), s(null, 8), 70).verdict, 'manual')
  assert.equal(judge(c(true), s(2, 10), 70).verdict, 'fail')
  assert.deepEqual([judge(c(true), null, 70).verdict, judge(c(true), null, 70).score], ['manual', null])
})

test('decide asks once more, then gives up with the model\'s own words', async () => {
  reset(); replies.push('hmm', '{"index":1,"reason":"ok"}')
  let r = await post('/decide', { model: 'm', options: ['a', 'b'], input: 'x' })
  assert.deepEqual([r.status, r.label, seen.length], [200, 'b', 2])
  reset(); replies.push('hmm', 'still unsure')
  r = await post('/decide', { model: 'm', options: ['a', 'b'], input: 'x' })
  assert.deepEqual([r.status, r.code, r.raw, seen.length], [422, 'unparseable', 'still unsure', 2])
})

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0
test('review returns a manual verdict instead of a zero', { skip: !ffmpeg && 'ffmpeg is not installed' }, async () => {
  fs.mkdirSync(path.join(data, 'media'), { recursive: true })
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=1:s=160x90:r=5', path.join(data, 'media', 't.mp4')])
  const ask = (criteria) => post('/review', { model: 'm', video: '/media/t.mp4', frames: 1, audio: false, criteria })
  reset(); replies.push('Sorry', 'Sorry again')
  let r = await ask([{ text: 'a' }, { text: 'b' }])
  assert.deepEqual([r.status, r.verdict, r.score, r.code, r.frames.length], [422, 'manual', null, 'unparseable', 1])
  reset(); replies.push('{"criteria":[{"index":0,"score":10}]}')
  r = await ask([{ text: 'a' }, { text: 'b' }])
  assert.deepEqual([r.status, r.verdict, r.score, r.unrated], [200, 'pass', 100, ['b']])
  reset(); replies.push('{"criteria":[{"index":0,"score":10}]}')
  r = await ask([{ text: 'a' }, { text: 'b', must: true }])
  assert.deepEqual([r.status, r.verdict, r.code], [422, 'manual', 'incomplete'])
})

test('one request id makes one video, also when asked twice at once or after the page left', async () => {
  reset()
  let made = 0
  gate = async (call, req, res) => { if (call.url !== '/v1/videos') return null; await new Promise((r) => setTimeout(r, 80)); made += 1; return send(res, { id: `job${made}` }) }
  const body = { model: 'm', prompt: 'x', requestId: 'request-one' }
  const ac = new AbortController()
  const left = post('/video', body, { signal: ac.signal }).catch(() => 'left')
  setTimeout(() => ac.abort(), 20)
  assert.equal(await left, 'left')
  assert.equal((await get('/video-request/request-one')).id, 'job1')
  const again = await Promise.all([post('/video', body), post('/video', body)])
  assert.deepEqual([again.map((r) => r.id), made], [['job1', 'job1'], 1])
  assert.equal((await get('/video-request/never-sent')).code, 'unknown-request')
  assert.equal((await get('/video-request/..%2F..%2Fx')).status, 400)
})

test('a refused video leaves no record; a dropped connection is reported as uncertain', async () => {
  reset(); gate = (call, req, res) => send(res, { error: { message: 'no credit' } }, 402)
  const r = await post('/video', { model: 'm', prompt: 'x', requestId: 'request-two' })
  assert.deepEqual([r.status, r.error], [502, 'no credit'])
  assert.equal((await get('/video-request/request-two')).code, 'unknown-request')
  gate = (call, req) => { req.socket.destroy(); return true }
  assert.equal((await post('/video', { model: 'm', prompt: 'x', requestId: 'request-three' })).code, 'uncertain')
  assert.equal((await get('/video-request/request-three')).code, 'uncertain')
  gate = (call, req, res) => send(res, {})
  assert.equal((await post('/video', { model: 'm', prompt: 'x', requestId: 'request-four' })).status, 502)
})

test('leaving the page cancels an image upstream and stores nothing', async () => {
  reset()
  gate = async (call, req, res) => { await new Promise((r) => setTimeout(r, 200)); if (!res.destroyed) send(res, { data: [{ b64_json: 'iVBORw0=' }] }); return true }
  const files = () => (fs.existsSync(path.join(data, 'media')) ? fs.readdirSync(path.join(data, 'media')).length : 0)
  const count = files()
  const ac = new AbortController()
  const p = post('/image', { model: 'm', prompt: 'x' }, { signal: ac.signal }).catch(() => {})
  setTimeout(() => ac.abort(), 50)
  await p
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(seen[0].closed, true)
  assert.equal(files(), count)
})

test('limits come from the configuration, and bad values fall back', async () => {
  reset(); gate = (call, req, res) => send(res, { data: [] })
  assert.deepEqual((await get('/models')).limits, { text: 4, image: 3, video: 1 })
})

test('writes from other sites are refused', async () => {
  const r = await fetch(`${base}/boards/x1`, { method: 'POST', body: '{}' })
  assert.equal(r.status, 403)
  const o = await fetch(`${base}/boards/x1`, { method: 'POST', body: '{}', headers: { 'x-infinite-canvas': '1', origin: 'https://evil.example' } })
  assert.equal(o.status, 403)
})
