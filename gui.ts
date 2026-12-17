import {
	devicePanel,
	gadgetSelect,
	gadgetTextarea,
	numberControl
} from "audiobus/io/device-controls.ts"
import { EVENT_CONFIGURATION_CHANGED, EVENT_SYLLABLES } from "./output-chimera.ts"
import {
	BODIES,
	LANGUAGES,
	SETTING_RANGES,
	type NumericSetting,
	type Settings,
	type SyllableView
} from "./settings.ts"
import type { VoiceTelemetry } from "./vendor/chimera-types.ts"

const EVENT_INPUT = "input"
const EVENT_CLICK = "click"

interface ChimeraControls extends EventTarget {
	readonly options: Settings
	readonly syllables: readonly SyllableView[]
	readonly cursor: number
	configure(patch: Partial<Settings>): void
	resetCursor(): void
	watch(listener: (telemetry: VoiceTelemetry) => void): () => void
}

const SLIDERS: NumericSetting[] = [
	"vibrato",
	"breathiness",
	"tension",
	"roughness",
	"brightness",
	"transpose",
	"volume"
]

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"]
const noteName = (frequency: number) => {
	const n = Math.round(69 + 12 * Math.log2(frequency / 440))
	return `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`
}

const STYLE_ID = "chimera-gui-style"
// Colours come from the host's theme tokens; text on a filled surface picks its colour with
// color-contrast() where supported, the token pairing elsewhere.
const STYLE = `
.chimera-gui{--chimera-surface:var(--col-surface-sunken,#111);--chimera-fg:var(--col-fg,currentColor);--chimera-muted:var(--col-muted,#aaa);--chimera-line:var(--col-line,#555);--chimera-accent:var(--col-accent,#fff);--chimera-on-accent:var(--col-on-accent,#000)}
.chimera-gui .chimera-strip{display:flex;flex-wrap:wrap;gap:.25rem .5rem;align-items:baseline;margin:0;padding:.75rem;max-block-size:9rem;overflow:auto;border:1px solid var(--chimera-line);border-radius:var(--radius-md,10px);background:var(--chimera-surface);color:var(--chimera-fg);list-style:none}
.chimera-gui .chimera-syllable{display:inline-block;padding:.125rem .375rem;border-radius:var(--radius-sm,6px);background:var(--chimera-surface);color:var(--chimera-fg);font-size:var(--text-md,1rem)}
.chimera-gui .chimera-syllable[data-joined]{margin-inline-end:-.5rem}
.chimera-gui .chimera-syllable[data-melisma]{color:var(--chimera-muted)}
.chimera-gui .chimera-syllable[aria-current=true]{background:var(--chimera-accent);color:var(--chimera-on-accent);font-weight:700}
@supports (color: color-contrast(white vs black, white)){
.chimera-gui .chimera-strip,.chimera-gui .chimera-syllable{color:color-contrast(var(--chimera-surface) vs var(--chimera-fg),white,black to AA)}
.chimera-gui .chimera-syllable[aria-current=true]{color:color-contrast(var(--chimera-accent) vs var(--chimera-on-accent),white,black to AA)}
}
.chimera-gui .chimera-reset{min-block-size:var(--control-height,44px);min-inline-size:var(--control-height,44px);justify-self:start;padding-inline:1rem;border:1px solid var(--col-line-strong,var(--chimera-line));border-radius:var(--radius-sm,6px);background:var(--col-surface-raised,var(--chimera-surface));color:var(--col-fg,currentColor);font:inherit;cursor:pointer}
@supports (color: color-contrast(white vs black, white)){
.chimera-gui .chimera-reset{color:color-contrast(var(--col-surface-raised,var(--chimera-surface)) vs var(--col-fg,white),white,black to AA)}
}
.chimera-gui .chimera-reset:focus-visible{outline:var(--focus-ring-width,2px) solid var(--chimera-accent);outline-offset:var(--focus-ring-offset,2px)}
.chimera-gui figure{margin:0;display:grid;gap:.25rem}
.chimera-gui figcaption,.chimera-gui .chimera-readout{font-size:var(--text-xs,.75rem);color:var(--chimera-muted)}
.chimera-gui canvas{display:block;inline-size:100%;block-size:9rem;border:1px solid var(--chimera-line);border-radius:var(--radius-md,10px);background:var(--chimera-surface)}
.chimera-gui .chimera-credit{margin:0;font-size:var(--text-xs,.75rem);color:var(--chimera-muted)}
.chimera-gui .chimera-credit a{color:inherit;text-underline-offset:.2em}
`

function installStyle(): void {
	if (document.getElementById(STYLE_ID)) {
		return
	}
	const style = document.createElement("style")
	style.id = STYLE_ID
	style.textContent = STYLE
	document.head.append(style)
}

const sliderTitle = (id: NumericSetting) => {
	const range = SETTING_RANGES[id]
	return "unit" in range ? `${range.label} (${range.unit})` : range.label
}

export function createChimeraGui(device: ChimeraControls): {
	element: HTMLElement
	destroy(): void
} {
	installStyle()
	const abort = new AbortController()
	const on = (target: EventTarget, type: string, listener: (event: Event) => void) =>
		target.addEventListener(type, listener, { signal: abort.signal })

	const panel = devicePanel()
	panel.classList.add("chimera-gui")
	panel.setAttribute("role", "group")
	panel.setAttribute("aria-label", "Chimera singing voice")
	const updates: Array<() => void> = []

	// the lyrics as syllables, the one the next note sings highlighted
	const strip = document.createElement("ol")
	strip.className = "chimera-strip"
	strip.setAttribute("aria-label", "Syllables; the next note sings the current one")
	let stripKey = ""
	let items: HTMLElement[] = []
	const drawStrip = () => {
		const syllables = device.syllables
		const key = syllables.map((s) => `${s.text}\u0000${s.joined}${s.melisma}`).join("\u0001")
		if (key !== stripKey) {
			stripKey = key
			items = syllables.map((s) => {
				const item = document.createElement("li")
				item.className = "chimera-syllable"
				item.textContent = s.melisma ? "–" : s.text + (s.joined ? "-" : "")
				if (s.joined) {
					item.dataset.joined = ""
				}
				if (s.melisma) {
					item.dataset.melisma = ""
				}
				return item
			})
			strip.replaceChildren(...items)
		}
		items.forEach((item, i) => {
			if (i === device.cursor) {
				item.setAttribute("aria-current", "true")
				item.scrollIntoView?.({ block: "nearest", inline: "nearest" })
			} else {
				item.removeAttribute("aria-current")
			}
		})
	}
	panel.append(strip)

	// the words, their language and the throat that sings them
	const lyrics = gadgetTextarea("Lyrics", 3)
	on(lyrics.control, EVENT_INPUT, () => device.configure({ lyrics: lyrics.control.value }))
	updates.push(() => {
		if (lyrics.control.value !== device.options.lyrics) {
			lyrics.control.value = device.options.lyrics
		}
	})
	lyrics.control.value = device.options.lyrics
	panel.append(lyrics.host)

	const select = (
		title: string,
		items: readonly { id: string; name: string }[],
		key: "body" | "lang"
	) => {
		const field = gadgetSelect(
			title,
			items.map(({ id, name }) => ({ value: id, name })),
			device.options[key],
			(value) => device.configure({ [key]: value })
		)
		updates.push(() => field.set(device.options[key]))
		panel.append(field.host)
	}
	select("Voice", BODIES, "body")
	select("Language", LANGUAGES, "lang")

	const reset = document.createElement("button")
	reset.type = "button"
	reset.className = "chimera-reset"
	reset.textContent = "Restart lyrics"
	on(reset, EVENT_CLICK, () => device.resetCursor())
	panel.append(reset)

	for (const id of SLIDERS) {
		const range = SETTING_RANGES[id]
		const input = numberControl(
			panel,
			sliderTitle(id),
			device.options[id],
			range.min,
			range.max,
			(value) => device.configure({ [id]: value }),
			range.step
		)
		updates.push(() => {
			if (Number(input.value) !== device.options[id]) {
				input.value = String(device.options[id])
			}
		})
	}

	// the vocal tract, glottis to lips, as the width of a tube; the voice's level along the bottom
	const figure = document.createElement("figure")
	const canvas = document.createElement("canvas")
	canvas.setAttribute("role", "img")
	canvas.setAttribute("aria-label", "Shape of the vocal tract, glottis to lips")
	const caption = document.createElement("figcaption")
	const readout = document.createElement("span")
	readout.className = "chimera-readout"
	readout.textContent = "Play a note to see the tract"
	caption.append("Vocal tract, glottis to lips · ", readout)
	figure.append(canvas, caption)
	panel.append(figure)

	const credit = document.createElement("p")
	credit.className = "chimera-credit"
	const link = document.createElement("a")
	link.href = "https://github.com/jamesondh/chimera-vocal-synth"
	link.target = "_blank"
	link.rel = "noopener noreferrer"
	link.textContent = "Chimera"
	credit.append(
		"Engine: ",
		link,
		" by Jameson Hodge · MIT. Pronunciations: CMUdict, Carnegie Mellon University."
	)
	panel.append(credit)

	const themed = (name: string, fallback: string) =>
		getComputedStyle(canvas).getPropertyValue(name).trim() || fallback
	let last: VoiceTelemetry | undefined
	const drawTract = () => {
		const ratio = globalThis.devicePixelRatio || 1
		const w = canvas.clientWidth || 260
		const h = canvas.clientHeight || 144
		if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
			canvas.width = Math.round(w * ratio)
			canvas.height = Math.round(h * ratio)
		}
		const ctx = canvas.getContext("2d")
		if (!ctx) {
			return
		}
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
		ctx.clearRect(0, 0, w, h)
		const accent = themed("--col-accent", "#888")
		const line = themed("--col-line", "#555")
		const mid = h / 2 - 4
		ctx.strokeStyle = line
		ctx.setLineDash([3, 4])
		ctx.beginPath()
		ctx.moveTo(8, mid)
		ctx.lineTo(w - 8, mid)
		ctx.stroke()
		ctx.setLineDash([])
		if (!last) {
			return
		}
		const areas = Array.from(last.phAreas).concat(Array.from(last.orAreas))
		if (areas.length) {
			// the radius of a circle of that area, so the drawing reads as a tube
			const scale = (mid - 6) / Math.sqrt(Math.max(8, ...areas))
			const x = (i: number) => 8 + (i / Math.max(1, areas.length - 1)) * (w - 16)
			const half = (i: number) => Math.min(mid - 2, Math.sqrt(Math.max(0, areas[i])) * scale)
			ctx.fillStyle = accent
			ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, last.voicing * 4 + 0.2)
			ctx.beginPath()
			for (let i = 0; i < areas.length; i++) {
				ctx.lineTo(x(i), mid - half(i))
			}
			for (let i = areas.length - 1; i >= 0; i--) {
				ctx.lineTo(x(i), mid + half(i))
			}
			ctx.closePath()
			ctx.fill()
			ctx.globalAlpha = 1
		}
		const level = Math.min(1, Math.sqrt(last.outRms) * 1.5)
		ctx.fillStyle = accent
		ctx.fillRect(8, h - 8, (w - 16) * level, 4)
	}
	const unwatch = device.watch((telemetry) => {
		last = telemetry
		readout.textContent =
			telemetry.f0 > 20
				? `${noteName(telemetry.f0)} ${telemetry.f0.toFixed(0)} Hz${telemetry.active[0] ? ` · ${telemetry.active[0]}` : ""}`
				: "silent"
		drawTract()
	})

	const update = () => {
		for (const apply of updates) {
			apply()
		}
	}
	on(device, EVENT_CONFIGURATION_CHANGED, update)
	on(device, EVENT_SYLLABLES, drawStrip)
	const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(drawTract)
	resize?.observe(canvas)
	drawStrip()
	drawTract()

	return {
		element: panel,
		destroy() {
			abort.abort()
			unwatch()
			resize?.disconnect()
			panel.remove()
		}
	}
}