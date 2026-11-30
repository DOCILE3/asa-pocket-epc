# v0.09.8c same-fixture browser parity result — 2026-11-30

## Outcome

PASS: the complete browser SQLite-WASM resolver response is deeply equal to the archived official Node API response for the same retained test fixture and query. This is a small-fixture parity result only; it does not verify importing the full 2.9 GB database or running on iPhone.

## Inputs

- Browser: Google Chrome on Windows, opened through the ChatGPT browser extension. Exact Chrome version was not available from the permitted inspection surface.
- Local isolated preview: `http://127.0.0.1:8921/`.
- Fixture: `artifacts/v098c_same_fixture/fixture_manifest.json`; 14,163,968 bytes; SHA-256 `f1d40d8dbbc1bebb3a4d296153532aa92d9163d370be7c8771ecad56966edf62`.
- Fixture provenance: test-only 21-table subset from `ASA_Independent_v0.09.5.sqlite`, source size 2,914,447,360 bytes, source SHA-256 `74e48f6f9e5a20678057efcb6e628a2abc6f10c9a2074aad0277bac1c5e5716f`; details and selection method are in the fixture manifest.
- Official reference: archived v0.09.8c JavaScript API output retained in the local candidate workspace as `official_node_output.json`; raw file SHA-256 `6df79b2f410ef8561d93aa1bbba3ad56765519bc71b70111b3c0b9abc2b9f7e2`. The complete output is not included in the PR.
- Query: chassis `NA4W-5001915`, PNC `24048`.

## Comparison

- The retained fixture was imported through the candidate's normal SQLite-WASM/OPFS path, then the same resolver query was run in the browser.
- Browser response: version `0.09.8c`, baseline `0.09.7z`, status `research_only`, and `confirmed_parts: []`.
- Both parsed envelopes were compared recursively across every key, array item, scalar, and type; root `version` was excluded only for canonical digest comparison, as in the archived reference procedure. Deep comparison found no differences.
- Canonicalization: remove only the root `version`, recursively sort object keys lexicographically, emit compact JSON with ASCII escaping, and hash UTF-8 bytes with SHA-256.
- Browser canonical SHA-256: `c7d2c0f30a3066f341e8527282ef4885b85376ef3a426066b7d86a22dbe9a769`.
- Official Node canonical SHA-256: `c7d2c0f30a3066f341e8527282ef4885b85376ef3a426066b7d86a22dbe9a769`.
- Canonical outputs were byte-for-byte equal (1,445,289 ASCII characters).

## Limits

This verifies parity only for the retained, non-production 14 MB fixture and this one query. The full source database import, full-database runtime behavior, iPhone storage/import, and iPhone resolver execution remain unverified. No application source, resolver rules, schema, permissions, PR, merge, or publication were changed in this task.

The fixture SQLite file and full Node response are retained locally for this review but are not committed. No raw browser JSON artifact was saved. The fixture manifest and comparison hashes are the committed evidence summary.
