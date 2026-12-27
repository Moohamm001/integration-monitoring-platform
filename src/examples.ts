import { readFileSync, writeFileSync } from "node:fs";
import type { Manifest, Receipt, Row } from "./domain.js";

const manifest: Manifest = JSON.parse(
	readFileSync("fixtures/manifest.json", "utf8"),
);
const { run_id, rows } = manifest;
function emit(name: string, value: unknown) {
	writeFileSync(`fixtures/${name}.json`, `${JSON.stringify(value, null, 2)}\n`);
}
function sample(name: string, receipt_id: string, rows: Row[]) {
	const receipt: Receipt = {
		receipt_id,
		run_id,
		source: "mock_destination_readback",
		observed_at: "2026-12-26T10:05:00Z",
		rows,
	};
	emit(name, receipt);
	return receipt;
}
const receipt = sample("match", "mock-ok-001", rows);
sample("equal_count_loss", "mock-loss-001", [...rows.slice(1), rows[3]]);
sample("wrong_price", "mock-price-001", [
	{ ...rows[0], price_thb: 360 },
	...rows.slice(1),
]);
emit("sent", {
	kind: "sent",
	event_id: "sent",
	run_id,
	at: manifest.sent_at,
	manifest,
});
emit("receipt", {
	kind: "receipt",
	event_id: "receipt",
	run_id,
	at: receipt.observed_at,
	receipt,
});
