-- XORR on the Breakpoint badge: tokenized stocks, SOL and memecoins on Solana mainnet. Pick a
-- market, look at its day, buy or sell a dollar amount, and press SELECT: the XORR server's built-in
-- wallet signs and sends a real Jupiter swap, and the badge shows "Sending…" then the fill, lights up,
-- and checks the signature with its own RPC. It also keeps price alerts (on the LEDs), the wallet's
-- holdings and your trades with their receipts. The first tab is XOR, the agent: it reads CoinGecko's
-- live trades, makes one small call at a time, and SELECT takes it the same way.
-- Also: CoinGecko's trending long tail (any token, by mint), the strategy book with backtests on real candles,
-- XOR's graded record, closing XOR's position, alerts that buy on their own, calls passed to nearby
-- badges over the mesh, and trades sent from the xorrpad by voice (the badge has no microphone).
-- The badge itself never holds a key (Solana OS gives apps no signing, on purpose): the XORR server's wallet
-- signs, for the owner's badge only and inside its caps. A server set to Solana Pay shows a QR instead, and
-- the player's phone wallet signs.
local api = require("lib.api")

-- XORR colours (dark): black ground, one lavender accent, green and red only for numbers and sides.
local C = {
  bg = 0x0A0A0C, panel = 0x1A1822, lav = 0xAB9FF2, ink = 0x160F33,
  text = 0xFFFFFF, dim = 0x8A8798, green = 0x3DDC97, red = 0xFF5C7A,
  gfill = 0x14271F, rfill = 0x2A141B,
}
-- The XORR mark and wordmark (tools/render_mark.py from the brand's XorrMark), opaque on C.bg.
local ART = {}
local function art(name)
  if not ART[name] then ART[name] = ui.load("art/" .. name .. ".png") end
  return ART[name]
end

local TABS = {
  {key = "xor", name = "XOR"},
  {key = "calls", name = "Calls"},
  {key = "trend", name = "Trending"},
  {key = "stock", name = "Stocks"},
  {key = "crypto", name = "Crypto"},
  {key = "meme", name = "Memes"},
  {key = "strat", name = "Strategies"},
  {key = "wallet", name = "Wallet"},
  {key = "trades", name = "Trades"},
}
local MAX_USD = 100                 -- any whole dollar from 1 to this (the server wallet's per-trade cap); 0 on a sell means all
local MAX_TRADES, MAX_ALERTS = 50, 6
local BT_SYMS, BT_DAYS = {"SOL", "BTC", "ETH", "JUP", "TSLAx", "NVDAx", "SPY"}, {7, 30, 90}

local S = {
  screen = nil,
  tab = 1,                      -- set from the remembered tab's key below (by key, so new tabs don't shift it)
  pick = {},                    -- selected row per tab
  markets = nil,                -- from the server: {s, n, k, p, c}
  side = storage.get("side") or "buy",
  usd = storage.get("usd") or 5, -- the ticket's dollar amount
  wallet = storage.get("wallet"),
  trades = storage.get("trades") or {},
  alerts = storage.get("alerts") or {}, -- {s, above, px}
  wal = nil,                    -- last wallet answer {t, r}
  order = nil,
  timers = {},
  breathe = nil,
  gen = 0,                      -- bumps on every screen change, so late answers don't touch old objects
  xd = nil,                     -- XOR's last view {state, note, call, tapeSym, tape, flow, pos, src}
  xerr = nil,                   -- why XOR can't be read right now
  xbusy = false,
  xc = nil,                     -- the XOR call being taken {id, sym, px, usd}
  tok = nil,                    -- a token outside the listed markets, by mint {s, p, mint, xor, handoff}
  trend = nil,                  -- CoinGecko's trending pools {src, r = {s, n, m, p, c, v, l}}
  calls = nil,                  -- the xorrpad's strategy calls {src, r = {a, d, s, w, why, p, c, age, exp}}
  strats = nil,                 -- the strategy book {r = {n, a}}
  bt = {sym = 1, days = 2},     -- the backtest being set up (indexes into BT_SYMS, BT_DAYS)
  hseen = storage.get("hseen"), -- the last xorrpad handoff shown, so it shows once
  shared = nil,                 -- a call another badge passed over the mesh {from, id, sym, usd}
  me = nil,                     -- who signs, from the server {b, mode, own, w, cap, day, left}
}

-- XORR's server wallet signs this badge's trades (else a phone wallet scans a Solana Pay QR).
local function server_wallet() return S.me ~= nil and S.me.mode == "wallet" end
-- The wallet the Wallet tab shows: the server's, or the phone wallet that last paid a QR.
local function wallet_addr()
  if server_wallet() and type(S.me.w) == "string" then return S.me.w end
  return S.wallet
end

do
  local k = storage.get("tabk")
  for i, t in ipairs(TABS) do if t.key == k then S.tab = i end end
end

---------------------------------------------------------------- helpers

local function stop_timers()
  for _, id in ipairs(S.timers) do timer.cancel(id) end
  S.timers = {}
  S.breathe = nil
end

local function every(ms, fn) S.timers[#S.timers + 1] = timer.every(ms, fn) end

local function fresh(screen)
  stop_timers()
  ui.clear()
  ui.bg(C.bg)
  S.screen = screen
  S.refresh_market = nil
  S.gen = S.gen + 1
end

local function label(x, y, text, size, color, w, align)
  return ui.label(x, y, text, {size = size or 14, color = color or C.text, w = w, align = align or (w and "left" or nil)})
end

local function pill(x, y, w, h, text, on, fill)
  ui.rect(x, y, w, h, {color = on and (fill or C.lav) or C.panel, radius = h // 2})
  return label(x, y + (h - 20) // 2 + 2, text, 14, on and C.ink or C.dim, w, "center")
end

local function header()
  ui.image(10, 4, art("wordmark"))
end

local function isnum(v) return type(v) == "number" end

local function change_text(c)
  if not isnum(c) then return "", C.dim end
  local up = c >= 0
  return string.format("%s%.2f%%", up and "+" or "", c), up and C.green or C.red
end

local function short(addr) return addr:sub(1, 4) .. ".." .. addr:sub(-4) end

local function market_by_sym(sym)
  for _, m in ipairs(S.markets or {}) do if m.s == sym then return m end end
end

local function tab_markets()
  local key, out = TABS[S.tab].key, {}
  for _, m in ipairs(S.markets or {}) do
    if m.k == key then out[#out + 1] = m end
  end
  return out
end

-- Prices as the server sends them ("346.71", "0.00001894"): a number for comparing.
local function price(m) return m and tonumber(m.p) or nil end

local function fmt_price(v)
  if v >= 1000 then return string.format("%.0f", v)
  elseif v >= 1 then return string.format("%.2f", v)
  elseif v >= 0.01 then return string.format("%.4f", v)
  end
  return string.format("%.8f", v)
end

local function ago(t)
  local now = sys.time()
  if not (now and isnum(t)) then return "" end
  local d = math.max(0, now - t)
  if d < 60 then return "now" elseif d < 3600 then return (d // 60) .. "m"
  elseif d < 86400 then return (d // 3600) .. "h" end
  return (d // 86400) .. "d"
end

---------------------------------------------------------------- LEDs

local function leds_off() if led then led.off() end end

-- The top six LEDs show the day's move: one per half percent, green up, red down.
local function leds_move(c)
  if not led then return end
  led.off()
  if not isnum(c) then return end
  local n = math.max(1, math.min(6, math.floor(math.abs(c) / 0.5 + 0.5)))
  for i = 1, n do
    if c >= 0 then led.set(i, 0, 70, 35) else led.set(i, 80, 10, 25) end
  end
end

-- A short lavender and green flash that runs on its own, whatever the screen.
local function leds_flash()
  if not led then return end
  local step = 0
  local id
  id = timer.every(120, function()
    step = step + 1
    if step > 16 then timer.cancel(id); led.off(); return end
    if step % 2 == 1 then led.fill(0xAB // 2, 0x9F // 2, 0xF2 // 2) else led.fill(0, 160, 80) end
  end)
end

---------------------------------------------------------------- screens declared ahead

local show_home, draw_home, show_market, show_ticket, show_alert, show_scan, show_filled, receipt, message
local show_record, show_handoff, show_bt, run_bt, show_bt_result, place, check_handoff
local show_sending, show_fund, load_me

-- A short message screen: the mark, a title, one line, and what SELECT does.
message = function(title, line, on_select, select_text)
  fresh("message")
  leds_off()
  local retry = on_select and on_select ~= show_home
  local word = select_text or (retry and "Retry" or "Back")
  ui.image(128, 14, art("mark-64"))
  label(0, 86, title, 20, C.text, ui.W, "center")
  label(0, 114, line or "", 14, C.dim, ui.W, "center")
  pill(100, 150, 120, 36, word, true)
  ui.hint("SELECT " .. word:lower() .. "   CANCEL home")
  S.on_select = on_select or show_home
end

---------------------------------------------------------------- prices and alerts

local function load_markets(cb)
  api.markets(function(ok, body, line)
    if not ok then return cb(false, body, line) end
    S.markets = body.m
    cb(true)
  end)
end

-- Who signs (once a launch): the server wallet's address and caps; the ticket's top amount follows its per-trade cap.
load_me = function(cb)
  api.me(function(ok, body)
    if ok and type(body) == "table" then
      S.me = body
      if body.mode == "wallet" and isnum(body.cap) and body.cap >= 1 then MAX_USD = math.min(100, math.floor(body.cap)) end
    end
    if cb then cb(ok) end
  end)
end

local function save_alerts() storage.set("alerts", S.alerts) end

local function alert_for(sym)
  for i, a in ipairs(S.alerts) do if a.s == sym then return a, i end end
end

-- After every price refresh: any alert whose price was crossed fires once and is removed.
local function check_alerts()
  local fired = nil
  for i = #S.alerts, 1, -1 do
    local a = S.alerts[i]
    local now = price(market_by_sym(a.s))
    local target = tonumber(a.px)
    if now and target and ((a.above and now >= target) or (not a.above and now <= target)) then
      table.remove(S.alerts, i)
      fired = {s = a.s, above = a.above, px = a.px, now = now, buy = a.buy}
    end
  end
  if not fired then return end
  save_alerts()
  leds_flash()
  local text = fired.s .. (fired.above and " above $" or " below $") .. fired.px
  local idle = S.screen == "home" or S.screen == "market" or S.screen == "message" or S.screen == "alert"
    or S.screen == "record" or S.screen == "bt" or S.screen == "btres"
  if idle and isnum(fired.buy) and fired.buy >= 1 then
    -- An alert armed to buy goes straight to the order: XORR's wallet sends it (or, with Solana Pay, its QR shows).
    S.xc, S.tok, S.side, S.usd, S.sym = nil, nil, "buy", math.min(MAX_USD, fired.buy), fired.s
    ui.toast(text .. ": buying $" .. S.usd)
    place()
  elseif idle then
    message(text, "Now $" .. fmt_price(fired.now), function() S.side = "buy"; show_ticket(fired.s) end, "Trade")
  else
    ui.toast(text)
  end
end

-- Prices refresh every 30 s on every screen (alerts need them), and the screen in front updates.
local function poll_prices()
  if S.screen == "loading" or S.screen == "placing" then return end
  load_markets(function(ok)
    if not ok then return end
    check_alerts()
    local key = TABS[S.tab].key
    if S.screen == "home" and (key == "stock" or key == "crypto" or key == "meme") then draw_home()
    elseif S.screen == "market" and S.refresh_market then S.refresh_market() end
  end)
end

---------------------------------------------------------------- home: markets, wallet, trades

local function draw_tabs()
  local x0 = 311 - (#TABS - 1) * 9
  label(150, 8, TABS[S.tab].name, 14, C.lav, x0 - 156, "right")
  for i = 1, #TABS do
    ui.rect(x0 + (i - 1) * 9, 15, 5, 5, {color = i == S.tab and C.lav or C.panel, radius = 3})
  end
end

-- Three one-line rows around the selection; draw(i, y, on) fills a row.
local function rows(n, sel, draw)
  if n == 0 then return end
  local first = math.max(1, math.min(sel - 1, n - 2))
  for i = first, math.min(first + 2, n) do
    local y = 124 + (i - first) * 26
    local on = i == sel
    if on then ui.rect(8, y, 304, 24, {color = C.panel, radius = 8}) end
    draw(i, y, on)
  end
end

local function draw_market_tab()
  local list = tab_markets()
  if #list == 0 then
    label(0, 100, "No prices right now", 14, C.dim, ui.W, "center")
    return
  end
  local sel = math.min(S.pick[S.tab] or 1, #list)
  S.pick[S.tab] = sel
  local m = list[sel]
  local ct, cc = change_text(m.c)

  label(16, 38, m.s .. "  " .. m.n, 14, C.dim)
  label(16, 58, "$" .. m.p, 32, C.text)
  label(16, 98, ct ~= "" and (ct .. " today") or "", 14, cc)
  local a = alert_for(m.s)
  if a then label(180, 98, (a.buy and "Buy " or "Alert ") .. (a.above and "> $" or "< $") .. a.px, 12, a.buy and C.green or C.lav, 124, "right") end
  leds_move(m.c)

  rows(#list, sel, function(i, y, on)
    local row = list[i]
    label(18, y + 4, row.s, 14, on and C.lav or C.text)
    label(120, y + 4, "$" .. row.p, 14, C.text, 110, "right")
    local t, col = change_text(row.c)
    if t ~= "" then ui.rect(240, y + 3, 64, 18, {color = col == C.green and C.gfill or C.rfill, radius = 9}) end
    label(240, y + 5, t, 12, col, 64, "center")
  end)
end

local function wallet_rows()
  local out = {}
  for _, r in ipairs(S.wal and S.wal.r or {}) do out[#out + 1] = r end
  return out
end

local function draw_wallet_tab()
  leds_off()
  local addr = wallet_addr()
  if not addr then
    ui.image(128, 44, art("mark-64"))
    label(0, 118, "No wallet yet", 20, C.text, ui.W, "center")
    label(0, 146, "Trade once to link it", 14, C.dim, ui.W, "center")
    return
  end
  local own = server_wallet()
  label(16, 38, (own and "XORR wallet " or "Wallet ") .. short(addr), 14, C.dim)
  label(16, 58, S.wal and ("$" .. S.wal.t) or "...", 32, C.text)
  if own then
    -- The server wallet's address, to fund it from any wallet (SELECT shows it full size).
    ui.qr(222, 30, 90, "solana:" .. addr)
    if S.me.own == false then label(16, 98, "Badge " .. tostring(S.me.b) .. " can't trade", 12, C.red, 200)
    elseif isnum(S.me.left) then label(16, 98, "$" .. tostring(S.me.left) .. " of $" .. tostring(S.me.day) .. " left today", 12, C.dim, 200) end
  end
  local list = wallet_rows()
  if S.wal and #list == 0 then label(18, 128, own and "Empty: SELECT to fund it" or "Nothing here yet", 14, C.dim) end
  local sel = math.min(S.pick[S.tab] or 1, math.max(1, #list))
  S.pick[S.tab] = sel
  rows(#list, sel, function(i, y, on)
    local r = list[i]
    label(18, y + 4, r.s, 14, on and C.lav or C.text)
    label(100, y + 5, r.a, 12, C.dim, 110, "right")
    label(214, y + 4, "$" .. r.v, 14, C.text, 90, "right")
  end)
end

local function fetch_wallet()
  local addr = wallet_addr()
  if not addr then return end
  api.wallet(addr, function(ok, body, line)
    if S.screen ~= "home" or TABS[S.tab].key ~= "wallet" then return end
    if not ok then
      if not S.wal then return message(body, line, function() show_home() end) end
      return ui.toast(body)
    end
    S.wal = body
    draw_home()
    -- What is left of today's cap changes with every trade: ask again each time the tab opens.
    if server_wallet() then
      load_me(function() if S.screen == "home" and TABS[S.tab].key == "wallet" then draw_home() end end)
    end
  end)
end

local function draw_trades_tab()
  leds_off()
  local list = S.trades
  if #list == 0 then
    ui.image(128, 44, art("mark-64"))
    label(0, 118, "No trades yet", 20, C.text, ui.W, "center")
    label(0, 146, "Your fills show up here", 14, C.dim, ui.W, "center")
    return
  end
  local sel = math.min(S.pick[S.tab] or 1, #list)
  S.pick[S.tab] = sel
  local t = list[sel]
  label(16, 38, (t.side == "buy" and "Bought " or "Sold ") .. t.s .. "  " .. ago(t.t), 14, C.dim, 200)
  label(214, 38, sel .. " of " .. #list, 12, C.dim, 90, "right")
  label(16, 58, "+" .. (t.got or ""), 20, t.side == "buy" and C.green or C.red)
  label(16, 86, "paid " .. (t.gave or ""), 14, C.dim)
  rows(#list, sel, function(i, y, on)
    local r = list[i]
    label(18, y + 4, (r.side == "buy" and "Buy " or "Sell ") .. r.s, 14, on and C.lav or C.text)
    label(150, y + 5, r.got or "", 12, r.side == "buy" and C.green or C.red, 110, "right")
    label(264, y + 5, ago(r.t), 12, C.dim, 40, "right")
  end)
end

---------------------------------------------------------------- XOR: the agent's call, the live tape, its LEDs

-- The LEDs on the XOR tab: one flash per new trade on the tape, sweeping across all eight (green
-- buy, red sell); all eight pulse lavender for a new call; a held position shows its pnl on the
-- top six like the day readout. Tables made once and reused.
local XL = {base = {0, 0, 0, 0, 0, 0, 0, 0}, lvl = {0, 0, 0, 0, 0, 0, 0, 0}, col = {0, 0, 0, 0, 0, 0, 0, 0},
  q = {}, qn = 0, sweep = 0, acc = 0, pulse = 0, key = nil, call = nil}
local XO = {}            -- the XOR tab's labels, made once per draw and updated on each poll
local GREEN_RGB, RED_RGB = {0, 180, 90}, {200, 30, 60}

local function xor_on() return S.screen == "home" and TABS[S.tab].key == "xor" end

-- A JSON object or nil (the badge decodes null as nil; json.null where a host keeps it).
local function obj(v) if type(v) == "table" and v ~= json.null then return v end end

-- "4.2", "-1.3" out of "+4.2%" / "-1.3%" (nil for "?").
-- "524", "0.48", "1.2k", "3.4M" (the server's short dollars) as a number; 0 when unreadable.
local function usd_num(t)
  if type(t) ~= "string" then return isnum(t) and t or 0 end
  local n, u = t:match("^([%d%.]+)([kM]?)$")
  n = tonumber(n) or 0
  return u == "k" and n * 1000 or u == "M" and n * 1000000 or n
end

local function pct_num(t) return type(t) == "string" and tonumber((t:gsub("[%%+]", ""))) or nil end

local function xor_base(pos)
  local b = XL.base
  for i = 1, 8 do b[i] = 0 end
  local c = pos and pct_num(pos.pnl)
  if not c then return end
  local n = math.max(1, math.min(6, math.floor(math.abs(c) / 0.5 + 0.5)))
  for i = 1, n do b[i] = c >= 0 and 0x004623 or 0x500A19 end
end

-- New trades since the last answer: those in front of the newest one seen before.
local function xor_new_trades(tape)
  local first = obj(tape[1])
  if not first then return end
  local prev = XL.key
  XL.key = tostring(first.s) .. tostring(first.usd) .. tostring(first.who)
  if prev == nil then return end
  local n = 0
  for i = 1, #tape do
    local t = obj(tape[i])
    if not t or tostring(t.s) .. tostring(t.usd) .. tostring(t.who) == prev then break end
    if not (isnum(t.age) and t.age <= 6) then break end
    n = i
  end
  for i = n, 1, -1 do               -- oldest first, so the sweep runs in the tape's order
    if XL.qn < 8 then XL.qn = XL.qn + 1; XL.q[XL.qn] = tape[i].s == "s" and "s" or "b" end
  end
end

local function xor_tick(ms)
  if not led then return end
  XL.acc = XL.acc + ms
  if XL.qn > 0 and XL.acc >= 140 then
    XL.acc = 0
    local side = XL.q[1]
    for i = 1, XL.qn - 1 do XL.q[i] = XL.q[i + 1] end
    XL.q[XL.qn] = nil
    XL.qn = XL.qn - 1
    XL.sweep = XL.sweep % 8 + 1
    XL.lvl[XL.sweep] = 255
    XL.col[XL.sweep] = side == "s" and 2 or 1
  end
  local fade = ms * 255 // 700
  if XL.pulse > 0 then
    XL.pulse = math.max(0, XL.pulse - ms)
    local t = (2400 - XL.pulse) % 1200
    local v = (t < 600 and t or 1200 - t) * 255 // 600
    led.fill(v * 0xAB // 255, v * 0x9F // 255, v * 0xF2 // 255)
    if XL.pulse > 0 then return end
  end
  for i = 1, 8 do
    local l = XL.lvl[i]
    if l > 0 then
      local rgb = XL.col[i] == 2 and RED_RGB or GREEN_RGB
      led.set(i, rgb[1] * l // 255, rgb[2] * l // 255, rgb[3] * l // 255)
      XL.lvl[i] = math.max(0, l - fade)
    else
      led.hex(i, XL.base[i])
    end
  end
end

-- `why` in lines of 38 mono characters (size 12 fills 288 px with 38), at most three.
local function wrap(text, width, max_lines)
  local out, line, more = {}, "", false
  for whole in tostring(text or ""):gmatch("%S+") do
    if #out == max_lines then more = true; break end
    local word = whole:sub(1, width)
    if #line == 0 then line = word
    elseif #line + 1 + #word <= width then line = line .. " " .. word
    else out[#out + 1] = line; line = word end
  end
  if #line > 0 then
    if #out < max_lines then out[#out + 1] = line else more = true end
  end
  if more then out[max_lines] = out[max_lines]:sub(1, width - 3) .. "..." end
  return table.concat(out, "\n")
end

local function secs(t)
  if not isnum(t) then return "" end
  if t < 60 then return t .. "s" end
  return (t // 60) .. "m"
end

local function mmss(t)
  if not isnum(t) then return "" end
  return string.format("%d:%02d", t // 60, t % 60)
end

local STATE_WORD = {scanning = "scanning", watching = "watching", call = "call open", filled = "holding"}

-- Fills the XOR tab's labels from S.xd (or S.xerr). No objects are made here.
local function xor_fill()
  local d, o = S.xd, XO
  if not o.title then return end
  if S.xerr and not d then
    o.state:text("offline"); o.state:color(C.red)
    o.title:text("XOR offline"); o.title:color(C.dim)
    o.right:text("")
    o.why:text(wrap(S.xerr .. ". Trying again every 3 s.", 38, 3)); o.why:color(C.dim)
    o.flow:text(""); o.chg:text("")
    o.inbar:size(0, 3); o.outbar:size(0, 3); o.bar:color(C.red); o.dot:color(C.red)
    for i = 1, 5 do o.conv[i]:show(false) end
    for i = 1, 8 do o.tape[i]:text("") end
    return
  end
  if not d then return end
  local call, pos = obj(d.call), obj(d.pos)
  local word = STATE_WORD[d.state] or tostring(d.state or "")
  if S.xerr then word = "offline, last view" end
  if call and pos then word = word .. "  pos " .. tostring(pos.pnl) end
  o.state:text(word:sub(1, 1):upper() .. word:sub(2)); o.state:color(S.xerr and C.red or C.lav)
  o.dot:color(S.xerr and C.red or call and C.green or C.lav)
  local conv = call and tonumber(call.conv) or 0
  for i = 1, 5 do o.conv[i]:show(call ~= nil); o.conv[i]:color(i <= conv and C.lav or C.ink) end
  o.right:pos(call and 156 or 200, 65) -- with a call the conviction bars sit on the right
  if call then
    o.title:text("BUY $" .. tostring(call.usd) .. " " .. tostring(call.sym):sub(1, 8)); o.title:color(C.green)
    o.right:text(tostring(call.trig) .. "  " .. mmss(call.exp)); o.right:color(C.lav)
    o.bar:color(C.green)
    o.why:text(wrap(call.why, 38, 3)); o.why:color(C.text)
  elseif pos then
    local c = pct_num(pos.pnl)
    o.title:text("HOLD $" .. tostring(pos.usd) .. " " .. tostring(pos.sym):sub(1, 8)); o.title:color(C.text)
    o.bar:color((c or 0) >= 0 and C.green or C.red)
    o.right:text("pnl " .. tostring(pos.pnl)); o.right:color((c or 0) >= 0 and C.green or C.red)
    o.why:text(wrap("Taken on the " .. tostring(pos.via) .. ", tx " .. tostring(pos.sig) .. ". XOR grades it live from CoinGecko trades.", 38, 3))
    o.why:color(C.dim)
  else
    -- No call open: XOR's latest decision is the signal (a pass, with its reason from the live numbers).
    local last = obj(d.last)
    if last and last.why and last.why ~= "" then
      o.title:text(type(last.sym) == "string" and ((last.k == "call" and "CALLED " or "PASSED ") .. tostring(last.sym):sub(1, 10)) or (last.k == "call" and "XOR called" or "XOR passed")); o.title:color(last.k == "call" and C.green or C.lav)
      o.right:text(secs(last.age) .. " ago"); o.right:color(C.dim)
      o.bar:color(last.k == "call" and C.green or C.lav)
      o.why:text(wrap(last.why, 38, 3)); o.why:color(C.text)
    else
      o.title:text(d.state == "scanning" and "Scanning" or "No call yet"); o.title:color(C.dim)
      o.bar:color(C.panel)
      o.right:text("")
      o.why:text(wrap(d.note, 38, 3)); o.why:color(C.dim)
    end
  end
  local f = obj(d.flow)
  if f then
    o.flow:text(tostring(d.tapeSym or "") .. " 60s " .. tostring(f.b) .. ":" .. tostring(f.s) .. " in $" .. tostring(f.busd) .. " out $" .. tostring(f.susd))
    o.chg:text(tostring(f.chg or "")); o.chg:color((pct_num(f.chg) or 0) >= 0 and C.green or C.red)
    local bi, so = usd_num(f.busd), usd_num(f.susd)
    local w = (bi + so) > 0 and (288 * bi) // (bi + so) or 0
    o.inbar:size(math.max(w - 1, 0), 3); o.outbar:pos(16 + w + 1, 151); o.outbar:size(math.max(288 - w - 1, 0), 3)
  else
    o.flow:text("No live trades yet"); o.chg:text("")
    o.inbar:size(0, 3); o.outbar:size(0, 3)
  end
  local tape = obj(d.tape) or {}
  for i = 1, 8 do
    local t = obj(tape[i])
    if t then
      local buy = t.s ~= "s"
      o.tape[i]:text((buy and "B $" or "S $") .. tostring(t.usd) .. " " .. secs(t.age) .. " " .. tostring(t.who))
      o.tape[i]:color(buy and C.green or C.red)
    else
      o.tape[i]:text("")
    end
  end
  ui.hint(call and "SELECT take   UP share   DOWN record" or pos and "SELECT close it   DOWN record   L/R tabs" or "DOWN record   L/R tabs")
end

local function poll_xor()
  if S.xbusy or not xor_on() then return end
  S.xbusy = true
  local gen = S.gen
  api.xor(function(ok, body, line)
    S.xbusy = false
    if not ok then
      S.xerr = (line and line ~= "" and line ~= body) and line or body
    else
      S.xerr = nil
      S.xd = body
      xor_new_trades(obj(body.tape) or {})
      local call = obj(body.call)
      if call and call.id ~= XL.call then XL.pulse = 2400 end
      XL.call = call and call.id or nil
      xor_base(obj(body.pos))
    end
    if xor_on() and S.gen == gen then xor_fill() end
    if ok then check_handoff(body) end
  end)
end

local function draw_xor_tab()
  leds_off()
  local o = XO
  o.dot = ui.rect(16, 40, 8, 8, {color = C.dim, radius = 4})
  o.state = label(30, 35, "", 14, C.lav)
  label(160, 37, "Data by CoinGecko", 12, C.dim, 144, "right")
  ui.rect(8, 56, 304, 76, {color = C.panel, radius = 10})
  o.bar = ui.rect(14, 64, 3, 60, {color = C.lav, radius = 2}) -- the card's accent: green call, lavender pass
  o.title = label(24, 60, "Reading XOR", 20, C.dim)
  o.right = label(156, 65, "", 12, C.lav, 104, "right")
  -- Conviction, 1..5, as five small bars on the right of the title line.
  o.conv = {}
  for i = 1, 5 do o.conv[i] = ui.rect(266 + (i - 1) * 8, 76 - i * 2, 5, 4 + i * 2, {color = C.panel, radius = 1}) end
  o.why = label(24, 88, "", 12, C.dim, 282)
  o.flow = label(16, 136, "", 12, C.dim)
  o.chg = label(244, 136, "", 12, C.dim, 60, "right")
  -- The last minute's money in vs out, as one split bar.
  o.inbar = ui.rect(16, 151, 0, 3, {color = C.green, radius = 1})
  o.outbar = ui.rect(16, 151, 0, 3, {color = C.red, radius = 1})
  o.tape = o.tape or {}
  for i = 1, 8 do
    o.tape[i] = label(i <= 4 and 16 or 164, 157 + ((i - 1) % 4) * 15, "", 12, C.dim)
  end
  xor_fill()
end

-- SELECT on the XOR tab: the open call goes to the ticket (buy only, the amount picker).
local function take_xor_call()
  local call = S.xd and obj(S.xd.call)
  if not call or not (isnum(call.exp) and call.exp > 0) then return ui.toast("No open call") end
  S.xc = {id = call.id, sym = tostring(call.sym), px = tostring(call.px), usd = call.usd}
  if isnum(call.usd) and call.usd >= 1 then S.usd = math.min(MAX_USD, call.usd) end
  S.side = "buy"
  show_ticket()
end

---------------------------------------------------------------- Trending: CoinGecko's long tail, any token by mint

local function draw_trend_tab()
  leds_off()
  label(160, 38, "Data by CoinGecko", 12, C.dim, 144, "right")
  local list = S.trend and S.trend.r or {}
  if not S.trend then
    label(0, 100, S.terr or "Reading CoinGecko", 14, C.dim, ui.W, "center")
    return
  end
  if #list == 0 then
    label(0, 100, "Nothing trending right now", 14, C.dim, ui.W, "center")
    return
  end
  local sel = math.min(S.pick[S.tab] or 1, #list)
  S.pick[S.tab] = sel
  local t = list[sel]
  label(16, 38, tostring(t.s) .. "  " .. tostring(t.n or ""), 14, C.dim, 140)
  label(16, 58, type(t.p) == "string" and ("$" .. t.p) or "No price", 32, C.text)
  local ct, cc = change_text(t.c)
  label(16, 98, ct ~= "" and (ct .. " 24h") or "", 14, cc)
  label(130, 99, "Vol " .. tostring(t.v or "-") .. "  Liq " .. tostring(t.l or "-"), 12, C.dim, 174, "right")
  leds_move(t.c)
  rows(#list, sel, function(i, y, on)
    local r = list[i]
    label(18, y + 4, tostring(r.s), 14, on and C.lav or C.text)
    label(120, y + 4, type(r.p) == "string" and ("$" .. r.p) or "", 14, C.text, 110, "right")
    local tx, col = change_text(r.c)
    if tx ~= "" then ui.rect(240, y + 3, 64, 18, {color = col == C.green and C.gfill or C.rfill, radius = 9}) end
    label(240, y + 5, tx, 12, col, 64, "center")
  end)
end

local function fetch_trend()
  api.trending(function(ok, body, line)
    if ok then S.trend, S.terr = body, nil else S.terr = body .. ": " .. tostring(line or "") end
    if S.screen == "home" and TABS[S.tab].key == "trend" then draw_home() end
  end)
end

---------------------------------------------------------------- Calls: the xorrpad's CoinGecko strategy calls

local function draw_calls_tab()
  leds_off()
  label(160, 38, "Data by CoinGecko", 12, C.dim, 144, "right")
  local list = S.calls and S.calls.r or {}
  if not S.calls then
    label(0, 100, S.cerr or "Reading the calls", 14, C.dim, ui.W, "center")
    return
  end
  if #list == 0 then
    label(0, 100, "No calls right now", 14, C.dim, ui.W, "center")
    label(0, 122, "The xorrpad's strategy calls show here live", 12, C.dim, ui.W, "center")
    return
  end
  local sel = math.min(S.pick[S.tab] or 1, #list)
  S.pick[S.tab] = sel
  local t = list[sel]
  local up = t.d ~= "down"
  label(16, 38, tostring(t.s or "") .. "  " .. tostring(t.w or ""), 14, C.dim, 140)
  label(16, 58, tostring(t.a) .. (up and " UP" or " DOWN"), 32, up and C.green or C.red)
  label(160, 62, type(t.p) == "string" and ("$" .. t.p) or "", 14, C.text, 144, "right")
  local ct, cc = change_text(t.c)
  label(160, 80, ct ~= "" and (ct .. "  " .. tostring(t.w or "")) or "", 12, cc, 144, "right")
  label(16, 100, wrap(t.why, 46, 1), 12, C.dim, 288)
  if up then leds_move(1) else leds_move(-1) end
  rows(#list, sel, function(i, y, on)
    local r = list[i]
    local rup = r.d ~= "down"
    label(18, y + 4, tostring(r.a), 14, on and C.lav or C.text)
    ui.rect(84, y + 3, 56, 18, {color = rup and C.gfill or C.rfill, radius = 9})
    label(84, y + 5, rup and "UP" or "DOWN", 12, rup and C.green or C.red, 56, "center")
    label(148, y + 5, tostring(r.s or ""), 12, C.dim, 100)
    label(250, y + 5, isnum(r.age) and (secs(r.age) .. " ago") or "", 12, C.dim, 54, "right")
  end)
end

local function fetch_calls()
  api.calls(function(ok, body, line)
    if ok then S.calls, S.cerr = body, nil else S.cerr = body .. ": " .. tostring(line or "") end
    if S.screen == "home" and TABS[S.tab].key == "calls" then draw_home() end
  end)
end

---------------------------------------------------------------- Strategies: the book, backtested on real candles

local function pretty(n) return n == "all" and "All strategies" or (tostring(n):gsub("_", " ")) end

local function strat_list()
  local out = {{n = "all", a = "Every strategy in the book, side by side on the same candles."}}
  for _, r in ipairs(S.strats and S.strats.r or {}) do out[#out + 1] = r end
  return out
end

local function draw_strat_tab()
  leds_off()
  if not S.strats then
    label(0, 100, S.serr or "Reading the strategy book", 14, C.dim, ui.W, "center")
    return
  end
  local list = strat_list()
  local sel = math.min(S.pick[S.tab] or 1, #list)
  S.pick[S.tab] = sel
  local st = list[sel]
  label(16, 38, "Backtest " .. BT_SYMS[S.bt.sym] .. ", last " .. BT_DAYS[S.bt.days] .. " days", 14, C.dim)
  label(16, 58, pretty(st.n), 20, C.text, 288)
  label(16, 84, wrap(st.a, 38, 2), 12, C.dim, 288)
  rows(#list, sel, function(i, y, on)
    label(18, y + 4, pretty(list[i].n), 14, on and C.lav or C.text, 286)
  end)
end

local function fetch_strats()
  api.strategies(function(ok, body, line)
    if ok then S.strats, S.serr = body, nil else S.serr = body .. ": " .. tostring(line or "") end
    if S.screen == "home" and TABS[S.tab].key == "strat" then draw_home() end
  end)
end

show_bt = function()
  fresh("bt")
  leds_off()
  label(16, 6, "Backtest", 20, C.text)
  label(150, 10, "real candles", 12, C.dim, 154, "right")
  label(0, 44, pretty(S.btn), 14, C.lav, ui.W, "center")
  label(0, 66, BT_SYMS[S.bt.sym], 32, C.text, ui.W, "center")
  label(0, 106, "last " .. BT_DAYS[S.bt.days] .. " days", 14, C.dim, ui.W, "center")
  pill(100, 150, 120, 36, "Run", true)
  ui.hint("L/R market   UP/DOWN days   SELECT run")
end

run_bt = function()
  fresh("btrun")
  header()
  ui.image(128, 56, art("mark-64"))
  local sym, days, name = BT_SYMS[S.bt.sym], BT_DAYS[S.bt.days], S.btn
  label(0, 128, "Backtesting " .. pretty(name) .. " on " .. sym, 14, C.dim, ui.W, "center")
  local took = label(0, 150, "", 12, C.dim, ui.W, "center")
  ui.hint("CANCEL back")
  local busy = false
  local function ask()
    if busy or S.screen ~= "btrun" then return end
    busy = true
    api.backtest(sym, name, days, function(ok, body, line)
      busy = false
      if S.screen ~= "btrun" then return end
      if not ok then return message(body, line, run_bt) end
      if body.st == "running" then took:text("running " .. tostring(body.sec or "") .. " s"); return end
      show_bt_result(body)
    end)
  end
  ask()
  every(3000, ask)
end

show_bt_result = function(b)
  fresh("btres")
  label(16, 6, tostring(b.s) .. ", " .. tostring(b.d) .. " days", 20, C.text)
  label(150, 10, type(b.src) == "string" and b.src or "", 12, C.dim, 154, "right")
  local list = type(b.r) == "table" and b.r or {}
  if #list == 0 then
    label(0, 100, "No trades in this window", 14, C.dim, ui.W, "center")
  end
  label(16, 36, "return", 12, C.dim, 160)
  label(150, 36, "win", 12, C.dim, 60, "right")
  label(214, 36, "trades", 12, C.dim, 90, "right")
  local best = obj(list[1]) and tonumber(list[1].ret)
  for i = 1, math.min(6, #list) do
    local r = obj(list[i])
    if r then
      local y = 54 + (i - 1) * 26
      local v = tonumber(r.ret) or 0
      if i == 1 then ui.rect(8, y, 304, 24, {color = C.panel, radius = 8}) end
      label(16, y + 4, pretty(r.n):sub(1, 16), 14, i == 1 and C.lav or C.text, 130)
      label(150, y + 4, tostring(r.ret) .. "%", 14, v >= 0 and C.green or C.red, 60, "right")
      label(214, y + 4, (isnum(r.win) and (r.win .. "%") or "-") .. "  " .. tostring(r.t or "-"), 12, C.dim, 90, "right")
    end
  end
  if best then leds_move(best // 2) end
  ui.hint("SELECT run again   CANCEL back")
end

---------------------------------------------------------------- XOR's record, its position's exit, calls shared over the mesh

show_record = function()
  fresh("record")
  leds_off()
  local r = S.xd and obj(S.xd.record)
  label(16, 6, "XOR's record", 20, C.text)
  label(160, 10, "Data by CoinGecko", 12, C.dim, 144, "right")
  ui.hint("CANCEL back")
  if not r or not isnum(r.n) or r.n == 0 then
    ui.image(128, 56, art("mark-64"))
    label(0, 132, "No graded calls yet", 20, C.text, ui.W, "center")
    label(0, 160, "A call shows here once it's taken and graded", 12, C.dim, ui.W, "center")
    return
  end
  local v = pct_num(r.pnl) or 0
  label(16, 38, tostring(r.w) .. " won, " .. tostring(r.l) .. " lost, " .. tostring(r.n) .. " graded", 14, C.dim)
  label(16, 58, (type(r.pnl) == "string" and r.pnl or "-") .. "%", 32, v >= 0 and C.green or C.red)
  local WORD = {win = {"WIN", C.green, C.gfill}, loss = {"LOSS", C.red, C.rfill}, open = {"OPEN", C.lav, C.panel}, flat = {"FLAT", C.dim, C.panel}}
  local last = type(r.last) == "table" and r.last or {}
  for i = 1, math.min(5, #last) do
    local c = obj(last[i])
    if c then
      local y = 100 + (i - 1) * 24
      local w = WORD[c.r] or WORD.flat
      label(18, y + 3, tostring(c.sym):sub(1, 10), 14, C.text)
      ui.rect(130, y + 2, 56, 18, {color = w[3], radius = 9})
      label(130, y + 4, w[1], 12, w[2], 56, "center")
      local pnl = type(c.pnl) == "string" and c.pnl or nil -- an open call has no grade yet (null, not "null%")
      label(190, y + 3, pnl and (pnl .. "%") or "", 14, (pct_num(pnl) or 0) >= 0 and C.green or C.red, 64, "right")
      if isnum(c.age) then label(258, y + 4, secs(c.age) .. " ago", 12, C.dim, 46, "right") end
    end
  end
end

-- SELECT on a held position: sell all of it (the wallet signs), and XOR hears the exit.
local function close_xor_pos()
  local pos = S.xd and obj(S.xd.pos)
  if not pos or type(pos.mint) ~= "string" then return ui.toast("No position to close") end
  S.tok = {s = tostring(pos.sym), mint = pos.mint, xor = type(pos.callId) == "string" and pos.callId or "pos", side = "sell"}
  show_ticket()
end

local function mesh_ok()
  if not (mesh and mesh.send) then return false, "Needs a newer Solana OS" end
  if mesh.info then
    local i = mesh.info()
    if i and i.paused then return false, "Join the event Wi-Fi to share" end
  end
  return true
end

-- UP on the XOR tab: XOR's open call goes to every badge nearby running XORR (one small message).
local function share_call()
  local call = S.xd and obj(S.xd.call)
  if not call then return ui.toast("No open call to share") end
  local ok, why = mesh_ok()
  if not ok then return ui.toast(why) end
  local sent, err = mesh.send("*", {t = "xc", id = tostring(call.id), s = tostring(call.sym):sub(1, 10), u = call.usd})
  local n = mesh.nearby and #(mesh.nearby() or {}) or 0
  if sent == false or sent == nil and err then return ui.toast("Not sent: " .. tostring(err)) end
  ui.toast("Shared with " .. n .. " badges nearby")
end

local function take_shared()
  local sh = S.shared
  if not sh then return show_home() end
  S.xc = {id = sh.id, sym = sh.sym, usd = sh.usd}
  S.side, S.usd = "buy", math.min(MAX_USD, math.max(1, sh.usd))
  show_ticket()
end

-- A call another badge passed over the mesh. The server still checks it's XOR's and still open.
function on_mesh(from, msg)
  if type(msg) ~= "table" or msg.t ~= "xc" or type(msg.id) ~= "string" or not msg.id:match("^[%w_-]+$") then return end
  local name = tostring(from)
  for _, n in ipairs(mesh.nearby and mesh.nearby() or {}) do
    if n.id == from and type(n.name) == "string" and n.name ~= "" then name = n.name end
  end
  S.shared = {from = name, id = msg.id:sub(1, 32), sym = tostring(msg.s or "?"):sub(1, 10), usd = isnum(msg.u) and msg.u or 5}
  leds_flash()
  local idle = S.screen == "home" or S.screen == "market" or S.screen == "message" or S.screen == "record"
  if idle then
    message(name:sub(1, 18) .. " shared a call", "XOR: BUY $" .. S.shared.usd .. " " .. S.shared.sym, take_shared, "Take")
  else
    ui.toast(name:sub(1, 18) .. " shared XOR's call")
  end
end

---------------------------------------------------------------- the xorrpad's handoff: said out loud on the pad, signed here

show_handoff = function(h)
  fresh("handoff")
  leds_flash()
  S.h = h
  ui.image(128, 10, art("mark-64"))
  label(0, 80, "From your xorrpad", 14, C.dim, ui.W, "center")
  local sell = h.side == "sell"
  label(0, 100, (sell and "Sell $" or "Buy $") .. tostring(h.usd) .. " " .. tostring(h.sym), 20, sell and C.red or C.green, ui.W, "center")
  label(0, 134, (type(h.note) == "string" and h.note ~= "") and h.note or "Asked by voice on the pad", 12, C.dim, ui.W, "center")
  pill(16, 162, 138, 34, "Dismiss", false)
  -- XORR's server wallet sends it; with Solana Pay the phone wallet signs it.
  local verb = server_wallet() and "Send" or "Sign"
  pill(166, 162, 138, 34, verb, true)
  ui.hint("SELECT " .. verb:lower() .. "   CANCEL dismiss")
end

-- A new handoff shows once, and only between trades (never over a QR or a ticket).
check_handoff = function(body)
  local h = obj(body and body.handoff)
  if not h or type(h.id) ~= "string" or h.id == S.hseen or type(h.mint) ~= "string" or not isnum(h.usd) then return end
  local scr = S.screen
  if not (scr == "home" or scr == "market" or scr == "message" or scr == "record" or scr == "btres") then return end
  S.hseen = h.id
  storage.set("hseen", h.id)
  show_handoff(h)
end

local function poll_handoff()
  if xor_on() or S.xbusy then return end
  local scr = S.screen
  if not (scr == "home" or scr == "market" or scr == "message" or scr == "record" or scr == "btres") then return end
  api.xor(function(ok, body)
    if ok then S.xd = body; check_handoff(body) end
  end)
end


draw_home = function()
  fresh("home")
  header()
  draw_tabs()
  local key = TABS[S.tab].key
  S.xc, S.tok = nil, nil
  if key == "xor" then
    draw_xor_tab()
    every(3000, poll_xor)
    poll_xor()
  elseif key == "trend" then
    if not S.trend and not S.terr then fetch_trend() end
    draw_trend_tab()
    ui.hint(S.trend and S.trend.r and #S.trend.r > 0 and "UP/DOWN pick   L/R tabs   SELECT buy" or "L/R tabs   CANCEL exit")
    every(60000, fetch_trend)
  elseif key == "calls" then
    draw_calls_tab()
    ui.hint(S.calls and S.calls.r and #S.calls.r > 0 and "UP/DOWN pick   SELECT chart   L/R tabs" or "L/R tabs   CANCEL exit")
    every(10000, fetch_calls)
  elseif key == "strat" then
    if not S.strats and not S.serr then fetch_strats() end
    draw_strat_tab()
    ui.hint(S.strats and "UP/DOWN pick   SELECT backtest   L/R tabs" or "L/R tabs   CANCEL exit")
  elseif key == "wallet" then
    draw_wallet_tab()
    ui.hint(#wallet_rows() > 0 and "UP/DOWN pick   SELECT sell   L/R tabs" or (server_wallet() and "SELECT fund   L/R tabs")
      or (S.wallet and "L/R tabs   SELECT refresh" or "L/R tabs   CANCEL exit"))
    every(30000, fetch_wallet)
  elseif key == "trades" then
    draw_trades_tab()
    ui.hint(#S.trades > 0 and "UP/DOWN pick   SELECT receipt   L/R tabs" or "L/R tabs   CANCEL exit")
  else
    draw_market_tab()
    ui.hint("UP/DOWN pick   L/R tabs   SELECT open")
  end
end

show_home = function()
  if S.markets then
    draw_home()
    if TABS[S.tab].key == "wallet" then fetch_wallet() end
  else
    fresh("loading")
    leds_off()
    header()
    ui.image(128, 56, art("mark-64"))
    label(0, 132, "Loading prices", 14, C.dim, ui.W, "center")
    load_markets(function(ok, title, line)
      if not ok then return message(title, line, function() show_home() end) end
      -- Then who signs (the Wallet tab and the ticket's cap need it); the app works without the answer.
      local function go()
        if S.screen == "loading" then show_home() end
        check_alerts()
      end
      if S.me then return go() end
      load_me(go)
    end)
  end
end

---------------------------------------------------------------- one market: price, its day, buy/sell

local CHART_W, CHART_H, CHART_X, CHART_Y = 152, 34, 8, 92 -- shown at 2x: 304 x 68

local function draw_chart(c, pts, up)
  local line, fill = up and C.green or C.red, up and C.gfill or C.rfill
  c:clear(C.bg)
  local n = #pts
  local function y_of(v) return CHART_H - 2 - (v * (CHART_H - 4)) // 100 end
  local px, py
  for i = 1, n do
    local x = ((i - 1) * (CHART_W - 1)) // math.max(1, n - 1)
    local y = y_of(pts[i])
    if px then
      for xx = px + 1, x do c:line(xx, y, xx, CHART_H - 1, fill) end
      c:line(px, py, x, y, line)
    end
    px, py = x, y
  end
end

show_market = function(sym)
  local m = market_by_sym(sym)
  if not m then return show_home() end
  fresh("market")
  S.sym = sym
  label(16, 6, m.s, 20, C.text)
  label(120, 10, m.n, 14, C.dim, 184, "right")
  local px = label(16, 30, "$" .. m.p, 32, C.text)
  local ct, cc = change_text(m.c)
  local ch = label(16, 68, ct ~= "" and (ct .. " today") or "", 14, cc)
  local a = alert_for(sym)
  label(180, 68, a and ((a.above and "Alert > $" or "Alert < $") .. a.px) or "", 12, C.lav, 124, "right")
  leds_move(m.c)

  local canvas = ui.canvas(CHART_X, CHART_Y, CHART_W, CHART_H, {scale = 2, color = C.bg})
  local note = label(0, CHART_Y + 26, "Loading the day", 12, C.dim, ui.W, "center")
  -- The day's low and high, and the data source, on one line under the chart, never over it.
  local lo = label(16, CHART_Y + 72, "", 12, C.dim)
  local hi = label(160, CHART_Y + 72, "", 12, C.dim, 144, "right")
  pill(16, 184, 138, 28, "Buy", true, C.green)
  pill(166, 184, 138, 28, "Sell", true, C.red)
  ui.hint("LEFT buy   RIGHT sell   UP alert   CANCEL back")

  S.refresh_market = function()
    local now = market_by_sym(sym)
    if not now then return end
    px:text("$" .. now.p)
    local t, col = change_text(now.c)
    ch:text(t ~= "" and (t .. " today") or ""); ch:color(col)
    leds_move(now.c)
  end

  api.chart(sym, function(ok, body)
    if S.screen ~= "market" or S.sym ~= sym then return end
    if not ok or type(body.p) ~= "table" or #body.p < 2 then
      note:text("No chart right now")
      return
    end
    note:text("")
    local up = not isnum(body.c) or body.c >= 0
    draw_chart(canvas, body.p, up)
    -- The day's range on the left, the chart's data source on the right (GeckoTerminal asks to be credited).
    lo:text("Low $" .. tostring(body.l) .. "  High $" .. tostring(body.h))
    hi:text("Data by " .. tostring(body.src or "GeckoTerminal"))
  end)
end

---------------------------------------------------------------- price alerts

show_alert = function(sym)
  local m = market_by_sym(sym)
  local now = price(m)
  if not now then return show_home() end
  fresh("alert")
  S.sym = sym
  local a = alert_for(sym)
  -- The step is a whole percent of the live price, -20..+20, never 0.
  if not S.alert_pct or S.alert_sym ~= sym then
    S.alert_pct = 2
    if a then S.alert_pct = math.floor((tonumber(a.px) / now - 1) * 100 + (a.above and 0.5 or -0.5)) end
    if S.alert_pct == 0 then S.alert_pct = a and not a.above and -1 or 1 end
    S.alert_pct = math.max(-20, math.min(20, S.alert_pct))
    S.alert_sym = sym
    S.alert_buy = a and a.buy or nil
  end
  local pct = S.alert_pct
  local target = now * (1 + pct / 100)
  label(0, 10, "Alert me when", 14, C.dim, ui.W, "center")
  label(0, 30, sym .. (pct > 0 and " goes above" or " goes below"), 20, C.text, ui.W, "center")
  label(0, 62, "$" .. fmt_price(target), 32, pct > 0 and C.green or C.red, ui.W, "center")
  label(0, 104, string.format("%+d%% from $%s", pct, m.p), 14, C.dim, ui.W, "center")
  label(0, 124, a and ("Now set: " .. (a.above and "above $" or "below $") .. a.px) or "The LEDs flash when it hits", 12, a and C.lav or C.dim, ui.W, "center")
  -- RIGHT arms the alert to open a buy of the ticket's amount on its own (the wallet still signs it).
  local buy = S.alert_buy
  local how = server_wallet() and ", XORR's wallet sends it" or ", QR ready to sign"
  label(0, 142, buy and ("On hit: buy $" .. buy .. how) or "On hit: flash and show it", 12, buy and C.green or C.dim, ui.W, "center")
  pill(100, 164, 120, 32, a and "Replace" or "Set alert", true)
  ui.hint("UP/DOWN price   RIGHT buy on hit   SELECT set" .. (a and "   LEFT remove" or ""))
end

local function set_alert()
  local sym = S.sym
  local now = price(market_by_sym(sym))
  if not now then return end
  local pct = S.alert_pct
  local _, i = alert_for(sym)
  if i then table.remove(S.alerts, i) end
  if #S.alerts >= MAX_ALERTS then table.remove(S.alerts, 1) end
  S.alerts[#S.alerts + 1] = {s = sym, above = pct > 0, px = fmt_price(now * (1 + pct / 100)), buy = S.alert_buy}
  save_alerts()
  S.alert_sym = nil
  show_market(sym)
  ui.toast("Alert set")
end

local function remove_alert()
  local _, i = alert_for(S.sym)
  if i then table.remove(S.alerts, i); save_alerts() end
  S.alert_sym = nil
  show_market(S.sym)
  ui.toast("Alert removed")
end

---------------------------------------------------------------- trade ticket

show_ticket = function(sym)
  local xc, tok = S.xc, S.tok -- XOR's call (buy only), or a token by mint (trending, handoff, wallet, XOR's exit)
  local m = xc and {s = xc.sym, p = xc.px} or tok and {s = tok.s, p = tok.p} or market_by_sym(sym)
  if not m then return show_home() end
  fresh("ticket")
  S.sym = sym
  if xc then S.side = "buy" end
  if tok and tok.xor then S.side = "sell"; S.usd = 0 end -- closing XOR's position: all of it
  local buy = S.side == "buy"
  if buy and S.usd == 0 then S.usd = 1 end
  if S.usd > MAX_USD then S.usd = MAX_USD end -- the server wallet's per-trade cap
  local usd = S.usd

  label(16, 6, (buy and "Buy " or "Sell ") .. m.s, 20, C.text)
  label(150, 10, type(m.p) == "string" and ("$" .. m.p) or "", 14, C.dim, 154, "right")

  label(0, 40, "Amount", 12, C.dim, ui.W, "center")
  label(0, 56, usd == 0 and ("All " .. m.s) or ("$" .. usd), 32, C.text, ui.W, "center")
  local p = price(m) or 0
  local est
  if usd == 0 then est = "every unit in the wallet"
  elseif buy and p > 0 then
    local units = usd / p
    if units >= 1 then est = string.format("about %.2f %s", units, m.s)
    elseif units >= 0.0001 then est = string.format("about %.4f %s", units, m.s)
    else est = "about under 0.0001 " .. m.s end
  else
    est = buy and ("$" .. usd .. " of " .. m.s) or ("about " .. usd .. " USDC")
  end
  label(0, 96, est, 14, C.dim, ui.W, "center")
  -- Where the amount sits between $1 and $100 (UP/DOWN moves it a dollar; hold to run).
  ui.rect(40, 121, 240, 4, {color = C.panel, radius = 2})
  if usd > 0 then ui.rect(40, 121, math.max(4, 240 * usd // MAX_USD), 4, {color = C.lav, radius = 2}) end

  pill(16, 136, 138, 40, "Buy", buy, C.green)
  if xc then
    pill(166, 136, 138, 40, "XOR call", false)
    ui.hint("UP/DOWN amount   SELECT go   CANCEL back")
    return
  end
  if tok and tok.xor then
    pill(166, 136, 138, 40, "Close XOR", true, C.red)
    ui.hint("SELECT sell it all   CANCEL back")
    return
  end
  pill(166, 136, 138, 40, "Sell", not buy, C.red)
  ui.hint(buy and "UP/DOWN amount   L/R side   SELECT go" or "UP/DOWN amount (under $1: all)   L/R side")
end

place = function()
  local sym, side, usd, xc, tok = S.sym, S.side, S.usd, S.xc, S.tok
  fresh("placing")
  header()
  ui.image(128, 56, art("mark-64"))
  local what = xc and "Making your order for XOR's call" or tok and tok.xor and "Closing XOR's position"
    or tok and tok.handoff and "Making the xorrpad's order" or "Making your order"
  label(0, 132, what, 14, C.dim, ui.W, "center")
  local function placed(ok, body, line)
    if S.screen ~= "placing" then return end
    if not ok then return message(body, line, place) end
    S.order = {id = body.id, url = body.url, ref = body.ref, sym = xc and xc.sym or tok and tok.s or sym, side = side, usd = usd,
      est = body.est, st = "waiting", xor = xc and xc.id or tok and tok.xor}
    if tok and tok.handoff then api.handoff_done(tok.handoff) end
    -- No Solana Pay link: XORR's server wallet is already signing and sending it.
    if type(body.url) == "string" then show_scan() else show_sending() end
  end
  if xc then api.xorder(xc.id, usd, placed)
  elseif tok then api.order_tok({mint = tok.mint, side = side, usd = usd, xor = tok.xor, handoff = tok.handoff}, placed)
  else api.order(sym, side, usd, placed) end
end

---------------------------------------------------------------- scan with the wallet

local STATE_TEXT = {
  waiting = {"Scan to sign", C.dim},
  scanned = {"Approve in wallet", C.lav},
  sent = {"Landing on chain", C.lav},
}

local function record_trade(o)
  table.insert(S.trades, 1, {s = o.sym, side = o.side, got = o.got, gave = o.gave, sig = o.sig, t = sys.time()})
  while #S.trades > MAX_TRADES do table.remove(S.trades) end
  storage.set("trades", S.trades)
end

show_scan = function()
  fresh("scan")
  local o = S.order
  if not ui.qr then return message("Update Solana OS", "Needs 0.5.3 or later") end
  ui.qr(8, 11, 180, o.url)
  label(198, 12, "Scan with", 12, C.dim)
  label(198, 26, "your wallet", 14, C.text)
  label(198, 62, o.usd == 0 and "Sell all" or ((o.side == "buy" and "Buy $" or "Sell $") .. o.usd), 20, o.side == "buy" and C.green or C.red)
  label(198, 88, o.sym, 20, C.lav)
  label(198, 114, type(o.est) == "string" and o.est or "", 12, C.dim, 116)
  ui.rect(198, 150, 8, 8, {color = C.lav, radius = 4})
  local st = label(212, 146, STATE_TEXT.waiting[1], 14, C.dim, 104)
  ui.hint("Phantom or Solflare scan   CANCEL back")

  local t0 = sys.millis()
  S.breathe = 0
  every(3000, function()
    if S.screen ~= "scan" then return end
    if sys.millis() - t0 > 330000 then
      return message("Order expired", "Make a new one", show_home)
    end
    api.status(o.id, function(ok, body)
      if not ok or S.screen ~= "scan" then return end
      o.st = body.st
      if isnum(body.slot) or type(body.slot) == "string" then o.slot = body.slot end
      if type(body.w) == "string" then
        o.wallet = body.w
        if S.wallet ~= body.w then S.wallet = body.w; S.wal = nil; storage.set("wallet", body.w) end
      end
      if body.st == "filled" then
        o.sig = type(body.sig) == "string" and body.sig or nil
        o.got = type(body.got) == "string" and body.got or nil
        o.gave = type(body.gave) == "string" and body.gave or nil
        record_trade(o)
        S.wal = nil
        return show_filled()
      elseif body.st == "failed" then
        if led then led.fill(80, 0, 10) end
        return message("Swap failed", "Nothing was taken", show_home)
      elseif body.st == "expired" then
        return message("Order expired", "Make a new one", show_home)
      end
      local s = STATE_TEXT[body.st]
      if s then st:text(s[1]); st:color(s[2]) end
    end)
  end)
end

---------------------------------------------------------------- sending: XORR's server wallet signs and sends it, no QR

-- What the server's wallet is doing, as it says (its `step`), else by state.
local SEND_TEXT = {sending = "Signing with XORR's wallet", sent = "Landing on chain"}

-- A failed order, said plainly: an empty wallet offers its funding QR.
local function send_failed(o, body)
  if led then led.fill(80, 0, 10) end
  local err = type(body.err) == "string" and body.err or "Nothing was taken"
  local title = type(body.t) == "string" and body.t or "Not sent"
  if err:match("^Wallet empty") or err:match("^Wallet low") then
    local addr = wallet_addr()
    return message(title, "Send " .. (err:match("send ([%w ]-) to") or "SOL") .. " to " .. (addr and short(addr) or "the wallet"),
      function() show_fund(show_home) end, "Fund")
  end
  message(title, err:sub(1, 38), show_home)
end

-- A trade left while sending is still followed (every 3 s), so its fill lands in Trades.
local function follow(o, body)
  if body.st == "filled" then
    o.sig = type(body.sig) == "string" and body.sig or nil
    o.got = type(body.got) == "string" and body.got or nil
    o.gave = type(body.gave) == "string" and body.gave or nil
    if isnum(body.slot) or type(body.slot) == "string" then o.slot = body.slot end
    record_trade(o)
    S.wal = nil
    return "filled"
  elseif body.st == "failed" or body.st == "expired" then
    return "failed"
  end
end

show_sending = function()
  fresh("sending")
  local o = S.order
  S.pending = nil
  ui.image(148, 6, art("mark-24"))
  label(0, 38, "Sending", 32, C.lav, ui.W, "center")
  label(0, 82, (o.usd == 0 and "Sell all " or (o.side == "buy" and "Buy $" or "Sell $") .. o.usd .. " ") .. o.sym, 20,
    o.side == "buy" and C.green or C.red, ui.W, "center")
  label(0, 108, type(o.est) == "string" and o.est or "", 14, C.dim, ui.W, "center")
  local st = label(0, 130, SEND_TEXT.sending, 12, C.lav, ui.W, "center")
  local addr = wallet_addr()
  if addr then label(0, 170, "XORR wallet " .. short(addr) .. " signs", 12, C.dim, ui.W, "center") end
  ui.hint("No QR, no phone: XORR's wallet signs")

  local t0 = sys.millis()
  S.breathe = 0
  every(1500, function()
    if S.screen ~= "sending" then return end
    if sys.millis() - t0 > 180000 then
      S.pending = o
      return message("Still sending", "It shows in Trades once it lands", show_home)
    end
    if sys.millis() - t0 > 15000 then ui.hint("CANCEL home (it still sends)") end
    api.status(o.id, function(ok, body)
      if not ok or S.screen ~= "sending" then return end
      o.st = body.st
      local done = follow(o, body)
      if done == "filled" then return show_filled() end
      if done == "failed" then return send_failed(o, body) end
      local text = type(body.step) == "string" and body.step or SEND_TEXT[body.st]
      if text then st:text(text) end
    end)
  end)
end

-- After CANCEL on "Sending": keep asking, quietly, until it fills or fails.
local function poll_pending()
  local o = S.pending
  if not o or S.screen == "sending" then return end
  api.status(o.id, function(ok, body)
    if not ok or S.pending ~= o then return end
    local done = follow(o, body)
    if done then
      S.pending = nil
      ui.toast(done == "filled" and ("Filled +" .. tostring(o.got or o.sym)) or ("Not sent: " .. tostring(body.err or o.sym)):sub(1, 38))
      if done == "filled" and S.screen == "home" and TABS[S.tab].key == "trades" then draw_home() end
    end
  end)
end

-- The server wallet's address, full size, to fund it from any wallet or exchange.
show_fund = function(back)
  local addr = wallet_addr()
  if not addr then return show_home() end
  fresh("fund")
  leds_off()
  S.fund_back = back
  ui.qr(70, 11, 180, "solana:" .. addr)
  label(0, 192, "Send SOL or USDC  " .. short(addr), 12, C.dim, ui.W, "center")
  ui.hint("SELECT done   CANCEL back")
end

---------------------------------------------------------------- filled

receipt = function(sig, back)
  fresh("receipt")
  S.receipt_back = back
  ui.qr(70, 11, 180, "https://solscan.io/tx/" .. sig)
  label(0, 192, "Solscan receipt", 12, C.dim, ui.W, "center")
  ui.hint("SELECT done   CANCEL back")
end

show_filled = function()
  fresh("filled")
  local o = S.order
  ui.image(148, 6, art("mark-24"))
  label(0, 38, "Filled", 32, C.green, ui.W, "center")
  label(0, 82, o.got and ("+" .. o.got) or o.sym, 20, C.text, ui.W, "center")
  label(0, 108, o.gave and ("paid " .. o.gave) or "", 14, C.dim, ui.W, "center")
  local proof = label(0, 130, "Slot " .. tostring(o.slot or ""), 12, C.dim, ui.W, "center")
  pill(16, 162, 138, 34, "Receipt", false)
  pill(166, 162, 138, 34, "Done", true)
  ui.hint("LEFT receipt   SELECT done")

  -- The badge checks the signature with its own RPC (Triton), not only the server's word.
  -- It names the chain from the RPC's genesis hash, so a test chain is never called mainnet.
  if rpc and o.sig then
    rpc.call("getGenesisHash", {}, function(gok, g)
      -- Unknown (the call failed): say only "Confirmed"; a genesis that is not mainnet's: say so.
      local where = (gok and g == "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") and " on mainnet"
        or (gok and type(g) == "string") and " on a local test chain" or ""
      rpc.call("getSignatureStatuses", {{o.sig}}, function(ok, r)
        if S.screen ~= "filled" then return end
        local s = ok and type(r) == "table" and type(r.value) == "table" and r.value[1]
        if type(s) == "table" and s.err == json.null then
          proof:text("Confirmed" .. where .. ", slot " .. tostring(s.slot))
        end
      end)
    end)
  end

  -- A green chase around the LEDs.
  local step = 0
  every(60, function()
    step = step + 1
    if not led then return end
    led.off()
    if step > 40 then return end
    led.set((step % led.count) + 1, 0, 180, 90)
  end)
end

---------------------------------------------------------------- keys and ticks

local function move(k, n)
  local sel = (S.pick[S.tab] or 1) + (k == "down" and 1 or -1)
  S.pick[S.tab] = math.max(1, math.min(math.max(1, n), sel))
  draw_home()
end

local KEYS = {}

KEYS.home = function(k)
  local key = TABS[S.tab].key
  if k == "left" or k == "right" then
    S.tab = (S.tab - 1 + (k == "right" and 1 or -1)) % #TABS + 1
    storage.set("tabk", TABS[S.tab].key)
    draw_home()
    local nk = TABS[S.tab].key
    if nk == "wallet" then fetch_wallet()
    elseif nk == "trend" and not S.trend then fetch_trend()
    elseif nk == "calls" then fetch_calls()
    elseif nk == "strat" and not S.strats then fetch_strats() end
  elseif k == "up" or k == "down" then
    if key == "xor" then
      if k == "up" then share_call() else show_record() end
      return true
    end
    if key == "trend" then move(k, #(S.trend and S.trend.r or {}))
    elseif key == "calls" then move(k, #(S.calls and S.calls.r or {}))
    elseif key == "strat" then move(k, #strat_list())
    elseif key == "wallet" then move(k, #wallet_rows())
    elseif key == "trades" then move(k, #S.trades)
    else move(k, #tab_markets()) end
  elseif k == "select" then
    if key == "xor" then
      local d = S.xd
      if d and obj(d.call) then take_xor_call()
      elseif d and obj(d.pos) then close_xor_pos()
      elseif S.shared then take_shared()
      else ui.toast("No open call") end
    elseif key == "trend" then
      local t = (S.trend and S.trend.r or {})[S.pick[S.tab] or 1]
      if t and type(t.m) == "string" then
        S.tok = {s = tostring(t.s), p = t.p, mint = t.m, side = "buy"}
        S.side = "buy"
        if S.usd == 0 then S.usd = 5 end
        show_ticket()
      else fetch_trend() end
    elseif key == "calls" then
      -- A call on one of the badge's markets opens that market (its price, chart, buy and sell).
      local c = (S.calls and S.calls.r or {})[S.pick[S.tab] or 1]
      if c and market_by_sym(tostring(c.a)) then show_market(tostring(c.a))
      elseif c then ui.toast(tostring(c.a) .. " isn't a badge market")
      else fetch_calls() end
    elseif key == "strat" then
      local st = strat_list()[S.pick[S.tab] or 1]
      if st then S.btn = st.n; show_bt() end
    elseif key == "wallet" then
      local r = wallet_rows()[S.pick[S.tab] or 1]
      if server_wallet() and (not r or r.s == "USDC") then show_fund(draw_home)
      elseif r and r.s ~= "USDC" and market_by_sym(r.s) then S.side = "sell"; show_ticket(r.s)
      elseif r and r.s ~= "USDC" and type(r.m) == "string" then
        -- A token outside the listed markets (a trending buy, XOR's position): sell it by mint.
        S.tok = {s = r.s, mint = r.m, side = "sell"}
        S.side, S.usd = "sell", 0
        show_ticket()
      else fetch_wallet() end
    elseif key == "trades" then
      local t = S.trades[S.pick[S.tab] or 1]
      if t and t.sig then receipt(t.sig, draw_home) end
    else
      local m = tab_markets()[S.pick[S.tab] or 1]
      if m then show_market(m.s) end
    end
  elseif k == "back" then
    return false
  end
  return true
end

KEYS.market = function(k)
  if k == "left" or k == "right" or k == "select" then
    if k ~= "select" then S.side = k == "left" and "buy" or "sell" end
    storage.set("side", S.side)
    show_ticket(S.sym)
  elseif k == "up" then
    show_alert(S.sym)
  elseif k == "back" then
    show_home()
  end
  return true
end

KEYS.alert = function(k)
  if k == "up" or k == "down" then
    local p = S.alert_pct + (k == "up" and 1 or -1)
    if p == 0 then p = k == "up" and 1 or -1 end
    S.alert_pct = math.max(-20, math.min(20, p))
    show_alert(S.sym)
  elseif k == "select" then set_alert()
  elseif k == "right" then
    S.alert_buy = not S.alert_buy and math.min(MAX_USD, math.max(1, S.usd)) or nil
    show_alert(S.sym)
  elseif k == "left" and alert_for(S.sym) then remove_alert()
  elseif k == "back" then S.alert_sym = nil; show_market(S.sym) end
  return true
end

KEYS.ticket = function(k)
  local locked = S.xc or (S.tok and S.tok.xor)
  if locked and (k == "left" or k == "right") then return true end
  if (S.xc or S.tok) and k == "back" then S.xc = nil; S.tok = nil; show_home(); return true end
  if k == "up" or k == "down" then
    if S.tok and S.tok.xor then return true end
    local u = S.usd
    if k == "up" then u = u == 0 and 1 or math.min(MAX_USD, u + 1)
    elseif u > 1 then u = u - 1
    elseif S.side == "sell" and not S.xc and S.sym ~= "SOL" then u = 0 end -- below $1 on a sell: all of it (SOL keeps its fee money)
    S.usd = u
    if not (S.xc or S.tok) then storage.set("usd", u) end
    show_ticket(S.sym)
  elseif k == "left" or k == "right" then
    S.side = k == "left" and "buy" or "sell"
    if S.tok then S.tok.side = S.side else storage.set("side", S.side) end
    show_ticket(S.sym)
  elseif k == "select" then
    place()
  elseif k == "back" then
    show_market(S.sym)
  end
  return true
end

KEYS.record = function(k)
  if k == "back" or k == "select" then show_home() end
  return true
end

KEYS.bt = function(k)
  if k == "left" or k == "right" then
    S.bt.sym = (S.bt.sym - 1 + (k == "right" and 1 or -1)) % #BT_SYMS + 1
    show_bt()
  elseif k == "up" or k == "down" then
    S.bt.days = math.max(1, math.min(#BT_DAYS, S.bt.days + (k == "up" and 1 or -1)))
    show_bt()
  elseif k == "select" then run_bt()
  elseif k == "back" then show_home() end
  return true
end

KEYS.btrun = function(k)
  if k == "back" then show_bt() end
  return true
end

KEYS.btres = function(k)
  if k == "select" then run_bt() elseif k == "back" then show_bt() end
  return true
end

KEYS.handoff = function(k)
  local h = S.h
  if k == "select" and h then
    S.xc = nil
    S.tok = {s = tostring(h.sym), mint = h.mint, handoff = h.id, side = h.side == "sell" and "sell" or "buy"}
    S.side, S.usd = S.tok.side, math.max(1, math.min(MAX_USD, h.usd))
    place()
  elseif k == "back" then
    if h then api.handoff_done(h.id) end
    show_home()
  end
  return true
end

KEYS.scan = function(k)
  if k == "back" then leds_off(); show_home() end
  return true
end

-- CANCEL while sending goes home; the server still sends it, and the badge keeps following it.
KEYS.sending = function(k)
  if k == "back" then S.pending = S.order; leds_off(); show_home() end
  return true
end

KEYS.fund = function(k)
  if k == "back" or k == "select" then (S.fund_back or show_home)() end
  return true
end

KEYS.filled = function(k)
  if k == "left" and S.order.sig then receipt(S.order.sig, show_filled)
  elseif k == "select" or k == "back" then show_home() end
  return true
end

KEYS.receipt = function(k)
  if k == "select" then show_home() elseif k == "back" then (S.receipt_back or show_home)() end
  return true
end

KEYS.message = function(k)
  if k == "select" and S.on_select then S.on_select()
  elseif k == "back" then show_home() end
  return true
end

function on_key(k)
  local scr = S.screen
  if scr == "loading" or scr == "placing" then
    if k == "back" then return false end
    return true
  end
  local f = KEYS[scr]
  if f then return f(k) end
  return false
end

function on_tick(ms)
  if xor_on() then xor_tick(ms) end
  -- Lavender breathing on the LEDs while the wallet has the order.
  if (S.screen == "scan" or S.screen == "sending") and S.breathe and led then
    S.breathe = (S.breathe + ms) % 2400
    local t = S.breathe < 1200 and S.breathe or 2400 - S.breathe
    local v = t * 255 // 1200
    led.fill(v * 0xAB // 255 // 3, v * 0x9F // 255 // 3, v * 0xF2 // 255 // 3)
  end
end

function on_exit()
  if led then led.off() end
end

if not (http and json and storage and ui.canvas) then
  message("Update Solana OS", "XORR needs 2.1 or later")
else
  -- With "mesh", opening the app moves the radio to the mesh channel. If Wi-Fi isn't joined on that channel the
  -- server would go quiet, so give the radio back to Wi-Fi: sharing then says to join the event Wi-Fi.
  if mesh and mesh.info and mesh.pause then
    local i = mesh.info()
    if i and not i.online and not i.paused then mesh.pause() end
  end
  show_home()
  timer.every(30000, poll_prices)
  timer.every(10000, poll_handoff)
  timer.every(3000, poll_pending)
end
