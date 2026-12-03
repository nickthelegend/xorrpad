// MIT · Copyright (c) 2026 Nivesh Gajengi
//! XORR agent grant.
//!
//! The owner signs one grant: an agent key, a list of markets, an expiry and, for each stable
//! budget, a per-trade and a total spend cap. The budget sits in a vault owned by a PDA. The agent
//! can only move it by asking this program to forward one swap to an allowlisted venue
//! (Meteora DLMM `swap2` or the PREDICT pm-AMM `swap`). The program checks the market, that every
//! user token account in the swap belongs to the vault, and, after the swap, how much of each
//! budget actually left the vault. Over the per-trade cap, over the total, past the expiry, or on
//! any other market, the whole transaction fails on chain. The agent never holds the funds and has
//! no instruction that withdraws them; only the owner can revoke and sweep the vault.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, CloseAccount, Token, TokenAccount, Transfer};

declare_id!("84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ");

pub const MAX_MARKETS: usize = 8;
pub const MAX_BUDGETS: usize = 2;

const DLMM: Pubkey = pubkey!("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");
const PM_AMM: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/// PREDICT's protocol DAO: half of every pm-AMM swap fee goes to its USDC account.
const PM_AMM_DAO: Pubkey = pubkey!("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
const TOKEN: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

/// The one instruction of each venue the agent may forward, and where its accounts sit.
struct Venue {
    program: Pubkey,
    discriminator: [u8; 8],
    market: usize,
    signer: usize,
    /// User token accounts: each must be owned by the vault.
    owned: &'static [usize],
    /// An optional fee-recipient slot that must stay empty (the venue's own id means None).
    empty: Option<usize>,
    /// A fee-recipient slot that must be the protocol DAO's account for the mint in the second slot.
    dao: Option<(usize, usize)>,
    min_accounts: usize,
}

const VENUES: [Venue; 2] = [
    // Meteora DLMM swap2: lb_pair, bitmap ext, reserve x, reserve y, user in, user out, mint x,
    // mint y, oracle, host fee in, user, token x program, token y program, memo, event authority,
    // program, then bin arrays.
    Venue {
        program: DLMM,
        discriminator: [65, 75, 63, 76, 235, 91, 91, 136],
        market: 0,
        signer: 10,
        owned: &[4, 5],
        empty: Some(9),
        dao: None,
        min_accounts: 16,
    },
    // pm-AMM swap: signer, market, collateral mint, yes mint, no mint, vault, user collateral,
    // user yes, user no, dao usdc, creator usdc, token program.
    Venue {
        program: PM_AMM,
        discriminator: [248, 198, 158, 145, 225, 117, 135, 200],
        market: 1,
        signer: 0,
        owned: &[6, 7, 8],
        empty: None,
        // The creator's fee account is checked by pm-AMM itself (owner == market authority).
        dao: Some((9, 2)),
        min_accounts: 12,
    },
];

#[program]
pub mod xorr_grant {
    use super::*;

    /// The owner opens the grant. Budgets are funded with `fund` in the same transaction.
    pub fn open_grant(
        ctx: Context<OpenGrant>,
        expires_at: i64,
        markets: Vec<Pubkey>,
        budgets: Vec<BudgetArgs>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, GrantError::ExpiryInPast);
        require!(!markets.is_empty() && markets.len() <= MAX_MARKETS, GrantError::BadMarkets);
        require!(!budgets.is_empty() && budgets.len() <= MAX_BUDGETS, GrantError::BadBudgets);
        for (i, m) in markets.iter().enumerate() {
            require!(!markets[..i].contains(m), GrantError::BadMarkets);
        }
        let grant_key = ctx.accounts.grant.key();
        let (vault, vault_bump) =
            Pubkey::find_program_address(&[b"vault", grant_key.as_ref()], ctx.program_id);
        let mut rows = Vec::with_capacity(budgets.len());
        for (i, b) in budgets.iter().enumerate() {
            require!(
                b.per_trade > 0 && b.total >= b.per_trade,
                GrantError::BadBudgets
            );
            require!(
                !budgets[..i].iter().any(|o| o.mint == b.mint),
                GrantError::BadBudgets
            );
            rows.push(Budget {
                mint: b.mint,
                vault: get_associated_token_address(&vault, &b.mint),
                per_trade: b.per_trade,
                total: b.total,
                spent: 0,
            });
        }
        let g = &mut ctx.accounts.grant;
        g.owner = ctx.accounts.owner.key();
        g.agent = ctx.accounts.agent.key();
        g.bump = ctx.bumps.grant;
        g.vault_bump = vault_bump;
        g.created_at = now;
        g.expires_at = expires_at;
        g.trades = 0;
        g.markets = markets;
        g.budgets = rows;
        emit!(GrantOpened {
            grant: grant_key,
            owner: g.owner,
            agent: g.agent,
            expires_at,
        });
        Ok(())
    }

    /// The owner adds stable to one budget's vault account (the vault PDA's associated account).
    pub fn fund(ctx: Context<Fund>, amount: u64) -> Result<()> {
        let g = &ctx.accounts.grant;
        let to = ctx.accounts.vault_token.key();
        require!(
            g.budgets.iter().any(|b| b.vault == to),
            GrantError::NonCanonicalBudgetAccount
        );
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.from.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            amount,
        )
    }

    /// The agent forwards one venue swap. Remaining accounts are the venue instruction's accounts in
    /// order; then one budget vault account per budget, in grant order.
    pub fn execute<'info>(
        ctx: Context<'_, '_, 'info, 'info, Execute<'info>>,
        venue: u8,
        data: Vec<u8>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let grant_key = ctx.accounts.grant.key();
        let g = &ctx.accounts.grant;
        require!(now < g.expires_at, GrantError::GrantExpired);
        let spec = VENUES.get(venue as usize).ok_or(GrantError::VenueNotAllowed)?;
        require_keys_eq!(
            ctx.accounts.venue_program.key(),
            spec.program,
            GrantError::VenueNotAllowed
        );
        require!(
            data.len() >= 8 && data[..8] == spec.discriminator,
            GrantError::InstructionNotAllowed
        );
        let budget_count = g.budgets.len();
        let all = ctx.remaining_accounts;
        require!(
            all.len() >= spec.min_accounts + budget_count,
            GrantError::MissingAccounts
        );
        let (venue_accounts, budget_accounts) = all.split_at(all.len() - budget_count);
        let vault = ctx.accounts.vault.key();

        require!(
            g.markets.contains(venue_accounts[spec.market].key),
            GrantError::MarketNotAllowed
        );
        require_keys_eq!(*venue_accounts[spec.signer].key, vault, GrantError::SignerMismatch);
        if let Some(i) = spec.empty {
            require_keys_eq!(*venue_accounts[i].key, spec.program, GrantError::FeeAccountNotAllowed);
        }
        if let Some((slot, mint)) = spec.dao {
            require_keys_eq!(
                *venue_accounts[slot].key,
                get_associated_token_address(&PM_AMM_DAO, venue_accounts[mint].key),
                GrantError::FeeAccountNotAllowed
            );
        }
        for &i in spec.owned {
            let (mint, owner) = token_fields(&venue_accounts[i])?;
            require_keys_eq!(owner, vault, GrantError::ForeignTokenAccount);
            // A budget mint may only move through that budget's canonical vault account, so every
            // unit of it that leaves is measured below.
            if let Some(b) = g.budgets.iter().find(|b| b.mint == mint) {
                require_keys_eq!(*venue_accounts[i].key, b.vault, GrantError::NonCanonicalBudgetAccount);
            }
        }
        let mut before = Vec::with_capacity(budget_count);
        for (b, info) in g.budgets.iter().zip(budget_accounts) {
            require_keys_eq!(*info.key, b.vault, GrantError::NonCanonicalBudgetAccount);
            before.push(token_amount(info)?);
        }

        let metas = venue_accounts
            .iter()
            .map(|a| {
                let signer = *a.key == vault;
                if a.is_writable {
                    AccountMeta::new(*a.key, signer)
                } else {
                    AccountMeta::new_readonly(*a.key, signer)
                }
            })
            .collect::<Vec<_>>();
        let mut infos = venue_accounts.to_vec();
        infos.push(ctx.accounts.venue_program.to_account_info());
        let seeds: &[&[u8]] = &[b"vault", grant_key.as_ref(), &[g.vault_bump]];
        invoke_signed(
            &Instruction {
                program_id: spec.program,
                accounts: metas,
                data,
            },
            &infos,
            &[seeds],
        )?;

        let g = &mut ctx.accounts.grant;
        let market = *venue_accounts[spec.market].key;
        let mut outflows = [0u64; MAX_BUDGETS];
        for (i, info) in budget_accounts.iter().enumerate() {
            let after = token_amount(info)?;
            let out = before[i].saturating_sub(after);
            let b = &mut g.budgets[i];
            require!(out <= b.per_trade, GrantError::PerTradeCapExceeded);
            let spent = b.spent.checked_add(out).ok_or(GrantError::TotalCapExceeded)?;
            require!(spent <= b.total, GrantError::TotalCapExceeded);
            b.spent = spent;
            outflows[i] = out;
        }
        let info = g.to_account_info();
        if info.data_len() == DAILY_SPACE {
            let mut data = info.try_borrow_mut_data()?;
            let mut policy = Daily::read(&data)?;
            if policy.day != now / 86400 { policy.day = now / 86400; policy.spent = 0; }
            policy.spent = policy.spent.checked_add(outflows[0]).ok_or(GrantError::DailyCapExceeded)?;
            require!(policy.spent <= policy.cap, GrantError::DailyCapExceeded);
            policy.write(&mut data)?;
        }
        g.trades = g.trades.saturating_add(1);
        emit!(GrantTrade {
            grant: grant_key,
            venue,
            market,
            outflows,
            trades: g.trades,
        });
        Ok(())
    }

    /// Change a single stable budget without resetting its lifetime or UTC-day usage.
    pub fn set_limits(ctx: Context<SetLimits>, per_trade: u64, daily: u64, expires_at: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, GrantError::ExpiryInPast);
        let grant = &mut ctx.accounts.grant;
        require!(grant.budgets.len() == 1, GrantError::BadBudgets);
        let budget = &mut grant.budgets[0];
        require!(per_trade > 0 && daily >= per_trade && per_trade <= budget.total, GrantError::BadBudgets);
        require!(budget.mint == pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v") ||
                 budget.mint == pubkey!("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"), GrantError::BadBudgets);
        budget.per_trade = per_trade;
        let prior = budget.spent;
        grant.expires_at = expires_at;
        let info = grant.to_account_info();
        let mut data = info.try_borrow_mut_data()?;
        let mut policy = Daily::read(&data)?;
        if policy.cap == 0 { policy.spent = prior; policy.day = now / 86400; }
        policy.cap = daily;
        policy.write(&mut data)
    }

    /// The owner ends the grant: every vault token account passed (vault, owner destination pairs)
    /// is emptied to the owner and closed, then the grant closes. Works before or after expiry.
    pub fn revoke<'info>(ctx: Context<'_, '_, 'info, 'info, Revoke<'info>>) -> Result<()> {
        let grant_key = ctx.accounts.grant.key();
        let bump = ctx.accounts.grant.vault_bump;
        let seeds: &[&[u8]] = &[b"vault", grant_key.as_ref(), &[bump]];
        let pairs = ctx.remaining_accounts;
        require!(pairs.len() % 2 == 0, GrantError::MissingAccounts);
        let vault = ctx.accounts.vault.key();
        for budget in ctx.accounts.grant.budgets.iter() {
            require!(
                pairs.chunks(2).any(|p| *p[0].key == budget.vault),
                GrantError::MissingAccounts
            );
        }
        for pair in pairs.chunks(2) {
            let (_, owner) = token_fields(&pair[0])?;
            require_keys_eq!(owner, vault, GrantError::ForeignTokenAccount);
            let (_, dest_owner) = token_fields(&pair[1])?;
            require_keys_eq!(dest_owner, ctx.accounts.owner.key(), GrantError::ForeignTokenAccount);
            let amount = token_amount(&pair[0])?;
            let program = ctx.accounts.token_program.to_account_info();
            if amount > 0 {
                token::transfer(
                    CpiContext::new_with_signer(
                        program.clone(),
                        Transfer {
                            from: pair[0].clone(),
                            to: pair[1].clone(),
                            authority: ctx.accounts.vault.to_account_info(),
                        },
                        &[seeds],
                    ),
                    amount,
                )?;
            }
            token::close_account(CpiContext::new_with_signer(
                program,
                CloseAccount {
                    account: pair[0].clone(),
                    destination: ctx.accounts.owner.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[seeds],
            ))?;
        }
        emit!(GrantRevoked { grant: grant_key });
        Ok(())
    }
}

fn token_fields(info: &AccountInfo) -> Result<(Pubkey, Pubkey)> {
    require!(
        *info.owner == TOKEN || *info.owner == TOKEN_2022,
        GrantError::ForeignTokenAccount
    );
    let data = info.try_borrow_data()?;
    require!(data.len() >= 165, GrantError::ForeignTokenAccount);
    let mint = Pubkey::try_from(&data[0..32]).unwrap();
    let owner = Pubkey::try_from(&data[32..64]).unwrap();
    Ok((mint, owner))
}

fn token_amount(info: &AccountInfo) -> Result<u64> {
    token_fields(info)?;
    let data = info.try_borrow_data()?;
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct BudgetArgs {
    pub mint: Pubkey,
    pub per_trade: u64,
    pub total: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct Budget {
    pub mint: Pubkey,
    /// The vault PDA's associated token account for `mint`.
    pub vault: Pubkey,
    pub per_trade: u64,
    pub total: u64,
    pub spent: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Grant {
    pub owner: Pubkey,
    pub agent: Pubkey,
    pub bump: u8,
    pub vault_bump: u8,
    pub created_at: i64,
    pub expires_at: i64,
    pub trades: u32,
    #[max_len(8)]
    pub markets: Vec<Pubkey>,
    #[max_len(2)]
    pub budgets: Vec<Budget>,
}

#[derive(Accounts)]
pub struct OpenGrant<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: only its key is stored; the agent signs its own trades later.
    pub agent: UncheckedAccount<'info>,
    #[account(init, payer = owner, space = 8 + Grant::INIT_SPACE,
        seeds = [b"grant", owner.key().as_ref(), agent.key().as_ref()], bump)]
    pub grant: Account<'info, Grant>,
    pub system_program: Program<'info, System>,
}

// Leave the legacy Anchor account layout intact. The owner opts into the fixed trailer
// by signing set_limits, which allocates it after the maximum legacy account size.
const DAILY_OFFSET: usize = 8 + Grant::INIT_SPACE;
const DAILY_SPACE: usize = DAILY_OFFSET + 24;
#[derive(AnchorSerialize, AnchorDeserialize)]
struct Daily { cap: u64, spent: u64, day: i64 }
impl Daily {
    fn read(data: &[u8]) -> Result<Self> { Ok(Self::try_from_slice(&data[DAILY_OFFSET..])?) }
    fn write(&self, data: &mut [u8]) -> Result<()> { Ok(self.serialize(&mut &mut data[DAILY_OFFSET..])?) }
}

#[derive(Accounts)]
pub struct SetLimits<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, realloc = DAILY_SPACE, realloc::payer = owner, realloc::zero = true)]
    pub grant: Account<'info, Grant>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Fund<'info> {
    pub owner: Signer<'info>,
    #[account(has_one = owner)]
    pub grant: Account<'info, Grant>,
    #[account(mut, token::authority = owner)]
    pub from: Account<'info, TokenAccount>,
    #[account(mut)]
    pub vault_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Execute<'info> {
    pub agent: Signer<'info>,
    #[account(mut, has_one = agent)]
    pub grant: Account<'info, Grant>,
    /// CHECK: the vault PDA; it signs the forwarded swap and owns every budget account.
    #[account(mut, seeds = [b"vault", grant.key().as_ref()], bump = grant.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: compared against the venue allowlist in the handler.
    pub venue_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Revoke<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, has_one = owner, close = owner)]
    pub grant: Account<'info, Grant>,
    /// CHECK: the vault PDA; signs the sweep.
    #[account(mut, seeds = [b"vault", grant.key().as_ref()], bump = grant.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[event]
pub struct GrantOpened {
    pub grant: Pubkey,
    pub owner: Pubkey,
    pub agent: Pubkey,
    pub expires_at: i64,
}

#[event]
pub struct GrantTrade {
    pub grant: Pubkey,
    pub venue: u8,
    pub market: Pubkey,
    pub outflows: [u64; 2],
    pub trades: u32,
}

#[event]
pub struct GrantRevoked {
    pub grant: Pubkey,
}

#[error_code]
pub enum GrantError {
    #[msg("expiry must be in the future")]
    ExpiryInPast,
    #[msg("1 to 8 distinct markets")]
    BadMarkets,
    #[msg("1 or 2 budgets, distinct mints, per-trade > 0 and total >= per-trade")]
    BadBudgets,
    #[msg("grant expired")]
    GrantExpired,
    #[msg("venue not allowed")]
    VenueNotAllowed,
    #[msg("only the venue's swap instruction may be forwarded")]
    InstructionNotAllowed,
    #[msg("missing venue or budget accounts")]
    MissingAccounts,
    #[msg("market not in the grant")]
    MarketNotAllowed,
    #[msg("the vault must be the swap's signer")]
    SignerMismatch,
    #[msg("fee accounts must be the venue's own")]
    FeeAccountNotAllowed,
    #[msg("token account is not owned by the vault")]
    ForeignTokenAccount,
    #[msg("budget mint must move through the grant's vault account")]
    NonCanonicalBudgetAccount,
    #[msg("per-trade cap exceeded")]
    PerTradeCapExceeded,
    #[msg("total cap exceeded")]
    TotalCapExceeded,
    #[msg("daily cap exceeded")]
    DailyCapExceeded,
}
