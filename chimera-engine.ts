/**
 * Adapted from Chimera (https://github.com/jamesondh/chimera-vocal-synth, commit ee2eb02,
 * src/wasm/chimera.ts and src/wasm/engine.ts), Copyright (c) 2026 Jameson Hodge, MIT: see
 * LICENSE-chimera.
 *
 * The engine (Rust, compiled to wasm) on the main thread: one compiled module per page, shared with
 * every AudioWorklet (each instantiates its own copy), and a synchronous JSON call interface for
 * what is not real time: reading lyrics into syllables and planning sung notes.
 */
import type { BodyMix, Gesture, Lang, Syllable } from "./vendor/chimera-types.ts"

type Fn = (...a: number[]) => number
interface ChimeraExports {
	memory: WebAssembly.Memory
	chimera_alloc: Fn
	chimera_free: Fn
	chimera_call: Fn
	chimera_result_ptr: Fn
	chimera_result_len: Fn
}

let module: WebAssembly.Module | undefined
let exports: ChimeraExports | undefined
let loading: Promise<void> | undefined
let exhaleLabel = ""

/**
 * Compile and instantiate the engine (once per page). `source`: the wasm bytes or a URL
 * (default: the bundled build).
 */
export function initChimera(source?: BufferSource | string): Promise<void> {
	return (loading ??= (async () => {
		let mod: WebAssembly.Module
		if (source && typeof source !== "string") {
			mod = await WebAssembly.compile(source)
		} else {
			const url = source ?? new URL("./chimera.wasm", import.meta.url).href
			const response = await fetch(url)
			if (!response.ok) {
				throw new Error(`Chimera: ${url}: HTTP ${response.status}`)
			}
			mod = await WebAssembly.compile(await response.arrayBuffer())
		}
		if (WebAssembly.Module.imports(mod).length) {
			throw new Error("Chimera: the wasm module must not have imports")
		}
		exports = (await WebAssembly.instantiate(mod, {})).exports as unknown as ChimeraExports
		module = mod
		exhaleLabel = call<{ exhaleLabel: string }>("catalog").exhaleLabel
	})().catch((error) => {
		loading = undefined // a failed load may be retried
		throw error
	}))
}

export const chimeraReady = (): boolean => exports !== undefined

/** The compiled module, for an AudioWorklet's own instance. */
export function chimeraModule(): WebAssembly.Module {
	if (!module) {
		throw new Error("Chimera is not loaded (await initChimera())")
	}
	return module
}

/** Label of the end-of-breath-group abduction; a live note drops it when the next one starts. */
export const exhaleLabelOf = (): string => exhaleLabel

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Call the engine's JSON interface (crates/chimera-wasm/src/api.rs); throws on an engine error. */
export function call<T>(fn: string, args: Record<string, unknown> = {}): T {
	if (!exports) {
		throw new Error("Chimera is not loaded (await initChimera())")
	}
	const e = exports
	const bytes = encoder.encode(JSON.stringify({ fn, ...args }))
	const pointer = e.chimera_alloc(bytes.length)
	new Uint8Array(e.memory.buffer, pointer, bytes.length).set(bytes)
	const status = e.chimera_call(pointer, bytes.length)
	e.chimera_free(pointer, bytes.length)
	const out = decoder.decode(
		new Uint8Array(e.memory.buffer, e.chimera_result_ptr(), e.chimera_result_len())
	)
	const value = JSON.parse(out)
	if (status !== 0) {
		throw new Error(`Chimera ${fn}: ${value.error}`)
	}
	return value as T
}

// ------------------------------------------------------------------ pronouncing dictionary

let dictionary: Promise<void> | undefined
let dictionaryLoaded = false

export const dictionaryReady = (): boolean => dictionaryLoaded

/** Fetch a gzipped text file (servers differ: some send Content-Encoding: gzip, already inflated). */
async function fetchGzText(url: string): Promise<string> {
	const response = await fetch(url)
	if (!response.ok) {
		throw new Error(`${url}: ${response.status}`)
	}
	const bytes = new Uint8Array(await response.arrayBuffer())
	if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
		const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
		return new Response(stream).text()
	}
	return new TextDecoder().decode(bytes)
}

/** Give the engine CMUdict as text ("word	PHONES" lines). */
export function setDictionaryText(text: string): void {
	call("g2pLoad", { text })
	dictionaryLoaded = true
}

/**
 * Fetch the gzipped CMUdict (default: the bundled one) into the engine, once per page; English is
 * read by letter-to-sound rules until it arrives.
 */
export function loadDictionary(url?: string): Promise<void> {
	return (dictionary ??= (async () => {
		setDictionaryText(
			await fetchGzText(url ?? new URL("./data/cmudict.txt.gz", import.meta.url).href)
		)
	})().catch((error) => {
		dictionary = undefined
		throw error
	}))
}

// ------------------------------------------------------------------ syllables and planning

/** Lyrics → sung syllables through the language's front end. */
export function lyricsToSyllables(text: string, lang: Lang = "en"): Syllable[] {
	return call("lyricsToSyllables", { text, lang })
}

export function planNoteOn(
	syl: Syllable,
	midi: number,
	options: {
		body: BodyMix
		vibrato: number
		tag: number
		legatoFrom?: { syl: Syllable; midi: number }
	}
): Gesture[] {
	return call("planNoteOn", { syl, midi, options })
}

export function planMelisma(midi: number, options: { vibrato: number; tag: number }): Gesture[] {
	return call("planMelisma", { midi, options })
}

export function planNoteOff(syl: Syllable, midi: number, body: BodyMix): Gesture[] {
	return call("planNoteOff", { syl, midi, body })
}