/**
 * Adapted from Chimera (https://github.com/jamesondh/chimera-vocal-synth, commit ee2eb02),
 * Copyright (c) 2026 Jameson Hodge, MIT: see LICENSE-chimera.
 */

/** The engine types this output uses (the JSON shapes of the Rust engine's serde types). */

export type ArticKey =
	| "jaw"
	| "tbX"
	| "tbY"
	| "ttX"
	| "ttY"
	| "ttCurl"
	| "root"
	| "lipAp"
	| "lipProt"
	| "lipWidth"
	| "labiodental"
	| "velum"
	| "larynx"
	| "epilarynx"
	| "ventricular"
	| "lateral"
	| "dorsum"
export type SourceKey = "abduction" | "closure" | "breath" | "f0" | "vibrato"
export type ControlKey = ArticKey | SourceKey

export interface Gesture {
	t0: number
	t1: number
	rampIn: number
	rampOut: number
	strength: number
	targets: Partial<Record<ControlKey, number>>
	/** articulator speed multiplier while active and during `releaseHold` seconds after t1 */
	speed?: number
	releaseHold?: number
	/** label for visualisation (phoneme / gesture name) */
	label?: string
	/** open-ended gestures (a sung note held until released) end via a "release" message with this tag */
	tag?: number
}

/**
 * A body between the three calibrated ones: `female` from the adult male (0) to the adult
 * female (1), `child` from adult (0) to child (1).
 */
export interface BodyMix {
	female: number
	child: number
}

export interface VoiceSource {
	f0: number
	glide: number
	pressure: number
	breathiness: number
	tension: number
	fry: number
	roughness: number
	vibratoDepth: number
	vibratoRate: number
	drift: number
	voiced: boolean
	/** 0 dark … 1 bright (default 0.25: as tension sets it) */
	brightness: number
}

export interface Segment {
	ipa: string
	dur?: number
	stress?: number
	f0?: number
	wordEnd?: boolean
	componentStart?: boolean
	aspirated?: boolean
}

/** The language Latin-script words are read in (Rust's `syllables::Lang`). */
export type Lang = "en" | "tr" | "es" | "fi"

/** A bend of the pitch inside a sung note: `st` semitones, at its vowel's start or end, over `len` of the vowel (at most `max` s). */
export interface Bend {
	at: "start" | "middle" | "end"
	len: number
	max: number
	st: number
}

export interface Syllable {
	text: string
	onset: Segment[]
	nucleus: Segment
	coda: Segment[]
	melisma?: boolean
	wordEnd: boolean
	phraseEnd: boolean
	pitch?: Bend[]
	nasalLead?: number
	closing?: number
	voiceLag?: number
	onsetShare?: number
	offglideShare?: number
}

/** What the worklet reports about the human voice while watched. */
export interface VoiceTelemetry {
	type: "telemetry"
	/** area of each section of the pharynx then the oral tract, glottis to lips, cm² */
	phAreas: Float32Array
	orAreas: Float32Array
	f0: number
	voicing: number
	/** output level (RMS since the last report) */
	outRms: number
	/** labels of the gestures active now (most recent first) */
	active: string[]
	/** fraction of the render-quantum budget the engine uses (smoothed) */
	load: number
}

/** Messages to the worklet. */
export type ToWorklet =
	| { type: "body"; body: BodyMix }
	| { type: "source"; values: Partial<VoiceSource> }
	| { type: "telemetry"; enabled: boolean }
	/** gestures planned on the main thread with times relative to now (the worklet adds its clock) */
	| { type: "schedule"; gestures: Gesture[]; lead?: number }
	| { type: "stopSpeech" }
	/** end the open-ended gestures with this tag now (a sung note released) */
	| { type: "release"; tag: number }
	/** the vibrato depth (cents) of sung notes already scheduled */
	| { type: "sungVibrato"; cents: number }

/** Messages from the worklet. */
export type FromWorklet =
	| { type: "ready"; sampleRate: number; body: BodyMix; nPh: number; nOr: number }
	| VoiceTelemetry
	| { type: "error"; message: string }