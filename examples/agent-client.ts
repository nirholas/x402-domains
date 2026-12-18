/**
 * examples/agent-client.ts — the full paid flow, end to end (x402 v2).
 *
 *   PRIVATE_KEY=0x… npm run client
 *
 * `wrapFetchWithPayment` from the official `@x402/fetch` client intercepts the
 * 402, reads the `PAYMENT-REQUIRED` header, picks the EVM requirement out of the
 * dual-rail `accepts` array, signs an EIP-3009 authorisation for the exact
 * amount, and retries with the `PAYMENT-SIGNATURE` header. You just call fetch.
 * The payment settles only if the route answers below 400.
 *
 * The Solana rail is shown further down — same challenge, different signer.
 */
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { privateKeyToAccount } from "viem/accounts";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4026";
const PRIVATE_KEY = process.env.PRIVATE_KEY as `0x${string}` | undefined;

async function showChallenge(): Promise<void> {
  console.log(`\n① Unpaid request → expect a dual-rail 402\n   GET ${BASE_URL}/check/example.com`);
  const res = await fetch(`${BASE_URL}/check/example.com`);
  console.log(`   HTTP ${res.status}`);
  const header = res.headers.get("PAYMENT-REQUIRED");
  if (!header) return;
  for (const a of decodePaymentRequiredHeader(header).accepts) {
    console.log(`   accepts: ${a.network.padEnd(42)} ${a.amount} atomic units USDC → ${a.payTo}`);
  }
}

async function main(): Promise<void> {
  await showChallenge();

  if (!PRIVATE_KEY) {
    console.log(
      "\nSet PRIVATE_KEY to a funded Base Sepolia wallet to complete the purchase." +
        "\nTestnet USDC faucet: https://faucet.circle.com\n",
    );
    return;
  }

  const account = privateKeyToAccount(PRIVATE_KEY);
  // "eip155:*" covers Base and Base Sepolia: the server's 402 says which one.
  const client = new x402Client().register("eip155:*", new ExactEvmScheme(account));
  const pay = wrapFetchWithPayment(fetch, client);

  console.log(`\n② Paying from ${account.address} …`);

  // --- $0.001: one domain -------------------------------------------------
  const one = await pay(`${BASE_URL}/check/example.com`);
  if (!one.ok) throw new Error(`GET /check failed: ${one.status} ${await one.text()}`);
  const domain = await one.json();
  console.log(`\n③ 200 — the artifact:`);
  console.log(JSON.stringify(domain, null, 2));

  const receiptHeader = one.headers.get("PAYMENT-RESPONSE");
  if (receiptHeader) {
    console.log(`\n   PAYMENT-RESPONSE:`, decodePaymentResponseHeader(receiptHeader));
  }

  // --- $0.005: up to 50 domains -------------------------------------------
  const bulk = await pay(`${BASE_URL}/bulk`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ domains: ["example.com", "openai.com", "zz-free-9f2a1c.dev"] }),
  });
  if (!bulk.ok) throw new Error(`POST /bulk failed: ${bulk.status} ${await bulk.text()}`);
  const report = (await bulk.json()) as {
    count: number;
    registered: number;
    available: number;
    unknown: number;
    results?: { domain: string; status: string; expiresAt?: string | null }[];
  };
  console.log(
    `\n④ /bulk 200 — ${report.count} checked: ${report.registered} registered, ` +
      `${report.available} available, ${report.unknown} unknown`,
  );
  for (const r of report.results ?? []) {
    console.log(`   ${String(r.domain).padEnd(24)} ${r.status.padEnd(11)} ${r.expiresAt ?? ""}`);
  }
}

main().catch((err) => {
  console.error("\nfailed:", err instanceof Error ? err.message : err);
  process.exit(1);
});

/* ---------------------------------------------------------------------------
 * Paying on the SOLANA rail instead
 * ---------------------------------------------------------------------------
 * The same 402 carries a Solana entry (Solana Devnet next to Base Sepolia,
 * Solana mainnet next to Base). Register the official SVM scheme next to (or
 * instead of) the EVM one; the client picks whichever rail it has a signer for.
 * The facilitator's fee payer (`extra.feePayer`) covers the SOL network fee, so
 * the buyer spends USDC only and needs no SOL.
 *
 *   import { ExactSvmScheme } from "@x402/svm/exact/client";
 *   import { createKeyPairSignerFromBytes } from "@solana/kit";
 *   import { base58 } from "@scure/base";
 *
 *   const signer = await createKeyPairSignerFromBytes(base58.decode(process.env.SOLANA_PRIVATE_KEY!));
 *   const client = new x402Client().register("solana:*", new ExactSvmScheme(signer));
 *   const pay    = wrapFetchWithPayment(fetch, client);
 *   const data   = await (await pay(`${BASE_URL}/check/example.com`)).json();   // same artifact
 *
 * ---------------------------------------------------------------------------
 * The raw dual-rail 402, for reference
 * ---------------------------------------------------------------------------
 *   $ curl -s http://localhost:4026/check/example.com | jq '.accepts[] | {network, payTo, amount}'
 *   { "network": "eip155:84532", "payTo": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402", "amount": "1000" }
 *   { "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "payTo": "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW", "amount": "1000" }
 */
