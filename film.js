/**
 * Cuts films with ffmpeg on this machine: clips in order, narration, music and a subtitle file; and single frames out
 * of a video. No model is called, so nothing here costs anything.
 *
 * Both are named after what was asked for. The same request always gives the same address, so running a node again
 * never makes a paid video further down look out of date.
 */
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'

/** Part of every name. Raise it when the same request should give a different film than before. */
const FILM = 1
const RATE = 48000
const RAW = ['-f', 'f32le', '-ar', String(RATE), '-ac', '2'] // sound between two steps: its length follows from its size
const RAW_BYTES = RATE * 2 * 4

export const MAX_CLIPS = 40
const MAX_SIDE = 2160 // of the short side
const TARGET = -14 // LUFS of the finished film
const PEAK = -1 // dBTP
const VOICE = -16 // LUFS of the narration in the mix, before the whole is brought to TARGET
const MUSIC = -20
/** Quieter than this there is hardly more than noise, which would only be made louder. */
const TOO_QUIET = -40
const MAX_GAIN = 45 // dB, for sounds that are little more than single clicks
const MAX_TEMPO = 1.5
const VOICE_GAP = 0.35
const VOICE_TAIL = 0.4
const RATES = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [48, 1], [50, 1], [60000, 1001], [60, 1]]
const RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3']
const HDR = ['smpte2084', 'arib-std-b67']

const fail = (message, status, code) => Object.assign(new Error(message), { status, code })
const round = (n, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits

// ------------------------------------------------------------ what was asked for

/** A film request with nothing in it but known fields with sane values. Everything ffmpeg is told comes from here. */
export function filmRequest(body) {
  const urls = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x)
  const one = (v, options) => (options.includes(v) ? v : options[0])
  const number = (v, fallback, min, max) => { const n = v === '' || v == null ? NaN : Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback }
  const clips = urls(body.clips)
  if (!clips.length) throw fail('At least one video is required', 400)
  if (clips.length > MAX_CLIPS) throw fail(`At most ${MAX_CLIPS} videos fit in one film`, 400)
  const voices = urls(body.voices).slice(0, MAX_CLIPS)
  const transition = one(body.transition, ['cut', 'fade'])
  const ratio = one(body.ratio, ['auto', ...RATIOS])
  return {
    clips, voices, music: typeof body.music === 'string' && body.music ? body.music : null,
    subtitles: (Array.isArray(body.subtitles) ? body.subtitles : []).map((s) => String(s ?? '').trim()).filter(Boolean),
    transition, fade: transition === 'fade' ? number(body.fade, 0.5, 0.1, 3) : 0,
    ratio, fit: one(body.fit, ['pad', 'crop']), longVoice: one(body.longVoice, ['freeze', 'speed', 'trim']),
    clipVolume: number(body.clipVolume, 100, 0, 400), musicVolume: number(body.musicVolume, 100, 0, 400),
  }
}

const nameFor = (kind, request) => `${kind}-${createHash('sha256').update(JSON.stringify([FILM, request])).digest('hex').slice(0, 24)}`

// ------------------------------------------------------------ subtitles

const WIDE = /[\u1100-\u115f\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\ud840-\ud8bf][\udc00-\udfff]/g
const LINE = 36 // about 18 Chinese characters or 36 Latin letters
const widthOf = (s) => [...s].length + (s.match(WIDE) || []).length
/** Roughly how long it takes to say: a Chinese character takes as long as three Latin letters, and a pause follows a sentence. */
const effort = (s) => (s.match(WIDE) || []).length * 3 + (s.match(/[\p{L}\p{N}]/gu) || []).filter((c) => !c.match(WIDE)).length + (/[。！？!?.…]["'”’」』）)]*$/.test(s) ? 2 : 0) + 1

/** Cut a text that is too long for one line: after a comma or at a space if there is one near the middle, else in the middle. */
function halves(s) {
  if (widthOf(s) <= LINE) return [s]
  const chars = [...s]
  const middle = chars.length / 2
  let best = -1
  let cost = Infinity
  for (let i = 1; i < chars.length; i += 1) {
    const before = chars[i - 1]
    const kind = /[，、,：:；;—]/.test(before) && !(/\d/.test(chars[i - 2] || '') && /\d/.test(chars[i])) ? 0 : /\s/.test(chars[i]) ? 0.2 : before.match(WIDE) && chars[i].match(WIDE) && !/[，。、！？：；」』）”’]/.test(chars[i]) ? 0.45 : 9
    const c = kind + Math.abs(i - middle) / chars.length
    if (c < cost) { cost = c; best = i }
  }
  return [chars.slice(0, best).join(''), chars.slice(best).join('')].map((x) => x.trim()).filter(Boolean).flatMap(halves)
}
/** A text as subtitle lines: one per sentence, long ones cut. */
export const subtitleLines = (text) => String(text).split(/\r?\n/).flatMap((line) => line.replace(/([。！？!?…]+["'”’」』）)]*)|([.;；]["'”’)]*)(?=\s|$)/g, '$&\n').split('\n')).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s)).flatMap(halves)

const stamp = (t) => { const ms = Math.max(0, Math.round(t * 1000)); const two = (n) => String(n).padStart(2, '0'); return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}` }
export const srtOf = (cues) => cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n')
/** The cues of a text that already is an SRT file, or null. */
export function parseSrt(text) {
  const time = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/
  const cues = []
  let cue = null
  const rows = String(text).replace(/^\ufeff/, '').split(/\r?\n/)
  rows.forEach((row, i) => {
    const m = time.exec(row)
    if (m) {
      const at = (k) => Number(m[k] || 0) * 3600 + Number(m[k + 1]) * 60 + Number(m[k + 2]) + Number(m[k + 3].padEnd(3, '0')) / 1000
      cue = { start: at(1), end: at(5), rows: [] }
      cues.push(cue)
    } else if (cue && !(/^\s*\d+\s*$/.test(row) && time.test(rows[i + 1] || ''))) cue.rows.push(row.trim())
  })
  return cues.length ? cues.map((c) => ({ start: c.start, end: c.end, text: c.rows.filter(Boolean).join('\n') })).filter((c) => c.text && c.end > c.start) : null
}
/**
 * Spread lines over a stretch of speech. Nothing says when a word is spoken, so each line gets time by its length,
 * and a change of line moves to a pause in the speech when there is one close by.
 */
export function spread(rows, from, to, pauses = []) {
  const work = rows.map(effort)
  const total = work.reduce((a, b) => a + b, 0)
  const marks = [from]
  let sum = 0
  for (const w of work) { sum += w; marks.push(from + (to - from) * sum / total) }
  const ideal = marks.slice()
  for (let i = 1; i < marks.length - 1; i += 1) {
    const room = Math.min(1, 0.45 * Math.min(ideal[i] - ideal[i - 1], ideal[i + 1] - ideal[i]))
    const near = pauses.map((p) => (p.start + p.end) / 2).filter((t) => Math.abs(t - ideal[i]) <= room).sort((a, b) => Math.abs(a - ideal[i]) - Math.abs(b - ideal[i]))[0]
    if (near !== undefined) marks[i] = near
  }
  return rows.map((text, i) => ({ start: marks[i], end: marks[i + 1], text }))
}
/** Subtitles for a film of `seconds`. `voices` are the stretches of narration; with as many texts as those, each text belongs to one. */
export function subtitlesFor(texts, voices, seconds) {
  const speech = voices.filter((v) => v.to > v.from)
  const pair = texts.length > 1 && texts.length === voices.length && speech.length === voices.length
  const jobs = pair ? texts.map((text, i) => [text, [voices[i]]]) : [[texts.join('\n'), speech]]
  const cues = jobs.flatMap(([text, mine]) => {
    const ready = parseSrt(text)
    if (ready) return ready
    const rows = subtitleLines(text)
    if (!rows.length) return []
    if (!mine.length) return spread(rows, 0, seconds)
    const gaps = mine.slice(1).map((v, i) => ({ start: mine[i].to, end: v.from }))
    return spread(rows, mine[0].from, mine[mine.length - 1].to, [...mine.flatMap((v) => v.pauses), ...gaps])
  })
  // A line of which the end of the film leaves only a flash is left out: it is not said any more.
  const shown = (c) => Math.min(seconds, c.end) - Math.max(0, c.start)
  return cues.filter((c) => shown(c) > (c.end > seconds + 0.01 ? 0.3 : 0.05)).map((c) => ({ ...c, start: Math.max(0, c.start), end: Math.min(seconds, c.end) })).sort((a, b) => a.start - b.start)
}

// ------------------------------------------------------------ the plan

/** Size, frame rate and the place of every clip, in whole frames, so that picture and sound cannot drift apart. */
export function layout(clips, { ratio, fade }) {
  const fastest = Math.max(...clips.map((c) => c.fps || 0))
  const rate = fastest < 23 ? [24, 1] : RATES.reduce((a, b) => (Math.abs(b[0] / b[1] - fastest) < Math.abs(a[0] / a[1] - fastest) ? b : a))
  const fps = rate[0] / rate[1]
  const even = (n) => Math.max(2, Math.round(n / 2) * 2)
  const short = Math.min(MAX_SIDE, Math.max(...clips.map((c) => Math.min(c.width, c.height))))
  const [a, b] = ratio === 'auto' ? [clips[0].width, clips[0].height] : ratio.split(':').map(Number)
  const size = a >= b ? { width: even(short * a / b), height: even(short) } : { width: even(short), height: even(short * b / a) }
  const frames = clips.map((c) => Math.max(1, Math.round(c.seconds * fps)))
  const fades = frames.slice(1).map((n, i) => Math.min(Math.round(fade * fps), Math.floor(Math.min(n, frames[i]) / 2)))
  const starts = [0]
  frames.slice(0, -1).forEach((n, i) => starts.push(starts[i] + n - fades[i]))
  return { rate: rate.join('/'), fps, ...size, frames, fades, starts, total: starts[starts.length - 1] + frames[frames.length - 1] }
}

/** How narration of `lengths` seconds fits a film of `seconds`: where each part starts, how much faster it is read, and how long the last picture is held. */
export function fitVoices(lengths, seconds, longVoice) {
  const gaps = VOICE_GAP * Math.max(0, lengths.length - 1)
  const spoken = lengths.reduce((a, b) => a + b, 0)
  const over = (tempo) => (spoken / tempo + gaps) - seconds
  let tempo = 1
  if (longVoice === 'speed' && over(1) > 0.05) tempo = Math.min(MAX_TEMPO, seconds > gaps ? Math.max(1, spoken / (seconds - gaps)) : MAX_TEMPO)
  const starts = []
  let at = 0
  for (const n of lengths) { starts.push(at); at += n / tempo + VOICE_GAP }
  const rest = over(tempo)
  return { tempo, starts, hold: rest > 0.05 && longVoice !== 'trim' ? rest + VOICE_TAIL : 0, cut: rest > 0.05 && longVoice === 'trim' ? rest : 0 }
}

const SQUARE = 'scale=trunc(iw*sar/2)*2:ih'
const db = (n) => `${round(n, 2)}dB`
const percent = (n) => round(n / 100, 4)

/** The pictures of a film: `[film]` out of inputs 0, 1, 2 …, one per clip. */
export function pictureGraph(clips, plan, { fit, hold }) {
  const { width: w, height: h, rate } = plan
  const parts = clips.map((c, i) => {
    const size = fit === 'crop'
      ? [`scale=${w}:${h}:force_original_aspect_ratio=increase`, `crop=${w}:${h}`]
      : [`scale=${w}:${h}:force_original_aspect_ratio=decrease`, `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black`]
    // A picture that fits the film but for a rounding of the sides fills it: no line of black, none cut off.
    const fitted = Math.min(w / c.width, h / c.height)
    const fills = w - c.width * fitted <= 2 && h - c.height * fitted <= 2
    if (fills) size.splice(0, 2, `scale=${w}:${h}`)
    // Square pixels first; then a declared colour matrix, because untagged clips of different sizes are read differently.
    const matrix = c.matrix || (Math.min(c.width, c.height) >= 720 ? 'bt709' : 'bt601')
    size[0] += `:in_color_matrix=${matrix}:out_color_matrix=bt709:out_range=tv${c.hdr ? ':out_transfer=bt709:out_primaries=bt709:intent=perceptual' : ''}`
    const frames = plan.frames[i] + (i === clips.length - 1 ? hold : 0)
    return `[${i}:${c.video}]setpts=PTS-STARTPTS,${c.squeezed && !fills ? `${SQUARE},` : ''}${size.join(',')},setsar=1,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709,fps=${rate},tpad=stop=-1:stop_mode=clone,trim=end_frame=${frames},settb=AVTB,setpts=PTS-STARTPTS[c${i}]`
  })
  if (clips.length === 1) return [...parts, '[c0]null[film]'].join(';')
  if (plan.fades.every((n) => !n)) return [...parts, `${clips.map((_, i) => `[c${i}]`).join('')}concat=n=${clips.length}:v=1:a=0[film]`].join(';')
  let last = 'c0'
  clips.slice(1).forEach((_, k) => {
    const out = k === clips.length - 2 ? 'film' : `j${k}`
    const n = plan.fades[k]
    parts.push(n ? `[${last}][c${k + 1}]xfade=transition=fade:duration=${round(n / plan.fps, 6)}:offset=${round(plan.starts[k + 1] / plan.fps, 6)},fps=${rate},settb=AVTB[${out}]`
      : `[${last}][c${k + 1}]concat=n=2:v=1:a=0,fps=${rate},settb=AVTB[${out}]`)
    last = out
  })
  return parts.join(';')
}

/** The sound of a film: `[mix]`, or null when nothing in it makes a sound. Speech lowers everything else. */
export function soundGraph({ clips, voices, music, samples, tempo }) {
  const parts = []
  const even = `aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo`
  const join = (names, out) => parts.push(names.length === 1 ? `[${names[0]}]anull[${out}]` : `${names.map((n) => `[${n}]`).join('')}amix=inputs=${names.length}:normalize=0:dropout_transition=0:duration=longest[${out}]`)
  const whole = `apad,atrim=end_sample=${samples},asetpts=PTS-STARTPTS`
  const bed = clips.map((c, i) => {
    const edge = (n) => Math.max(n, Math.min(240, Math.floor(c.length / 4))) // a cut gets 5 ms, so that it does not click
    parts.push(`[${c.input}]${even}${c.lead ? `,atrim=start_sample=${c.lead},asetpts=PTS-STARTPTS` : ''},volume=${c.volume},apad,atrim=end_sample=${c.length},asetpts=PTS-STARTPTS,afade=t=in:ss=0:ns=${edge(c.fadeIn)}:curve=qsin,afade=t=out:ss=${c.length - edge(c.fadeOut)}:ns=${edge(c.fadeOut)}:curve=qsin,adelay=delays=${c.start}S:all=1[s${i}]`)
    return `s${i}`
  })
  if (music) {
    const out = Math.min(RATE * 1.5, Math.floor(samples / 4))
    parts.push(`[${music.input}]${even},volume=${db(music.gain)},volume=${music.volume},atrim=end_sample=${samples},asetpts=PTS-STARTPTS,afade=t=out:ss=${samples - out}:ns=${out}[music]`)
    bed.push('music')
  }
  const spoken = voices.map((v, i) => {
    parts.push(`[${v.input}]aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${db(v.gain)}${tempo > 1 ? `,atempo=${round(tempo, 4)}` : ''},adelay=delays=${v.start}S:all=1[v${i}]`)
    return `v${i}`
  })
  if (!bed.length && !spoken.length) return null
  if (bed.length) { join(bed, 'bed0'); parts.push(`[bed0]${whole}[bed]`) }
  if (spoken.length) { join(spoken, 'voice0'); parts.push(`[voice0]${whole}[voice]`) }
  if (bed.length && spoken.length) {
    parts.push('[voice]asplit[say][key]', '[bed][key]sidechaincompress=threshold=0.015:ratio=5:attack=30:release=900:knee=4:detection=rms[low]', `[say][low]amix=inputs=2:normalize=0:duration=first[mix]`)
  } else parts.push(`[${bed.length ? 'bed' : 'voice'}]anull[mix]`)
  return parts.join(';')
}

// ------------------------------------------------------------ running ffmpeg

/** Run a program. `onLine` gets each line it prints. Aborting the signal ends it. */
function exec(cmd, args, { signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] })
    const out = []
    let err = ''
    let row = ''
    child.stdout.on('data', (d) => {
      if (!onLine) { out.push(d); return }
      const rows = (row + d).split('\n')
      row = rows.pop()
      rows.forEach((x) => onLine(x))
    })
    child.stderr.on('data', (d) => { err = (err + d).slice(-64 * 1024) })
    let problem = null
    child.on('error', (e) => { problem = e.code === 'ENOENT' ? fail(`${cmd} was not found. Install ffmpeg to cut films.`, 500, 'no-ffmpeg') : e; if (child.pid === undefined) reject(problem) })
    // Only once it has really ended: its files are removed after this.
    child.on('close', (code) => { if (!problem && code === 0) resolve({ stdout: Buffer.concat(out).toString(), stderr: err }); else reject(problem || fail(`${cmd}: ${err.trim().slice(-400) || `ended with code ${code}`}`, 500)) })
  })
}

export function createFilms({ ffmpeg, ffprobe, mediaDir, mediaPath, mediaUrl }) {
  const QUIET = ['-hide_banner', '-nostats', '-nostdin', '-loglevel', 'error', '-y']
  /** Only files on this disk, whatever a file may ask ffmpeg to open. */
  const input = (file, ...before) => [...before, '-protocol_whitelist', 'file', '-i', file]
  const exists = (file) => fsp.access(file).then(() => true, () => false)
  /** What was made before and is given out again counts as new, so that it is not cleared out before its canvas is saved. */
  const stillThere = (file) => fsp.utimes(file, new Date(), new Date()).then(() => true, () => exists(file))

  /** Where a canvas address leads, when the file is still there. */
  async function fileOf(url) {
    const file = mediaPath(url)
    if (!await exists(file)) throw fail('A file used here is no longer on this computer. Run the node that made it again, or upload it once more.', 422, 'file-gone')
    return file
  }

  /** What is in a file. `video` and `audio` are stream numbers; cover pictures inside a video do not count. */
  async function probe(file, signal) {
    const { stdout } = await exec(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_format', '-show_streams', file], { signal }).catch((error) => {
      if (error.code || (signal && signal.aborted)) throw error
      throw fail('This file is damaged or incomplete', 422, 'unreadable')
    })
    const j = JSON.parse(stdout)
    const streams = j.streams || []
    const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic) && s.width > 0)
    const a = streams.find((s) => s.codec_type === 'audio')
    const number = (x) => (Number(x) > 0 ? Number(x) : 0)
    const clock = (x) => { const m = /^(\d+):(\d+):([\d.]+)$/.exec(x || ''); return m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : 0 }
    const found = { video: v ? v.index : null, audio: a ? a.index : null }
    if (!v) return found
    const fraction = (x) => { const [n, d] = String(x || '').split(/[/:]/).map(Number); return n > 0 && d > 0 ? n / d : 0 }
    const turned = (v.side_data_list || []).some((d) => Math.abs(Number(d.rotation) || 0) % 180 === 90)
    const sar = fraction(v.sample_aspect_ratio) || 1
    const [w, h] = [Math.round(v.width * sar), v.height]
    // Some files begin with sound only. Lengths that are really the time of the end include that, and so do the times a player shows.
    let lead = Math.max(0, (Number(v.start_time) || 0) - (Number(j.format && j.format.start_time) || 0))
    if (lead) { // without a time on the first picture the start is that of a later one
      const first = await exec(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file', '-select_streams', String(v.index), '-read_intervals', '%+#1', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { signal })
      if (!/^-?\d/.test(first.stdout)) lead = 0
    }
    const own = Object.keys(v.tags || {}).some((k) => k.startsWith('_STATISTICS')) // mkvmerge notes the length itself, others the end
    const end = clock(v.tags && (v.tags.DURATION || v.tags['DURATION-eng']))
    let seconds = number(v.duration) || Math.max(0, end ? end - (own ? 0 : Number(v.start_time) || 0) : number(j.format && j.format.duration) - lead)
    let fps = fraction(v.avg_frame_rate)
    if (!seconds || !fps) { // recordings made in a browser say neither how long they are nor how many pictures they have
      let [last, count] = [0, 0]
      await exec(ffmpeg, [...QUIET, ...input(file), '-map', `0:${v.index}`, '-c', 'copy', '-progress', 'pipe:1', '-f', 'null', '-'], { signal, onLine: (x) => { const m = /^(out_time_us|frame)=(\d+)/.exec(x); if (m && m[1] === 'frame') count = Number(m[2]); else if (m) last = Number(m[2]) / 1e6 } })
      seconds = seconds || Math.max(0, last - lead)
      fps = fps || (seconds && count / seconds) || fraction(v.r_frame_rate)
    }
    return {
      ...found, seconds, lead, width: turned ? h : w, height: turned ? w : h, squeezed: Math.abs(sar - 1) > 0.001,
      fps: Math.min(60, fps), hdr: HDR.includes(v.color_transfer),
      matrix: { bt709: 'bt709', smpte170m: 'bt601', bt470bg: 'bt601', bt2020nc: 'bt2020', bt2020c: 'bt2020' }[v.color_space] || null,
    }
  }
  async function probeClip(file, signal) {
    const info = await probe(file, signal)
    if (info.video === null) throw fail('One of the files has no picture', 422, 'no-picture')
    if (!info.seconds) throw fail('Could not read how long a video is', 422)
    return info
  }

  /** Loudness in LUFS and true peak in dB; -70 stands for silence. `empty`: there is not a single sample. */
  async function loudness(args, filter, signal) {
    const { stdout, stderr } = await exec(ffmpeg, ['-hide_banner', '-nostats', '-nostdin', '-progress', 'pipe:1', ...args, '-af', `${filter ? `${filter},` : ''}ebur128=peak=true:framelog=quiet`, '-f', 'null', '-'], { signal })
    const end = stderr.slice(stderr.lastIndexOf('Summary:'))
    const num = (re) => { const m = re.exec(end); return m && Number.isFinite(Number(m[1])) ? Number(m[1]) : -70 }
    return { lufs: num(/I:\s+(-?[\d.]+) LUFS/), peak: num(/Peak:\s+(-?[\d.]+) dBFS/), empty: !/^out_time_us=[1-9]/m.test(stdout) }
  }

  /** Bring a mix to the target. A limiter keeps the peaks down and takes some loudness with it, so the gain is measured and corrected. */
  async function master(file, signal) {
    const { lufs } = await loudness([...RAW, '-i', file], '', signal)
    if (lufs <= TOO_QUIET) return { filter: 'anull', lufs, quiet: true }
    let [gain, slope, before, got] = [TARGET - lufs, 1, { gain: 0, lufs }, null]
    for (let pass = 0; pass < 8; pass += 1) {
      const filter = `volume=${db(gain)},aresample=${RATE * 4},alimiter=limit=${round(10 ** ((PEAK - 0.5) / 20), 4)}:attack=5:release=80:level=disabled,aresample=${RATE}`
      got = { filter, ...await loudness([...RAW, '-i', file], filter, signal), quiet: false }
      // More gain that makes a film quieter has lifted the noise between its sounds into what is measured.
      if (before.got && gain > before.gain && got.lufs < before.lufs) return before.got
      const off = TARGET - got.lufs
      if (Math.abs(off) < 0.3) break
      // Short, sharp sounds hardly get louder once the limiter holds them, so the step follows from what the last one did.
      if (gain !== before.gain) slope = Math.min(1, Math.max(0.1, (got.lufs - before.lufs) / (gain - before.gain)))
      before = { gain, lufs: got.lufs, got }
      const next = Math.min(MAX_GAIN, gain + Math.min(6, off / slope)) // in small steps, so as not to jump over that point
      if (next === gain) break
      gain = next
    }
    return got
  }

  /** The stretches without speech in a piece of narration. */
  async function pausesIn(file, seconds, lufs, signal) {
    // Compared with how loud this voice is, so that a quiet recording and some noise in the room do no harm.
    const level = lufs > -70 ? lufs - 12 : -38
    const { stderr } = await exec(ffmpeg, ['-hide_banner', '-nostats', '-nostdin', ...RAW, '-i', file, '-af', `silencedetect=noise=${db(level)}:d=0.12`, '-f', 'null', '-'], { signal })
    const pauses = []
    for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
      if (m[1] === 'start') pauses.push({ start: Math.max(0, Number(m[2])), end: seconds })
      else if (pauses.length) pauses[pauses.length - 1].end = Number(m[2])
    }
    return pauses
  }

  /** Write a small file so that it is either there as a whole or not at all. */
  async function save(name, text) {
    const part = join(mediaDir, `${name}.${randomUUID().slice(0, 8)}.part`)
    try { await fsp.writeFile(part, text); await fsp.rename(part, join(mediaDir, name)) } finally { await fsp.rm(part, { force: true }).catch(() => {}) }
  }

  const filming = new Map() // name -> the film being cut, so that two nodes asking for the same one share it

  async function cut(name, request, onProgress, signal) {
    const dir = await fsp.mkdtemp(join(tmpdir(), 'ic-film-'))
    const part = join(mediaDir, `${name}.${randomUUID().slice(0, 8)}.part`)
    try {
      const files = await Promise.all(request.clips.map(fileOf))
      const voiceFiles = await Promise.all(request.voices.map(fileOf))
      const musicFile = request.music ? await fileOf(request.music) : null
      const known = new Map()
      for (const file of files) if (!known.has(file)) known.set(file, await probeClip(file, signal))
      const clips = files.map((file) => known.get(file))
      const plan = layout(clips, request)

      // Narration is decoded first: only then is it known exactly how long it is and where it pauses.
      const voices = []
      for (const [i, file] of voiceFiles.entries()) {
        const raw = join(dir, `voice${i}.raw`)
        if ((await probe(file, signal)).audio === null) throw fail('One of the narrations has no sound', 422, 'no-sound')
        await exec(ffmpeg, [...QUIET, ...input(file), '-map', '0:a:0', '-vn', '-af', `aresample=${RATE},aformat=channel_layouts=stereo`, ...RAW, raw], { signal })
        const seconds = (await fsp.stat(raw)).size / RAW_BYTES
        if (!seconds) throw fail('One of the narrations has no sound', 422, 'no-sound')
        const { lufs } = await loudness([...RAW, '-i', raw], '', signal)
        // Silent, or too short to measure: nothing to go by, so it stays as loud as it is.
        voices.push({ raw, seconds, gain: lufs > -70 ? Math.min(30, VOICE - lufs) : 0, pauses: await pausesIn(raw, seconds, lufs, signal) })
      }
      const before = plan.total / plan.fps
      const fitted = fitVoices(voices.map((v) => v.seconds), before, request.longVoice)
      const hold = voices.length ? Math.ceil(fitted.hold * plan.fps) : 0
      const seconds = (plan.total + hold) / plan.fps
      const samples = Math.round(seconds * RATE)
      const at = (frame) => Math.round(frame / plan.fps * RATE)

      const sounds = []
      const from = []
      let count = 0
      if (request.clipVolume > 0) {
        clips.forEach((c, i) => {
          if (c.audio === null) return
          from.push(...input(files[i]))
          sounds.push({ input: `${count}:${c.audio}`, volume: percent(request.clipVolume), lead: Math.round(c.lead * RATE), start: at(plan.starts[i]), length: at(plan.frames[i]), fadeIn: i ? at(plan.fades[i - 1]) : 0, fadeOut: i < clips.length - 1 ? at(plan.fades[i]) : 0 })
          count += 1
        })
      }
      const spoken = voices.map((v, i) => { from.push(...RAW, '-i', v.raw); count += 1; return { input: `${count - 1}:a`, gain: v.gain, start: Math.round(fitted.starts[i] * RATE) } })
      let music = null
      if (musicFile && request.musicVolume > 0) {
        if ((await probe(musicFile, signal)).audio === null) throw fail('The music has no sound', 422, 'no-sound')
        const { lufs, empty } = await loudness([...input(musicFile), '-map', '0:a:0'], '', signal)
        if (empty) throw fail('The music has no sound', 422, 'no-sound') // it would be repeated for ever
        from.push(...input(musicFile, '-stream_loop', '-1'))
        music = { input: `${count}:a:0`, gain: lufs > -70 ? Math.min(30, MUSIC - lufs) : 0, volume: percent(request.musicVolume) }
      }
      const graph = soundGraph({ clips: sounds, voices: spoken, music, samples, tempo: fitted.tempo })
      let sound = null
      if (graph) {
        const mix = join(dir, 'mix.raw')
        await exec(ffmpeg, [...QUIET, ...from, '-filter_complex', graph, '-map', '[mix]', '-t', String(seconds), ...RAW, mix], { signal })
        sound = { mix, ...await master(mix, signal) }
      }
      onProgress(0.05)

      const pictures = pictureGraph(clips, plan, { fit: request.fit, hold })
      await fsp.mkdir(mediaDir, { recursive: true })
      await exec(ffmpeg, [
        ...QUIET, ...files.flatMap((file) => input(file)), ...(sound ? [...RAW, '-i', sound.mix] : []),
        '-filter_complex', `${pictures}${sound ? `;[${files.length}:a]${sound.filter}[sound]` : ''}`, '-map', '[film]', ...(sound ? ['-map', '[sound]'] : []),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', plan.rate,
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
        ...(sound ? ['-c:a', 'aac', '-b:a', '192k', '-ar', String(RATE)] : []),
        '-map_metadata', '-1', '-movflags', '+faststart', '-progress', 'pipe:1', '-f', 'mp4', part,
      ], { signal, onLine: (x) => { const m = /^out_time_us=(\d+)/.exec(x); if (m) onProgress(0.05 + 0.94 * Math.min(1, Number(m[1]) / 1e6 / seconds)) } })

      const stretches = voices.map((v, i) => {
        const time = (t) => fitted.starts[i] + t / fitted.tempo // also past the end: what is cut off is not squeezed in
        const first = v.pauses[0] && v.pauses[0].start < 0.05 ? v.pauses[0].end : 0
        const final = v.pauses[v.pauses.length - 1]
        const last = final && final.end > v.seconds - 0.05 && final.start > first ? final.start : v.seconds
        if (last - first < 0.1) return { from: time(0), to: time(v.seconds), pauses: [] }
        return { from: time(first), to: time(last), pauses: v.pauses.filter((p) => p.start > first && p.end < last).map((p) => ({ start: time(p.start), end: time(p.end) })) }
      })
      const film = {
        url: mediaUrl(`${name}.mp4`), seconds: round(seconds), width: plan.width, height: plan.height, fps: round(plan.fps),
        lufs: sound ? round(sound.lufs, 1) : null, quiet: !!(sound && sound.quiet),
        held: round(hold / plan.fps), tempo: round(fitted.tempo), cut: round(fitted.cut),
        speech: stretches,
      }
      if (signal && signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      await save(`${name}.json`, JSON.stringify(film)) // the film comes last: one that is there has its facts beside it
      await fsp.rename(part, join(mediaDir, `${name}.mp4`))
      return film
    } finally {
      await Promise.all([fsp.rm(dir, { recursive: true, force: true }), fsp.rm(part, { force: true })].map((p) => p.catch(() => {})))
    }
  }

  /** A film that was cut before, when all of it is still there. */
  async function ready(name) {
    try {
      const film = JSON.parse(await fsp.readFile(join(mediaDir, `${name}.json`), 'utf8'))
      return Array.isArray(film.speech) && await stillThere(join(mediaDir, `${name}.mp4`)) ? film : null
    } catch { return null }
  }

  /** Cut a film. `onProgress` gets numbers from 0 to 1. */
  async function compose(body, onProgress, signal) {
    // The subtitles are a file of their own. The film does not depend on them and keeps its address when they change.
    const { subtitles, ...request } = filmRequest(body)
    request.clips.concat(request.voices, request.music || []).forEach((url) => mediaPath(url))
    const name = nameFor('film', request)
    const { speech, ...film } = await ready(name) || await together(name, request, onProgress, signal)
    const cues = subtitles.length ? subtitlesFor(subtitles, speech, film.seconds) : []
    const srt = cues.length ? srtOf(cues) : ''
    const file = `${name}-${createHash('sha256').update(srt).digest('hex').slice(0, 12)}.srt`
    if (srt) await save(file, srt)
    return { ...film, srt, srtUrl: srt ? mediaUrl(file) : null }
  }

  async function together(name, request, onProgress, signal) {
    // Everybody who asks for the same film waits for the same work, which ends early only when nobody waits any more.
    let job = filming.get(name)
    if (!job) {
      const ac = new AbortController()
      job = { ac, heard: new Set(), at: 0 }
      job.film = cut(name, request, (x) => { job.at = x; for (const tell of job.heard) tell(x) }, ac.signal).finally(() => { if (filming.get(name) === job) filming.delete(name) })
      filming.set(name, job)
    }
    const tell = (x) => onProgress(x)
    job.heard.add(tell)
    tell(job.at)
    let leave
    const left = new Promise((_, reject) => { leave = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); if (signal) { if (signal.aborted) leave(); else signal.addEventListener('abort', leave, { once: true }) } })
    try { return await Promise.race([job.film, left]) } finally {
      if (signal) signal.removeEventListener('abort', leave)
      job.heard.delete(tell)
      if (!job.heard.size) {
        if (filming.get(name) === job) filming.delete(name)
        job.ac.abort()
        await job.film.catch(() => {}) // whoever stops a film can count on ffmpeg having ended and its files being gone
      }
    }
  }

  /** One picture out of a video, at full size: the first, the last, or the one on screen at a given second. */
  async function frame(body, signal) {
    const at = ['first', 'last', 'time'].includes(body.at) ? body.at : 'last'
    const wanted = at === 'time' ? Number(body.seconds) : null
    if (at === 'time' && !(wanted >= 0 && Number.isFinite(wanted))) throw fail('The time has to be a number of seconds', 400)
    const url = String(body.video || '')
    mediaPath(url)
    const name = `${nameFor('frame', { url, at, wanted })}.png`
    const target = join(mediaDir, name)
    if (await stillThere(target)) return { url: mediaUrl(name) }
    const file = await fileOf(url)
    const info = await probeClip(file, signal)
    const end = info.lead + info.seconds
    if (at === 'time' && wanted > end) throw Object.assign(fail(`The video is only ${round(end)} s long`, 422, 'too-late'), { seconds: round(end) })
    const moment = at === 'last' ? end : wanted
    const filter = [info.squeezed ? `${SQUARE},setsar=1` : '', `scale=in_color_matrix=${info.matrix || (Math.min(info.width, info.height) >= 720 ? 'bt709' : 'bt601')}:out_range=pc${info.hdr ? ':out_transfer=bt709:out_primaries=bt709:intent=perceptual' : ''}`, 'format=rgb24'].filter(Boolean).join(',')
    const part = join(mediaDir, `${name}.${randomUUID().slice(0, 8)}.part`)
    try {
      const take = (from, ...only) => exec(ffmpeg, [...QUIET, ...input(file, '-ss', String(round(from, 4))), '-map', `0:${info.video}`, '-an', ...only, '-vf', filter, '-fps_mode', 'passthrough', '-c:v', 'png', '-update', '1', '-f', 'image2', part], { signal })
      // What is on screen at a moment is the last picture that began before it. Look back a little, and further when there was none.
      if (at !== 'first') {
        for (const back of [0.3, 3, Infinity]) {
          const from = Math.max(0, moment - back)
          await take(from, ...(at === 'last' ? [] : ['-t', String(round(moment - from + 0.001, 4))]))
          if (from === 0 || await exists(part)) break
        }
      }
      if (!await exists(part)) await take(0, '-frames:v', '1')
      if (!await exists(part)) throw fail('No picture could be read at that moment', 422)
      await fsp.rename(part, target)
    } finally { await fsp.rm(part, { force: true }).catch(() => {}) }
    return { url: mediaUrl(name) }
  }

  /** What a crash left unfinished. A day old, so that nothing another running dsh is working on is touched. */
  async function sweep() {
    for (const [dir, ours] of [[mediaDir, /^(upload|film|frame)-[\w.-]+\.part$/], [tmpdir(), /^ic-film-\w{6}$/]]) {
      for (const name of await fsp.readdir(dir).catch(() => [])) {
        if (!ours.test(name)) continue
        const path = join(dir, name)
        const { mtimeMs } = await fsp.stat(path).catch(() => ({ mtimeMs: Date.now() }))
        if (Date.now() - mtimeMs > 24 * 3600 * 1000) await fsp.rm(path, { recursive: true, force: true }).catch(() => {})
      }
    }
  }

  return { compose, frame, probe, sweep }
}
