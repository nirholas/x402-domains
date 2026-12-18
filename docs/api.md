# API reference

Base URL: `http://localhost:4026` when self-hosting. Machine-readable equivalents:
[`openapi.json`](https://github.com/nirholas/x402-domains/blob/main/openapi.json) and
[`/.well-known/x402`](https://github.com/nirholas/x402-domains/blob/main/public/.well-known/x402).

All prices are USDC. Every paid route accepts **both** rails — Base (EVM) and Solana — and
returns the purchased artifact in the 200 body.

---

## `GET /check/:domain`

**Price:** $0.001 · **Returns:** one `DomainCheck`

### Parameters

| name | in | type | required | notes |
|---|---|---|---|---|
| `domain` | path | string | yes | Registrable domain. Case-insensitive, trailing dot stripped. Internationalised names must be punycode (`xn--…`); Unicode is rejected as `INVALID_DOMAIN`. Max 253 chars. |

### Response 200 — `DomainCheck`

| field | type | meaning |
|---|---|---|
| `domain` | string | the normalised name that was queried |
| `status` | `"registered"` \| `"available"` \| `"unknown"` | see the table below |
| `available` | boolean \| null | `true` no registration found · `false` registered · `null` undetermined |
| `registrar` | string \| null | registrar name from the RDAP `registrar` entity's vCard `fn` |
| `registrarIanaId` | string \| null | IANA registrar ID from `publicIds` |
| `createdAt` | ISO 8601 \| null | RDAP `registration` event |
| `updatedAt` | ISO 8601 \| null | RDAP `last changed`, falling back to `last update of RDAP database` |
| `expiresAt` | ISO 8601 \| null | RDAP `expiration` event — registry expiry, not the registrar grace-period end |
| `nameservers` | string[] | delegated nameservers, lowercased; `[]` when none are published |
| `statusFlags` | string[] | EPP status codes, e.g. `client transfer prohibited`, `pending delete` |
| `dnssecSigned` | boolean \| null | `secureDNS.delegationSigned` |
| `rdapServer` | string \| null | the exact URL that answered — audit trail |
| `source` | `"rdap"` | always; this service has no fixture mode |
| `note` | string | present only when something needs explaining (404 semantics, upstream failure) |
| `checkedAt` | ISO 8601 | when the query ran |
| `receipt` | object \| null | the payment for this call (rail, network, payer, amount, asset); `transaction` is `null` because settlement happens after the body is built — the hash is in `PAYMENT-RESPONSE` |

### How `status` is decided

| upstream | `status` | `available` |
|---|---|---|
| RDAP 200 with a domain object | `registered` | `false` |
| RDAP 404 from the TLD's own server | `available` | `true` |
| RDAP 404 from the `rdap.org` fallback saying "No RDAP service is available" (the TLD has no RDAP server) | `unknown` | `null` |
| any other status, timeout, DNS failure, or non-JSON body | `unknown` | `null` |

`unknown` is not a soft `available`. Registries rate-limit; a handful of TLDs still have no
RDAP endpoint at all and fall through to the `rdap.org` aggregator, which answers that no
RDAP service exists for them.
When you see `unknown`, retry later or verify at the registrar — do not register on it.

### Example

```bash
curl -s localhost:4026/check/example.com -H "PAYMENT-SIGNATURE: $PAID" | jq
```

```json
{
  "domain": "example.com",
  "status": "registered",
  "available": false,
  "registrar": "RESERVED-Internet Assigned Numbers Authority",
  "registrarIanaId": "376",
  "createdAt": "1995-08-14T04:00:00Z",
  "updatedAt": "2026-01-16T18:26:50Z",
  "expiresAt": "2026-08-13T04:00:00Z",
  "nameservers": ["elliott.ns.cloudflare.com", "hera.ns.cloudflare.com"],
  "statusFlags": ["client delete prohibited", "client transfer prohibited", "client update prohibited"],
  "dnssecSigned": true,
  "rdapServer": "https://rdap.verisign.com/com/v1/domain/example.com",
  "source": "rdap",
  "checkedAt": "2026-08-07T12:00:00.000Z",
  "receipt": {
    "success": true,
    "rail": "evm",
    "network": "eip155:84532",
    "transaction": null,
    "payer": "0xYourWallet",
    "amount": "1000",
    "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    "resource": "http://localhost:4026/check/example.com"
  }
}
```

An unregistered name:

```json
{
  "domain": "zz-free-9f2a1c.dev",
  "status": "available",
  "available": true,
  "registrar": null,
  "expiresAt": null,
  "nameservers": [],
  "rdapServer": "https://pubapi.registry.google/rdap/domain/zz-free-9f2a1c.dev",
  "source": "rdap",
  "note": "No registration found in the authoritative RDAP registry — the domain is likely available (registry-level reservations may still apply).",
  "checkedAt": "2026-08-07T12:00:00.000Z"
}
```

### Errors

| status | `error` | cause |
|---|---|---|
| 400 | `INVALID_DOMAIN` | not a syntactically valid domain |
| 402 | — | unpaid, malformed payment, or a failed settlement; body (and `PAYMENT-REQUIRED`) is the challenge |
| 502 | `RDAP_UPSTREAM_ERROR` | an unexpected failure outside the `unknown` path |

A 400 or 502 is not charged: the payment settles only after the route answered below 400.

---

## `POST /bulk`

**Price:** $0.005 · **Returns:** up to 50 `DomainCheck` objects plus counts

### Request body

```json
{ "domains": ["example.com", "openai.com", "zz-free-9f2a1c.dev"] }
```

| field | type | rules |
|---|---|---|
| `domains` | string[] | 1–50 entries. De-duplicated before lookup. Each is validated like the `/check` path param; an invalid entry comes back as `unknown` with a `note` rather than failing the call. |

Lookups run 8 at a time.

### Response 200

```json
{
  "count": 3,
  "registered": 2,
  "available": 1,
  "unknown": 0,
  "results": [ { "domain": "example.com", "status": "registered", "…": "…" } ],
  "checkedAt": "2026-08-07T12:00:00.000Z",
  "receipt": { "success": true, "rail": "solana", "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "transaction": null, "payer": "…", "amount": "…" }
}
```

| field | type | meaning |
|---|---|---|
| `count` | integer | number of **unique** domains checked — may be less than you sent |
| `registered` / `available` / `unknown` | integer | tallies over `results` |
| `results` | `DomainCheck[]` | same order as the de-duplicated input |
| `checkedAt` | ISO 8601 | when the batch finished |

### Errors

| status | `error` | cause |
|---|---|---|
| 400 | `BAD_REQUEST` | body is not `{ "domains": [...] }` |
| 400 | `EMPTY_LIST` | `domains` is empty |
| 400 | `TOO_MANY_DOMAINS` | more than 50 entries |
| 402 | — | payment required, rejected or not settled |
| 502 | `RDAP_UPSTREAM_ERROR` | unexpected failure |

A 400 or 502 is not charged: the payment settles only after the route answered below 400.

---

## Free routes

| route | returns |
|---|---|
| `GET /` | service card: name, prices, rails, facilitator, doc links |
| `GET /health` | `{ ok: true, uptime: <seconds> }` |
| `GET /skill.md` | the agent-facing skill file, `text/markdown` |
| `GET /.well-known/x402` | resource manifest with prices, rails and output schemas |
| `GET /openapi.json` | OpenAPI 3.1 |

---

## Payment

### The 402 challenge

x402 v2. The `PaymentRequired` object goes out base64-encoded in the `PAYMENT-REQUIRED`
header and as the JSON body:

```jsonc
{
  "x402Version": 2,
  "error": "PAYMENT-SIGNATURE header is required",
  "resource": {
    "url": "http://localhost:4026/check/example.com",          // absolute URL, path only — the query string does not affect price
    "description": "Live RDAP lookup for one domain…",
    "mimeType": "application/json",
    "serviceName": "x402-domains"
  },
  "accepts": [ /* one PaymentRequirements per rail */ ],
  "extensions": { "bazaar": { /* the route's input and output schemas */ } }
}
```

`PaymentRequirements`:

| field | example | notes |
|---|---|---|
| `scheme` | `"exact"` | the only scheme accepted |
| `network` | `"eip155:84532"` / `"solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1"` | CAIP-2: Base Sepolia / Solana Devnet by default; `NETWORK=base` gives `eip155:8453` / `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` |
| `amount` | `"1000"` | atomic units; USDC has 6 decimals, so this is $0.001 |
| `asset` | USDC address / SPL mint | the token you pay in |
| `payTo` | `0x40252CF…` / `WwwuGbqH…` | receive address for that rail |
| `maxTimeoutSeconds` | `120` | how long the authorisation stays valid |
| `extra` | `{ name, version }` / `{ feePayer }` | EIP-712 domain on EVM; the facilitator's fee payer on Solana |

The client retries with `PAYMENT-SIGNATURE`: base64 of an x402 v2 `PaymentPayload` that
echoes the chosen entry in `accepted`. The server verifies it, runs the route, and settles
only if the route answered below 400.

### The receipt

Paid responses set `PAYMENT-RESPONSE` to the facilitator's settlement, base64 JSON:

```json
{
  "success": true,
  "transaction": "5Qm…",
  "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
  "payer": "…"
}
```

The body repeats the payment inline as `receipt`, written before settlement, so its
`transaction` is `null`:

```json
{
  "success": true,
  "rail": "solana",
  "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
  "transaction": null,
  "payer": "…",
  "amount": "1000",
  "asset": "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  "resource": "http://localhost:4026/check/example.com"
}
```

### 402 reasons

| `error` | meaning |
|---|---|
| `PAYMENT-SIGNATURE header is required` | first, unpaid attempt — normal |
| `invalid PAYMENT-SIGNATURE header: …` / `PAYMENT-SIGNATURE must carry an x402 v2 PaymentPayload` | not base64, or not an x402 v2 payload |
| `x402 v1 X-PAYMENT header is not accepted: …` | a v1 client; resend the payment in `PAYMENT-SIGNATURE` |
| `unsupported rail: this endpoint does not accept exact on <network> for this amount` | you signed on a rail, or for an amount, this server does not take |
| `payment rejected: <reason>` | the facilitator's `invalidReason` — `insufficient_funds`, `payment_expired`, `invalid_exact_evm_payload_signature`, … |
| the facilitator's `errorReason` (body also has `settlement`) | verified, the route answered, but settlement failed: you get this instead of the result |
| — | a facilitator outage during verification answers `502 facilitator_unreachable` instead of 402 |
