import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	type Event,
	type Manifest,
	type Receipt,
	time,
} from "../src/domain.js";
import { Journal, reduceEvents } from "../src/journal.js";
import { verify } from "../src/verify.js";

const load = (name: string) => JSON.parse(readFileSync(`${name}.json`, "utf8"));
const m: Manifest = load("fixtures/manifest"),
	r: Receipt = load("fixtures/match");
const { run_id } = m,
	now = "2026-12-26T10:10:00Z";
const cli = (...args: string[]) =>
	JSON.parse(
		execFileSync(process.execPath, ["dist/src/cli.js", ...args], {
			encoding: "utf8",
			stdio: "pipe",
		}),
	);
for (const name of [
	"match",
	"wrong_price",
	"equal_count_loss",
	"waiting",
	"unverified",
]) {
	test(`v0.2 ${name}`, () => {
		const report = load(`test/golden/${name}`);
		assert.deepEqual(
			cli(
				"fixtures/manifest.json",
				"--checked-at",
				report.checked_at,
				...(report.receipt_id ? ["--receipt", `fixtures/${name}.json`] : []),
			),
			report,
		);
	});
}
test("reorder", () =>
	assert.equal(
		verify(m, { ...r, rows: r.rows.toReversed() }, now).matched_count,
		14,
	));
test("unexpected", () =>
	assert.equal(
		verify({ ...m, rows: [] }, r, now).exceptions[0].kind,
		"unexpected",
	));
test("category changed", () =>
	assert.equal(
		verify(
			m,
			{ ...r, rows: r.rows.map((x) => ({ ...x, category: "new" })) },
			now,
		).matched_count,
		0,
	));
test("duplicate source", () =>
	assert.throws(() =>
		verify({ ...m, rows: m.rows.concat(m.rows) }, null, now),
	));
for (const price_thb of [-1, 0.1, 2 ** 53])
	test(`bad price ${price_thb}`, () =>
		assert.throws(() =>
			verify({ ...m, rows: [{ ...m.rows[0], price_thb }] }, null, now),
		));
for (const s of ["2026-02-30T10:00:00Z", "2026-01-01T10:00:00"])
	test(`invalid ${s}`, () => assert.throws(() => time(s)));
for (const [kind, change] of Object.entries({
	receipt_run_mismatch: { run_id: "x" },
	invalid_receipt: { source: "x" },
	invalid_receipt_time: { observed_at: m.verify_by },
})) {
	test(kind, () => {
		const receipt = { ...r, ...change };
		assert.equal(verify(m, receipt, now).exceptions[0].kind, kind);
		assert.throws(() => reduceEvents([sent, { ...received, receipt }]));
	});
}
const sent: Event = {
	kind: "sent",
	at: m.sent_at,
	event_id: "start",
	run_id,
	manifest: m,
};
const received: Extract<Event, { kind: "receipt" }> = {
	kind: "receipt",
	at: now,
	event_id: "read",
	run_id,
	receipt: r,
};
const action = (
	kind: "check" | "retry" | "accepted",
	seconds: number,
): Event => ({
	kind,
	run_id,
	at: new Date(time(m.sent_at) + seconds * 1000).toISOString(),
	event_id: kind + seconds,
});
const retry = (seconds: number) => action("retry", seconds);
test("requires sent", () => assert.throws(() => reduceEvents([received])));
test("retry bounds", () => {
	assert.equal(reduceEvents([sent, retry(30), retry(60)])?.attempts, 3);
	assert.throws(() => reduceEvents([sent, retry(30), retry(60), retry(90)]));
});
for (const seconds of [29, 900])
	test(`blocked retry ${seconds}`, () =>
		assert.throws(() => reduceEvents([sent, retry(seconds)])));
test("accepted blocks retry", () =>
	assert.throws(() => reduceEvents([sent, action("accepted", 1), retry(40)])));
test("observed blocks retry", () =>
	assert.throws(() => reduceEvents([sent, received, retry(700)])));
test("chronology", () =>
	assert.throws(() => reduceEvents([sent, received, action("check", 10)])));
test("stale", () =>
	assert.throws(() =>
		reduceEvents([
			sent,
			received,
			{ ...received, receipt: { ...r, receipt_id: "other" } },
		]),
	));
test("reused receipt", () =>
	assert.throws(() =>
		reduceEvents([
			sent,
			received,
			{ ...received, receipt: { ...r, observed_at: now } },
		]),
	));
test("accepted deadline and late recovery", () => {
	const history = [sent, action("accepted", 10), action("check", 900)];
	assert.equal(reduceEvents(history)?.report.verification, "unverified");
	assert.equal(
		reduceEvents([...history, { ...received, at: m.verify_by }])?.report
			.verification,
		"verified",
	);
});
test("mismatch provenance", () => {
	const state = reduceEvents([
		sent,
		{ ...received, receipt: load("fixtures/wrong_price") },
	]);
	assert.match(state?.receipt_sha256 ?? "", /^[a-f0-9]{64}$/);
	assert.equal(state?.report.verification, "mismatch");
});
test("conflict rolls back", () => {
	const j = new Journal(":memory:");
	try {
		j.append(sent);
		assert.throws(() => j.append({ ...sent, kind: "check" }));
		assert.equal(j.state(run_id)?.event_count, 1);
	} finally {
		j.close();
	}
});
test("CLI persistence and idempotence", () => {
	const dir = mkdtempSync(join(tmpdir(), "monitor-"));
	try {
		const args = ["--db", join(dir, "run.db")],
			file = join(dir, "event.json");
		writeFileSync(file, JSON.stringify(sent));
		assert.ok(cli(...args, "append", file).appended);
		assert.equal(cli(...args, "append", file).appended, false);
		assert.equal(cli(...args, "state", run_id).event_count, 1);
	} finally {
		rmSync(dir, { recursive: true });
	}
});
