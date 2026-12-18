import {
	chimeraModule,
	chimeraReady,
	dictionaryReady,
	initChimera,
	loadDictionary,
	lyricsToSyllables
} from "./chimera-engine.ts"
import { Singer } from "./singer.ts"
import {
	BODIES,
	BODY_MIX,
	DEFAULT_LYRICS_OF,
	DEFAULT_SETTINGS,
	LANGUAGES,
	SETTING_RANGES,
	sanitizeSettings,
	type NumericSetting,
	type Settings,
	type SyllableView
} from "./settings.ts"
import type { FromWorklet, ToWorklet, VoiceTelemetry } from "./vendor/chimera-types.ts"

/** The same event names audiobus uses (audiobus/events/event-constants), without depending on it. */
export const EVENT_CONFIGURATION_CHANGED = "configurationChanged"
export const EVENT_TELEMETRY = "telemetry"
/** The lyrics' syllables or the cursor changed. */
export const EVENT_SYLLABLES = "syllables"
export const EVENT_ERROR = "error"

const PROCESSOR_NAME = "chimera"
const workletURL = new URL("./chimera.worklet.js", import.meta.url).href
const loadedContexts = new WeakMap<BaseAudioContext, Promise<void>>()

const SOURCE_KEYS = ["breathiness", "tension", "roughness", "brightness"] as const
const dbToGain = (db: number): number => 10 ** (db / 20)

type ControlValue = string | number | boolean | number[]

export interface Options extends Partial<Settings> {
	audioContext?: AudioContext
	destination?: AudioNode
	mixer?: AudioNode
}

/**
 * OutputChimera
 *
 * Chimera (Jameson Hodge): a physical model of the human voice, a Rust engine compiled to wasm and
 * run in an AudioWorklet. Notes sing the lyrics one syllable at a time, one note at a time:
 * overlapping notes sing legato, a "-" in the lyrics moves the vowel to the new pitch, and
 * velocity sets the breath.
 */
export default class OutputChimera extends EventTarget {
	static ID = 0

	readonly uuid = `Output-Chimera-${OutputChimera.ID++}`
	readonly name = "Chimera"
	readonly description = "Physically modelled singing voice that sings your lyrics"
	readonly isHidden = false
	readonly requiresConnectionControl = false
	readonly configurationAffectsNoteRouting = false
	readonly output: GainNode

	#context: AudioContext
	#settings: Settings
	#node?: AudioWorkletNode
	#loading?: Promise<AudioWorkletNode>
	#engine?: Promise<void>
	#singer: Singer
	/** notes down (as played) and the pitch each sings at */
	#sung = new Map<number, number>()
	/** singing operations waiting for the engine; while any wait, later ones queue behind them */
	#backlog = 0
	#queue: Promise<void> = Promise.resolve()
	#generation = 0
	#connected = true
	#destroyed = false
	#watchers = 0
	#error?: string
	/** Words from a lyric input, sung in place of the typed lyrics without changing them. */
	#live?: string
	#gui?: { element: HTMLElement; destroy(): void }

	get isConnected(): boolean {
		return this.#connected
	}

	get options(): Settings {
		return { ...this.#settings }
	}

	/** Notes held, oldest first; the last one sounds. */
	get heldNotes(): readonly number[] {
		return [...this.#sung.keys()]
	}

	/** The last thing the engine or the worklet said went wrong, if anything. */
	get error(): string | undefined {
		return this.#error
	}

	/** The lyrics as sung syllables, and the one the next note takes (-1 when there are none). */
	get syllables(): readonly SyllableView[] {
		return this.#singer.syllables.map((s) => ({
			text: s.text,
			joined: !s.wordEnd,
			melisma: Boolean(s.melisma)
		}))
	}

	get cursor(): number {
		return this.#singer.syllables.length ? this.#singer.cursor : -1
	}

	hasAudioOutput(): boolean {
		return true
	}

	hasMidiOutput(): boolean {
		return false
	}

	constructor(options: Options = {}) {
		super()
		if (!options.audioContext) {
			throw new Error("Chimera requires an audio context")
		}
		this.#context = options.audioContext
		this.#settings = sanitizeSettings(options, DEFAULT_SETTINGS)
		this.output = this.#context.createGain()
		this.#applyVolume()
		this.output.connect(options.mixer ?? options.destination ?? this.#context.destination)
		this.#singer = new Singer(
			{
				schedule: (gestures) => this.#post({ type: "schedule", gestures, lead: 0.006 }),
				release: (tag) => this.#post({ type: "release", tag })
			},
			() => ({ body: BODY_MIX[this.#settings.body], vibrato: this.#settings.vibrato })
		)
	}

	/** Compile the engine (once per page), read the lyrics and start fetching the dictionary. */
	#loadEngine(): Promise<void> {
		return (this.#engine ??= initChimera().then(
			() => {
				this.#resyllabify(0)
				this.#loadDictionary()
			},
			(error) => {
				this.#engine = undefined
				this.#fail(error)
				throw error
			}
		))
	}

	/** English is read by letter-to-sound rules until CMUdict arrives; then the lyrics are read again. */
	#loadDictionary(): void {
		if (this.#settings.lang !== "en" || dictionaryReady() || this.#destroyed) {
			return
		}
		loadDictionary().then(
			() => {
				if (!this.#destroyed) {
					this.#resyllabify()
				}
			},
			() => {} // the rules keep working
		)
	}

	#resyllabify(cursor?: number): void {
		if (!chimeraReady() || this.#destroyed) {
			return
		}
		this.#singer.setSyllables(
			lyricsToSyllables(this.#live ?? this.#settings.lyrics, this.#settings.lang),
			cursor
		)
		this.dispatchEvent(new Event(EVENT_SYLLABLES))
	}

	#fail(error: unknown): void {
		this.#error = error instanceof Error ? error.message : String(error)
		this.dispatchEvent(new CustomEvent(EVENT_ERROR, { detail: this.#error }))
	}

	#initialise(): Promise<AudioWorkletNode> {
		if (this.#destroyed) {
			return Promise.reject(new Error("Chimera has been destroyed"))
		}
		if (this.#node) {
			return Promise.resolve(this.#node)
		}
		return (this.#loading ??= (async () => {
			const context = this.#context
			await this.#loadEngine()
			let loaded = loadedContexts.get(context)
			if (!loaded) {
				loaded = context.audioWorklet.addModule(workletURL)
				loadedContexts.set(context, loaded)
				loaded.catch(() => loadedContexts.delete(context))
			}
			await loaded
			if (this.#destroyed) {
				throw new Error("Chimera has been destroyed")
			}
			// the compiled module goes to the audio thread, which instantiates its own copy
			const node = new AudioWorkletNode(context, PROCESSOR_NAME, {
				numberOfInputs: 0,
				numberOfOutputs: 1,
				outputChannelCount: [2],
				processorOptions: { module: chimeraModule() }
			})
			node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => {
				if (data.type === "telemetry") {
					this.dispatchEvent(new CustomEvent(EVENT_TELEMETRY, { detail: data }))
				} else if (data.type === "error") {
					this.#fail(data.message)
				}
			}
			node.connect(this.output)
			this.#node = node
			this.#post({ type: "body", body: BODY_MIX[this.#settings.body] })
			this.#postSource()
			this.#post({ type: "sungVibrato", cents: this.#settings.vibrato })
			if (this.#watchers) {
				this.#post({ type: "telemetry", enabled: true })
			}
			return node
		})().then(
			(node) => {
				this.#loading = undefined
				return node
			},
			(error) => {
				this.#loading = undefined
				this.#fail(error)
				throw error
			}
		))
	}

	/** Messages go to the running worklet; with none running there is nothing to tell. */
	#post(message: ToWorklet): void {
		this.#node?.port.postMessage(message)
	}

	#postSource(): void {
		const values: Record<string, number> = {}
		for (const key of SOURCE_KEYS) {
			values[key] = this.#settings[key]
		}
		this.#post({ type: "source", values })
	}

	#applyVolume(): void {
		const gain = this.output.gain
		const value = dbToGain(this.#settings.volume)
		if (typeof gain.setTargetAtTime === "function") {
			gain.setTargetAtTime(value, this.#context.currentTime, 0.02)
		} else {
			gain.value = value
		}
	}

	/**
	 * Run a singing operation once the engine and worklet are up. Operations that find them up run
	 * at once; any that must wait keep the order they were given in, and are dropped if
	 * allNotesOff() comes first.
	 */
	#run(operation: () => void): Promise<void> {
		if (this.#node && chimeraReady() && !this.#backlog) {
			operation()
			return Promise.resolve()
		}
		const generation = this.#generation
		this.#backlog++
		const done = this.#queue.then(async () => {
			try {
				await this.#initialise()
				if (generation === this.#generation && !this.#destroyed) {
					operation()
				}
			} finally {
				this.#backlog--
			}
		})
		this.#queue = done.catch(() => {})
		return done
	}

	configure(patch: Partial<Settings>): void {
		const previous = this.#settings
		let next = sanitizeSettings(patch, previous)
		// the other language's opening words give way to this one's
		if (
			next.lang !== previous.lang &&
			patch.lyrics === undefined &&
			previous.lyrics === DEFAULT_LYRICS_OF[previous.lang]
		) {
			next = { ...next, lyrics: DEFAULT_LYRICS_OF[next.lang] }
		}
		this.#settings = next
		if (next.body !== previous.body) {
			// a different throat: let go of the notes, then change the body
			this.#sung.clear()
			this.#singer.stop()
			this.#post({ type: "body", body: BODY_MIX[next.body] })
		}
		if (SOURCE_KEYS.some((key) => next[key] !== previous[key])) {
			this.#postSource()
		}
		if (next.vibrato !== previous.vibrato) {
			this.#post({ type: "sungVibrato", cents: next.vibrato })
		}
		if (next.volume !== previous.volume) {
			this.#applyVolume()
		}
		if (next.lyrics !== previous.lyrics || next.lang !== previous.lang) {
			this.#resyllabify(0)
			this.#loadDictionary()
		}
		this.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
	}

	/** Words a lyric input (such as a Lyrics node) hands over, if any. */
	get liveLyrics(): string | undefined {
		return this.#live
	}

	/**
	 * Sing these words from the next note, in place of the typed lyrics, which stay as they are:
	 * nothing is saved and no configuration changes. Undefined gives the typed lyrics back.
	 */
	singLyrics(text: string | undefined): void {
		const next = text?.trim() ? text : undefined
		if (next === this.#live || this.#destroyed) {
			return
		}
		this.#live = next
		this.#resyllabify(0)
	}

	/** The next note sings the first syllable again. */
	resetCursor(): void {
		this.#singer.resetCursor()
		this.dispatchEvent(new Event(EVENT_SYLLABLES))
	}

	noteOn(note: number, velocity = 100): Promise<void> {
		if (!this.#connected || this.#destroyed) {
			return Promise.resolve()
		}
		return this.#run(() => {
			const midi = note + this.#settings.transpose
			this.#sung.delete(note)
			this.#sung.set(note, midi)
			this.#singer.noteOn(midi, velocity)
			this.dispatchEvent(new Event(EVENT_SYLLABLES))
		})
	}

	noteOff(note: number): Promise<void> {
		if (this.#destroyed) {
			return Promise.resolve()
		}
		return this.#run(() => {
			const midi = this.#sung.get(note)
			if (midi === undefined) {
				return
			}
			this.#sung.delete(note)
			this.#singer.noteOff(midi)
		})
	}

	allNotesOff(): void {
		this.#generation++
		this.#sung.clear()
		this.#singer.stop()
		this.#post({ type: "stopSpeech" })
	}

	async connect(): Promise<void> {
		if (this.#destroyed) {
			return
		}
		if (this.#context.state === "suspended") {
			await this.#context.resume()
		}
		await this.#initialise()
		this.#connected = !this.#destroyed
	}

	async disconnect(): Promise<void> {
		this.#connected = false
		this.allNotesOff()
	}

	/** Receive the tract's shape and the voice's pitch while the listener is subscribed. */
	watch(listener: (telemetry: VoiceTelemetry) => void): () => void {
		const handler = (event: Event) => listener((event as CustomEvent<VoiceTelemetry>).detail)
		this.addEventListener(EVENT_TELEMETRY, handler)
		if (this.#watchers++ === 0) {
			this.#post({ type: "telemetry", enabled: true })
		}
		return () => {
			this.removeEventListener(EVENT_TELEMETRY, handler)
			if (--this.#watchers === 0) {
				this.#post({ type: "telemetry", enabled: false })
			}
		}
	}

	// Declarative controls, so hosts can map and draw them on a control surface

	getUiDescriptor() {
		const choice = (items: readonly { id: string; name: string }[]) =>
			items.map(({ id, name }) => ({ label: name, value: id }))
		const sliders = (
			Object.entries(SETTING_RANGES) as [
				NumericSetting,
				(typeof SETTING_RANGES)[NumericSetting]
			][]
		).map(([id, range]) => ({
			id,
			label: range.label,
			widget: "slider" as const,
			group: range.group,
			min: range.min,
			max: range.max,
			step: range.step,
			unit: "unit" in range ? range.unit : undefined,
			defaultValue: DEFAULT_SETTINGS[id]
		}))
		return {
			title: this.name,
			controls: [
				{
					id: "body",
					label: "Voice",
					widget: "select" as const,
					group: "Voice",
					priority: 0.9,
					choices: choice(BODIES),
					defaultValue: DEFAULT_SETTINGS.body
				},
				{
					id: "lang",
					label: "Language",
					widget: "select" as const,
					group: "Lyrics",
					choices: choice(LANGUAGES),
					defaultValue: DEFAULT_SETTINGS.lang
				},
				{
					id: "lyrics",
					label: "Lyrics",
					widget: "text" as const,
					group: "Lyrics",
					defaultValue: DEFAULT_SETTINGS.lyrics
				},
				...sliders
			]
		}
	}

	getControlValue(id: string): ControlValue | undefined {
		return this.#settings[id as keyof Settings]
	}

	setControlValue(id: string, value: ControlValue): void {
		this.configure({ [id]: value })
	}

	subscribeControls(listener: () => void): () => void {
		this.addEventListener(EVENT_CONFIGURATION_CHANGED, listener)
		return () => this.removeEventListener(EVENT_CONFIGURATION_CHANGED, listener)
	}

	async createGui(): Promise<HTMLElement> {
		if (!this.#gui) {
			const { createChimeraGui } = await import("./gui.ts")
			this.#gui = createChimeraGui(this)
			// the strip shows the syllables as soon as the engine can read the lyrics
			void this.#loadEngine().catch(() => {})
		}
		return this.#gui.element
	}

	async destroyGui(): Promise<void> {
		this.#gui?.destroy()
		this.#gui = undefined
	}

	destroy(): void {
		if (this.#destroyed) {
			return
		}
		this.allNotesOff()
		this.#destroyed = true
		this.#connected = false
		this.#node?.disconnect()
		this.#node?.port.close()
		this.#node = undefined
		this.output.disconnect()
		void this.destroyGui()
	}
}