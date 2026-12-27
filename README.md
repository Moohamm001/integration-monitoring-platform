# Integration Monitoring · v0.2 TypeScript

Integration Monitoring helps integration engineers and QA teams check whether a catalog export arrived intact. It compares the source manifest with a simulated destination receipt by product ID, price and category, and reports missing, unexpected, duplicate or changed records.

**Why check more than row counts?** In the demo, both files contain 14 rows. The destination lost `demo-moka` and repeated `demo-soap`. Only 12 products match uniquely, so the report flags a `mismatch`.

A transport acknowledgement alone leaves verification `waiting`. Without a valid receipt, the run becomes `unverified` at the deadline. A valid receipt, even a late one, produces `verified` or `mismatch`. A local SQLite journal preserves each run across restarts and safely handles repeated events.

**Scope.** This TypeScript CLI prototype uses synthetic data. It records retry intent for up to three total attempts without sending anything. The receipt digest tracks content and cannot authenticate the sender. There is no live integration, AI service or deployed application.

## Quick start · เริ่มใช้งาน

Use Node.js 24 LTS (tested on 24.24.0) and npm. From an extracted ZIP skip the first two lines.

```sh
git clone https://github.com/Moohamm001/integration-monitoring-platform.git
cd integration-monitoring-platform
npm ci
npm run demo
```

ตัวอย่างมี 14 แถวทั้งสองฝั่ง แต่ขาด demo-moka และมี demo-soap ซ้ำ จึงได้ mismatch และ matched_count เท่ากับ 12 เพราะแถวที่มี ID ซ้ำจะไม่นับเป็นคู่ที่ตรงกัน ถ้าต้องการลองกรณีที่ตรงกัน ใช้คำสั่งด้านล่าง

```sh
node dist/src/cli.js fixtures/manifest.json --receipt fixtures/match.json --checked-at 2026-12-26T10:10:00Z
node dist/src/cli.js fixtures/manifest.json --checked-at 2026-12-26T10:15:00Z
```

Use --output FILE for a new report file. Existing files are protected. Valid reports including mismatches exit 0. Inspect verification for the outcome. Invalid inputs or I/O errors exit 2.

## Persistent example

```sh
node dist/src/cli.js --db demo.db append fixtures/sent.json
node dist/src/cli.js --db demo.db append fixtures/receipt.json
node dist/src/cli.js --db demo.db state synthetic-catalog-001
```

Repeat for appended=false. Use a fresh database for a different experiment. Unknown runs return null. See src/domain.ts for contracts and policy. Events require run_id, event_id, kind and at. Use timestamps like 2026-12-26T10:05:00Z with Z or ±HH:MM and up to three fractional digits. Use unique JSON keys and safe integer literals. Each row requires a stable nonblank id, category and nonnegative integer price_thb.

```mermaid
flowchart LR
  CLI -->|manifest and optional receipt| Verify
  CLI -->|append or state| Journal
  Journal <--> SQLite
  Journal -->|ordered history| Reducer
  Reducer --> Verify
  Verify --> JSON
```

- sent carries manifest and starts attempt 1. Only an accepted event sets transport acceptance in the journal. Verification needs a separate receipt carrying the mock_destination_readback source and an observation between send and check.
- retry records intent only. Allow at most three attempts total, at least 30 seconds after the previous event, before verify_by and before acceptance or evidence. No automatic sends or clock. Append check to advance time.
- At the deadline waiting becomes unverified without evidence. A late receipt can recover verification. Subsequent receipts require new IDs and strictly newer observations. Duplicate observed IDs never count as matched.
- Journal writes use parameter binding and BEGIN IMMEDIATE. A repeated event ID within a run must have identical canonical JSON. A conflict rolls back. SHA-256 tracks receipt content only. Anyone with write access can forge evidence. No authentication or tamper protection.

## Development

```sh
npm run lint
npm run typecheck
npm test
npm run benchmark
```

npm test builds with strict TypeScript and checks five original report snapshots plus journal and validation scenarios. npm run build compiles separately. npm run examples rewrites synthetic examples from fixtures/manifest.json. The benchmark checks three cases against a scripted scan and measures median times for 1,000 in-process calls and five fresh CLI runs per case. No human baseline. Run CI manually under Actions → test.

Node's built-in node:sqlite may emit an experimental warning. Synchronous file reads, SQLite and full history replay suit small local inputs. Keep databases private. Only use trusted synthetic files. No live transport, background workers, production guarantees or migration of existing databases. JS key ordering and timestamp precision can differ from Python outside these fixtures.
