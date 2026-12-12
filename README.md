# Erasure

An agent that handles a right-to-be-forgotten request across four live systems and
cannot destroy anything without a named human signature.

Built for Code Relay 5.0, Round 1 — Web2 / Agentic AI & Automation (TrueFoundry track).

**Live:** https://swayamsgit.github.io/erasure/ — the interface and one recorded run,
served as plain files. The full agent (server, gate, ledger, fresh hunts) runs locally
with `npm start`.

## What it does

1. **Hunt.** Given a name, emails and phones, the agent queries four separate stores:
   a CRM, an analytics warehouse, a log store, and a sealed backup catalogue whose
   object bodies live on disk and are really scanned. Records match on strong
   identifiers (email, phone, customer key). A name alone is a candidate, not a
   match, and candidates without a second signal are rejected and reported.
2. **Classify.** Every record is weighed against a rulebook of 13 retention rules,
   each citing the obligation it enforces (DPDP Act 2023 s.12, s.8(7), s.17(1)(e);
   CGST Act 2017 s.36; Companies Act 2013 s.128). Outcomes: destroy, pseudonymise,
   retain, suppress in immutable backups, or ask the operator.
3. **Gate.** The plan is hashed. Destruction requires a named operator to hold a
   sign control, which mints a single-use HMAC approval bound to that plan hash
   with a 10 minute expiry. Execution refuses if the plan is stale, altered,
   unsigned, signed by another operator, or if the underlying rows drifted since
   the plan was built. The ledger is append-only, hash-chained, and protected by
   database triggers that block UPDATE and DELETE.
4. **Verify.** After execution the agent re-hunts the same identifiers and reports
   what is left: 0 live copies, retained records checked row by row, suppression
   markers in place, ledger chain valid. The receipt is downloadable as JSON.

One real run: 675 records found across four systems, 39,032 rows examined, 6
name-only matches refused, 275 destroyed, 380 identifiers replaced, 17 retained by
law, 3 suppressed in backups, 1 waiting on the operator. After the erase: 0 live
copies, 17/17 retained records still present, ledger chain valid.

## The interface

The page opens on the record slab: the records the hunt found, etched in monospace
over dark wet glass, and an amber seam that cuts them away as the erase runs, the
counter falling from 675 to 0.

Below it is the console, on the same live data: run the hunt, filter the records by
verdict, open any record to see its system, table, key and the rule that decided it,
answer the one record that needs an operator call, sign the gate as a named operator,
execute, then read the receipt and the re-hunt verification.

## Run it

```bash
npm start          # node --experimental-sqlite server.js
# open http://localhost:8080
```

The database is seeded on first start with the data subject and two name-collision
decoys. `npm run seed` re-seeds, `npm test` runs the test suite.

## Static export

```bash
node --experimental-sqlite build-static.mjs
```

This runs the real engine once at build time — seed, hunt, plan, signed approval,
execute, re-hunt verification, ledger — and writes plain files into `docs/`: the
page, the recorded run, and a small shim that answers from that recording. No server
is needed to serve it. That is what the live URL above serves.

## Layout

```
lib/agent.js       hunt, classify, execute, verify
lib/gate.js        plan hashing, single-use HMAC approvals, hash-chained ledger
lib/policy.js      the 13 retention rules and the manifest
lib/seed.js        the four systems and their rows
lib/systems.js     CRM, warehouse, logs, backup catalogue adapters
server.js          HTTP API and static files
public/v3/         the interface (served at /)
build-static.mjs   the static export
test/              the test suite
```

No runtime dependencies. Node 22.5 or newer, for `node:sqlite`.
