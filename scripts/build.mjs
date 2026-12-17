/**
 * Builds the committed artefacts of this package from Chimera at the pinned commit:
 *   chimera.wasm          the engine (cargo build -p chimera-wasm --release --target wasm32-unknown-unknown)
 *   chimera.worklet.js    worklet/processor.ts bundled as one ES module with no imports
 *   data/cmudict.txt.gz   the pronouncing dictionary used to sing English
 * Chimera is fetched into .upstream/ (ignored by git). Needs git, a Rust toolchain with the
 * wasm32-unknown-unknown target, and esbuild. Set CHIMERA_SOURCE to a checkout of the pinned
 * commit to build from it instead of fetching.
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const { chimera } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const upstream = process.env.CHIMERA_SOURCE ?? join(root, ".upstream")
const run = (command, args, cwd = upstream) =>
	execFileSync(command, args, { cwd, stdio: "inherit" })
const output = (command, args) => execFileSync(command, args, { cwd: upstream }).toString().trim()

if (!process.env.CHIMERA_SOURCE) {
	if (!existsSync(join(upstream, ".git"))) {
		mkdirSync(upstream, { recursive: true })
		run("git", ["init", "--quiet"])
		run("git", ["remote", "add", "origin", chimera.repository])
	}
	const head = existsSync(join(upstream, "Cargo.toml"))
		? output("git", ["rev-parse", "HEAD"])
		: ""
	if (head !== chimera.commit) {
		run("git", ["fetch", "--quiet", "--depth", "1", "origin", chimera.commit])
		run("git", ["checkout", "--quiet", "--force", chimera.commit])
	}
} else if (output("git", ["rev-parse", "HEAD"]) !== chimera.commit) {
	throw new Error(`CHIMERA_SOURCE is not at ${chimera.commit}`)
}

run("cargo", ["build", "-p", "chimera-wasm", "--release", "--target", "wasm32-unknown-unknown"])
copyFileSync(
	join(upstream, "target/wasm32-unknown-unknown/release/chimera_wasm.wasm"),
	join(root, "chimera.wasm")
)
mkdirSync(join(root, "data"), { recursive: true })
copyFileSync(join(upstream, "public/data/cmudict.txt.gz"), join(root, "data/cmudict.txt.gz"))
copyFileSync(join(upstream, "LICENSE"), join(root, "LICENSE-chimera"))
copyFileSync(join(upstream, "public/data/CMUDICT-LICENSE.txt"), join(root, "LICENSE-cmudict"))

await build({
	entryPoints: [join(root, "worklet/processor.ts")],
	outfile: join(root, "chimera.worklet.js"),
	bundle: true,
	format: "esm",
	target: "es2022",
	minify: true,
	legalComments: "none",
	banner: {
		js: `/*! Chimera (${chimera.repository}, ${chimera.commit.slice(0, 7)}) Copyright (c) 2026 Jameson Hodge, MIT: see LICENSE-chimera. Built by scripts/build.mjs; do not edit. */`
	}
})
console.log("Built chimera.wasm, chimera.worklet.js and data/cmudict.txt.gz")