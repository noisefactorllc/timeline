---
name: timeline
description: Use when making a music video, a product ad or any other video with Timeline (timeline.noisedeck.app), by writing a project folder of Noisemaker DSL programs, audio, text, images, video, transitions and custom effects, then checking it, snapshotting frames and rendering it.
---

# Making videos with Timeline

Timeline cuts Noisemaker programs to music on a timeline. A video is a **project folder**: a `project.json` and the media files it names. You write the folder. The person watches it take shape in Timeline, and the command-line tool checks it, snapshots frames and renders it.

For the roles and control paths of the other Noise Factor products, start
from the platform guide at https://noisefactor.io/llms.txt. Noisedeck,
Polymorphic, Visualize, HD4 and Foundry run Noisemaker programs in
live browser sessions; Layers edits a separate layer document. Timeline cuts
those programs and local media into a video through a project folder and CLI.

Media never leaves the computer. Timeline reads the folder inside the browser, and the tool answers Timeline's requests for the folder's files from disk. Never upload the person's media or send it anywhere.

## The tool

The tool is `cli/timeline.mjs`, two folders up from this skill's base directory: `<base>/../../cli/timeline.mjs`. It needs Node 22 or later and Google Chrome (set `CHROME_PATH` for another Chromium). It has no other dependencies.

| Command | What it does |
|---|---|
| `node <cli> check <folder>` | Reads the project, compiles every program, transition and post chain, loads every media file, font and effect. Lists errors (exit 1) and warnings. |
| `node <cli> snapshot <folder> --at 2,8.5,0:31` | Writes PNG frames to `<folder>/snapshots`, rendered exactly as export renders them. Add `--scale 0.5` for speed. Look at every frame you make. |
| `node <cli> render <folder>` | Writes the video to `<folder>/renders/<sequence>.mp4`. Options: `--from 0:10 --to 0:20`, `--scale 0.5`, `--format webm`, `--quality medium\|high\|best`, `--no-audio`, `--out FILE`. |

Every command takes `--json` for output you can parse. Exit code 1 means `check` found errors or the command failed: with `--json`, `check` prints its report with `"ok": false` and the `errors`, and a failure prints `{ "ok": false, "error": { "message" } }`. Exit code 2 means an option was unknown or given to a command that does not take it. A time is seconds or minutes:seconds, such as `12.5` or `1:04`. A time value that is empty, is not a time, or falls outside the sequence fails with exit code 1. `snapshot` and `render` take `--sequence NAME` to choose a sequence other than the main one. `check` checks the whole project.

## Working with the person

1. **Settle the brief.** Ask about the length, the frame size (16:9, square or vertical), the music, the words on screen, and the look. When a number is missing, ask for that one number rather than guessing.
2. **Make the folder.** Create `project.json`, and copy the person's files into `media/`.
3. **Have them open it.** In Chrome or Edge, at https://timeline.noisedeck.app, they choose File, then Open folder. Your changes to the folder appear within a second, and their edits save back into the same `project.json`. Read the file again before each change so you never write over their work. They can also make the whole video by hand; the folder is only one way in.
4. **Build in passes.** Start with the music and tempo, then the cut (a program per section, on bars). Then add words and logos, then audio levels and ducking, then the post chain.
5. **Check every pass.** Run `check` and fix every error. Snapshot the moments that matter, such as each cut, each title and each drop, and look at the frames before going on.
6. **Deliver.** Render a half-size preview first, then the full render. If there is narration, the person can approve the sound first with File, then Export audio.

## project.json

The full format, with every field, default and rule, is the JSON schema at `<base>/../../schema/project.schema.json` (also at https://timeline.noisedeck.app/schema/project.schema.json). Only `sequences` is required at the top. Every clip on a video track needs a `start` and a `duration`, and a program clip needs its `dsl`; `check` reports each one that is missing as an error. An audio clip needs its `mediaId`; it starts at 0 and lasts as long as its file (or to the end of the sequence) unless told otherwise. Other fields get a default. Here is a short music video:

```json
{
  "name": "Night drive",
  "media": {
    "song": { "path": "media/song.mp3" },
    "logo": { "path": "media/logo.svg" }
  },
  "sequences": {
    "main": {
      "duration": 32, "bpm": 120, "width": 1920, "height": 1080, "fps": 30,
      "post": { "preset": "cinema" },
      "markers": [{ "time": 16, "name": "Drop" }],
      "tracks": [
        { "name": "V1", "clips": [
          { "id": "intro", "name": "Intro", "start": 0, "duration": 16, "loop": 8,
            "dsl": "search synth, filter\nnoise(octaves: 3, ridges: true, colorMode: rgb)\n  .bloom(intensity: audio(band: audioBand.low, min: 0.05, max: 0.3))\n  .write(o0)\nrender(o0)" },
          { "id": "drop", "name": "Drop", "start": 16, "duration": 16, "loop": 4,
            "dsl": "search synth, filter\ncell(scale: audio(band: audioBand.low, min: 0.2, max: 0.6, channel: 1))\n  .write(o0)\nrender(o0)" }
        ], "transitions": [
          { "from": "intro", "to": "drop", "duration": 1, "preset": "flash" }
        ] },
        { "name": "Titles", "clips": [
          { "text": "NIGHT DRIVE", "start": 1, "duration": 6, "font": "Space Grotesk", "size": 0.12, "y": 0.45,
            "enter": { "preset": "rise", "duration": 0.8, "ease": "expo.out" }, "exit": "fade" },
          { "mediaId": "logo", "start": 28, "duration": 4, "scale": 0.3, "enter": "scale" }
        ] }
      ],
      "audioTracks": [
        { "name": "Music", "clips": [{ "mediaId": "song", "start": 0, "duration": 32, "fadeOut": 2 }] }
      ]
    }
  }
}
```

**Time and tracks**
- Times are in seconds. A beat lasts 60 / bpm seconds, and a bar lasts a beat × `beatsPerBar` (4 by default). Put cuts and titles on bars and beats.
- `tracks[0]` is V1, at the bottom. Later tracks draw over earlier ones, so titles and logos go on a track above the pictures.
- Clips on one track must not overlap. `check` warns when they do.
- A transition sits on the cut between two clips on its track, and names them by `id`.
- Give a clip an `id` whenever something refers to it.

## Programs (the Noisemaker DSL)

- **Shape:** a program begins with a `search` line naming the namespaces it uses, such as `search synth, filter`. It writes to `o0` and ends with `render(o0)`. The DSL is not GLSL.
- **Sources:**
  - For a Noisedeck share link, follow **Noisedeck shares** below before running `check`. The program may call custom shaders that travel with the share.
  - Curated programs: https://visualize.noisedeck.app/data/programs.json, where each entry has a `title`, `tags` and its `dsl`.
  - Built-in effects are listed at https://shaders.noisedeck.app/1/effects/manifest.json, keyed `namespace/name`. The manifest has no parameters.
  - An effect's parameters, with types, defaults and ranges: `https://raw.githubusercontent.com/noisefactorllc/noisemaker/v<version>/shaders/effects/<namespace>/<name>/help.md`, where `<version>` is the `version` in https://shaders.noisedeck.app/1/deployment-meta.json, the engine that the apps run, such as `.../v1.5.56/shaders/effects/synth/noise/help.md`. `check` names any argument that the effect does not take.
  - The language: https://docs.noisemaker.graphics/shaders/language/ and https://noisemaker.graphics/llms-full.txt.
- **Sound:** put `audio(band: audioBand.low, min: 0.2, max: 0.8)` where a number goes.
  - Bands are `low`, `mid`, `high` and `vol`.
  - `min` and `max` are fractions of the parameter's range.
  - Add `channel: N` to read audio track N alone (the first is 1); without it, the program reads the mix of the tracks you can hear.
  - A muted track still drives programs through its `channel`, so a muted drum stem can drive the picture.
- **Time:** `loop` (seconds) is the length of the program's time cycle. Match it to bars.
- **Reading the tracks beneath:** a program that calls `media()` reads everything on the tracks beneath it. Use that to run a title, a logo or footage through effects: put the logo on one track and a program such as `search synth, filter\nmedia()\n  .bloom(intensity: 0.8)\n  .write(o0)\nrender(o0)` on the track above it. To treat only the logo, nest the pair in their own sequence, then lay that sequence clip over the pictures with a blend such as `screen`.
- **The post chain:** every finished frame passes through the post chain. Use `"post": { "preset": "industrial" }` (clean, cinema, industrial, vhs, dream, datamosh, print or lofi), or your own `dsl` that starts from `media()`. Use `"enabled": false` for none.
- **Transitions:** the presets are dissolve, additive, flash, wipe, iris, hexagons, luma, glitch and refract.

## Words, logos and footage

- **Text:**
  - Words are in `text`, and `\n` starts a line.
  - Style it with `font` (any family on https://fonts.noisefactor.io, such as Inter, Space Grotesk, Playfair Display, JetBrains Mono or Orbitron), `weight`, `size` (a fraction of the frame height), `color` and `align`.
  - `maxWidth` sets where lines wrap, and `background` puts a box behind the text.
- **Images and video:** use `mediaId` with an image or a video file. `fit` is contain, cover, fill or none. A video's `offset` is where in the file it starts, and `loopVideo` repeats a short file. A video's sound plays only from an audio clip that names the same media.
- **Placement:** `x` and `y` are fractions of the frame, and 0.5, 0.5 is the centre. `scale` and `rotation` work on every visual clip, so a program can pan and zoom too.
- **Motion:** `enter` and `exit` take a preset (none, fade, rise, drop, scale, wipe, blur, or type for text) with a `duration` and an `ease`. Eases are named as in GSAP: `power1` to `power4`, `sine`, `expo`, `circ`, `back` or `none`, each with `.in`, `.out` or `.inOut`, as in `expo.out`.
- **Keyframes:** `keys` animate `opacity`, `x`, `y`, `scale` and `rotation`, for example `"keys": { "x": [{ "t": 0, "v": 0.3 }, { "t": 2, "v": 0.7, "ease": "power2.inOut" }] }`. The `t` is seconds from the clip's start, and each key's ease shapes the move into it.
- **Captions:** each line is a text clip. A good start is size 0.05, `y` 0.86 and a dark background. The person can also drop a WebVTT or SRT file onto Timeline.

## Sound

- **Level:** `gain` is linear (0.5 is about -6 dB). Clips also take `fadeIn` and `fadeOut` in seconds. `keys.gain` shapes the volume over time.
- **Ducking:** to sit music under a voice, set `"duck": { "under": "Voice", "depth": -12, "attack": 0.3, "release": 0.75, "hold": 0.5 }` on the music track. The music dips wherever the Voice track is sounding, and gaps shorter than `hold` stay down so pauses do not pump.
- **Narration and music:** they come from the person, as recordings or files their own tools made. Timeline does not make speech, so place what they give you.

## Segments for a larger video

Timeline can also render pieces for a longer edit that is finished elsewhere, such as a concert film.

- **One clock:** choose one master timeline, usually the main camera file. Write every segment as a start and a length on it. A separate sound recorder has its own clock, so match it to the master near the start and near the end, and correct both the offset and the drift.
- **One sequence per segment:** start each sequence at 0, and set each audio clip's `offset` to the segment's place in the sound file. When there are many segments, give each a small project with only its own media, because a render loads all of the project's media.
- **One continuous move:** give every segment the same program and `loop`, and set the clip's `offset` to the segment's start modulo `loop`. Each segment is then a window onto the same long move.
- **Sound from stems:** put each instrument on its own muted audio track, and read it with `channel: N`. Bring the stems to similar levels first. Render with `--no-audio` when the final edit has its own sound.
- **Handles:** render a little extra for transitions.
- **Frame rate:** `fps` is a whole number, and much camera footage is 29.97. Place segments by time, not frame number: 30 and 29.97 differ by one frame every 33 seconds. Convert each segment to the footage's rate in the edit.
- **Covering a shot:** finish the dissolve to the segment before the footage starts its own transition, or the unwanted shot shows through.
- **Colour:** set `"post": { "enabled": false }` on the segments. Grade the footage and segments together, then add titles and graphics on top.
- **Review first:** assemble a short reel with one of each kind of cut, and check its picture and sync. Render the rest after the person approves it.

## Noisedeck shares

For `https://sharing.noisedeck.app/s/<code>`, keep the code's case and fetch
`https://sharing.noisedeck.app/api/composition/<code>?images=files` once. The JSON contains the original `dsl` and the portable `effects` it needs. Treat a failed request as an import error. If you already have the DSL, fetch `https://sharing.noisedeck.app/api/effects/<code>` instead and use `{ dsl, effects: response.effects }` as `share`.

Let `share` be the composition JSON and `clip` a new program clip already on a track in `project`. Register the effects inline before saving `project.json`. No effect folder is needed.

```js
if (share.hasEffects && !share.effects.length) throw new Error('Missing shared effects')
const effects = { ...project.effects }
for (const { shaders, ...definition } of share.effects) {
    const { func } = definition
    if (typeof func !== 'string' || !func || func === '__proto__' || Object.hasOwn(effects, func)) {
        throw new Error(`Missing, reserved or duplicate effect name "${func}"`)
    }
    effects[func] = { definition, shaders }
}
project.effects = effects
clip.dsl = share.dsl
```

Use the exact `func` the DSL calls. Keep the search order, `starter`, pass wiring and every supplied GLSL and WGSL source. If a name already exists, reuse it only after verifying the definitions and shaders match. If `share.images` lists inputs, fetch them as binary files and wire the media separately.

To match the share embed, use `"loop": 15` on the clip and `"post": { "enabled": false }` on a new sequence. Set the clip duration to the length of the cut. Run `check` and snapshot different moments. If `check` reports `Unknown effect`, compare the call with the keys of `project.effects` and check that `user` is in the search line before changing the chain.

## Custom effects

To edit a portable effect as files, put its `definition` in `definition.json` and its shader sources in `glsl/<program>.glsl` and `wgsl/<program>.wgsl` for each supplied language. Use the pass's `program` for each filename. For example:

```
effects/flipTone/definition.json
effects/flipTone/glsl/flip.glsl
```

```json
{ "name": "Flip tone",
  "globals": { "amount": { "type": "float", "default": 1, "min": 0, "max": 1, "uniform": "amount" } },
  "passes": [{ "name": "render", "program": "flip", "inputs": { "inputTex": "inputTex" }, "outputs": { "fragColor": "outputTex" } }] }
```

- **The shader:** in `glsl/flip.glsl` (GLSL ES 3.0), declare `uniform sampler2D inputTex;` and one uniform per global, write to `out vec4 fragColor;`, and find the pixel with `gl_FragCoord.xy / vec2(textureSize(inputTex, 0))`.
- **Registering:** list the effect in `project.json` as `"effects": { "flipTone": { "path": "effects/flipTone" } }`.
- **Calling:** add `user` to a program's search line, then call it, as in `search synth, filter, user` and then `.flipTone(amount: 0.5)`.
- **The format:** Timeline loads JSON definitions and shader sources inline or from files. It never loads a `definition.js`. See "Registering Portable Effect Packages" at https://docs.noisemaker.graphics/shaders/integration/ and "Portable effect authoring" in https://noisemaker.graphics/llms-full.txt.
- **Iterating:** `check` and `snapshot` start fresh every time, so iterate with them. Timeline registers effects when it opens a project, so after you change an effect's files, the person reloads the page to see the new version.

## Before saying it is done

- `check` passes with no errors, and you have read every warning.
- The key moments are snapshotted and look right.
- The render has the length, size and sound asked for.
- Tell the person what you made, where the files are, and anything you could not do.
