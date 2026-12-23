# Go-Ramjet

[![Commitizen friendly](https://img.shields.io/badge/commitizen-friendly-brightgreen.svg)](http://commitizen.github.io/cz-cli/)
[![Go Report Card](https://goreportcard.com/badge/github.com/Laisky/go-ramjet)](https://goreportcard.com/report/github.com/Laisky/go-ramjet)
[![GoDoc](https://godoc.org/github.com/Laisky/go-ramjet?status.svg)](https://godoc.org/github.com/Laisky/go-ramjet)

Event-driven & Time-scheduler framwork.

## Web UI

The unified web UI is a React SPA located in [web/](web/). In production it is served by the Go server from `web/dist`.

Build both backend and frontend:

```sh
make build
```

Frontend-only (dev + tests):

```sh
make frontend-install
pnpm -C web dev
pnpm -C web test
```

## Dockerlize

Make docker image

```sh
docker build . -t ppcelery/go-ramjet:latest
docker push ppcelery/go-ramjet:latest
```

Run

```sh
# test
docker run -it --rm \
    -v /etc/go-ramjet/settings/settings.yml:/etc/go-ramjet/settings/settings.yml \
    -v /data/fluentd/fluentd-conf/backups:/data/fluentd/fluentd-conf/backups \
    -e TASKS=heartbeat \
    ppcelery/go-ramjet:test \
    /main --debug

# prod
docker run -it --rm
    -v /etc/go-ramjet/settings/settings.yml:/etc/go-ramjet/settings/settings.yml \
    -v /data/fluentd/fluentd-conf/backups:/data/fluentd/fluentd-conf/backups \
    ppcelery/go-ramjet:latest
```

## Configuration from environment

The default configuration file remains `/etc/go-ramjet/settings.yml`; use
`--config /path/to/settings.yml` (or `-c`) for another file. An explicitly
selected file must exist and be valid. Values in application-prefixed
environment variables override its YAML values (including included files).
Precedence is flag defaults < YAML < environment < explicitly set flags.

For deployments that provide all settings through environment variables, use
`--config=` to opt out of the file. Supply the same settings required by the
selected tasks, including `server.addr` and `server.jwt_secret`. Use
`--version` to inspect the binary without loading settings.

A single underscore is literal and a double underscore separates nested keys.
`RAMJET_` values are exact strings (including empty strings); `RAMJET__`
values are JSON, useful for lists, objects, booleans and numbers.

```dotenv
RAMJET_SERVER__ADDR=127.0.0.1:24087
RAMJET_SERVER__JWT_SECRET=op://vault/item/field
RAMJET__TASK='["heartbeat"]'
RAMJET__TASKS__HEARTBEAT__INTERVAL=60
```

The JWT example is a placeholder for 1Password CLI (`op run --env-file`),
not a literal key. Pass the resolved variables to the container (for example,
through Compose's `environment` mapping). The legacy `TASKS` selector
remains supported when no task is selected by configuration or flags.

Keys containing hyphens, such as `tasks.elasticsearch-v2`, should be supplied
via a typed JSON parent object when using 1Password CLI and Compose variable
interpolation, which do not support hyphens in variable names. For example,
`RAMJET__TASKS='{"elasticsearch-v2":{"aliases":{"interval":42}},"heartbeat":{"interval":60}}'`.
Put the entire JSON object in a 1Password field if it contains secrets. Do not
also set descendant environment variables for a parent supplied as JSON:
overlapping environment keys are rejected.
