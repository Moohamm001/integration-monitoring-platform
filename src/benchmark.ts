import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Manifest, Receipt, Row } from "./domain.js";
import { verify } from "./verify.js";

const load = (name: string) =>
	JSON.parse(readFileSync(`fixtures/${name}.json`, "utf8"));
const manifest: Manifest = load("manifest"),
	at = "2026-12-26T10:10:00Z";
function scan(a: Row[], b: Row[]) {
	const issues = new Set<string>();
	for (const x of a) {
		const group = b.filter((y) => x.id === y.id);
		if (!group.length) issues.add(`missing:${x.id}`);
		else if (
			group.length === 1 &&
			(x.price_thb !== group[0].price_thb || x.category !== group[0].category)
		)
			issues.add(`value_mismatch:${x.id}`);
	}
	for (const x of b) {
		if (!a.some((y) => x.id === y.id)) issues.add(`unexpected:${x.id}`);
		if (b.filter((y) => x.id === y.id).length > 1)
			issues.add(`duplicate:${x.id}`);
	}
	return [...issues].sort();
}
function measure(fn: () => unknown, n = 1000) {
	const t = Array.from({ length: n }, () => {
		const start = performance.now();
		fn();
		return performance.now() - start;
	}).sort((a, b) => a - b);
	return {
		n,
		median_ms: (t[Math.floor(n / 2)] + t[Math.floor((n - 1) / 2)]) / 2,
	};
}
for (const name of ["match", "equal_count_loss", "wrong_price"]) {
	const r: Receipt = load(name);
	const reference = () => scan(manifest.rows, r.rows),
		run = () => verify(manifest, r, at);
	assert.deepEqual(
		reference(),
		run()
			.exceptions.map((x) => ("id" in x ? `${x.kind}:${x.id}` : x.kind))
			.sort(),
	);
	console.log({
		name,
		scripted_scan: measure(reference),
		in_process: measure(run),
		fresh_cli: measure(
			() =>
				execFileSync(
					process.execPath,
					[
						"dist/src/cli.js",
						"fixtures/manifest.json",
						"--receipt",
						`fixtures/${name}.json`,
						"--checked-at",
						at,
					],
					{ stdio: "ignore" },
				),
			5,
		),
	});
}
