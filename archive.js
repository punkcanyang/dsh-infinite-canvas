/**
 * Just enough of the zip format to carry a canvas with its media: files are
 * packed as they are, because pictures and films do not get any smaller, and
 * read whether packed like that or deflated by another program. Everything is
 * streamed. Up to 4 GB, which is where the plain format ends.
 */
import { promises as fsp, createReadStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { crc32, createInflateRaw } from 'node:zlib'

export const LIMIT = 0xffffffff
const MAX_ENTRIES = 20000
const UTF8 = 0x0800
export const bad = (why) => Object.assign(new Error(`This is not a zip file that can be read: ${why}`), { status: 400, code: 'bad-pack' })

/** `files` are `{ name, text }` or `{ name, path, size }`. The length is known before anything is read. */
export function zip(files, when = new Date()) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)
  const date = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  const list = files.map(({ name, text, path, size }) => {
    const body = path ? null : Buffer.from(text)
    return { name: Buffer.from(name), path, body, size: body ? body.length : size }
  })
  const length = list.reduce((n, f) => n + 30 + 46 + 2 * f.name.length + f.size, 22)
  const head = (f, crc) => {
    const b = Buffer.alloc(26)
    b.writeUInt16LE(20, 0); b.writeUInt16LE(UTF8, 2); b.writeUInt16LE(0, 4); b.writeUInt16LE(time, 6); b.writeUInt16LE(date, 8)
    b.writeUInt32LE(crc, 10); b.writeUInt32LE(f.size, 14); b.writeUInt32LE(f.size, 18); b.writeUInt16LE(f.name.length, 22)
    return b
  }
  async function* bytes() {
    const central = []
    let at = 0
    for (const f of list) {
      let crc = 0
      if (f.body) crc = crc32(f.body)
      else for await (const chunk of createReadStream(f.path)) crc = crc32(chunk, crc)
      const common = head(f, crc)
      const entry = Buffer.alloc(14)
      entry.writeUInt32LE(at, 10)
      central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, entry, f.name)
      yield Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, f.name])
      let sent = 0
      if (f.body) { yield f.body; sent = f.body.length } else for await (const chunk of createReadStream(f.path)) { sent += chunk.length; yield chunk }
      if (sent !== f.size) throw new Error(`${f.path} changed while it was being packed`)
      at += 30 + f.name.length + f.size
    }
    const all = Buffer.concat(central)
    const end = Buffer.alloc(18)
    end.writeUInt16LE(list.length, 4); end.writeUInt16LE(list.length, 6); end.writeUInt32LE(all.length, 8); end.writeUInt32LE(at, 12)
    yield all
    yield Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), end])
  }
  return { length, bytes }
}

/** What is in a zip file: a map from names to `{ size, open() }`. `open` gives the streams for a pipeline; the last of them fails when the content is not what the list says. */
export async function unzip(path) {
  const file = await fsp.open(path)
  try {
    const { size: total } = await file.stat()
    const take = async (at, n) => {
      if (at < 0 || n < 0 || at + n > total) throw bad('it is cut off')
      const b = Buffer.alloc(n)
      const { bytesRead } = await file.read(b, 0, n, at)
      if (bytesRead !== n) throw bad('it is cut off')
      return b
    }
    const tail = await take(Math.max(0, total - 65557), Math.min(total, 65557))
    let end = tail.length - 22
    while (end >= 0 && !(tail.readUInt32LE(end) === 0x06054b50 && end + 22 + tail.readUInt16LE(end + 20) <= tail.length)) end -= 1
    if (end < 0) throw bad('it has no list of contents')
    const [count, length, start] = [tail.readUInt16LE(end + 10), tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)]
    if (start === LIMIT || length === LIMIT || count === 0xffff) throw bad('it is larger than 4 GB')
    if (count > MAX_ENTRIES || length > 64 * 1024 * 1024) throw bad('it holds too many files')
    const list = await take(start, length)
    const entries = new Map()
    for (let at = 0, i = 0; i < count; i += 1) {
      if (at + 46 > list.length || list.readUInt32LE(at) !== 0x02014b50) throw bad('its list of contents is damaged')
      const [flags, method, crc, packed, size] = [list.readUInt16LE(at + 8), list.readUInt16LE(at + 10), list.readUInt32LE(at + 16), list.readUInt32LE(at + 20), list.readUInt32LE(at + 24)]
      const [n, extra, comment, from] = [list.readUInt16LE(at + 28), list.readUInt16LE(at + 30), list.readUInt16LE(at + 32), list.readUInt32LE(at + 42)]
      const name = list.toString('utf8', at + 46, at + 46 + n)
      at += 46 + n + extra + comment
      if (name.endsWith('/') || entries.has(name)) continue
      entries.set(name, { size, open: () => open({ flags, method, crc, packed, size, from }) })
    }
    async function open({ flags, method, crc, packed, size, from }) {
      if (flags & 1) throw bad('it is protected by a password')
      if (method !== 0 && method !== 8) throw bad('it is packed in a way that is not supported')
      if (packed === LIMIT || size === LIMIT || from === LIMIT) throw bad('it is larger than 4 GB')
      const again = await fsp.open(path)
      let begin
      try {
        const b = Buffer.alloc(30)
        const { bytesRead } = await again.read(b, 0, 30, from)
        if (bytesRead !== 30 || b.readUInt32LE(0) !== 0x04034b50) throw bad('a file in it is damaged')
        begin = from + 30 + b.readUInt16LE(26) + b.readUInt16LE(28)
      } finally { await again.close() }
      if (begin + packed > total) throw bad('it is cut off')
      let seen = 0
      let sum = 0
      const check = new Transform({
        transform(chunk, _, next) { // what it unpacks to may not be more than it says, however small it is packed
          seen += chunk.length
          if (seen > size) return next(bad('a file in it is damaged'))
          sum = crc32(chunk, sum)
          return next(null, chunk)
        },
        flush(next) { next(seen === size && sum === crc ? null : bad('a file in it is damaged')) },
      })
      const source = packed ? createReadStream(path, { start: begin, end: begin + packed - 1 }) : Readable.from([])
      return method === 8 ? [source, createInflateRaw(), check] : [source, check]
    }
    return entries
  } finally { await file.close() }
}
