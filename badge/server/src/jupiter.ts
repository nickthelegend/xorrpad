// Jupiter Swap API (v1): a quote, then the swap's instructions for one wallet.
import { JUP_BASE, jupHeaders } from './markets';

export interface Quote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct: string;
  slippageBps: number;
  routePlan: { swapInfo: { label?: string } }[];
  [k: string]: unknown;
}

export interface JupIx {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string; // base64
}

export interface SwapIxs {
  computeBudgetInstructions: JupIx[];
  setupInstructions: JupIx[];
  swapInstruction: JupIx;
  cleanupInstruction: JupIx | null;
  otherInstructions: JupIx[];
  addressLookupTableAddresses: string[];
}

export class JupiterError extends Error {}

async function jfetch(path: string, init?: RequestInit) {
  let last = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${JUP_BASE}${path}`, {
      ...init,
      headers: { ...(init?.headers || {}), ...jupHeaders() },
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (res.ok) return JSON.parse(text);
    last = `${res.status} ${text.slice(0, 160)}`;
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
  }
  let reason = last;
  try {
    const j = JSON.parse(last.slice(last.indexOf(' ') + 1));
    reason = j.error || j.message || last;
  } catch {}
  throw new JupiterError(`Jupiter: ${reason}`);
}

export async function quote(inputMint: string, outputMint: string, amount: bigint, slippageBps = 100): Promise<Quote> {
  if (amount <= 0n) throw new JupiterError('Jupiter: amount must be above zero');
  const q = new URLSearchParams({
    inputMint,
    outputMint,
    amount: amount.toString(),
    slippageBps: String(slippageBps),
    restrictIntermediateTokens: 'true',
  });
  return jfetch(`/swap/v1/quote?${q}`);
}

export async function swapInstructions(q: Quote, userPublicKey: string): Promise<SwapIxs> {
  return jfetch('/swap/v1/swap-instructions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      quoteResponse: q,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 200_000, priorityLevel: 'high' } },
    }),
  });
}
