# Go 1.27 library upgrade and runtime compatibility

The application uses [Go 1.27.5](https://go.dev/doc/devel/release#go1.27.5)
in development, CI, and the Docker build. The direct imports move to
[go-utils v7](https://github.com/Laisky/go-utils/releases/tag/v7.1.0) and
[gin-middlewares v8](https://github.com/Laisky/gin-middlewares/releases/tag/v8.1.0).
Older modules imported by upstream packages remain separate indirect
dependencies at their previously selected versions.

The [middleware migration guide](https://github.com/Laisky/gin-middlewares/blob/v8.1.0/docs/v8-decoupling.md)
documents the new logging, locks, and tracing contracts. The application
keeps its native Zap backend and application-owned logging configuration.
Handler and middleware logs share the same request correlation. Access
records now use route templates, integer status and byte counts, and a
duration instead of the old formatted URL and cost fields. Requests keep
the legacy Jaeger response header for compatibility, and also carry a
server-generated request ID and standard W3C trace context when present.
When only a Jaeger header is available, logs record just its decoded trace ID,
not the complete header with span IDs and flags.
No change is required to application authentication or request payloads.

FileIO-based memory chooses native atomic commits only when the server
supports them. Legacy servers report that the atomic snapshot tool is
unavailable, which lets the SDK choose the existing legacy transaction
before any writes. An ordinary missing scope or an ambiguous commit is
not a reason to switch back to legacy writes. The application does not
require a server deployment to upgrade its library dependencies.
