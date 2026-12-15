-- XORR on the Breakpoint badge: tokenized stocks, SOL and memecoins on Solana mainnet. Pick a
-- market, look at its day, buy or sell a dollar amount, then scan the badge's QR with Phantom or
-- Solflare. The wallet signs a real Jupiter swap; the badge watches the chain, lights up when it
-- fills, and checks the signature with its own RPC. It also keeps price alerts (on the LEDs), your
-- wallet's holdings and your trades with their receipts. The first tab is XOR, the agent: it reads
-- CoinGecko's live trades, makes one small call at a time, and SELECT takes it with the same wallet flow.
-- The badge never holds a key: every trade is signed in the player's own wallet.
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
  {key = "stock", name = "Stocks"},
  {key = "crypto", name = "Crypto"},
  {key = "meme", name = "Memes"},
  {key = "wallet", name = "Wallet"},
  {key = "trades", name = "Trades"},
}
local AMOUNTS = {1, 2, 5, 10, 25, 50, 100}
local MAX_TRADES, MAX_ALERTS = 10, 6

local S = {
  screen = nil,
  tab = math.min(storage.get("tab") or 1, #TABS),
  pick = {},                    -- selected row per tab
  markets = nil,                -- from the server: {s, n, k, p, c}
  side = storage.get("side") or "buy",
  amt = storage.get("amt") or 3, -- index into AMOUNTS ($5)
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
}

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
      fired = {s = a.s, above = a.above, px = a.px, now = now}
    end
  end
  if not fired then return end
  save_alerts()
  leds_flash()
  local text = fired.s .. (fired.above and " above $" or " below $") .. fired.px
  if S.screen == "home" or S.screen == "market" or S.screen == "message" or S.screen == "alert" then
    message(text, "Now $" .. fmt_price(fired.now), function() show_market(fired.s) end, "View")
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
    if S.screen == "home" and key ~= "wallet" and key ~= "trades" and key ~= "xor" then draw_home()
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
  if a then label(180, 98, (a.above and "Alert > $" or "Alert < $") .. a.px, 12, C.lav, 124, "right") end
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
  if not S.wallet then
    ui.image(128, 44, art("mark-64"))
    label(0, 118, "No wallet yet", 20, C.text, ui.W, "center")
    label(0, 146, "Trade once to link it", 14, C.dim, ui.W, "center")
    return
  end
  label(16, 38, "Wallet " .. short(S.wallet), 14, C.dim)
  label(16, 58, S.wal and ("$" .. S.wal.t) or "...", 32, C.text)
  local list = wallet_rows()
  if S.wal and #list == 0 then label(18, 128, "Nothing here yet", 14, C.dim) end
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
  if not S.wallet then return end
  api.wallet(S.wallet, function(ok, body, line)
    if S.screen ~= "home" or TABS[S.tab].key ~= "wallet" then return end
    if not ok then
      if not S.wal then return message(body, line, function() show_home() end) end
      return ui.toast(body)
    end
    S.wal = body
    draw_home()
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
  label(16, 38, (t.side == "buy" and "Bought " or "Sold ") .. t.s .. "  " .. ago(t.t), 14, C.dim)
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
  ui.hint(call and "SELECT take the call   L/R tabs" or "L/R tabs   CANCEL exit")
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
  for i, a in ipairs(AMOUNTS) do if a == call.usd then S.amt = i end end
  S.side = "buy"
  show_ticket()
end

draw_home = function()
  fresh("home")
  header()
  draw_tabs()
  local key = TABS[S.tab].key
  S.xc = nil
  if key == "xor" then
    draw_xor_tab()
    every(3000, poll_xor)
    poll_xor()
  elseif key == "wallet" then
    draw_wallet_tab()
    ui.hint(#wallet_rows() > 0 and "UP/DOWN pick   SELECT sell   L/R tabs" or (S.wallet and "L/R tabs   SELECT refresh" or "L/R tabs   CANCEL exit"))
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
      if S.screen == "loading" then show_home() end
      check_alerts()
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
  -- The day's high and low on one line under the chart, never over it.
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
    hi:text("High $" .. tostring(body.h))
    lo:text("Low $" .. tostring(body.l))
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
  end
  local pct = S.alert_pct
  local target = now * (1 + pct / 100)
  label(0, 10, "Alert me when", 14, C.dim, ui.W, "center")
  label(0, 30, sym .. (pct > 0 and " goes above" or " goes below"), 20, C.text, ui.W, "center")
  label(0, 62, "$" .. fmt_price(target), 32, pct > 0 and C.green or C.red, ui.W, "center")
  label(0, 104, string.format("%+d%% from $%s", pct, m.p), 14, C.dim, ui.W, "center")
  label(0, 128, a and ("Now set: " .. (a.above and "above $" or "below $") .. a.px) or "The LEDs flash when it hits", 12, a and C.lav or C.dim, ui.W, "center")
  pill(100, 160, 120, 34, a and "Replace" or "Set alert", true)
  ui.hint("UP/DOWN price   SELECT set" .. (a and "   LEFT remove" or "") .. "   CANCEL back")
end

local function set_alert()
  local sym = S.sym
  local now = price(market_by_sym(sym))
  if not now then return end
  local pct = S.alert_pct
  local _, i = alert_for(sym)
  if i then table.remove(S.alerts, i) end
  if #S.alerts >= MAX_ALERTS then table.remove(S.alerts, 1) end
  S.alerts[#S.alerts + 1] = {s = sym, above = pct > 0, px = fmt_price(now * (1 + pct / 100))}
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
  local xc = S.xc -- taking XOR's call: its token, buy only
  local m = xc and {s = xc.sym, p = xc.px} or market_by_sym(sym)
  if not m then return show_home() end
  fresh("ticket")
  S.sym = sym
  local usd = AMOUNTS[S.amt]
  if xc then S.side = "buy" end
  local buy = S.side == "buy"

  label(16, 6, (buy and "Buy " or "Sell ") .. m.s, 20, C.text)
  label(150, 10, "$" .. m.p, 14, C.dim, 154, "right")

  label(0, 40, "Amount", 12, C.dim, ui.W, "center")
  label(0, 56, "$" .. usd, 32, C.text, ui.W, "center")
  local p = price(m) or 0
  local est
  if buy and p > 0 then
    local units = usd / p
    if units >= 1 then est = string.format("%.2f %s", units, m.s)
    elseif units >= 0.0001 then est = string.format("%.4f %s", units, m.s)
    else est = "under 0.0001 " .. m.s end
  else
    est = usd .. " USDC"
  end
  label(0, 96, "about " .. est, 14, C.dim, ui.W, "center")
  -- Where this amount sits among the steps (UP/DOWN moves it).
  local x0 = 160 - (#AMOUNTS * 12 - 6) // 2
  for i = 1, #AMOUNTS do ui.rect(x0 + (i - 1) * 12, 120, 6, 6, {color = i == S.amt and C.lav or C.panel, radius = 3}) end

  pill(16, 136, 138, 40, "Buy", buy, C.green)
  if xc then
    pill(166, 136, 138, 40, "XOR call", false)
    ui.hint("UP/DOWN amount   SELECT go   CANCEL back")
    return
  end
  pill(166, 136, 138, 40, "Sell", not buy, C.red)
  ui.hint("UP/DOWN amount   L/R side   SELECT go")
end

local function place()
  local sym, side, usd, xc = S.sym, S.side, AMOUNTS[S.amt], S.xc
  fresh("placing")
  header()
  ui.image(128, 56, art("mark-64"))
  label(0, 132, xc and "Making your order for XOR's call" or "Making your order", 14, C.dim, ui.W, "center")
  local function placed(ok, body, line)
    if S.screen ~= "placing" then return end
    if not ok then return message(body, line, place) end
    S.order = {id = body.id, url = body.url, ref = body.ref, sym = xc and xc.sym or sym, side = side, usd = usd, est = body.est, st = "waiting", xor = xc and xc.id}
    show_scan()
  end
  if xc then api.xorder(xc.id, usd, placed) else api.order(sym, side, usd, placed) end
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
  label(198, 62, (o.side == "buy" and "Buy $" or "Sell $") .. o.usd, 20, o.side == "buy" and C.green or C.red)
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
    storage.set("tab", S.tab)
    draw_home()
    if TABS[S.tab].key == "wallet" then fetch_wallet() end
  elseif k == "up" or k == "down" then
    if key == "xor" then return true end
    if key == "wallet" then move(k, #wallet_rows())
    elseif key == "trades" then move(k, #S.trades)
    else move(k, #tab_markets()) end
  elseif k == "select" then
    if key == "xor" then
      take_xor_call()
    elseif key == "wallet" then
      local r = wallet_rows()[S.pick[S.tab] or 1]
      if r and r.s ~= "USDC" and market_by_sym(r.s) then S.side = "sell"; show_ticket(r.s) else fetch_wallet() end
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
  elseif k == "left" and alert_for(S.sym) then remove_alert()
  elseif k == "back" then S.alert_sym = nil; show_market(S.sym) end
  return true
end

KEYS.ticket = function(k)
  if S.xc and (k == "left" or k == "right") then return true end
  if S.xc and k == "back" then S.xc = nil; show_home(); return true end
  if k == "up" or k == "down" then
    S.amt = math.max(1, math.min(#AMOUNTS, S.amt + (k == "up" and 1 or -1)))
    storage.set("amt", S.amt)
    show_ticket(S.sym)
  elseif k == "left" or k == "right" then
    S.side = k == "left" and "buy" or "sell"
    storage.set("side", S.side)
    show_ticket(S.sym)
  elseif k == "select" then
    place()
  elseif k == "back" then
    show_market(S.sym)
  end
  return true
end

KEYS.scan = function(k)
  if k == "back" then leds_off(); show_home() end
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
  if S.screen == "scan" and S.breathe and led then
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
  show_home()
  timer.every(30000, poll_prices)
end
