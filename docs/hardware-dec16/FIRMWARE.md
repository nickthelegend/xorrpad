# Firmware fixes, Dec 16 (xorrpad, ESP32-S3)

Compiled and tested on the Mac only. Nothing was flashed: the pad is unplugged and stays that way until Nick
flashes it (command at the end). `$S` is the session scratchpad (`/private/tmp/claude-501/s/958497572622/scratchpad`),
`$H` is `/Volumes/Extreme SSD/Projects/grokbot/films/xorrpad-dec15/hw`.

## 1. The pad rebooted every 4 to 7 minutes

**Evidence.** Six core dumps from the Dec 15 bench (`$S/coredump.bin` … `coredump6.bin`, decoded with
`esp-coredump info_corefile` against `$H/build-wifi/xorrpad.ino.elf`; only `coredump6` matches that ELF exactly, the
others are from earlier builds of the same source, so their symbols are approximate):

| Dump | Time | Task | Crash |
|---|---|---|---|
| coredump | 23:54 | `tiT` (lwIP) | assert `pbuf_free: p->ref > 0` |
| coredump2, 3 | 00:01, 00:05 | `wifi` | LoadProhibited, EXCVADDR `0xca928708`, in `sta_input` → `pm_coex_*` → `wdev_set_promis` |
| coredump4 | 00:12 | `wifi` | LoadProhibited, EXCVADDR `0xcc1104e2`, `ppCalTxAMPDULength+67` ← `ppProcessTxQ` ← `ppTask` |
| coredump5 | 00:18 | `tiT` | assert in `pbuf_free(p=0x3fcc2d77)` (unaligned) ← `tcp_free_acked_segments` ← `tcp_receive` ← `tcp_input` |
| coredump6 | 00:23 | `tiT` | assert in `pbuf_free` ← `tcp_seg_free` ← `tcp_free_acked_segments` ← `tcp_receive` |

Every crash is inside the Wi-Fi driver or lwIP's TCP input path, reading Wi-Fi/lwIP structures in internal RAM
(`0x3fcc0000`–`0x3fcc5000`) that were already corrupt. Meanwhile the desk was talking to the pad over USB (one USB
session in `$H/desk-debug.log`, `reset=11 up=46`, steady encrypted traffic). Wi-Fi stayed associated beside it and
carried little traffic: the Wi-Fi hello POST to `/padlink` every 1–30 s (the debug desk answered 503), the telnet log
mirror, and SNTP. Two app tasks could open sockets: the loop (desk POST, telnet, the setup portal, legacy HTTP) and the
`price-alerts` worker (HTTPS to Jupiter). The `pm_coex_*` frames in dumps 2 and 3 show Bluetooth coexistence still
running in the bench build, which initialises NimBLE and then de-initialises it. `loopTask` in dump 5 was in
`rgbLedWrite`. That is where the loop happened to be, not a cause.

**Fix.** No Wi-Fi at all while USB carries the desk, and one task for every socket:

- `XORR_LINK_USB=1` (new build flag, `config.h`): Wi-Fi and Bluetooth are never started. No portal, telnet, backend
  poll, price-alert fetch or SNTP, and no net task. The hardware RNG takes its entropy from the SAR ADC
  (`bootloader_random_enable()`, `link.h`), because the identity keys and session nonces need it with the radio off.
  **This is the build to flash for the film.**
- Without the flag, Wi-Fi turns itself off while USB is verified (`logic/link-policy.h` `RadioPolicy`). Once USB has
  carried a verified session for 2 s, the net task closes telnet, stops SNTP, closes the portal, disconnects and runs
  `WiFi.mode(WIFI_OFF)` (`provision.h` `stop()`). The link drops the queued Wi-Fi frames and the Wi-Fi session
  (`link.h` `allowWifi`). If USB has had no verified session for 15 s, Wi-Fi rejoins the saved or build-time network
  without blocking and reopens the portal if it was open (`resume()`). A one-second re-pair on the same cable never
  wakes Wi-Fi.
- One net task (`netcall.h`) makes every socket call, in order:
  - the desk's Wi-Fi POST (`link.h` `wifiExchange`; the loop queues the body and reads the reply through a queue);
  - the Jupiter price fetch (`price-alerts.h`; its own task is gone) and `configTime`;
  - telnet (`telnet.h`: the loop writes a 2 KB log ring and runs the commands the net task read);
  - the WiFiManager portal (`provision.poll`, and `provision.run` at boot through `netcall.run`);
  - legacy v1 HTTP (`net.h`; the loop still waits for it as before).

  Each job builds its own `HTTPClient` and `WiFiClient`, so no client is shared between tasks.
- Static Wi-Fi TX buffers (`WiFi.useStaticBuffers(true)`), until now set only in the bench build, are on in every
  build with Wi-Fi.

## 2. YES did not reach the desk from confirm and notification screens

**Cause.** On a desk page, `onKey()` closed the page on any key except the CALL page's keys. On the voice-confirm page
(`market_tools` with Confirm / Cancel) and on Alert hit, ✓ and ✗ never reached the desk. With nothing on screen,
`sendLinkedKey()` dropped ✓ outright.

**Fix** (`logic/desk-answer.h`, `xorrpad.ino`):

| Screen | YES | NO |
|---|---|---|
| Voice confirm (`market_tools` Confirm / Cancel) | `desk:ticket_action` `confirm` | `cancel` |
| Prediction order review | `authorize` (or `claim` on a winning position) | `back` |
| Alert hit | `desk:alert_buy` | `desk:dismiss` |
| Perp ticket | `desk:perp` (no quote yet) or `desk:perp_sign` | closes, as before |
| Perp fill | `desk:perp_tools` | closes, as before |
| Strategy call | `desk:call_agree` (unchanged) | `desk:call_skip` (unchanged) |
| Decision ("Take this trade?") | trusted tap or hold with signalId and compare code (unchanged) | `no` with signalId (unchanged) |
| Nothing on screen | `{key yes}`, no signalId: the desk's `answerHeld` takes a trade held for a spoken yes, or answers "nothing pending" | the same with `no` |

A command is sent exactly as a knob click on that pill would send it. Autopilot, Limits and Prediction keep the
documented "a matrix key closes the page". The tilt guard, the kill latch and clear signing still come first.

## 3. "Take this trade?" and the Autopilot notice

- **Decision screen** (`ui.h` `drawConfirm`, non-clear-signing part only):
  - The header asks "Take this trade?" and shows the countdown. A meter under it shows the time left and turns red in
    the last 10 s.
  - Below that: side (green / red), asset and size, and a badge naming who raised the decision (`source` / `agent` /
    `strategy` from the desk), plus "Auto" when the desk may take it alone.
  - Rows: Why (`reason`, else the gate's `why`), Venue, Price · fee. With no reason sent, the rows stay Venue, Price,
    Fee as before.
  - Compare code and No / Yes (Hold to sign) are unchanged.
  - A new decision wakes the screen and plays the `alert` earcon, which mute, quiet hours and volume 0 silence. A
    re-sent decision does not. The LED pulses, and it also pulses for CALL, Alert hit and voice confirm.
  - NO passes, and when the countdown runs out the decision passes too (unchanged path, journaled "expired").
- **Autopilot notice** (`noticeSheet`): a small sheet with the key sheet's shape. It shows the side's arrow,
  AUTOPILOT, "Bought SOL · $25" (or "Not sent: …" with the desk's reason) and the source and venue.
  - It stays 6 s. Any key closes it, KILL keeps its job, and it is never drawn over a decision.
  - It is built only from what the desk sent: the `journal_decision` row plus `signal_state` with `autoAccept` (or a
    preceding `auto_accepted`). A new message, `auto_trade`, is also accepted (defined below).
  - It plays the `fill` earcon (or `alert` when the trade was not sent), and the matching receipt does not play `fill`
    a second time.

Screens (rendered from `ui.h` by `tools/uipreview`, layout vectors only):
[decision](screens/21-take-this-trade.png) · [last 10 s, hold](screens/22-take-this-trade-hold.png) ·
[no source or reason](screens/23-take-this-trade-bare.png) · [existing vector](screens/04-confirm-buy.png) ·
[Autopilot notice](screens/24-autopilot-notice.png) · [not sent](screens/25-autopilot-notice-failed.png) ·
[offline (unchanged)](screens/07-offline.png).

## 4. "Desk offline" while the desk was alive

**Cause.**
- On the S3's USB Serial/JTAG, `bool(Serial)` is `HWCDC::isCDC_Connected()`. It goes false whenever the SOF watchdog
  blinks; core 3.3.10's own comment says it "is known to flap even on a healthy link". It then stays false until the
  host next clocks data.
- On each blink, `link.h` treated USB as disconnected. It reset the verified session, dropped USB from `active()` and
  skipped USB hellos, and the loop set `pad.ok=false`, which drew "Desk offline / Nothing will execute".
- Recovery waited on the 5 s hello and, on the desk, the 15 s watchdog.
- While "not connected", HWCDC also keeps only the newest bytes that fit its 256-byte TX ring. That cut sealed frames
  of 1–4 KB in half, until the retries ran out and the session reset.

**Fix.**
- USB counts as up while the host is seen or bytes arrive, and goes down only after 3 s of neither
  (`UsbLiveness`).
- "Desk offline" is drawn only after 8 s without an authenticated frame from the desk on any transport
  (`DeskLiveness`; the desk acks `pad_view` every second).
- Without a verified session the pad says hello every 1 s instead of 5 s. With the desk's new `sessionLost` re-pair in
  the working tree, a lost session is back in about a second.
- The TX ring is 8 KB (`Serial.setTxBufferSize`).
- USB frames are written whole or not at all (section 6).

## 5. Keys

Checked against `docs/KEYS.md` on every screen. Agent tap and hold, BUY, SELL, SCAN, KILL hold, MIC hold, PORTFOLIO
tap and hold, knob click, turn and long press, and the knob chords are all routed as documented. The dead keys were
✓ and ✗ on desk pages and with nothing on screen (fixed above). The hardware facts in `agents.h` stand: SELL's cell is
still a guess (cold joint), and ✓, ✗, PORTFOLIO, MIC and KILL have never been measured with `firmware/keytest`.

## 6. Follow-ups from PADFLOWS (Dec 16)

**Debug text on the frame stream.** In builds that aren't release, `telnet.h` `logf()` / `println()`, the boot
messages and `display.h` wrote straight to `Serial`. That is the stream the desk reads its frames from. A debug
fragment with no newline glued itself to the front of the next frame, and the desk's reader dropped the whole line,
because it parses only lines that start with `{` (`desk/main/padlink.mjs` `Lines.feed`). Debug text written from
another task (the net task) could also land inside a frame. A further path bypassed `Serial` entirely: the core's
sdkconfig has `CONFIG_ESP_CONSOLE_SECONDARY_USB_SERIAL_JTAG=y` with log level ERROR, so ESP-IDF's own error logs go
straight into the USB Serial/JTAG FIFO, past `HWCDC` and in the middle of whatever frame is going out.

Fix (new `usbwire.h`, used by `link.h`, `telnet.h`, `factory.h`, `display.h` and `xorrpad.ino`):
- Every USB write goes through one lock, as a whole line.
- Debug text goes to USB only while no desk reads frames there, or when the desk asked for it with its `usbDebug`
  setting (`debugOnUsb` / `deskReadsUsb` in `logic/link-policy.h`). A desk reads USB when the USB session is verified,
  or when the host sent bytes within the last 15 s.
- In the `XORR_LINK_USB` build, debug text never goes to USB unless the desk asked for it.
- When debug text is allowed, it goes out only as whole `# …` lines (`debugLines`). A debug line can never start with
  `{` and can never split a frame.
- ESP-IDF logs are set to `ESP_LOG_NONE` whenever a desk reads USB, and in every `XORR_LINK_USB` and release build.
- `Serial.setDebugOutput(false)` keeps ROM printf output out of the CDC ring.
- Telnet over Wi-Fi still mirrors every line.

**Half frames.** The core's `HWCDC::write` (3.3.10) has two ways to cut a frame:
- While `bool(Serial)` is false, it makes room by popping the oldest queued bytes, which can be the middle of an
  earlier frame.
- When the host stops reading, it returns a short write.

`usbwire::line()` now writes a frame only when `availableForWrite()` covers all of it, holding a lock that every USB
writer shares. A frame that fits is queued in one piece: the not-connected path appends it without popping anything,
and the connected path sends it as one ring item, since frames are at most 4 KB and the ring is 8 KB. A frame that
doesn't fit is dropped whole. Sealed reliable frames are retried by the session, and hellos repeat every second. The
older "drop only if the host has been quiet for 3 s" rule is gone, because it could still reach the popping path.

**Desk restart.** The pad kept a dead session until 15 s passed without an authenticated frame. A restarted desk
sends a plain v1 `ping` when it opens the port, and answers every sealed frame with a plain
`{"v":1,"type":"result","ok":false,"error":"pairing required"}`. The pad ignored both. Now (`link.h`, with
`SessionWatch` in `logic/link-policy.h`):
- A plain v1 frame, or a new `pair` challenge, on a verified session drops it as soon as 1 s has passed since the last
  authenticated frame. So does a third sealed frame in a row that won't open. The pad then says hello at once.
  - Path: hello → pair → proof → ready is one round trip, so the pad is re-paired well within the 2 s target.
  - A desk that restarts within 1 s is caught by its plain answer to the pad's next `pad_view`, about 1 s later.
- With no authenticated frame for 8 s on USB or BLE (15 s on Wi-Fi), the session is dropped and hellos go out every
  second (`sessionStaleMs`).
- A desk that restarts mid-pairing:
  - Its new `pair` replaces an offer still waiting for `ready` (`secure.h` `Session::pair`), instead of waiting out the
    10 s offer.
  - Hellos pause for 3 s after the pad answers a pair, so a hello can't start a second handshake before `ready`.

**Desk-saved crash dumps.** These are the 4 files in `~/Library/Application Support/xorr-pad-desktop/crashes/`, copied
to `$S/fw-dec16/deskcores/` and decoded there with `esp-coredump` and `xtensa-esp32s3-elf-gdb`:

| File (sha prefix) | Saved | ELF | Crash |
|---|---|---|---|
| `76e08175` | 00:21 | earlier build (symbols 16 B off) | `tiT`: assert `pbuf_free: p->ref > 0`, `pbuf_free(p=0x3fcc2d77)` ← `tcp_free_acked_segments` ← `tcp_receive` |
| `493aa5f7` | 00:23 | `$H/build-wifi` (exact) | `tiT`: assert `pbuf_free` ← `tcp_seg_free` ← `tcp_free_acked_segments` ← `tcp_receive` ← `tcp_input` |
| `1e7c776b` | 00:24 | `$H/build-wifi` (exact) | the same |
| `5f2a6140` | 00:30 | `$H/build-wifi` (exact) | the same |

All four belong to the lwIP TCP family in section 1, the same one as `coredump5` and `coredump6`. There is no new
cause. They are TCP input on a Wi-Fi socket, which the `XORR_LINK_USB` build never opens: Wi-Fi is never started, and
no socket exists.

## Builds (compile only)

arduino-cli, esp32 core 3.3.10, FQBN
`esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=cdc`, NimBLE 2.5.0, LVGL 9.2.2,
base flags `-DCONFIG_BT_NIMBLE_SM_SC_ONLY=1 -mtext-section-literals`. App partition: 3,145,728 bytes.

| Build | Extra flags | Output | Image | Of 3 MB | Static RAM |
|---|---|---|---|---|---|
| **USB only (flash this one)** | bench header, `-DXORR_LINK_USB=1` | `$H/build-dec16-usb` | 2,394,646 B | 76.1 % | 63,124 B |
| Bench (Wi-Fi, turns itself off on verified USB) | `-include $S/xorr_bench_wifi.h` | `$H/build-dec16` | 2,556,806 B | 81.3 % | 71,196 B |
| Normal (no bench header) | none | `$H/build-dec16-normal` | 2,559,194 B | 81.4 % | 71,196 B |
| Release | `-DXORR_RELEASE=1 -DCORE_DEBUG_LEVEL=0` | `$H/build-dec16-release` | 2,556,354 B | 81.3 % | 69,044 B |

All four compile with no errors. Only the USB image contains the "USB link only" boot path (checked in the `.bin`).
The compile script is `$S/fw-dec16/build-all.sh`, and it never uploads.

**SURFACE audit re-build (Dec 16, after the clear-sign fix in `logic/solana.h`; compile only, same FQBN and flags).**
Jupiter `route` / `route_v2` with the optional `destination_token_account` set (IDL slot 4 / slot 7) now decode as
unknown (blind consent only) instead of showing the user's own account as the destination; an SPL `Approve` is unknown
too ("delegate can move these tokens later"). These images supersede `build-dec16-usb` and `build-dec16-normal`:

| Build | Output | Image (`.bin`) | Sketch | Static RAM | sha256 (first 16) |
|---|---|---|---|---|---|
| **USB only (flash this one)** | `$H/build-dec16-surface-usb` | 2,394,912 B | 2,394,762 B (76 %) | 63,124 B | `9495e08f24421ee3` |
| Wi-Fi / BLE (normal, no bench header) | `$H/build-dec16-surface-wifi` | 2,559,472 B | 2,559,318 B (81 %) | 71,196 B | `37d285dcaf34778d` |

Before the fix, the audit's own compile of the then-current tree was byte-identical to `build-dec16-usb` and
`build-dec16-normal`.

**Final images (Dec 16, after the claims audit; compile only, same FQBN and flags).** Everything above, plus the hourly
chart's data credit: the desk's `/pad/chart` and pulse now name the feed, and the pad draws "HOURLY · DATA ·
GECKOTERMINAL" under an hourly chart (the live chart already says "LIVE · DATA · COINGECKO"). These supersede every
image above:

| Build | Output | Image (`.bin`) | Sketch | Static RAM | sha256 (first 16) |
|---|---|---|---|---|---|
| **USB only (flash this one)** | `$H/build-dec16-final-usb` | 2,395,360 B | 2,395,214 B (76 %) | 63,140 B | `fd9a90c6f3f4095d` |
| Wi-Fi / BLE (normal, no bench header) | `$H/build-dec16-final-wifi` | 2,559,936 B | 2,559,782 B (81 %) | 71,212 B | `8640a7ca37d5906c` |

Native suite after the change: 365 cases, 7,068 assertions, 0 failed; mirror-view 48 checks; `desk/test/pad-mirror`
19 / 19 against the rebuilt `desk/app/public/firmware-screen.wasm`.

## Tests

| Suite | Result |
|---|---|
| `firmware/test/run.sh`: native doctest suite (now includes `desk-answer.cpp`) | 362 cases, 7,009 assertions, 0 failed |
| `firmware/test/run.sh`: mirror-view priorities | 48 checks passed |
| `firmware/test/desk-answer.cpp` (new) | 17 cases, 209 assertions: YES / NO answers per page, held trade, Autopilot notice text, USB debounce (and millis wrap), desk liveness, hello cadence, radio policy, USB-only, session watch (desk restart, sealed failures, wrap), stale timeouts, debug text gating, `# ` debug lines |
| `desk/test/pad-mirror.test.mjs` (native `ui.h` vs the rebuilt `firmware-screen.wasm`) | 17 / 17 passed |
| `desk/test/portfolio-screen.test.mjs`, `desk/test/model3d.test.mjs` (same parity) | 8 / 8 passed |
| `tools/uipreview` render of every scene, all looked at | 24 frames; new 21–25 plus 04 and 07 in `screens/` |
| SURFACE re-run, `firmware/test/run.sh` (with the clear-sign fix and its 3 new cases in `solana.cpp`) | 365 cases, 7,068 assertions, 0 failed; mirror-view 48 checks passed. The 3 new cases fail on the committed decoder (3 / 3) |
| SURFACE re-run, `desk/test/pad-mirror.test.mjs` (the mirror now draws the Autopilot notice from the sent `auto_trade` record) | 19 / 19 passed |

The firmware changes send no transactions, so there are no fork signatures from this work.

Notes on the runs:
- Playwright's bundled headless shell is not downloaded on this Mac, so the desk screen tests ran on the installed
  Chrome binary (headless, temporary profile). They were started with
  `node --import $S/fw-dec16/use-chrome.mjs --test …`, and no test file was edited.
- `pad-mirror.test.mjs` rewrites 16 tracked files in `docs/screens/v4/`. The committed bytes were put back, and this
  run's copies are in `$S/fw-dec16/mirror-run-v4/`.
- Not tested on hardware: the radio hand-off, HWCDC timing and the 7-minute soak need the pad, which stays unplugged.

## Flash (Nick, when the pad is plugged in; not run)

Stop the debug desk first, because it holds the serial port. Then flash the USB-only bench build:

```sh
H="/Volumes/Extreme SSD/Projects/grokbot/films/xorrpad-dec15/hw"
PORT=$(ls /dev/cu.usbmodem* | head -1)
arduino-cli upload -p "$PORT" \
  --fqbn 'esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=cdc' \
  --input-dir "$H/build-dec16-final-usb" "/Volumes/Extreme SSD/Projects/xorrpad/firmware/xorrpad"
```

Then start the desk again (`node $S/desk-debug.mjs`). The pad pairs over the cable within about a second. Wi-Fi and
Bluetooth stay off on this build.

## Needed outside the firmware

- **SIGNALS / PADFLOWS** (`desk/main/padlink.mjs` `signal()`): add `source` (a display name such as "Momentum",
  "Autopilot" or "Voice", taken from `s.agent` or the rule; not the internal `signal.source` values) and `reason`
  (`s.reason`, the strategy's one line) to the `signal` message. The pad shows them as the badge and the Why row.
  Today it falls back to the gate's `why` and shows no badge.
- **SIGNALS / PADFLOWS**: optionally send
  `{type:"auto_trade", signalId, state:"executed"|"failed"|"refused", side, symbol, sizeUsd, venue, source, reason}`
  when a decision executes without the pad. Until then the pad derives the notice from `journal_decision` plus
  `signal_state` (`autoAccept` true, or a preceding `auto_accepted`).
- **PADFLOWS**: `'call'` in the `pad_view` whitelist is already in the working tree (it caused 176
  "invalid pad view" errors on Dec 15). The pad's YES / NO with no signalId rely on the working-tree `answerHeld` path.
- **Desk app mirror** (`desk/app/src/three/screen.mjs` `firmwareFields`): pass `signalSource`
  (`signal.source || signal.agent || signal.strategy`), `signalReason` (`signal.reason || signal.why`, 180 chars) and
  `signalMs` (the decision's full window) so the desk's mirror draws the badge, the Why row and the countdown meter as
  the pad does. `tools/uipreview/firmware-screen.cpp` already accepts these fields and `noticeTitle`, `noticeDetail`,
  `noticeUp`, `noticeFailed` and `noticeUntil`. Without them the mirror shows the older three rows.
  **Done (Dec 16):** `screen.mjs` passes the source, Why and countdown fields, and since the SURFACE audit also the
  Autopilot notice (`autoNotice`, a port of `desk-answer.h`, from the `auto_trade` record padlink now keeps for the
  mirror; it expires 6 s after the record, as on the pad).
- **Pairing codes:** the normal build draws a new six-digit code every boot (`secure.h`, `esp_random() % 1000000`);
  only a bench build with `XORR_BENCH_PAIR_CODE` keeps one. The desk keeps pairings in memory only. So after a pad
  reboot (normal build) or any desk restart, the code on the pad's screen has to be entered on the Link page once;
  then it pairs in one round trip (`desk/test/surface-pairing.test.mjs`, 8 / 8).
- **Orchestrator** (`README.md`): the limit "physical YES only reaches the desk while a trade decision is on screen" no
  longer holds.
