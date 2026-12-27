import { index, type Manifest, type Receipt, time, valid } from "./domain.js";

type Changes = Record<
	string,
	{ expected: string | number; observed: string | number }
>;
type Issue =
	| { kind: "missing" | "unexpected"; id: string }
	| { kind: "duplicate"; id: string; occurrences: number }
	| { kind: "value_mismatch"; id: string; fields: Changes }
	| {
			kind:
				| "missing_receipt"
				| "receipt_run_mismatch"
				| "invalid_receipt"
				| "invalid_receipt_time";
			detail: string;
	  };
export interface Report {
	run_id: string;
	checked_at: string;
	expected_count: number;
	observed_count: number | null;
	transport: "accepted" | "sent";
	verification: "waiting" | "unverified" | "verified" | "mismatch";
	exceptions: Issue[];
	receipt_id: string | null;
	observed_at: string | null;
	matched_count: number | null;
}
export function verify(
	m: Manifest,
	r: Receipt | null,
	checked_at: string,
): Report {
	const expected = index(m.rows);
	if (expected.size !== m.rows.length) throw Error("duplicate source ID");
	if (
		!valid(m.run_id) ||
		(m.transport_accepted !== undefined &&
			typeof m.transport_accepted !== "boolean")
	)
		throw Error("invalid manifest");
	const sent = time(m.sent_at),
		deadline = time(m.verify_by),
		now = time(checked_at);
	if (sent > deadline || sent > now) throw Error("invalid timeline");
	const exceptions: Issue[] = [];
	const result: Report = {
		run_id: m.run_id,
		checked_at,
		expected_count: expected.size,
		observed_count: null,
		transport: m.transport_accepted ? "accepted" : "sent",
		verification: now < deadline ? "waiting" : "unverified",
		exceptions,
		receipt_id: null,
		observed_at: null,
		matched_count: null,
	};
	if (r === null) {
		if (now >= deadline)
			exceptions.push({
				kind: "missing_receipt",
				detail: "deadline elapsed without independent read-back",
			});
		return result;
	}
	if (r.run_id !== m.run_id) {
		exceptions.push({
			kind: "receipt_run_mismatch",
			detail: "receipt does not correspond to source run",
		});
		return result;
	}
	if (!valid(r.receipt_id) || r.source !== "mock_destination_readback") {
		exceptions.push({
			kind: "invalid_receipt",
			detail: "no recognized independent read-back evidence",
		});
		return result;
	}
	const observed = time(r.observed_at);
	if (observed < sent || observed > now) {
		exceptions.push({
			kind: "invalid_receipt_time",
			detail: "receipt observation outside run timeline",
		});
		return result;
	}
	const actual = index(r.rows),
		ids = [...expected.keys()].sort(),
		seen = [...actual.keys()].sort();
	for (const id of ids)
		if (!actual.has(id)) exceptions.push({ kind: "missing", id });
	for (const id of seen)
		if (!expected.has(id)) exceptions.push({ kind: "unexpected", id });
	for (const id of seen) {
		const occurrences = actual.get(id)?.length ?? 0;
		if (occurrences > 1)
			exceptions.push({ kind: "duplicate", id, occurrences });
	}
	let matched_count = 0;
	for (const id of ids) {
		const a = expected.get(id)?.[0],
			group = actual.get(id);
		if (!a || group?.length !== 1) continue;
		const b = group[0],
			fields: Changes = {};
		for (const key of ["price_thb", "category"] as const)
			if (a[key] !== b[key])
				fields[key] = { expected: a[key], observed: b[key] };
		if (Object.keys(fields).length)
			exceptions.push({ kind: "value_mismatch", id, fields });
		else matched_count++;
	}
	return {
		...result,
		observed_count: r.rows.length,
		matched_count,
		receipt_id: r.receipt_id,
		observed_at: r.observed_at,
		verification: exceptions.length ? "mismatch" : "verified",
	};
}
