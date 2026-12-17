/**
 * Adapted from Chimera (https://github.com/jamesondh/chimera-vocal-synth, commit ee2eb02),
 * Copyright (c) 2026 Jameson Hodge, MIT: see LICENSE-chimera.
 */

/**
 * The human voice's flat telemetry block (`VoiceTelemetry::write_flat` in
 * crates/chimera/src/voice/human_voice.rs), reduced to what this output draws. Used inside the
 * AudioWorkletGlobalScope, so it must not use anything that scope lacks.
 */
import { fromUtf8 } from "./chimera-wire.ts"

/** scalars at the head of the block */
export const TELE_HEADER = 16
/** bytes of the active-label area: up to 4 × (length byte, 24 bytes) */
export const TELE_LABELS = 4 * 25

/** The block's whole length, from its header. */
export function telemetryLength(head: Float64Array): number {
	const [nArtic, nPh, nOr, nScope] = [head[11], head[12], head[13], head[14]]
	return TELE_HEADER + nArtic + 3 * (nPh + nOr) + 2 * nScope
}

/** The block as this output reads it. The arrays are copies, so the block may be overwritten after. */
export function decodeTelemetry(block: Float64Array, labels: Uint8Array) {
	const [, , , f0, voicing, , outRms, , , , , nArtic, nPh, nOr, , nActive] = block
	const phAreas = Float32Array.from(
		block.subarray(TELE_HEADER + nArtic, TELE_HEADER + nArtic + nPh)
	)
	const orStart = TELE_HEADER + nArtic + nPh
	const orAreas = Float32Array.from(block.subarray(orStart, orStart + nOr))
	const active: string[] = []
	for (let i = 0; i < nActive; i++) {
		active.push(fromUtf8(labels.subarray(i * 25 + 1, i * 25 + 1 + labels[i * 25])))
	}
	return { phAreas, orAreas, f0, voicing, outRms, active }
}