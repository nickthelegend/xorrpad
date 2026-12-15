-- A Solana OS host for one Lua app, for tests: lua5.5 host.lua <app dir> <storage file>
--
-- It runs the app's own main.lua unchanged, in an environment with only what the badge gives an
-- app (docs/LUA_API.md), and enforces the badge's documented limits: 128 UI objects (one QR), 8
-- timers of >= 20 ms, 200 000 instructions per callback, 200-byte labels, label sizes 12/14/20/32,
-- 16 KB of storage, json.decode's 32-bit numbers, and no io/os/debug/load for the app.
--
-- It talks to the test (test/sim/badge.ts) over stdin/stdout, one line per message:
--   test -> host: "key <k>", "tick <ms>", "res <id> <json {ok, res|err}>", "mesh <from> <name> <json>", "quit"
--   host -> test: "@http <id> <json>", "@rpc <id> <json>", "@screen <json>", "@led <json>",
--                 "@print <text>", "@error <text>", "@exit", "@idle"
-- The network is the test's: the app's http and rpc calls go out as @http/@rpc, and their
-- answers come back as "res" lines, in virtual time.

local APP_DIR, STORE = arg[1], arg[2]
local stdout = io.stdout

local function emit(kind, payload)
  stdout:write("@", kind, payload and (" " .. payload) or "", "\n")
  stdout:flush()
end

---------------------------------------------------------------- json (the badge's rules)

local json = {}
json.null = setmetatable({}, {__tostring = function() return "null" end, __name = "json.null"})

local function f32(x) return (string.unpack("f", string.pack("f", x))) end
local INT_MAX, INT_MIN = 2147483647, -2147483648

local function esc(s)
  return '"' .. s:gsub('[%c"\\]', function(c)
    local m = {['"'] = '\\"', ['\\'] = '\\\\', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t'}
    return m[c] or string.format("\\u%04x", c:byte())
  end) .. '"'
end

local function encode(v, depth)
  depth = depth or 0
  if depth > 32 then error("json.encode: too deep") end
  local t = type(v)
  if v == nil or v == json.null then return "null"
  elseif t == "boolean" then return tostring(v)
  elseif t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then error("json.encode: bad number") end
    if math.type(v) == "integer" then return tostring(v) end
    if v == math.floor(v) and math.abs(v) < 1e15 then return string.format("%d", v) end
    return string.format("%.7g", v)
  elseif t == "string" then return esc(v)
  elseif t == "table" then
    local n = #v
    if n > 0 or next(v) == nil then
      local out = {}
      for i = 1, n do out[i] = encode(v[i], depth + 1) end
      return "[" .. table.concat(out, ",") .. "]"
    end
    local keys = {}
    for k in pairs(v) do keys[#keys + 1] = tostring(k) end
    table.sort(keys)
    local out = {}
    for _, k in ipairs(keys) do out[#out + 1] = esc(k) .. ":" .. encode(v[k], depth + 1) end
    return "{" .. table.concat(out, ",") .. "}"
  end
  error("json.encode: can't encode a " .. t)
end

local function decode(s)
  local i = 1
  local function ws() i = s:find("[^ \t\r\n]", i) or #s + 1 end
  local value
  local function str()
    local out, j = {}, i + 1
    while true do
      local c = s:sub(j, j)
      if c == "" then error("unterminated string") end
      if c == '"' then i = j + 1; return table.concat(out) end
      if c == "\\" then
        local e = s:sub(j + 1, j + 1)
        local m = {b = "\b", f = "\f", n = "\n", r = "\r", t = "\t", ['"'] = '"', ["\\"] = "\\", ["/"] = "/"}
        if e == "u" then
          local cp = tonumber(s:sub(j + 2, j + 5), 16)
          if cp >= 0xD800 and cp <= 0xDBFF and s:sub(j + 6, j + 7) == "\\u" then
            local lo = tonumber(s:sub(j + 8, j + 11), 16)
            cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00)
            j = j + 6
          end
          out[#out + 1] = utf8.char(cp); j = j + 6
        else
          out[#out + 1] = m[e] or error("bad escape"); j = j + 2
        end
      else
        out[#out + 1] = c; j = j + 1
      end
    end
  end
  value = function()
    ws()
    local c = s:sub(i, i)
    if c == "{" then
      local t = {}; i = i + 1; ws()
      if s:sub(i, i) == "}" then i = i + 1; return t end
      while true do
        ws(); if s:sub(i, i) ~= '"' then error("expected a key") end
        local k = str(); ws()
        if s:sub(i, i) ~= ":" then error("expected :") end
        i = i + 1; t[k] = value(); ws()
        local d = s:sub(i, i); i = i + 1
        if d == "}" then return t elseif d ~= "," then error("expected , or }") end
      end
    elseif c == "[" then
      local t, n = {}, 0; i = i + 1; ws()
      if s:sub(i, i) == "]" then i = i + 1; return t end
      while true do
        n = n + 1; t[n] = value(); ws()
        local d = s:sub(i, i); i = i + 1
        if d == "]" then return t elseif d ~= "," then error("expected , or ]") end
      end
    elseif c == '"' then return str()
    elseif s:sub(i, i + 3) == "true" then i = i + 4; return true
    elseif s:sub(i, i + 4) == "false" then i = i + 5; return false
    elseif s:sub(i, i + 3) == "null" then i = i + 4; return json.null
    else
      local num = s:match("^-?%d+%.?%d*[eE]?[-+]?%d*", i)
      if not num or num == "" then error("unexpected '" .. c .. "'") end
      i = i + #num
      local n = tonumber(num)
      -- The badge's Lua: 32-bit integers, 32-bit floats. A bigger whole number becomes a float.
      if math.type(n) == "integer" and n >= INT_MIN and n <= INT_MAX then return n end
      return f32(n + 0.0)
    end
  end
  local ok, v = pcall(function() local r = value(); ws(); if i <= #s then error("trailing data") end; return r end)
  if ok then return v end
  return nil, tostring(v)
end

json.encode = function(v) local ok, r = pcall(encode, v); if ok then return r end; return nil, r end
json.decode = function(s) if type(s) ~= "string" then return nil, "not a string" end; return decode(s) end

---------------------------------------------------------------- virtual clock, budget, errors

local now = 0
local dead = false

local function die(msg)
  if dead then return end
  dead = true
  emit("error", (tostring(msg):gsub("\n", " ")))
end

-- 200 000 VM instructions per callback (the count hook fires once that many have run).
local function guarded(fn, ...)
  if dead or not fn then return end
  debug.sethook(function() error("Script took too long", 2) end, "", 200000)
  local res = table.pack(xpcall(fn, function(e) return tostring(e) end, ...))
  debug.sethook()
  if not res[1] then die(res[2]); return end
  return table.unpack(res, 2, res.n)
end

---------------------------------------------------------------- ui

local THEME = {text = true, dim = true, bg = true, panel = true, border = true, purple = true, green = true,
  pink = true, lpurple = true, blue = true, aqua = true, lime = true, yellow = true, orange = true}
local function color_ok(c, where)
  if c == nil or (type(c) == "number" and c >= 0 and c <= 0xFFFFFF) or THEME[c] then return c end
  error(where .. ": bad colour " .. tostring(c), 3)
end

local objs, seq = {}, 0
local hint, bg, toast = nil, nil, nil
local function live_count() local n = 0; for _ in pairs(objs) do n = n + 1 end; return n end

local Obj = {}
Obj.__index = Obj
function Obj:pos(x, y) self.x, self.y = x, y end
function Obj:show(b) self.show_ = b and true or false end
function Obj:remove() objs[self.id] = nil end
function Obj:color(c) self.c = color_ok(c, self.k .. ":color") end
function Obj:size(w, h) self.w, self.h = w, h end
function Obj:text(t)
  t = tostring(t)
  if self.k == "qr" then
    if #t > 256 then error("qr:text: over 256 bytes", 2) end
  elseif #t > 200 then t = t:sub(1, 197) .. "..." end
  self.t = t
end
function Obj:set(src) self.src = src end
function Obj:scale(n) self.scale_ = n end

local function new(kind, x, y, fields)
  if live_count() >= 128 then error("ui." .. kind .. ": the badge is low on memory (128 objects)", 3) end
  if type(x) ~= "number" or type(y) ~= "number" then error("ui." .. kind .. ": x and y must be numbers", 3) end
  seq = seq + 1
  local o = setmetatable(fields, Obj)
  o.id, o.k, o.x, o.y, o.show_, o.z = seq, kind, x, y, true, seq
  objs[seq] = o
  return o
end

local SIZES = {[12] = true, [14] = true, [20] = true, [32] = true}

local function png_size(path)
  local f = io.open(APP_DIR .. "/" .. path, "rb")
  if not f then return nil end
  local head = f:read(24); f:close()
  if not head or head:sub(1, 8) ~= "\137PNG\r\n\26\n" then return nil end
  return string.unpack(">I4I4", head, 17)
end

local Img = {}
Img.__index = Img
function Img:size() return self.w, self.h end

local function image_src(src, where)
  if type(src) == "table" and getmetatable(src) == Img then return src.path end
  if type(src) == "string" then
    if src:find("^/") or src:find("%.%.") then error(where .. ": bad path " .. src, 3) end
    if not png_size(src) then error(where .. ": can't read " .. src, 3) end
    return src
  end
  if type(src) == "table" then return "(rows)" end
  error(where .. ": bad image", 3)
end

local ui = {W = 320, H = 218}
function ui.bg(c) bg = color_ok(c, "ui.bg") end
function ui.label(x, y, text, o)
  o = o or {}
  local size = o.size or 14
  if not SIZES[size] then error("ui.label: size must be 12, 14, 20 or 32", 2) end
  if o.align and o.align ~= "left" and not o.w then error("ui.label: align needs w", 2) end
  local l = new("label", x, y, {s = size, c = color_ok(o.color, "ui.label"), w = o.w, a = o.align})
  l:text(text == nil and "" or text)
  return l
end
function ui.rect(x, y, w, h, o)
  o = o or {}
  return new("rect", x, y, {w = w, h = h, c = color_ok(o.color, "ui.rect"), r = o.radius})
end
function ui.qr(x, y, size, text)
  for _, v in pairs(objs) do if v.k == "qr" then error("ui.qr: one QR code at a time", 2) end end
  if size < 25 or size > 218 then error("ui.qr: size 25..218", 2) end
  local q = new("qr", x, y, {w = size, h = size})
  q:text(text)
  return q
end
function ui.load(src)
  local path = image_src(src, "ui.load")
  local w, h = png_size(path)
  return setmetatable({path = path, w = w, h = h}, Img)
end
function ui.image(x, y, src, o)
  local path = image_src(src, "ui.image")
  return new("image", x, y, {src = path, scale_ = (o and o.scale) or 1})
end
function ui.canvas(x, y, w, h, o)
  o = o or {}
  local scale = o.scale or 1
  if w < 1 or h < 1 or w > 1024 or h > 1024 then error("ui.canvas: 1..1024 pixels a side", 2) end
  local c = new("canvas", x, y, {w = w * scale, h = h * scale, cw = w, ch = h, ops = 0, px = {}})
  local function put(px, py, col)
    if px >= 0 and py >= 0 and px < w and py < h then c.px[py * w + px] = col end
  end
  function c:clear(col) self.px = {}; self.ops = self.ops + 1 end
  function c:pixel(px, py, col) color_ok(col, "canvas:pixel"); put(px, py, col); self.ops = self.ops + 1 end
  function c:rect(rx, ry, rw, rh, col)
    color_ok(col, "canvas:rect")
    for yy = ry, ry + rh - 1 do for xx = rx, rx + rw - 1 do put(xx, yy, col) end end
    self.ops = self.ops + 1
  end
  function c:line(x1, y1, x2, y2, col)
    color_ok(col, "canvas:line")
    local dx, dy = math.abs(x2 - x1), -math.abs(y2 - y1)
    local sx, sy = x1 < x2 and 1 or -1, y1 < y2 and 1 or -1
    local err = dx + dy
    while true do
      put(x1, y1, col)
      if x1 == x2 and y1 == y2 then break end
      local e2 = 2 * err
      if e2 >= dy then err = err + dy; x1 = x1 + sx end
      if e2 <= dx then err = err + dx; y1 = y1 + sy end
    end
    self.ops = self.ops + 1
  end
  function c:get(px, py) return c.px[py * w + px] end
  function c:image() self.ops = self.ops + 1 end
  return c
end
function ui.hint(t) hint = tostring(t) end
function ui.toast(t) toast = tostring(t) end
function ui.clear() objs = {}; hint = nil end

---------------------------------------------------------------- timers

local timers, tseq = {}, 0
local timer = {}
local function add_timer(ms, fn, rep)
  if type(fn) ~= "function" then error("timer: needs a function", 3) end
  local n = 0; for _ in pairs(timers) do n = n + 1 end
  if n >= 8 then error("timer: 8 timers at a time", 3) end
  if ms < 20 then error("timer: at least 20 ms", 3) end
  tseq = tseq + 1
  timers[tseq] = {at = now + ms, ms = ms, fn = fn, rep = rep}
  return tseq
end
function timer.after(ms, fn) return add_timer(ms, fn, false) end
function timer.every(ms, fn) return add_timer(ms, fn, true) end
function timer.cancel(id) timers[id] = nil end

---------------------------------------------------------------- led, storage, sys, badge

local leds = {}
for i = 1, 8 do leds[i] = 0 end
local led = {count = 8}
local function chan(v) return math.max(0, math.min(255, math.floor(v))) end
function led.set(i, r, g, b) if i >= 1 and i <= 8 then leds[i] = (chan(r) << 16) | (chan(g) << 8) | chan(b) end end
function led.hex(i, c) if i >= 1 and i <= 8 then leds[i] = c & 0xFFFFFF end end
function led.fill(r, g, b) for i = 1, 8 do led.set(i, r, g, b) end end
function led.off() for i = 1, 8 do leds[i] = 0 end end

local store = {}
do
  local f = STORE and io.open(STORE, "r")
  if f then store = decode(f:read("a")) or {}; f:close() end
end
local function save_store()
  local s = encode(store)
  if #s > 16384 then error("storage: over 16 KB", 3) end
  if STORE then local f = io.open(STORE, "w"); f:write(s); f:close() end
end
local storage = {}
function storage.get(k) local v = store[k]; if v == json.null then return nil end; return v end
function storage.set(k, v) store[k] = v; save_store() end
function storage.remove(k) store[k] = nil; save_store() end

local exiting = false
local sys = {}
function sys.millis() return now end
function sys.time() return os.time() end
function sys.battery() return nil end
function sys.keys() return {} end
function sys.memory() return {used = math.floor(collectgarbage("count") * 1024), max = 6291456} end
function sys.exit() exiting = true end
local badge = {}
function badge.id() return "S1M001" end
function badge.owner() return "@sim" end
function badge.online() return true end

---------------------------------------------------------------- http, rpc (through the test)

local pending, rseq = {}, 0
local function npending() local n = 0; for _ in pairs(pending) do n = n + 1 end; return n end

local function request(kind, payload, cb)
  if type(cb) ~= "function" then error(kind .. ": needs a callback", 3) end
  if npending() >= 16 then return guarded(cb, false, "busy") end
  rseq = rseq + 1
  pending[rseq] = cb
  emit(kind, rseq .. " " .. encode(payload))
end

local function check_url(url)
  if type(url) ~= "string" or not url:find("^https://") or url:find("%s") then
    error("http: the url must start with https:// and have no spaces", 3)
  end
end

local function body_of(body, headers)
  if type(body) == "table" then
    headers = headers or {}
    headers["Content-Type"] = headers["Content-Type"] or "application/json"
    return encode(body), headers
  end
  return body, headers
end

local http = {}
function http.get(url, a, b)
  local headers, cb = a, b
  if type(a) == "function" then headers, cb = nil, a end
  check_url(url)
  request("http", {method = "GET", url = url, headers = headers}, cb)
end
function http.post(url, body, a, b)
  local headers, cb = a, b
  if type(a) == "function" then headers, cb = nil, a end
  check_url(url)
  local text; text, headers = body_of(body, headers)
  request("http", {method = "POST", url = url, headers = headers, body = text}, cb)
end
function http.request(t, cb)
  check_url(t.url)
  local text, headers = body_of(t.body, t.headers)
  request("http", {method = t.method or (text and "POST" or "GET"), url = t.url, headers = headers, body = text}, cb)
end

local rpc = {}
function rpc.call(method, params, a, b)
  local opts, cb = a, b
  if type(a) == "function" then opts, cb = nil, a end
  request("rpc", {method = method, params = params or {}, cluster = opts and opts.cluster or "mainnet"}, cb)
end

---------------------------------------------------------------- mesh: what the app sends goes to the test; the test delivers messages from "other badges"
local mesh = {}
local mesh_peers, mesh_paused = {}, false
function mesh.nearby() return mesh_peers end
function mesh.info() return {channel = 6, band = "2.4", online = true, paused = mesh_paused, event = 6, scanning = false} end
function mesh.pause() mesh_paused = true end
function mesh.resume() mesh_paused = false end
function mesh.send(to, msg)
  if mesh_paused then return nil, "paused" end
  local s = encode(msg)
  if #s > 200 then error("mesh: message over 200 bytes", 2) end
  emit("mesh", tostring(to) .. " " .. s)
  return true
end

---------------------------------------------------------------- the app's environment

local env = {}
for _, k in ipairs({"assert", "error", "ipairs", "next", "pairs", "pcall", "select", "tonumber", "tostring",
  "type", "xpcall", "getmetatable", "setmetatable", "rawequal", "rawget", "rawlen", "rawset", "string", "table",
  "math", "utf8", "coroutine"}) do env[k] = _G[k] end
env._G, env._VERSION = env, _VERSION
env.print = function(...)
  local parts = {}
  for i = 1, select("#", ...) do parts[#parts + 1] = tostring((select(i, ...))) end
  emit("print", table.concat(parts, "\t"))
end
env.collectgarbage = function(opt) if opt == "count" then return collectgarbage("count") end; error("collectgarbage: only \"count\"", 2) end
env.ui, env.timer, env.led, env.storage, env.sys, env.badge, env.json, env.http, env.rpc, env.mesh =
  ui, timer, led, storage, sys, badge, json, http, rpc, mesh

local loaded = {}
local function load_file(path)
  local f = io.open(APP_DIR .. "/" .. path, "r")
  if not f then return nil end
  local src = f:read("a"); f:close()
  local chunk, err = load(src, "@" .. path, "t", env)
  if not chunk then error(err, 0) end
  return chunk
end
env.require = function(name)
  if loaded[name] ~= nil then return loaded[name] end
  local chunk = load_file((name:gsub("%.", "/")) .. ".lua")
  if not chunk then error("module '" .. name .. "' not found", 2) end
  local v = chunk()
  loaded[name] = v == nil and true or v
  return loaded[name]
end
env.fs = {
  exists = function(p) local f = io.open(APP_DIR .. "/" .. p, "r"); if f then f:close() return true end return false end,
  read = function(p) local f = io.open(APP_DIR .. "/" .. p, "rb"); if not f then return nil, "not found" end; local s = f:read("a"); f:close(); return s end,
}

---------------------------------------------------------------- screen and LED snapshots

local last_screen, last_leds = nil, nil
local function flush()
  local list = {}
  for _, o in pairs(objs) do
    if o.show_ then
      local painted, pix
      if o.k == "canvas" then
        -- The painted pixels as flat {index, colour, ...}, so a page can draw what the badge's canvas holds.
        painted, pix = 0, {}
        for i, col in pairs(o.px) do painted = painted + 1; pix[#pix + 1] = i; pix[#pix + 1] = col end
      end
      list[#list + 1] = {k = o.k, x = o.x, y = o.y, w = o.w, h = o.h, t = o.t, c = o.c, s = o.s, a = o.a, r = o.r, src = o.src, z = o.z,
        painted = painted, cw = o.cw, pix = pix}
    end
  end
  table.sort(list, function(a, b) return a.z < b.z end)
  for _, o in ipairs(list) do o.z = nil end
  local s = encode({objs = list, hint = hint, bg = bg, toast = toast, n = live_count()})
  if s ~= last_screen then last_screen = s; emit("screen", s) end
  toast = nil
  local l = encode(leds)
  if l ~= last_leds then last_leds = l; emit("led", l) end
end

local function exit_app()
  guarded(env.on_exit)
  led.off(); flush()
  emit("exit")
  dead = true
end

---------------------------------------------------------------- run

do
  local chunk = load_file("main.lua")
  if not chunk then die("no main.lua") else guarded(chunk) end
end
flush()
emit("idle")

local function run_timers_until(t)
  while not dead do
    local id, due = nil, nil
    for k, v in pairs(timers) do
      if v.at <= t and (not due or v.at < due.at or (v.at == due.at and k < id)) then id, due = k, v end
    end
    if not due then break end
    now = due.at
    if due.rep then due.at = due.at + due.ms else timers[id] = nil end
    guarded(due.fn)
  end
end

for line in io.lines() do
  if dead then break end
  local cmd, rest = line:match("^(%S+)%s?(.*)$")
  if cmd == "key" then
    local k = rest
    local handled = guarded(env.on_key, k, false)
    if k == "back" and not handled and not dead then exit_app() end
  elseif cmd == "tick" then
    local target = now + tonumber(rest)
    while now < target and not dead do
      local step = math.min(30, target - now)
      local t1 = now + step
      run_timers_until(t1)
      now = t1
      guarded(env.on_tick, step)
    end
  elseif cmd == "res" then
    local id, payload = rest:match("^(%d+) (.*)$")
    id = tonumber(id)
    local cb = pending[id]
    pending[id] = nil
    if cb then
      local r = decode(payload)
      if r.ok then guarded(cb, true, r.res) else guarded(cb, false, r.err) end
    end
  elseif cmd == "mesh" then
    -- "mesh <from> <name> <json>": a message from another badge running this app (it joins nearby()).
    local from, name, payload = rest:match("^(%S+) (%S+) (.*)$")
    local seen = false
    for _, p in ipairs(mesh_peers) do if p.id == from then seen = true end end
    if not seen then mesh_peers[#mesh_peers + 1] = {id = from, name = name, level = 1, rssi = -50, kind = "badge", bridged = false} end
    guarded(env.on_mesh, from, decode(payload))
  elseif cmd == "quit" then
    exit_app()
  end
  if exiting and not dead then exit_app() end
  if not dead then flush() end
  emit("idle")
  if dead then break end
end
