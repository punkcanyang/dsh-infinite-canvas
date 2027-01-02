/**
 * The media folder as a whole: which canvases use what, clearing out what none
 * of them does, and carrying a canvas with its media to another computer.
 *
 * Nothing is deleted here. What is cleared out goes to the system's trash, or
 * to media/.trash where there is none.
 */
import { promises as fsp, createReadStream, createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { LIMIT, bad, unzip, zip } from './archive.js'

const FRESH = 60 * 60 * 1000 // a result may be a while in a window before its canvas is saved
const KEEP_PACK = 10 * 60 * 1000
const OWN = /^\/api\/infinite-canvas\/media\/([\w.-]+)$/
const MENTIONED = /\/media\\?\/([\w.-]+)/g // also in text nobody made sense of
const MAX_TEXT = 64 * 1024 * 1024
const isVideo = (mime) => /^video\//.test(mime)
const extOf = (name) => name.split('.').pop().toLowerCase()

/** Every string in a JSON value, replaced by what `change` makes of it. */
function eachString(v, change) {
  if (typeof v === 'string') return change(v)
  if (Array.isArray(v)) return v.map((x) => eachString(x, change))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, eachString(x, change)]))
  return v
}
function mediaIn(doc) {
  const names = new Set()
  eachString(doc, (s) => { const m = OWN.exec(s); if (m) names.add(m[1]); return s })
  return names
}

export function createMedia({ mediaDir, mediaUrl, newName, sniffExt, MIME, boards, readLedger, run, limit, systemTrash }) {
  const at = (name) => join(mediaDir, name)
  const statOf = async (name) => { const s = await fsp.stat(at(name)).catch(() => null); return s && s.isFile() ? s : null }

  /** What was just given out again counts as new: the canvas that got it may not be saved yet. */
  const renew = (name) => fsp.utimes(at(name), new Date(), new Date()).catch(() => {})

  // ---------------------------------------------------------------- what is there, and who uses it

  /** A film comes with its subtitles and a note about it. They stay and go together. */
  const groupOf = (name) => (/^film-[0-9a-f]{24}(?=[.-])/.exec(name) || [name])[0]
  const safe = (id) => `video-${String(id).replace(/[^\w.-]/g, '_')}.mp4`

  async function survey() {
    const names = (await fsp.readdir(mediaDir).catch((error) => { if (error.code === 'ENOENT') return []; throw error }))
      .filter((name) => !name.startsWith('.') && /^[\w.-]+$/.test(name) && (MIME[extOf(name)] || /^film-[0-9a-f]{24}\.json$/.test(name)))
    const items = new Map()
    for (const name of names) {
      const stat = await statOf(name)
      if (!stat) continue
      const key = groupOf(name)
      const item = items.get(key) || { name, files: [], size: 0, at: 0, boards: [], deleted: 0 }
      item.files.push(name)
      item.size += stat.size
      item.at = Math.max(item.at, stat.mtimeMs)
      if (extOf(name) === 'mp4') item.name = name
      items.set(key, item)
    }
    if (!items.size) return []
    for (const { id, deleted, text } of await boards.texts()) {
      const used = new Set([...text.matchAll(MENTIONED)].map((m) => groupOf(m[1])))
      // A video that has come in may be known to its canvas only by the job that made it.
      for (const m of text.matchAll(/"id"\s*:\s*"([^"]+)"/g)) used.add(safe(m[1]))
      for (const m of text.matchAll(/"rid"\s*:\s*"([\w-]{8,64})"/g)) { const job = await readLedger(m[1]); if (job && job.id) used.add(safe(job.id)) }
      for (const key of used) {
        const item = items.get(key)
        if (!item) continue
        if (deleted) item.deleted += 1; else item.boards.push(id)
      }
    }
    return [...items.values()].map((item) => ({
      ...item, at: Math.round(item.at), kind: (MIME[extOf(item.name)] || 'text').split('/')[0],
      state: item.boards.length ? 'used' : item.deleted ? 'deleted' : Date.now() - item.at < FRESH ? 'fresh' : 'unused',
    })).sort((a, b) => b.at - a.at)
  }
  /**
   * `doubtful` when these may be the media of canvases in another folder: no canvas here uses any of them, or some
   * that nothing uses are older than every canvas here.
   */
  const list = async () => {
    const items = await survey()
    const since = Math.min(...[...await boards.list(), ...await boards.listTrash()].map((b) => b.createdAt))
    const doubtful = items.length > 0 && (!items.some((item) => item.boards.length || item.deleted) || items.some((item) => item.state === 'unused' && item.at < since))
    return { dir: mediaDir, doubtful, items: items.map(({ files, ...item }) => ({ ...item, url: mediaUrl(item.name) })) }
  }

  async function discard(files) {
    if (systemTrash) {
      const [cmd, ...args] = process.platform === 'darwin' ? ['/usr/bin/trash'] : process.platform === 'win32' ? [] : ['gio', 'trash']
      for (let i = 0; cmd && i < files.length; i += 100) await run(cmd, [...args, ...files.slice(i, i + 100).map(at)]).catch(() => {})
    }
    const left = []
    for (const name of files) if (await statOf(name)) left.push(name)
    if (!left.length) return null
    const folder = at('.trash')
    await fsp.mkdir(folder, { recursive: true })
    // One that is locked stays, and keeps no other one from going.
    const done = await Promise.all(left.map((name) => fsp.rename(at(name), join(folder, name)).then(() => true, () => false)))
    return done.includes(true) ? folder : null
  }
  /** Clear out these, as far as still nothing uses them. No canvas is saved in the meantime. */
  const clean = (names) => boards.inTurn(async () => {
    const wanted = new Set(Array.isArray(names) ? names : [])
    const going = (await survey()).filter((item) => item.state === 'unused' && wanted.has(item.name))
    const folder = going.length ? await discard(going.flatMap((item) => item.files)) : null
    const still = new Set()
    for (const item of going) for (const name of item.files) if (await statOf(name)) still.add(item)
    const moved = going.filter((item) => !still.has(item))
    return { moved: moved.map((item) => item.name), size: moved.reduce((n, item) => n + item.size, 0), folder, stuck: still.size }
  })

  // ---------------------------------------------------------------- packing

  const packs = new Map() // token -> what to send; asked for with a plain link, so that the browser saves it while it comes in

  async function pack({ name, doc }) {
    if (!doc || !Array.isArray(doc.notes)) throw Object.assign(new Error('invalid canvas document'), { status: 400 })
    const files = []
    const missing = []
    for (const file of mediaIn(doc)) {
      const stat = await statOf(file)
      if (stat) files.push({ name: `media/${file}`, path: at(file), size: stat.size }); else missing.push(file)
    }
    const title = String(name || 'Canvas').slice(0, 80).toWellFormed()
    const made = zip([{ name: 'canvas.json', text: JSON.stringify({ kind: 'dsh-infinite-canvas', name: title, doc }, null, 2) }, ...files])
    if (made.length > Math.min(LIMIT, limit)) throw Object.assign(new Error('This canvas has more than 4 GB of media, which is too much for one file'), { status: 413, code: 'pack-too-large' })
    for (const [token, p] of packs) if (Date.now() - p.at > KEEP_PACK) packs.delete(token)
    const token = randomUUID()
    packs.set(token, { ...made, title, at: Date.now() })
    return { token, size: made.length, files: files.length, missing: missing.length }
  }
  async function send(res, token) {
    const made = packs.get(token)
    if (!made) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return }
    const name = `${made.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')}.canvas.zip`
    res.writeHead(200, {
      'content-type': 'application/zip', 'content-length': made.length, 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="canvas.zip"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    })
    await pipeline(Readable.from(made.bytes()), res).catch(() => { res.destroy() })
  }

  // ---------------------------------------------------------------- unpacking

  const fingerprint = async (path) => { const h = createHash('sha256'); for await (const chunk of createReadStream(path)) h.update(chunk); return h.digest('hex') }

  /** One file out of a pack. It keeps its name, by which results are recognised as current, unless something else here has that name. Null when it is not media. */
  async function take(entry, name, signal) {
    const part = at(`upload-${randomUUID()}.part`)
    let head = Buffer.alloc(0)
    const hash = createHash('sha256')
    try {
      await pipeline(...await entry.open(), async function* (source) {
        for await (const chunk of source) {
          if (head.length < 4096) head = Buffer.concat([head, chunk]).subarray(0, 4096)
          hash.update(chunk)
          yield chunk
        }
      }, createWriteStream(part), { signal })
      const claimed = MIME[extOf(name)]
      const text = extOf(name) === 'srt'
      if (!entry.size || (text ? head.includes(0) : sniffExt(head) === 'bin')) return null
      const ext = text ? 'srt' : sniffExt(head, claimed)
      if (!MIME[ext]) return null
      let to = MIME[ext] === claimed || (isVideo(MIME[ext]) && isVideo(claimed)) ? name : newName(ext) // videos are kept as .mp4 here, whatever the gateway sent
      const there = await statOf(to)
      if (there && there.size === entry.size && await fingerprint(at(to)) === hash.digest('hex')) { await renew(to); return { name: to, had: true } }
      if (there) to = newName(ext)
      await fsp.rename(part, at(to))
      return { name: to }
    } finally { await fsp.rm(part, { force: true }).catch(() => {}) }
  }

  async function unpack(req, signal) {
    const tooLarge = () => Object.assign(new Error('The file is too large'), { status: 413, code: 'too-large' })
    if (Number(req.headers['content-length']) > limit) throw tooLarge()
    await fsp.mkdir(mediaDir, { recursive: true })
    const part = at(`upload-${randomUUID()}.part`)
    const added = []
    try {
      let size = 0
      await pipeline(req, async function* (source) { for await (const chunk of source) { size += chunk.length; if (size > limit) throw tooLarge(); yield chunk } }, createWriteStream(part), { signal })
      const entries = await unzip(part)
      // Packed again by hand, everything may be in a folder of its own.
      const main = [...entries.keys()].filter((name) => /(?:^|\/)canvas\.json$/.test(name) && !name.startsWith('__MACOSX/')).sort((a, b) => a.length - b.length)[0]
      if (!main) throw bad('there is no canvas in it')
      if (entries.get(main).size > MAX_TEXT) throw tooLarge()
      const chunks = []
      await pipeline(...await entries.get(main).open(), async (source) => { for await (const chunk of source) chunks.push(chunk) }, { signal })
      let j
      try { j = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')) } catch { throw bad('the canvas in it is damaged') }
      const doc = j && (j.doc || j)
      if (!doc || !Array.isArray(doc.notes)) throw bad('there is no canvas in it')
      const folder = `${main.slice(0, -'canvas.json'.length)}media/`
      const wanted = [...mediaIn(doc)]
      if (wanted.reduce((n, name) => n + ((entries.get(folder + name) || {}).size || 0), 0) > limit) throw tooLarge()
      const renamed = new Map()
      let missing = 0
      for (const name of wanted) {
        const entry = entries.get(folder + name)
        const got = entry && MIME[extOf(name)] ? await take(entry, name, signal) : null
        if (got) { if (!got.had) added.push(got.name); if (got.name !== name) renamed.set(name, got.name) } else if (entry || !await statOf(name)) missing += 1; else await renew(name)
      }
      const change = (s) => { const m = OWN.exec(s); return m && renamed.has(m[1]) ? mediaUrl(renamed.get(m[1])) : s }
      return { name: typeof j.name === 'string' ? j.name : '', doc: renamed.size ? eachString(doc, change) : doc, added: added.length, missing }
    } catch (error) {
      await Promise.all(added.map((name) => fsp.rm(at(name), { force: true }).catch(() => {}))) // put there a moment ago, by this
      throw /^Z_/.test(error && error.code) ? bad('a file in it is damaged') : error
    } finally { await fsp.rm(part, { force: true }).catch(() => {}) }
  }

  return { list, clean, pack, send, unpack }
}
