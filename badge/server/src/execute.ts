// A badge order carried out by the server's own wallet: the Jupiter swap is built for the wallet (trade.ts), checked
// against the guard rails (only the expected programs, the wallet the only signer, bounded slippage, price impact and
// value lost), signed, sent and confirmed; the fill is read from the confirmed transaction (orders.ts).
import { PublicKey, VersionedTransaction, type AddressLookupTableAccount } from '@solana/web3.js';
import bs58 from 'bs58';
import { USDC, WSOL, prices } from './markets';
import { tokenInfos } from './token';
import { readFill, type Order } from './orders';
import { RpcError, rpc } from './rpc';
import { TradeRefusal, buildOrderTx, type Built, type Plan } from './trade';
import { COMPUTE_BUDGET, MEMO_PROGRAM } from './tx';
import { createHash } from 'node:crypto';
import type { Quote } from './jupiter';
import type { HotWallet } from './wallet';
import { GuardRefusal, type Guard } from './guard';

export const JUPITER_V6 = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const SYSTEM = '11111111111111111111111111111111';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
/** The only programs a server-signed swap may call at its top level. Jupiter's own CPIs reach the venues. */
export const ALLOWED_PROGRAMS = new Set([COMPUTE_BUDGET.toBase58(), SYSTEM, TOKEN, TOKEN_2022, ATA, MEMO_PROGRAM.toBase58(), JUPITER_V6]);

export class RouteRefusal extends Error {}

export interface Limits {
  maxSlippageBps: number; // the most slippage a swap may allow (memes ask 300, the rest 100)
  maxImpactPct: number; // Jupiter's price impact above this is refused
  maxLossPct: number; // the quote's output worth this much less than its input (by Jupiter's prices) is refused
  maxFeeLamports: number; // priority fee + base fee bound
}

export function limitsFromEnv(env = process.env): Limits {
  const n = (v: string | undefined, d: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  return {
    maxSlippageBps: Math.min(500, n(env.XORR_BADGE_SLIPPAGE_BPS, 300)),
    maxImpactPct: n(env.XORR_BADGE_MAX_IMPACT_PCT, 3),
    maxLossPct: n(env.XORR_BADGE_MAX_LOSS_PCT, 5),
    maxFeeLamports: n(env.XORR_BADGE_MAX_FEE_LAMPORTS, 1_000_000),
  };
}

/** The wallet's associated token accounts for a mint, under both token programs. */
function atas(owner: PublicKey, mint: string): string[] {
  return [TOKEN, TOKEN_2022].map((p) =>
    PublicKey.findProgramAddressSync([owner.toBuffer(), new PublicKey(p).toBuffer(), new PublicKey(mint).toBuffer()], new PublicKey(ATA))[0].toBase58(),
  );
}

/**
 * Refuses a transaction the server's wallet must not sign: a fee payer or signer other than the wallet, a program
 * outside ALLOWED_PROGRAMS, SOL or tokens moved anywhere but the wallet's own accounts, a fee past the bound.
 */
const jupDisc = (name: string) => createHash('sha256').update(`global:${name}`).digest().subarray(0, 8).toString('hex');
const JUP = { route: jupDisc('route'), shared: jupDisc('shared_accounts_route'), v2: jupDisc('route_v2'), sharedV2: jupDisc('shared_accounts_route_v2') };

/**
 * The Jupiter instruction itself, decoded from its bytes (account order from Jupiter's on-chain Anchor IDL): the wallet
 * is the swap's authority, the output lands in the wallet's own account for the planned mint (and the optional
 * destination override is unset), no platform fee, the planned input mint and amount, and the quote's own output
 * and slippage (so the minimum the program enforces is the quoted one).
 */
export function checkJupiterSwap(data: Buffer, acct: (i: number) => string | undefined, wallet: PublicKey, plan: Plan, limits: Limits, quote?: Quote) {
  const head = data.subarray(0, 8).toString('hex');
  let authority, source, dest, destOverride, sourceMint, destMint, feeAccount: string | undefined;
  let inAmount: bigint, quoted: bigint, slip: number, fee: number;
  if (head === JUP.route || head === JUP.shared) {
    if (data.length < 8 + 4 + 19) throw new RouteRefusal('the Jupiter route is malformed');
    const t = data.length - 19; // route_plan is a vec, so the fixed fields sit at the end
    inAmount = data.readBigUInt64LE(t); quoted = data.readBigUInt64LE(t + 8); slip = data.readUInt16LE(t + 16); fee = data[t + 18];
    if (head === JUP.route) { authority = acct(1); source = acct(2); dest = acct(3); destOverride = acct(4); destMint = acct(5); feeAccount = acct(6); }
    else { authority = acct(2); source = acct(3); dest = acct(6); sourceMint = acct(7); destMint = acct(8); feeAccount = acct(9); }
  } else if (head === JUP.v2 || head === JUP.sharedV2) {
    const o = head === JUP.v2 ? 8 : 9;
    if (data.length < o + 22) throw new RouteRefusal('the Jupiter route is malformed');
    inAmount = data.readBigUInt64LE(o); quoted = data.readBigUInt64LE(o + 8); slip = data.readUInt16LE(o + 16); fee = data.readUInt16LE(o + 18);
    if (head === JUP.v2) { authority = acct(0); source = acct(1); dest = acct(2); sourceMint = acct(3); destMint = acct(4); destOverride = acct(7); }
    else { authority = acct(1); source = acct(2); dest = acct(5); sourceMint = acct(6); destMint = acct(7); }
  } else throw new RouteRefusal('the Jupiter instruction is not an exact-in route');
  if (authority !== wallet.toBase58()) throw new RouteRefusal('the Jupiter swap is not authorised by the wallet');
  if (destOverride !== undefined && destOverride !== JUPITER_V6) throw new RouteRefusal(`the swap sends its output to ${destOverride.slice(0, 8)}`);
  if (destMint !== plan.outputMint || !atas(wallet, plan.outputMint).includes(dest ?? '')) throw new RouteRefusal('the swap pays out somewhere other than the wallet');
  if (sourceMint !== undefined ? sourceMint !== plan.inputMint : !atas(wallet, plan.inputMint).includes(source ?? '')) throw new RouteRefusal('the swap sells another token');
  if (fee !== 0 || (feeAccount !== undefined && feeAccount !== JUPITER_V6)) throw new RouteRefusal('the swap carries a platform fee');
  if (inAmount !== plan.amount) throw new RouteRefusal(`the swap spends ${inAmount}, the order ${plan.amount}`);
  if (slip > limits.maxSlippageBps) throw new RouteRefusal(`slippage ${slip} bps is over the bound`);
  if (quote) {
    if (quoted < BigInt(quote.outAmount)) throw new RouteRefusal('the swap quotes less than Jupiter\'s quote');
    if (slip > quote.slippageBps) throw new RouteRefusal(`the swap allows ${slip} bps, the quote ${quote.slippageBps}`);
  }
}

export function checkRoute(tx: VersionedTransaction, tables: AddressLookupTableAccount[], wallet: PublicKey, plan: Plan, limits: Limits, quote?: Quote) {
  const msg = tx.message;
  const keys = msg.getAccountKeys({ addressLookupTableAccounts: tables });
  const signers = msg.staticAccountKeys.slice(0, msg.header.numRequiredSignatures).map((k) => k.toBase58());
  if (signers.length !== 1 || signers[0] !== wallet.toBase58()) throw new RouteRefusal(`the swap wants other signers (${signers.length})`);
  const own = new Set([wallet.toBase58(), ...atas(wallet, WSOL), ...atas(wallet, plan.inputMint), ...atas(wallet, plan.outputMint)]);
  let cuLimit = 200_000, cuPrice = 0n, jupiter = 0;
  for (const ix of msg.compiledInstructions) {
    const program = keys.get(ix.programIdIndex)!.toBase58();
    if (!ALLOWED_PROGRAMS.has(program)) throw new RouteRefusal(`the swap calls an unexpected program ${program.slice(0, 8)}`);
    const data = Buffer.from(ix.data);
    const acct = (i: number) => keys.get(ix.accountKeyIndexes[i])?.toBase58();
    if (program === JUPITER_V6) {
      jupiter++;
      checkJupiterSwap(data, acct, wallet, plan, limits, quote);
    }
    if (program === COMPUTE_BUDGET.toBase58()) {
      if (data[0] === 2 && data.length >= 5) cuLimit = data.readUInt32LE(1);
      if (data[0] === 3 && data.length >= 9) cuPrice = data.readBigUInt64LE(1);
    }
    // System: only transfers into the wallet's own (wrapped SOL) account, never to anyone else.
    if (program === SYSTEM) {
      const kind = data.length >= 4 ? data.readUInt32LE(0) : -1;
      if (kind !== 2 || !own.has(acct(1) ?? '')) throw new RouteRefusal('the swap moves SOL out of the wallet');
    }
    // Token programs at the top level: sync wrapped SOL, or close the wallet's own account back to the wallet.
    if (program === TOKEN || program === TOKEN_2022) {
      if (data[0] === 17) continue; // SyncNative
      if (data[0] === 9 && own.has(acct(0) ?? '') && acct(1) === wallet.toBase58()) continue; // CloseAccount -> wallet
      throw new RouteRefusal('the swap moves tokens out of the wallet');
    }
    if (program === ATA && acct(0) !== wallet.toBase58()) throw new RouteRefusal('the swap pays for someone else\'s account');
  }
  if (jupiter !== 1) throw new RouteRefusal('the swap is not one Jupiter route');
  const fee = 5000n * BigInt(signers.length) + (cuPrice * BigInt(cuLimit)) / 1_000_000n;
  if (fee > BigInt(limits.maxFeeLamports)) throw new RouteRefusal(`the swap's fee ${fee} lamports is over the bound`);
}

/**
 * Refuses a quote with too much slippage allowed, too much price impact, or an output worth too little. `token` is the
 * traded token (its decimals, and its price when Jupiter's price list doesn't carry it).
 */
export async function checkQuote(b: Built, token: { mint: string; decimals: number; priceUsd?: number | null }, limits: Limits) {
  const q = b.quote;
  if (q.inputMint !== b.plan.inputMint || q.outputMint !== b.plan.outputMint || q.inAmount !== b.plan.amount.toString()) {
    throw new RouteRefusal('the quote is not for this trade');
  }
  if (!(q.slippageBps <= limits.maxSlippageBps)) throw new RouteRefusal(`slippage ${q.slippageBps} bps is over the bound`);
  const impact = Math.abs(Number(q.priceImpactPct)) * 100;
  if (Number.isFinite(impact) && impact > limits.maxImpactPct) throw new RouteRefusal(`price impact ${impact.toFixed(1)}% is over ${limits.maxImpactPct}%`);
  // Value in vs value out, by Jupiter's own live prices (a long-tail token's from its token API), when both have one.
  const px = await prices().catch(() => null);
  const live = px?.get(token.mint) ? null : (await tokenInfos([token.mint]).catch(() => null))?.get(token.mint)?.priceUsd;
  const price = (mint: string) => (mint === USDC ? 1 : px?.get(mint)?.usd ?? (mint === token.mint ? live ?? token.priceUsd ?? undefined : undefined));
  const dec = (mint: string) => (mint === USDC ? 6 : mint === WSOL ? 9 : token.decimals);
  const pin = price(q.inputMint), pout = price(q.outputMint);
  if (pin && pout) {
    const vin = (Number(q.inAmount) / 10 ** dec(q.inputMint)) * pin;
    const vout = (Number(q.outAmount) / 10 ** dec(q.outputMint)) * pout;
    if (vin > 0 && vout < vin * (1 - limits.maxLossPct / 100)) {
      throw new RouteRefusal(`the route gives $${vout.toFixed(2)} for $${vin.toFixed(2)}`);
    }
  }
}

/** What a person reads when the server's wallet can't make the trade. */
export function readable(e: unknown, address: string): { err: string; title: string } {
  if (e instanceof GuardRefusal) return { err: e.message, title: e.title };
  if (e instanceof TradeRefusal) {
    if (e.code === 'no-sol') return { err: `Wallet empty: send SOL to ${address}`, title: 'Wallet empty' };
    if (e.code === 'low-funds') return { err: `Wallet low: send USDC or SOL to ${address}`, title: 'Wallet low' };
    if (e.code === 'no-usdc') return { err: `Wallet low: send USDC to ${address}`, title: 'Wallet low' };
    return { err: e.message, title: 'Can\'t trade' };
  }
  if (e instanceof RouteRefusal) return { err: `Refused: ${e.message}`, title: 'Route refused' };
  const m = String((e as Error)?.message ?? e);
  // A failed preflight names the program's error in its logs ("Error Code: ExceededSlippage"): read that, not the hex.
  const code = e instanceof RpcError ? (e.logs ?? []).map((l) => /Error Code: (\w+)/.exec(l)?.[1]).filter(Boolean).at(-1) : undefined;
  if (/0x1771|SlippageToleranceExceeded|slippage/i.test(m + (code ?? ''))) return { err: 'Price moved past the slippage bound. Nothing was taken', title: 'Price moved' };
  if (/insufficient (funds|lamports)|0x1\b/i.test(m)) return { err: `Wallet low: send SOL to ${address}`, title: 'Wallet low' };
  if (/^Jupiter:/.test(m)) return { err: m.slice(0, 100), title: 'No route' };
  if (code) return { err: `Not sent: the swap failed its check (${code}). Nothing was taken`, title: 'Not sent' };
  return { err: `Not sent: ${m.split('\n')[0].slice(0, 90)}`, title: 'Not sent' };
}

export interface ExecuteDeps {
  wallet: HotWallet;
  guard: Guard;
  limits: Limits;
  log: (line: string) => void;
  /** Called once the order is filled (XOR's fill report). */
  onFilled?: (o: Order) => Promise<void> | void;
}

/**
 * Carries out `o` with the server's wallet. Never throws: the order ends filled or failed with a readable error.
 * The guard already holds the order's dollars (reserve); they are spent once the transaction leaves, else released.
 */
export async function execute(o: Order, d: ExecuteDeps): Promise<void> {
  const addr = d.wallet.address;
  o.wallet = addr;
  let sent = false;
  try {
    o.state = 'sending';
    o.step = 'Pricing the route';
    const built = await buildOrderTx({
      market: o.market,
      side: o.side,
      usd: o.usd,
      wallet: addr,
      reference: o.reference,
      memo: o.xorCall ? `xorr xor ${o.side === 'sell' ? 'exit ' : ''}${o.xorCall}` : `XORR badge ${o.badge} ${o.side} ${o.market.sym} #${o.id}`,
      all: o.all,
      priceUsd: o.priceUsd,
      maxSlippageBps: d.limits.maxSlippageBps,
      // A sell of everything: its dollar value, by the token's live price, must fit the caps too.
      check: (p) => {
        if (!o.all) return;
        const px = o.priceUsd;
        if (!px) throw new TradeRefusal(`No live price for ${o.market.sym}: can't check the cap`);
        const usd = (Number(p.amount) / 10 ** o.market.decimals) * px;
        d.guard.resize(o.id, Math.round(usd * 100) / 100);
        o.usd = Math.max(0, Math.round(usd * 100) / 100);
      },
    });
    await checkQuote(built, { mint: o.market.mint, decimals: o.market.decimals, priceUsd: o.priceUsd }, d.limits);
    checkRoute(built.tx, built.tables, d.wallet.publicKey, built.plan, d.limits, built.quote);
    o.inputMint = built.plan.inputMint;
    o.outputMint = built.plan.outputMint;
    o.pay = built.plan.pay;
    o.receive = built.receive;

    o.step = 'Signing';
    d.wallet.sign(built.tx);
    const signature = bs58.encode(built.tx.signatures[0]);
    const raw = Buffer.from(built.tx.serialize()).toString('base64');
    o.step = 'Sending';
    // Preflight simulates it first: a swap that would fail (slippage, funds) never leaves, and costs nothing.
    await rpc<string>('sendTransaction', [raw, { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0 }]);
    sent = true;
    d.guard.spend(o.id);
    o.signature = signature;
    o.state = 'sent';
    o.step = 'Landing on chain';
    const via = built.quote.routePlan.map((r) => r.swapInfo.label || '?').join(' > ');
    d.log(`wallet ${o.id} sent ${o.side} ${o.all ? 'all' : `$${o.usd}`} ${o.market.sym} via ${via}: ${built.plan.pay} -> ${built.receive} sig ${signature}`);

    // Until it lands or its blockhash expires: ask every second, send again every two (the usual way to land on mainnet).
    for (let i = 0; ; i++) {
      await Bun.sleep(1000);
      const st = await rpc<{ value: ({ err: unknown; confirmationStatus?: string; slot: number } | null)[] }>('getSignatureStatuses', [[signature]]).catch(() => null);
      const s = st?.value?.[0];
      if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) {
        o.slot = s.slot;
        if (s.err) {
          o.state = 'failed';
          o.error = 'Swap failed on chain. Only the fee was paid';
          d.log(`wallet ${o.id} failed on chain: ${JSON.stringify(s.err)}`);
          return;
        }
        const filled = (x: Order) => x.state === 'filled';
        for (let j = 0; j < 10 && !filled(o); j++) {
          await readFill(o, signature).catch(() => o);
          if (!filled(o)) await Bun.sleep(500);
        }
        o.state = 'filled'; // confirmed without error (if getTransaction lagged, only the amounts are missing)
        d.log(`wallet ${o.id} filled: got ${o.got ?? '?'} gave ${o.gave ?? '?'} slot ${o.slot}`);
        await d.onFilled?.(o);
        return;
      }
      if (i % 2 === 1) await rpc('sendTransaction', [raw, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]).catch(() => null);
      if (i % 5 === 4) {
        const height = await rpc<number>('getBlockHeight', [{ commitment: 'confirmed' }]).catch(() => 0);
        if (height > built.lastValidBlockHeight) {
          o.state = 'failed';
          o.error = 'It didn\'t land before its blockhash expired. Nothing was taken';
          d.log(`wallet ${o.id} expired unlanded: ${signature}`);
          return;
        }
      }
      if (i > 180) {
        o.state = 'failed';
        o.error = `Not confirmed in 3 minutes: check ${signature.slice(0, 8)} on Solscan`;
        return;
      }
    }
  } catch (e) {
    const r = readable(e, addr);
    o.state = 'failed';
    o.error = r.err;
    o.errTitle = r.title;
    d.log(`wallet ${o.id} refused: ${r.err}`);
    // A failed preflight: the node's own words and the program lines that failed (public data, no key in them).
    if (e instanceof RpcError) {
      const why = (e.logs ?? []).filter((l) => /failed|error|Error|slippage|Slippage|exceed/i.test(l)).slice(-4);
      d.log(`wallet ${o.id} why: ${e.message.slice(0, 200)}${why.length ? ` | ${why.join(' | ').slice(0, 400)}` : ''}`);
    }
  } finally {
    o.step = undefined;
    if (!sent) d.guard.release(o.id);
  }
}
