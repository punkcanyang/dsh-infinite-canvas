// Packing a canvas with its media, unpacking it elsewhere, and clearing out media that nothing uses. No model is called.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { Readable } from 'node:stream'
import { apply } from '../index.js'
import { zip } from '../archive.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-media-'))
const places = []
/** A computer of its own: the Host half with its own folders. */
async function computer(name) {
  const home = path.join(root, name)
  const dirs = { mediaDir: path.join(home, 'media'), boardsDir: path.join(home, 'boards'), jobsDir: path.join(home, 'jobs') }
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true })
  let handler
  apply({ effect: (f) => f(), webServer: { register: (r) => { handler = r.handler } } }, { baseURL: 'http://127.0.0.1:9', trash: false, ...dirs })
  const server = http.createServer((q, s) => handler(q, s))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  places.push(server)
  const url = `http://127.0.0.1:${server.address().port}/api/infinite-canvas`
  const post = async (p, body, headers) => { const r = await fetch(url + p, { method: 'POST', headers: { 'x-infinite-canvas': '1', ...headers }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }); return { status: r.status, ...(await r.json()) } }
  return {
    ...dirs, url, post, get: async (p) => (await fetch(url + p)).json(),
    put: (file, content, hoursOld = 5) => { fs.writeFileSync(path.join(dirs.mediaDir, file), content); const at = Date.now() / 1000 - hoursOld * 3600; fs.utimesSync(path.join(dirs.mediaDir, file), at, at) },
    files: () => fs.readdirSync(dirs.mediaDir).filter((f) => f !== '.trash').sort(),
    async packed(body) { const made = await post('/pack', body); const r = await fetch(`${url}/pack/${made.token}`); return { ...made, length: Number(r.headers.get('content-length')), type: r.headers.get('content-disposition'), bytes: Buffer.from(await r.arrayBuffer()) } },
  }
}
let a
let b
before(async () => { [a, b] = [await computer('a'), await computer('b')] })
after(() => { for (const s of places) { s.closeAllConnections(); s.close() } fs.rmSync(root, { recursive: true, force: true }) })

const M = '/api/infinite-canvas/media/'
const PNG = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, n)])
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), randomBytes(300000)])
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(99, 7)]) // says no more about itself than a video does
const image = (id, ...names) => ({ id, type: 'image', params: {}, outputs: { image: { type: 'image', urls: names.map((n) => M + n) } }, status: 'done', key: `k-${id}` })
const doc = (...notes) => ({ version: 2, notes, edges: [], view: { x: 0, y: 0, scale: 1 } })
const pack = async (files) => { const chunks = []; for await (const c of Readable.from(zip(files).bytes())) chunks.push(c); return Buffer.concat(chunks) }
const canvas = (d, name = 'x') => ({ name: 'canvas.json', text: JSON.stringify({ kind: 'dsh-infinite-canvas', name, doc: d }) })

test('a canvas arrives on another computer with everything it shows', async () => {
  a.put('a1-00000001.png', PNG(1)); a.put('a2-00000002.png', PNG(2)); a.put('video-j1.mp4', MP4); a.put('s1-00000003.m4a', M4A); a.put('film-x.srt', '1\n00:00:00,000 --> 00:00:01,000\n你好\n'); a.put('other.png', PNG(9))
  const d = doc({ ...image('i', 'a1-00000001.png', 'a2-00000002.png'), results: [{ value: { type: 'image', urls: [`${M}gone.png`] } }] },
    { id: 'v', type: 'video', params: {}, outputs: { video: { type: 'video', url: `${M}video-j1.mp4` } } }, { id: 's', type: 'audio', params: { url: `${M}s1-00000003.m4a` } }, { id: 't', type: 'note', text: `see ${M}other.png`, srt: `${M}film-x.srt` })
  const made = await a.packed({ name: '咖啡 / 店', doc: d })
  assert.deepEqual([made.files, made.missing, made.length, made.bytes.length], [5, 1, made.size, made.size])
  assert.match(made.type, /filename\*=UTF-8''%E5%92%96%E5%95%A1%20_%20%E5%BA%97\.canvas\.zip$/)
  // Any other program can open it.
  const file = path.join(root, 'made.zip'); fs.writeFileSync(file, made.bytes)
  const checked = spawnSync('unzip', ['-t', file]); if (!checked.error) assert.equal(checked.status, 0, String(checked.stdout))
  const got = await b.post('/unpack', made.bytes)
  assert.deepEqual([got.status, got.name, got.added, got.missing, got.doc], [200, '咖啡 / 店', 5, 1, d])
  for (const name of b.files()) assert.deepEqual(fs.readFileSync(path.join(b.mediaDir, name)), fs.readFileSync(path.join(a.mediaDir, name)), name)
  const once = b.files()
  const again = await b.post('/unpack', made.bytes)
  assert.deepEqual([again.added, again.doc, b.files()], [0, d, once], 'what is there already is not stored twice')
})

test('another file of the same name is neither overwritten nor shown in its place', async () => {
  b.put('same.png', PNG(1))
  const got = await b.post('/unpack', await pack([canvas(doc(image('i', 'same.png', 'same.png'))), { name: 'media/same.png', text: PNG(5) }]))
  const [one, two] = got.doc.notes[0].outputs.image.urls
  assert.ok(one === two && one !== `${M}same.png`)
  assert.deepEqual([fs.readFileSync(path.join(b.mediaDir, 'same.png')), fs.readFileSync(path.join(b.mediaDir, one.slice(M.length)))], [PNG(1), PNG(5)])
})

test('a pack made again by hand works: deflated, in a folder, with other files beside', async (t) => {
  if (spawnSync('zip', ['-v']).error) return t.skip('zip is not installed')
  const at = path.join(root, 'hand', 'my canvas')
  fs.mkdirSync(path.join(at, 'media'), { recursive: true })
  fs.writeFileSync(path.join(at, 'canvas.json'), canvas(doc(image('i', 'hand.png')), 'by hand').text)
  fs.writeFileSync(path.join(at, 'media', 'hand.png'), PNG(7)); fs.writeFileSync(path.join(at, 'notes.txt'), 'x')
  spawnSync('zip', ['-9', '-r', '../hand.zip', 'my canvas'], { cwd: path.join(root, 'hand') })
  const got = await b.post('/unpack', fs.readFileSync(path.join(root, 'hand.zip')))
  assert.deepEqual([got.name, got.added, got.missing], ['by hand', 1, 0])
  assert.deepEqual(fs.readFileSync(path.join(b.mediaDir, 'hand.png')), PNG(7))
})

test('a pack from a stranger brings in media and nothing else', async () => {
  const before = b.files()
  const names = ['page.html', '../../evil.png', 'film-0123456789abcdef01234567.json', 'fake.png', 'x.part', 'liar.png']
  const got = await b.post('/unpack', await pack([canvas(doc(image('i', ...names))), { name: 'media/page.html', text: '<script>' }, { name: '../../evil.png', text: PNG(1) }, { name: 'media/../../evil.png', text: PNG(1) },
    { name: 'media/film-0123456789abcdef01234567.json', text: '{}' }, { name: 'media/fake.png', text: '<html>' }, { name: 'media/x.part', text: PNG(1) }, { name: 'media/liar.png', text: MP4 }, { name: 'media/unused.png', text: PNG(3) }]))
  assert.equal(got.status, 200)
  const added = b.files().filter((f) => !before.includes(f))
  assert.equal(added.length, 1)
  assert.match(added[0], /\.mp4$/, 'called what it is')
  assert.ok(!fs.existsSync(path.join(root, 'evil.png')) && !fs.existsSync(path.join(root, 'b', 'evil.png')))
})

test('a broken pack is refused and leaves nothing behind', async () => {
  const before = b.files()
  const good = await pack([canvas(doc(image('i', 'n1.png', 'n2.png'))), { name: 'media/n1.png', text: PNG(1) }, { name: 'media/n2.png', text: PNG(2) }])
  const flipped = Buffer.from(good); flipped[good.lastIndexOf(PNG(2)) + 20] ^= 1
  const bomb = Buffer.from(good); const entry = bomb.lastIndexOf('media/n2.png') - 46; bomb.writeUInt32LE(5, entry + 24)
  for (const [bytes, what] of [[good.subarray(0, good.length - 30), 'cut off'], [good.subarray(200), 'no start'], [flipped, 'changed'], [bomb, 'size'], [Buffer.from('PK nothing'), 'not a zip'], [await pack([{ name: 'a.txt', text: 'x' }]), 'no canvas'], [await pack([{ name: 'canvas.json', text: '{"notes":' }]), 'damaged canvas']]) {
    const r = await b.post('/unpack', Buffer.from(bytes))
    assert.deepEqual([r.status, r.code], [400, 'bad-pack'], what)
  }
  assert.deepEqual(b.files(), before)
  assert.equal((await fetch(`${b.url}/unpack`, { method: 'POST', body: good })).status, 403)
  assert.equal((await fetch(`${b.url}/pack/nope`)).status, 404)
})

test('only what nothing uses can be cleared out', async () => {
  const c = await computer('c')
  const film = 'film-0123456789abcdef01234567'
  for (const name of ['used.png', 'old-result.png', 'deleted.png', 'idle.png', 'idle2.mp4', 'video-job_1.mp4', 'video-job2.mp4', `${film}.mp4`, `${film}-aaaaaaaaaaaa.srt`, `${film}-bbbbbbbbbbbb.srt`, `${film}.json`, 'film-ffffffffffffffffffffffff.mp4', 'film-ffffffffffffffffffffffff.json', 'notes.txt']) c.put(name, PNG(1))
  c.put('new.png', PNG(1), 0)
  fs.writeFileSync(path.join(c.jobsDir, 'request-22.json'), '{"id":"job2"}')
  await c.post('/boards/b1', { name: 'B1', doc: doc({ ...image('i', 'used.png'), results: [{ value: { urls: [`${M}old-result.png`] } }] }, { id: 'f', type: 'film', outputs: { srt: { url: `${M}${film}-aaaaaaaaaaaa.srt` } } },
    { id: 'v', type: 'video', job: { rid: 'request-11', id: 'job/1' } }, { id: 'v2', type: 'video', job: { rid: 'request-22' } }) })
  await c.post('/boards/b2', { name: 'B2', doc: doc(image('i', 'deleted.png')) }); await c.post('/boards/b2/delete', {})
  const state = Object.fromEntries((await c.get('/media')).items.map((x) => [x.name, x.state]))
  assert.deepEqual(state, { 'used.png': 'used', 'old-result.png': 'used', 'deleted.png': 'deleted', 'idle.png': 'unused', 'idle2.mp4': 'unused', 'video-job_1.mp4': 'used', 'video-job2.mp4': 'used', [`${film}.mp4`]: 'used', 'film-ffffffffffffffffffffffff.mp4': 'unused', 'new.png': 'fresh' })
  const r = await c.post('/media/clean', { names: [...Object.keys(state), '../boards/b1.json', 'notes.txt'] })
  assert.deepEqual([r.moved.sort(), r.folder], [['film-ffffffffffffffffffffffff.mp4', 'idle.png', 'idle2.mp4'], path.join(c.mediaDir, '.trash')])
  assert.deepEqual(fs.readdirSync(path.join(c.mediaDir, '.trash')).sort(), ['film-ffffffffffffffffffffffff.json', 'film-ffffffffffffffffffffffff.mp4', 'idle.png', 'idle2.mp4'])
  assert.ok(['used.png', 'deleted.png', 'new.png', 'notes.txt', `${film}.json`].every((f) => c.files().includes(f)))
  // Used again by the time it is asked for.
  c.put('late.png', PNG(1)); await c.post('/boards/b3', { doc: doc(image('i', 'late.png')) })
  assert.deepEqual((await c.post('/media/clean', { names: ['late.png'] })).moved, [])
  // When a canvas cannot be read nobody knows what it uses. A damaged one still says so itself.
  c.put('hurt.png', PNG(1)); fs.writeFileSync(path.join(c.boardsDir, 'hurt.json'), `{"notes":[{"url":"${M}hurt.png`)
  assert.deepEqual((await c.post('/media/clean', { names: ['hurt.png'] })).moved, [])
  c.put('idle3.png', PNG(1)); fs.chmodSync(path.join(c.boardsDir, 'hurt.json'), 0)
  const blind = await c.post('/media/clean', { names: ['idle3.png'] })
  fs.chmodSync(path.join(c.boardsDir, 'hurt.json'), 0o644)
  if (process.getuid && process.getuid() !== 0) assert.ok(blind.status >= 500 && c.files().includes('idle3.png'))
})

test('without the canvases nobody knows what is used', async () => {
  const d = await computer('d')
  assert.deepEqual((await d.get('/media')).items, [])
  d.put('one.png', PNG(1)); d.put('two.png', PNG(2))
  fs.writeFileSync(path.join(d.boardsDir, 'b1.json'), JSON.stringify({ createdAt: Date.now() - 9 * 36e5, ...doc(image('i', 'one.png')) }))
  assert.equal((await d.get('/media')).doubtful, false)
  // Its disk is not connected.
  fs.renameSync(d.boardsDir, `${d.boardsDir}-away`)
  const r = await d.post('/media/clean', { names: ['one.png', 'two.png'] })
  assert.deepEqual([r.status, r.code, (await d.get('/media')).code], [409, 'no-boards-folder', 'no-boards-folder'])
  // A page that finds nothing begins a canvas of its own, and the folder is there again, without the others.
  await d.post('/boards/new', { doc: doc({ id: 'n', type: 'note', text: 'hi' }) })
  assert.equal((await d.get('/media')).doubtful, true)
  assert.deepEqual(d.files(), ['one.png', 'two.png'])
  // One picture of its own does not make it the right folder.
  d.put('new.png', PNG(3), 0); await d.post('/boards/new2', { doc: doc(image('i', 'new.png')) })
  assert.equal((await d.get('/media')).doubtful, true)
  // A canvas by any name counts.
  fs.writeFileSync(path.join(d.boardsDir, 'story.meta.json'), JSON.stringify(doc(image('i', 'two.png'))))
  assert.equal((await d.get('/media')).items.find((x) => x.name === 'two.png').state, 'used')
})

test('what was given out again a moment ago is not cleared out', async () => {
  const e = await computer('e')
  for (const n of ['had.png', 'here.png', 'idle.png']) e.put(n, PNG(n.length))
  const got = await e.post('/unpack', await pack([canvas(doc(image('i', 'had.png', 'here.png'))), { name: 'media/had.png', text: PNG(7) }]))
  assert.deepEqual([got.added, got.missing], [0, 0])
  await e.post('/boards/x', { doc: doc() })
  assert.deepEqual((await e.post('/media/clean', { names: ['had.png', 'here.png', 'idle.png'] })).moved, ['idle.png'])
})

test('a file that cannot be moved keeps no other one from going', async (t) => {
  if (process.platform !== 'darwin') return t.skip('locks a file the way the Finder does')
  const f = await computer('f')
  await f.post('/boards/x', { doc: doc() })
  for (const n of ['a.png', 'b.png', 'c.png']) f.put(n, PNG(1))
  spawnSync('chflags', ['uchg', path.join(f.mediaDir, 'b.png')])
  const r = await f.post('/media/clean', { names: ['a.png', 'b.png', 'c.png'] })
  const again = await f.post('/media/clean', { names: ['b.png'] })
  spawnSync('chflags', ['nouchg', path.join(f.mediaDir, 'b.png')])
  assert.deepEqual([r.moved.sort(), r.stuck, f.files()], [['a.png', 'c.png'], 1, ['b.png']])
  assert.deepEqual([again.moved, again.stuck, again.folder], [[], 1, null])
})

test('small oddities of packs do not stop them', async () => {
  const g = await computer('g')
  // A video that is kept as .mp4 and is none keeps its name, and is not stored again each time.
  const mov = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), Buffer.alloc(200, 3)])
  g.put('video-q.mp4', mov)
  const d = doc({ id: 'v', type: 'video', params: {}, outputs: { video: { type: 'video', url: `${M}video-q.mp4` } } })
  const made = await g.packed({ name: `${'x'.repeat(79)}😀`, doc: d })
  assert.equal(made.bytes.length, made.size)
  for (const at of [g, await computer('h')]) {
    const first = await at.post('/unpack', made.bytes)
    const second = await at.post('/unpack', made.bytes)
    assert.deepEqual([first.doc, second.doc, second.added, at.files()], [d, d, 0, ['video-q.mp4']])
  }
  const marked = await g.post('/unpack', await pack([{ name: 'canvas.json', text: `\uFEFF${canvas(d, 'm').text}` }]))
  assert.deepEqual([marked.status, marked.name], [200, 'm'])
  assert.ok((await g.post('/boards/long', { name: `${'x'.repeat(79)}😀`, doc: d })).meta.name.isWellFormed())
})

test('a canvas that is out of reach keeps everything where it is, until it is deleted', async () => {
  const k = await computer('k')
  await k.post('/boards/x', { doc: doc(image('i', 'x.png')) }); k.put('x.png', PNG(1)); k.put('far.png', PNG(2))
  const far = path.join(root, 'far.json'); fs.writeFileSync(far, JSON.stringify(doc(image('i', 'far.png')))); fs.symlinkSync(far, path.join(k.boardsDir, 'far.json'))
  const state = async () => ((await k.get('/media')).items || []).map((x) => x.state).join()
  assert.equal(await state(), 'used,used')
  fs.renameSync(far, `${far}.away`)
  assert.ok((await k.post('/media/clean', { names: ['far.png'] })).status >= 400)
  assert.ok(k.files().includes('far.png'))
  await k.post('/boards/far/delete', {})
  assert.deepEqual((await k.get('/media')).items.map((x) => x.state).sort(), ['unused', 'used'])
  assert.ok(fs.existsSync(`${far}.away`))
})

test('canvases of earlier versions keep the day they were made, so their old media raise no doubt', async () => {
  const k = await computer('old')
  const made = Date.now() - 240 * 36e5
  for (const id of ['o1', 'o2']) fs.writeFileSync(path.join(k.boardsDir, `${id}.json`), JSON.stringify(doc(image('i', 'in.png'))))
  fs.writeFileSync(path.join(k.boardsDir, 'index.json'), JSON.stringify({ version: 1, boards: ['o1', 'o2'].map((id) => ({ id, name: id, createdAt: made, updatedAt: made, nodes: 1, edges: 0 })) }))
  k.put('in.png', PNG(1)); k.put('left.png', PNG(2), 30)
  const dates = async () => (await k.get('/boards')).boards.map((x) => x.createdAt)
  assert.deepEqual(await dates(), [made, made])
  await k.post('/boards/o1', { view: { x: 9, y: 9, scale: 1 } })
  const o2 = await k.get('/boards/o2'); assert.equal((await k.post('/boards/o2', { doc: doc({ id: 't', type: 'note', text: 'x', x: 0, y: 0, w: 9, h: 9 }, image('i', 'in.png')), base: o2.rev })).status, 200)
  assert.deepEqual([await dates(), (await k.get('/media')).doubtful], [[made, made], false])
  await k.post('/boards/o1/delete', {}); await k.post('/trash/restore', { file: (await k.get('/trash')).boards[0].file })
  assert.deepEqual(await dates(), [made, made])
})

test('a dead link among the deleted canvases does not stand in the way', async () => {
  const k = await computer('dead')
  await k.post('/boards/x', { doc: doc(image('i', 'x.png')) }); k.put('x.png', PNG(1)); k.put('y.png', PNG(2))
  fs.mkdirSync(path.join(k.boardsDir, '.trash'), { recursive: true }); fs.symlinkSync('nowhere.json', path.join(k.boardsDir, '.trash', `z-${Date.now()}.json`))
  assert.deepEqual((await k.get('/media')).items.map((x) => x.state).sort(), ['unused', 'used'])
})
