<p align="center">
  <img src="assets/readme/hero-en.jpg" width="100%" alt="Infinite Canvas: one brief in; copy, images, voice-over and a reviewed video out. On the right, a video node and a video review that scored 86">
</p>

<p align="center"><a href="README.md">简体中文</a> · English</p>

Infinite Canvas is a plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh). Put nodes on a canvas, connect them, press Run workflow once, and text, image, video and speech models hand work to each other in order. Finished videos are sampled, listened to and scored line by line. If one falls short, it can be made again with the reviewer's notes. The clips you keep can then be cut into a film with narration, music and subtitles, on the same canvas.

## One canvas, one finished short

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/overview-dark-en.jpg">
  <img src="assets/readme/overview-light-en.jpg" width="100%" alt="The full canvas for a coffee shop's product video: a sticky note feeds text, decision and rerank nodes, which produce a video, an image, a voice-over and a post">
</picture>

This canvas was run for real. The demo text is in Traditional Chinese; the yellow note asks for an 8-second video about a coffee shop's new drink.

1. A text node turns the brief into a video prompt, a video node makes the clip, and a review node checks picture and sound. It scored 86.
2. A decision node chooses between "fresh summer" and "warm and cosy". Only the chosen key visual is generated.
3. A rerank node picks the best of five taglines. That line becomes a voice-over script, then speech, then a draft post.

## Videos get reviewed

<img src="assets/readme/review-en.jpg" width="100%" alt="The video review node: criteria, sound check and redo settings on the left; eight sampled frames, loudness figures and per-criterion comments on the right">

Write one criterion per line. `|` sets its weight, and a leading `!` makes it a must-pass. The node samples up to 24 frames, measures loudness and silence, transcribes speech, and asks a vision model to score each line.

A failed video can be redone automatically, up to a limit you set (five at most), with the review notes added to the prompt. Every version is kept. The node shows them side by side with their scores and passes on the one that missed the fewest must-pass items and scored highest. If you prefer another, click it: the video node and everything else linked to it switch to that version too. Pass and Fail are separate outputs, so each can lead somewhere different.

You can also require a length, an aspect ratio or a minimum mean volume. `ffmpeg` measures these without asking a model, and a video that misses one fails whatever its score. New video review nodes ask for a mean volume of at least -40 dB; clear the field to skip the check.

Image review works from the same kind of criteria. It takes up to 12 pictures at once and passes on the best. Linked to a single image generation node, it can have the picture redone as well.

## Make a few, keep one

An image node can make one to four pictures at a time. They appear in a grid. Click one, and that is the only picture the nodes after it receive; until you choose, it's the first. Choosing another costs nothing. Nodes that used the old one are marked Out of date, and if you switch back they are current again.

Link the image node to an image review and every picture gets a score. The winner becomes the chosen picture on the image node too. A video linked straight to the image node waits for that decision, so it isn't made from the wrong picture first. It also waits when the review can't judge a picture and asks you, or when one of its requests fails. Change the choice by hand on either node and the other follows. A review linked to several image nodes only picks what it passes on itself; the choice on each image node stays as it was.

Each image node keeps its last five results. Page through them with the arrows above the grid: whichever you stop at is the one passed on, with the picture you had chosen then. A result made with another prompt or other settings is marked Out of date, and Run changes makes new pictures in its place. To go on with the old ones, put the old prompt and settings back first.

## The last step happens here too

<img src="assets/readme/film-en.jpg" width="100%" alt="The film node: two clips that can be dragged into order with transition, shape and narration settings on the left; the finished film at -14 LUFS and its SRT subtitles, ready to download, on the right">

The Film node takes several videos, narration, music and subtitle text, and cuts them together with `ffmpeg` on your own computer. No model is called, so it costs nothing. Drag the clips into order inside the node, and choose between cuts and dissolves. Music drops while somebody is speaking, and the finished film comes out at -14 LUFS. If the narration is longer than the pictures, the last frame is held; you can have the voice sped up or the rest cut off instead.

Subtitles come as a separate SRT file. Text is broken at punctuation and given time by its length, with changes moved to pauses in the narration where possible. These times are estimates, not a word-by-word alignment. Text that already is in SRT format keeps its own times.

To make one shot continue another, take the last frame with Grab frame and link it to the next video's First frame. Footage you already have goes into a Video asset node, ready to be reviewed or cut in.

## The road not taken costs nothing

<img src="assets/readme/decision-en.jpg" width="100%" alt="A decision node picks one branch and the image node above produces a picture; the image node on the other branch is greyed out and marked Skipped">

A decision node asks a model to pick one of your options. A condition node follows a rule to True or False. Everything on the other branch turns grey, reads Skipped, and never calls a model.

## Change one thing, rerun one thing

<img src="assets/readme/changes-en.jpg" width="100%" alt="After editing the tagline note: the run button reads Run changes (1), the rerank node is marked Out of date, and the text and speech nodes after it are marked May be out of date">

Edit a note or a setting, and the nodes it affects are marked Out of date straight away. Everything after them reads May be out of date. Run changes runs only those, and if a node comes back with the same answer as before, the nodes below it are left alone. In the picture the taglines were edited, so the video side won't run.

If the inputs are fine but you don't like the result, press Get another result in the node's top right corner. An image node keeps the earlier pictures. A video node with no review linked to it replaces the old video. To start from scratch, open the arrow next to the run button and choose Rerun everything.

## Video is expensive, so it asks first

<img src="assets/readme/safety-en.jpg" width="100%" alt="Three states: the confirmation before a run, the buttons shown when a review can't be read, and a video job kept after stopping">

- Before a run, you see the most model nodes that can run, how many videos can be made, and how many more a failed review could add. It only asks when video is involved; text and images run straight away, and so do redos asked for by an image review. Four pictures cost four times as much as one.
- When two reviews judge the same video and one that can redo it also reads the other's report, no version is chosen: the newest goes out. If it keeps failing, every run redoes it again, so every run asks first, for pictures too.
- If a model's answer can't be read, nothing is scored and nothing is redone. The node shows what the model said and waits for you.
- A video job is written to disk before the request goes out. After a page reload, a stop or a dsh restart, Keep checking picks up the same video.

## Install

You need dsh 0.4 or later and an OpenAI-compatible model gateway. Video review, Film and Grab frame also need `ffmpeg` and `ffprobe`. Image review needs `ffprobe` only when you require an aspect ratio.

```bash
dsh plugin --profile web add github:punkcanyang/dsh-infinite-canvas
```

Restart `dsh web`, and Infinite canvas appears in the left sidebar.

For a first try, double-click an empty spot to add a note and write a one-line brief. Add a Text generation node, drag from the dot on the note's right edge to the node's Prompt port, and press Run workflow.

## Connect your models

By default the plugin talks to a local Magpie gateway at `http://127.0.0.1:3425` and reads its key from the `MAGPIE_GATEWAY_KEY` environment variable. To use another gateway, add this to `~/.dsh/profiles/web/cordis.patch.yml` and restart dsh:

```yaml
- id: infinite-canvas
  name: '@local/infinite-canvas'
  config:
    baseURL: https://gateway.example.com
    apiKeyEnv: MY_GATEWAY_KEY
    limits:
      image: 3
```

`apiKeyEnv` is the name of an environment variable. Don't put the key itself in this file.

<details>
<summary>All settings</summary>

| Setting | Default | What it does |
| --- | --- | --- |
| `baseURL` | `http://127.0.0.1:3425` | Gateway address, without `/v1` |
| `apiKeyEnv` | none | Name of the environment variable holding the key. Required for a gateway on another machine, because the Magpie key is never sent to other addresses |
| `limits.text` | `4` | Text requests running at once |
| `limits.image` | `2` | Image requests running at once |
| `limits.video` | `1` | Videos generating at once |
| `limits.render` | `1` | Films being cut at once |
| `mediaDir` / `boardsDir` / `jobsDir` | Folders of the same name in `~/.dsh/infinite-canvas/` | Where media, canvases and video jobs are stored |
| `ffmpeg` / `ffprobe` | Found on `PATH` | Paths to the executables |
| `trash` | `true` | Use the system Trash when clearing out media. With `false`, or where there is no usable Trash, files go to `media/.trash` |

Each limit can go up to 16.

</details>

<details>
<summary>Gateway endpoints each node uses</summary>

| Node | Endpoint |
| --- | --- |
| Model list | `GET /v1/models?kind=…` |
| Text generation, decision, video review, image review, audio understanding | `POST /v1/chat/completions` |
| Image generation | `POST /v1/images/generations`, or `/v1/images/edits` with a reference image |
| Video generation | `POST /v1/videos`, `GET /v1/videos/{id}`, `GET /v1/videos/{id}/content` |
| Speech synthesis | `POST /v1/audio/speech` |
| Transcription | `POST /v1/audio/transcriptions` |
| Embedding | `POST /v1/embeddings` |
| Rerank | `POST /v1/rerank` |

Film and Grab frame run on your computer and don't use the gateway. If your gateway lacks an endpoint, only the nodes that use it stop working.

</details>

## 18 kinds of node

| Group | Nodes | What they do |
| --- | --- | --- |
| Input | Note, image asset, audio asset, video asset | Write text, upload pictures and videos, upload or record sound |
| Generate | Text, image, video, speech | Text can read images, images can use references, video can start from a given first frame |
| Understand | Transcription, embedding, rerank, video review, image review | Turn speech into text, compare meaning, sort by relevance, score videos and pictures |
| Edit | Film, grab frame | Cut videos, narration, music and subtitles together, take a single frame |
| Logic | Decision, condition, template | Let a model choose a branch, follow a rule, join several texts |

Ports are coloured by type, and two ports that don't match won't connect. A condition puts out whatever it lets through, so text is still text after it and can't go into a reference picture. Wrong links that an older canvas already has are drawn in red. The node they lead to says what is wrong and won't run until you fix the link.

Write `{{input}}` in an instruction to insert what comes from upstream.

## Controls and shortcuts

| To | Do this |
| --- | --- |
| Add a node | Double-click empty space or press Add module, then type to search. Drag a link from an output onto empty space to list the nodes it fits; the one you choose is connected for you |
| Rename a node | Double-click its title, or select it and press the pencil |
| Choose a model | Click the model name and type to search; the ones you used last come first |
| Pan, zoom | Drag empty space; `⌘`/`Ctrl` + wheel |
| Select several nodes | Hold `Shift` and drag a box, or hold `Shift` and click them one by one; `⌘`/`Ctrl` + `A` selects all |
| Undo, redo | `⌘`/`Ctrl` + `Z`, with `Shift` to redo; there are toolbar buttons too |
| Copy, cut, paste | `⌘`/`Ctrl` + `C`, `X`, `V`, also into another canvas; `⌘`/`Ctrl` + `D` duplicates in place |
| Delete | `Delete` or Backspace |
| Switch tabs | `Alt` + `←`/`→` |

Once a node has a result, its settings shrink to one line and leave the room to the picture, video or score. Click that line to open them again. Settings you are typing in stay open. The ? in the lower left corner lists the gestures.

Each canvas remembers its last 100 steps. Adding, removing and renaming nodes, linking, moving, resizing and changing settings can all be undone, and one drag or one burst of typing counts as a single step. Undo takes back your edits, never the results of a run: a video node deleted by mistake returns with its video, and a result made after a settings change stays where it is. The steps are gone after a page reload.

Copied nodes keep their settings and the links between them. They carry no results, so a copy never passes for something that has already run.

Closing a tab does not delete a canvas; it stays in the Library. If you did delete one, restore it from Recently deleted at the bottom of the Library.

## Saving, moving and clearing out

Changes are saved as you work. If one canvas was changed in two windows, the window that saves second stops and asks: save its version as a copy, or discard it and load the newer one. Until you decide, that window saves nothing and requests no new videos. If you close it without deciding, its version is kept as a canvas with "changes from another window" in the name. Opening a canvas, panning and zooming don't count as changes.

Each canvas is one JSON file in the save folder, and the Library shows what is in that folder. Drop in a canvas file someone gave you and it appears the next time you open the Library.

There are two kinds of export. Export JSON holds the canvas alone, so its pictures and videos are missing on any other computer. Export with media makes a zip; choose it under Import in the Library on the other computer and the media come along, and nodes that have finished don't need to run again.

Media, at the top right of the Library, shows how large each file is and which canvas uses it. From there you can move files that no canvas uses to the system Trash. Files made within the last hour, files an open canvas may still need, and files used by recently deleted canvases stay where they are. Only the current save folder is looked at, so if you have changed `boardsDir`, make sure your old canvases no longer need the files.

## Data and security

Canvases, media and video jobs are stored on your machine in `~/.dsh/infinite-canvas/`. When a node runs, its prompts, images, sampled frames and audio go to the gateway you configured, which passes them to the model provider. The plugin has no analytics and contacts no other service, with one exception: if the gateway returns an image as a URL, the plugin downloads it from there.

- Keys are read only on the dsh server. They never reach the web page or a canvas file.
- Every endpoint sits behind dsh's login, and writes also have to come from the same origin.
- Apart from the gateway itself, image downloads refuse addresses on your local network and anything that isn't an image.
- Opening a canvas file or pasting nodes from someone else strips media links that point to outside sites.
- Importing a zip takes only the images, videos, audio and subtitles the canvas uses. Types are read from the content, not the file name, and nothing else is unpacked.

A canvas file contains your prompts and results, so look through it before you share one. Please report security problems [privately](https://github.com/punkcanyang/dsh-infinite-canvas/security/advisories/new) and not in a public issue.

## Current limits

- The built-in free voice is macOS `say`. On other systems, pick a speech model from your gateway.
- Subtitles are not burned into the picture. Load the SRT file in your player or editor.
- Some image models only make one picture per request. Ask for more and the plugin requests the rest one by one. If some of those fail, you keep the pictures that arrived, and the node says how many were asked for, how many came and why. Pictures that arrived before you press Stop are kept too.
- A film can have up to 40 clips. Uploaded videos can be MP4, MOV or WebM, up to 4 GB each.
- HDR footage is converted to standard colour and comes out slightly darker than the original.
- A film whose sound is below -40 LUFS keeps its level instead of being pulled up to -14, which would only raise the noise. A film with nothing but a few knocks or claps stops short of -14 for the same reason.
- Changes from two windows are not merged; you choose which to keep. A node that is running in another window shows as interrupted in this one. Don't run it again here, or you may pay twice.
- A zip with media can be up to 4 GB.
- If the gateway times out while a video is being requested, there is no way to tell whether it accepted the job. The node says so; check the gateway before running again.
- Review scores come from a model. Watch anything you plan to publish yourself.

## Development

There are no dependencies and no build step: `index.js` is the server half, `boards.js` looks after saved canvases, `media.js` and `archive.js` handle clearing out and packing media, `film.js` does the cutting and `client.js` is the interface. The tests use a fake gateway and cost nothing. The ones for films run `ffmpeg` for real and are skipped without it.

```bash
npm test
```

## Licence

[MIT](LICENSE)
