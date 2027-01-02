// Runs the Host half against a fake gateway on a random local port. No model is called.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { apply, isInternalAddress, jsonObjects, judge, measure, parseChoice, parseReview, parseScore, withChecks } from '../index.js'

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
  // Drafts, rejected options and two different answers are not a choice.
  for (const text of ['<think>First guess {"index": 0}. But it clearly failed, so', '{"index": 1, "reason":"r", "rejected":[{"index":0}],}', '{"index": 1, "rejected":[{"index":0}]',
    'If strict: {"index":1}. If lenient: {"index":0}.']) assert.equal(parseChoice(text, yn), null, text)
  assert.equal(parseChoice('maybe {"index":0}</think>{"index":1}', yn).index, 1)
  assert.equal(parseChoice('{"index":1} so {"index":1,"reason":"x"}', yn).reason, 'x')
})

test('jsonObjects copes with prose, braces in strings and broken JSON', () => {
  assert.deepEqual(jsonObjects('a {b} {"x":"}{"} tail {"y":{"z":1}}'), [{ x: '}{' }, { y: { z: 1 } }])
  assert.deepEqual(jsonObjects('{"x": 1'), [])
  for (const text of ['{'.repeat(1e6), '{"a":'.repeat(2e5), '<think>'.repeat(1e5), '{x}'.repeat(3e5)]) {
    const start = performance.now()
    assert.deepEqual(jsonObjects(text), [])
    assert.ok(performance.now() - start < 1000, 'reads a long reply once')
  }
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
  assert.equal(parseReview('{"criteria":[{"index":1,"score":10},{"index":2,"score":4}]}', 3), null) // counted from zero or one?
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

test('measure: requirements that can be measured are, and the rest need a person', () => {
  const meta = { duration: 5.04, width: 1280, height: 720 }
  const sound = { checked: true, hasAudio: true, meanVolume: -45.7 }
  const ok = (want, m = meta, a = sound) => measure(want, m, a).map((c) => c.ok)
  assert.deepEqual(ok(undefined), [])
  assert.deepEqual(ok({ minSeconds: 5, maxSeconds: 5, ratio: '16:9', minVolume: -40 }), [true, true, false])
  assert.deepEqual([ok({ minSeconds: 6 }), ok({ maxSeconds: 4 }), ok({ ratio: '9:16' }), ok({ minVolume: -50 })], [[false], [false], [false], [true]])
  assert.deepEqual(ok({ ratio: '16:9' }, { width: 848, height: 480 }), [true]) // what some models call 16:9
  assert.deepEqual([ok({ maxSeconds: 4, ratio: '1:1' }, {}), ok({ minVolume: -40 }, meta, { checked: true, hasAudio: true })], [[null, null], [null]])
  assert.deepEqual([ok({ minVolume: -40 }, meta, { checked: true, hasAudio: false }), ok({ ratio: '1:0' }), ok({ ratio: 'x', minSeconds: '5' })], [[], [], []])
  const pass = { verdict: 'pass', pass: true, score: 90 }
  assert.deepEqual([withChecks(pass, [{ ok: true }]).verdict, withChecks(pass, [{ ok: false }]).verdict, withChecks(pass, [{ ok: false }, { ok: null }]).verdict, withChecks({ ...pass, verdict: 'manual', pass: false }, [{ ok: false }]).verdict], ['pass', 'fail', 'manual', 'manual'])
})

test('a quiet video in the wrong shape fails whatever the model says', { skip: !ffmpeg && 'ffmpeg is not installed' }, async () => {
  fs.mkdirSync(path.join(data, 'media'), { recursive: true })
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=160x90:r=5', '-f', 'lavfi', '-i', 'sine=d=2', '-af', 'volume=-30dB', '-shortest', path.join(data, 'media', 'quiet.mp4')])
  const ask = (want) => { reset(); replies.push('{"criteria":[{"index":0,"score":10}]}'); return post('/review', { model: 'm', video: '/media/quiet.mp4', frames: 1, criteria: [{ text: 'a' }], want }) }
  let r = await ask({ minSeconds: 1, maxSeconds: 3, ratio: '9:16', minVolume: -40 })
  assert.deepEqual([r.status, r.verdict, r.score, r.checks.map((c) => [c.id, c.ok])], [200, 'fail', 100, [['seconds', true], ['ratio', false], ['volume', false]]])
  r = await ask({ minSeconds: 1, ratio: '16:9' })
  assert.equal(r.verdict, 'pass')
})

test('a picture is reviewed by itself, without frames or sound', async () => {
  fs.mkdirSync(path.join(data, 'media'), { recursive: true })
  fs.writeFileSync(path.join(data, 'media', 'p.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  const ask = (more) => post('/review', { model: 'm', image: '/media/p.png', criteria: [{ text: 'an iced drink must not steam', must: true }], ...more })
  reset(); replies.push('{"criteria":[{"index":0,"score":2,"comment":"steam rises"}],"suggestions":"no steam"}')
  let r = await ask({ brief: 'iced latte' })
  assert.deepEqual([r.status, r.verdict, r.score, r.mustFailed, r.frames, r.audio], [200, 'fail', 20, ['an iced drink must not steam'], undefined, undefined])
  const sent = JSON.parse(seen[0].body).messages
  assert.match(sent[0].content, /AI-generated images/)
  assert.deepEqual(sent[1].content.map((x) => x.type), ['text', 'image_url'])
  assert.match(sent[1].content[0].text, /iced latte[\s\S]*MUST PASS/)
  reset(); replies.push('no idea', 'still none')
  r = await ask()
  assert.deepEqual([r.status, r.code], [422, 'unparseable'])
  assert.equal((await ask({ image: '/etc/passwd' })).status, 400)
})

test('the shape of a picture can be required', { skip: !ffmpeg && 'ffmpeg is not installed' }, async () => {
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=1:s=90x160', '-frames:v', '1', path.join(data, 'media', 'tall.png')])
  reset(); replies.push('{"criteria":[{"index":0,"score":10}]}')
  const r = await post('/review', { model: 'm', image: '/media/tall.png', criteria: [{ text: 'a' }], want: { ratio: '16:9' } })
  assert.deepEqual([r.verdict, r.checks[0].got], ['fail', '90×160'])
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
  assert.equal((await post('/video', { model: 'm', prompt: 'x', requestId: 'request-four' })).code, 'uncertain')
  assert.equal((await get('/video-request/request-four')).code, 'uncertain')
  gate = (call, req, res) => send(res, { error: 'timeout' }, 504)
  assert.equal((await post('/video', { model: 'm', prompt: 'x', requestId: 'request-five' })).code, 'uncertain')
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
  assert.deepEqual((await get('/models')).limits, { text: 4, image: 3, video: 1, render: 1 })
})

test('writes from other sites are refused', async () => {
  const r = await fetch(`${base}/boards/x1`, { method: 'POST', body: '{}' })
  assert.equal(r.status, 403)
  const o = await fetch(`${base}/boards/x1`, { method: 'POST', body: '{}', headers: { 'x-infinite-canvas': '1', origin: 'https://evil.example' } })
  assert.equal(o.status, 403)
})

test('a video id survives a ledger that can no longer be written', async () => {
  reset()
  const jobs = path.join(data, 'jobs')
  gate = (call, req, res) => { fs.chmodSync(jobs, 0o500); return send(res, { id: 'jobX' }) }
  try {
    assert.equal((await post('/video', { model: 'm', prompt: 'x', requestId: 'request-six' })).id, 'jobX')
    assert.equal((await get('/video-request/request-six')).id, 'jobX')
  } finally { fs.chmodSync(jobs, 0o700) }
})

test('only a real "not found" ends the wait for a video', async () => {
  reset(); gate = (call, req, res) => send(res, { error: 'getaddrinfo ENOTFOUND api.example.com' }, 502)
  assert.equal((await get('/video/job1')).status, 502)
  gate = (call, req, res) => send(res, { error: 'no such video' }, 404)
  assert.equal((await get('/video/job1')).status, 404)
})

test('media: folders and read errors are answered, and dsh stays up', async () => {
  const media = path.join(data, 'media')
  fs.mkdirSync(path.join(media, 'folder.png'), { recursive: true })
  fs.writeFileSync(path.join(media, 'locked.png'), 'x', { mode: 0o000 })
  assert.equal((await fetch(`${base}/media/folder.png`)).status, 404)
  await fetch(`${base}/media/locked.png`).then((r) => r.arrayBuffer()).catch(() => {})
  assert.equal((await fetch(`${base}/media/..%2F..%2Findex.json`)).status, 404)
  assert.equal((await fetch(`${base}/boards`)).status, 200)
})

test('image addresses may not lead into the local network', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'nonsense']) assert.equal(isInternalAddress(ip), true, ip)
  for (const ip of ['1.1.1.1', '8.8.8.8', '198.18.0.5', '2606:4700::1111']) assert.equal(isInternalAddress(ip), false, ip)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
  const secret = http.createServer((q, r) => { secret.hits = (secret.hits || 0) + 1; r.end('secret') })
  await listen(secret)
  const inside = `http://127.0.0.1:${secret.address().port}/`
  const own = `http://127.0.0.1:${gateway.address().port}`
  let url
  gate = (call, req, res) => {
    if (call.url === '/ok.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(png); return true }
    if (call.url === '/hop') { res.writeHead(302, { location: inside }); res.end(); return true }
    if (call.url === '/page') { res.writeHead(200, { 'content-type': 'image/png' }); res.end('<html>'); return true }
    return send(res, { data: [{ url }] })
  }
  const ask = (u) => { url = u; return post('/image', { model: 'm', prompt: 'x' }) }
  try {
    assert.match((await ask(`${own}/ok.png`)).images[0], /\/media\/[\w.-]+\.png$/)
    for (const bad of [inside, `${own}/hop`, `${own}/page`, 'file:///etc/passwd']) {
      const r = await ask(bad)
      assert.equal(r.status, 502, bad)
      assert.ok(!JSON.stringify(r).includes('secret'))
    }
    assert.equal(secret.hits, undefined)
  } finally { secret.close() }
})

test('the number of pictures reaches the gateway, and a model that takes one at a time gets one', async () => {
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  let [refuse, last] = [0, '']
  const seen = []
  gate = (call, req, res) => {
    if (!call.url.startsWith('/v1/images/')) return false
    const body = String(call.body)
    last = body
    const n = call.url.endsWith('edits') ? Number(/name="n"\r\n\r\n(\d+)/.exec(body)[1]) : JSON.parse(body).n
    seen.push([call.url.slice(11), n])
    if (refuse && n > 1) { res.writeHead(refuse, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'n must be 1' } })); return true }
    return send(res, { data: Array.from({ length: n }, () => ({ b64_json: b64 })) })
  }
  const made = await post('/image', { model: 'm', prompt: 'x', n: 4 })
  assert.equal(new Set(made.images).size, 4)
  assert.equal((await post('/image', { model: 'm', prompt: 'x', n: 3, size: '1024x1536', images: [made.images[0], made.images[1]] })).images.length, 3)
  assert.match(last, /name="size"\r\n\r\n1024x1536/)
  assert.equal(last.match(/name="image\[\]"/g).length, 2)
  assert.equal((await post('/image', { model: 'm', prompt: 'x' })).images.length, 1)
  assert.deepEqual(seen.splice(0), [['generations', 4], ['edits', 3], ['generations', 1]])
  for (refuse of [400, 422]) assert.equal((await post('/image', { model: 'm', prompt: 'x', n: 4 })).images.length, 1)
  assert.equal((await post('/image', { model: 'm', prompt: 'x', n: 2, images: [made.images[0]] })).images.length, 1)
  assert.deepEqual(seen.splice(0), [['generations', 4], ['generations', 1], ['generations', 4], ['generations', 1], ['edits', 2], ['edits', 1]])
  for (refuse of [402, 429, 500]) assert.equal((await post('/image', { model: 'm', prompt: 'x', n: 4 })).status, 502) // may have been paid for, or will not be helped by asking for less
  assert.equal(seen.length, 3)
})

test('a picture that cannot be fetched does not take the others with it', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
  const own = `http://127.0.0.1:${gateway.address().port}`
  const asked = {}
  let bad = {}
  gate = (call, req, res) => {
    if (call.url.startsWith('/p')) {
      asked[call.url] = (asked[call.url] || 0) + 1
      if (bad[call.url] >= asked[call.url]) { res.writeHead(503); res.end(); return true }
      res.writeHead(200, { 'content-type': 'image/png' }); res.end(png); return true
    }
    return send(res, { data: [1, 2, 3, 4, 5, 6].map((i) => ({ url: `${own}/p${i}` })) })
  }
  bad = { '/p2': 1 } // comes at the second try
  assert.deepEqual([(await post('/image', { model: 'm', prompt: 'x', n: 50 })).images.length, asked], [4, { '/p1': 1, '/p2': 2, '/p3': 1, '/p4': 1 }])
  for (const k of Object.keys(asked)) delete asked[k]
  bad = { '/p2': 9 }
  const r = await post('/image', { model: 'm', prompt: 'x', n: 4 })
  assert.deepEqual([r.status, r.images.length, r.lost], [200, 3, 1])
  assert.match(r.why, /503/)
  // Nor does one that is broken in another way.
  const was = gate
  const whole = { b64_json: png.toString('base64') }
  gate = (call, req, res) => send(res, { data: [whole, null, { url: 'data:image/png,%' }, whole] })
  const odd = await post('/image', { model: 'm', prompt: 'x', n: 4 })
  assert.deepEqual([odd.status, odd.images.length, odd.lost], [200, 2, 2])
  gate = was
  bad = { '/p1': 99 }
  const none = await post('/image', { model: 'm', prompt: 'x' })
  assert.deepEqual([none.status, none.images], [502, undefined])
  assert.match(none.error, /503/)
})

test('the list of canvases cannot be overwritten as if it were a canvas', async () => {
  for (const id of ['index', 'INDEX']) assert.equal((await post(`/boards/${id}`, { doc: { notes: [] } })).status, 400)
  assert.equal((await post('/boards/index/delete', {})).status, 400)
})

test('a deleted canvas can be restored with its name', async () => {
  const boards = path.join(data, 'boards')
  const doc = (text) => ({ version: 2, notes: [{ id: 'n', type: 'note', text }], edges: [], view: { x: 0, y: 0, scale: 1 } })
  const list = async () => (await get('/trash')).boards
  await post('/boards/keep-1', { name: '咖啡店 / 短片', doc: doc('one') })
  await post('/boards/keep-1/delete', {})
  assert.equal((await get('/boards/keep-1')).status, 404)
  let [gone] = await list()
  assert.deepEqual([gone.name, gone.nodes, gone.file.startsWith('keep-1-')], ['咖啡店 / 短片', 1, true])
  let back = await post('/trash/restore', { file: gone.file })
  assert.deepEqual([back.status, back.meta.id, back.meta.name, back.meta.nodes], [200, 'keep-1', '咖啡店 / 短片', 1])
  assert.equal((await get('/boards/keep-1')).doc.notes[0].text, 'one')
  assert.deepEqual([await list(), fs.readdirSync(path.join(boards, '.trash'))], [[], []])
  assert.equal((await post('/trash/restore', { file: gone.file })).status, 404)
  // Another canvas has the same id by now: both are kept.
  await post('/boards/keep-1/delete', {});
  [gone] = await list()
  await post('/boards/keep-1', { name: 'newer', doc: doc('two') })
  back = await post('/trash/restore', { file: gone.file })
  assert.notEqual(back.meta.id, 'keep-1')
  assert.deepEqual([(await get('/boards/keep-1')).doc.notes[0].text, (await get(`/boards/${back.meta.id}`)).doc.notes[0].text], ['two', 'one'])
  // Deleted by an earlier version, which kept no name.
  fs.writeFileSync(path.join(boards, '.trash', 'old-board-1767225600000.json'), JSON.stringify(doc('\n幫獨立咖啡店拍短片\n第二行')));
  [gone] = await list()
  assert.deepEqual([gone.name, gone.hint, gone.nodes, gone.deletedAt], ['', '幫獨立咖啡店拍短片', 1, 1767225600000])
  back = await post('/trash/restore', { file: gone.file, name: '未命名画布' })
  assert.deepEqual([back.meta.id, back.meta.name], ['old-board', '未命名画布'])
  for (const file of ['../index.json', '../../jobs-1767225600000.json', 'x/../y-1767225600000.json', 'a-1767225600000.meta.json', '', null, { a: 1 }]) assert.equal((await post('/trash/restore', { file })).status, 400, String(file))
  const foreign = await fetch(`${base}/trash/restore`, { method: 'POST', body: JSON.stringify({ file: 'a-1767225600000.json' }) })
  assert.equal(foreign.status, 403)
  await post('/boards/index', {})
  assert.ok(Array.isArray((await get('/boards')).boards))
})

test('a canvas is never lost when the list cannot be written', async () => {
  const index = path.join(data, 'boards', 'index.json')
  const broken = async (run) => { // a folder in its place: the list can be neither read nor replaced
    const text = fs.readFileSync(index)
    fs.renameSync(index, `${index}.kept`); fs.mkdirSync(path.join(index, 'x'), { recursive: true })
    try { return await run() } finally { fs.rmSync(index, { recursive: true }); fs.writeFileSync(index, text); fs.rmSync(`${index}.kept`) }
  }
  await post('/boards/safe-1', { name: 'Safe', doc: { version: 2, notes: [], edges: [] } })
  assert.ok((await broken(() => post('/boards/safe-1/delete', {}))).status >= 500)
  assert.equal((await get('/boards/safe-1')).meta.name, 'Safe')
  await post('/boards/safe-1/delete', {})
  const find = async () => (await get('/trash')).boards.find((b) => b.name === 'Safe')
  const gone = await find()
  assert.ok((await broken(() => post('/trash/restore', { file: gone.file }))).status >= 500)
  assert.deepEqual(await find(), gone)
  assert.equal((await post('/trash/restore', { file: gone.file })).meta.id, 'safe-1')
})

test('pictures and clips stored on their side are measured as they are shown', { skip: !ffmpeg && 'ffmpeg is not installed' }, async () => {
  const at = (name) => path.join(data, 'media', name)
  const ff = (...args) => spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args])
  ff('-f', 'lavfi', '-i', 'color=red:s=640x480', '-frames:v', '1', at('flat.jpg'))
  const jpg = fs.readFileSync(at('flat.jpg'))
  const turn = Buffer.from('ffe1' + '0022' + '457869660000' + '49492a0008000000' + '0100' + '1201' + '0300' + '01000000' + '06000000' + '00000000', 'hex') // EXIF orientation 6, as a phone writes it
  fs.writeFileSync(at('phone.jpg'), Buffer.concat([jpg.subarray(0, 2), turn, jpg.subarray(2)]))
  ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:d=1', '-pix_fmt', 'yuv420p', at('flat.mp4'))
  ff('-display_rotation', '90', '-i', at('flat.mp4'), '-c', 'copy', at('phone.mp4'))
  const check = async (what, ratio) => { reset(); replies.push('{"criteria":[{"index":0,"score":9}]}'); const [c] = (await post('/review', { model: 'm', audio: false, ...what, criteria: [{ text: 'a' }], want: { ratio } })).checks; return [c.ok, c.got] }
  assert.deepEqual(await check({ image: '/media/phone.jpg' }, '3:4'), [true, '480×640'])
  assert.deepEqual(await check({ image: '/media/flat.jpg' }, '4:3'), [true, '640×480'])
  assert.deepEqual(await check({ video: '/media/phone.mp4' }, '9:16'), [true, '360×640'])
  assert.deepEqual(await check({ video: '/media/flat.mp4' }, '16:9'), [true, '640×360'])
})
