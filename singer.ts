/**
 * Adapted from Chimera (https://github.com/jamesondh/chimera-vocal-synth, commit ee2eb02,
 * src/ui/singing.ts), Copyright (c) 2026 Jameson Hodge, MIT: see LICENSE-chimera.
 *
 * Sing mode's live keys. The lyrics become syllables with a cursor; each note sings the next
 * syllable at its pitch. A note pressed while the previous one is still down sings legato (the
 * previous syllable's coda runs straight into the next onset); a "-" in the lyrics holds the vowel
 * onto a new pitch (melisma). Releasing the sounding note while another is still down glides back
 * to that note on the same vowel. Velocity sets the breath.
 */
import { exhaleLabelOf, planMelisma, planNoteOff, planNoteOn } from "./chimera-engine.ts"
import type { BodyMix, Gesture, Syllable } from "./vendor/chimera-types.ts"

/** Where the singer's gestures go: the worklet, or a recorder in tests. */
export interface SingerHost {
	/** gestures with times relative to now */
	schedule(gestures: Gesture[]): void
	/** end the open-ended gestures with this tag */
	release(tag: number): void
}

interface Sounding {
	midi: number
	/** the syllable whose vowel is sounding (a melisma keeps its parent's, for the coda) */
	syl: Syllable
	tag: number
}

/** sung when the lyrics are empty */
const AH: Syllable = {
	text: "ah",
	onset: [],
	nucleus: { ipa: "ɑ", stress: 1 },
	coda: [],
	wordEnd: true,
	phraseEnd: false
}

/** Breath level for a velocity (1 at 96, the on-screen keys' default). */
export const breathFor = (velocity: number): number =>
	0.62 + 0.4 * Math.min(1, Math.max(0, velocity / 96)) + 0.12 * Math.max(0, (velocity - 96) / 31)

/** The syllable a melisma at index i continues. */
function parentOf(syllables: Syllable[], i: number): Syllable {
	for (let k = i; k >= 0; k--) {
		if (!syllables[k].melisma) {
			return syllables[k]
		}
	}
	return AH
}

export class Singer {
	/** the syllable the next note sings */
	cursor = 0
	#syllables: Syllable[] = []
	#sounding: Sounding | null = null
	/** notes down, oldest first */
	#keys: number[] = []
	/** gesture tags: a note uses tag (articulation, breath) and tag + 1 (pitch, vibrato) */
	#nextTag = 2
	/** endings (glide, coda) that may still be playing: tag, and tag + 1 for the breath-out */
	#tails: number[] = []
	/** endings whose breath-out has not been dropped by a following note */
	#exhalesLive = false
	readonly #host: SingerHost
	readonly #context: () => { body: BodyMix; vibrato: number }

	constructor(host: SingerHost, context: () => { body: BodyMix; vibrato: number }) {
		this.#host = host
		this.#context = context
	}

	get syllables(): readonly Syllable[] {
		return this.#syllables
	}

	/** Notes down, oldest first; the last one sounds. */
	get keys(): readonly number[] {
		return this.#keys
	}

	/** The syllable whose vowel is sounding now, if any. */
	get sounding(): Syllable | null {
		return this.#sounding?.syl ?? null
	}

	/** New syllables (the lyrics changed, or the dictionary arrived); the cursor stays in range. */
	setSyllables(syllables: Syllable[], cursor = this.cursor): void {
		this.#syllables = syllables
		this.cursor = Math.min(cursor, Math.max(0, syllables.length - 1))
	}

	resetCursor(): void {
		this.cursor = 0
	}

	noteOn(midi: number, velocity: number): void {
		this.#keys = this.#keys.filter((k) => k !== midi).concat(midi)
		const syllables = this.#syllables.length ? this.#syllables : [AH]
		const i = this.cursor % syllables.length
		const syl = syllables[i]
		if (syl.melisma && this.#sounding) {
			this.#glide(midi)
		} else {
			// a melisma with nothing held: sing its vowel again, without the onset
			this.#start(
				syl.melisma ? { ...parentOf(syllables, i), onset: [] } : syl,
				midi,
				velocity
			)
		}
		this.cursor = (i + 1) % syllables.length
	}

	noteOff(midi: number): void {
		this.#keys = this.#keys.filter((k) => k !== midi)
		const sounding = this.#sounding
		if (!sounding || sounding.midi !== midi) {
			return
		}
		if (this.#keys.length) {
			this.#glide(this.#keys[this.#keys.length - 1])
			return
		}
		this.#host.release(sounding.tag)
		this.#host.release(sounding.tag + 1)
		this.#sounding = null
		// a melisma comes next: this vowel carries on there, and the coda waits for the chain's end
		if (this.#syllables[this.cursor]?.melisma) {
			return
		}
		const gestures = planNoteOff(sounding.syl, midi, this.#context().body)
		if (!gestures.length) {
			return
		}
		const tag = this.#nextTag
		this.#nextTag += 2
		const exhale = exhaleLabelOf()
		this.#host.schedule(
			gestures.map((g) => ({ ...g, tag: g.label === exhale ? tag + 1 : tag }))
		)
		this.#tails.push(tag)
		if (this.#tails.length > 8) {
			this.#tails.shift() // long finished by now
		}
		this.#exhalesLive = true
	}

	/** Let go of everything sung: the sounding note and any endings. */
	stop(): void {
		if (this.#sounding) {
			this.#host.release(this.#sounding.tag)
			this.#host.release(this.#sounding.tag + 1)
			this.#sounding = null
		}
		for (const tag of this.#tails) {
			this.#host.release(tag)
			this.#host.release(tag + 1)
		}
		this.#tails = []
		this.#exhalesLive = false
		this.#keys = []
	}

	#start(syl: Syllable, midi: number, velocity: number): void {
		const { body, vibrato } = this.#context()
		const tag = this.#nextTag
		this.#nextTag += 2
		// earlier codas may finish, but their breath-out must not open the folds on this onset
		if (this.#exhalesLive) {
			for (const t of this.#tails) {
				this.#host.release(t + 1)
			}
		}
		this.#exhalesLive = false
		const from = this.#sounding
		if (from) {
			this.#host.release(from.tag)
			this.#host.release(from.tag + 1)
		}
		const gestures = planNoteOn(syl, midi, {
			body,
			vibrato,
			tag,
			legatoFrom: from ? { syl: from.syl, midi: from.midi } : undefined
		})
		const breath = breathFor(velocity)
		for (const g of gestures) {
			if (g.targets.breath !== undefined) {
				g.targets = { ...g.targets, breath: g.targets.breath * breath }
			}
		}
		this.#host.schedule(gestures)
		this.#sounding = { midi, syl, tag }
	}

	/** The held vowel moves to a new pitch (melisma, or back to a note still down). */
	#glide(midi: number): void {
		const sounding = this.#sounding!
		this.#host.release(sounding.tag + 1)
		this.#host.schedule(
			planMelisma(midi, { vibrato: this.#context().vibrato, tag: sounding.tag })
		)
		sounding.midi = midi
	}
}