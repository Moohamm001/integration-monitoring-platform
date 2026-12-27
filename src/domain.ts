export interface Row {
	id: string;
	price_thb: number;
	category: string;
}
export interface Manifest {
	run_id: string;
	sent_at: string;
	verify_by: string;
	transport_accepted?: boolean;
	rows: Row[];
}
export interface Receipt {
	run_id: string;
	receipt_id: string;
	source: string;
	observed_at: string;
	rows: Row[];
}
export type Event = { run_id: string; event_id: string; at: string } & (
	| { kind: "sent"; manifest: Manifest }
	| { kind: "receipt"; receipt: Receipt }
	| { kind: "accepted" | "retry" | "check" }
);
export interface Policy {
	readonly maxAttempts: number;
	readonly delayMs: number;
}
export const policy: Policy = Object.freeze({ maxAttempts: 3, delayMs: 30000 });
export function valid(s: unknown): s is string {
	return typeof s === "string" && !!s.trim() && !s.includes("\0");
}
export function time(s: string) {
	if (
		!valid(s) ||
		!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
			s,
		) ||
		!Number.isFinite(Date.parse(s)) ||
		new Date(s.slice(0, 10)).toISOString().slice(0, 10) !== s.slice(0, 10)
	)
		throw Error("invalid timestamp or missing timezone");
	return Date.parse(s);
}
export function index(rows: Row[]) {
	if (!Array.isArray(rows)) throw Error("rows must be an array");
	const map = new Map<string, Row[]>();
	for (const r of rows) {
		if (
			!valid(r?.id) ||
			!valid(r.category) ||
			!Number.isSafeInteger(r.price_thb) ||
			r.price_thb < 0
		)
			throw Error("invalid row");
		const group = map.get(r.id) ?? [];
		group.push(r);
		map.set(r.id, group);
	}
	return map;
}
