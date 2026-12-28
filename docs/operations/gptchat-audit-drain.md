# GPTChat audit writer quiescence for standalone Mongo migration

This is a local, opt-in recovery control, not a public admin API. Default
behavior is unchanged. The existing audit path is best effort; the gate does
not claim to repair historical persistence failures. It prevents new admitted
work during an explicit drain and accounts for existing detached writes. No
user payloads, credentials, or request IDs appear in status.

## Scope and prerequisites

- The two source-proven producer paths are the caller-reported
  `/gptchat/audit/conservation` and generated `/gptchat/api` responses. The
  latter must gate before conversion, because conversion can perform model
  admission, external embedding/search and memory effects. During a deliberate
  lease those routes return HTTP 503 and Retry-After. Other routes and tasks
  continue normally. No use of DISABLE_LLM_CONSERVATION_AUDIT (that would omit
  accepted audit writes).
- Deploy the compatible gate **independently in legacy Mongo mode on every**
  writer process. Current personal infrastructure uses B1 and Home Go Ramjet;
  Home Python GPTChat is separate and no longer receives Mongo credentials.
  Verify actual process/image/route ownership and all external writers. A
  socket or role count is only a point-in-time observation, not proof of
  exclusivity. The additional OPENAI readWrite principal must be accounted
  for before any freeze/cutover; do not revoke users automatically.
- Prepare target roles/schema, capacity estimates, backup key and private
  MinIO/isolated restore prerequisites before closing admissions. Runtime
  roles must be nonowners and may not create schema or modify a migration
  seal. Do not fetch or archive unrelated credentials.
- Enable control only on the producer containers with
  `RAMJET_AUDIT_DRAIN_SOCKET=/tmp/ramjet-audit-control/drain.sock`. The
  process creates or checks a mode-0700 directory and mode-0600 Unix socket;
  no TCP listener or published HTTP route. Existing Docker exec authority is
  required. Keep the path inside the container, not a shared/public mount.

## Short, bounded writer freeze

Use matching deadlines on both producers (UTC RFC3339, strictly future and
maximum two hours). Example with synthetic deadline placeholder:

```sh
docker exec vps-go-ramjet-1 curl --fail --silent --show-error \
  --unix-socket /tmp/ramjet-audit-control/drain.sock \
  -H 'Content-Type: application/json' \
  -d '{"until":"<UTC-RFC3339>"}' http://localhost/pause
docker exec vps-go-ramjet-1 curl --fail --silent --show-error \
  --unix-socket /tmp/ramjet-audit-control/drain.sock http://localhost/status
```

Execute on both B1 and Home; if either pause fails, resume the other and do
not proceed. Store each status Process/Lease/Until identity and failed_writes
counter (no secrets). Poll until both active_requests and active_writes are
zero. Already-admitted HTTP requests may register detached writes during
the pause; synchronous registration keeps them counted until termination.
HTTP graceful shutdown alone is insufficient (it can return while these
detached writes remain blocked). A change in failed_writes requires separate
investigation, not a lossless-drain claim.

Verify both same-process/same-lease status remains paused and drained
throughout the bounded operation. Any restart, deadline expiry, status
failure, new write-authority discovery or unexpected error aborts the
migration and forbids sealing. Set the archive/import operation's deadline
earlier than the gate deadlines; retain a rollback margin. A watchdog must
cancel ongoing work if either status ceases to match. Only claim a Mongo
standalone consistent archive after **all** writers are independently
quiescent; the CLI flag alone is not proof.

Resume the exact lease on both instances after backup upload (the isolated
restore may be performed after resuming), or after abort:

```sh
docker exec vps-go-ramjet-1 curl --fail --silent --show-error \
  --unix-socket /tmp/ramjet-audit-control/drain.sock \
  -H 'Content-Type: application/json' \
  -d '{"lease":"<LEASE-FROM-STATUS>"}' http://localhost/resume
```

The request must match the active lease; a stale operator cannot resume a
newer lease. Expiry automatically resumes admission for availability. Never
continue a stale migration because a gate expired.

## Restart-based backend cutover (separate release/acceptance)

After an independently verified encrypted archive and isolated restore, and
actual capacity/role/byte-count reconciliation, conduct a fresh bounded freeze
if writes resumed. Use explicit verified single-writer source authority.
During a backend configuration switch, set the same temporary
`RAMJET_AUDIT_DRAIN_START_UNTIL` future RFC3339 deadline on the new producer
config **before** restarting/recreating it, with the private control socket
enabled. This closes admission before HTTP routes bind; a new process/lease
identity is expected and must be recorded and verified. Never assume the old
lease survives a restart. Invalid/overlong deadlines fail startup; expired
operational settings do not strand later restarts. Explicitly verify selected
backend, source-bound seal, health, target role privileges, drained status,
and sibling container parity for both producers before resuming either.

Before either new backend accepts writes, rollback can safely restore the
original Mongo settings on both still-paused processes, validate no target
writes were accepted, and resume original single authority. After PostgreSQL
writes begin, simply selecting Mongo is **not** a rollback: stop admission,
freeze/reconcile the delta under an explicit reverse migration plan or roll
forward. Keep source and private recovery archives through the rollback
window. Remove temporary startup-pause configuration after acceptance.
