# Sanaa developer kit

Tools for adding the [Sanaa AI Receptionist](https://getsanaa.com) to your own software.

Sanaa is an AI voice receptionist. It answers the phone, books appointments in the calendar a business already uses, answers callers' questions, and gives the owner a summary and transcript of every call. Software companies can add it to their own booking products through an API, signed webhooks, a booking connector and an MCP server, so each of their customers gets a receptionist that books into the system they already use.

## What is in this repository

| Folder | What it is |
| --- | --- |
| [`sdk-typescript`](sdk-typescript) | A small, dependency-free TypeScript client for the Sanaa API, with webhook signature verification. |
| [`reference-connector`](reference-connector) | A complete example of the booking connector: the small web service Sanaa calls during a phone call to check availability and make bookings in your system. |

## Documentation

- [Quickstart](https://getsanaa.com/docs/quickstart): from a test key to a provisioned receptionist and your first webhook
- [API basics](https://getsanaa.com/docs/api): authentication, test and live keys, errors, idempotency, endpoints
- [Webhooks](https://getsanaa.com/docs/webhooks): events, signature verification, retries, replay
- [Booking connector](https://getsanaa.com/docs/connector): how Sanaa books into your software during a call
- [MCP server](https://getsanaa.com/docs/mcp): set up Sanaa from an AI coding tool

## Quick start with the TypeScript SDK

```ts
import { Sanaa, verifyWebhook } from './sdk-typescript/src/index'

const sanaa = new Sanaa({ apiKey: process.env.SANAA_KEY! }) // a test key to start with

const tenant = await sanaa.tenants.create({ external_id: 'customer_1042', booking_backend: 'sandbox' })
await sanaa.tenants.provision(tenant.id)

// In your webhook handler, verify with the RAW request body
const event = await verifyWebhook(rawBody, headers['sanaa-signature'], headers['sanaa-timestamp'], process.env.SANAA_WEBHOOK_SECRET!)
```

The SDK is not on npm yet. Copy `sdk-typescript/src/index.ts` into your project, or build it with `npm install && npm run build` inside `sdk-typescript`. Read keys and secrets from environment variables; never put them in source code.

## Use Sanaa from an AI assistant (MCP)

Sanaa runs a Model Context Protocol server, so Claude, ChatGPT, Cursor or another compatible assistant can manage it in plain language. You sign in to Sanaa and choose Allow; there is no key to copy. See the [MCP guide](https://getsanaa.com/docs/mcp) for the details and for what it can and cannot do.

```bash
claude mcp add --transport http sanaa https://getsanaa.com/api/mcp
```

A second, public server needs no account. It can describe Sanaa, give current prices and explain how to get started:

```text
https://getsanaa.com/mcp
```

Software companies can also connect with an API key instead of signing in; the guide shows how.

## License

[MIT](LICENSE)
