// MIT · Copyright (c) 2026 Nivesh Gajengi
// Dec 16 hardware fixes, natively: what ✓ / ✗ answer on each desk page and with nothing on screen
// (logic/desk-answer.h), the Autopilot notice, and the link's rules (logic/link-policy.h): liveness, radio, dropping a
// session the desk lost, and keeping debug text off the USB stream the desk reads.
#include "doctest.h"
#include "../xorrpad/logic/desk-answer.h"
#include "../xorrpad/logic/link-policy.h"
#include <cstdint>
#include <string>
using namespace xorr;

static DeskAnswer answer(const std::string &page, std::initializer_list<const char *> cmds, const char *id, bool ticket = false) {
  std::string actions[12];
  int n = 0;
  for (const char *c : cmds) actions[n++] = c;
  return deskAnswer(page, actions, n, id, ticket);
}

TEST_CASE("desk answer: YES confirms and NO cancels the voice-confirm page (market_tools Confirm / Cancel)") {
  auto yes = answer("market_tools", {"confirm", "cancel"}, "yes");
  CHECK(yes.kind == DeskAnswer::Command);
  CHECK(std::string(yes.action) == "desk:ticket_action");
  CHECK(yes.command == 0);
  auto no = answer("market_tools", {"confirm", "cancel"}, "no");
  CHECK(no.kind == DeskAnswer::Command);
  CHECK(no.command == 1);
  // the order of the pills does not matter: the command is found by name
  CHECK(answer("market_tools", {"cancel", "confirm"}, "yes").command == 1);
  CHECK(answer("market_tools", {"cancel", "confirm"}, "no").command == 0);
}

TEST_CASE("desk answer: a prediction order's Review is YES, Back is NO; menus without one close as before") {
  auto yes = answer("market_tools", {"authorize", "back"}, "yes");
  CHECK(yes.kind == DeskAnswer::Command);
  CHECK(yes.command == 0);
  CHECK(answer("market_tools", {"authorize", "back"}, "no").command == 1);
  CHECK(answer("market_tools", {"claim", "back", "nextPosition", "detail"}, "yes").command == 0);
  // a browse menu (previous / next / venues / detail): YES has nothing to confirm, so the page closes on the pad
  CHECK(answer("market_tools", {"previous", "next", "positions", "detail"}, "yes").kind == DeskAnswer::Close);
  CHECK(answer("market_tools", {"previous", "next", "positions", "detail"}, "no").kind == DeskAnswer::Close);
  CHECK(answer("market_tools", {}, "yes").kind == DeskAnswer::Close);
}

TEST_CASE("desk answer: Alert hit buys $5 on YES and dismisses on NO") {
  auto yes = answer("alert", {}, "yes");
  CHECK(yes.kind == DeskAnswer::Request);
  CHECK(std::string(yes.action) == "desk:alert_buy");
  auto no = answer("alert", {}, "no");
  CHECK(no.kind == DeskAnswer::Request);
  CHECK(std::string(no.action) == "desk:dismiss");
}

TEST_CASE("desk answer: the perp ticket's YES reviews (signs a quoted ticket); a fill's YES opens its tools") {
  CHECK(std::string(answer("perp", {}, "yes", false).action) == "desk:perp");
  CHECK(std::string(answer("perp", {}, "yes", true).action) == "desk:perp_sign");
  CHECK(answer("perp", {}, "no").kind == DeskAnswer::Close);
  CHECK(std::string(answer("perp_fill", {}, "yes").action) == "desk:perp_tools");
  CHECK(answer("perp_fill", {}, "no").kind == DeskAnswer::Close);
}

TEST_CASE("desk answer: tool pages keep 'a matrix key closes the page'; only YES and NO ever answer") {
  for (const char *page : {"autopilot", "limits", "prediction", "call", ""})
    for (const char *id : {"yes", "no"}) { CAPTURE(page); CAPTURE(id); CHECK(answer(page, {}, id).kind == DeskAnswer::Close); }
  for (const char *id : {"buy", "sell", "kill", "mic", "base", "portfolio", "momentum", "", "YES"}) {
    CAPTURE(id);
    CHECK(answer("market_tools", {"confirm", "cancel"}, id).kind == DeskAnswer::Close);
    CHECK(answer("alert", {}, id).kind == DeskAnswer::Close);
  }
  CHECK(answer("alert", {}, nullptr).kind == DeskAnswer::Close);
}

TEST_CASE("desk answer: YES / NO with nothing on screen go to the desk (a trade held for a spoken yes)") {
  CHECK(answersHeldTrade("yes", false, false));
  CHECK(answersHeldTrade("no", false, false));
  CHECK_FALSE(answersHeldTrade("yes", true, false));   // a decision on screen: the trusted path answers it
  CHECK_FALSE(answersHeldTrade("yes", false, true));   // a desk page on screen: deskAnswer answers it
  CHECK_FALSE(answersHeldTrade("buy", false, false));
  CHECK_FALSE(answersHeldTrade(nullptr, false, false));
}

TEST_CASE("autopilot notice: says what the desk did, from what it sent, and nothing it did not") {
  AutoNotice n;
  REQUIRE(autoNotice("sig-1", "executed", "BUY", "SOL", "25", "Jupiter", "", "", n));
  CHECK(n.title == "Bought SOL \xC2\xB7 $25");
  CHECK(n.detail == "Jupiter");
  CHECK(n.up);
  CHECK_FALSE(n.failed);
  REQUIRE(autoNotice("sig-2", "executed", "sell", "NVDAx", "", "", "Momentum", "", n));
  CHECK(n.title == "Sold NVDAx");
  CHECK(n.detail == "Momentum");
  CHECK_FALSE(n.up);
  REQUIRE(autoNotice("sig-3", "failed", "buy", "SOL", "5", "Jupiter", "", "slippage above limit", n));
  CHECK(n.failed);
  CHECK(n.title == "Not sent: Buy SOL \xC2\xB7 $5");
  CHECK(n.detail == "slippage above limit");
  REQUIRE(autoNotice("sig-5", "executed", "buy", "SOL", "5", "Jupiter", "Momentum", "", n));
  CHECK(n.detail == "Momentum \xC2\xB7 Jupiter");
  // nothing true to say: no id, side or market, or a state that is not a trade's outcome
  CHECK_FALSE(autoNotice("", "executed", "buy", "SOL", "5", "", "", "", n));
  CHECK_FALSE(autoNotice("sig-4", "executed", "", "SOL", "5", "", "", "", n));
  CHECK_FALSE(autoNotice("sig-4", "executed", "buy", "", "5", "", "", "", n));
  CHECK_FALSE(autoNotice("sig-4", "awaiting", "buy", "SOL", "5", "", "", "", n));
  CHECK_FALSE(autoNotice("sig-4", "proposed", "buy", "SOL", "5", "", "", "", n));
}

TEST_CASE("USB liveness: a blink of bool(Serial) on a healthy cable keeps the link; 3 s of nothing drops it") {
  UsbLiveness usb;
  CHECK_FALSE(usb.up(0));
  usb.sample(1000, true, false);
  CHECK(usb.up(1000));
  // the host flag blinks false for 2.9 s with no bytes: still up
  for (uint32_t t = 1100; t < 3900; t += 100) usb.sample(t, false, false);
  CHECK(usb.up(3900));
  // bytes from the desk count as the host being there
  usb.sample(3950, false, true);
  CHECK(usb.up(6900));
  CHECK_FALSE(usb.up(6950));
  // wraps with millis()
  UsbLiveness w;
  w.sample(0xFFFFF000u, true, false);
  CHECK(w.up(0xFFFFF000u + 2999));
  CHECK_FALSE(w.up(0xFFFFF000u + 3000));
}

TEST_CASE("desk liveness: offline only after 8 s without an authenticated frame, on any transport") {
  DeskLiveness desk;
  CHECK_FALSE(desk.online(5000));
  desk.frame(10000);
  CHECK(desk.online(10000));
  // frames keep arriving (the desk acks pad_view every second): never offline
  for (uint32_t t = 11000; t <= 60000; t += 1000) { desk.frame(t); CHECK(desk.online(t + 999)); }
  CHECK(desk.online(60000 + 7999));
  CHECK_FALSE(desk.online(60000 + 8000));
  desk.frame(0);   // millis() == 0 still counts as heard
  CHECK(desk.online(1));
}

TEST_CASE("hello cadence: 1 s while re-pairing, 5 s pings on a verified session") {
  CHECK(helloInterval(false) == 1000);
  CHECK(helloInterval(true) == 5000);
}

TEST_CASE("radio policy: Wi-Fi off 2 s after USB is verified, back 15 s after it is gone; a re-pair never wakes it") {
  RadioPolicy r;
  CHECK(r.tick(0, false));          // no USB yet: Wi-Fi as provisioned
  CHECK(r.tick(1000, true));        // USB verified, not yet 2 s
  CHECK(r.tick(2999, true));
  CHECK_FALSE(r.tick(3000, true));  // quiet
  CHECK_FALSE(r.wifiAllowed());
  // the desk restarts: USB loses its verified session for 1.5 s and re-pairs
  CHECK_FALSE(r.tick(10000, false));
  CHECK_FALSE(r.tick(11500, false));
  CHECK_FALSE(r.tick(11600, true));
  // the cable is pulled: 15 s later Wi-Fi comes back
  CHECK_FALSE(r.tick(20000, false));
  CHECK_FALSE(r.tick(34999, false));
  CHECK(r.tick(35000, false));
  CHECK(r.wifiAllowed());
  // and goes quiet again once USB is verified for 2 s
  CHECK(r.tick(40000, true));
  CHECK_FALSE(r.tick(42000, true));
}

TEST_CASE("radio policy: XORR_LINK_USB never turns Wi-Fi on") {
  RadioPolicy r;
  r.usbOnly = true;
  CHECK_FALSE(r.tick(0, false));
  CHECK_FALSE(r.tick(100000, false));
  CHECK_FALSE(r.tick(200000, true));
  CHECK_FALSE(r.wifiAllowed());
}

TEST_CASE("session watch: a desk restart (its plain ping or 'pairing required') drops the dead session at once") {
  SessionWatch w;
  // last authenticated frame at 10 s; the desk dies, restarts and opens the port at 13 s with a plain v1 ping
  CHECK(w.lost(true, 13000, 10000));
  // a restart faster than 1 s: its ping is ignored, its plain answer to our next sealed frame drops the session
  SessionWatch fast;
  CHECK_FALSE(fast.lost(true, 10500, 10000));
  CHECK(fast.lost(true, 11200, 10000));
  // never verified since boot (no authenticated frame yet): any plain frame counts
  SessionWatch fresh;
  CHECK(fresh.lost(true, 500, 0));
}

TEST_CASE("session watch: sealed frames that do not open drop it only three in a row, after 1 s of silence") {
  SessionWatch w;
  CHECK_FALSE(w.lost(false, 20000, 19000));
  CHECK_FALSE(w.lost(false, 20100, 19000));
  CHECK(w.lost(false, 20200, 19000));
  // an authenticated frame in between resets the count: one corrupt line on a live link never drops it
  SessionWatch live;
  CHECK_FALSE(live.lost(false, 30000, 29900));
  live.authenticated();
  CHECK_FALSE(live.lost(false, 30500, 30400));
  CHECK_FALSE(live.lost(false, 30600, 30400));
  CHECK_FALSE(live.lost(false, 30700, 30400));  // three, but the desk spoke 300 ms ago
  CHECK(live.lost(false, 31400, 30400));
  // millis() wrap
  SessionWatch wrap;
  CHECK(wrap.lost(true, 900, 0xFFFFFF00u));
}

TEST_CASE("session staleness: 8 s on USB and BLE (the desk acks every second), 15 s on Wi-Fi") {
  CHECK(sessionStaleMs(false) == DeskLiveness::offlineMs);
  CHECK(sessionStaleMs(false) == 8000);
  CHECK(sessionStaleMs(true) == 15000);
}

TEST_CASE("debug text on USB: never while a desk reads frames there unless it asked; never in XORR_LINK_USB unless asked") {
  CHECK(debugOnUsb(false, false, false));        // bench, nothing reading the cable
  CHECK_FALSE(debugOnUsb(false, true, false));   // a desk reads frames on USB
  CHECK(debugOnUsb(false, true, true));          // the desk turned on its usbDebug setting
  CHECK_FALSE(debugOnUsb(true, false, false));   // USB-only build
  CHECK_FALSE(debugOnUsb(true, true, false));
  CHECK(debugOnUsb(true, true, true));
  // a desk reads USB: verified session, or bytes from the host within 15 s
  CHECK(deskReadsUsb(1000, 0, true));
  CHECK_FALSE(deskReadsUsb(1000, 0, false));
  CHECK(deskReadsUsb(20000, 6000, false));
  CHECK_FALSE(deskReadsUsb(21000, 6000, false));
  CHECK(deskReadsUsb(100, 0xFFFFFF00u, false));  // wrap
}

TEST_CASE("debug lines: whole '# ' lines the desk's reader skips, never one that starts with '{'") {
  std::string out;
  int lines = 0;
  auto collect = [&](const char *s, size_t n) {
    std::string l(s, n);
    CHECK(l.size() >= 3);
    CHECK(l.rfind("# ", 0) == 0);
    CHECK(l.back() == '\n');
    CHECK(l.find('\n') == l.size() - 1);
    out += l;
    ++lines;
  };
  const std::string a = "radio: USB link verified, Wi-Fi off\n";
  debugLines(a.c_str(), a.size(), collect);
  CHECK(out == "# radio: USB link verified, Wi-Fi off\n");
  out.clear(); lines = 0;
  const std::string b = "{\"type\":\"ready\"}\r\n\nsecond line without newline";
  debugLines(b.c_str(), b.size(), collect);
  CHECK(lines == 2);
  CHECK(out == "# {\"type\":\"ready\"}\n# second line without newline\n");
  out.clear(); lines = 0;
  debugLines("\n\r\n", 3, collect);
  CHECK(lines == 0);
  // long text is cut, still one whole line
  const std::string c(500, 'x');
  debugLines(c.c_str(), c.size(), collect);
  CHECK(lines == 1);
  CHECK(out.size() == 200);
}
