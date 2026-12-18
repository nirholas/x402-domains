# x402-domains

Authoritative domain intelligence over RDAP (RFC 9082/9083, the IANA-standard successor to
WHOIS). Ask whether a domain is registered or available and get the registrar, creation /
last-changed / expiry dates, nameservers, EPP status flags and DNSSEC delegation — resolved
against the TLD's own authoritative RDAP server via the IANA bootstrap registry, live, on
every call. No API key exists for this data and none is needed; you pay per lookup in USDC
over x402 instead of holding a subscription.

- **Base URL:** `http://localhost:4026` (self-host) — replace with your deployment's origin.
- **Manifest:** `GET /.well-known/x402`
- **OpenAPI:** `GET /openapi.json`
- **Contact:** nichxbt@gmail.com

## Payment

This service speaks **x402 v2** (HTTP 402 Payment Required). Every paid route answers an
unpaid request with a 402 whose `PaymentRequired` object (in the `PAYMENT-REQUIRED` header,
base64, and as the JSON body) carries **two rails — USDC on Base (EVM) and USDC on Solana.
Your client picks whichever it can sign.**

```jsonc
{
  "x402Version": 2,
  "error": "PAYMENT-SIGNATURE header is required",
  "resource": { "url": "http://localhost:4026/check/example.com", "mimeType": "application/json",
    "description": "Live RDAP lookup for one domain: availability, registrar, creation/expiry dates, nameservers, DNSSEC", "serviceName": "x402-domains" },
  "accepts": [
    { "scheme": "exact", "network": "eip155:84532", "amount": "1000",
      "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      "payTo": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
      "maxTimeoutSeconds": 120, "extra": { "name": "USDC", "version": "2" } },
    { "scheme": "exact", "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "amount": "1000",
      "asset": "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
      "payTo": "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW",
      "maxTimeoutSeconds": 120, "extra": { "feePayer": "<the facilitator's fee payer>" } }
  ],
  "extensions": { "bazaar": { "info": { "input": { … }, "output": { … } }, "schema": { … } } }
}
```

- **Protocol:** x402 v2, scheme `exact` · **Asset:** USDC (6 decimals) on both rails;
  `amount` is in atomic units. A v1 `X-PAYMENT` header is refused with a 402 that says to
  resend in `PAYMENT-SIGNATURE`.
- **Invocation contract:** the challenge carries the Bazaar discovery extension
  (`extensions.bazaar`): `info.input` (how to build the request) and `info.output` (an
  example of the 200 body), with JSON Schemas for both. They are elided above and generated
  from `openapi.json`, so an agent can plan and call the route from the challenge alone.
- **Networks** (CAIP-2): `eip155:84532` Base Sepolia (default) or `eip155:8453` Base;
  `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1` Solana Devnet (default) or
  `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` Solana mainnet. Solana follows the EVM side, so
  both rails default to test networks.
- **Facilitator:** one for both rails — `https://x402.org/facilitator` on testnets,
  `https://facilitator.payai.network` on mainnet; override with `FACILITATOR_URL`.
- **How to pay:** any x402 v2 client. `@x402/fetch` with `ExactEvmScheme` from
  `@x402/evm/exact/client` (and a `viem` account) on the EVM rail, or `ExactSvmScheme` from
  `@x402/svm/exact/client` on Solana (the fee is paid by `extra.feePayer`, so you need no SOL).
- **When you are charged:** the payment is verified, the route runs, and it settles only if
  the route answered below 400. An invalid domain (400) or an RDAP failure (502) costs nothing.
- **Receipt:** paid responses carry `PAYMENT-RESPONSE` (base64 JSON: `success`,
  `transaction`, `network`, `payer`). The body repeats the payment inline as `receipt`
  (`rail`, `network`, `payer`, `amount`, `asset`); its `transaction` is `null` because
  settlement happens after the body is built — read the hash from the header.

Payment is per request. There is no account, no key, and no minimum.

---

## `GET /check/:domain` — $0.001

One live RDAP lookup.

**Params**

| name | in | type | notes |
|---|---|---|---|
| `domain` | path | string | Registrable domain, e.g. `example.com`. IDN must be punycode (`xn--…`). Trailing dot is stripped. |

**Response 200**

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
  "statusFlags": ["client delete prohibited", "client transfer prohibited"],
  "dnssecSigned": true,
  "rdapServer": "https://rdap.verisign.com/com/v1/domain/example.com",
  "source": "rdap",
  "checkedAt": "2026-08-07T12:00:00.000Z",
  "receipt": { "success": true, "rail": "evm", "network": "eip155:84532", "transaction": null, "payer": "0x…", "amount": "…" }
}
```

`status` is `available` when the authoritative registry returns 404 (no registration on
file), `registered` on a 200, and `unknown` when the TLD's RDAP server is unreachable, rate
limited, or does not implement RDAP — in which case `note` explains why and `available` is
`null`. Never treat `unknown` as available.

## `POST /bulk` — $0.005

Up to 50 domains in one paid call, checked with bounded concurrency (8 at a time).

**Body**

```json
{ "domains": ["example.com", "openai.com", "probably-free-73f2a.dev"] }
```

**Response 200**

```json
{
  "count": 3,
  "registered": 2,
  "available": 1,
  "unknown": 0,
  "results": [ /* one DomainCheck object per domain, same shape as /check */ ],
  "checkedAt": "2026-08-07T12:00:00.000Z",
  "receipt": { "success": true, "rail": "solana", "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "transaction": null, "payer": "…", "amount": "…" }
}
```

Duplicates are de-duplicated before lookup, so `count` may be lower than the number of
domains you sent.

## Free routes

| route | returns |
|---|---|
| `GET /` | service card: rails, prices, doc links |
| `GET /health` | `{ ok, uptime }` |
| `GET /skill.md` | this file |
| `GET /.well-known/x402` | machine-readable resource manifest |
| `GET /openapi.json` | OpenAPI 3.1 description |

## Errors

| status | body `error` | meaning |
|---|---|---|
| 400 | `INVALID_DOMAIN` | the path segment is not a syntactically valid domain |
| 400 | `EMPTY_LIST` | `/bulk` called with an empty `domains` array |
| 400 | `TOO_MANY_DOMAINS` | more than 50 domains in one `/bulk` call |
| 400 | `BAD_REQUEST` | `/bulk` body is not `{ "domains": [...] }` |
| 402 | — | payment required, rejected or not settled; body (and `PAYMENT-REQUIRED`) is the dual-rail challenge with `error` explaining why |
| 502 | `RDAP_UPSTREAM_ERROR` | the RDAP chain failed in a way the per-domain `unknown` status could not absorb |

A per-domain failure inside `/bulk` never fails the whole call — that domain comes back
with `status: "unknown"` and a `note`.
