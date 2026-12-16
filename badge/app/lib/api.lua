-- XORR's server, reached through the badge server's `http` (it signs who is calling).
local M = {}

M.BASE = "https://xorr-badge.201-18-198-162.sslip.io"

-- Short, screen-sized words for what went wrong: a title and one line.
local REASONS = {
  ["offline"] = {"Offline", "Turn on Wi-Fi"},
  ["not linked"] = {"Badge not claimed", "Claim it on the site"},
  ["denied"] = {"Not allowed yet", "Open XORR from the store"},
  ["busy"] = {"Busy", "Try again"},
  ["too fast"] = {"Slow down", "Try in a minute"},
  ["timeout"] = {"No answer", "Try again"},
  ["unreachable"] = {"Server down", "Try again soon"},
  ["host not allowed"] = {"Not allowed yet", "Update XORR"},
}

function M.reason(err)
  local r = REASONS[err]
  if r then return r[1], r[2] end
  return "Something broke", tostring(err):sub(1, 28)
end

-- cb(true, table) or cb(false, title, line)
local function done(cb)
  return function(ok, res)
    if not ok then return cb(false, M.reason(res)) end
    local body = json.decode(res.body or "")
    if res.status ~= 200 then
      local msg = body and (body.err or body.error) or ("HTTP " .. tostring(res.status))
      -- The server names its refusals ("Over the cap", "Not your wallet"); anything else is "Server said no".
      local title = type(body) == "table" and type(body.t) == "string" and body.t or "Server said no"
      return cb(false, title, tostring(msg):sub(1, 38))
    end
    if type(body) ~= "table" then return cb(false, "Bad answer", "Try again") end
    cb(true, body)
  end
end

function M.markets(cb) http.get(M.BASE .. "/b/markets", done(cb)) end
-- Who signs this badge's trades: XORR's server wallet (its address, the caps, whether this badge owns it) or Solana Pay.
function M.me(cb) http.get(M.BASE .. "/b/me", done(cb)) end
function M.order(sym, side, usd, cb)
  http.post(M.BASE .. "/b/order", {m = sym, side = side, usd = usd}, done(cb))
end
function M.status(id, cb) http.get(M.BASE .. "/b/order/" .. id, done(cb)) end
function M.wallet(addr, cb) http.get(M.BASE .. "/b/wallet/" .. addr, done(cb)) end
function M.chart(sym, cb) http.get(M.BASE .. "/b/chart/" .. sym, done(cb)) end
-- XOR, the agent: its live view (call, tape, flow, position), and an order for its open call.
function M.xor(cb) http.get(M.BASE .. "/b/xor", done(cb)) end
function M.xorder(call_id, usd, cb)
  http.post(M.BASE .. "/b/order", {market = "xor", callId = call_id, side = "buy", usd = usd}, done(cb))
end
-- Any token by mint: a trending one, the xorrpad's handoff, a wallet holding, or closing XOR's position
-- (t.xor = its call id, side sell, all). usd 0 with side sell means all of it.
function M.order_tok(t, cb)
  local body = {mint = t.mint, side = t.side, usd = t.usd, all = t.usd == 0 and t.side == "sell" or nil, handoff = t.handoff}
  if t.xor then body.market = "xor"; body.callId = t.xor end
  http.post(M.BASE .. "/b/order", body, done(cb))
end
-- CoinGecko's trending Solana pools, the strategy book, a backtest on real candles, and the xorrpad's handoff.
function M.trending(cb) http.get(M.BASE .. "/b/trending", done(cb)) end
-- The xorrpad's CoinGecko strategy calls (the badge server holds the brain's token).
function M.calls(cb) http.get(M.BASE .. "/b/calls", done(cb)) end
function M.strategies(cb) http.get(M.BASE .. "/b/strategies", done(cb)) end
function M.backtest(sym, name, days, cb)
  http.post(M.BASE .. "/b/backtest", {s = sym, n = name, d = days}, done(cb))
end
function M.handoff_done(id, cb) http.post(M.BASE .. "/b/handoff/" .. id .. "/done", {}, done(cb or function() end)) end

return M
