# audiobus-output-chimera

[Chimera](https://github.com/jamesondh/chimera-vocal-synth), Jameson Hodge's physical model of the human voice (a Rust engine compiled to WebAssembly), played as an [audiobus](https://github.com/designerzen/audiobus) output. It sings your lyrics: each note sings the next syllable at the note's pitch.

- One note at a time. A note pressed while another is held sings legato; letting go of the sounding note glides back to the one still held.
- A lone `-` or `~` in the lyrics is a melisma: that note moves the vowel to the new pitch instead of singing a new syllable.
- Velocity sets the breath.
- English is read with letter-to-sound rules until CMUdict has loaded, then the lyrics are read again (the cursor stays). Turkish, Spanish and Finnish are read by rule.

## Install

```bash
pnpm add github:designerzen/audiobus-output-chimera
```

## With audiobus

```ts
import { registerOutput } from "audiobus/io/output-factory"
import { chimeraOutput } from "audiobus-output-chimera"

registerOutput(chimeraOutput)
```

## On its own

```ts
import { createOutputChimera } from "audiobus-output-chimera"

const voice = await createOutputChimera({ audioContext, lyrics: "la la la", body: "male" })
await voice.connect()
voice.noteOn(48, 100)
voice.noteOff(48)
document.body.append(await voice.createGui())
```

The GUI needs [accessible-gadgets](https://github.com/designerzen/accessible-gadgets) through `audiobus/io/device-controls.ts`.

## Options

Settings are controls (`configure()`, or `getUiDescriptor()` and `setControlValue()` for a control surface). `audioContext`, `destination` and `mixer` are runtime options; `mixer` takes routing precedence over `destination`.

| Option | Default | Meaning |
| --- | --- | --- |
| `lyrics` | "Hello there, I am a voice made of air." | The words sung, one syllable per note |
| `lang` | `en` | Language the words are read in: `en`, `tr`, `es`, `fi` |
| `body` | `female` | Vocal tract: `male`, `female`, `child` |
| `vibrato` | 35 | Vibrato depth on held vowels, cents (0 to 80) |
| `breathiness` | 0.15 | 0 to 1 |
| `tension` | 0.5 | Slack to pressed, 0 to 1 |
| `roughness` | 0.1 | 0 to 1 |
| `brightness` | 0.25 | Dark to bright, 0 to 1 |
| `transpose` | 0 | Semitones, -24 to 24 |
| `volume` | 0 | dB, -30 to 12 |

`resetCursor()` makes the next note sing the first syllable again. `singLyrics(text)` sings words handed over by a lyric input (such as harmoneasy's Lyrics output) from the next note, without changing or saving the typed lyrics; `singLyrics(undefined)` gives them back. `watch(listener)` reports the vocal-tract areas, pitch and level (about 60 times a second) while subscribed.

## How it loads

The page compiles `chimera.wasm` once (`initChimera()`), uses it for the lyric reader and note planner, and passes the compiled `WebAssembly.Module` to the `AudioWorkletNode` through `processorOptions`; the worklet instantiates its own copy to render. Planned gestures cross to the audio thread as binary records.

## Building the artefacts

`chimera.wasm`, `chimera.worklet.js` and `data/cmudict.txt.gz` are committed, so using the package needs no Rust. To rebuild them from Chimera at the commit pinned in `package.json`:

```bash
pnpm build   # needs git, Rust with the wasm32-unknown-unknown target, and esbuild
```

The source is fetched into `.upstream/`; set `CHIMERA_SOURCE` to a checkout of the pinned commit to skip the fetch.

## Licences

This package is MIT. Chimera is MIT, Copyright (c) 2026 Jameson Hodge ([LICENSE-chimera](LICENSE-chimera)); the vendored files in `vendor/`, `worklet/`, `chimera-engine.ts` and `singer.ts` are adapted from it. The pronouncing dictionary is CMUdict, Carnegie Mellon University ([LICENSE-cmudict](LICENSE-cmudict)).
