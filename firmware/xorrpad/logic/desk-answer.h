// MIT · Copyright (c) 2026 Nivesh Gajengi
// What ✓ YES and ✗ NO answer on a desk page (a `hardware` record on the pad's screen).
//
// Pure logic: no Arduino. xorrpad.ino onKey() sends what this returns; firmware/test/desk-answer.cpp proves it.
// Until Dec 16 every desk page except CALL closed on YES or NO, so the voice-confirm page (market_tools with
// Confirm / Cancel) could never be confirmed with the YES key and an Alert hit could not be bought from the pad.
// Now YES does a confirm or notification page's own affirmative action and NO its negative one. Tool pages
// (Autopilot, Limits, Prediction) keep their documented behaviour: a matrix key closes the page.
#pragma once
#include <cctype>
#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <string>
namespace xorr {

struct DeskAnswer {
  enum Kind : uint8_t { Close, Request, Command };
  Kind kind = Close;
  const char *action = nullptr;  // the desk key to send (Request and Command)
  int command = -1;              // Command: index into the page's actions, sent as `command` with desk:ticket_action
};

template <typename Str>
inline int deskCommandIndex(const Str *actions, int count, std::initializer_list<const char *> names) {
  for (const char *n : names)
    for (int i = 0; i < count; ++i)
      if (actions[i] == n) return i;
  return -1;
}

// page: the hardware page id; actions/count: its commands (market_tools); id: the key's action id ("yes" / "no");
// ticket: whether the perp ticket already carries a quote to sign.
template <typename Str>
inline DeskAnswer deskAnswer(const Str &page, const Str *actions, int count, const char *id, bool ticket) {
  DeskAnswer a;
  if (!id) return a;
  const bool yes = !strcmp(id, "yes"), no = !strcmp(id, "no");
  if (!yes && !no) return a;
  if (page == "alert") { a.kind = DeskAnswer::Request; a.action = yes ? "desk:alert_buy" : "desk:dismiss"; return a; }
  if (page == "market_tools") {
    const int i = yes ? deskCommandIndex(actions, count, {"confirm", "authorize", "claim"})
                      : deskCommandIndex(actions, count, {"cancel", "back"});
    if (i >= 0) { a.kind = DeskAnswer::Command; a.action = "desk:ticket_action"; a.command = i; }
    return a;
  }
  if (page == "perp" && yes) { a.kind = DeskAnswer::Request; a.action = ticket ? "desk:perp_sign" : "desk:perp"; return a; }
  if (page == "perp_fill" && yes) { a.kind = DeskAnswer::Request; a.action = "desk:perp_tools"; return a; }
  return a;
}

// ✓ / ✗ with no decision and no desk page on screen still reach the desk: a trade held for a spoken yes
// (desk voice-confirm) is answered by them; otherwise the desk says nothing is pending.
inline bool answersHeldTrade(const char *id, bool decisionPending, bool deskPageUp) {
  return id && (!strcmp(id, "yes") || !strcmp(id, "no")) && !decisionPending && !deskPageUp;
}

// The Autopilot notice: a small sheet when the desk reports a trade it made by itself (auto-accept, a rule, a bot).
struct AutoNotice {
  std::string id, title, detail;
  bool up = true, failed = false;
};
inline std::string sideWord(const std::string &side, const std::string &state) {
  std::string s = side;
  for (auto &c : s) c = char(tolower((unsigned char)c));
  const bool done = state == "executed" || state == "filled";
  if (s == "buy" || s == "long") return done ? "Bought" : "Buy";
  if (s == "sell" || s == "short") return done ? "Sold" : "Sell";
  return s.empty() ? std::string("Trade") : s;
}
// Build the notice from what the desk said. Returns false when there is nothing true to show (no side or market).
inline bool autoNotice(const std::string &id, const std::string &state, const std::string &side, const std::string &market,
                       const std::string &usd, const std::string &venue, const std::string &source, const std::string &reason,
                       AutoNotice &out) {
  if (id.empty() || market.empty() || side.empty()) return false;
  const bool done = state == "executed" || state == "filled";
  const bool failed = state == "failed" || state == "refused" || state == "expired" || state == "blocked";
  if (!done && !failed && state != "accepted" && state != "auto_accepted") return false;
  out.id = id;
  std::string s = side;
  for (auto &c : s) c = char(tolower((unsigned char)c));
  out.up = s != "sell" && s != "short";
  out.failed = failed;
  out.title = (failed ? std::string("Not sent: ") + sideWord(side, "") : sideWord(side, state)) + " " + market;
  if (!usd.empty()) out.title += " \xC2\xB7 $" + usd;
  // who (when the desk named it) and where, or why it was not sent; the sheet's eyebrow already says AUTOPILOT
  const std::string tail = failed && !reason.empty() ? reason : venue;
  std::string d = source;
  if (!tail.empty()) d += (d.empty() ? "" : " \xC2\xB7 ") + tail;
  out.detail = d.substr(0, 96);
  return true;
}
}
