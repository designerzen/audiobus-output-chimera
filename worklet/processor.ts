/**
 * Adapted from Chimera (https://github.com/jamesondh/chimera-vocal-synth, commit ee2eb02,
 * src/worklet/processor.ts), Copyright (c) 2026 Jameson Hodge, MIT: see LICENSE-chimera.
 *
 * The Rust engine (wasm) on the audio thread, reduced to the human voice and sung notes. The main
 * thread compiles the wasm once and passes the Module in processorOptions; this thread
 * instantiates its own copy. Messages map to engine calls as they arrive, so their order is the
 * order they take effect. If the engine traps the processor outputs silence from then on and
 * reports once.
 */
import { writeGestures } from "../vendor/chimera-wire.ts"
import {
	TELE_HEADER,
	TELE_LABELS,
	decodeTelemetry,
	telemetryLength
} from "../vendor/chimera-telemetry.ts"
import type { BodyMix, FromWorklet, ToWorklet } from "../vendor/chimera-types.ts"

declare const sampleRate: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
	readonly port: MessagePort
	constructor(options?: unknown)
}

type Fn = (...a: number[]) => number
type Exports = { memory: WebAssembly.Memory } & Record<string, Fn>

const SOURCE_KEYS = [
	"f0",
	"glide",
	"pressure",
	"breathiness",
	"tension",
	"fry",
	"roughness",
	"vibratoDepth",
	"vibratoRate",
	"drift",
	"voiced",
	"brightness"
]
/** gestures taken from one schedule message */
const MAX_GESTURES = 4000
/** render quanta between telemetry reports (about 60 Hz at 48 kHz) */
const TELEMETRY_EVERY = 6

class ChimeraProcessor extends AudioWorkletProcessor {
	private readonly x: Exports
	private readonly h: number
	private failed = false
	private telemetryOn = false
	private blocks = 0
	private load = 0

	constructor(options: { processorOptions: { module: WebAssembly.Module } }) {
		super()
		this.x = new WebAssembly.Instance(options.processorOptions.module, {})
			.exports as unknown as Exports
		this.h = this.x.engine_new(sampleRate)
		this.port.onmessage = (e: MessageEvent<ToWorklet>) => {
			if (this.failed) {
				return
			}
			try {
				this.handle(e.data)
			} catch (err) {
				this.fail(err)
			}
		}
		this.post({
			type: "ready",
			sampleRate,
			body: this.body(),
			nPh: this.x.engine_n_ph(this.h),
			nOr: this.x.engine_n_or(this.h)
		})
	}

	private post(msg: FromWorklet): void {
		this.port.postMessage(msg)
	}

	private fail(err: unknown): void {
		if (this.failed) {
			return
		}
		this.failed = true
		this.post({ type: "error", message: `engine stopped: ${String(err)}` })
	}

	private get mem(): ArrayBuffer {
		return this.x.memory.buffer
	}

	private body(): BodyMix {
		return {
			female: this.x.engine_body_female(this.h),
			child: this.x.engine_body_child(this.h)
		}
	}

	/** The engine's value area, cleared to NaN ("unchanged"). */
	private values(): Float64Array {
		return new Float64Array(this.mem, this.x.engine_values(this.h), 32).fill(NaN)
	}

	private handle(m: ToWorklet): void {
		const x = this.x
		const h = this.h
		switch (m.type) {
			case "body":
				x.engine_set_body(h, m.body.female, m.body.child)
				break
			case "source": {
				const v = this.values()
				for (const [k, val] of Object.entries(m.values)) {
					const i = SOURCE_KEYS.indexOf(k)
					if (i >= 0) {
						v[i] = typeof val === "boolean" ? (val ? 1 : 0) : (val as number)
					}
				}
				x.engine_set_source(h)
				break
			}
			case "telemetry":
				this.telemetryOn = m.enabled
				break
			case "schedule": {
				// planning happened on the main thread; the engine shifts the gestures onto its clock
				const n = writeGestures(this.mem, x.engine_records(h), m.gestures, MAX_GESTURES)
				x.engine_schedule(h, n, m.lead ?? 0.03, 0)
				break
			}
			case "stopSpeech":
				x.engine_stop_speech(h)
				break
			case "release":
				x.engine_release(h, m.tag)
				break
			case "sungVibrato":
				x.engine_set_sung_vibrato(h, m.cents)
				break
		}
	}

	process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
		const out = outputs[0]
		if (!out || out.length === 0) {
			return true
		}
		const ch0 = out[0]
		if (this.failed) {
			for (const ch of out) {
				ch.fill(0)
			}
			return true
		}
		const t0 = Date.now()
		try {
			const p = this.x.engine_render(this.h, ch0.length)
			ch0.set(new Float32Array(this.mem, p, ch0.length))
		} catch (err) {
			ch0.fill(0)
			this.fail(err)
		}
		for (let c = 1; c < out.length; c++) {
			out[c].set(ch0)
		}
		const budget = (ch0.length / sampleRate) * 1000
		this.load += 0.05 * ((Date.now() - t0) / budget - this.load)
		if (this.telemetryOn && !this.failed && ++this.blocks % TELEMETRY_EVERY === 0) {
			try {
				this.reportTelemetry()
			} catch (err) {
				this.fail(err)
			}
		}
		return true
	}

	private reportTelemetry(): void {
		const x = this.x
		const h = this.h
		const p = x.engine_telemetry(h)
		const head = new Float64Array(this.mem, p, TELE_HEADER)
		const block = new Float64Array(this.mem, p, telemetryLength(head))
		this.post({
			type: "telemetry",
			...decodeTelemetry(
				block,
				new Uint8Array(this.mem, x.engine_tele_labels(h), TELE_LABELS)
			),
			load: this.load
		})
	}
}

registerProcessor("chimera", ChimeraProcessor)