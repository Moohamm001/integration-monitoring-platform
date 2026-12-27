import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Journal } from "./journal.js";
import { verify } from "./verify.js";

function read(path: string) {
	return JSON.parse(
		readFileSync(path, "utf8"),
		(_key: string, value: unknown, ctx?: { source?: string }) => {
			if (
				typeof value === "number" &&
				(!Number.isSafeInteger(value) || !/^-?\d+$/.test(ctx?.source ?? ""))
			)
				throw Error("use safe integer literals");
			return value;
		},
	);
}
function main() {
	const { values: v, positionals: p } = parseArgs({
		allowPositionals: true,
		options: {
			db: { type: "string" },
			receipt: { type: "string" },
			"checked-at": { type: "string" },
			output: { type: "string" },
		},
	});
	if (v.db !== undefined) {
		if (
			!v.db ||
			p.length !== 2 ||
			!["state", "append"].includes(p[0]) ||
			Object.keys(v).length !== 1
		)
			throw Error("--db PATH append EVENT | state RUN_ID");
		const j = new Journal(v.db);
		try {
			return JSON.stringify(
				p[0] === "append" ? j.append(read(p[1])) : j.state(p[1]),
				null,
				2,
			);
		} finally {
			j.close();
		}
	}
	if (p.length !== 1 || !v["checked-at"])
		throw Error("MANIFEST [--receipt FILE] --checked-at TIME [--output FILE]");
	const body = JSON.stringify(
		verify(
			read(p[0]),
			v.receipt === undefined ? null : read(v.receipt),
			v["checked-at"],
		),
		null,
		2,
	);
	if (v.output !== undefined)
		writeFileSync(v.output, `${body}\n`, { flag: "wx" });
	return body;
}
try {
	console.log(main());
} catch (err) {
	console.error(
		err instanceof SyntaxError
			? "Invalid JSON"
			: err instanceof Error
				? err.message
				: "Invalid input",
	);
	process.exitCode = 2;
}
