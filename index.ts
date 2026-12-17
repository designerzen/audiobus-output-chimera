/**
 * audiobus-output-chimera
 * Chimera's physically modelled singing voice as an audiobus output.
 *
 * Importing this entry is side-effect free: the output and its engine (which
 * needs a browser with AudioWorklet and WebAssembly) load only when an output is created.
 */
import type { Options } from "./output-chimera.ts"

export type { Options as ChimeraOptions } from "./output-chimera.ts"
export type { Settings as ChimeraSettings } from "./settings.ts"
export type { VoiceTelemetry as ChimeraTelemetry } from "./vendor/chimera-types.ts"
export type OutputChimera = import("./output-chimera.ts").default

export const CHIMERA_OUTPUT_ID = "chimera"

/** Describes the output for a host's device picker; compatible with audiobus's OutputDefinition. */
export const chimeraDefinition = {
	id: CHIMERA_OUTPUT_ID,
	type: "engine",
	subtype: "instrument",
	name: "Chimera",
	description: "Physically modelled singing voice that sings your lyrics, one syllable per note",
	icon: new URL("./assets/output-chimera.svg", import.meta.url).href,
	category: "Synthesis",
	attribution: {
		author: "Jameson Hodge (Chimera); audiobus output by designerzen",
		sourceUrl: "https://github.com/jamesondh/chimera-vocal-synth",
		license: "MIT",
		licenseUrls: ["https://opensource.org/license/mit"] as string[]
	}
} as const

/** Load the output class on demand. */
export async function loadOutputChimera() {
	return (await import("./output-chimera.ts")).default
}

export async function createOutputChimera(options: Options = {}): Promise<OutputChimera> {
	const OutputChimera = await loadOutputChimera()
	return new OutputChimera(options)
}

/** Pass to audiobus's registerOutput() to add Chimera to its outputs. */
export const chimeraOutput = {
	definition: chimeraDefinition,
	isAvailable: () =>
		typeof window !== "undefined" &&
		typeof AudioWorkletNode !== "undefined" &&
		typeof WebAssembly !== "undefined",
	create: createOutputChimera
}