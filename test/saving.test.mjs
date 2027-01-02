// Two windows of the browser half against the real Host half, with the files in a folder of their own. No model is called.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-saving-'))
const dir = path.join(home, 'infinite-canvas', 'boards')
const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const tick = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (check, label = 'condition') => { for (let i = 0; i < 400; i += 1) { if (await check()) return; await tick(5) } throw new Error(`timed out waiting for ${label}`) }
let server
let base
before(async () => {
  process.env.DSH_HOME = home
  let handler
  apply({ effect: (f) => f(), webServer: { register: (r) => { handler = r.handler } } }, { baseURL: 'http://127.0.0.1:9', trash: false })
  server = http.createServer((q, s) => handler(q, s))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(home, { recursive: true, force: true }) })

const api = async (p, body) => { const r = await fetch(`${base}/api/infinite-canvas${p}`, body && { method: 'POST', headers: { 'x-infinite-canvas': '1' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) } }
const note = (id, text, more) => ({ id, type: 'note', text, x: 0, y: 0, w: 200, h: 120, ...more })
const doc = (...notes) => ({ version: 2, notes, edges: [], view: { x: 0, y: 0, scale: 1 } })
const onDisk = (file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
const listed = async () => (await api('/boards')).boards
const textsOf = (d) => d.notes.map((n) => n.text)

/** A browser window with a page of its own. `net` may hold back, drop or answer a request. */
function openWindow(net = {}) {
  const storage = {}
  const sent = []
  let mod
  const window = {
    __IC_TEST__: true,
    localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = v }, removeItem: (k) => { delete storage[k] } },
    __ModuleLoader__: { load(m) { mod = m } },
  }
  const go = async (url, opts = {}) => {
    const call = { path: String(url).replace('/api/infinite-canvas', ''), body: typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined }
    sent.push(call)
    const made = net.before && await net.before(call)
    if (made) return made
    const res = await fetch(base + url, opts)
    if (net.after) await net.after(call, res)
    return res
  }
  const sooner = (fn, ms, ...rest) => setTimeout(fn, ms >= 1e5 ? ms : Math.min(ms || 0, 8), ...rest)
  new Function('window', 'fetch', 'setTimeout', source)(window, go, sooner)
  mod.factory(() => ({ createElement() {} }))
  const T = window.__IC_TEST__
  const boards = T.createBoards((k) => k, T.createStore(() => ({ status: 'idle' })))
  return {
    T, boards, sent, net,
    async open(id) { await boards.start(); boards.open(id); const inst = boards.instance(id); await until(() => inst.state.get().status === 'ready', 'the canvas'); return inst },
    write: (inst, id, text) => inst.engine.edit(id, { text }),
    saves: () => sent.filter((c) => /^\/boards\/[\w-]+$/.test(c.path) && c.body && c.body.doc),
  }
}
const clash = (inst) => inst.state.get().clash
async function two(id, ...notes) {
  await api(`/boards/${id}`, { name: id, doc: doc(...notes) })
  const [a, b] = [openWindow(), openWindow()]
  return { a, b, ia: await a.open(id), ib: await b.open(id) }
}

test('two windows that save one after the other: nothing disappears unseen, and both can be kept', async () => {
  const { a, b, ia, ib } = await two('both', note('n', '0'))
  a.write(ia, 'n', 'from a'); await ia.flush()
  b.write(ib, 'n', 'from b'); assert.equal(await ib.flush(), false)
  assert.equal(clash(ib), 'changed')
  assert.deepEqual(textsOf(onDisk('both.json')), ['from a'])
  const count = b.saves().length
  b.write(ib, 'n', 'from b, more'); await tick(40)
  assert.equal(b.saves().length, count, 'nothing is tried again until somebody has decided')
  await b.boards.keepMine('both')
  const { open, active } = b.boards.tabs.get()
  assert.equal(open[open.indexOf('both') + 1], active)
  assert.equal(b.boards.instance(active), ib, 'the window goes on with what it had')
  assert.equal(clash(ib), null)
  assert.deepEqual([textsOf(onDisk('both.json')), textsOf(onDisk(`${active}.json`))], [['from a'], ['from b, more']])
  b.write(ib, 'n', 'later'); await ib.flush()
  assert.deepEqual([textsOf(onDisk('both.json')), textsOf(onDisk(`${active}.json`))], [['from a'], ['later']])
  const again = b.boards.instance('both'); await until(() => again.state.get().status === 'ready')
  assert.deepEqual(textsOf(again.store.get()), ['from a'])
})

test('the newer version can be loaded instead, and is what the window saves from then on', async () => {
  const { a, b, ia, ib } = await two('theirs', note('n', '0'))
  a.write(ia, 'n', 'one'); await ia.flush()
  b.write(ib, 'n', 'x'); await ib.flush()
  a.write(ia, 'n', 'two'); await ia.flush()
  await b.boards.takeTheirs('theirs')
  const now = b.boards.instance('theirs')
  assert.notEqual(now, ib)
  assert.deepEqual([textsOf(now.store.get()), clash(now)], [['two'], null])
  b.write(now, 'n', 'three'); assert.equal(await now.flush(), true)
  assert.deepEqual(textsOf(onDisk('theirs.json')), ['three'])
  ib.engine.update('n', { text: 'ghost' }); await tick(30)
  assert.deepEqual(textsOf(onDisk('theirs.json')), ['three'])
})

test('looking, opening and bringing a node to the front are nobody\'s business', async () => {
  const { a, b, ia, ib } = await two('look', note('n', '0'), note('m', '1'), { id: 'v', type: 'llm', status: 'running', params: {}, outputs: {}, x: 0, y: 0, w: 300, h: 300 })
  assert.equal(ib.store.get().notes[2].status, 'interrupted')
  await tick(40)
  assert.equal(a.saves().length + b.saves().length, 0, 'opening saves nothing')
  assert.equal(onDisk('look.json').notes[2].status, 'running')
  ib.store.set((d) => ({ ...d, view: { x: 5, y: 6, scale: 2 } })); await ib.flush()
  assert.deepEqual([b.saves().length, onDisk('look.json').view], [0, { x: 5, y: 6, scale: 2 }])
  a.write(ia, 'n', 'a'); assert.equal(await ia.flush(), true, 'the other window can still save')
  const was = onDisk('look.json')
  ib.store.set((d) => ({ ...d, notes: d.notes.map((n) => (n.id === 'm' ? { ...n, z: 9 } : n)) })); await ib.flush()
  assert.deepEqual([b.saves().length, onDisk('look.json')], [0, { ...was, view: { x: 5, y: 6, scale: 2 }, notes: was.notes.map((n) => (n.id === 'm' ? { ...n, z: 9 } : n)) }])
  await ib.check()
  const now = b.boards.instance('look')
  assert.deepEqual([clash(ib), textsOf(now.store.get())[0], now.store.get().view], [null, 'a', { x: 5, y: 6, scale: 2 }])
  a.write(ia, 'n', 'a2'); assert.equal(await ia.flush(), true, 'and still can after that')
})

test('a window that is looked at again has what was changed elsewhere, unless it has changes of its own', async () => {
  const { a, b, ia, ib } = await two('back', note('n', '0'))
  a.write(ia, 'n', 'new'); await ia.flush()
  b.boards.checkAll(); await until(() => b.boards.instance('back') !== ib)
  assert.deepEqual(textsOf(b.boards.instance('back').store.get()), ['new'])
  const sent = a.sent.length
  a.boards.checkAll(); await until(() => a.sent.length > sent); await tick(10)
  assert.equal(a.boards.instance('back'), ia, 'its own version is the one in the folder')
  a.write(ia, 'n', 'newer'); await ia.flush()
  const was = b.boards.instance('back')
  b.write(was, 'n', 'mine'); await was.check(); await was.flush()
  assert.deepEqual([textsOf(was.store.get()), clash(was)], [['mine'], 'changed'])
})

test('one window never gets in its own way', async () => {
  let slow = true
  const w = openWindow({ after: async (c) => { if (slow && c.body && c.body.doc) { slow = false; await tick(40) } } })
  await api('/boards/alone', { name: 'alone', doc: doc(note('n', '0')) })
  const inst = await w.open('alone')
  w.write(inst, 'n', '1'); const first = inst.flush(); await tick(5)
  w.write(inst, 'n', '2'); const second = inst.flush()
  await w.boards.rename('alone', 'another name')
  assert.deepEqual([await first, await second], [true, true])
  w.write(inst, 'n', '3'); assert.equal(await inst.flush(), true)
  assert.deepEqual([onDisk('alone.json').name, textsOf(onDisk('alone.json')), clash(inst)], ['another name', ['3'], null])
})

test('a save whose answer got lost is recognised', async () => {
  let lose = true
  const w = openWindow({ after: (c) => { if (lose && c.body && c.body.doc) { lose = false; throw new TypeError('network') } } })
  await api('/boards/lost', { name: 'lost', doc: doc(note('n', '0')) })
  const inst = await w.open('lost')
  w.write(inst, 'n', '1'); assert.equal(await inst.flush(), false)
  assert.deepEqual(textsOf(onDisk('lost.json')), ['1'])
  w.write(inst, 'n', '2'); assert.equal(await inst.flush(), true)
  assert.deepEqual([textsOf(onDisk('lost.json')), clash(inst)], [['2'], null])
})

test('closing a window in the middle of a save leaves one canvas with the last state', async () => {
  const w = openWindow({ before: async (c) => { if (c.body && c.body.doc && !c.body.copyAs) await tick(30) } })
  await api('/boards/leave', { name: 'leave', doc: doc(note('n', '0')) })
  const inst = await w.open('leave')
  w.write(inst, 'n', '1'); inst.flush(); await tick(5)
  w.write(inst, 'n', '2'); w.boards.disposeAll(); await tick(80)
  assert.deepEqual([textsOf(onDisk('leave.json')), (await listed()).filter((b) => b.name.startsWith('leave')).length], [['2'], 1])
})

test('closing a window that nobody can be asked about any more keeps its version as a copy', async () => {
  for (const asked of [false, true]) {
    const id = `close-${asked}`
    const { a, b, ia, ib } = await two(id, note('n', '0'))
    a.write(ia, 'n', 'a'); await ia.flush()
    b.write(ib, 'n', 'b'); if (asked) await ib.flush()
    assert.equal(b.boards.unsaved(), asked)
    await Promise.all([ib.dispose()])
    const copies = (await listed()).filter((x) => x.name === `${id} unsavedCopy`)
    assert.equal(copies.length, 1)
    assert.deepEqual([textsOf(onDisk(`${id}.json`)), textsOf(onDisk(`${copies[0].id}.json`))], [['a'], ['b']])
  }
  // Nothing of its own: no copy.
  const { a, ia, ib } = await two('close-none', note('n', '0'))
  a.write(ia, 'n', 'a'); await ia.flush()
  ib.store.set((d) => ({ ...d, view: { x: 1, y: 1, scale: 1 } })); await ib.dispose()
  assert.equal((await listed()).filter((x) => x.name.startsWith('close-none')).length, 1)
  assert.deepEqual(textsOf(onDisk('close-none.json')), ['a'])
})

test('a canvas deleted elsewhere does not come back by itself', async () => {
  const { a, b, ib } = await two('gone', note('n', '0'))
  await a.boards.remove('gone')
  b.write(ib, 'n', 'mine'); assert.equal(await ib.flush(), false)
  assert.deepEqual([clash(ib), fs.existsSync(path.join(dir, 'gone.json'))], ['gone', false])
  await b.boards.keepMine('gone')
  const { open, active } = b.boards.tabs.get()
  assert.ok(!open.includes('gone'))
  assert.deepEqual(textsOf(onDisk(`${active}.json`)), ['mine'])
  const other = await two('gone-2', note('n', '0'))
  await other.a.boards.remove('gone-2')
  await other.ib.check()
  assert.equal(clash(other.ib), 'gone')
  await other.b.boards.takeTheirs('gone-2')
  assert.ok(!other.b.boards.tabs.get().open.includes('gone-2'))
  assert.ok(!fs.existsSync(path.join(dir, 'gone-2.json')))
})

test('deleting a canvas while two versions of it are waiting for a decision keeps both', async () => {
  const { a, b, ia, ib } = await two('del', note('n', '0'))
  a.write(ia, 'n', 'a'); await ia.flush()
  b.write(ib, 'n', 'b'); await ib.flush()
  await b.boards.remove('del')
  assert.equal((await listed()).filter((x) => x.name.startsWith('del')).length, 0)
  const gone = (await api('/trash')).boards.filter((x) => x.name.startsWith('del'))
  assert.deepEqual(gone.map((x) => textsOf(JSON.parse(fs.readFileSync(path.join(dir, '.trash', x.file)))).join()).sort(), ['a', 'b'])
})

const JOB = { id: 'v', type: 'video', status: 'running', params: { prompt: 'x', model: 'm' }, outputs: {}, job: { rid: 'request-1', id: 'job1' }, x: 0, y: 0, w: 300, h: 300 }
const arrives = (c) => (c.path.startsWith('/video/') ? new Response(JSON.stringify({ status: 'completed', url: '/api/infinite-canvas/media/v1.mp4' })) : null)
test('a video that two windows wait for is no reason to ask anybody', async () => {
  await api('/boards/wait', { name: 'wait', doc: doc(note('n', '0'), JOB) })
  const [a, b] = [openWindow({ before: arrives }), openWindow({ before: arrives })]
  a.T.FETCHED.wait = 1; b.T.FETCHED.wait = 1
  const [ia, ib] = [await a.open('wait'), await b.open('wait')]
  const has = (inst) => (inst.store.get().notes[1].outputs.video || {}).url
  await until(() => has(ia) && has(ib))
  await tick(60)
  assert.deepEqual([clash(ia), clash(ib)], [null, null])
  assert.ok(onDisk('wait.json').notes[1].outputs.video, 'and it is saved in the end')
  a.write(a.boards.instance('wait'), 'n', 'a'); assert.equal(await a.boards.instance('wait').flush(), true)
})

test('while a decision is open no video is asked for, and nothing already running is lost', async () => {
  const notes = [note('n', '0'), { ...JOB, status: 'idle', job: undefined }]
  await api('/boards/pay', { name: 'pay', doc: doc(...notes) })
  const [a, b] = [openWindow(), openWindow({ before: (c) => (c.path === '/models' ? new Response('{"video":[]}') : arrives(c)) })]
  const [ia, ib] = [await a.open('pay'), await b.open('pay')]
  a.write(ia, 'n', 'a'); await ia.flush()
  await ib.engine.runAll()
  assert.equal(b.sent.filter((c) => c.path === '/video').length, 0)
  assert.equal(clash(ib), 'changed')
})

test('the folder is what counts: files put there by hand show, and a damaged list loses nothing', async () => {
  await api('/boards/kept', { name: '咖啡店', doc: doc(note('n', '0')) })
  fs.writeFileSync(path.join(dir, '朋友的 画布.canvas.json'), JSON.stringify({ kind: 'dsh-infinite-canvas', name: '朋友的画布', doc: doc(note('n', 'hi')) }))
  fs.writeFileSync(path.join(dir, 'plain.json'), `\uFEFF${JSON.stringify(doc(note('n', 'p')))}`)
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"not a canvas"}')
  fs.writeFileSync(path.join(dir, 'abcdefgmx9pjfc0.json'), JSON.stringify(doc(note('n', '\n第一行\n二'))))
  const find = async (name) => (await listed()).find((b) => b.name === name)
  const friend = await find('朋友的画布')
  assert.deepEqual([friend.nodes, !!(await find('plain')), !!(await find('package')), (await listed()).find((b) => b.id === 'abcdefgmx9pjfc0').hint], [1, true, false, '第一行'])
  // It is a canvas like any other, and stays in its file.
  let got = await api(`/boards/${friend.id}`)
  assert.deepEqual(textsOf(got.doc), ['hi'])
  const saved = await api(`/boards/${friend.id}`, { base: got.rev, doc: doc(note('n', 'hello')) })
  assert.equal(saved.meta.name, '朋友的画布')
  assert.deepEqual(textsOf(onDisk('朋友的 画布.canvas.json')), ['hello'])
  // The list is damaged, and then somebody saves.
  const before = (await listed()).map((b) => [b.id, b.name]).sort()
  fs.writeFileSync(path.join(dir, 'index.json'), '{"version":1,"boa')
  got = await api('/boards/kept'); await api('/boards/kept', { base: got.rev, doc: doc(note('n', 'x')) })
  assert.deepEqual((await listed()).map((b) => [b.id, b.name]).sort(), before)
  assert.ok(fs.existsSync(path.join(dir, 'index.damaged.bak')))
  // Changed by another program: the page that has it open is told.
  fs.writeFileSync(path.join(dir, 'kept.json'), JSON.stringify({ name: '咖啡店', ...doc(note('n', 'by hand')) }))
  const late = await api('/boards/kept', { base: saved.rev, doc: doc(note('n', 'y')) })
  assert.deepEqual([late.status, late.code, textsOf(late.doc)], [409, 'changed', ['by hand']])
  // Damaged canvases are shown as such, never removed or written over.
  fs.writeFileSync(path.join(dir, 'kept.json'), '{"name":"咖啡店","notes":[')
  const bad = (await listed()).find((b) => b.id === 'kept')
  assert.deepEqual([bad.name, bad.damaged], ['咖啡店', true])
  assert.equal((await api('/boards/kept')).code, 'damaged')
  assert.equal((await api('/boards/kept', { doc: doc() })).status, 409)
  assert.equal(fs.readFileSync(path.join(dir, 'kept.json'), 'utf8'), '{"name":"咖啡店","notes":[')
  // Deleted and brought back.
  await api(`/boards/${friend.id}/delete`, {})
  assert.ok(!fs.existsSync(path.join(dir, '朋友的 画布.canvas.json')))
  const back = await api('/trash/restore', { file: (await api('/trash')).boards.find((b) => b.name === '朋友的画布').file })
  assert.deepEqual([back.meta.name, textsOf((await api(`/boards/${back.meta.id}`)).doc)], ['朋友的画布', ['hello']])
})

test('a list that cannot be written stops nothing', async () => {
  const index = path.join(dir, 'index.json')
  await api('/boards/safe-1', { name: 'Safe', doc: doc() })
  fs.rmSync(index); fs.mkdirSync(path.join(index, 'x'), { recursive: true }) // a folder in its place
  const names = async () => (await listed()).map((b) => b.name)
  const complain = console.error; console.error = () => {}
  try {
    assert.equal((await api('/boards/safe-2', { name: 'Safe too', doc: doc() })).status, 200)
    assert.ok((await names()).includes('Safe too') && (await names()).includes('Safe'))
    await api('/boards/safe-1/delete', {})
    assert.ok(!(await names()).includes('Safe'))
    await api('/trash/restore', { file: (await api('/trash')).boards.find((b) => b.name === 'Safe').file })
    assert.ok((await names()).includes('Safe'))
  } finally { console.error = complain; fs.rmSync(index, { recursive: true }) }
  assert.ok((await names()).includes('Safe'))
})

test('a page from before this version cannot write over anything unseen', async () => {
  await api('/boards/old', { name: 'old', doc: doc(note('n', '0')) })
  const r = await api('/boards/old', { doc: doc(note('n', '1')) })
  assert.deepEqual([r.status, r.code, textsOf(onDisk('old.json'))], [409, 'changed', ['0']])
  assert.equal((await api('/boards/old', { doc: doc(note('n', '0')) })).status, 200, 'the same again is no change')
})

test('bringing back a canvas that was deleted elsewhere keeps what this window had of its own', async () => {
  const { a, b, ib } = await two('back-1', note('n', '0'))
  await a.boards.remove('back-1')
  b.write(ib, 'n', 'long and unsaved'); await ib.flush()
  assert.equal(clash(ib), 'gone')
  await b.boards.refresh() // the library was opened to get there
  await b.boards.restore((await api('/trash')).boards.find((x) => x.name === 'back-1').file, 'back-1')
  const { open, active } = b.boards.tabs.get()
  assert.equal(active, 'back-1')
  const again = b.boards.instance('back-1'); await until(() => again.state.get().status === 'ready')
  assert.deepEqual([textsOf(again.store.get()), clash(again)], [['0'], null])
  const other = open.find((x) => b.boards.instance(x) === ib)
  assert.deepEqual([textsOf(onDisk(`${other}.json`)), onDisk(`${other}.json`).name, clash(ib)], [['long and unsaved'], 'back-1 copySuffix', null])
})

test('a canvas that was deleted elsewhere and brought back can be saved again', async () => {
  const bring = async (w, name) => w.boards.restore((await api('/trash')).boards.find((x) => x.name === name).file, name)
  const one = await two('back-2', note('n', '0'))
  await one.a.boards.remove('back-2'); await one.ib.check(); assert.equal(clash(one.ib), 'gone')
  await bring(one.a, 'back-2'); await one.ib.check()
  assert.equal(clash(one.ib), null)
  one.b.write(one.ib, 'n', 'b'); assert.equal(await one.ib.flush(), true)
  // With something of its own here and something else there, it asks as ever; and throwing away mine is not throwing away the canvas.
  const two2 = await two('back-3', note('n', '0'))
  await two2.a.boards.remove('back-3'); two2.b.write(two2.ib, 'n', 'b'); await two2.ib.flush()
  await bring(two2.a, 'back-3')
  const ia = two2.a.boards.instance('back-3'); await until(() => ia.state.get().status === 'ready')
  two2.a.write(ia, 'n', 'a'); await ia.flush()
  await two2.b.boards.takeTheirs('back-3')
  assert.deepEqual([textsOf(two2.b.boards.instance('back-3').store.get()), two2.b.boards.tabs.get().open.includes('back-3')], [['a'], true])
})

test('a file on its way keeps the canvas it is meant for', async () => {
  const { a, b, ia, ib } = await two('upload', note('n', '0'), { id: 'i', type: 'input.image', params: {}, x: 0, y: 0, w: 260, h: 290 })
  const done = ib.engine.hold()
  a.write(ia, 'n', 'a'); await ia.flush(); await ib.check()
  assert.equal(b.boards.instance('upload'), ib)
  ib.engine.setParams('i', { url: '/api/infinite-canvas/media/x.png' }); done(); done()
  await ib.flush()
  assert.deepEqual([clash(ib), ib.engine.holds()], ['changed', false], 'and then there is something to ask about')
})

test('a video job somebody discarded is saved as discarded at once', async () => {
  await api('/boards/discard', { name: 'discard', doc: doc(note('n', '0'), JOB) })
  const w = openWindow({ before: (c) => (c.path.startsWith('/video/') ? new Response('{"status":"running"}') : null) })
  const inst = await w.open('discard')
  inst.engine.discardJob('v'); assert.equal(await inst.flush(), true)
  assert.equal(onDisk('discard.json').notes[1].job, null)
})

test('undoing a change whose save was never answered is saved as well', async () => {
  let lose = true
  const w = openWindow({ after: (c) => { if (lose && c.body && c.body.doc) { lose = false; throw new TypeError('network') } } })
  await api('/boards/undo', { name: 'undo', doc: doc(note('n', 'good')) })
  const inst = await w.open('undo')
  w.write(inst, 'n', ''); assert.equal(await inst.flush(), false)
  inst.engine.undo()
  assert.deepEqual([textsOf(inst.store.get()), textsOf(onDisk('undo.json')), w.boards.unsaved()], [['good'], [''], true])
  await inst.check(); assert.equal(w.boards.instance('undo'), inst)
  assert.equal(await inst.flush(), true)
  assert.deepEqual([textsOf(onDisk('undo.json')), w.boards.unsaved()], [['good'], false])
})

test('canvases put in the folder in unusual ways are kept as they are', async () => {
  const file = (name) => path.join(dir, name)
  const trashed = async (name) => (await api('/trash')).boards.find((x) => x.name === name)
  // Called like one of the addresses.
  fs.writeFileSync(file('reveal.json'), JSON.stringify({ name: 'R', ...doc(note('n', '0')) }))
  const w = openWindow(); const r = (await listed()).find((x) => x.name === 'R')
  const inst = await w.open(r.id); w.write(inst, 'n', 'mine'); assert.equal(await inst.flush(), true)
  assert.deepEqual(textsOf(onDisk('reveal.json')), ['mine'])
  // Damaged, and in another encoding: it comes back byte for byte, with its name.
  const odd = Buffer.from(`\uFEFF${JSON.stringify(doc(note('n', '咖啡')))}`, 'utf16le')
  fs.writeFileSync(file('odd one.json'), odd)
  await api(`/boards/${(await listed()).find((x) => x.name === 'odd one').id}/delete`, {})
  const back = await api('/trash/restore', { file: (await trashed('odd one')).file })
  assert.deepEqual([back.meta.name, back.meta.damaged, fs.readFileSync(file(`${back.meta.id}.json`)).equals(odd)], ['odd one', true, true])
  assert.equal((await listed()).find((x) => x.id === back.meta.id).name, 'odd one')
  // With a byte order mark.
  fs.writeFileSync(file('marked.json'), `\uFEFF${JSON.stringify(doc(note('n', 'm')))}`)
  await listed(); await api('/boards/marked/delete', {})
  assert.equal((await api('/trash/restore', { file: (await trashed('marked')).file })).meta.name, 'marked')
  // A link to a file in a project: that one is changed, and deleting the canvas leaves it alone.
  const real = path.join(home, 'project.json'); fs.writeFileSync(real, JSON.stringify(doc(note('n', 'p'))))
  fs.symlinkSync('../../project.json', file('linked.json'))
  const got = await api('/boards/linked'); await api('/boards/linked', { base: got.rev, doc: doc(note('n', 'q')) })
  assert.ok(fs.lstatSync(file('linked.json')).isSymbolicLink())
  assert.deepEqual(textsOf(JSON.parse(fs.readFileSync(real, 'utf8'))), ['q'])
  await api('/boards/linked/delete', {})
  assert.ok(fs.existsSync(real) && !fs.existsSync(file('linked.json')))
  const again = await api('/trash/restore', { file: (await trashed('linked')).file })
  assert.deepEqual(textsOf((await api(`/boards/${again.meta.id}`)).doc), ['q'])
})

test('names: none is made up, and one given by an earlier version counts', async () => {
  const index = path.join(dir, 'index.json')
  // No name anywhere: its first note stands in for it, before and after an edit.
  fs.writeFileSync(path.join(dir, 'zyxwvutmx9pjfc0.json'), JSON.stringify(doc(note('n', 'first'))))
  const got = await api('/boards/zyxwvutmx9pjfc0')
  const saved = await api('/boards/zyxwvutmx9pjfc0', { base: got.rev, doc: doc(note('n', 'first'), note('m', '')) })
  assert.deepEqual([saved.meta.name, saved.meta.hint], ['', 'first'])
  fs.writeFileSync(path.join(dir, 'storyboard2026.json'), JSON.stringify(doc(note('n', 'shot'))))
  fs.writeFileSync(path.join(dir, 'newmaterial.json'), JSON.stringify(doc(note('n', 'shot'))))
  for (const id of ['storyboard2026', 'newmaterial']) assert.equal((await listed()).find((x) => x.id === id).name, id)
  // 2.10 renamed one in the list, and saved and duplicated another with the old name still in the file.
  for (const id of ['ren-1', 'ren-2']) await api(`/boards/${id}`, { name: 'First', doc: doc(note('n', id)) })
  const list = JSON.parse(fs.readFileSync(index, 'utf8'))
  const two1 = list.boards.find((x) => x.id === 'ren-2'); list.boards.find((x) => x.id === 'ren-1').name = 'New 1'
  list.boards = [...list.boards.filter((x) => x !== two1), { id: 'ren-2', name: 'New 2', nodes: 1 }, { id: 'ren-3', name: 'New 3', nodes: 1 }]
  for (const id of ['ren-2', 'ren-3']) fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ name: 'First', ...doc(note('n', `${id}!`)) }))
  fs.writeFileSync(index, JSON.stringify(list))
  const names = async () => (await listed()).filter((x) => x.id.startsWith('ren-')).map((x) => x.name).sort()
  assert.deepEqual(await names(), ['New 1', 'New 2', 'New 3'])
  for (const id of ['ren-1', 'ren-2', 'ren-3']) { const g = await api(`/boards/${id}`); await api(`/boards/${id}`, { base: g.rev, doc: doc(note('n', 'later')) }) }
  assert.deepEqual([await names(), onDisk('ren-3.json').name], [['New 1', 'New 2', 'New 3'], 'New 3'])
  // Changed in the file itself, that is the newer one.
  fs.writeFileSync(path.join(dir, 'ren-1.json'), JSON.stringify({ name: 'By hand', ...doc(note('n', 'x')) }))
  assert.ok((await names()).includes('By hand'))
})

test('clicking a node in one window does not stop what another one is running', async () => {
  const at = { x: 0, y: 0, w: 300, h: 300, status: 'idle', outputs: {} }
  await api('/boards/click', { name: 'click', doc: { ...doc(note('n', '0', { z: 3 }), { ...at, id: 't', type: 'llm', params: { prompt: 'x', model: 'm' }, z: 1 }, { ...at, id: 'v', type: 'video', params: { prompt: 'p', model: 'm' }, z: 2 }), edges: [{ id: 'e', from: 't', fromPort: 'text', to: 'v', toPort: 'prompt' }] } })
  let go; const gate = new Promise((r) => { go = r })
  const a = openWindow({ before: async (c) => {
    if (c.path === '/text') { await gate; return new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }) }
    return c.path === '/video' ? new Response('{"id":"job9"}') : arrives(c)
  } })
  const b = openWindow()
  const ia = await a.open('click')
  const run = ia.engine.runAll(); await until(() => a.sent.some((c) => c.path === '/text')); await tick(60)
  const ib = await b.open('click')
  ib.engine.update('t', { z: 9 }); await ib.flush()
  go(); await run; assert.equal(await ia.flush(), true)
  assert.deepEqual([clash(ia), a.sent.filter((c) => c.path === '/video').length, ia.store.get().notes[2].status], [null, 1, 'done'])
  assert.ok(onDisk('click.json').notes[2].outputs.video)
})

test('media that an open canvas, its undo or its video job may still need are not offered for clearing', async () => {
  const media = path.join(home, 'infinite-canvas', 'media'); fs.mkdirSync(media, { recursive: true })
  const put = (name) => { fs.writeFileSync(path.join(media, name), name); const at = Date.now() / 1000 - 9000; fs.utimesSync(path.join(media, name), at, at) }
  for (const name of ['m-undo.png', 'm-idle.png', 'm-late.png', 'video-jobz.mp4']) put(name)
  const at = { params: {}, x: 0, y: 0, w: 260, h: 290 }
  await api('/boards/media', { name: 'media', doc: doc(note('n', '0'), { ...at, id: 'i', type: 'input.image', params: { url: '/api/infinite-canvas/media/m-undo.png' } }, { ...at, id: 'v', type: 'video', status: 'error', outputs: {}, job: { rid: 'request-z', id: 'jobz' } }) })
  const w = openWindow({ before: (c) => (c.path.startsWith('/video/') ? new Response('{"error":"x"}', { status: 400 }) : null) })
  const inst = await w.open('media')
  inst.engine.history.edit((d) => ({ ...d, notes: d.notes.slice(0, 1) })); assert.equal(await inst.flush(), true)
  const states = async () => { await w.boards.loadMedia(); return Object.fromEntries(w.boards.media.get().items.map((x) => [x.name, x.state])) }
  const seen = await states()
  assert.deepEqual([seen['m-undo.png'], seen['video-jobz.mp4'], seen['m-idle.png']], ['open', 'open', 'unused'])
  // Used since the list was shown.
  inst.engine.edit('n', { text: 'x', url: '/api/infinite-canvas/media/m-late.png' })
  await w.boards.cleanMedia(['m-idle.png', 'm-late.png'])
  assert.deepEqual(['m-idle.png', 'm-late.png'].map((n) => fs.existsSync(path.join(media, n))), [false, true])
})

test('what came of an import is there to read later, and one runs at a time', async () => {
  const w = openWindow(); await w.boards.start()
  const file = (text, name) => new File([text], name)
  const good = w.boards.takeIn(file(JSON.stringify({ name: 'taken in', doc: doc(note('n', 'i')) }), 'a.json'))
  assert.equal(w.boards.importing.get().busy, true)
  assert.equal(await w.boards.takeIn(file('{}', 'b.json')), false)
  assert.equal(await good, true)
  assert.equal(await w.boards.takeIn(file('PK broken', 'c.zip')), false)
  assert.ok(w.boards.importing.get().error && !w.boards.importing.get().busy)
  assert.equal((await listed()).filter((x) => x.name === 'taken in').length, 1)
})

test('a video that came in and a click are still no reason to save, in a window that only looks on', async () => {
  await api('/boards/look-2', { name: 'look-2', doc: doc(note('n', '0', { z: 1 }), JOB) })
  const [a, b] = [openWindow({ before: (c) => (c.path.startsWith('/video/') ? new Response('{"status":"running"}') : null) }), openWindow({ before: arrives })]
  b.T.FETCHED.wait = 1e6
  const [ia, ib] = [await a.open('look-2'), await b.open('look-2')]
  await until(() => (ib.store.get().notes[1].outputs.video || {}).url)
  ib.engine.update('n', { z: 9 }); await ib.flush(); await tick(30)
  const sent = b.saves().length
  a.write(ia, 'n', 'a'); const saved = await ia.flush()
  a.boards.disposeAll(); b.boards.disposeAll() // one of them would ask for its video for ever
  assert.deepEqual([sent, saved], [0, true])
})

test('what undo brought back after an unanswered save is not replaced unseen', async () => {
  for (const how of ['again', 'close']) {
    const id = `undo-${how}`
    let [lose, off] = [false, false]
    await api(`/boards/${id}`, { name: id, doc: doc(note('n', 'good'), note('m', '')) })
    const a = openWindow({ before: () => { if (off) throw new TypeError('network') }, after: (c) => { if (lose && c.body && c.body.doc) { off = true; throw new TypeError('network') } } }); const b = openWindow()
    const ia = await a.open(id)
    lose = true; a.write(ia, 'n', ''); await ia.flush()
    const ib = await b.open(id); b.write(ib, 'm', 'b')
    ia.engine.undo(); assert.equal(a.boards.unsaved(), true)
    await ib.flush(); lose = false; off = false
    if (how === 'again') { await ia.flush(); assert.deepEqual([clash(ia), textsOf(ia.store.get())[0]], ['changed', 'good']); assert.equal(a.boards.unsaved(), true) }
    await ia.dispose()
    const all = (await listed()).filter((x) => x.name.startsWith(id)).map((x) => textsOf(onDisk(`${x.id}.json`)).join())
    assert.ok(all.includes('good,') && all.includes(',b'), `${how}: ${all.join(' | ')}`)
  }
})

test('a canvas whose last change cannot be saved is not deleted without it', async () => {
  let cut = false
  const w = openWindow({ before: (c) => { if (cut && c.body && c.body.doc) throw new TypeError('network') } })
  await api('/boards/del-2', { name: 'del-2', doc: doc(note('n', 'old')) })
  const inst = await w.open('del-2')
  cut = true; w.write(inst, 'n', 'an hour of work')
  await assert.rejects(w.boards.remove('del-2'))
  assert.ok(w.boards.tabs.get().open.includes('del-2') && fs.existsSync(path.join(dir, 'del-2.json')))
  cut = false; await w.boards.remove('del-2')
  const gone = (await api('/trash')).boards.find((x) => x.name === 'del-2')
  assert.deepEqual(textsOf(JSON.parse(fs.readFileSync(path.join(dir, '.trash', gone.file), 'utf8'))), ['an hour of work'])
})

test('a video that came in, and whose save failed once, blocks nothing and leaves no copy', async () => {
  for (const how of ['delete', 'close']) {
    const id = `once-${how}`
    let bad = true
    await api(`/boards/${id}`, { name: id, doc: doc(note('n', '0'), JOB) })
    const w = openWindow({ before: (c) => { const v = arrives(c); if (v) return v; if (bad && c.body && c.body.doc) { bad = false; return new Response('{"error":"EIO"}', { status: 500 }) } } })
    w.T.FETCHED.wait = 1e6
    const inst = await w.open(id)
    await until(() => (inst.store.get().notes[1].outputs.video || {}).url)
    await inst.flush({ fetched: true }); assert.equal(bad, false)
    if (how === 'delete') {
      await w.boards.remove(id)
      assert.equal(fs.existsSync(path.join(dir, `${id}.json`)), false)
    } else {
      const now = onDisk(`${id}.json`); now.notes[0].text = 'newer'; fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(now))
      await inst.dispose()
      assert.deepEqual((await listed()).filter((x) => x.name.startsWith(id)).map((x) => textsOf(onDisk(`${x.id}.json`))[0]), ['newer'])
    }
    w.boards.disposeAll()
  }
})

test('what undo brought back is also kept when the canvas was deleted elsewhere meanwhile', async () => {
  for (const how of ['restored', 'closed']) {
    const id = `gone-${how}`
    let phase = ''
    await api(`/boards/${id}`, { name: id, doc: doc(note('n', 'good')) })
    const a = openWindow({ before: (c) => { if (phase === 'down') throw new TypeError('network') }, after: (c) => { if (phase === 'lose' && c.body && c.body.doc) { phase = 'down'; throw new TypeError('network') } } }); const b = openWindow()
    const ia = await a.open(id)
    phase = 'lose'; a.write(ia, 'n', ''); await ia.flush(); ia.engine.undo()
    await b.boards.start(); await b.boards.remove(id)
    phase = ''; await ia.flush()
    assert.deepEqual([clash(ia), a.boards.unsaved()], ['gone', true])
    if (how === 'restored') {
      await b.boards.restore((await api('/trash')).boards.find((x) => x.name === id).file, id)
      await ia.check()
      assert.deepEqual([clash(ia), textsOf(ia.store.get())[0], a.boards.instance(id) === ia], ['changed', 'good', true])
    } else {
      await ia.dispose()
      assert.ok((await listed()).some((x) => x.name.startsWith(id) && textsOf(onDisk(`${x.id}.json`))[0] === 'good'))
    }
  }
})

test('under a banner too, a canvas that cannot be deleted stays as it is, with what was typed', async () => {
  for (const why of ['changed', 'gone']) {
    const id = `ban-${why}`
    let bad = false
    await api(`/boards/${id}`, { name: id, doc: doc(note('n', '0')) })
    const a = openWindow({ before: (c) => { if (bad && c.body) return new Response('{"error":"ENOSPC"}', { status: 500 }) } }); const b = openWindow()
    const [ia, ib] = [await a.open(id), await b.open(id)]
    if (why === 'changed') { b.write(ib, 'n', 'b'); await ib.flush() } else await b.boards.remove(id)
    a.write(ia, 'n', 'an hour of work'); await ia.flush(); assert.equal(clash(ia), why)
    bad = true; await assert.rejects(a.boards.remove(id))
    assert.deepEqual([a.boards.tabs.get().open.includes(id), a.boards.instance(id) === ia, clash(ia), a.boards.unsaved(), textsOf(ia.store.get())[0]], [true, true, why, true, 'an hour of work'])
    bad = false; await a.boards.remove(id)
    assert.ok(!a.boards.tabs.get().open.includes(id) && !(await listed()).some((x) => x.name.startsWith(id)))
    const trashed = (await api('/trash')).boards.filter((x) => x.name.startsWith(id)).map((x) => textsOf(JSON.parse(fs.readFileSync(path.join(dir, '.trash', x.file), 'utf8')))[0])
    assert.ok(trashed.includes('an hour of work') && trashed.includes(why === 'changed' ? 'b' : '0'), trashed.join())
  }
})

test('a copy that is safe but cannot be put away stays in the list', async () => {
  const { a, b, ia, ib } = await two('ban-half', note('n', '0'))
  b.write(ib, 'n', 'b'); await ib.flush(); a.write(ia, 'n', 'mine'); await ia.flush()
  a.net.before = (c) => { if (/\/delete$/.test(c.path)) throw new TypeError('network') }
  await assert.rejects(a.boards.remove('ban-half'))
  const kept = a.boards.library.get().boards.find((x) => x.name.startsWith('ban-half '))
  assert.deepEqual(textsOf(onDisk(`${kept.id}.json`)), ['mine'])
})

test('while saves fail, a window that only looks on does not get ahead of the one with the text', async () => {
  let full = true
  const net = () => ({ before: (c) => arrives(c) || (full && c.body ? new Response('{"error":"ENOSPC"}', { status: 500 }) : null) })
  await api('/boards/full', { name: 'full', doc: doc(note('n', '0'), JOB) })
  const [a, b] = [openWindow(net()), openWindow(net())]
  a.T.FETCHED.wait = 1e6; b.T.FETCHED.wait = 1e6
  const [ia, ib] = [await a.open('full'), await b.open('full')]
  for (const i of [ia, ib]) await until(() => (i.store.get().notes[1].outputs.video || {}).url)
  await ib.flush({ fetched: true }) // its turn came while nothing could be saved
  const sent = b.saves().length
  a.write(ia, 'n', 'typed'); await ia.flush(); await tick(60)
  assert.equal(b.saves().length, sent)
  full = false; await ib.flush(); await ia.flush()
  assert.deepEqual([clash(ia), textsOf(onDisk('full.json'))[0]], [null, 'typed'])
  await b.boards.instance('full').check() // and it takes over what was typed
  assert.equal(textsOf(b.boards.instance('full').store.get())[0], 'typed')
  a.boards.disposeAll(); b.boards.disposeAll()
})

test('keeping one\'s own version while the canvas is being deleted leaves no tab that cannot save', async () => {
  for (const second of ['keepMine', 'takeTheirs']) {
    const { a, b, ia, ib } = await two(`both-${second}`, note('n', '0'))
    b.write(ib, 'n', 'b'); await ib.flush(); a.write(ia, 'n', 'mine'); await ia.flush()
    a.net.before = async (c) => { if (c.body) await tick(8) }
    await Promise.all([a.boards.remove(`both-${second}`), a.boards[second](`both-${second}`)])
    for (const id of a.boards.tabs.get().open.filter((x) => x.startsWith('both-') || !/^[a-z]+-/.test(x))) {
      const inst = a.boards.instance(id); await until(() => inst.state.get().status !== 'loading')
      a.write(inst, 'n', 'typed after'); await inst.flush()
      assert.deepEqual(textsOf(onDisk(`${id}.json`)), ['typed after'])
    }
    const texts = fs.readdirSync(path.join(dir, '.trash')).filter((f) => !f.endsWith('.meta.json')).map((f) => fs.readFileSync(path.join(dir, '.trash', f), 'utf8'))
    assert.ok(texts.some((x) => x.includes('"mine"')))
  }
})

test('what is typed while a canvas is being deleted is not lost when that fails', async () => {
  for (const how of ['plain', 'banner']) {
    const { a, b, ia, ib } = await two(`late-${how}`, note('n', '0'))
    if (how === 'banner') { b.write(ib, 'n', 'b'); await ib.flush() }
    a.write(ia, 'n', 'one'); if (how === 'banner') await ia.flush()
    let saves = 0
    a.net.before = async (c) => { if (c.body && c.body.doc) { saves += 1; if (saves > 1) throw new TypeError('network'); await tick(5); a.write(ia, 'n', 'two') } }
    await assert.rejects(a.boards.remove(`late-${how}`))
    const open = a.boards.tabs.get().open.filter((x) => a.boards.instance(x) === ia)
    assert.deepEqual([open.length, textsOf(ia.store.get())[0], a.boards.unsaved()], [1, 'two', true], how)
    a.net.before = null; await ia.flush(); assert.equal(textsOf(onDisk(`${open[0]}.json`))[0], 'two')
  }
})

test('deleting a canvas with a banner leaves the tab in front where it is', async () => {
  const { a, b, ia, ib } = await two('front', note('n', '0'))
  await api('/boards/front-2', { name: 'front-2', doc: doc(note('n', 'x')) }); await a.boards.refresh(); await a.open('front-2')
  b.write(ib, 'n', 'b'); await ib.flush(); a.write(ia, 'n', 'mine'); await ia.flush(); assert.equal(clash(ia), 'changed')
  await a.boards.remove('front')
  assert.equal(a.boards.tabs.get().active, 'front-2')
  assert.ok(!a.boards.tabs.get().open.includes('front') && a.boards.instance('front-2').state.get().status === 'ready')
})
