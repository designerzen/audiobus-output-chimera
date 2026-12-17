/**
 * Settings of the output. Nothing here imports the engine, so the main thread stays light.
 */
import type { BodyMix, Lang } from "./vendor/chimera-types.ts"

export type BodyName = "male" | "female" | "child"

export interface Settings {
	/** the words sung, one syllable per note */
	lyrics: string
	/** the language Latin-script words are read in */
	lang: Lang
	/** the vocal tract: adult male, adult female or child */
	body: BodyName
	/** vibrato depth on held vowels, cents */
	vibrato: number
	/** 0 pressed .. 1 breathy */
	breathiness: number
	/** 0 slack .. 1 pressed */
	tension: number
	/** 0 clean .. 1 rough */
	roughness: number
	/** 0 dark .. 1 bright */
	brightness: number
	/** semitones */
	transpose: number
	/** dB */
	volume: number
}

export interface SettingRange {
	label: string
	min: number
	max: number
	step: number
	unit?: string
	group: string
}

/** Chimera's own opening words (src/ui/singing.ts), and the opening words in each language. */
export const DEFAULT_LYRICS = "Hello there, I am a voice made of air."
export const DEFAULT_LYRICS_OF: Record<Lang, string> = {
	en: DEFAULT_LYRICS,
	tr: "Merhaba, ben havadan yapılmış bir sesim.",
	es: "Hola, soy una voz hecha de aire.",
	fi: "Hei, olen ilmasta tehty ääni."
}
export const MAX_LYRICS_LENGTH = 4000

/** The source defaults are the engine's own (DEFAULT_SOURCE in crates/chimera/src/voice/human_voice.rs). */
export const DEFAULT_SETTINGS: Settings = {
	lyrics: DEFAULT_LYRICS,
	lang: "en",
	body: "female",
	vibrato: 35,
	breathiness: 0.15,
	tension: 0.5,
	roughness: 0.1,
	brightness: 0.25,
	transpose: 0,
	volume: 0
}

export const SETTING_RANGES = {
	vibrato: { label: "Vibrato", min: 0, max: 80, step: 1, unit: "cents", group: "Voice" },
	breathiness: { label: "Breathy", min: 0, max: 1, step: 0.01, group: "Voice" },
	tension: { label: "Pressed", min: 0, max: 1, step: 0.01, group: "Voice" },
	roughness: { label: "Rough", min: 0, max: 1, step: 0.01, group: "Voice" },
	brightness: { label: "Bright", min: 0, max: 1, step: 0.01, group: "Voice" },
	transpose: { label: "Transpose", min: -24, max: 24, step: 1, unit: "st", group: "Performance" },
	volume: { label: "Volume", min: -30, max: 12, step: 0.5, unit: "dB", group: "Output" }
} as const satisfies Partial<Record<keyof Settings, SettingRange>>

export type NumericSetting = keyof typeof SETTING_RANGES

export const BODIES: readonly { id: BodyName; name: string }[] = [
	{ id: "male", name: "Adult male" },
	{ id: "female", name: "Adult female" },
	{ id: "child", name: "Child" }
]

export const LANGUAGES: readonly { id: Lang; name: string }[] = [
	{ id: "en", name: "English" },
	{ id: "tr", name: "Turkish" },
	{ id: "es", name: "Spanish" },
	{ id: "fi", name: "Finnish" }
]

/** The engine's BodyMix for each body. */
export const BODY_MIX: Record<BodyName, BodyMix> = {
	male: { female: 0, child: 0 },
	female: { female: 1, child: 0 },
	child: { female: 0, child: 1 }
}

/** Keep a patch inside the ranges and the known choices. */
export function sanitizeSettings(patch: Partial<Settings>, current: Settings): Settings {
	const next = { ...current }
	for (const [key, range] of Object.entries(SETTING_RANGES) as [NumericSetting, SettingRange][]) {
		const value = Number(patch[key])
		if (patch[key] !== undefined && Number.isFinite(value)) {
			next[key] = Math.min(range.max, Math.max(range.min, value))
		}
	}
	if (typeof patch.lyrics === "string") {
		next.lyrics = patch.lyrics.slice(0, MAX_LYRICS_LENGTH)
	}
	if (LANGUAGES.some((l) => l.id === patch.lang)) {
		next.lang = patch.lang!
	}
	if (BODIES.some((b) => b.id === patch.body)) {
		next.body = patch.body!
	}
	return next
}

/** The sung syllable the next note takes, for the GUI's strip. */
export interface SyllableView {
	text: string
	/** the word goes on in the next syllable */
	joined: boolean
	/** a "-" in the lyrics: the vowel moves to a new pitch */
	melisma: boolean
}