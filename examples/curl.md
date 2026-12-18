# The raw 402 → pay → 200 walkthrough

No SDK, no wrapper — just HTTP, so you can see exactly what the protocol does.

Start the server first:

```bash
npm install && npm run dev     # http://localhost:4026
```

## 0. Discover the service for free

```bash
curl -s http://localhost:4026/ | jq
curl -s http://localhost:4026/.well-known/x402 | jq '.resources[] | {resource, price}'
```

```
{ "resource": "GET /check/:domain", "price": "$0.001" }
{ "resource": "POST /bulk",         "price": "$0.005" }
```

## 1. Ask without paying → 402 with **both** rails

```bash
curl -i -s http://localhost:4026/check/example.com
```

```http
HTTP/1.1 402 Payment Required
Content-Type: application/json
PAYMENT-REQUIRED: eyJ4NDAyVmVyc2lvbiI6Miwi…
```

The `PAYMENT-REQUIRED` header is the base64 of the same object the body carries (x402 v2):

```jsonc
{
  "x402Version": 2,
  "error": "PAYMENT-SIGNATURE header is required",
  "resource": {
    "url": "http://localhost:4026/check/example.com",
    "description": "Live RDAP lookup for one domain: …",
    "mimeType": "application/json",
    "serviceName": "x402-domains"
  },
  "accepts": [
    {
      "scheme": "exact",
      "network": "eip155:84532",
      "amount": "1000",                 // 1000 atomic units = $0.001 USDC (6 dp)
      "payTo": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
      "maxTimeoutSeconds": 120,
      "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      "extra": { "name": "USDC", "version": "2" }
    },
    {
      "scheme": "exact",
      "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
      "amount": "1000",
      "payTo": "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW",
      "maxTimeoutSeconds": 120,
      "asset": "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
      "extra": { "feePayer": "<the facilitator's fee payer>" }
    }
  ]
}
```

Just the rails:

```bash
curl -s http://localhost:4026/check/example.com \
  | jq '.accepts[] | {network, asset, payTo, amount}'
```

## 2. Build the payment

`PAYMENT-SIGNATURE` is base64 of an x402 v2 `PaymentPayload` (it echoes the `accepts` entry
you picked in `accepted`) that proves you authorised the exact amount to
`payTo` on the rail you chose.

**EVM rail** — an EIP-3009 `transferWithAuthorization` signature over
`{ from, to: payTo, value: amount, validAfter, validBefore, nonce }`, signed for
the USDC contract in `asset`:

```jsonc
{
  "x402Version": 2,
  "resource": { "url": "…", … },
  "accepted": { "scheme": "exact", "network": "eip155:84532", "amount": "…", … },
  "payload": {
    "signature": "0x…",
    "authorization": {
      "from": "0xYourWallet",
      "to": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
      "value": "1000",
      "validAfter": "0",
      "validBefore": "1791234567",
      "nonce": "0x…"
    }
  }
}
```

**Solana rail** — a signed SPL `transferChecked` transaction, base64, wrapped in the same
envelope. The fee payer is `extra.feePayer`. `ExactSvmScheme` from `@x402/svm/exact/client` builds
and signs it for you.

Then:

```bash
PAYMENT_SIGNATURE=$(printf '%s' "$PAYLOAD_JSON" | base64 -w0)
```

Doing this by hand is educational once. After that use a client:

```bash
PRIVATE_KEY=0xyourTestnetKey npm run client
```

## 3. Retry with the header → 200 + the artifact

```bash
curl -i -s http://localhost:4026/check/example.com -H "PAYMENT-SIGNATURE: $PAYMENT_SIGNATURE"
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
PAYMENT-RESPONSE: eyJzdWNjZXNzIjp0cnVlLCJ0cmFuc2FjdGlvbiI6…
```

```json
{
  "domain": "example.com",
  "status": "registered",
  "available": false,
  "registrar": "RESERVED-Internet Assigned Numbers Authority",
  "expiresAt": "2026-08-13T04:00:00Z",
  "nameservers": ["elliott.ns.cloudflare.com", "hera.ns.cloudflare.com"],
  "dnssecSigned": true,
  "source": "rdap",
  "checkedAt": "2026-08-07T12:00:00.000Z",
  "receipt": { "success": true, "rail": "evm", "network": "eip155:84532", "transaction": null, "payer": "0x…", "amount": "…" }
}
```

The payment settled because the route answered 200; a 400 or 502 answer settles nothing and
carries no `PAYMENT-RESPONSE`. The inline `receipt` is written before settlement, so its
`transaction` is `null`. Decode the header for the transaction hash:

```bash
echo "$RESPONSE_HEADER" | base64 -d | jq
```

```json
{
  "success": true,
  "transaction": "0xabc…",
  "network": "eip155:84532",
  "payer": "0xYourWallet"
}
```

## 4. Bulk

```bash
curl -s -X POST http://localhost:4026/bulk \
  -H "content-type: application/json" \
  -H "PAYMENT-SIGNATURE: $PAYMENT_SIGNATURE_5000" \
  -d '{"domains":["example.com","openai.com","zz-free-9f2a1c.dev"]}' | jq '{count,registered,available,unknown}'
```

Note the price is different ($0.005 → `amount: "5000"`), so this needs its own
payment — get the challenge from an unpaid `POST /bulk` first.

## Errors you may hit

| what you sent | you get |
|---|---|
| no header | 402, `error: "PAYMENT-SIGNATURE header is required"` |
| a v1 `X-PAYMENT` header | 402, `error: "x402 v1 X-PAYMENT header is not accepted: …"` |
| garbage header | 402, `error: "invalid PAYMENT-SIGNATURE header: …"` |
| a rail we don't take | 402, `error: "unsupported rail: …"` |
| an expired or short-paid authorisation | 402, `error:` the facilitator's `invalidReason` |
| valid payment, but settlement fails | 402, `error:` the facilitator's `errorReason`, no content |
| `/check/not a domain` | 400, `INVALID_DOMAIN` |
| `/bulk` with 51 domains | 400, `TOO_MANY_DOMAINS` |

Every 4xx and 5xx other than the 402 is answered without settling: you are not charged for it.
