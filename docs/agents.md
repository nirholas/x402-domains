# For AI agents

This service is built to be used by software that was not written with it in mind. An
agent with a wallet needs no signup, no key, and no human in the loop: it discovers the
service, reads the price, pays, and gets the data.

## 1. Discover

Two files describe everything. Both are free and unauthenticated.

**`GET /skill.md`** — the agent-facing contract in Markdown: what the service does, every
endpoint with its price and response schema, how to pay, and the error table. Drop the URL
into a system prompt or a retrieval index and a model can use the service correctly with no
other documentation. This is the [agentres.dev](https://agentres.dev) `skill.md` pattern,
and its format is specified by
[`x402-skill-md`](https://github.com/nirholas/x402-skill-md).

**`GET /.well-known/x402`** — the machine-readable manifest:

```jsonc
{
  "x402Version": 2,
  "name": "x402-domains",
  "rails": [
    { "rail": "evm",    "network": "eip155:84532", "asset": "USDC", "payTo": "0x40252CF…2402" },
    { "rail": "solana", "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "asset": "USDC", "payTo": "WwwuGbqH…T3WwW" }
  ],
  "resources": [
    {
      "resource": "GET /check/:domain",
      "price": "$0.001",
      "accepts": [ { "network": "eip155:84532", … }, { "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", … } ],
      "outputSchema": { "type": "object", "properties": { "…": {} } }
    }
  ]
}
```

An agent can plan against `outputSchema` before spending anything, and budget against
`price`. The server fills in the `rails` and each resource's `accepts` from its live
configuration, so the networks are the ones it really takes (Base Sepolia and Solana Devnet
by default).

**`GET /openapi.json`** — OpenAPI 3.1, if your framework prefers to generate a client.

## 2. Pay

Every paid route answers an unpaid request with 402 and a **dual-rail** `accepts` array:
USDC on Base, USDC on Solana, same price, same artifact. Your agent picks whichever chain
its wallet lives on. Neither rail is preferred by the server.

The challenge comes in the `PAYMENT-REQUIRED` header (base64) and as the JSON body. Any
x402 v2 client handles it: it signs for the rail it has a key for and retries with
`PAYMENT-SIGNATURE`.

**EVM rail:**

```ts
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const client = new x402Client().register("eip155:*", new ExactEvmScheme(privateKeyToAccount(key)));
const pay = wrapFetchWithPayment(fetch, client);

const res = await pay(`${BASE}/check/example.com`);
```

**Solana rail** — register the SVM scheme on the same client; it builds and signs the SPL
transfer:

```ts
import { ExactSvmScheme } from "@x402/svm/exact/client";

client.register("solana:*", new ExactSvmScheme(solanaSigner)); // a @solana/kit signer
```

Verification and settlement happen server-side through the x402 facilitator, on both rails.
`accept.extra.feePayer` is the facilitator's account that pays the SOL network fee, so an
agent holding only USDC can pay.

### Reading the contract before you pay

The 402 carries the route's contract in the Bazaar discovery extension
(`extensions.bazaar`), so an agent can judge whether a call is worth its price and then make
it correctly — without fetching the OpenAPI document first:

- **`info.input`** — how to call the route (`type: "http"`, `method`, example query
  parameters or JSON body); `schema.properties.input` holds the JSON Schema for each query
  parameter or body field.
- **`info.output`** — an example of the 200 body you receive once payment settles;
  `schema.properties.output` holds its JSON Schema.

Both halves are generated from `openapi.json`, so the runtime challenge and the published
spec cannot drift apart. The contract is the same whichever rail you pay on: your wallet
never changes what the endpoint takes or returns.

You can probe a paid route safely: the paywall answers before any validation or existence
check, so an unpaid request with a synthetic id or an empty body still returns the full
challenge rather than a 404 or a 400. Read the price and the contract first, decide, then pay.
A paid request is not charged for a failure either: the payment is verified, the route runs,
and it settles only if the route answered below 400, so an invalid domain (400) or an RDAP
failure (502) costs nothing.

### Protocol version

This service speaks **x402 v2** (`x402Version: 2`): the challenge is in the `PAYMENT-REQUIRED`
header, the payment goes in `PAYMENT-SIGNATURE`, the receipt comes back in
`PAYMENT-RESPONSE`, and networks are CAIP-2 ids (`eip155:84532`,
`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`). A v1 client that sends `X-PAYMENT` gets a 402
telling it to upgrade.

## 3. What you get

The 200 body **is** the purchase. There is no job id, no webhook, nothing to poll:

```json
{
  "domain": "example.com",
  "status": "registered",
  "available": false,
  "registrar": "…",
  "expiresAt": "2026-08-13T04:00:00Z",
  "nameservers": ["…"],
  "dnssecSigned": true,
  "source": "rdap",
  "checkedAt": "2026-08-07T12:00:00.000Z"
}
```

Plus `PAYMENT-RESPONSE`, a base64 receipt naming the rail, network and transaction — keep
it if you need to reconcile spend later.

### Reasoning rules worth encoding

- `status: "unknown"` means the registry did not answer. It is **not** availability. Retry
  or check elsewhere before acting.
- `expiresAt` is registry expiry. A domain past it may still be in a redemption or grace
  period and not actually purchasable.
- Batch. Fifty `GET /check` calls cost $0.05; one `POST /bulk` with the same fifty costs
  $0.005 — a 10× saving for one extra line of code.

## 4. MCP integration

[`examples/mcp-tool.md`](https://github.com/nirholas/x402-domains/blob/main/examples/mcp-tool.md)
is a complete Model Context Protocol server exposing `check_domain` and
`check_domains_bulk`. The wallet lives in the MCP process, so its balance is the agent's
spending cap — fund it with what you are willing to lose and no more.

```json
{
  "mcpServers": {
    "x402-domains": {
      "command": "npx",
      "args": ["tsx", "/path/to/mcp-domains.ts"],
      "env": { "PRIVATE_KEY": "0x…", "X402_DOMAINS_URL": "https://your-host" }
    }
  }
}
```

## 5. Getting listed

Deploy publicly, then submit the origin to the x402 discovery surfaces. Each of them reads
`/.well-known/x402`, which this server already serves at the root of your domain:

| where | what it does | how |
|---|---|---|
| [x402scan.com](https://x402scan.com) | indexes live x402 endpoints and their on-chain settlement volume | submit your origin; it crawls `/.well-known/x402` |
| **x402 Bazaar** | the protocol's own resource directory, queried by agents at runtime | register through the facilitator's `list` API |
| [agentic.market](https://agentic.market) | marketplace of agent-payable services | submit the origin plus your `skill.md` URL |

Before submitting, check that these are all reachable over HTTPS on your public origin, and
that `PUBLIC_BASE_URL` is set so 402 challenges quote absolute public URLs:

```
https://your-host/.well-known/x402
https://your-host/skill.md
https://your-host/openapi.json
```

Questions or a listing problem: **nichxbt@gmail.com**.
