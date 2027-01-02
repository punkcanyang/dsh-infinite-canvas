// Cuts real films from small test clips. Needs ffmpeg; without it only the parts that plan a film are tested. No model is called.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { apply } from '../index.js'
import { filmRequest, fitVoices, layout, parseSrt, pictureGraph, soundGraph, spread, srtOf, subtitleLines, subtitlesFor } from '../film.js'

const have = ['ffmpeg', 'ffprobe'].every((cmd) => spawnSync(cmd, ['-version']).status === 0)
const real = { skip: have ? false : 'needs ffmpeg', concurrency: false }
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-film-test-'))
const media = path.join(home, 'infinite-canvas', 'media')
const url = (name) => `/api/infinite-canvas/media/${name}`
const fileOf = (u) => path.join(media, u.split('/').pop())
let server
let base
let quit

const ff = (...args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { maxBuffer: 1 << 28 }); assert.equal(r.status, 0, String(r.stderr).slice(-600)); return r }
const clip = (name, src, seconds, { sound, rate = 24, more = [] } = {}) => ff('-f', 'lavfi', '-i', `${src}:r=${rate}:d=${seconds}`, ...(sound ? ['-f', 'lavfi', '-i', `${sound}:d=${seconds}`] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ...(sound ? ['-c:a', 'aac'] : []), ...more, path.join(media, name))
const probe = (file) => JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-print_format', 'json', '-show_streams', '-show_format', file], { maxBuffer: 1 << 26 }).stdout)
const videoOf = (file) => { const v = probe(file).streams.find((s) => s.codec_type === 'video'); return { frames: Number(v.nb_read_frames), width: v.width, height: v.height, rate: v.r_frame_rate } }
const volume = (file, from, seconds) => Number(/mean_volume: (-?[\d.]+|-inf)/.exec(String(ff('-ss', String(from), '-t', String(seconds), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-').stderr))[1].replace('-inf', '-99'))
const loud = (file) => { const s = String(ff('-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-').stderr).split('Summary:')[1]; return { lufs: Number(/I:\s+(\S+) LUFS/.exec(s)[1]), peak: Number(/Peak:\s+(\S+) dBFS/.exec(s)[1]) } }
/** The colour of the middle of the picture at a frame. */
const colour = (file, frame, where = '(iw-2)/2:(ih-2)/2') => [...spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame}),crop=2:2:${where},scale=1:1,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-']).stdout.subarray(0, 3)]
const near = (got, want, slack = 12) => assert.ok(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= slack), `${got} is not ${want}`)

const headers = { 'content-type': 'application/json', 'x-infinite-canvas': '1' }
async function compose(body, opts = {}) {
  const r = await fetch(`${base}/compose`, { method: 'POST', headers, body: JSON.stringify(body), ...opts })
  const rows = (await r.text()).trim().split('\n').map((x) => JSON.parse(x))
  const last = rows[rows.length - 1]
  return { status: r.status, ...last, steps: rows.slice(0, -1).map((x) => x.progress), file: last.film && fileOf(last.film.url) }
}
const frame = async (body) => { const r = await fetch(`${base}/frame`, { method: 'POST', headers, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) } }
const upload = async (data, type, more = {}) => { const r = await fetch(`${base}/upload`, { method: 'POST', headers: { ...headers, 'content-type': type, ...more }, body: data }); return { status: r.status, ...(await r.json()) } }

before(async () => {
  process.env.DSH_HOME = home
  fs.mkdirSync(media, { recursive: true })
  for (const [name, age] of [['film-old.abc.part', 48], ['upload-new.part', 1], ['my.part', 48]]) { const f = path.join(media, name); fs.writeFileSync(f, 'x'); const t = new Date(Date.now() - age * 3600e3); fs.utimesSync(f, t, t) }
  let handler
  apply({ effect: (f) => { const end = f(); if (typeof end === 'function') quit = end }, webServer: { register: (r) => { handler = r.handler } } }, {})
  server = http.createServer((q, s) => handler(q, s))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}/api/infinite-canvas`
  if (!have) return
  clip('red.mp4', 'color=red:s=320x180', 2, { sound: 'sine=300' })
  clip('green.mp4', 'color=0x00ff00:s=320x180', 1)
  clip('tall.mp4', 'color=blue:s=180x320', 1, { rate: 30, sound: 'sine=500' })
  // Frame n has grey level 20 + 4n, so a picture says which frame it is.
  clip('count.mp4', 'nullsrc=s=64x64', 2, { more: ['-vf', "geq=lum='20+4*N':cb=128:cr=128", '-qp', '0'] })
  ff('-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*200*t)*lt(mod(t,1),0.8)':d=3:s=22050", path.join(media, 'voice.wav'))
  ff('-f', 'lavfi', '-i', 'sine=800:d=1', path.join(media, 'short.wav'))
  ff('-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*1000*t)':d=1:s=44100", path.join(media, 'music.mp3'))
  ff('-f', 'lavfi', '-i', 'anullsrc=d=2', path.join(media, 'silence.wav'))
})
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(home, { recursive: true, force: true }) })

// ------------------------------------------------------------ planning

test('a film request keeps only known fields, so nothing from the page reaches the filter graph', () => {
  assert.throws(() => filmRequest({ clips: [] }), { status: 400 })
  assert.throws(() => filmRequest({ clips: Array(41).fill('x') }), { status: 400 })
  const r = filmRequest({ clips: ['a', 5, null], transition: 'wipe', ratio: '16:9,movie=/etc/passwd', fit: 'x', longVoice: {}, fade: '9;', clipVolume: 'NaN', musicVolume: 1e9, subtitles: [' a ', null, ''] })
  assert.deepEqual(r, { clips: ['a'], voices: [], music: null, subtitles: ['a'], transition: 'cut', fade: 0, ratio: 'auto', fit: 'pad', longVoice: 'freeze', clipVolume: 100, musicVolume: 400 })
  assert.equal(filmRequest({ clips: ['a'], clipVolume: 0 }).clipVolume, 0)
  assert.equal(filmRequest({ clips: ['a'], clipVolume: '' }).clipVolume, 100)
})

test('clips are laid out in whole frames', () => {
  const c = (seconds, fps = 24, width = 1280, height = 720) => ({ seconds, fps, width, height })
  const cut = layout([c(2), c(3)], { ratio: 'auto', fade: 0 })
  assert.deepEqual([cut.frames, cut.starts, cut.total, cut.width, cut.height], [[48, 72], [0, 48], 120, 1280, 720])
  const fade = layout([c(2), c(0.2), c(3)], { ratio: 'auto', fade: 0.5 })
  assert.deepEqual(fade.fades, [2, 2]) // never more than half of a clip, so two of them fit into the short one
  assert.equal(fade.total, 48 + 5 + 72 - 4)
  assert.equal(layout([c(1, 24), c(1, 29.97)], { ratio: 'auto', fade: 0 }).rate, '30000/1001')
  assert.equal(layout([c(1, 8)], { ratio: 'auto', fade: 0 }).rate, '24/1')
  const tall = layout([c(1), c(1, 24, 1080, 1920)], { ratio: '9:16', fade: 0 })
  assert.deepEqual([tall.width, tall.height], [1080, 1920])
  const odd = layout([c(1, 24, 853, 481)], { ratio: 'auto', fade: 0 })
  assert.equal(odd.width % 2 + odd.height % 2, 0)
  assert.equal(layout([c(1, 24, 7680, 4320)], { ratio: '16:9', fade: 0 }).height, 2160)
})

test('narration that is longer than the pictures: hold, read faster, or cut', () => {
  assert.deepEqual(fitVoices([4], 8, 'freeze'), { tempo: 1, starts: [0], hold: 0, cut: 0 })
  assert.equal(fitVoices([10], 8, 'freeze').hold.toFixed(2), '2.40')
  assert.deepEqual(fitVoices([10], 8, 'speed'), { tempo: 1.25, starts: [0], hold: 0, cut: 0 })
  const much = fitVoices([24], 8, 'speed') // never faster than one and a half; the rest is held
  assert.deepEqual([much.tempo, much.hold.toFixed(2)], [1.5, '8.40'])
  assert.deepEqual(fitVoices([10], 8, 'trim'), { tempo: 1, starts: [0], hold: 0, cut: 2 })
  assert.deepEqual(fitVoices([1, 1], 8, 'freeze').starts, [0, 1.35])
  assert.equal(fitVoices([1, 1, 1], 0.5, 'speed').tempo, 1.5)
  assert.deepEqual(fitVoices([], 8, 'freeze'), { tempo: 1, starts: [], hold: 0, cut: 0 })
})

test('text becomes subtitle lines at sentences, and long ones are cut', () => {
  assert.deepEqual(subtitleLines('今天也要慢一点。一口就是夏天！\n\n慢慢滴，才够冰'), ['今天也要慢一点。', '一口就是夏天！', '慢慢滴，才够冰'])
  assert.deepEqual(subtitleLines('It costs $3.50 today. Come by!'), ['It costs $3.50 today.', 'Come by!'])
  assert.deepEqual(subtitleLines('——\n🎬\n'), [])
  const long = '冷萃燕麦拿铁在冰块之间慢慢散开，清晨的光落在杯子上，一口就是整个夏天的味道'
  assert.ok(subtitleLines(long).length >= 2)
  assert.equal(subtitleLines(long).join(''), long)
  for (const line of [...subtitleLines(long), ...subtitleLines('word '.repeat(60)), ...subtitleLines('慢'.repeat(100))]) assert.ok([...line].reduce((n, c) => n + (c > '\u2e80' ? 2 : 1), 0) <= 36, line)
  assert.ok(subtitleLines('a long English sentence that has to be cut somewhere between two of its words').every((l) => /^\S.*\S$/.test(l) && !/\b(betw|wor|sente)$/.test(l)))
})

test('subtitles follow the narration and change in its pauses', () => {
  const cues = spread(['一二三四', '五六七八'], 0, 4, [{ start: 2, end: 2.5 }, { start: 3.8, end: 4 }])
  assert.deepEqual(cues.map((c) => [c.start, c.end]), [[0, 2.25], [2.25, 4]])
  assert.deepEqual(spread(['一二三四', '五六七八'], 0, 4, []).map((c) => c.end), [2, 4])
  // as many texts as narrations: each belongs to one
  const two = [{ from: 0, to: 2, pauses: [] }, { from: 3, to: 5, pauses: [] }]
  assert.deepEqual(subtitlesFor(['甲', '乙'], two, 8).map((c) => [c.start, c.end, c.text]), [[0, 2, '甲'], [3, 5, '乙']])
  assert.deepEqual(subtitlesFor(['甲'], [], 6).map((c) => [c.start, c.end]), [[0, 6]])
  // ready-made subtitles keep their times, within the film
  const srt = '1\n00:00:01,000 --> 00:00:02,500\n你好\n第二行\n\n2\n00:00:05,000 --> 00:00:09,000\n2027\n\n3\n00:01:00,000 --> 00:01:01,000\n太晚\n'
  assert.deepEqual(subtitlesFor([srt], two, 6), [{ start: 1, end: 2.5, text: '你好\n第二行' }, { start: 5, end: 6, text: '2027' }])
  assert.deepEqual(parseSrt(srtOf(parseSrt(srt))), parseSrt(srt))
  assert.equal(parseSrt('没有时间'), null)
  assert.equal(srtOf([{ start: 3661.5, end: 3662, text: 'x' }]), '1\n01:01:01,500 --> 01:01:02,000\nx\n')
})

test('no sound anywhere gives a film without a sound track', () => {
  assert.equal(soundGraph({ clips: [], voices: [], music: null, samples: 100, tempo: 1 }), null)
  assert.match(pictureGraph([{ video: 0, width: 2, height: 2 }], layout([{ seconds: 1, fps: 24, width: 2, height: 2 }], { ratio: 'auto', fade: 0 }), { fit: 'pad', hold: 0 }), /\[film\]$/)
})

// ------------------------------------------------------------ real films

test('clips come out in order, whole, with silence for the one without sound', real, async () => {
  const r = await compose({ clips: [url('red.mp4'), url('green.mp4'), url('tall.mp4')] })
  assert.equal(r.status, 200, r.error)
  assert.deepEqual(videoOf(r.file), { frames: 120, width: 320, height: 180, rate: '30/1' })
  near(colour(r.file, 30), [254, 0, 0]); near(colour(r.file, 75), [0, 255, 0]); near(colour(r.file, 105), [0, 0, 254])
  near(colour(r.file, 105, '4:(ih-2)/2'), [0, 0, 0]) // the upright clip keeps its shape, with black beside it
  near(colour(r.file, 59), [254, 0, 0]); near(colour(r.file, 60), [0, 255, 0])
  assert.ok(volume(r.file, 2.2, 0.6) < -50, 'the silent clip is silent')
  assert.ok(volume(r.file, 0.5, 1) > -30)
  assert.ok(Math.abs(Number(probe(r.file).format.duration) - 4) < 0.05)
  assert.equal(r.steps[r.steps.length - 1] > 50, true); assert.deepEqual(r.steps, [...r.steps].sort((a, b) => a - b))
  const other = await compose({ clips: [url('green.mp4'), url('red.mp4')] })
  near(colour(other.file, 5), [0, 255, 0])
})

test('a dissolve mixes the two pictures and takes its time from both', real, async () => {
  const r = await compose({ clips: [url('red.mp4'), url('green.mp4')], transition: 'fade', fade: 0.5 })
  assert.equal(r.error, undefined)
  assert.equal(videoOf(r.file).frames, 48 + 24 - 12)
  const [red, green] = colour(r.file, 42)
  assert.ok(red > 60 && red < 220 && green > 60 && green < 220, `${red},${green}`)
  near(colour(r.file, 34), [254, 0, 0]); near(colour(r.file, 50), [0, 255, 0])
  const twelve = await compose({ clips: Array.from({ length: 12 }, (_, i) => url(i % 2 ? 'red.mp4' : 'green.mp4')), transition: 'fade', fade: 0.5 })
  assert.equal(videoOf(twelve.file).frames, 6 * 48 + 6 * 24 - 11 * 12)
})

test('another shape: black bars or a filled picture', real, async () => {
  const pad = await compose({ clips: [url('red.mp4')], ratio: '9:16' })
  assert.deepEqual([videoOf(pad.file).width, videoOf(pad.file).height], [180, 320])
  near(colour(pad.file, 5, '(iw-2)/2:4'), [0, 0, 0]); near(colour(pad.file, 5), [254, 0, 0])
  const crop = await compose({ clips: [url('red.mp4')], ratio: '9:16', fit: 'crop' })
  near(colour(crop.file, 5, '(iw-2)/2:4'), [254, 0, 0])
})

test('the finished film is at -14 LUFS, with and without narration and music', real, async () => {
  for (const body of [{}, { voices: [url('voice.wav')] }, { music: url('music.mp3') }, { voices: [url('voice.wav')], music: url('music.mp3') }]) {
    const r = await compose({ clips: [url('red.mp4'), url('red.mp4')], ...body })
    const { lufs, peak } = loud(r.file)
    assert.ok(Math.abs(lufs + 14) <= 1, `${JSON.stringify(body)}: ${lufs} LUFS`)
    assert.ok(peak <= -0.5, `${JSON.stringify(body)}: ${peak} dBTP`)
    assert.ok(Math.abs(r.film.lufs - lufs) < 0.6, 'the node says what it is')
    assert.equal(probe(r.file).streams.find((s) => s.codec_type === 'audio').sample_rate, '48000')
  }
})

test('music is low while somebody speaks, comes back afterwards, and lasts to the end', real, async () => {
  const r = await compose({ clips: [url('red.mp4'), url('red.mp4'), url('red.mp4')], voices: [url('voice.wav')], music: url('music.mp3'), clipVolume: 0 })
  const only = path.join(home, 'music-only.wav') // the music is a 1000 Hz tone, the narration a 200 Hz one
  ff('-i', r.file, '-vn', '-af', 'highpass=f=700:p=2,highpass=f=700:p=2,highpass=f=700:p=2', only)
  const [speaking, pause, later] = [volume(only, 1.1, 0.5), volume(only, 1.82, 0.15), volume(only, 4, 0.5)]
  assert.ok(later - speaking > 8, `${speaking} while speaking, ${later} after`)
  assert.ok(later - pause > 5, `${pause} in a short pause, ${later} after`)
  assert.ok(volume(only, 5.9, 0.1) < later - 10, 'it fades out')
})

test('narration longer than the film: the last picture stays, and nothing of the voice is lost', real, async () => {
  const r = await compose({ clips: [url('green.mp4'), url('red.mp4')], voices: [url('voice.wav'), url('short.wav')] })
  assert.ok(Math.abs(r.film.held - 1.75) < 0.05, String(r.film.held))
  assert.equal(videoOf(r.file).frames, Math.round(r.film.seconds * 24))
  near(colour(r.file, videoOf(r.file).frames - 1), [254, 0, 0])
  assert.ok(volume(r.file, 3.5, 0.7) > -30, 'the second narration follows the first')
  const trim = await compose({ clips: [url('green.mp4')], voices: [url('voice.wav')], longVoice: 'trim' })
  assert.deepEqual([videoOf(trim.file).frames, trim.film.cut, trim.film.held], [24, 2, 0])
  const speed = await compose({ clips: [url('red.mp4')], voices: [url('voice.wav')], longVoice: 'speed' })
  assert.deepEqual([videoOf(speed.file).frames, speed.film.tempo, speed.film.held], [48, 1.5, 0])
})

test('subtitles come as an SRT file beside the film', real, async () => {
  const r = await compose({ clips: [url('red.mp4'), url('red.mp4')], voices: [url('voice.wav')], subtitles: ['慢慢滴。\n才够冰。\n一口夏天。'] })
  const cues = parseSrt(r.film.srt)
  assert.deepEqual(cues.map((c) => c.text), ['慢慢滴。', '才够冰。', '一口夏天。'])
  assert.ok(Math.abs(cues[0].end - 0.9) < 0.06 && Math.abs(cues[1].end - 1.9) < 0.06, JSON.stringify(cues)) // in the pauses of the voice
  assert.ok(cues[2].end < 2.9)
  const served = await fetch(new URL(r.film.srtUrl, base))
  assert.equal(served.headers.get('content-type'), 'text/plain; charset=utf-8')
  assert.equal(await served.text(), r.film.srt)
})

test('silence stays silent, and a film of silent clips has no sound track', real, async () => {
  const r = await compose({ clips: [url('green.mp4')] })
  assert.equal(probe(r.file).streams.length, 1); assert.equal(r.film.lufs, null)
  const quiet = await compose({ clips: [url('green.mp4')], voices: [url('silence.wav')], longVoice: 'trim' })
  assert.equal(quiet.film.quiet, true); assert.ok(volume(quiet.file, 0, 1) < -80)
  const off = await compose({ clips: [url('red.mp4')], clipVolume: 0 })
  assert.equal(probe(off.file).streams.length, 1)
})

test('the same request gives the same film without cutting it again; another one does not', real, async () => {
  const body = { clips: [url('green.mp4'), url('green.mp4')] }
  const [a, b] = await Promise.all([compose(body), compose(body)])
  assert.equal(a.film.url, b.film.url)
  const { ino } = fs.statSync(a.file)
  fs.utimesSync(a.file, 1e9, 1e9)
  const again = await compose(body)
  assert.ok(Date.now() - fs.statSync(a.file).mtimeMs < 60000, 'it counts as new, so that it is not cleared out')
  assert.deepEqual([again.film, again.steps.length, fs.statSync(a.file).ino], [a.film, 0, ino])
  assert.notEqual((await compose({ ...body, ratio: '1:1' })).film.url, a.film.url)
  fs.rmSync(a.file)
  assert.equal((await compose(body)).film.url, a.film.url); assert.ok(fs.existsSync(a.file))
})

test('files a crash left behind are removed after a day, and only those', () => {
  assert.deepEqual(['film-old.abc.part', 'upload-new.part', 'my.part'].map((f) => fs.existsSync(path.join(media, f))), [false, true, true])
})

test('stopping ends ffmpeg and leaves nothing behind', real, async () => {
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', path.join(media, 'long.mp4'))
  const before = fs.readdirSync(media).sort()
  const ac = new AbortController()
  const r = await fetch(`${base}/compose`, { method: 'POST', headers, body: JSON.stringify({ clips: [url('long.mp4')] }), signal: ac.signal })
  await r.body.getReader().read()
  ac.abort()
  for (let i = 0; i < 100 && fs.readdirSync(media).length !== before.length; i += 1) await new Promise((f) => setTimeout(f, 50))
  await new Promise((f) => setTimeout(f, 200))
  assert.deepEqual(fs.readdirSync(media).sort(), before)
  assert.ok(!spawnSync('pgrep', ['-f', `${media}.*long.mp4`]).stdout.length)
})

test('what cannot be used is refused in words', real, async () => {
  assert.equal((await compose({ clips: [url('voice.wav')] })).code, 'no-picture')
  assert.equal((await compose({ clips: [url('gone.mp4')] })).code, 'file-gone')
  assert.equal((await compose({ clips: [url('red.mp4')], voices: [url('green.mp4')] })).code, 'no-sound')
  assert.equal((await compose({ clips: ['/etc/passwd'] })).status, 400)
  assert.equal((await compose({ clips: [url('x.part')] })).status, 400)
  assert.equal((await fetch(`${base}/compose`, { method: 'POST', body: '{}' })).status, 403)
})

// ------------------------------------------------------------ single frames

test('the first frame, the last one, and the one on screen at a given second', real, async () => {
  const level = async (body) => { const r = await frame({ video: url('count.mp4'), ...body }); assert.equal(r.status, 200, r.error); return Math.round(((colour(fileOf(r.url), 0)[0] * 219 / 255 + 16) - 20) / 4) }
  assert.equal(await level({ at: 'first' }), 0)
  assert.equal(await level({ at: 'last' }), 47)
  for (const [seconds, n] of [[0, 0], [0.5, 12], [0.52, 12], [1, 24], [1.99, 47], [2, 47]]) assert.equal(await level({ at: 'time', seconds }), n, `${seconds} s`)
  const late = await frame({ video: url('count.mp4'), at: 'time', seconds: 3 })
  assert.deepEqual([late.status, late.code, late.seconds], [422, 'too-late', 2])
  assert.equal((await frame({ video: url('count.mp4'), at: 'time', seconds: 'x' })).status, 400)
  const a = await frame({ video: url('tall.mp4'), at: 'last' })
  assert.equal(a.url, (await frame({ video: url('tall.mp4'), at: 'last' })).url) // the same picture keeps its address
  assert.deepEqual([videoOf(fileOf(a.url)).width, videoOf(fileOf(a.url)).height], [180, 320])
  ff('-i', path.join(media, 'green.mp4'), '-f', 'lavfi', '-i', 'sine=300:d=6', '-c:v', 'copy', path.join(media, 'longer-sound.mp4'))
  near(colour(fileOf((await frame({ video: url('longer-sound.mp4'), at: 'last' })).url), 0), [0, 255, 0])
})

// ------------------------------------------------------------ uploads

test('uploads are written as they come, and named after what is in them', real, async () => {
  const red = fs.readFileSync(path.join(media, 'red.mp4'))
  const r = await upload(red, 'video/mp4')
  assert.deepEqual([r.status, r.mime], [200, 'video/mp4'])
  assert.deepEqual(fs.readFileSync(fileOf(r.url)), red)
  assert.match(r.url, /\.mp4$/)
  const before = fs.readdirSync(media).length
  // A playlist can make ffmpeg open other files. Calling it a video does not make it one.
  for (const [data, type] of [['#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n', 'video/mp4'], ['ffconcat version 1.0\nfile /etc/passwd\n', 'video/mp4'], ['<svg/>', 'image/svg+xml'], ['hello', 'image/png']]) assert.equal((await upload(data, type)).status, 415, type)
  assert.equal((await upload('', 'image/png')).status, 400)
  ff('-f', 'lavfi', '-i', 'sine=300:d=1', '-c:a', 'aac', path.join(home, 'sound.mp4'))
  assert.equal((await upload(fs.readFileSync(path.join(home, 'sound.mp4')), 'video/mp4')).code, 'no-picture')
  assert.match((await upload(fs.readFileSync(path.join(home, 'sound.mp4')), 'audio/mp4')).url, /\.m4a$/)
  assert.equal((await upload(red, 'video/mp4', { 'x-infinite-canvas': '0' })).status, 403)
  assert.equal(fs.readdirSync(media).length, before + 1) // the sound; nothing of what was refused
})

test('an upload that is cut off leaves nothing behind', async () => {
  const before = fs.readdirSync(media).length
  await new Promise((resolve) => {
    const q = http.request(`${base}/upload`, { method: 'POST', headers: { ...headers, 'content-type': 'video/mp4', 'content-length': 1e6 } })
    q.on('error', resolve)
    q.write(Buffer.alloc(2e5)); setTimeout(() => q.destroy(new Error('gone')), 100)
  })
  for (let i = 0; i < 60 && fs.readdirSync(media).length !== before; i += 1) await new Promise((f) => setTimeout(f, 50))
  assert.equal(fs.readdirSync(media).length, before)
})

// ------------------------------------------------------------ found in review

/** When white flashes are seen and when beeps are heard. */
const flashes = (file) => { const d = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=100,scale=1:1,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 }).stdout; return [...d].flatMap((v, i) => (v > 128 && !(d[i - 1] > 128) ? [i / 100] : [])) }
const beeps = (file) => { const d = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '1000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 }).stdout; const at = []; let last = -1e9; for (let i = 0; i < d.length / 2; i += 1) if (Math.abs(d.readInt16LE(i * 2)) > 3000) { if (i - last > 200) at.push(i / 1000); last = i } return at }

test('a clip whose picture starts after its sound: in step, and every frame can be taken', real, async () => {
  ff('-f', 'lavfi', '-i', "nullsrc=s=160x90:r=30:d=4,geq=lum='if(lt(mod(T+0.001,1),0.1),235,16)':cb=128:cr=128", '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*440*t)*lt(mod(t,1),0.1)':d=4:s=48000", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '24', '-c:a', 'aac', path.join(home, 'step.mp4'))
  for (const ext of ['mp4', 'mkv']) ff('-i', path.join(home, 'step.mp4'), '-ss', '0.7', '-c', 'copy', path.join(media, `late.${ext}`))
  ff('-i', path.join(home, 'step.mp4'), '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov', path.join(media, 'frag.mp4'))
  for (const name of ['late.mp4', 'late.mkv', 'frag.mp4']) {
    const r = await compose({ clips: [url(name)] })
    const [see, hear] = [flashes(r.file), beeps(r.file)]
    assert.ok(see.length >= 2 && see.every((t) => hear.some((x) => Math.abs(x - t) < 0.06)), `${name}: ${see} / ${hear}`)
    const pictures = spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', path.join(media, name)]).stdout
    assert.ok(Math.abs(r.film.seconds - parseInt(pictures, 10) / 30) < 0.05, `${name}: ${r.film.seconds} s for ${parseInt(pictures, 10)} pictures`)
    for (const at of ['first', 'last']) assert.equal((await frame({ video: url(name), at })).status, 200, `${name} ${at}`)
    for (const seconds of [0, 1, 3]) assert.equal((await frame({ video: url(name), at: 'time', seconds })).status, 200, `${name} ${seconds}`)
  }
})

test('narration that is cut off takes its subtitles with it', real, async () => {
  const cues = parseSrt((await compose({ clips: [url('red.mp4')], voices: [url('voice.wav')], longVoice: 'trim', subtitles: ['慢慢滴。\n才够冰。\n一口夏天。'] })).film.srt)
  assert.deepEqual(cues.map((c) => c.text), ['慢慢滴。', '才够冰。'])
  assert.ok(Math.abs(cues[1].start - 0.9) < 0.06 && cues[1].end <= 2)
  const second = await compose({ clips: [url('green.mp4')], voices: [url('voice.wav'), url('short.wav')], longVoice: 'trim', subtitles: ['甲', '乙'] })
  assert.deepEqual(parseSrt(second.film.srt).map((c) => c.text), ['甲'])
})

test('other subtitles do not change the film', real, async () => {
  const body = { clips: [url('red.mp4')], voices: [url('short.wav')] }
  const [a, b] = [await compose({ ...body, subtitles: ['Hello thre.'] }), await compose({ ...body, subtitles: ['Hello three.'] })]
  assert.equal(a.film.url, b.film.url); assert.equal(b.steps.length, 0)
  assert.notEqual(a.film.srtUrl, b.film.srtUrl)
  assert.match(fs.readFileSync(fileOf(b.film.srtUrl), 'utf8'), /Hello three\./)
  assert.equal(a.film.url, (await compose(body)).film.url)
  assert.equal(a.film.speech, undefined)
})

test('quiet or noisy narration still tells where it pauses', real, async () => {
  for (const [name, voice, noise] of [['faint', 0.006, 0], ['noisy', 0.25, 0.012]]) {
    ff('-f', 'lavfi', '-i', `aevalsrc='${voice}*sin(2*PI*220*t)*between(t,1,3)*lt(mod(t,1),0.8)+${noise}*(2*random(0)-1)':d=4:s=48000`, path.join(media, `${name}.wav`))
    const cues = parseSrt((await compose({ clips: [url('red.mp4'), url('red.mp4')], voices: [url(`${name}.wav`)], subtitles: ['一二三。\n四五六。'] })).film.srt)
    assert.ok(Math.abs(cues[0].start - 1) < 0.1 && Math.abs(cues[0].end - 1.9) < 0.1 && Math.abs(cues[1].end - 2.8) < 0.1, `${name} ${JSON.stringify(cues)}`)
  }
})

test('short, sharp sounds reach the target too', real, async () => {
  ff('-i', path.join(media, 'red.mp4'), '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*2000*t)*exp(-200*mod(t,0.4))+0.0005*(2*random(0)-1)':d=2:s=48000", '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', path.join(media, 'ticks.mp4'))
  const { lufs, peak } = loud((await compose({ clips: [url('ticks.mp4'), url('ticks.mp4')] })).file)
  assert.ok(Math.abs(lufs + 14) <= 1 && peak <= -0.5, `${lufs} LUFS, ${peak} dBTP`)
})

test('a recording without a frame rate does not set one of 60; rounding leaves no black line', real, async () => {
  const webm = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=24:d=2', '-c:v', 'libvpx', '-deadline', 'realtime', '-f', 'webm', 'pipe:1'], { maxBuffer: 1 << 26 }).stdout
  fs.writeFileSync(path.join(media, 'rec.webm'), webm)
  const r = await compose({ clips: [url('rec.webm')] })
  assert.deepEqual([r.film.fps, r.film.seconds], [24, 2])
  ff('-f', 'lavfi', '-i', 'color=white:s=720x480:r=24:d=0.5,setsar=32/27', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(media, 'dv.mp4'))
  const dv = await compose({ clips: [url('dv.mp4')] })
  assert.ok(colour(dv.file, 2, 'iw-2:ih/2').every((v) => v > 240), String(colour(dv.file, 2, 'iw-2:ih/2')))
  const still = await frame({ video: url('dv.mp4'), at: 'first' })
  assert.ok(colour(fileOf(still.url), 0, 'iw-2:ih/2').every((v) => v > 240))
})

test('a music file without a sample, and a damaged video, are refused in words', real, async () => {
  const wav = Buffer.alloc(44); wav.write('RIFF', 0); wav.writeUInt32LE(36, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36)
  fs.writeFileSync(path.join(media, 'empty.wav'), wav)
  assert.equal((await compose({ clips: [url('red.mp4')], music: url('empty.wav') }, { signal: AbortSignal.timeout(8000) })).code, 'no-sound')
  const half = fs.readFileSync(path.join(media, 'red.mp4')).subarray(0, 6000)
  const r = await upload(half, 'video/mp4')
  assert.deepEqual([r.status, r.code], [422, 'unreadable']); assert.ok(!r.error.includes('/'))
  fs.writeFileSync(path.join(media, 'half.mp4'), half)
  assert.equal((await frame({ video: url('half.mp4') })).code, 'unreadable')
})

test('a few knocks do not pull the noise of the room up with them', real, async () => {
  ff('-f', 'lavfi', '-i', 'color=red:s=160x90:r=12:d=12', '-f', 'lavfi', '-i', "aevalsrc='0.6*sin(2*PI*180*t)*exp(-60*mod(t,2))+0.0017*(2*random(0)-1)':d=12:s=48000", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', path.join(media, 'knock.mp4'))
  const between = (file) => Number(/RMS level dB: (-?[\d.]+)/.exec(spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-vn', '-af', 'atrim=3:3.9,astats=measure_perchannel=none', '-f', 'null', '-']).stderr.toString())[1])
  const { file } = await compose({ clips: [url('knock.mp4')] })
  const rise = between(file) - between(path.join(media, 'knock.mp4'))
  assert.ok(rise < 30, `the noise rose by ${rise} dB, to ${loud(file).lufs} LUFS`)
})

test('matroska: a first picture without a time, and lengths as mkvmerge writes them', real, async () => {
  ff('-itsoffset', '-0.3', '-i', path.join(home, 'step.mp4'), '-c', 'copy', '-avoid_negative_ts', 'disabled', path.join(media, 'neg.mkv'))
  const r = await compose({ clips: [url('neg.mkv')] })
  const [see, hear] = [flashes(r.file), beeps(r.file)]
  assert.ok(see.length >= 2 && see.every((t) => hear.some((x) => Math.abs(x - t) < 0.06)), `${see} / ${hear}`)
  ff('-i', path.join(media, 'late.mkv'), '-c', 'copy', '-copyts', '-metadata:s:v', '_STATISTICS_WRITING_APP=mkvmerge', path.join(home, 'stat.mkv'))
  const text = fs.readFileSync(path.join(home, 'stat.mkv'), 'latin1'); const tag = /DURATION[^\d]{1,8}(00:00:0\d\.\d{9})/.exec(text)[1]
  const before = (await compose({ clips: [url('late.mkv')] })).film.seconds
  const length = `00:00:0${before.toFixed(2)}0000000`
  assert.equal(length.length, tag.length)
  fs.writeFileSync(path.join(media, 'stat.mkv'), Buffer.from(text.replace(tag, length), 'latin1'))
  assert.ok(Math.abs((await compose({ clips: [url('stat.mkv')] })).film.seconds - before) < 0.05)
})

test('quitting ends what is under way before it returns', real, async () => {
  const before = fs.readdirSync(media).sort()
  const r = await fetch(`${base}/compose`, { method: 'POST', headers, body: JSON.stringify({ clips: [url('long.mp4')], ratio: '1:1' }) })
  await r.body.getReader().read()
  await quit()
  assert.deepEqual(fs.readdirSync(media).sort(), before)
  assert.ok(!spawnSync('pgrep', ['-f', `${media}.*long.mp4`]).stdout.length)
})

test('what quitting interrupts is an error for the page, and nothing starts any more', real, async () => {
  const before = fs.readdirSync(media).sort()
  const late = await frame({ video: url('long.mp4'), at: 'time', seconds: 7.77 })
  assert.deepEqual([late.status, late.code], [503, 'closing'])
  const r = await upload(fs.readFileSync(path.join(media, 'red.mp4')), 'video/mp4')
  assert.deepEqual([r.status, r.code, r.url], [503, 'closing', undefined])
  assert.equal((await compose({ clips: [url('long.mp4')], ratio: '9:16' })).film, undefined)
  assert.deepEqual(fs.readdirSync(media).sort(), before)
})
