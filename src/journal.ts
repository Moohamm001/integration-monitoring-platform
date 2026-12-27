import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
	type Event,
	type Manifest,
	policy,
	type Receipt,
	time,
	valid,
} from "./domain.js";
import { verify } from "./verify.js";

function canonical(data: unknown) {
	return JSON.stringify(data, (_, v) => {
		if (typeof v === "number" && !Number.isSafeInteger(v))
			throw Error("unsafe numeric value");
		if (v && typeof v === "object" && !Array.isArray(v))
			return Object.fromEntries(
				Object.keys(v)
					.sort()
					.map((k) => [k, v[k]]),
			);
		return v;
	});
}
export function reduceEvents(events: Event[]) {
	let manifest: Manifest | undefined,
		receipt: Receipt | null = null,
		last = -Infinity,
		attempts = 0;
	const receipts = new Set<string>();
	for (const e of events) {
		const now = time(e.at);
		if (now < last || e.run_id !== events[0].run_id)
			throw Error("invalid run or chronology");
		if (e.kind === "sent") {
			if (
				manifest ||
				e.manifest.run_id !== e.run_id ||
				time(e.manifest.sent_at) !== now
			)
				throw Error("invalid sent event");
			manifest = { ...e.manifest, transport_accepted: false };
			verify(manifest, null, e.at);
			attempts++;
		} else if (!manifest) throw Error("sent required first");
		else
			switch (e.kind) {
				case "accepted":
					if (manifest.transport_accepted) throw Error("already accepted");
					manifest.transport_accepted = true;
					break;
				case "retry":
					if (
						manifest.transport_accepted ||
						receipt ||
						attempts >= policy.maxAttempts ||
						now - last < policy.delayMs ||
						now >= time(manifest.verify_by)
					)
						throw Error("retry blocked");
					attempts++;
					break;
				case "receipt": {
					const candidate = e.receipt;
					const proof = verify(manifest, candidate, e.at);
					if (!proof.receipt_id || receipts.has(proof.receipt_id))
						throw Error("invalid or reused receipt");
					if (
						receipt &&
						time(candidate.observed_at) <= time(receipt.observed_at)
					)
						throw Error("stale receipt");
					receipts.add(proof.receipt_id);
					receipt = candidate;
					break;
				}
				case "check":
					break;
				default:
					throw Error("unknown kind");
			}
		last = now;
	}
	if (!manifest) return null;
	const last_event_at = events[events.length - 1].at;
	return {
		run_id: manifest.run_id,
		event_count: events.length,
		attempts,
		last_event_at,
		receipt_sha256: receipt
			? createHash("sha256").update(canonical(receipt)).digest("hex")
			: null,
		report: verify(manifest, receipt, last_event_at),
	};
}
export class Journal {
	private db: DatabaseSync;
	constructor(path: string) {
		this.db = new DatabaseSync(path);
		this.db.exec(`PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,run_id TEXT NOT NULL,event_id TEXT NOT NULL,time TEXT NOT NULL,payload TEXT NOT NULL, UNIQUE(run_id,event_id))`);
	}
	close() {
		this.db.close();
	}
	private events(id: string): Event[] {
		if (!valid(id)) throw Error("invalid run ID");
		return this.db
			.prepare("SELECT payload FROM events WHERE run_id=? ORDER BY seq")
			.all(id)
			.map((row) => JSON.parse(String(row.payload)));
	}
	state(id: string) {
		return reduceEvents(this.events(id));
	}
	append(input: Event) {
		const payload = canonical(input);
		const e: Event = JSON.parse(payload);
		if (!valid(e?.run_id) || !valid(e.event_id))
			throw Error("invalid event IDs");
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const old = this.db
				.prepare("SELECT payload FROM events WHERE run_id=? AND event_id=?")
				.get(e.run_id, e.event_id);
			if (old && old.payload !== payload) throw Error("event ID conflict");
			const history = this.events(e.run_id);
			if (!old) history.push(e);
			const state = reduceEvents(history);
			if (!old)
				this.db
					.prepare(
						"INSERT INTO events(run_id,event_id,time,payload) VALUES(?,?,?,?)",
					)
					.run(e.run_id, e.event_id, e.at, payload);
			this.db.exec("COMMIT");
			return { appended: !old, state };
		} catch (err) {
			this.db.exec("ROLLBACK");
			throw err;
		}
	}
}
