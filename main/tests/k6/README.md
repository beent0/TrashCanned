# KAN-62 — Load Tests & NFR Verification

Scripts in this directory verify the Phase 3 Non-Functional Requirements (`Phase 3/Resources/Decisoes/06 Requisitos não funcionais alterados.md`):

- **NFR-09 (Ingestion & Scaling):** `50 readings/s` for 5 minutes without continuous growth of Mosquitto `$SYS/broker/store/messages/count`, `max_queued_messages >= 30000`, and `monitorizacao` scaling to `2+` replicas via `$share/monitorizacao/...` without code changes.
- **API Latency:** `p95 < 500 ms` across Experience & System endpoints (`api-load.js`).
- **Alert Latency:** Alert visibility on screen `< 5 s` (`alert-latency.js`).

## Files

| File | Purpose |
|---|---|
| `api-load.js` | k6 sustained API load test (`p(95) < 500 ms`, `< 1%` failures). |
| `alert-latency.js` | k6 alert visibility latency check (`< 5000 ms`, Socket.IO `/ws` or REST polling). |
| `verify-nfr09.mjs` | Validates `mosquitto.conf` / HPA config and samples `$SYS/broker/store/messages/count` during 50/s ingestion. |
| `verify-nfr-local.mjs` | Zero-dependency Node.js benchmark runnable locally against port `3000` or `8080`. |
| `run-nfr.sh` | Full `docker compose` orchestrator (`--scale monitorizacao=2`, `INTERVAL_MS=60`, `k6`, `$SYS` watcher). |

## Running

### Full Docker Compose + k6 (5 minutes, 2 replicas)

```sh
cd main
sh tests/k6/run-nfr.sh
```

### Local Node.js verification (no k6/Docker required)

```sh
node main/tests/k6/verify-nfr-local.mjs
```
