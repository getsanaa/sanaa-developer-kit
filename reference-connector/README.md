# Sanaa booking connector: reference implementation

During a phone call, Sanaa needs to know what is free and to make the booking in your system. The booking connector is the small web service that answers those questions. This folder is a complete, dependency-free example of one. Read the full contract in the [booking connector guide](https://getsanaa.com/docs/connector).

It keeps everything in memory. Use it to learn the contract and to pass the connector test, then replace the storage functions with calls into your own booking system.

## Run it

```bash
SANAA_CONNECTOR_SECRET=<the secret Sanaa gave you> node server.mjs
```

It listens on port 8787 (set `PORT` to change it) and needs Node 18 or later. Without the secret it refuses to start.

## What it demonstrates

- verifying the request signature over the exact raw body, and rejecting stale timestamps
- an `Idempotency-Key` on every state-changing call, so a retry never repeats a booking
- conflict handling (HTTP 409) when a time is already taken
- clean 4xx errors instead of crashes
- requests marked `test: true` use a separate in-memory calendar, so tests never touch live data

Every request carries `Sanaa-Signature` and `Sanaa-Timestamp` headers. The signature is `v1=` followed by the hex HMAC-SHA256 of `<timestamp>.<raw body>` using your connector secret. Check it before you parse the body, and use a constant-time comparison.

## Before you use it for real

This example is deliberately simple: no database, no authentication beyond the signature, no rate limiting. Keep your connector secret in an environment variable or a secrets manager, never in source code, and put the service behind HTTPS.
