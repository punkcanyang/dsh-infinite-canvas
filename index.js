/**
 * Host half of the infinite canvas bundle.
 *
 * Serves /api/infinite-canvas: model discovery plus one endpoint per workflow
 * module (text, decision, image, video, speech, transcription, embedding,
 * rerank, upload). Model calls go to an OpenAI-compatible gateway (Magpie by
 * default); generated and uploaded media are stored on disk and served back
 * from /api/infinite-canvas/media/<name>. Films are cut on this machine; see film.js.
 *
 * Two rules protect the user's money:
 * - a model reply that cannot be parsed is an error, never a score or a choice;
 * - a video job is written to a ledger on disk before the gateway is asked for
 *   it, so a page that reloads half-way can always find its job again.
 */
import { promises as fsp, createReadStream, createWriteStream } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createFilms } from './film.js'

export const inject = ['webServer']

const PREFIX = '/api/infinite-canvas'
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', weba: 'audio/webm', aiff: 'audio/aiff',
  srt: 'text/plain; charset=utf-8',
}
const EXT_BY_MIME = Object.fromEntries(Object.entries(MIME).map(([ext, mime]) => [mime, ext]))
const TTS_SUGGESTIONS = ['openai/gpt-4o-mini-tts', 'openai/tts-1', 'openai/tts-1-hd', 'groq/playai-tts']
const AUDIO_CHAT_HINT = /omni|gemini|gpt-4o|audio|voice|mimo|qwen3-vl|kimi/i
const ASR_HINT = /asr|stt|whisper|transcri/i

function sendJson(res, status, body) {
  if (res.headersSent) { if (!res.writableEnded) res.end(); return }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJson(req, limit) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('Request body too large'), { status: 413 })
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

function sniffExt(buf, contentType) {
  if (buf.length > 4 && buf[0] === 0x89 && buf[1] === 0x50) return 'png'
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpg'
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return 'wav'
  if (buf.length > 3 && buf.toString('ascii', 0, 3) === 'GIF') return 'gif'
  if (buf.length > 3 && (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))) return 'mp3'
  if (buf.length > 4 && buf.toString('ascii', 0, 4) === 'OggS') return 'ogg'
  if (buf.length > 4 && buf.toString('ascii', 0, 4) === 'fLaC') return 'flac'
  const mime = (contentType || '').split(';')[0].trim()
  const sound = mime.startsWith('audio/')
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'FORM' && /^AIF[FC]$/.test(buf.toString('ascii', 8, 12))) return 'aiff'
  if (buf.length > 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12)
    if (/^(hei|hev|mif|msf|avif|avis)/.test(brand)) return 'bin' // pictures in the same kind of file
    return sound || /^M4[AB]/.test(brand) ? 'm4a' : brand === 'qt  ' ? 'mov' : 'mp4'
  }
  if (buf.length > 12 && /^(moov|mdat|wide|free|skip|pnot)$/.test(buf.toString('ascii', 4, 8))) return sound ? 'm4a' : 'mov' // QuickTime from before it said so
  if (buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return buf.includes('webm') ? (sound ? 'weba' : 'webm') : 'bin'
  return EXT_BY_MIME[mime] || 'bin'
}

async function upstreamError(res) {
  let message = `${res.status} ${res.statusText}`
  try {
    const body = await res.text()
    try {
      const j = JSON.parse(body)
      message = (j.error && (j.error.message || j.error)) || j.message || message
    } catch { if (body) message = body.slice(0, 500) }
  } catch { /* keep status text */ }
  return Object.assign(new Error(String(message)), { status: 502, upstream: res.status })
}

function run(cmd, args, signal) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { signal, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(new Error(`${cmd}: ${(stderr || error.message).toString().slice(0, 400)}`), { status: 500 }))
      else resolve(stdout)
    })
  })
}

/** Like run(), but resolves with stderr too; ffmpeg reports filter statistics there. */
function runCapture(cmd, args, signal) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { signal, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(new Error(`${cmd}: ${(stderr || error.message).toString().slice(-400)}`), { status: 500 }))
      else resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

function messageText(message) {
  const c = message && message.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p.text || '')).join('')
  return ''
}

/**
 * Every top-level JSON object in a model reply, in order. Prose and code fences
 * are skipped, and so is thinking: everything up to the last closing tag, or
 * from an opening tag that never closes. A broken object makes the whole reply
 * unreadable, because whatever else is in there may be a draft or a rejected
 * option. Reads each character once: replies can be long and this blocks dsh.
 */
export function jsonObjects(text) {
  let s = String(text || '')
  const closed = Math.max(s.lastIndexOf('</think>'), s.lastIndexOf('</thinking>'))
  if (closed >= 0) s = s.slice(s.indexOf('>', closed) + 1)
  const open = s.search(/<think(?:ing)?>/)
  if (open >= 0) s = s.slice(0, open)
  const found = []
  for (let i = s.indexOf('{'); i >= 0; i = s.indexOf('{', i)) {
    let depth = 0
    let quoted = false
    let end = -1
    for (let k = i; k < s.length; k += 1) {
      const ch = s[k]
      if (quoted) {
        if (ch === '\\') k += 1
        else if (ch === '"') quoted = false
      } else if (ch === '"') quoted = true
      else if (ch === '{') depth += 1
      else if (ch === '}') { depth -= 1; if (!depth) { end = k; break } }
    }
    if (end < 0) return []
    if (/^\{\s*["}]/.test(s.slice(i, i + 200))) { // anything else in braces is prose
      try { found.push(JSON.parse(s.slice(i, end + 1))) } catch { return [] }
    }
    i = end + 1
  }
  return found
}

const wholeNumber = (v) => (Number.isInteger(v) ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : -1)

/** The option a routing reply names: a valid number or the exact option text. Anything else is null, never a guess. */
export function parseChoice(text, options) {
  const exact = (v) => (typeof v === 'string' ? options.indexOf(v.trim()) : -1)
  const inRange = (i) => (i >= 0 && i < options.length ? i : -1)
  const valid = jsonObjects(text).map((j) => {
    const byNumber = inRange(wholeNumber(j.index))
    const named = new Set([byNumber >= 0 ? byNumber : exact(j.index), ...[j.choice, j.option, j.label, j.answer].map(exact)].filter((i) => i >= 0))
    return named.size === 1 ? { index: [...named][0], reason: String(j.reason || '') } : null // none, or two that disagree
  }).filter(Boolean)
  if (valid.length) return valid.every((v) => v.index === valid[0].index) ? valid[valid.length - 1] : null
  const bare = String(text || '').trim()
  const named = exact(bare)
  const byNumber = inRange(wholeNumber(bare))
  if (named >= 0 && byNumber >= 0 && named !== byNumber) return null
  const index = named >= 0 ? named : byNumber
  return index >= 0 ? { index, reason: '' } : null
}

/** A 0-10 score, or null when the reply does not contain a usable one. */
export function parseScore(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*(\/\s*10\s*)?$/.test(v) ? Number.parseFloat(v) : NaN
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null
}

/** Match a review reply to `count` criteria. Returns null when nothing in it can be used as a score. */
export function parseReview(text, count) {
  for (const reply of jsonObjects(text).reverse()) {
    if (!Array.isArray(reply.criteria)) continue
    const rows = reply.criteria.filter((c) => c && typeof c === 'object')
    let numbers = rows.map((c) => wholeNumber(c.index))
    if (rows.every((c) => c.index === undefined)) {
      // Without numbers, position is only trustworthy when nothing is missing.
      if (rows.length !== count) continue
      numbers = rows.map((_, i) => i)
    } else if (!numbers.includes(0)) {
      if (Math.max(...numbers) !== count || Math.min(...numbers) < 1) continue // counted from zero or from one? Unclear, so ask again
      numbers = numbers.map((n) => n - 1)
    }
    const scores = Array.from({ length: count }, (_, i) => {
      const mine = rows.filter((_, k) => numbers[k] === i)
      const values = new Set(mine.map((c) => parseScore(c.score)))
      const score = values.size === 1 ? [...values][0] : null // missing, or scored twice with different results
      return { score, comment: String((mine[0] && mine[0].comment) || '') }
    })
    if (scores.every((x) => x.score === null)) continue
    return { scores, summary: String(reply.summary || ''), suggestions: String(reply.suggestions || '') }
  }
  return null
}

/** Weighted total of the rated criteria. A must-pass item nobody rated needs a person, so it is never a pass or a fail. */
export function judge(criteria, scores, passScore) {
  const rated = criteria.map((c, i) => ({ ...c, score: scores ? scores[i].score : null, comment: scores ? scores[i].comment : '' }))
  const counted = rated.filter((c) => c.score !== null)
  const weight = counted.reduce((sum, c) => sum + c.weight, 0)
  const score = weight ? Math.round(counted.reduce((sum, c) => sum + c.score * c.weight, 0) / (weight * 10) * 100) : null
  const mustFailed = counted.filter((c) => c.must && c.score < 6).map((c) => c.text)
  const unrated = rated.filter((c) => c.score === null).map((c) => c.text)
  const manual = score === null || rated.some((c) => c.must && c.score === null)
  const verdict = manual ? 'manual' : score >= passScore && !mustFailed.length ? 'pass' : 'fail'
  return { verdict, pass: verdict === 'pass', score, mustFailed, unrated, criteria: rated }
}

/** AI clips come out a few frames longer or shorter than asked for. */
const SECONDS_SLACK = 0.25
const RATIO_SLACK = 0.03
/**
 * Requirements that are measured, not judged by a model. `ok` is null when something could not be measured.
 * A video without an audio track has no loudness to check; whether it should have sound is a matter for the criteria.
 */
export function measure(want, meta, audio) {
  const w = want && typeof want === 'object' ? want : {}
  const limit = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const checks = []
  const min = limit(w.minSeconds)
  const max = limit(w.maxSeconds)
  if (min !== null || max !== null) {
    const got = meta.duration > 0 ? Math.round(meta.duration * 100) / 100 : null
    checks.push({ id: 'seconds', ok: got === null ? null : (min === null || got >= min - SECONDS_SLACK) && (max === null || got <= max + SECONDS_SLACK), got, min, max })
  }
  const ratio = /^(\d{1,4}):(\d{1,4})$/.exec(String(w.ratio || ''))
  if (ratio && Number(ratio[1]) && Number(ratio[2])) {
    const known = meta.width > 0 && meta.height > 0
    checks.push({ id: 'ratio', ok: known ? Math.abs(meta.width / meta.height / (ratio[1] / ratio[2]) - 1) <= RATIO_SLACK : null, got: known ? `${meta.width}×${meta.height}` : null, want: ratio[0] })
  }
  const quiet = limit(w.minVolume)
  if (quiet !== null && audio && audio.checked && audio.hasAudio) {
    const got = audio.meanVolume ?? null
    checks.push({ id: 'volume', ok: got === null ? null : got >= quiet, got, min: quiet })
  }
  return checks
}

/** A requirement that is not met fails the review whatever the score; one that could not be measured needs a person. */
export function withChecks(result, checks) {
  const verdict = result.verdict === 'manual' || checks.some((c) => c.ok === null) ? 'manual' : checks.some((c) => !c.ok) ? 'fail' : result.verdict
  return { ...result, checks, verdict, pass: verdict === 'pass' }
}

const INTERNAL = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['224.0.0.0', 3]]) INTERNAL.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]]) INTERNAL.addSubnet(net, bits, 'ipv6')
/** Loopback, private and link-local addresses. 198.18.0.0/15 is left out: proxies such as Clash answer every lookup from it. */
export function isInternalAddress(ip) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  const address = mapped ? mapped[1] : ip
  const family = isIP(address)
  return !family || INTERNAL.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

const MAX_IMAGE = 50 * 1024 * 1024
const MAX_UPLOAD = 4 * 1024 * 1024 * 1024
const DEFAULT_LIMITS = { text: 4, image: 2, video: 1, render: 1 }

export function apply(ctx, config = {}) {
  const base = String(config.baseURL || 'http://127.0.0.1:3425').replace(/\/+$/, '')
  const gateway = URL.canParse(base) ? new URL(base) : { origin: '', hostname: '' }
  // The Magpie key is only a default for a gateway on this machine; any other address needs its own apiKeyEnv.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(gateway.hostname)
  const apiKey = config.apiKeyEnv ? process.env[config.apiKeyEnv] : local ? process.env.MAGPIE_GATEWAY_KEY : undefined
  const mediaDir = config.mediaDir || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'infinite-canvas', 'media')
  const ffmpeg = config.ffmpeg || 'ffmpeg'
  const downloads = new Map()
  const creating = new Map()
  const created = new Map() // request id -> job id, in case the ledger cannot be written
  const dataDir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'infinite-canvas')
  const jobsDir = config.jobsDir || join(dataDir, 'jobs')
  const limits = Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([kind, n]) => {
    const wanted = Math.round(Number(config.limits && config.limits[kind]))
    return [kind, wanted >= 1 ? Math.min(16, wanted) : n]
  }))
  let modelCache
  let voiceCache

  const upstream = async (path, init = {}) => {
    const headers = { ...(init.headers || {}) }
    if (apiKey) headers.authorization = `Bearer ${apiKey}`
    const res = await fetch(base + path, { ...init, headers })
    if (!res.ok) throw await upstreamError(res)
    return res
  }
  const postJson = (path, body, signal) => upstream(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  })

  const mediaUrl = (name) => `${PREFIX}/media/${name}`
  const newName = (ext) => `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}.${ext}`
  const saveMedia = async (buf, ext) => {
    await fsp.mkdir(mediaDir, { recursive: true })
    const name = newName(ext)
    await fsp.writeFile(join(mediaDir, name), buf)
    return mediaUrl(name)
  }
  /** Resolve a media URL this plugin issued to its file path. */
  const mediaPath = (url) => {
    const m = /\/media\/([\w.-]+)$/.exec(String(url || ''))
    if (!m || m[1].endsWith('.part')) throw Object.assign(new Error(`Not a canvas media URL: ${url}`), { status: 400 })
    return join(mediaDir, m[1])
  }
  const readMedia = async (url) => {
    const file = mediaPath(url)
    const buf = await fsp.readFile(file)
    const ext = file.split('.').pop().toLowerCase()
    return { buf, ext, mime: MIME[ext] || 'application/octet-stream', file }
  }
  const dataUrl = async (url) => {
    const { buf, mime } = await readMedia(url)
    return `data:${mime};base64,${buf.toString('base64')}`
  }

  // ------------------------------------------------------------ models

  async function localVoices() {
    if (voiceCache) return voiceCache
    try {
      const out = await run('say', ['-v', '?'])
      voiceCache = String(out).split('\n').map((line) => {
        const m = /^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})\s+#/.exec(line)
        return m ? { id: m[1].trim(), lang: m[2] } : null
      }).filter(Boolean)
    } catch { voiceCache = [] }
    return voiceCache
  }

  async function listModels() {
    if (modelCache && Date.now() - modelCache.at < 60_000) return modelCache.value
    const kinds = ['', 'image', 'video', 'embedding', 'rerank']
    const lists = await Promise.all(kinds.map(async (k) => {
      try {
        const res = await upstream(`/v1/models${k ? `?kind=${k}` : ''}`)
        const json = await res.json()
        return Array.isArray(json.data) ? json.data : []
      } catch (error) {
        if (!k) throw error
        return []
      }
    }))
    const [all, image, video, embedding, rerank] = lists
    const pick = (m) => ({ id: m.id, name: m.magpie_label || m.display_name || m.id })
    const special = new Set([...image, ...video, ...embedding, ...rerank].map((m) => m.id))
    const chat = all.filter((m) => {
      if (special.has(m.id)) return false
      const out = m.modalities && m.modalities.output
      if (Array.isArray(out) && !out.includes('text')) return false
      const ep = m.native_endpoints
      return !Array.isArray(ep) || ep.includes('/v1/chat/completions')
    })
    const asr = chat.filter((m) => ASR_HINT.test(m.id))
    const text = chat.filter((m) => !ASR_HINT.test(m.id))
    const audioChat = text.filter((m) => {
      const input = m.modalities && m.modalities.input
      return (Array.isArray(input) && input.includes('audio')) || AUDIO_CHAT_HINT.test(m.id)
    })
    const tts = [
      { id: 'local:say', name: 'macOS 本机语音 · say' },
      ...all.filter((m) => /tts|speech/i.test(m.id)).map(pick),
      ...TTS_SUGGESTIONS.map((id) => ({ id, name: `${id} · API` })),
    ].filter((m, i, arr) => arr.findIndex((x) => x.id === m.id) === i)
    const vision = text.filter((m) => {
      const input = m.modalities && m.modalities.input
      return (Array.isArray(input) && input.includes('image')) || /gemini|gpt-4o|gpt-[56]|claude|vl|glm-.*v|grok-4|kimi|omni|deepseek-flash/i.test(m.id)
    })
    const value = {
      text: text.map(pick), vision: vision.map(pick), image: image.map(pick), video: video.map(pick),
      embedding: embedding.map(pick), rerank: rerank.map(pick),
      audio: audioChat.map(pick), asr: asr.map(pick), tts, voices: await localVoices(),
    }
    modelCache = { at: Date.now(), value }
    return value
  }

  // ------------------------------------------------------------ text and decisions

  async function buildUserContent(prompt, images) {
    if (!Array.isArray(images) || !images.length) return String(prompt)
    const parts = [{ type: 'text', text: String(prompt) }]
    for (const url of images.slice(0, 8)) parts.push({ type: 'image_url', image_url: { url: await dataUrl(url) } })
    return parts
  }

  async function generateText(req, res, body) {
    if (!body.model || !body.prompt) return sendJson(res, 400, { error: 'model and prompt are required' })
    const ac = new AbortController()
    res.on('close', () => ac.abort())
    const messages = []
    if (body.system) messages.push({ role: 'system', content: String(body.system) })
    messages.push({ role: 'user', content: await buildUserContent(body.prompt, body.images) })
    const up = await postJson('/v1/chat/completions', { model: body.model, messages, stream: true }, ac.signal)
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    try {
      for await (const chunk of up.body) res.write(chunk)
    } catch (error) {
      if (!ac.signal.aborted) res.write(`data: ${JSON.stringify({ error: { message: String(error.message || error) } })}\n\n`)
    }
    res.end()
  }

  /**
   * Ask for JSON and read it with `parse`. One reply that cannot be read is
   * answered with a request to repeat it properly; after that the caller gets
   * `value: null` and the model's own words.
   */
  async function askJson(model, messages, parse, signal) {
    const ask = async (msgs) => {
      const json = await (await postJson('/v1/chat/completions', { model, messages: msgs }, signal)).json()
      return messageText(json.choices && json.choices[0] && json.choices[0].message)
    }
    const first = await ask(messages)
    const value = parse(first)
    if (value) return { value, raw: first }
    let second = ''
    try {
      second = await ask([...messages,
        { role: 'assistant', content: first || '(empty reply)' },
        { role: 'user', content: 'That reply could not be read by the workflow. Answer again with only the JSON object described above: no prose, no code fence.' },
      ])
    } catch (error) {
      if (signal && signal.aborted) throw error
    }
    return { value: parse(second), raw: String(second || first).slice(0, 2000) }
  }

  async function decide(res, body, signal) {
    const options = (Array.isArray(body.options) ? body.options : []).map((o) => String(o).trim()).filter(Boolean)
    if (!body.model || options.length < 2) return sendJson(res, 400, { error: 'model and at least two options are required' })
    const system = [
      'You are a routing step inside an automated workflow.',
      'Read the input, answer the question by choosing exactly one option, and reply with JSON only:',
      '{"index": <option number starting at 0>, "reason": "<one short sentence in the input\'s language>"}',
    ].join('\n')
    const user = [
      `Question: ${body.question || 'Which option best fits the input?'}`,
      'Options:',
      ...options.map((o, i) => `${i}. ${o}`),
      '',
      'Input:',
      String(body.input || '(empty)').slice(0, 20000),
    ].join('\n')
    const { value, raw } = await askJson(body.model, [{ role: 'system', content: system }, { role: 'user', content: user }], (text) => parseChoice(text, options), signal)
    if (!value) return sendJson(res, 422, { error: 'The model did not choose one of the options', code: 'unparseable', raw })
    sendJson(res, 200, { index: value.index, label: options[value.index], reason: value.reason })
  }

  // ------------------------------------------------------------ images and video

  /**
   * Download an image the gateway points to. The address comes from a model
   * provider, so it may not lead into the user's own network (the gateway itself
   * excepted), and the answer must be an image of a sane size.
   */
  async function fetchImage(address, signal) {
    let url = new URL(address)
    for (let hop = 0; hop < 5; hop += 1) {
      if (!['http:', 'https:'].includes(url.protocol)) break
      if (url.origin !== gateway.origin) {
        const hosts = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true })
        if (hosts.some((h) => isInternalAddress(h.address))) throw Object.assign(new Error('The gateway returned an image address inside your own network; it was not opened'), { status: 502 })
      }
      const r = await fetch(url, { signal, redirect: 'manual' })
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
        await r.body?.cancel()
        url = new URL(r.headers.get('location'), url)
        continue
      }
      if (!r.ok) { await r.body?.cancel(); throw Object.assign(new Error(`The image could not be downloaded (${r.status})`), { status: 502 }) }
      const chunks = []
      let size = 0
      for await (const chunk of r.body) {
        size += chunk.length
        if (size > MAX_IMAGE) throw Object.assign(new Error('The image is too large'), { status: 502 })
        chunks.push(chunk)
      }
      const buf = Buffer.concat(chunks)
      if (!['png', 'jpg', 'webp', 'gif'].includes(sniffExt(buf))) throw Object.assign(new Error('The address the gateway returned is not an image'), { status: 502 })
      return buf
    }
    throw Object.assign(new Error('The image address could not be followed'), { status: 502 })
  }

  /** Stores the pictures of one answer. One that cannot be downloaded does not take the others with it: all of them have been paid for. */
  async function saveImageItems(items, signal) {
    const images = []
    let [lost, why] = [0, null]
    for (const item of items) {
      try {
        let buf
        let type
        if (item.b64_json) {
          buf = Buffer.from(item.b64_json, 'base64')
        } else if (typeof item.url === 'string' && item.url.startsWith('data:')) {
          const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(item.url)
          if (m) { type = m[1]; buf = Buffer.from(decodeURIComponent(m[3]), m[2] ? 'base64' : 'utf8') }
        } else if (typeof item.url === 'string') {
          const again = (e) => { if (signal?.aborted || !/\(5\d\d\)|fetch failed|terminated/.test(e.message)) throw e; return fetchImage(item.url, signal) }
          buf = await fetchImage(item.url, signal).catch(again)
        }
        if (buf && buf.length) images.push(await saveMedia(buf, sniffExt(buf, type)))
      } catch (e) {
        if (signal?.aborted) throw e
        lost += 1
        why = why || e
      }
    }
    if (why && !images.length) throw why
    return { images, ...(lost ? { lost, why: why.message } : {}) }
  }

  async function generateImage(res, body, signal) {
    if (!body.model || !body.prompt) return sendJson(res, 400, { error: 'model and prompt are required' })
    const n = Math.min(4, Math.max(1, Number(body.n) || 1))
    const refs = Array.isArray(body.images) ? body.images.slice(0, 8) : []
    const files = []
    for (const url of refs) files.push(await readMedia(url))
    const size = body.size && body.size !== 'auto' ? String(body.size) : undefined
    const ask = (count) => {
      if (!files.length) return postJson('/v1/images/generations', { model: body.model, prompt: String(body.prompt), n: count, size }, signal)
      const form = new FormData()
      form.set('model', body.model)
      form.set('prompt', String(body.prompt))
      form.set('n', String(count))
      if (size) form.set('size', size)
      for (const { buf, mime, ext } of files) form.append(files.length > 1 ? 'image[]' : 'image', new Blob([buf], { type: mime }), `ref.${ext}`)
      return upstream('/v1/images/edits', { method: 'POST', body: form, signal })
    }
    // A model that makes one picture at a time may turn the request down. The page asks for the rest itself.
    const up = await ask(n).catch((e) => { if (n > 1 && (e.upstream === 400 || e.upstream === 422)) return ask(1); throw e })
    const json = await up.json()
    const saved = await saveImageItems(Array.isArray(json.data) ? json.data.slice(0, n) : [], signal)
    if (!saved.images.length) return sendJson(res, 502, { error: 'The model returned no image' })
    sendJson(res, 200, saved)
  }

  /** Ask the gateway for a video. Deliberately not tied to the page: once sent, the job exists and may be billed. */
  async function requestVideo(body) {
    let up
    if (body.image) {
      const form = new FormData()
      form.set('model', body.model)
      form.set('prompt', String(body.prompt))
      if (body.seconds && body.seconds !== 'auto') form.set('seconds', String(body.seconds))
      if (body.size && body.size !== 'auto') form.set('size', String(body.size))
      const { buf, mime, ext } = await readMedia(body.image)
      form.set('input_reference', new Blob([buf], { type: mime }), `frame.${ext}`)
      up = await upstream('/v1/videos', { method: 'POST', body: form })
    } else {
      const payload = { model: body.model, prompt: String(body.prompt) }
      if (body.seconds && body.seconds !== 'auto') payload.seconds = String(body.seconds)
      if (body.size && body.size !== 'auto') payload.size = String(body.size)
      up = await postJson('/v1/videos', payload)
    }
    const json = await up.json()
    if (!json.id) throw Object.assign(new Error('The gateway accepted the video but returned no job id'), { status: 409, code: 'uncertain' })
    return { id: String(json.id), status: json.status || 'queued', progress: json.progress || 0 }
  }

  const validRequest = (rid) => typeof rid === 'string' && /^[\w-]{8,64}$/.test(rid)
  const ledgerFile = (rid) => join(jobsDir, `${rid}.json`)
  const readLedger = async (rid) => { try { return JSON.parse(await fsp.readFile(ledgerFile(rid), 'utf8')) } catch { return null } }
  const writeLedger = (rid, entry) => writeAtomic(ledgerFile(rid), JSON.stringify({ rid, at: Date.now(), ...entry }))

  /**
   * The page names each video with its own request id and saves that id before
   * sending. The ledger maps it to the gateway's job id, so the same request
   * never creates two videos and a reload between the two steps loses nothing.
   */
  async function createVideo(res, body) {
    if (!body.model || !body.prompt) return sendJson(res, 400, { error: 'model and prompt are required' })
    const rid = body.requestId
    if (rid === undefined) return sendJson(res, 200, await requestVideo(body))
    if (!validRequest(rid)) return sendJson(res, 400, { error: 'bad request id' })
    if (!creating.has(rid)) {
      creating.set(rid, (async () => {
        const known = created.has(rid) ? { id: created.get(rid) } : await readLedger(rid)
        if (known && known.id) return { id: known.id, status: 'queued', progress: 0 }
        if (known) throw Object.assign(new Error('This video request was interrupted while it was being created'), { status: 409, code: 'uncertain' })
        await writeLedger(rid, { state: 'creating', model: body.model })
        let job
        try { job = await requestVideo(body) } catch (error) {
          // No job exists if the gateway refused, could not be reached, or was never asked. A timeout or a cut connection may have been billed.
          const { upstream: answer, status, code } = error || {}
          const reached = error && error.cause && error.cause.code
          const refused = answer ? ![408, 502, 504, 520, 522, 524].includes(answer)
            : code !== 'uncertain' && (status || code || ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(reached))
          if (!refused) throw Object.assign(new Error(String((error && error.message) || error)), { status: 409, code: 'uncertain' })
          await fsp.rm(ledgerFile(rid), { force: true }).catch(() => {})
          throw error
        }
        created.set(rid, job.id)
        // The video exists now: a full disk must not cost the user its id.
        await writeLedger(rid, { state: 'created', model: body.model, id: job.id }).catch((error) => console.error('[infinite-canvas] could not record video job', job.id, error.message))
        return job
      })().finally(() => creating.delete(rid)))
    }
    sendJson(res, 200, await creating.get(rid))
  }

  /** Which gateway job a request id became; waits when it is still being created. */
  async function findVideo(res, rid) {
    if (!validRequest(rid)) return sendJson(res, 400, { error: 'bad request id' })
    if (creating.has(rid)) return sendJson(res, 200, await creating.get(rid))
    const known = created.has(rid) ? { id: created.get(rid) } : await readLedger(rid)
    if (known && known.id) return sendJson(res, 200, { id: known.id })
    if (known) return sendJson(res, 409, { error: 'This video request was interrupted while it was being created', code: 'uncertain' })
    sendJson(res, 404, { error: 'This video request never reached the gateway', code: 'unknown-request' })
  }

  async function downloadVideo(id) {
    const name = `video-${id.replace(/[^\w.-]/g, '_')}.mp4`
    const file = join(mediaDir, name)
    try { await fsp.access(file); return mediaUrl(name) } catch { /* not downloaded yet */ }
    if (!downloads.has(id)) {
      downloads.set(id, (async () => {
        await fsp.mkdir(mediaDir, { recursive: true })
        const up = await upstream(`/v1/videos/${encodeURIComponent(id)}/content`)
        const tmp = `${file}.part`
        await pipeline(Readable.fromWeb(up.body), createWriteStream(tmp))
        await fsp.rename(tmp, file)
      })().finally(() => downloads.delete(id)))
    }
    await downloads.get(id)
    return mediaUrl(name)
  }

  async function videoStatus(res, id) {
    let json
    try {
      json = await (await upstream(`/v1/videos/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20_000) })).json()
    } catch (error) {
      const message = String(error.message || error)
      const gone = error.upstream === 404 || /isn't the id/i.test(message) || (error.upstream < 500 && /\bnot[ _-]?found\b/i.test(message))
      return sendJson(res, gone ? 404 : 502, { error: message })
    }
    const status = json.status || 'in_progress'
    if (status === 'completed') return sendJson(res, 200, { status, progress: 100, url: await downloadVideo(id) })
    sendJson(res, 200, {
      status,
      progress: json.progress || 0,
      error: status === 'failed' ? ((json.error && (json.error.message || json.error)) || 'failed') : undefined,
    })
  }

  // ------------------------------------------------------------ audio

  async function speech(res, body, signal) {
    const input = String(body.input || '').trim()
    if (!input) return sendJson(res, 400, { error: 'input text is required' })
    const model = String(body.model || 'local:say')
    if (model === 'local:say') {
      await fsp.mkdir(mediaDir, { recursive: true })
      const tmp = join(tmpdir(), `ic-say-${randomUUID()}.aiff`)
      const name = newName('m4a')
      const args = ['-o', tmp]
      if (body.voice) args.push('-v', String(body.voice))
      const rate = Number(body.rate)
      if (rate > 0) args.push('-r', String(Math.round(rate)))
      args.push('--', input.slice(0, 20000))
      try {
        await run('say', args, signal)
        await run('afconvert', ['-f', 'm4af', '-d', 'aac', tmp, join(mediaDir, name)], signal)
      } catch (error) {
        await fsp.rm(join(mediaDir, name), { force: true }).catch(() => {})
        throw error
      } finally {
        fsp.rm(tmp, { force: true }).catch(() => {})
      }
      return sendJson(res, 200, { url: mediaUrl(name) })
    }
    const payload = { model, input, voice: String(body.voice || 'alloy'), response_format: 'mp3' }
    if (body.instructions) payload.instructions = String(body.instructions)
    const up = await postJson('/v1/audio/speech', payload, signal)
    const buf = Buffer.from(await up.arrayBuffer())
    sendJson(res, 200, { url: await saveMedia(buf, sniffExt(buf, up.headers.get('content-type')) === 'bin' ? 'mp3' : sniffExt(buf, up.headers.get('content-type'))) })
  }

  /** Normalise any input audio to 16 kHz mono WAV, which every speech model accepts. */
  async function toWav(file, signal) {
    const out = join(tmpdir(), `ic-stt-${randomUUID()}.wav`)
    try {
      try {
        await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', out], signal)
      } catch (error) {
        if (signal && signal.aborted) throw error
        await run('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', file, out], signal)
      }
      return await fsp.readFile(out)
    } finally { await fsp.rm(out, { force: true }).catch(() => {}) }
  }

  /** Transcribe the audio of any media file (audio or video) with an ASR endpoint or an audio-capable chat model. */
  async function transcribeFile(model, file, { mode, instruction, language } = {}, signal) {
    const wav = await toWav(file, signal)
    if (mode === 'asr') {
      const form = new FormData()
      form.set('model', model)
      form.set('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav')
      if (language) form.set('language', String(language))
      if (instruction) form.set('prompt', String(instruction))
      const up = await upstream('/v1/audio/transcriptions', { method: 'POST', body: form, signal })
      const raw = await up.text()
      let text = raw
      try { text = JSON.parse(raw).text ?? raw } catch { /* plain text response */ }
      return String(text).trim()
    }
    const ask = (data) => postJson('/v1/chat/completions', {
      model,
      messages: [{ role: 'user', content: [
        { type: 'text', text: String(instruction || 'Transcribe this audio verbatim. Output only the transcript.') },
        { type: 'input_audio', input_audio: { data, format: 'wav' } },
      ] }],
    }, signal)
    const b64 = wav.toString('base64')
    let up
    try {
      up = await ask(`data:audio/wav;base64,${b64}`)
    } catch (error) {
      if (!/inline_data|TYPE_BYTES|base64|invalid/i.test(String(error.message))) throw error
      up = await ask(b64)
    }
    const json = await up.json()
    return messageText(json.choices && json.choices[0] && json.choices[0].message).trim()
  }

  async function transcribe(res, body, signal) {
    if (!body.model || !body.audio) return sendJson(res, 400, { error: 'model and audio are required' })
    const file = mediaPath(body.audio)
    sendJson(res, 200, { text: await transcribeFile(body.model, file, body, signal) })
  }

  /** Loudness and silence of a media file's audio, measured by ffmpeg in one pass. */
  async function analyzeAudio(file, duration, signal) {
    const { stderr } = await runCapture(ffmpeg, ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'silencedetect=noise=-45dB:d=0.5,volumedetect', '-f', 'null', '-'], signal)
    const num = (re) => { const m = re.exec(stderr); return m ? Number(m[1]) : null }
    const silences = []
    const re = /silence_start: (-?[\d.]+)[\s\S]*?(?:silence_end: ([\d.]+)|$)/g
    let m
    while ((m = re.exec(stderr))) {
      const start = Math.max(0, Number(m[1]))
      const end = m[2] ? Number(m[2]) : duration
      if (end > start) silences.push({ start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 })
      if (!m[2]) break
    }
    const silent = silences.reduce((s, x) => s + (x.end - x.start), 0)
    return {
      meanVolume: num(/mean_volume: (-?[\d.]+) dB/),
      maxVolume: num(/max_volume: (-?[\d.]+) dB/),
      silenceSeconds: Math.round(silent * 100) / 100,
      silenceRatio: duration ? Math.round(silent / duration * 100) / 100 : null,
      silences: silences.slice(0, 20),
    }
  }

  // ------------------------------------------------------------ embeddings and rerank

  async function embed(res, body, signal) {
    const inputs = (Array.isArray(body.inputs) ? body.inputs : []).map((s) => String(s || ''))
    if (!body.model || !inputs.length || inputs.some((s) => !s.trim())) return sendJson(res, 400, { error: 'model and non-empty inputs are required' })
    // Some gateways answer a batch with a single vector, so embed one text per request.
    const vectors = await Promise.all(inputs.slice(0, 16).map(async (input) => {
      const json = await (await postJson('/v1/embeddings', { model: body.model, input }, signal)).json()
      const v = json.data && json.data[0] && json.data[0].embedding
      if (!Array.isArray(v)) throw Object.assign(new Error('The model returned no embedding'), { status: 502 })
      return v
    }))
    sendJson(res, 200, { vectors, dims: vectors[0].length })
  }

  async function rerank(res, body, signal) {
    const documents = (Array.isArray(body.documents) ? body.documents : []).map((d) => String(d)).filter((d) => d.trim()).slice(0, 200)
    if (!body.model || !body.query || !documents.length) return sendJson(res, 400, { error: 'model, query and documents are required' })
    const topN = Math.min(documents.length, Math.max(1, Number(body.topN) || documents.length))
    const query = String(body.query)
    // Send both the Jina/Cohere shape and the DashScope shape; gateways read whichever they speak.
    const json = await (await postJson('/v1/rerank', {
      model: body.model, query, documents, top_n: topN, input: { query, documents }, parameters: { top_n: topN },
    }, signal)).json()
    const raw = json.results || (json.output && json.output.results) || json.data || []
    const results = raw.map((r) => ({ index: r.index, score: r.relevance_score ?? r.score ?? 0, text: documents[r.index] }))
      .filter((r) => r.text !== undefined)
      .sort((a, b) => b.score - a.score)
      .slice(0, topN)
    sendJson(res, 200, { results })
  }

  // ------------------------------------------------------------ uploads and media

  /** A file from the page, written to disk as it comes in, so its size does not matter to dsh. What it is follows from its first bytes, never from its name. */
  async function upload(req, res, signal) {
    const tooLarge = () => Object.assign(new Error('The file is too large'), { status: 413, code: 'too-large' })
    if (Number(req.headers['content-length']) > MAX_UPLOAD) throw tooLarge()
    await fsp.mkdir(mediaDir, { recursive: true })
    const part = join(mediaDir, `upload-${randomUUID()}.part`)
    let head = Buffer.alloc(0)
    let size = 0
    try {
      await pipeline(req, async function* (source) {
        for await (const chunk of source) {
          size += chunk.length
          if (size > MAX_UPLOAD) throw tooLarge()
          if (head.length < 64) head = Buffer.concat([head, chunk]).subarray(0, 64)
          yield chunk
        }
      }, createWriteStream(part), { signal })
      if (!size) return sendJson(res, 400, { error: 'The file is empty' })
      const ext = sniffExt(head, req.headers['content-type'])
      // A type taken from the page's word alone is not enough for files that ffmpeg will open.
      if (!MIME[ext] || ext === 'srt' || sniffExt(head) === 'bin') return sendJson(res, 415, { error: 'This kind of file is not supported', code: 'unsupported' })
      if (MIME[ext].startsWith('video/')) {
        const found = await films.probe(part, signal).catch((error) => { if (signal.aborted || error.code !== 'no-ffmpeg') throw error; return null })
        if (found && found.video === null) return sendJson(res, 415, { error: 'This file has no picture', code: 'no-picture' })
      }
      const name = newName(ext)
      await fsp.rename(part, join(mediaDir, name))
      sendJson(res, 200, { url: mediaUrl(name), mime: MIME[ext] })
    } finally { await fsp.rm(part, { force: true }).catch(() => {}) }
  }

  async function serveMedia(req, res, name) {
    if (!/^[\w.-]+$/.test(name) || name.endsWith('.part')) return sendJson(res, 404, { error: 'not found' })
    const file = join(mediaDir, name)
    let stat
    try { stat = await fsp.stat(file) } catch { /* answered below */ }
    if (!stat || !stat.isFile()) return sendJson(res, 404, { error: 'not found' })
    const ext = name.split('.').pop().toLowerCase()
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    }
    // pipeline closes the file when the browser leaves, and a read error ends this answer instead of dsh.
    const send = (part) => pipeline(createReadStream(file, part), res).catch(() => { res.destroy() })
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : stat.size - Number(range[2])
      let end = range[1] && range[2] ? Number(range[2]) : stat.size - 1
      start = Math.max(0, start)
      end = Math.min(stat.size - 1, end)
      if (start > end) { res.writeHead(416, { 'content-range': `bytes */${stat.size}` }); return res.end() }
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1 })
      if (req.method === 'HEAD') return res.end()
      return send({ start, end })
    }
    res.writeHead(200, { ...headers, 'content-length': stat.size })
    if (req.method === 'HEAD') return res.end()
    return send()
  }

  /** State-changing requests must come from this page: a custom header forces a CORS preflight other origins cannot pass. */
  function sameOrigin(req) {
    if (req.headers['x-infinite-canvas'] !== '1') return false
    const origin = req.headers.origin
    if (!origin) return true
    try { return new URL(origin).host === req.headers.host } catch { return false }
  }

  // ------------------------------------------------------------ video review

  const ffprobe = config.ffprobe || 'ffprobe'

  /** Width and height are as shown: phones store upright pictures and clips lying on their side, with a note to turn them. */
  async function probeVideo(file, signal, still) {
    const out = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', ...(still ? ['-show_frames'] : []), file], signal)
    const j = JSON.parse(String(out))
    const v = (j.streams || []).find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic && !still)) || {}
    const fps = (() => { const [a, b] = String(v.avg_frame_rate || '0/1').split('/').map(Number); return b ? a / b : 0 })()
    // For a picture the note is on its only frame, for a video on the stream.
    const notes = [v, ...(still ? j.frames || [] : [])].flatMap((x) => [...(x.side_data_list || []).map((d) => d.rotation), x.tags && x.tags.rotate])
    const turned = notes.some((angle) => Math.abs(Number(angle) || 0) % 180 === 90)
    return {
      // What a browser records does not say how long it is.
      duration: Number((j.format && j.format.duration) || v.duration || 0) || (still || v.index == null ? 0 : (await films.probe(file, signal)).seconds),
      width: (turned ? v.height : v.width) || 0,
      height: (turned ? v.width : v.height) || 0,
      fps: Math.round(fps * 100) / 100,
      hasAudio: (j.streams || []).some((s) => s.codec_type === 'audio'),
    }
  }

  async function extractFrames(file, duration, count, signal) {
    await fsp.mkdir(mediaDir, { recursive: true })
    const times = Array.from({ length: count }, (_, i) => Math.max(0, duration * (i + 0.5) / count))
    const frames = []
    for (const time of times) {
      const name = newName('jpg')
      await run(ffmpeg, ['-y', '-loglevel', 'error', '-ss', time.toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=768:-2', '-q:v', '4', join(mediaDir, name)], signal)
      frames.push({ time: Math.round(time * 100) / 100, url: mediaUrl(name), file: join(mediaDir, name) })
    }
    return frames
  }

  const REPLY_SHAPE = [
    'Reply with JSON only. Write every comment, the summary and the suggestions in the same language as the criteria,',
    'regardless of the language of the transcript:',
    '{"criteria":[{"index":0,"score":7,"comment":"..."}],"summary":"...","suggestions":"concrete changes to the generation prompt that would fix the failures"}',
  ]

  /** What the model is shown of a video: frames, loudness and a transcript. */
  async function videoMaterial(body, signal) {
    const count = Math.min(24, Math.max(1, Math.round(Number(body.frames) || 8)))
    const file = mediaPath(body.video)
    const meta = await probeVideo(file, signal)
    if (!meta.duration) throw Object.assign(new Error('Could not read the video duration'), { status: 422 })
    const frames = await extractFrames(file, meta.duration, count, signal)
    let audio = { checked: false, hasAudio: meta.hasAudio }
    if (body.audio !== false) {
      audio = { checked: true, hasAudio: meta.hasAudio }
      if (meta.hasAudio) {
        const [levels, transcript] = await Promise.allSettled([
          analyzeAudio(file, meta.duration, signal),
          body.audioModel ? transcribeFile(body.audioModel, file, {
            instruction: body.audioInstruction || [
              'Transcribe all speech in this audio verbatim, in the language spoken.',
              'If there is no speech, describe the sounds (music, effects, noise) in one short sentence in brackets.',
              'Do not guess or add words that are not audible; never infer content from anything but the audio.',
              'Output only that.',
            ].join('\n'),
          }, signal) : Promise.resolve(''),
        ])
        if (levels.status === 'fulfilled') Object.assign(audio, levels.value)
        else audio.levelsError = String(levels.reason && levels.reason.message || levels.reason)
        if (transcript.status === 'fulfilled') audio.transcript = transcript.value
        else audio.transcriptError = String(transcript.reason && transcript.reason.message || transcript.reason)
      }
    }
    const system = [
      'You are a strict quality reviewer for AI-generated video.',
      'You see evenly spaced frames from one video plus its technical metadata.',
      'Score every criterion from 0 (clearly fails) to 10 (fully met). Base scores only on what the frames and metadata show;',
      'You may also get the audio track: loudness in dBFS (max_volume near 0 dB means clipping risk; mean below about -35 dB is very quiet),',
      'silent stretches, and a transcript of speech. Use them for criteria about sound, narration, dialogue or music.',
      'The transcript comes from speech recognition and may contain homophone or near-homophone errors',
      '(for example Chinese characters with the same pronunciation); treat words that sound the same as matching.',
      'If the video has no audio track, any criterion that requires sound scores 0.',
      'If a criterion cannot be verified from the material you were given, say so in the comment and score it 5.',
      ...REPLY_SHAPE,
    ]
    const facts = [
      `Video: ${meta.duration.toFixed(2)} s, ${meta.width}x${meta.height}, ${meta.fps} fps, audio track: ${meta.hasAudio ? 'yes' : 'no'}.`,
      ...(audio.checked && meta.hasAudio ? [
        `Audio levels: mean ${audio.meanVolume ?? '?'} dB, max ${audio.maxVolume ?? '?'} dB; silence ${audio.silenceSeconds ?? '?'} s of ${meta.duration.toFixed(1)} s` +
          (audio.silences && audio.silences.length ? ` (${audio.silences.map((x) => `${x.start}-${x.end}s`).join(', ')})` : '') + '.',
        audio.transcript ? `Audio transcript:\n${audio.transcript.slice(0, 6000)}` : (audio.transcriptError ? `Audio transcript unavailable (${audio.transcriptError.slice(0, 160)}).` : ''),
      ] : []),
      `Frames attached: ${frames.length}, at ${frames.map((f) => `${f.time}s`).join(', ')}.`,
    ]
    const pictures = []
    for (const f of frames) {
      pictures.push({ type: 'text', text: `Frame at ${f.time}s:` })
      pictures.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${(await fsp.readFile(f.file)).toString('base64')}` } })
    }
    return { system, facts, pictures, seen: { frames: frames.map(({ time, url }) => ({ time, url })), audio, meta } }
  }

  /** One picture. Its size is only looked up when a requirement depends on it, so that reviewing pictures does not need ffprobe otherwise. */
  async function imageMaterial(body, signal) {
    const picture = await dataUrl(body.image)
    const sized = body.want && body.want.ratio
    const { width = 0, height = 0 } = sized ? await probeVideo(mediaPath(body.image), signal, true) : {}
    const system = [
      'You are a strict quality reviewer for AI-generated images.',
      'You see one image.',
      'Score every criterion from 0 (clearly fails) to 10 (fully met). Base scores only on what the image shows:',
      'describe to yourself what is actually visible before scoring, and do not assume the image matches the request.',
      'If a criterion cannot be verified from the image, say so in the comment and score it 5.',
      ...REPLY_SHAPE,
    ]
    return { system, facts: sized ? [`Image: ${width}x${height}.`] : [], pictures: [{ type: 'image_url', image_url: { url: picture } }], seen: { meta: { width, height } } }
  }

  /** Scores one video or one picture against the criteria. */
  async function review(res, body, signal) {
    const criteria = (Array.isArray(body.criteria) ? body.criteria : [])
      .map((c) => ({ text: String(c.text || '').trim(), weight: Math.max(0.1, Number(c.weight) || 1), must: !!c.must }))
      .filter((c) => c.text)
      .slice(0, 30)
    if (!body.model || !(body.video || body.image) || !criteria.length) return sendJson(res, 400, { error: 'model, a video or an image, and at least one criterion are required' })
    const passScore = Math.min(100, Math.max(0, Number(body.passScore ?? 70)))
    const { system, facts, pictures, seen } = body.video ? await videoMaterial(body, signal) : await imageMaterial(body, signal)
    const lines = [
      body.brief ? `Brief / original request:\n${String(body.brief).slice(0, 8000)}\n` : '',
      ...facts,
      '',
      'Criteria:',
      ...criteria.map((c, i) => `${i}. ${c.text}${c.must ? ' (MUST PASS)' : ''} [weight ${c.weight}]`),
    ].filter((x) => x !== '')
    const content = [{ type: 'text', text: lines.join('\n') }, ...pictures]
    const { value, raw } = await askJson(body.model, [{ role: 'system', content: system.join('\n') }, { role: 'user', content }], (text) => parseReview(text, criteria.length), signal)
    const result = withChecks(judge(criteria, value && value.scores, passScore), measure(body.want, seen.meta, seen.audio))
    // A result that needs a person is not a 200: a caller that only looks at `pass` must not mistake it for a fail.
    sendJson(res, result.verdict === 'manual' ? 422 : 200, {
      ...(result.verdict === 'manual' ? { error: 'The review needs a person', code: value ? 'incomplete' : 'unparseable', raw } : {}),
      ...result,
      passScore,
      summary: value ? value.summary : '',
      suggestions: value ? value.suggestions : '',
      ...seen,
    })
  }

  // ------------------------------------------------------------ films

  const films = createFilms({ ffmpeg, ffprobe, mediaDir, mediaPath, mediaUrl })

  /** Cutting a long film takes minutes, so the answer starts at once: a line of JSON for each step forward, then one with the film or with what went wrong. */
  async function compose(res, body, signal) {
    const line = (o) => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(o)}\n`) }
    let told = -1
    let work
    const tell = (x) => {
      const progress = Math.floor(x * 100)
      if (progress <= told) return
      told = progress
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
      line({ progress })
    }
    try { work = await films.compose(body, tell, signal) } catch (error) {
      if (!res.headersSent || signal.aborted) throw error
      line(failure(error))
      return res.end()
    }
    if (!res.headersSent) return sendJson(res, 200, { film: work })
    line({ film: work })
    res.end()
  }

  // ------------------------------------------------------------ saved canvases

  const boardsDir = config.boardsDir || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'infinite-canvas', 'boards')
  const indexFile = join(boardsDir, 'index.json')
  const validId = (id) => typeof id === 'string' && /^(?!index$)[\w-]{1,64}$/i.test(id) // index.json is the list itself
  let indexQueue = Promise.resolve()

  async function writeAtomic(file, text) {
    await fsp.mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
    await fsp.writeFile(tmp, text)
    await fsp.rename(tmp, file)
  }
  async function readIndex() {
    try {
      const j = JSON.parse(await fsp.readFile(indexFile, 'utf8'))
      return Array.isArray(j.boards) ? j.boards : []
    } catch { return [] }
  }
  /**
   * Serialise index edits so concurrent saves never drop each other's entries. A change that also moved files
   * returns `undo`, to put them back when the list cannot be written, and `done`, for what may only go once it is.
   */
  function editIndex(change) {
    const next = indexQueue.then(async () => {
      const boards = await readIndex()
      const result = await change(boards)
      try {
        await writeAtomic(indexFile, JSON.stringify({ version: 1, boards: result.boards }, null, 2))
      } catch (e) {
        if (result.undo) await result.undo()
        throw e
      }
      if (result.done) await result.done().catch(() => {})
      return result.value
    })
    indexQueue = next.catch(() => {})
    return next
  }
  const metaOf = (doc) => ({
    nodes: Array.isArray(doc && doc.notes) ? doc.notes.length : 0,
    edges: Array.isArray(doc && doc.edges) ? doc.edges.length : 0,
  })

  async function listBoards(res) {
    sendJson(res, 200, { dir: boardsDir, boards: await readIndex() })
  }
  async function getBoard(res, id) {
    if (!validId(id)) return sendJson(res, 400, { error: 'bad id' })
    const meta = (await readIndex()).find((b) => b.id === id)
    let doc
    try { doc = JSON.parse(await fsp.readFile(join(boardsDir, `${id}.json`), 'utf8')) } catch { return sendJson(res, 404, { error: 'not found' }) }
    sendJson(res, 200, { meta, doc })
  }
  async function saveBoard(res, id, body) {
    if (!validId(id)) return sendJson(res, 400, { error: 'bad id' })
    const now = Date.now()
    if (body.doc !== undefined) {
      if (!body.doc || !Array.isArray(body.doc.notes)) return sendJson(res, 400, { error: 'invalid canvas document' })
      await writeAtomic(join(boardsDir, `${id}.json`), JSON.stringify(body.doc))
    }
    const meta = await editIndex((boards) => {
      const i = boards.findIndex((b) => b.id === id)
      const prev = i >= 0 ? boards[i] : { id, name: 'Canvas', createdAt: now }
      const entry = { ...prev, updatedAt: now }
      if (typeof body.name === 'string' && body.name.trim()) entry.name = body.name.trim().slice(0, 80)
      if (body.doc !== undefined) Object.assign(entry, metaOf(body.doc))
      const list = boards.slice()
      if (i >= 0) list[i] = entry; else list.push(entry)
      return { boards: list, value: entry }
    })
    sendJson(res, 200, { meta })
  }
  // Deleted canvases are moved to .trash as <id>-<time>.json, with their entry of the list beside them in <id>-<time>.meta.json.
  const trashDir = join(boardsDir, '.trash')
  const TRASHED = /^([\w-]{1,64})-(\d{13})\.json$/
  const metaFile = (file) => join(trashDir, file.replace(/\.json$/, '.meta.json'))
  async function deleteBoard(res, id) {
    if (!validId(id)) return sendJson(res, 400, { error: 'bad id' })
    await fsp.mkdir(trashDir, { recursive: true })
    await editIndex(async (boards) => {
      const file = `${id}-${Date.now()}.json`
      const entry = boards.find((b) => b.id === id)
      if (entry) await writeAtomic(metaFile(file), JSON.stringify(entry))
      const moved = await fsp.rename(join(boardsDir, `${id}.json`), join(trashDir, file)).then(() => true, async (e) => {
        await fsp.rm(metaFile(file), { force: true })
        if (e.code !== 'ENOENT') throw e
        return false
      })
      return {
        boards: boards.filter((b) => b.id !== id),
        undo: async () => { if (moved) { await fsp.rename(join(trashDir, file), join(boardsDir, `${id}.json`)); await fsp.rm(metaFile(file), { force: true }) } },
      }
    })
    sendJson(res, 200, { ok: true })
  }
  async function listTrash(res) {
    const names = await fsp.readdir(trashDir).catch(() => [])
    const found = await Promise.all(names.map(async (file) => {
      const m = TRASHED.exec(file)
      if (!m) return null
      const entry = { file, deletedAt: Number(m[2]) }
      try {
        const { name, nodes } = JSON.parse(await fsp.readFile(metaFile(file), 'utf8'))
        return { ...entry, name: String(name || ''), nodes: Number(nodes) || 0 }
      } catch { /* deleted by an earlier version, which did not keep the name: tell it by its first note */ }
      try {
        const doc = JSON.parse(await fsp.readFile(join(trashDir, file), 'utf8'))
        const note = (doc.notes || []).find((n) => n && typeof n.text === 'string' && n.text.trim())
        return { ...entry, name: '', hint: note ? note.text.trim().split('\n')[0].slice(0, 40) : '', nodes: metaOf(doc).nodes }
      } catch { return null }
    }))
    sendJson(res, 200, { boards: found.filter(Boolean).sort((a, b) => b.deletedAt - a.deletedAt) })
  }
  async function restoreBoard(res, body) {
    const file = String(body.file || '')
    const m = TRASHED.exec(file)
    if (!m) return sendJson(res, 400, { error: 'bad name' })
    const from = join(trashDir, file)
    const meta = await editIndex(async (boards) => {
      let doc
      try { doc = JSON.parse(await fsp.readFile(from, 'utf8')) } catch { return { boards, value: null } }
      const kept = await fsp.readFile(metaFile(file), 'utf8').then(JSON.parse).catch(() => ({}))
      // The same canvas may have been restored before and deleted again, or still be there.
      const taken = !validId(m[1]) || boards.some((b) => b.id === m[1]) || await fsp.access(join(boardsDir, `${m[1]}.json`)).then(() => true, () => false)
      const id = taken ? randomUUID() : m[1]
      const now = Date.now()
      const name = String(kept.name || body.name || 'Canvas').trim().slice(0, 80)
      const entry = { id, name, createdAt: Number(kept.createdAt) || now, updatedAt: now, ...metaOf(doc) }
      const to = join(boardsDir, `${id}.json`)
      await fsp.rename(from, to)
      return { boards: [...boards, entry], value: entry, undo: () => fsp.rename(to, from), done: () => fsp.rm(metaFile(file), { force: true }) }
    })
    if (!meta) return sendJson(res, 404, { error: 'not found' })
    sendJson(res, 200, { meta })
  }
  async function revealBoards(res) {
    await fsp.mkdir(boardsDir, { recursive: true })
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
    await run(opener, [boardsDir]).catch(() => {})
    sendJson(res, 200, { dir: boardsDir })
  }

  const POST_ROUTES = {
    '/boards/reveal': (req, res) => revealBoards(res),
    '/trash/restore': (req, res, body) => restoreBoard(res, body),
    '/text': (req, res, body) => generateText(req, res, body),
    '/decide': (req, res, body, signal) => decide(res, body, signal),
    '/image': (req, res, body, signal) => generateImage(res, body, signal),
    '/video': (req, res, body) => createVideo(res, body),
    '/speech': (req, res, body, signal) => speech(res, body, signal),
    '/transcribe': (req, res, body, signal) => transcribe(res, body, signal),
    '/embed': (req, res, body, signal) => embed(res, body, signal),
    '/rerank': (req, res, body, signal) => rerank(res, body, signal),
    '/review': (req, res, body, signal) => review(res, body, signal),
    '/compose': (req, res, body, signal) => compose(res, body, signal),
    '/frame': async (req, res, body, signal) => sendJson(res, 200, await films.frame(body, signal)),
  }

  const failure = (error) => ({ error: String((error && error.message) || error), code: (error && typeof error.code === 'string' && error.status && error.code) || undefined })

  /** Work on this machine that is under way. Before dsh quits it is ended, so that no ffmpeg and no half file stays behind. */
  const underWay = new Map()
  let over = false
  async function untilQuit(gone, work) {
    if (over) gone.abort()
    const done = work()
    underWay.set(done, gone)
    try { return await done } finally { underWay.delete(done) }
  }

  async function handler(req, res) {
    // When the page goes away, whatever it was waiting for is cancelled upstream too.
    const gone = new AbortController()
    res.on('close', () => { if (!res.writableFinished) gone.abort() })
    try {
      const url = new URL(req.url || '/', 'http://local')
      const sub = url.pathname.slice(PREFIX.length) || '/'
      const method = req.method || 'GET'
      if ((method === 'GET' || method === 'HEAD') && sub.startsWith('/media/')) return await serveMedia(req, res, decodeURIComponent(sub.slice(7)))
      if (method === 'GET' && sub === '/models') return sendJson(res, 200, { ...await listModels(), limits })
      if (method === 'GET' && sub.startsWith('/video/')) return await videoStatus(res, decodeURIComponent(sub.slice(7)))
      if (method === 'GET' && sub.startsWith('/video-request/')) return await findVideo(res, decodeURIComponent(sub.slice(15)))
      if (method === 'GET' && sub === '/boards') return await listBoards(res)
      if (method === 'GET' && sub === '/trash') return await listTrash(res)
      if (method === 'GET' && sub.startsWith('/boards/')) return await getBoard(res, decodeURIComponent(sub.slice(8)))
      const boardOp = /^\/boards\/([\w-]{1,64})(\/delete)?$/.exec(sub)
      if (method === 'POST' && boardOp && boardOp[1] !== 'reveal') {
        if (!sameOrigin(req)) return sendJson(res, 403, { error: 'forbidden' })
        if (boardOp[2]) return await deleteBoard(res, boardOp[1])
        return await saveBoard(res, boardOp[1], await readJson(req, 20 * 1024 * 1024))
      }
      if (method === 'POST' && sub === '/upload') {
        if (!sameOrigin(req)) return sendJson(res, 403, { error: 'forbidden' })
        return await untilQuit(gone, () => upload(req, res, gone.signal))
      }
      if (method === 'POST' && Object.hasOwn(POST_ROUTES, sub)) {
        if (!sameOrigin(req)) return sendJson(res, 403, { error: 'forbidden' })
        const body = await readJson(req, 4 * 1024 * 1024)
        const work = () => POST_ROUTES[sub](req, res, body, gone.signal)
        return await (sub === '/compose' || sub === '/frame' ? untilQuit(gone, work) : work())
      }
      sendJson(res, 404, { error: 'not found' })
    } catch (error) {
      if (res.destroyed) return // the page has gone
      if (over && gone.signal.aborted) return sendJson(res, 503, { error: 'Stopped, because the plugin was closed or reloaded', code: 'closing' })
      sendJson(res, (error && error.status) || 500, { ...failure(error), seconds: (error && error.seconds) || undefined })
    }
  }

  films.sweep().catch(() => {})
  ctx.effect(() => async () => {
    over = true
    for (const gone of underWay.values()) gone.abort()
    await Promise.allSettled([...underWay.keys()])
  }, 'infinite-canvas: work under way')
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler }), 'infinite-canvas: api route')
}
