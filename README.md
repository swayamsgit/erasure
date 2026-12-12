# Erasure

An agent that handles a right-to-be-forgotten request across four live systems and
cannot destroy anything without a named human signature.

Built for Code Relay 5.0, Round 1 — Web2 / Agentic AI & Automation (TrueFoundry track).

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

## The interface

The UI is a node graph in the Blender editor language: the data subject as an input
node, the four systems as nodes with sockets and live counts, classify and the
approval gate as nodes in the chain, and the receipt as the output node. Click a
node to inspect it in the side panel.

## Run it

```bash
npm start          # node --experimental-sqlite server.js
# open http://localhost:8080
```

First boot generates the synthetic company (~98k rows) and the data subject's
footprint. `POST /api/reset` reseeds the demo.

Demo shortcuts: `/?stage=hunt`, `/?stage=gate`, `/?stage=receipt` drive the flow
straight to a stage (the receipt one executes, so use it last).

## Tests

```bash
npm test
```

## Layout

```
server.js          HTTP server, API routes, static files
lib/identity.js    normalisation and match strength
lib/seed.js        deterministic company seed (4 systems)
lib/seed-subject.js the data subject, two name-collision decoys, backup planting
lib/systems.js     four adapters: real queries, real records
lib/policy.js      the retention rulebook and the signed manifest
lib/gate.js        manifest signing, plan hash, approval tokens, ledger
lib/agent.js       hunt, classify, plan, execute, verify
public/nodes/      the node editor interface (served at /)
public/            earlier interface directions, kept for reference
```

Synthetic data only. No real person is represented. Everything runs locally with
the Node standard library; no external services, no model calls.
