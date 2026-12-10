-- XORR on the Breakpoint badge: pick a market, pick buy or sell and a dollar amount, then
-- scan the badge's QR with Phantom or Solflare. The wallet signs a real Jupiter swap on
-- Solana mainnet; the badge watches the chain and lights up when it fills.
-- The badge never holds a key: every trade is signed in the player's own wallet.
local api = require("lib.api")

-- XORR colours (dark): black ground, one lavender accent, green and red only for numbers and sides.
local C = {
  bg = 0x0A0A0C, panel = 0x1A1822, lav = 0xAB9FF2, ink = 0x160F33,
  text = 0xFFFFFF, dim = 0x8A8798, green = 0x3DDC97, red = 0xFF5C7A,
}
local GHOST = {
  "....vvvv....",
  "..vvvvvvvv..",
  ".vvvvvvvvvv.",
  ".vkkvvvvkkv.",
  "vvkkvvvvkkvv",
  "vvvvvvvvvvvv",
  "vvvvvvvvvvvv",
  "vvvvvvvvvvvv",
  "vvvvvvvvvvvv",
  "v.vv.vv.vv.v",
}
local GHOST_PAL = {palette = {v = C.lav, k = C.ink}}

local TABS = {
  {key = "stock", name = "Stocks"},
  {key = "crypto", name = "Crypto"},
  {key = "meme", name = "Memes"},
  {key = "wallet", name = "Wallet"},
}
local AMOUNTS = {1, 2, 5, 10, 25, 50, 100}

local S = {
  screen = nil,
  tab = storage.get("tab") or 1,
  pick = {},                    -- selected row per tab
  markets = nil,                -- from the server: {s, n, k, p, c}
  side = storage.get("side") or "buy",
  amt = storage.get("amt") or 3, -- index into AMOUNTS ($5)
  wallet = storage.get("wallet"),
  order = nil,
  timers = {},
  breathe = nil,
}

---------------------------------------------------------------- helpers

local function stop_timers()
  for _, id in ipairs(S.timers) do timer.cancel(id) end
  S.timers = {}
  S.breathe = nil
end

local function every(ms, fn) S.timers[#S.timers + 1] = timer.every(ms, fn) end

local function leds(r, g, b)
  if led then led.fill(r, g, b) end
end

local function fresh(screen)
  stop_timers()
  ui.clear()
  ui.bg(C.bg)
  S.screen = screen
end

local function label(x, y, text, size, color, w, align)
  return ui.label(x, y, text, {size = size or 14, color = color or C.text, w = w, align = align or (w and "left" or nil)})
end

local function pill(x, y, w, h, text, on, fill)
  ui.rect(x, y, w, h, {color = on and (fill or C.lav) or C.panel, radius = h // 2})
  return label(x, y + (h - 20) // 2 + 2, text, 14, on and C.ink or C.dim, w, "center")
end

local function header(title)
  ui.image(10, 8, GHOST, {scale = 2, palette = GHOST_PAL.palette})
  label(40, 5, title or "XORR", 20, C.text)
  if not title then ui.rect(98, 12, 7, 7, {color = C.green, radius = 4}) end
end

local function change_text(c)
  if c == nil or c == json.null then return "", C.dim end
  local up = c >= 0
  return string.format("%s%.2f%%", up and "+" or "", c), up and C.green or C.red
end

local function short(addr) return addr:sub(1, 4) .. ".." .. addr:sub(-4) end

local function tab_markets()
  local key, out = TABS[S.tab].key, {}
  for _, m in ipairs(S.markets or {}) do
    if m.k == key then out[#out + 1] = m end
  end
  return out
end

-- A short message screen: the ghost, a title, one line, and what SELECT does.
local show_home
local function message(title, line, retry)
  fresh("message")
  ui.image(136, 24, GHOST, {scale = 4, palette = GHOST_PAL.palette})
  label(0, 80, title, 20, C.text, ui.W, "center")
  label(0, 110, line or "", 14, C.dim, ui.W, "center")
  pill(100, 150, 120, 36, retry and "Retry" or "Back", true)
  ui.hint("SELECT " .. (retry and "retry" or "back") .. "   CANCEL exit")
  S.on_select = retry or show_home
end

---------------------------------------------------------------- home: markets and wallet

local function load_markets(cb)
  api.markets(function(ok, body, line)
    if not ok then return cb(false, body, line) end
    S.markets = body.m
    cb(true)
  end)
end

local draw_home

local function draw_wallet_tab()
  if not S.wallet then
    ui.image(136, 52, GHOST, {scale = 4, palette = GHOST_PAL.palette})
    label(0, 108, "No wallet yet", 20, C.text, ui.W, "center")
    label(0, 136, "Trade once to link it", 14, C.dim, ui.W, "center")
    return
  end
  label(16, 40, "Wallet " .. short(S.wallet), 14, C.dim)
  local total = label(16, 60, "...", 32, C.text)
  local rows = {}
  for i = 1, 3 do
    local y = 124 + (i - 1) * 26
    rows[i] = {
      sym = label(18, y + 4, "", 14, C.text),
      amt = label(110, y + 5, "", 12, C.dim, 100, "right"),
      usd = label(214, y + 4, "", 14, C.text, 90, "right"),
    }
  end
  api.wallet(S.wallet, function(ok, body, line)
    if S.screen ~= "home" or TABS[S.tab].key ~= "wallet" then return end
    if not ok then total:text(body) return end
    total:text("$" .. body.t)
    for i = 1, 3 do
      local r = body.r[i]
      rows[i].sym:text(r and r.s or "")
      rows[i].amt:text(r and r.a or "")
      rows[i].usd:text(r and ("$" .. r.v) or "")
    end
    if #body.r == 0 then rows[1].sym:text("Empty") end
  end)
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

  -- Hero: the selected market.
  label(16, 38, m.s .. "  " .. m.n, 14, C.dim)
  label(16, 58, "$" .. m.p, 32, C.text)
  label(16, 98, ct ~= "" and (ct .. " today") or "", 14, cc)

  -- Three rows around the selection.
  local first = math.max(1, math.min(sel - 1, #list - 2))
  for i = first, math.min(first + 2, #list) do
    local y = 124 + (i - first) * 26
    local row = list[i]
    local on = i == sel
    if on then ui.rect(8, y, 304, 24, {color = C.panel, radius = 8}) end
    label(18, y + 4, row.s, 14, on and C.lav or C.text)
    label(120, y + 4, "$" .. row.p, 14, C.text, 110, "right")
    local t, col = change_text(row.c)
    label(238, y + 5, t, 12, col, 66, "right")
  end
end

draw_home = function()
  fresh("home")
  header()
  -- Tab name and page dots, top right.
  label(150, 8, TABS[S.tab].name, 14, C.lav, 120, "right")
  for i = 1, #TABS do
    ui.rect(278 + (i - 1) * 9, 15, 5, 5, {color = i == S.tab and C.lav or C.panel, radius = 3})
  end
  if TABS[S.tab].key == "wallet" then
    draw_wallet_tab()
    ui.hint("L/R tabs   SELECT refresh   CANCEL exit")
  else
    draw_market_tab()
    ui.hint("UP/DOWN pick   L/R tabs   SELECT trade")
    -- Prices refresh every 20 s while a market tab is up.
    every(20000, function()
      if S.screen ~= "home" then return end
      load_markets(function(ok) if ok and S.screen == "home" and TABS[S.tab].key ~= "wallet" then draw_home() end end)
    end)
  end
end

show_home = function()
  leds(0, 0, 0)
  if S.markets then
    draw_home()
  else
    fresh("loading")
    header()
    label(0, 100, "Loading prices", 14, C.dim, ui.W, "center")
    load_markets(function(ok, title, line)
      if not ok then return message(title, line, show_home) end
      draw_home()
    end)
  end
end

---------------------------------------------------------------- trade ticket

local function market_by_sym(sym)
  for _, m in ipairs(S.markets or {}) do if m.s == sym then return m end end
end

local show_ticket, show_scan, show_filled

show_ticket = function(sym)
  fresh("ticket")
  S.sym = sym
  local m = market_by_sym(sym)
  local usd = AMOUNTS[S.amt]
  local buy = S.side == "buy"

  label(16, 6, (buy and "Buy " or "Sell ") .. m.s, 20, C.text)
  label(150, 10, "$" .. m.p, 14, C.dim, 154, "right")

  label(0, 40, "Amount", 12, C.dim, ui.W, "center")
  label(0, 56, "$" .. usd, 32, C.text, ui.W, "center")
  local price = tonumber(m.p) or 0
  local est
  if buy and price > 0 then
    local units = usd / price
    est = string.format(units >= 1 and "%.2f %s" or "%.4f %s", units, m.s)
  else
    est = usd .. " USDC"
  end
  label(0, 96, "about " .. est, 14, C.dim, ui.W, "center")

  pill(16, 136, 138, 40, "Buy", buy, C.green)
  pill(166, 136, 138, 40, "Sell", not buy, C.red)
  ui.hint("UP/DOWN amount   L/R side   SELECT go")
end

local function place()
  local sym, side, usd = S.sym, S.side, AMOUNTS[S.amt]
  fresh("placing")
  header()
  label(0, 100, "Making your order", 14, C.dim, ui.W, "center")
  api.order(sym, side, usd, function(ok, body, line)
    if S.screen ~= "placing" then return end
    if not ok then return message(body, line, place) end
    S.order = {id = body.id, url = body.url, ref = body.ref, sym = sym, side = side, usd = usd, est = body.est, st = "waiting"}
    show_scan()
  end)
end

---------------------------------------------------------------- scan with the wallet

local STATE_TEXT = {
  waiting = {"Scan to sign", C.dim},
  scanned = {"Approve in wallet", C.lav},
  sent = {"Landing on chain", C.lav},
}

show_scan = function()
  fresh("scan")
  local o = S.order
  if not ui.qr then return message("Update Solana OS", "Needs 0.5.3 or later") end
  ui.qr(8, 11, 180, o.url)
  label(198, 12, "Scan with", 12, C.dim)
  label(198, 26, "your wallet", 14, C.text)
  label(198, 62, (o.side == "buy" and "Buy $" or "Sell $") .. o.usd, 20, o.side == "buy" and C.green or C.red)
  label(198, 88, o.sym, 20, C.lav)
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
      if body.w and body.w ~= json.null then
        o.wallet = body.w
        if S.wallet ~= body.w then S.wallet = body.w; storage.set("wallet", body.w) end
      end
      if body.st == "filled" then
        o.sig, o.slot, o.got, o.gave = body.sig, body.slot, body.got, body.gave
        return show_filled()
      elseif body.st == "failed" then
        leds(80, 0, 10)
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

local function receipt()
  fresh("receipt")
  local o = S.order
  ui.qr(70, 11, 180, "https://solscan.io/tx/" .. o.sig)
  label(0, 196 - 4, "Solscan receipt", 12, C.dim, ui.W, "center")
  ui.hint("SELECT done   CANCEL back")
end

show_filled = function()
  fresh("filled")
  local o = S.order
  ui.image(136, 6, GHOST, {scale = 4, palette = GHOST_PAL.palette})
  label(0, 50, "Filled", 32, C.green, ui.W, "center")
  local got = (o.got and o.got ~= json.null) and ("+" .. o.got) or o.sym
  label(0, 90, got, 20, C.text, ui.W, "center")
  local gave = (o.gave and o.gave ~= json.null) and ("paid " .. o.gave) or ""
  label(0, 116, gave, 14, C.dim, ui.W, "center")
  local proof = label(0, 138, "Mainnet slot " .. tostring(o.slot or ""), 12, C.dim, ui.W, "center")
  pill(16, 162, 138, 34, "Receipt", false)
  pill(166, 162, 138, 34, "Done", true)
  ui.hint("LEFT receipt   SELECT done")

  -- The badge checks the signature with its own RPC (Triton), not only the server's word.
  if rpc and o.sig then
    rpc.call("getSignatureStatuses", {{o.sig}}, function(ok, r)
      if S.screen ~= "filled" then return end
      local s = ok and r and r.value and r.value[1]
      if s and s ~= json.null and s.err == json.null then
        proof:text("Confirmed on mainnet, slot " .. tostring(s.slot))
      end
    end)
  end

  -- A short green chase on the LEDs.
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

function on_key(k)
  local scr = S.screen
  if scr == "home" then
    local key = TABS[S.tab].key
    if k == "left" or k == "right" then
      S.tab = (S.tab - 1 + (k == "right" and 1 or -1)) % #TABS + 1
      storage.set("tab", S.tab)
      draw_home()
    elseif (k == "up" or k == "down") and key ~= "wallet" then
      local n = #tab_markets()
      local sel = (S.pick[S.tab] or 1) + (k == "down" and 1 or -1)
      S.pick[S.tab] = math.max(1, math.min(n, sel))
      draw_home()
    elseif k == "select" then
      if key == "wallet" then draw_home()
      else
        local list = tab_markets()
        local m = list[S.pick[S.tab] or 1]
        if m then show_ticket(m.s) end
      end
    elseif k == "back" then
      return false
    end
    return true
  elseif scr == "ticket" then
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
      show_home()
    end
    return true
  elseif scr == "scan" then
    if k == "back" then leds(0, 0, 0); show_home() end
    return true
  elseif scr == "filled" then
    if k == "left" then receipt()
    elseif k == "select" or k == "back" then show_home() end
    return true
  elseif scr == "receipt" then
    if k == "select" then show_home() elseif k == "back" then show_filled() end
    return true
  elseif scr == "message" then
    if k == "select" and S.on_select then S.on_select()
    elseif k == "back" then show_home() end
    return true
  elseif scr == "loading" or scr == "placing" then
    if k == "back" then return false end
    return true
  end
  return false
end

function on_tick(ms)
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

if not (http and json and storage) then
  message("Update Solana OS", "XORR needs 2.1 or later")
else
  show_home()
end
