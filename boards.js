/**
 * Saved canvases: one JSON file each, in a folder the user can open.
 *
 * - The folder is the truth. index.json only remembers what was read from the
 *   files, so that the library opens quickly; it may be damaged or missing.
 * - Every canvas has a version: a fingerprint of what is in its file, apart
 *   from its name and from where a window was looking. Whoever saves says which
 *   version they started from, and nothing is written over any other one.
 *   Each save also has a mark, kept in the file, by which a page knows a save
 *   of its own whose answer it never got.
 */
import { promises as fsp } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const MAX_FILE = 64 * 1024 * 1024
const INDEX = 'index.json'
const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 20)
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const cleanName = (v) => (typeof v === 'string' ? v.trim().slice(0, 80) : '')

export async function writeAtomic(file, text) {
  await fsp.mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await fsp.writeFile(tmp, text)
    await fsp.rename(tmp, file)
  } catch (error) {
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

export const validId = (id) => typeof id === 'string' && /^(?!index$)[\w-]{1,64}$/i.test(id) // index.json is the list itself
/** Ids made up by this plugin. They say nothing to a person, unlike the name of a file someone put in the folder. */
const MADE_UP = /^(?:(?=[a-z]*\d)[a-z0-9]{13,17}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|file-[0-9a-f]{20})$/
const stemOf = (file) => file.replace(/\.json$/i, '')
/** A file called anything may be put in the folder. One whose name cannot be an id gets an id made from it, and keeps its name. */
const idOf = (file) => (validId(stemOf(file)) && file.endsWith('.json') ? stemOf(file) : `file-${sha(file)}`)
const isCanvasFile = (file) => /\.json$/i.test(file) && !file.startsWith('.') && file.toLowerCase() !== INDEX

/** What a file holds: a canvas as saved here, or one that was exported. */
function opened(j) {
  const wrapped = isObject(j) && !Array.isArray(j.notes) && isObject(j.doc)
  const from = wrapped ? j.doc : j
  if (!isObject(from) || !Array.isArray(from.notes)) return null
  const { name, createdAt, mark, ...doc } = from
  return { doc, name: cleanName(wrapped ? j.name : name), createdAt: Number(createdAt) || 0, mark: typeof mark === 'string' ? mark : undefined }
}
export const versionOf = ({ view, ...content }) => sha(JSON.stringify(content))
const sizesOf = (doc) => ({ nodes: doc.notes.length, edges: Array.isArray(doc.edges) ? doc.edges.length : 0 })
const hintOf = (doc) => {
  const note = doc.notes.find((n) => n && typeof n.text === 'string' && n.text.trim())
  return note ? note.text.trim().split('\n')[0].slice(0, 40) : ''
}

export function createBoards({ boardsDir }) {
  const trashDir = join(boardsDir, '.trash')
  const at = (file) => join(boardsDir, file)
  const answer = (status, body) => ({ status, body })
  const gone = () => answer(404, { error: 'not found' })

  /** One change after another, so that nothing can come between reading a version and writing over it. */
  let queue = Promise.resolve()
  function inTurn(work) {
    const next = queue.then(work)
    queue = next.catch(() => {})
    return next
  }

  // ---------------------------------------------------------------- files

  /** A canvas file: null when it is not there, without `doc` when it cannot be read as one. */
  async function read(file) {
    let stat
    try { stat = await fsp.stat(at(file)) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
    if (!stat.isFile()) return null
    const found = { file, mtime: stat.mtimeMs, size: stat.size, born: stat.birthtimeMs }
    if (stat.size > MAX_FILE) return found
    const text = await fsp.readFile(at(file), 'utf8')
    let j
    try { j = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { return { ...found, broken: true } }
    return { ...found, ...opened(j) }
  }
  async function fileOf(id) {
    if (/^file-[0-9a-f]{20}$/.test(id)) {
      const file = (await fsp.readdir(boardsDir).catch(() => [])).find((name) => isCanvasFile(name) && idOf(name) === id)
      if (file) return file
    }
    return `${id}.json`
  }
  const write = (file, { doc, name, createdAt, mark }) => writeAtomic(at(file), JSON.stringify({ name, createdAt, mark, ...doc }))

  // ---------------------------------------------------------------- the list

  /** `damaged` when there is a list that cannot be read. */
  async function readIndex() {
    let text
    try { text = await fsp.readFile(at(INDEX), 'utf8') } catch (error) { return { boards: [], damaged: error.code !== 'ENOENT' } }
    try {
      const j = JSON.parse(text)
      if (Array.isArray(j.boards)) return { boards: j.boards.filter((b) => isObject(b) && validId(b.id)) }
    } catch { /* answered below */ }
    return { boards: [], damaged: true }
  }
  /** The list is only a shortcut: a canvas is safe without it, so failing to write it fails nothing. */
  async function writeIndex(boards, damaged) {
    try {
      if (damaged) await fsp.copyFile(at(INDEX), at('index.damaged.bak')) // it may hold names that are nowhere else
      await writeAtomic(at(INDEX), JSON.stringify({ version: 1, boards }, null, 2))
    } catch (error) { console.error('[infinite-canvas] could not write the list of canvases:', error.message) }
  }
  function entryOf(found, old) {
    const id = idOf(found.file)
    const stem = stemOf(found.file)
    const { doc } = found
    const name = found.name || cleanName(old && old.name) || (MADE_UP.test(stem) ? '' : cleanName(stem.replace(/\.canvas$/i, '')))
    return {
      id, name,
      ...(!name && doc && hintOf(doc) ? { hint: hintOf(doc) } : {}),
      createdAt: found.createdAt || Number(old && old.createdAt) || Math.round(found.born || found.mtime),
      updatedAt: Math.round(found.mtime),
      ...(doc ? sizesOf(doc) : { nodes: Number(old && old.nodes) || 0, edges: Number(old && old.edges) || 0, damaged: true }),
      file: found.file, mtime: found.mtime, size: found.size,
    }
  }
  const shown = ({ file, mtime, size, ...entry }) => entry
  const entryFor = (boards, file) => boards.find((b) => (b.file || `${b.id}.json`) === file)

  /** Put what became of one canvas into the list. */
  async function remember(file, found) {
    const { boards, damaged } = await readIndex()
    const old = entryFor(boards, file)
    const entry = found && entryOf(found, old)
    const rest = boards.filter((b) => b !== old)
    await writeIndex(entry ? [...rest, entry] : rest, damaged)
    return entry && shown(entry)
  }
  const nameIn = async (file) => cleanName((entryFor((await readIndex()).boards, file) || {}).name)

  /** Every canvas in the folder. Files that have not changed since they were last read are not read again. */
  const list = () => inTurn(async () => {
    const { boards, damaged } = await readIndex()
    const files = (await fsp.readdir(boardsDir).catch((error) => { if (error.code === 'ENOENT') return []; throw error })).filter(isCanvasFile)
    const entries = []
    for (const file of files) {
      const old = entryFor(boards, file)
      try {
        const stat = await fsp.stat(at(file))
        if (old && old.mtime === stat.mtimeMs && old.size === stat.size) { entries.push(old); continue }
        const found = await read(file)
        // Other JSON files are none of our business, unless they were a canvas before.
        if (found && (found.doc || found.broken || old)) entries.push(entryOf(found, old))
      } catch { if (old) entries.push({ ...old, damaged: true, mtime: 0 }) }
    }
    if (damaged || JSON.stringify(entries) !== JSON.stringify(boards)) { if (files.length || boards.length) await writeIndex(entries, damaged) }
    return entries.map(shown)
  })

  // ---------------------------------------------------------------- reading and saving

  /** With the version the page already has, only whether it is still the one. */
  async function get(id, have) {
    if (!validId(id)) return answer(400, { error: 'bad id' })
    const file = await fileOf(id)
    const found = await read(file)
    if (!found) return gone()
    if (!found.doc) return answer(422, { error: 'This canvas file is damaged and cannot be read', code: 'damaged' })
    const rev = versionOf(found.doc)
    if (have && have === rev) return answer(200, { same: true, rev })
    const { boards } = await readIndex()
    return answer(200, { meta: shown(entryOf(found, entryFor(boards, file))), rev, doc: found.doc })
  }

  /**
   * Save a canvas (`doc`, started from version `base`), only where it was looking (`view`), or only its name.
   * `mark` names this save; `after` are the marks of earlier ones that the page has had no answer to.
   * A canvas that is somebody else's by now is left alone; the answer holds theirs. A page that is closing cannot
   * ask anybody what to do then: with `copyAs` its version is kept as a canvas of that name.
   */
  const save = (id, body) => inTurn(async () => {
    if (!validId(id)) return answer(400, { error: 'bad id' })
    if (body.doc !== undefined && !(isObject(body.doc) && Array.isArray(body.doc.notes))) return answer(400, { error: 'invalid canvas document' })
    const file = await fileOf(id)
    const found = await read(file)
    const named = cleanName(body.name)
    const store = async (to, next) => {
      await write(to, next)
      return answer(200, { meta: await remember(to, await read(to)), rev: versionOf(next.doc) })
    }
    if (body.doc === undefined) {
      if (!found) return gone()
      if (!found.doc) return answer(422, { error: 'This canvas file is damaged and cannot be read', code: 'damaged' })
      const doc = isObject(body.view) ? { ...found.doc, view: body.view } : found.doc
      if (!named && doc === found.doc) return answer(400, { error: 'nothing to save' })
      return store(file, { doc, name: named || found.name || await nameIn(file), createdAt: found.createdAt || Math.round(found.born), mark: found.mark })
    }
    const { name: _, createdAt: __, mark: ___, ...doc } = body.doc
    const mark = typeof body.mark === 'string' ? body.mark.slice(0, 40) : undefined
    const theirs = found && found.doc ? versionOf(found.doc) : null
    const ownWork = !!theirs && !!found.mark && Array.isArray(body.after) && body.after.includes(found.mark)
    const free = found ? !!theirs && (theirs === body.base || theirs === versionOf(doc) || ownWork) : !body.base
    if (free) {
      const old = found || {}
      return store(file, { doc, name: named || old.name || await nameIn(file) || 'Canvas', createdAt: old.createdAt || Math.round(old.born || Date.now()), mark })
    }
    if (cleanName(body.copyAs)) {
      const to = `${randomUUID()}.json`
      const kept = await store(to, { doc, name: cleanName(body.copyAs), createdAt: Date.now() })
      return answer(200, { copied: kept.body.meta })
    }
    if (!theirs) return answer(409, { error: 'This canvas was deleted elsewhere', code: 'gone' })
    return answer(409, { error: 'This canvas was changed elsewhere. Reload the page to see it', code: 'changed', rev: theirs, doc: found.doc })
  })

  // ---------------------------------------------------------------- deleted canvases

  // They are moved to .trash as <id>-<time>.json, with what the list said about them beside them in <id>-<time>.meta.json.
  const TRASHED = /^([\w-]{1,64})-(\d{13})\.json$/
  const metaFile = (file) => join(trashDir, file.replace(/\.json$/, '.meta.json'))

  const remove = (id) => inTurn(async () => {
    if (!validId(id)) return answer(400, { error: 'bad id' })
    await fsp.mkdir(trashDir, { recursive: true })
    const file = await fileOf(id)
    const found = await read(file)
    if (found) {
      const to = `${id}-${Date.now()}.json`
      await writeAtomic(metaFile(to), JSON.stringify(shown(entryOf(found, entryFor((await readIndex()).boards, file)))))
      try { await fsp.rename(at(file), join(trashDir, to)) } catch (error) {
        await fsp.rm(metaFile(to), { force: true })
        if (error.code !== 'ENOENT') throw error
      }
    }
    await remember(file, null)
    return answer(200, { ok: true })
  })

  async function listTrash() {
    const names = await fsp.readdir(trashDir).catch(() => [])
    const found = await Promise.all(names.map(async (file) => {
      const m = TRASHED.exec(file)
      if (!m) return null
      const entry = { file, deletedAt: Number(m[2]) }
      const kept = await fsp.readFile(metaFile(file), 'utf8').then(JSON.parse).catch(() => null)
      if (kept && cleanName(kept.name)) return { ...entry, name: cleanName(kept.name), nodes: Number(kept.nodes) || 0 }
      try { // deleted by an earlier version, which did not keep the name: tell it by its first note
        const { doc, name } = opened(JSON.parse(await fsp.readFile(join(trashDir, file), 'utf8')))
        return { ...entry, name, hint: hintOf(doc), nodes: sizesOf(doc).nodes }
      } catch { return kept ? { ...entry, name: '', nodes: 0 } : null }
    }))
    return found.filter(Boolean).sort((a, b) => b.deletedAt - a.deletedAt)
  }

  const restore = (body) => inTurn(async () => {
    const file = String(body.file || '')
    const m = TRASHED.exec(file)
    if (!m) return answer(400, { error: 'bad name' })
    const from = join(trashDir, file)
    let text
    try { text = await fsp.readFile(from, 'utf8') } catch { return gone() }
    const kept = await fsp.readFile(metaFile(file), 'utf8').then(JSON.parse).catch(() => ({}))
    // The same canvas may have been restored before and deleted again, or still be there.
    const taken = !validId(m[1]) || m[1].startsWith('file-') || await fsp.access(at(`${m[1]}.json`)).then(() => true, () => false)
    const to = `${taken ? randomUUID() : m[1]}.json`
    let was = null
    try { was = opened(JSON.parse(text)) } catch { /* damaged: it goes back as it is */ }
    if (was) await write(to, { doc: was.doc, name: cleanName(kept.name) || was.name || cleanName(body.name) || 'Canvas', createdAt: Number(kept.createdAt) || was.createdAt || Date.now() })
    else await writeAtomic(at(to), text)
    await Promise.all([from, metaFile(file)].map((path) => fsp.rm(path, { force: true }).catch(() => {})))
    return answer(200, { meta: await remember(to, await read(to)) })
  })

  /** The text of every canvas there is, deleted ones too, to see what they refer to. Fails when one cannot be read. */
  async function texts() {
    const all = []
    for (const [dir, deleted] of [[boardsDir, false], [trashDir, true]]) {
      const names = await fsp.readdir(dir).catch((error) => { if (error.code === 'ENOENT') return []; throw error })
      for (const file of names) {
        if (!/\.json$/i.test(file) || file.toLowerCase() === INDEX || /\.meta\.json$/.test(file)) continue
        const text = await fsp.readFile(join(dir, file), 'utf8').catch((error) => { if (error.code === 'ENOENT' || error.code === 'EISDIR') return null; throw error })
        if (text !== null) all.push({ file, id: deleted ? null : idOf(file), deleted, text })
      }
    }
    return all
  }

  return { list, get, save, remove, listTrash, restore, texts, inTurn }
}
