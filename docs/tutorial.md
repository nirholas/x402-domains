# Tutorial — from clone to a paid domain lookup

Fifteen minutes, no accounts, no API keys. By the end you will have run the server, seen a
real dual-rail 402, paid it with testnet USDC, and read the artifact out of the 200.

## 1. Install

```bash
git clone https://github.com/nirholas/x402-domains.git
cd x402-domains
npm install
```

Node 18 or newer. The only runtime dependencies are `express`, `x402` and `dotenv`.

## 2. Configure (optional)

```bash
cp .env.example .env
```

`.env.example` ships with the suite's public receive addresses already filled in, so the
server runs as-is:

```bash
PAY_TO_ADDRESS=0x40252CFDF8B20Ed757D61ff157719F33Ec332402
SOLANA_PAY_TO_ADDRESS=WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW
```

Change both to your own addresses if you want the money. Everything else is commented out
and has a sane default: Base Sepolia for the EVM rail, Solana Devnet for the Solana rail
(both test networks; Solana follows `NETWORK`), `https://x402.org/facilitator` settling both
rails (`https://facilitator.payai.network` once `NETWORK=base`), and port `4026`.

There is no API key to obtain. RDAP is keyless and public — that is the whole point of
this service.

## 3. Run the server

```bash
npm run dev
```

```
x402-domains listening on http://localhost:4026
Payment rails (USDC — the client picks):
  evm     eip155:84532                             → 0x40252CFDF8B20Ed757D61ff157719F33Ec332402
  solana  solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1  → WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW
  facilitator: https://x402.org/facilitator
  note: using suite default payTo — set PAY_TO_ADDRESS / SOLANA_PAY_TO_ADDRESS to receive funds yourself
Paid routes:
  GET /check/:domain       $0.001
  POST /bulk               $0.005
Free routes: GET /  GET /health  GET /skill.md  GET /.well-known/x402  GET /openapi.json
```

Sanity check the free routes:

```bash
curl -s localhost:4026/health
curl -s localhost:4026/.well-known/x402 | jq '.resources[].resource'
```

## 4. Your first 402

```bash
curl -i -s localhost:4026/check/example.com
```

```http
HTTP/1.1 402 Payment Required
```

```jsonc
{
  "x402Version": 2,
  "error": "PAYMENT-SIGNATURE header is required",
  "resource": { "url": "…", "description": "…", "mimeType": "application/json" },
  "accepts": [
    { "scheme": "exact", "network": "eip155:84532", "amount": "1000",
      "asset": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      "payTo": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402", … },
    { "scheme": "exact", "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "amount": "1000",
      "asset": "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
      "payTo": "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW", … }
  ]
}
```

Read it as a price list. `amount` is in the asset's atomic units: USDC has six
decimals, so `"1000"` is $0.001. Two entries means two ways to pay for the identical
resource — **your client chooses**, the server does not care.

## 5. Get a funded test wallet

For the EVM rail on Base Sepolia:

1. Make a throwaway key: `openssl rand -hex 32` → prefix it with `0x`.
2. Get its address: `npx tsx -e "import {privateKeyToAccount} from 'viem/accounts'; console.log(privateKeyToAccount(process.env.K).address)"`.
3. Fund it with testnet USDC from the [Circle faucet](https://faucet.circle.com) (pick Base
   Sepolia). You need cents, not dollars.

## 6. Pay for a lookup

```bash
PRIVATE_KEY=0xyourTestnetKey npm run client
```

`examples/agent-client.ts` does the whole dance:

```
① Unpaid request → expect a dual-rail 402
   HTTP 402
   accepts: eip155:84532                               1000 atomic units USDC → 0x40252CF…
   accepts: solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1    1000 atomic units USDC → WwwuGbqH…

② Paying from 0xYourWallet …

③ 200 — the artifact:
{
  "domain": "example.com",
  "status": "registered",
  "available": false,
  "registrar": "RESERVED-Internet Assigned Numbers Authority",
  "createdAt": "1995-08-14T04:00:00Z",
  "expiresAt": "2026-08-13T04:00:00Z",
  "nameservers": ["elliott.ns.cloudflare.com", "hera.ns.cloudflare.com"],
  "dnssecSigned": true,
  "source": "rdap",
  "checkedAt": "2026-08-07T12:00:00.000Z"
}

   PAYMENT-RESPONSE: { success: true, transaction: '0x…', network: 'eip155:84532', payer: '0xYourWallet' }
```

What `wrapFetchWithPayment` (from `@x402/fetch`) did: read the `PAYMENT-REQUIRED` header,
picked the `eip155:84532` entry, signed an EIP-3009 `transferWithAuthorization` for exactly
1000 atomic units to `payTo`, base64'd it into `PAYMENT-SIGNATURE`, and replayed the request.
The server verified it through the facilitator, ran the route, and settled only because the
route answered 200. A 4xx or 5xx answer would have settled nothing.

## 7. Reading the artifact

Two fields decide everything:

| `status` | `available` | what it means |
|---|---|---|
| `registered` | `false` | the registry has a record; `registrar`, `expiresAt`, `nameservers` are populated |
| `available` | `true` | the registry returned 404 — likely registrable, though premium/reserved lists may still apply |
| `unknown` | `null` | the RDAP server failed or the TLD has no RDAP; `note` says which. **Not** a synonym for available |

`expiresAt` is the registry's expiry, not the registrar's grace-period end — a domain can
be past `expiresAt` and still not be released.

## 8. Bulk

Fifty single checks cost $0.05. One `POST /bulk` covering the same fifty costs $0.005:

```bash
curl -s -X POST localhost:4026/bulk \
  -H 'content-type: application/json' \
  -H "PAYMENT-SIGNATURE: $PAID" \
  -d '{"domains":["example.com","openai.com","zz-free-9f2a1c.dev"]}' \
  | jq '{count, registered, available, unknown}'
```

Duplicates are removed before lookup, so `count` can be smaller than what you sent.

## 9. Paying on the Solana rail instead

The same 402 already offered it. Register the SVM scheme and the client takes the Solana
entry, builds the SPL transfer and signs it:

```ts
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { ExactSvmScheme } from "@x402/svm/exact/client";

// solanaSigner: a @solana/kit TransactionSigner (a keypair, or a wallet adapter)
const client = new x402Client().register("solana:*", new ExactSvmScheme(solanaSigner));
const pay = wrapFetchWithPayment(fetch, client);
```

The network fee is paid by the facilitator's fee payer (`extra.feePayer`), so the buyer needs
USDC and no SOL. With the default `NETWORK=base-sepolia` the Solana rail is already Devnet.

## 10. Going to mainnet

```bash
# Both rails → mainnet (Solana follows NETWORK)
NETWORK=base
# optional: the default on mainnet is https://facilitator.payai.network (free, no key)
# FACILITATOR_URL=https://your-mainnet-facilitator.example
SOLANA_RPC_URL=https://your-rpc-provider.example

# your own addresses, or you are donating to the suite
PAY_TO_ADDRESS=0xYourMainnetAddress
SOLANA_PAY_TO_ADDRESS=YourSolanaAddress

# so 402 challenges quote absolute public URLs
PUBLIC_BASE_URL=https://domains.yourdomain.com
```

`https://x402.org/facilitator` is a testnet convenience, so with `NETWORK=base` the server
switches to PayAI's mainnet facilitator unless `FACILITATOR_URL` names another one (Coinbase
CDP's, or your own) — it is
the component that verifies signatures and broadcasts settlement, so choose it as
deliberately as you would a payment processor.

Then list the deployment: submit your origin to [x402scan.com](https://x402scan.com), the
x402 Bazaar, and [agentic.market](https://agentic.market). They read
`/.well-known/x402`, which this server already serves.

## Next

- [API reference](api.md) — every field of every response
- [For AI agents](agents.md) — discovery, MCP, listing
- [`examples/curl.md`](https://github.com/nirholas/x402-domains/blob/main/examples/curl.md) — the protocol by hand
