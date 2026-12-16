#pragma once
#include <lvgl.h>
#include "padstate.h"
#include "config.h"
#include "logic/presentation.h"
#include "src/ui/xp_ui.h"
#include "src/art/xp_art.h"
#include <ctime>
#include <cmath>
#include <string>

// ─────────────────────────────────────────────────────────────────────────────
// ui.h — every frame the pad draws, and nothing that knows about hardware.
//
// The screens are LVGL objects built from PadState / ChartState with the pad's kit (src/ui/xp_ui.h, after Nick's Orak
// shell kit). There is no SPI, WiFi or ESP32 here: display.h hands LVGL a flush that writes the ILI9341, and
// tools/uipreview hands it one that writes a PNG, so the PNG is the frame the panel shows. A frame is rebuilt from the
// state every draw, so it depends on (state, millis) and nothing else.
//
// THE BUDGET (every main screen, 320x240). It is read from two feet away by someone doing something else, so a
// screen says one thing:
//   - one thin header: the X mark, the mode chip, the time (or a decision's countdown);
//   - at most one hero: a big number with dim cents, or the ghost and a 2-4 word title;
//   - at most three one-line rows (label left, value right) or one chart;
//   - at most one row of two or three pill buttons, lavender for the primary;
//   - no paragraphs, no full signatures or URLs, no setup sentences: at most one small chip ("2 venues need
//     setup"). The full text lives on the detail page the knob opens (detailText), which may page.
// Two screens show more because what they show is what is being signed: clear signing (each review row in full) and
// the trusted-developer key.
//
// THE LOOK is XORR's (xorr-v2 src/ui/tokens.ts): a black stage, one lavender accent with deep-purple ink on it, white
// text, green and red only for up / down and fills, no outlines; Inter; the XORR ghost where a state wants a face.
// ─────────────────────────────────────────────────────────────────────────────
namespace ui {

constexpr int W = 320, H = 240;
static constexpr int M = XP_M;
static constexpr int BAR = 24;

static bool highContrastTheme = false;
static lv_obj_t *S = nullptr;   // this frame's screen

// ── text ───────────────────────────────────────────────────────────────────
/** Desk text as the pad's fonts draw it (logic/presentation.h glyphFold): nothing as noise. */
static String fold(const String &s) { return String(xorr::glyphFold(std::string(s.c_str())).c_str()); }
static String fold(const std::string &s) { return String(xorr::glyphFold(s).c_str()); }
static String upper(String s) { s.toUpperCase(); return s; }
static String cap(String s) { if (s.length()) { String f = s.substring(0, 1); f.toUpperCase(); s = f + s.substring(1); } return s; }
static String lowerWord(String s) { s.toLowerCase(); return cap(s); }

/** A price as the pad says it everywhere: xorr::displayPrice (2 decimals from $1, 4 significant figures below). */
static String price(double p) {
  if (!(p > 0) || !std::isfinite(p)) return "$--";
  char raw[48]; snprintf(raw, sizeof raw, "%.10g", p);
  return String("$") + String(xorr::displayPrice(raw).c_str());
}
/** "$59563.00" -> "$59,563.00": the same digits, grouped. */
static String grouped(const String &s) {
  const int dot = s.indexOf("."), whole = dot >= 0 ? dot : int(s.length());
  const int lead = s.length() && s[0] == '$' ? 1 : 0;
  if (whole - lead <= 3) return s;
  String out = s.substring(0, lead);
  for (int i = lead; i < whole; i++) { out += s[i]; if (i < whole - 1 && (whole - 1 - i) % 3 == 0) out += ","; }
  return out + s.substring(whole);
}
static String money(double v) {   // signed USD, 2 decimals
  char b[32]; snprintf(b, sizeof b, "%s$%.2f", v < 0 ? "-" : "+", fabs(v)); return b;
}
static lv_obj_t *label(lv_obj_t *p, const lv_font_t *f, uint32_t col, const String &s, int x, int y) {
  return xp_text_at(p, f, col, s.c_str(), x, y);
}
static lv_obj_t *centred(lv_obj_t *p, const lv_font_t *f, uint32_t col, const String &s, int y) {
  return xp_text_center(p, f, col, s.c_str(), y);
}
/** Text that must fit one line of `w`: whole words while they fit, then "…". Used only where the full text is on the
 * detail page (or is not the desk's). */
static String fit(const String &s, const lv_font_t *f, int w) {
  if (xp_text_width(f, s.c_str(), 0) <= w) return s;
  String out;
  int start = 0;
  while (start < int(s.length())) {
    int sp = s.indexOf(" ", start); if (sp < 0) sp = s.length();
    const String next = out + (out.length() ? " " : "") + s.substring(start, sp);
    if (xp_text_width(f, (next + "\xE2\x80\xA6").c_str(), 0) > w) break;
    out = next; start = sp + 1;
  }
  if (!out.length()) { // one long word: cut by characters
    for (int n = s.length(); n > 0; n--) { out = s.substring(0, n); if (xp_text_width(f, (out + "\xE2\x80\xA6").c_str(), 0) <= w) break; }
  }
  return out + "\xE2\x80\xA6";
}
static int badgeRow(int x, int y, std::initializer_list<std::pair<const char *, int>> badges) {
  for (const auto &b : badges) { lv_obj_t *o = xp_badge_at(S, b.first, b.second, x, y); x += xp_height(o) ? lv_obj_get_width(o) + 4 : 0; }
  return x;
}

// ── chrome ─────────────────────────────────────────────────────────────────
static lv_obj_t *beginFrame(bool red = false) {
  S = lv_screen_active();
  lv_obj_clean(S);
  lv_obj_set_style_bg_color(S, lv_color_hex(red ? 0x1A0505 : XP_BG), 0);
  lv_obj_set_style_bg_opa(S, LV_OPA_COVER, 0);
  lv_obj_remove_flag(S, LV_OBJ_FLAG_SCROLLABLE);
  xp_init(S);
  return S;
}
static String profileChip(const PadState &pad) {
  return pad.layer.length() ? pad.profile + " \xC2\xB7 " + pad.layer : pad.profile;
}
/** The header: the X mark, the mode chip, and the time (or `right`). Nothing else up there. */
static void header(const PadState &pad, const String &right = String(), uint32_t rightCol = XP_MUTED) {
  const String r = right.length() ? right : pad.nyTime.length() ? pad.nyTime + " NY" : pad.link;
  xp_status_bar(fold(profileChip(pad)).c_str(), r.c_str(), rightCol);
}
/** A title under the header (20 px), optionally with a chip on the right. Returns the next y. */
static int title(const String &t, uint32_t col = XP_TEXT, const char *chip = nullptr, int chipKind = 3) {
  label(S, &xp_inter_20, col, fit(t, &xp_inter_20, chip ? W - 2 * M - 90 : W - 2 * M), M, BAR + 6);
  if (chip) xp_badge_right(S, chip, chipKind, W - M, BAR + 10);
  return BAR + 38;
}
/** Rows: label left (muted), value right, one line each, in one card. Returns the card's bottom. */
struct Row { String k, v; uint32_t col; };
static int rows(int y, std::initializer_list<Row> list) {
  const int n = int(list.size()), rh = 26;
  lv_obj_t *card = xp_card(S, M, y, W - 2 * M, n * rh + 6);
  int i = 0;
  for (const auto &r : list) {
    const int ry = 3 + i * rh;
    if (i) xp_box(card, 12, ry, W - 2 * M - 24, 1, XP_LINE, 0);
    label(card, &xp_inter_14, XP_MUTED, r.k, 12, ry + 5);
    const int kw = xp_text_width(&xp_inter_14, r.k.c_str(), 0);
    lv_obj_t *v = xp_text(card, &xp_inter_14, r.col, fit(r.v, &xp_inter_14, W - 2 * M - 36 - kw).c_str());
    lv_obj_align(v, LV_ALIGN_TOP_RIGHT, -12, ry + 5);
    i++;
  }
  return y + n * rh + 6;
}
/** The pill row: secondary on the left, primary (lavender, or red) on the right. A hold primary shows its ring. */
static void pills(const char *secondary, const char *primary, bool hold = false, float progress = 0, bool red = false) {
  const int y = H - 44, h = 36;
  if (secondary && primary) {
    const int sw = 112;
    xp_button(S, M, y, sw, h, secondary, false, true);
    if (hold) xp_hold_button(S, M + sw + 8, y, W - 2 * M - sw - 8, h, primary, progress, red);
    else if (red) xp_button_red(S, M + sw + 8, y, W - 2 * M - sw - 8, h, primary);
    else xp_button(S, M + sw + 8, y, W - 2 * M - sw - 8, h, primary, true, true);
  } else if (primary) {
    if (hold) xp_hold_button(S, M, y, W - 2 * M, h, primary, progress, red); else xp_button(S, M, y, W - 2 * M, h, primary, true, true);
  } else if (secondary) xp_button(S, M + 60, y, W - 2 * M - 120, h, secondary, false, true);
}
/** One small muted caption, centred at y. */
static void caption(const String &s, int y) { centred(S, &xp_inter_12, XP_DIM, fit(fold(s), &xp_inter_12, W - 2 * M), y); }
/** The one small chip a screen may carry ("2 venues need setup"), centred at y. */
static void chipAt(const String &s, int y, int kind = 3) { lv_obj_t *b = xp_badge(S, s.c_str(), kind); lv_obj_align(b, LV_ALIGN_TOP_MID, 0, y); }
/** The ghost and a title, centred: the hero for a state. Returns the y under the title. */
static int ghostHero(const lv_image_dsc_t *g, const String &t, uint32_t col = XP_TEXT, int y = BAR + 8, const lv_font_t *f = &xp_inter_20) {
  lv_obj_t *i = xp_image(S, g, 0, y); lv_obj_align(i, LV_ALIGN_TOP_MID, 0, y);
  y += g->header.h + 4;
  centred(S, f, col, fit(t, f, W - 2 * M), y);
  return y + lv_font_get_line_height(f) + 2;
}

// ── high contrast: every grey becomes white (the accessibility setting) ─────
static void whiten(lv_obj_t *o) {
  const uint32_t n = lv_obj_get_child_count(o);
  for (uint32_t i = 0; i < n; i++) {
    lv_obj_t *c = lv_obj_get_child(o, int32_t(i));
    if (lv_obj_check_type(c, &lv_label_class)) {
      const uint32_t col = lv_color_to_u32(lv_obj_get_style_text_color(c, 0)) & 0xFFFFFF;
      if (col == XP_MUTED || col == XP_DIM) lv_obj_set_style_text_color(c, lv_color_hex(XP_TEXT), 0);
    }
    whiten(c);
  }
}

// ── what the knob opens: the full text behind a main screen ───────────────
/** The agent's name an answer starts with ("GRID · no remembered entry …"), or "". */
static String answerName(const String &said) {
  const auto end = xorr::agentLabelEnd(said.c_str());
  return end == std::string::npos ? String() : said.substring(0, end);
}
/** The main screen's words for a key's answer: the desk's headline, or (from an older desk) the answer cut to fit. */
static String answerHeadline(const PadState &pad, int w) {
  if (pad.lastKeyHeadline.length()) return fit(fold(pad.lastKeyHeadline), &xp_inter_20, w);
  String said = fold(pad.lastKeyLabel);
  const String name = answerName(said);
  if (name.length()) said = said.substring(name.length() + 4);
  return fit(cap(said), &xp_inter_20, w);
}
/** "TITLE\nbody": the detail page for what is on screen now, or "" when there is nothing more to say. */
inline String detailText(const PadState &pad, uint32_t now) {
  const bool answer = (int32_t)(pad.labelUntil - now) > 0 && pad.lastKeyLabel.length() && fold(pad.lastKeyLabel) != fold(pad.lastKeyHeadline);
  if (pad.killed && pad.flatten.visible()) {
    String body;
    for (const auto &r : pad.flatten.rows) body += String(r.c_str()) + "\n";
    if (!pad.flatten.message.empty()) body += String(pad.flatten.message.c_str());
    return body.length() ? "FLATTEN ALL\n" + fold(body) : String();
  }
  if (pad.errorCode.length()) return "ACTION NEEDED\n" + fold(pad.errorCode) + "\n" + fold(pad.errorFix);
  if (pad.reply.length()) return "AGENT REPLY\n" + fold(pad.reply) + (pad.voiceOff.length() ? "\nVoice off: " + fold(pad.voiceOff) : String());
  if (answer) {
    const auto full = fold(pad.lastKeyLabel);
    const auto bot = xorr::botDisplay(full.c_str());
    if (pad.keyAnim.kind == xorr::KeyAnim::BotToggle && !bot.name.empty() && !bot.hasDetail) return String();
    return xorr::agentDetailText(full.c_str()).c_str();
  }
  if (padScanVisible(pad, now)) {
    String m;
    for (const auto &k : pad.scan.markets) { if (m.length()) m += ", "; m += k.symbol.c_str(); if (!k.error.empty()) m += " (N/A)"; }
    return "SCAN\n" + fold(pad.scan.summary) + (m.length() ? "\n\nMarkets: " + fold(m) : String()) + (pad.scan.top.empty() ? String() : "\nTop: " + fold(pad.scan.top));
  }
  if (pad.tiltBlocked && pad.tiltReason.length()) return "COOLDOWN\n" + fold(pad.tiltReason);
  if (!pad.perps.message.empty() && padMirrorView(pad, now) == std::string("positions")) return "VENUES\n" + fold(pad.perps.message);
  return String();
}
static void drawDetail(const PadState &pad) {
  header(pad);
  constexpr int margin = 16, width = W - 2 * margin, perPage = 6;
  const int nl = pad.detailText.indexOf("\n");
  const String t = nl > 0 ? pad.detailText.substring(0, nl) : String("Detail");
  const String body = nl > 0 ? pad.detailText.substring(nl + 1) : pad.detailText;
  label(S, &xp_inter_14, XP_ACCENT, upper(t), margin, BAR + 10);
  const auto lines = xorr::detailLines(body.c_str(), width, [](const std::string &line) {
    return xp_text_width(&xp_inter_16, line.c_str(), 0);
  });
  const int pages = std::max(1, (int(lines.size()) + perPage - 1) / perPage);
  const uint32_t elapsed = millis() - pad.detailAt;
  const int page = ((pad.detailPage + int(elapsed / 6000)) % pages + pages) % pages;
  for (int row = 0; row < perPage && page * perPage + row < int(lines.size()); ++row)
    xp_marquee(S, &xp_inter_16, XP_TEXT, lines[page * perPage + row].c_str(),
               margin, BAR + 40 + row * 21, width, elapsed % 6000);
  if (pages > 1) {
    const int visible = std::min(7, pages), first = std::clamp(page - 3, 0, pages - visible);
    for (int i = 0; i < visible; ++i)
      xp_box(S, (W - visible * 8) / 2 + i * 8, H - 39, 4, 4,
             first + i == page ? XP_ACCENT : XP_DIM, 2);
  }
  caption("Knob or any key closes", H - 20);
}

// ── screens ───────────────────────────────────────────────────────────────

void drawOffline(const PadState &pad) {
  header(pad);
  ghostHero(&xp_ghost_offline, "Desk offline", XP_TEXT, BAR + 22);
  caption("Nothing will execute", 186);
}

static uint32_t hoursColourChip(const String &st) { return st == "OPEN" ? 1 : 3; }
static const char *hoursTag(const String &st) {
  if (st == "PRE")       return "Pre-market";
  if (st == "AFTER")     return "After hours";
  if (st == "WEEKEND")   return "Weekend";
  if (st == "HOLIDAY")   return "Holiday";
  if (st == "OVERNIGHT") return "Overnight";
  return nullptr;   // open, or a 24/7 market: nothing to say
}

/** Market: the asset, its price with dim cents, the change, the chart with its last-price tag, today's spend. */
void drawHome(const PadState &pad, const ChartState &ch) {
  header(pad);
  const String sym = pad.market.length() ? pad.market : String("--");
  xp_mono(S, sym.c_str(), XP_ACCENT, M, BAR + 8, 28);
  label(S, &xp_inter_20, XP_TEXT, fit(fold(sym), &xp_inter_20, 150), M + 36, BAR + 9);
  // one chip: stopped outranks a shut listing, which outranks the quiet armed state
  if (!pad.armed) xp_badge_right(S, "Stopped", 5, W - M, BAR + 13);
  else if (const char *tag = hoursTag(pad.hoursState)) xp_badge_right(S, tag, int(hoursColourChip(pad.hoursState)), W - M, BAR + 13);
  else xp_badge_right(S, "Armed", 0, W - M, BAR + 13);

  const bool fresh = ch.ok && ch.symbol == pad.market;
  const float px = (fresh && ch.price > 0) ? ch.price : pad.price;
  xp_money(S, grouped(price(px)).c_str(), M - 2, BAR + 40, px > 0 ? XP_TEXT : XP_DIM);
  // Beside a live 30-minute line the change says it is the 24 h figure, so the two never read as contradicting.
  if (fresh && ch.hasChange) xp_change(S, ch.change24h, ch.live ? " 24h" : nullptr, W - M, BAR + 66);

  if (knobSheetVisible(pad, millis())) return;

  const bool meter = pad.dayLimit > 0 || !pad.remembers;
  const int Y0 = BAR + 100, Y1 = meter ? H - 34 : H - 10;
  if (fresh && ch.n >= 2 && ch.hi > ch.lo) {
    const bool rising = ch.closes[ch.n - 1] >= ch.closes[0];
    xp_chart(S, 2, Y0, W - 4, Y1 - Y0, ch.closes, ch.n, rising, price(ch.closes[ch.n - 1]).c_str());
    // The price and line are live CoinGecko ticks (the desk's `tick` records), not the hourly candle feed.
    if (ch.live) xp_text_right(S, &xp_inter_12, XP_DIM, ((ch.window.length() ? ch.window + " \xC2\xB7 " : String()) + "LIVE \xC2\xB7 DATA \xC2\xB7 COINGECKO").c_str(), M, BAR + 86);
    // An hourly chart credits the feed the desk named (GeckoTerminal for the most-traded pools).
    else if (ch.credit.length()) xp_text_right(S, &xp_inter_12, XP_DIM, ("HOURLY \xC2\xB7 DATA \xC2\xB7 " + ch.credit).c_str(), M, BAR + 86);
  } else {
    xp_spinner(S, W / 2, (Y0 + Y1) / 2 - 8, 22, millis(), XP_ACCENT);
    caption(!pad.chainOk ? "Chain not answering" : ch.error.length() ? "Chart unavailable" : "Waiting for the chart", (Y0 + Y1) / 2 + 10);
  }
  if (!pad.remembers) chipAt("Memory wiped \xC2\xB7 fallback limits", H - 24, 2);
  else if (pad.dayLimit > 0) {
    if (pad.spentToday < 0 || !std::isfinite(pad.spentToday)) {
      label(S, &xp_inter_12, XP_MUTED, "Daily spend unavailable", M, H - 26);
    } else {
      const String budget = String("Today $") + xorr::budgetAmount(pad.spentToday).c_str() + " of $" + xorr::budgetAmount(pad.dayLimit).c_str();
      const int textWidth = xp_text_width(&xp_inter_12, budget.c_str(), 0);
      const int start = M + std::clamp(textWidth + 10, 116, W - 2 * M - 24);
      label(S, &xp_inter_12, XP_MUTED, fit(budget, &xp_inter_12, start - M - 6), M, H - 26);
      xp_meter(S, start, H - 20, W - M - start, 4, pad.spentToday / pad.dayLimit, XP_ACCENT);
    }
  }
}

static uint32_t sideColour(const String &side) {
  String s = side; s.toLowerCase();
  if (s.indexOf("buy") >= 0 || s.indexOf("long") >= 0 || s == "yes") return XP_UP;
  if (s.indexOf("sell") >= 0 || s.indexOf("short") >= 0 || s == "no") return XP_DOWN;
  return XP_TEXT;
}
static int secondsLeft(const PadState &pad) {
  const int32_t left = (int32_t)(pad.signalDeadline - millis());
  return left > 0 ? (left + 999) / 1000 : 0;
}

/**
 * A decision is waiting on a human. The pad never signs on its own. The values are exactly the ones the decision has
 * always shown, as the desk sent them (trusted side and size, venue, the price rounded by xorr::displayPrice, the
 * fee, the compare code); only how they are laid out changed.
 */
void drawConfirm(const PadState &pad, const ChartState &ch) {
  (void)ch;
  char secs[16]; snprintf(secs, sizeof secs, "%ds", secondsLeft(pad));
  if (pad.clearSigning) {
    // What is signed is reviewed here in full, one row a page: this screen is the exception to the budget.
    const uint32_t col = pad.blindSigning ? XP_DOWN : XP_ACCENT;
    if (pad.blindSigning) lv_obj_set_style_bg_color(S, lv_color_hex(0x300806), 0);
    const char *venue=nullptr;
    for(const auto &row:pad.clearRows){
      if(row=="Phoenix place order" || row=="Phoenix deposit" || row=="Phoenix withdraw")venue="Phoenix";
      else if(row=="Jupiter increase position" || row=="Jupiter decrease position" || row=="Jupiter create TP/SL" || row=="Jupiter update TP/SL")venue="Jupiter Perps";
      else if(row=="Jupiter Prediction order" || row=="Jupiter Prediction claim")venue="Jupiter Prediction";
      else if(row=="pm-AMM swap" || row=="pm-AMM claim")venue="XORR Markets";
    }
    if(venue && !pad.sessionPolicy){
      bool simulation=std::find(pad.clearRows.begin(),pad.clearRows.end(),"Desk quote: Simulation only")!=pad.clearRows.end();
      String network=pad.clearLocalFork?"Local fork":simulation?"Mainnet sim":!strcmp(venue,"XORR Markets")?"Devnet":"Mainnet";
      xp_status_bar(venue,(network+" / "+secs).c_str(),XP_MUTED);
    }else if(pad.clearLocalFork && !pad.sessionPolicy && (pad.deskPage=="perp" || pad.deskPage=="limits"))
      xp_status_bar("Local fork",secs,XP_MUTED);
    else header(pad, secs, secondsLeft(pad) <= 10 ? XP_DOWN : XP_MUTED);
    label(S, &xp_inter_20, col, pad.sessionPolicy ? "Signing policy" : pad.blindSigning ? "Blind sign" : "Clear signing", M, BAR + 6);
    if (!pad.sessionPolicy) { lv_obj_t *fp = xp_text(S, &xp_inter_28, col, pad.fingerprint.c_str()); lv_obj_align(fp, LV_ALIGN_TOP_RIGHT, -M, BAR + 2); }
    lv_obj_t *card = xp_card(S, M, BAR + 40, W - 2 * M, 104);
    if (pad.clearPage < pad.clearRows.size()) xp_wrap(xp_text_at(card, &xp_inter_16, XP_TEXT, fold(pad.clearRows[pad.clearPage]).c_str(), 12, 8), W - 2 * M - 24);
    const String page = String((unsigned)pad.clearPage + 1) + " / " + String((unsigned)pad.clearRows.size()) + " \xC2\xB7 turn knob";
    caption(page, BAR + 148);
    const char *h = pad.sessionPolicy ? (!pad.clearReviewed ? "Review all pages" : "Hold 3.8s to store")
                  : !pad.blindAllowed ? "Blind signing off" : !pad.clearReviewed ? "Review all pages"
                  : pad.blindSigning ? "Hold 3.8s + 3s" : "Hold to sign";
    const bool canHold = pad.clearReviewed && (pad.sessionPolicy || pad.blindAllowed);
    if (canHold) pills("No", h, true, pad.holdProgress, pad.blindSigning);
    else {
      xp_button(S, M, H - 44, 112, 36, "No", false, true);
      lv_obj_t *b = xp_box(S, M + 120, H - 44, W - 2 * M - 120, 36, XP_SURF, 18);
      lv_obj_t *l = xp_text(b, &xp_inter_14, col, h); lv_obj_center(l);
    }
    return;
  }
  // "Take this trade?" (Dec 16): the question in the header with the countdown, the time left as a meter under it,
  // then side, asset and size with who raised it, and one row for why. Price and fee share a row; the compare code and
  // the No / Yes pills are where they always were. NO passes, and so does the countdown running out.
  const int left = secondsLeft(pad);
  xp_status_bar("Take this trade?", secs, left <= 10 ? XP_DOWN : XP_MUTED);
  if (pad.signalMs) {
    const float frac = std::clamp(float((int32_t)(pad.signalDeadline - millis())) / float(pad.signalMs), 0.f, 1.f);
    xp_meter(S, M, BAR + 1, W - 2 * M, 3, frac, left <= 10 ? XP_DOWN : XP_ACCENT);
  }
  // the title: side, market, size, as sent
  const String side = pad.signalReduceOnly ? String("Reduce") : lowerWord(fold(pad.signalSide));
  const String rest = " " + fold(pad.signalTitle.length() ? pad.signalTitle : pad.market) + " \xC2\xB7 $" + pad.signalSize;
  lv_obj_t *sl = label(S, &xp_inter_20, pad.signalReduceOnly ? XP_DOWN : sideColour(pad.signalSide), side, M, BAR + 8);
  const int sw = xp_height(sl) ? lv_obj_get_width(sl) : 0;
  // who raised it (the strategy, agent or rule, as the desk named it) and, if the desk may take it alone, "Auto"
  String who = fold(pad.signalSource);
  if (pad.autoAccept) who = who.length() ? who + " \xC2\xB7 Auto" : String("Auto");
  who = fit(who, &xp_inter_12, 120);
  const int badgeLeft = who.length() ? xp_badge_right(S, who.c_str(), pad.autoAccept ? 4 : 0, W - M, BAR + 12) : W - M;
  const int room = badgeLeft - 6 - M - sw;
  int y = BAR + 40;
  if (xp_text_width(&xp_inter_20, rest.c_str(), 0) <= room) label(S, &xp_inter_20, XP_TEXT, rest, M + sw, BAR + 8);
  else label(S, &xp_inter_16, XP_TEXT, fit(rest, &xp_inter_16, room), M + sw, BAR + 11);
  // Trim zeros on the display copy. The compare code covers the original fee.
  const String price = String("$") + String(xorr::displayPrice(pad.signalPrice.c_str()).c_str());
  const String fee = pad.signalFee == "unknown" ? String("Unknown") : String("$") + String(xorr::displayFee(pad.signalFee.c_str()).c_str());
  // Why it was raised, when the desk said; then venue, and price with its fee. With no reason sent, the three rows the
  // decision always had (Venue, Price, Fee): nothing is filled in.
  if (pad.signalReason.length())
    y = rows(y, {
      {"Why", fold(pad.signalReason), XP_TEXT},
      {"Venue", fold(pad.venue), XP_TEXT},
      {"Price", price + " \xC2\xB7 fee " + fee, XP_TEXT},
    });
  else
    y = rows(y, {
      {"Venue", fold(pad.venue), XP_TEXT},
      {"Price", price, XP_TEXT},
      {"Fee", fee, uint32_t(pad.signalFee == "unknown" ? XP_MUTED : XP_TEXT)},
    });
  if (pad.fingerprint.length()) {
    // the code the desk and the phone show for this exact decision
    label(S, &xp_inter_12, XP_DIM, "Compare code", M, y + 16);
    lv_obj_t *fp = xp_text(S, &xp_inter_28, XP_ACCENT, pad.fingerprint.c_str());
    lv_obj_align(fp, LV_ALIGN_TOP_RIGHT, -M, y + 6);
  }
  pills("No", pad.holdRequired ? "Hold to sign" : "Yes", pad.holdRequired, pad.holdProgress);
}

/**
 * The boot card. Checks the wiring and the way up before there is any data: six colour swatches, a frame on the
 * panel's very edge, and an arrow that must point up the slant. Wrong way round? `rot 3` (or `rot 1`) on telnet.
 */
static void drawBoot(uint8_t rotation, bool testCard = false) {
  highContrastTheme = false;
  beginFrame();
  const int bars[6] = {testCard ? XP_UP : XP_SURF3, testCard ? XP_DOWN : XP_DIM, XP_ACCENT, XP_ACCENT_DEEP, XP_TEXT, XP_MUTED};
  for (int i = 0; i < 6; i++) xp_box(S, i * W / 6, 0, W / 6 + 1, 6, bars[i], 0);
  lv_obj_t *edge = xp_box(S, 0, 0, W, H, XP_NONE, 0);
  lv_obj_set_style_border_color(edge, lv_color_hex(XP_SURF3), 0); lv_obj_set_style_border_width(edge, 1, 0);
  xp_image(S, &xp_mark_28, M + 2, 34);
  lv_obj_t *orr = label(S, &xp_baloo_20, XP_TEXT, "ORR", M + 32, 34 + 28 - (xp_baloo_20.line_height - xp_baloo_20.base_line));
  xp_box(S, M + 34 + (xp_height(orr) ? lv_obj_get_width(orr) : 0), 34 + 28 - 5, 5, 5, testCard ? XP_MINT : XP_ACCENT, 3);
  label(S, &xp_inter_12, XP_DIM, "firmware " XORR_FW_VERSION, M + 2, 72);
  char b[48]; snprintf(b, sizeof b, "ILI9341 %dx%d \xC2\xB7 rot %u", W, H, rotation);
  label(S, &xp_inter_14, XP_TEXT, b, M + 2, 112);
  label(S, &xp_inter_12, XP_DIM, xorr::bootOrientationHint(rotation), M + 2, 134);
  xp_box(S, 262, 66, 18, 56, XP_ACCENT, 6);
  for (int i = 0; i < 18; i++) xp_box(S, 271 - i - 4, 44 + i, 2 * i + 8 + 1, 2, XP_ACCENT, 0);
  label(S, &xp_inter_20, XP_ACCENT, "UP", 258, 128);
  xp_spinner(S, M + 12, H - 34, 16, millis(), XP_ACCENT);
  label(S, &xp_inter_14, XP_TEXT, "Connecting", M + 28, H - 43);
}

// Pairing and funding: LVGL's own QR encoder draws the same URI the desk scans.
static void drawQr(lv_obj_t *p, const String &uri, int x, int y, int box) {
  lv_obj_t *bg = xp_box(p, x, y, box, box, 0xFFFFFF, 10);
  lv_obj_t *qr = lv_qrcode_create(bg);
  lv_qrcode_set_size(qr, box - 16);
  lv_qrcode_set_dark_color(qr, lv_color_hex(0x000000));
  lv_qrcode_set_light_color(qr, lv_color_hex(0xFFFFFF));
  if (lv_qrcode_update(qr, uri.c_str(), uri.length()) != LV_RESULT_OK) { lv_obj_delete(qr); label(bg, &xp_inter_14, XP_DOWN, "QR unavailable", 10, box / 2 - 8); return; }
  lv_obj_center(qr);
}
static String shortKey(const String &s) { return s.length() > 12 ? s.substring(0, 4) + "\xE2\x80\xA6" + s.substring(s.length() - 4) : s; }

static void drawFund(const PadState &pad, const xorr::Fund &fund) {
  header(pad);
  label(S, &xp_inter_20, XP_TEXT, "Fund", M, BAR + 8);
  xp_badge_at(S, fund.cluster == "localfork" ? "Local fork" : fund.cluster.c_str(), fund.cluster == "localfork" ? 3 : 0, M, BAR + 40);
  label(S, &xp_inter_14, XP_MUTED, "SOL or USDC", M, BAR + 72);
  label(S, &xp_inter_16, XP_TEXT, shortKey(String(fund.address.c_str())), M, BAR + 96);
  drawQr(S, String(fund.uri.c_str()), W - M - 168, BAR + 6, 168);
  caption("Any key closes", H - 20);
}

static void drawPortfolio(const PadState &pad, const xorr::Portfolio &p) {
  header(pad);
  if (!p.message.empty()) {
    ghostHero(&xp_ghost_fund, String(p.message.c_str()).indexOf("agent wallet") >= 0 ? String("No agent wallet yet") : fit(fold(p.message), &xp_inter_20, W - 2 * M), XP_TEXT, BAR + 22);
    caption("Create it in XOR Desktop", 196);
    return;
  }
  const auto stable = std::find_if(p.rows.begin(), p.rows.end(), [](const xorr::PortfolioRow &r) { return r.symbol == "USDC"; });
  const bool units = !p.hasTotal && stable != p.rows.end();
  label(S, &xp_inter_12, XP_MUTED, units ? "USDC balance" : "Portfolio", M, BAR + 6);
  const String network = p.cluster == "localfork" ? String("fork") : String(p.cluster.c_str());
  xp_badge_right(S, (network + (!p.hasTotal ? " · no USD feed" : "")).c_str(), 3, W - M, BAR + 6);
  if (units) xp_money(S, grouped(String(stable->amount, 2)).c_str(), M - 2, BAR + 20, XP_TEXT);
  else if (p.hasTotal) xp_money(S, p.totalUsd == 0 ? "$0.00" : grouped(price(p.totalUsd)).c_str(), M - 2, BAR + 20, XP_TEXT);
  else label(S, &xp_inter_20, XP_TEXT, "Wallet balances", M, BAR + 30);
  const int y = BAR + 84;
  for (size_t i = 0; i < p.rows.size() && i < 3; ++i) {
    const auto &r = p.rows[i];
    lv_obj_t *rw = xp_row(S, M, y + int(i) * 34, W - 2 * M, 30, false);
    xp_mono(rw, r.symbol.c_str(), XP_ACCENT, 6, 4, 22);
    label(rw, &xp_inter_14, XP_TEXT, fold(r.symbol), 36, 6);
    char line[48]; snprintf(line, sizeof line, "%.6g", r.amount);
    if (!p.hasTotal) {
      lv_obj_t *a = xp_text(rw, &xp_inter_14, XP_TEXT, line);
      lv_obj_align(a, LV_ALIGN_TOP_RIGHT, -10, 6);
      continue;
    }
    lv_obj_t *a = xp_text(rw, &xp_inter_14, XP_MUTED, line); lv_obj_align(a, LV_ALIGN_TOP_RIGHT, -96, 6);
    lv_obj_t *u = xp_text(rw, &xp_inter_14, r.hasUsd ? XP_TEXT : XP_DIM, r.hasUsd ? price(r.usd).c_str() : "--"); lv_obj_align(u, LV_ALIGN_TOP_RIGHT, -10, 6);
  }
  if (p.rows.size() > 3) caption(String("+") + String(unsigned(p.rows.size() - 3)) + " more", H - 20);
}

static String num(double v, const char *prefix = "", const char *suffix = "") {
  if (!std::isfinite(v)) return "--";
  if (prefix[0] == '$') return price(v) + suffix;
  char b[48]; snprintf(b, sizeof b, "%s%.4g%s", prefix, v, suffix); return b;
}
static void drawPerp(const PadState &pad, const xorr::PerpPosition &p) {
  header(pad);
  xp_mono(S, p.market.c_str(), XP_ACCENT, M, BAR + 8, 28);
  const String t = fold(p.market) + " " + lowerWord(fold(p.side));
  label(S, &xp_inter_20, XP_TEXT, fit(t, &xp_inter_20, 170), M + 36, BAR + 9);
  xp_badge_right(S, num(p.leverage, "", "x").c_str(), 0, W - M, BAR + 13);
  xp_money(S, grouped(num(p.mark, "$")).c_str(), M - 2, BAR + 40, XP_TEXT);
  label(S, &xp_inter_12, XP_DIM, "mark", W - M - 30, BAR + 72);
  const bool near = std::isfinite(p.distancePct) && p.distancePct <= 10;
  rows(BAR + 104, {{"Entry", num(p.entry, "$"), XP_TEXT}, {"Liquidation", num(p.liq, "$"), XP_TEXT},
                    {"Distance", num(p.distancePct, "", "%"), uint32_t(near ? XP_DOWN : XP_TEXT)}});
}
static void drawLiqGuard(const PadState &pad, const xorr::LiqGuard &g) {
  header(pad);
  label(S, &xp_inter_20, XP_DOWN, fit("Liq guard \xC2\xB7 " + fold(g.market), &xp_inter_20, W - 2 * M), M, BAR + 6);
  xp_text_at(S, &xp_inter_44, XP_DOWN, num(g.distancePct, "", "%").c_str(), M - 2, BAR + 32);
  label(S, &xp_inter_12, XP_DIM, "to liquidation", M, BAR + 86);
  rows(BAR + 106, {{"Mark", num(g.mark, "$"), XP_TEXT}, {"Liquidation", num(g.liq, "$"), XP_TEXT}});
  pills("No", "Yes: reduce 50%");
}

static void drawPositions(const PadState &pad, uint32_t now) {
  const size_t spotPages = std::max(size_t(1), (size_t(pad.positionN) + 2) / 3);
  const bool fresh = uint32_t(now - pad.perps.at) < 30000;
  const size_t perpN = fresh ? pad.perps.positions.size() : 0;
  const size_t pages = spotPages + perpN;
  const size_t page = pad.positionsVisible && perpN ? spotPages : (now / 12000) % pages;
  if (page >= spotPages) { drawPerp(pad, pad.perps.positions[page - spotPages]); return; }
  header(pad);
  const String chip = String(xorr::setupChip(pad.perps.message).c_str());
  if (!pad.positionCount || !pad.positionN) {
    ghostHero(&xp_ghost_empty, pad.positionCount ? "Positions unavailable" : "No positions", XP_TEXT, BAR + 24);
    if (chip.length()) chipAt(chip, H - 26);
    return;
  }
  label(S, &xp_inter_12, XP_DIM, "Book P&L", M, BAR + 6);
  if (pad.hasPnl) {
    const auto pnl = xorr::displayPnl(pad.unrealised);
    xp_money(S, pnl.amount.c_str(), M - 2, BAR + 20, pnl.direction < 0 ? XP_DOWN : pnl.direction > 0 ? XP_UP : XP_TEXT);
  }
  else xp_money(S, "$--", M - 2, BAR + 20, XP_DIM);
  char line[48];
  snprintf(line, sizeof line, "%d open", pad.positionCount);
  xp_badge_right(S, line, 3, W - M, BAR + 6);
  const int y = BAR + 84;
  for (size_t i = page * 3; i < pad.positionN && i < (page + 1) * 3; ++i) {
    const auto &p = pad.positions[i];
    lv_obj_t *r = xp_row(S, M, y + int(i % 3) * 34, W - 2 * M, 30, false);
    xp_mono(r, p.market.c_str(), XP_ACCENT, 6, 4, 22);
    label(r, &xp_inter_14, XP_TEXT, fit(fold(p.market), &xp_inter_14, 80), 36, 6);
    snprintf(line, sizeof line, "%.4g", p.qty);
    label(r, &xp_inter_14, XP_MUTED, line, 124, 6);
    if (p.hasPnl) {
      const auto pnl = xorr::displayPnl(p.pnl);
      xp_badge_right(r, pnl.amount.c_str(), pnl.direction < 0 ? 2 : pnl.direction > 0 ? 1 : 3, W - 2 * M - 8, 6);
    }
    else xp_badge_right(r, "P&L --", 3, W - 2 * M - 8, 6);
  }
  if (chip.length()) {
    const size_t displayed = std::min(size_t(3), size_t(pad.positionN) - page * 3);
    auto *note = xp_badge_at(S, chip.c_str(), 3, M, y + int(displayed) * 34 + 2);
    lv_obj_set_width(note, W - 2 * M);
  }
}

static void drawPredict(const PadState &pad) {
  const auto &p = pad.predict;
  header(pad, "devnet");
  if (!p.fresh(millis())) {
    ghostHero(&xp_ghost_think, "No live quote", XP_TEXT, BAR + 22);
    caption("Refresh markets in XOR Desktop", 186);
    return;
  }
  const auto &m = p.markets[p.selected];
  lv_obj_t *q = xp_wrap(xp_text_at(S, &xp_inter_16, XP_TEXT, fold(m.question).c_str(), M, BAR + 6), W - 2 * M);
  lv_label_set_long_mode(q, LV_LABEL_LONG_DOT); lv_obj_set_height(q, 2 * lv_font_get_line_height(&xp_inter_16));
  const int y = BAR + 52;
  xp_ring(S, 58, y + 46, 84, 7, float(m.probability), XP_UP);
  char b[64]; snprintf(b, sizeof b, "%.0f%%", m.probability * 100);
  lv_obj_t *pc = xp_text(S, &xp_inter_20, XP_TEXT, b); lv_obj_set_pos(pc, 58 - xp_text_width(&xp_inter_20, b, 0) / 2, y + 34);
  const uint32_t elapsed = uint32_t(millis() - p.receivedAt) / 1000, left = m.closesIn > elapsed ? m.closesIn - elapsed : 0;
  char closes[32];
  if (left >= 86400) snprintf(closes, sizeof closes, "%ud %uh", unsigned(left / 86400), unsigned(left % 86400 / 3600));
  else snprintf(closes, sizeof closes, "%uh %um", unsigned(left / 3600), unsigned(left % 3600 / 60));
  if (m.hasChange) snprintf(b, sizeof b, "%+.1f pp", m.change24h); else snprintf(b, sizeof b, "--");
  lv_obj_t *card = xp_card(S, 112, y + 8, W - M - 112, 58);
  label(card, &xp_inter_14, XP_MUTED, "24h", 12, 7); lv_obj_t *v1 = xp_text(card, &xp_inter_14, m.hasChange ? (m.change24h >= 0 ? XP_UP : XP_DOWN) : XP_DIM, b); lv_obj_align(v1, LV_ALIGN_TOP_RIGHT, -12, 7);
  xp_box(card, 12, 29, W - M - 112 - 24, 1, XP_LINE, 0);
  label(card, &xp_inter_14, XP_MUTED, "Closes in", 12, 34); lv_obj_t *v2 = xp_text(card, &xp_inter_14, XP_TEXT, closes); lv_obj_align(v2, LV_ALIGN_TOP_RIGHT, -12, 34);
  snprintf(b, sizeof b, "Buy $%.2f", p.sizeUsd);
  pills("No", b);
}
static void drawOutcomePositions(const PadState &pad, const xorr::Predict &p, uint32_t now) {
  header(pad, "devnet");
  if (!p.positionsMessage.empty() || p.positions.empty()) {
    ghostHero(&xp_ghost_empty, "No outcome positions", XP_TEXT, BAR + 24);
    if (!p.positionsMessage.empty()) chipAt("Needs setup", H - 26);
    return;
  }
  label(S, &xp_inter_20, XP_TEXT, "Outcomes", M, BAR + 6);
  const size_t page = (now / 12000) % std::max(size_t(1), (p.positions.size() + 2) / 3);
  for (size_t i = page * 3; i < p.positions.size() && i < (page + 1) * 3; ++i) {
    lv_obj_t *r = xp_row(S, M, BAR + 40 + int(i % 3) * 40, W - 2 * M, 36, false);
    char b[48]; snprintf(b, sizeof b, "%.3g / %.3g", p.positions[i].yes, p.positions[i].no);
    lv_obj_t *v = xp_text(r, &xp_inter_14, XP_UP, b); lv_obj_align(v, LV_ALIGN_RIGHT_MID, -10, 0);
    lv_obj_t *q = xp_text(r, &xp_inter_14, XP_TEXT, fit(fold(p.positions[i].question), &xp_inter_14, W - 2 * M - 120).c_str()); lv_obj_align(q, LV_ALIGN_LEFT_MID, 10, 0);
  }
  caption("YES / NO shares", H - 20);
}

inline void drawJournal(const PadState &pad, const xorr::Journal &j) {
  header(pad);
  if (!j.healthy) { ghostHero(&xp_ghost_fixing, "Journal unavailable", XP_TEXT, BAR + 22); return; }
  auto r = j.current();
  if (!r) { ghostHero(&xp_ghost_idle, "No decisions yet", XP_TEXT, BAR + 22); return; }
  const String act = lowerWord(fold(r->action));
  lv_obj_t *a = label(S, &xp_inter_20, sideColour(String(r->action.c_str())), act, M, BAR + 6);
  label(S, &xp_inter_20, XP_TEXT, " " + fit(fold(r->market), &xp_inter_20, 140), M + (xp_height(a) ? lv_obj_get_width(a) : 0), BAR + 6);
  xp_badge_right(S, (String(unsigned(j.selected + 1)) + " / " + String(unsigned(j.entries.size()))).c_str(), 3, W - M, BAR + 10);
  const bool filled = r->result == "filled";
  rows(BAR + 40, {{"Size", r->size.empty() ? String("--") : String("$") + r->size.c_str(), XP_TEXT},
                  {"Venue", r->venue.empty() ? String("--") : fold(r->venue), XP_TEXT},
                  {"Result", lowerWord(fold(r->result)), uint32_t(filled ? XP_UP : XP_DOWN)}});
  char when[48];
  if (r->time) { time_t stamp = r->time; struct tm t; gmtime_r(&stamp, &t); snprintf(when, sizeof when, "%04d-%02d-%02d %02d:%02d UTC", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min); }
  else snprintf(when, sizeof when, "time unavailable");
  caption(String(when) + " \xC2\xB7 turn knob", H - 20);
}
inline void drawAmbient(const PadState &pad, const xorr::Ambient &a) {
  (void)pad;
  xp_status_bar("Ambient", "UTC", XP_MUTED);
  const bool fresh = a.fresh(millis());
  lv_obj_t *g = xp_image(S, &xp_ghost_idle, 0, BAR + 4); lv_obj_align(g, LV_ALIGN_TOP_MID, 0, BAR + 4);
  const uint64_t now = a.epoch + uint32_t(millis() - a.receivedAt) / 1000;
  char clock[12]; snprintf(clock, sizeof clock, "%02u:%02u", unsigned(now / 3600 % 24), unsigned(now / 60 % 60));
  lv_obj_t *c = xp_text(S, &xp_inter_44, fresh ? XP_TEXT : XP_DIM, fresh ? clock : "--:--"); lv_obj_align(c, LV_ALIGN_TOP_MID, 0, 106);
  String line = fresh && std::isfinite(a.price) ? "SOL 1h close " + price(a.price) : String("SOL 1h close --");
  if (fresh && std::isfinite(a.pnl)) line += " \xC2\xB7 P&L " + money(a.pnl);
  caption(line, 164);
  caption("Any key wakes", H - 22);
}
static void drawCooldown(const PadState &pad, const PadState &p) {
  header(pad);
  const float fraction = p.tiltDuration ? std::min(1.f, float(p.tiltRemaining) / p.tiltDuration) : 1.f;
  xp_image(S, &xp_ghost_cooldown, M + 6, BAR + 30);
  label(S, &xp_inter_20, XP_TEXT, "Cooldown", M, BAR + 6);
  xp_ring(S, 222, BAR + 92, 112, 8, fraction, XP_ACCENT);
  const String remaining = p.tiltRemaining ? String(p.tiltRemaining / 60) + ":" + (p.tiltRemaining % 60 < 10 ? "0" : "") + String(p.tiltRemaining % 60) : String("--:--");
  lv_obj_t *t = xp_text(S, &xp_inter_28, XP_TEXT, remaining.c_str());
  lv_obj_set_pos(t, 222 - xp_text_width(&xp_inter_28, remaining.c_str(), 0) / 2, BAR + 76);
  caption("New trades paused \xC2\xB7 knob: why", H - 22);
}

static void drawScan(const PadState &pad, const xorr::Scan &s) {
  header(pad);
  const int y = ghostHero(&xp_ghost_scan, s.top.empty() ? String(s.loadingCount ? "Reading markets" : s.checkedCount ? "No setup found" : "Markets unavailable") : fit("Top: " + fold(s.topTrade()), &xp_inter_20, W - 2 * M), XP_TEXT, BAR + 4);
  rows(y + 6, {{"Checked", String(s.checkedCount), XP_TEXT}, {"Setups", s.setupCount >= 0 ? String(s.setupCount) : s.top.empty() ? String("0") : String("1+"), XP_TEXT}});
  if (s.unavailableCount) {
    String note;
    if (s.loadingCount) note = String(s.loadingCount) + " loading";
    if (s.unavailableCount > s.loadingCount) {
      if (note.length()) note += " · ";
      note += String(s.unavailableCount - s.loadingCount) + " unavailable";
    }
    chipAt(note, H - 38);
  } else caption("Knob: full scan", H - 20);
}

static void drawKeymap(const PadState &pad) {
  header(pad);
  label(S, &xp_inter_20, XP_TEXT, "Programmed keys", M, BAR + 6);
  for (int i = 0; i < 14; i++) {
    const int x = M + (i % 3) * 100, y = BAR + 38 + (i / 3) * 34;
    lv_obj_t *k = xp_box(S, x, y, 94, 28, XP_SURF2, 9);
    lv_obj_t *l = xp_text(k, &xp_inter_12, XP_TEXT, fit(fold(pad.keyLabels[i]), &xp_inter_12, 86).c_str());
    lv_obj_center(l);
  }
}

static void drawKilled(const PadState &pad) {
  header(pad);
  if (pad.flatten.visible() && !pad.rearmRequested) {
    const auto &f = pad.flatten;
    int y = ghostHero(&xp_ghost_kill, "Stopped", XP_DOWN, BAR + 4, &xp_inter_28);
    const String row = String(xorr::stoppedRow(f.stopped).c_str());
    if (row.length()) { centred(S, &xp_inter_14, XP_TEXT, row, y); y += 22; }
    if (f.orders + f.perps + f.outcomes) {
      char b[64]; snprintf(b, sizeof b, "Close %u orders \xC2\xB7 %u perps \xC2\xB7 %u outcomes", f.orders, f.perps, f.outcomes);
      centred(S, &xp_inter_14, XP_MUTED, b, y); y += 20;
    }
    String chip = String(xorr::setupChip(f.message).c_str());
    if (!chip.length() && f.message.find("Setup required") != std::string::npos) chip = "Needs setup";
    if (chip.length()) chipAt(chip + " \xC2\xB7 knob", H - 64);
    if (f.live(millis())) pills("No: keep", "Hold: flatten", true, pad.holdProgress, true);
    else pills("Latch on", nullptr);
    return;
  }
  const int y = ghostHero(&xp_ghost_kill, "Killed", XP_DOWN, BAR + 4, &xp_inter_28);
  centred(S, &xp_inter_14, XP_MUTED, "Trading latched off", y);
  if (pad.pairCode.length()) caption("Pair code " + pad.pairCode, y + 22);
  if (pad.rearmRequested) pills(nullptr, "Hold: rearm", true, pad.rearmProgress);
  else caption("Rearm from the desk", H - 28);
}

static void drawFactory(const PadState &pad) {
  label(S, &xp_inter_20, XP_TEXT, "Factory \xC2\xB7 self test", M, 6);
  xp_wrap(xp_text_at(S, &xp_inter_14, XP_TEXT, fold(pad.factoryInstruction).c_str(), M, 34), W - 2 * M);
  if (pad.factoryStage == 2) {
    label(S, &xp_inter_16, XP_TEXT, "Mic level", M, 92);
    xp_meter(S, M, 120, W - 2 * M, 20, pad.factoryMic / 100.0, XP_UP);
  }
  if (pad.factoryStage == 4) {
    // the panel test: pure primaries, white and black, then a one-pixel grid
    const uint32_t bars[] = {0xFF0000, 0x00FF00, 0x0000FF, 0xFFFFFF, 0x000000};
    for (int i = 0; i < 5; i++) xp_box(S, i * 64, 72, 64, 70, bars[i], 0);
    for (int x = 0; x < W; x += 8) xp_box(S, x, 150, 1, H - 150, XP_TEXT, 0);
    for (int y = 150; y < H; y += 8) xp_box(S, 0, y, W, 1, XP_TEXT, 0);
  }
}

static void drawListening(const PadState &pad) {
  header(pad);
  ghostHero(&xp_ghost_listen, "Listening\xE2\x80\xA6", XP_ACCENT, BAR + 22);
  caption("Release to send", 190);
}

static String usdShort(float v) { char b[24]; if (fabsf(v - roundf(v)) < 0.005f) snprintf(b, sizeof b, "$%.0f", v); else snprintf(b, sizeof b, "$%.2f", v); return b; }
static void drawReceipt(const PadState &pad) {
  header(pad);
  String side = pad.receiptSide; side.toLowerCase();
  const String t = side == "buy" ? "Bought " + usdShort(pad.receiptUsd) + " " + fold(pad.receiptSymbol)
                 : side == "sell" ? "Sold " + usdShort(pad.receiptUsd) + " " + fold(pad.receiptSymbol) : String("Filled");
  const int y = ghostHero(&xp_ghost_success, t, XP_TEXT, BAR + 14);
  const String sig = pad.receiptSignature;
  chipAt(sig.length() > 12 ? sig.substring(0, 4) + "\xE2\x80\xA6" + sig.substring(sig.length() - 4) : sig, y + 6, 1);
  const String where = pad.receiptCluster == "localfork" || pad.receiptExplorer.indexOf("cluster=custom") >= 0 ? "local fork"
                     : pad.receiptCluster == "devnet" || pad.receiptExplorer.indexOf("cluster=devnet") >= 0 ? "devnet" : "mainnet";
  caption(where, y + 30);
  pills("Done", nullptr);
}

static void drawReply(const PadState &pad) {
  header(pad);
  const String h = pad.replyHeadline.length() ? fold(pad.replyHeadline) : fit(fold(pad.reply), &xp_inter_20, W - 2 * M);
  const int y = ghostHero(&xp_ghost_agent, "", XP_TEXT, BAR + 10);
  xp_eyebrow(S, "AGENT", W / 2 - 22, y - 24);
  lv_obj_t *l = xp_wrap(xp_text(S, &xp_inter_20, XP_TEXT, h.c_str()), W - 4 * M);
  lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0); lv_obj_align(l, LV_ALIGN_TOP_MID, 0, y - 2);
  if (pad.voiceOff.length()) chipAt("Voice off", H - 46);
  caption("Knob: full answer", H - 20);
}

/** An agent key's answer: the ghost, the key's name, the desk's headline, and what the key does next. */
static const lv_image_dsc_t *agentGhost(const String &name) {
  if (name == "RISK") return &xp_ghost_alerts;
  if (name == "YIELD") return &xp_ghost_fund;
  if (name == "REBALANCE") return &xp_ghost_fixing;
  if (name == "GRID") return &xp_ghost_scan;
  if (name == "DCA") return &xp_ghost_pair;
  if (name == "MOMENTUM") return &xp_ghost_boton;
  return &xp_ghost_agent;
}
static void drawAnswer(const PadState &pad, uint32_t now) {
  using xorr::KeyAnim;
  header(pad);
  const auto &a = pad.keyAnim;
  const bool anim = a.active(now), answered = (int32_t)(pad.labelUntil - now) > 0 && pad.lastKeyLabel.length() && int32_t(pad.labelAt - a.start) >= -200;
  const lv_image_dsc_t *g = a.kind == KeyAnim::BotToggle ? (a.value < 0 ? &xp_ghost_think : a.value ? &xp_ghost_boton : &xp_ghost_paused)
                          : anim || !answered ? &xp_ghost_think : agentGhost(upper(pad.animLabel));
  const int gx = M + 4, gy = BAR + 24;
  xp_image(S, g, gx, gy);
  if (anim && a.kind == KeyAnim::Select) xp_ring(S, gx + 30, gy + 30, 74, 3, xorr::easeOut(a.progress(now)), XP_ACCENT);
  String name = answerName(fold(pad.lastKeyLabel));
  if (!answered || !name.length()) name = fold(pad.animLabel);
  const int tx = 96, tw = W - M - tx;
  const auto bot = answered && a.kind == KeyAnim::BotToggle ? xorr::botDisplay(pad.lastKeyLabel.c_str()) : xorr::BotDisplay{};
  if (!bot.name.empty()) name = bot.name.c_str();
  xp_eyebrow(S, upper(name).c_str(), tx, BAR + 32);
  // the headline on up to two lines (an older desk's long answer is cut there; its whole text is the detail page)
  const String h = !bot.name.empty() ? String(bot.on ? "Bot on" : "Bot off") : answered ? (pad.lastKeyHeadline.length() ? fold(pad.lastKeyHeadline) : answerHeadline(pad, 2 * tw - 40)) : String("Asking the desk\xE2\x80\xA6");
  lv_obj_t *hl = xp_wrap(xp_text_at(S, &xp_inter_20, XP_TEXT, h.c_str(), tx, BAR + 50), tw);
  lv_label_set_long_mode(hl, LV_LABEL_LONG_DOT); lv_obj_set_height(hl, 2 * lv_font_get_line_height(&xp_inter_20));
  if (answered && (bot.name.empty() ? fold(pad.lastKeyLabel) != fold(pad.lastKeyHeadline) : bot.hasDetail)) xp_badge_at(S, "Knob: full answer", 3, tx, BAR + 106);
  const bool on = a.kind == KeyAnim::BotToggle && a.value == 1;
  pills("Ask again", on ? "Hold: bot off" : "Hold: bot on");
}

// ── the key sheet: a key's short animation and its answer, over the screen it landed on ─────────────────────
/** A glyph that draws itself in: it rises into place and its opacity follows `t`. */
static lv_obj_t *glyph(lv_obj_t *p, const char *g, int cx, int cy, float t, uint32_t col, int rise = 6) {
  lv_obj_t *l = xp_text(p, &xp_inter_28, col, g);
  const int w = xp_text_width(&xp_inter_28, g, 0), h = lv_font_get_line_height(&xp_inter_28);
  lv_obj_set_pos(l, cx - w / 2, cy - h / 2 + int(rise * (1 - xorr::easeOut(t))));
  lv_obj_set_style_text_opa(l, lv_opa_t(std::clamp(t * 2.f, 0.f, 1.f) * 255), 0);
  return l;
}
static String knobValue(const PadState &pad) {
  char b[32];
  if (pad.knobMode == "size") snprintf(b, sizeof b, "$%.0f", pad.knobValue);
  else if (pad.knobMode == "leverage") snprintf(b, sizeof b, "%.0f×", pad.knobValue);
  else if (pad.knobMode == "slippage") snprintf(b, sizeof b, "%.3g%%", pad.knobValue / 100.0);
  else return fold(pad.market);
  return b;
}
/** Whether the screen now is an agent key's answer (it takes the whole screen). */
static bool agentAnswer(const PadState &pad, uint32_t now) {
  using xorr::KeyAnim;
  const auto k = pad.keyAnim.kind;
  if (k != KeyAnim::Select && k != KeyAnim::BotToggle) return false;
  return pad.keyAnim.active(now) || ((int32_t)(pad.labelUntil - now) > 0 && pad.lastKeyLabel.length());
}
/** The answer's words: the headline (or the answer cut to fit). */
inline uint32_t answerHoldMs(const PadState &pad, uint32_t baseMs) { (void)pad; return baseMs; }
inline bool answerScrolls(const String &) { return false; }
static void keySheet(const PadState &pad, uint32_t now, bool answer) {
  using xorr::KeyAnim;
  const auto &a = pad.keyAnim;
  const bool anim = a.active(now);
  const float p = anim ? a.progress(now) : 1.f, e = xorr::easeOut(p);
  const int top = H - 76, h = 70;
  lv_obj_t *c = xp_box(S, 6, top, W - 12, h, XP_SURF2, 18);
  const int icx = 36, icy = h / 2, tx = 70, tw = W - 12 - tx - 12;
  uint32_t col = XP_ACCENT;
  switch (a.kind) {
    case KeyAnim::Buy: case KeyAnim::Sell: {
      const bool up = a.kind == KeyAnim::Buy; col = up ? XP_UP : XP_DOWN;
      xp_box(c, icx - 22, icy - 22, 44, 44, up ? XP_UP_BG : XP_DOWN_BG, 22);
      glyph(c, up ? "\xE2\x86\x91" : "\xE2\x86\x93", icx, icy, p, col, up ? 10 : -10); break;
    }
    case KeyAnim::Confirm: xp_box(c, icx - 22, icy - 22, 44, 44, XP_ACCENT_BG, 22); xp_ring(c, icx, icy, 44, 3, e, XP_ACCENT); glyph(c, "\xE2\x9C\x93", icx, icy, p, XP_ACCENT); break;
    case KeyAnim::Refuse: col = XP_DOWN; xp_box(c, icx - 22, icy - 22, 44, 44, XP_DOWN_BG, 22); glyph(c, "\xE2\x9C\x97", icx, icy, p, XP_DOWN); break;
    case KeyAnim::Scan: xp_ring(c, icx, icy, 44, 3, e, XP_ACCENT); glyph(c, "\xE2\x86\x92", icx, icy, 1, XP_ACCENT, 0); break;
    case KeyAnim::Portfolio:
      for (int i = 0; i < 3; i++) {
        const float t = std::clamp(p * 1.8f - i * 0.3f, 0.f, 1.f);
        xp_box(c, icx - 16, icy - 12 + i * 11, std::max(1, int(32 * xorr::easeOut(t))), 4, i == 0 ? XP_TEXT : XP_MUTED, 2);
      }
      break;
    case KeyAnim::MicOpen: case KeyAnim::MicClose: { const float t = a.kind == KeyAnim::MicOpen ? e : 1 - e; xp_ring(c, icx, icy, 24 + int(20 * t), 2, 1, XP_ACCENT); xp_box(c, icx - 4, icy - 9, 8, 14, XP_ACCENT, 4); break; }
    case KeyAnim::Knob: {
      // the knob's four settings as chips, the live one lavender, its value big
      static const char *const modes[] = {"Size", "Market", "Leverage", "Slippage"};
      const int active = pad.knobMode == "size" ? 0 : pad.knobMode == "market" ? 1 : pad.knobMode == "leverage" ? 2 : 3;
      lv_obj_set_y(c, H - 96); lv_obj_set_height(c, 90);
      xp_chips(c, 10, 10, W - 32, 24, modes, 4, active);
      label(c, &xp_inter_28, XP_TEXT, fit(knobValue(pad), &xp_inter_28, W - 140), 12, 44);
      if (anim) { const int dir = a.value > 0 ? 1 : a.value < 0 ? -1 : 0; if (dir) xp_badge_right(c, dir > 0 ? "next \xE2\x86\x92" : "previous", 0, W - 24, 52); }
      return;
    }
    default:
      if (!answer) { lv_obj_delete(c); return; }
      xp_box(c, icx - 4, icy - 4, 8, 8, XP_ACCENT, 4);
      break;
  }
  xp_eyebrow_c(c, upper(fold(pad.animLabel)).c_str(), tx, 12, col);
  if (answer) label(c, &xp_inter_20, XP_TEXT, answerHeadline(pad, tw), tx, 30);
}
/** Over a decision the sheet would cover the facts, so a key's animation there is a small chip under the title. */
static void keyChip(const PadState &pad, uint32_t now) {
  using xorr::KeyAnim;
  const auto &a = pad.keyAnim;
  if (!a.active(now)) return;
  const int kind = a.kind == KeyAnim::Refuse ? 5 : a.kind == KeyAnim::Buy ? 1 : a.kind == KeyAnim::Sell ? 2 : 4;
  xp_badge_right(S, fold(pad.animLabel).c_str(), kind, W - M, 5);
}
inline void drawKeyAnim(const PadState &pad, uint32_t now, bool sheetHost) {
  using xorr::KeyAnim;
  const auto &a = pad.keyAnim;
  if (pad.killHold > 0 && !pad.killed) {
    beginFrame();
    header(pad);
    constexpr int ghostY = BAR + 14;
    xp_image(S, &xp_ghost_kill, (W - 72) / 2, ghostY);
    xp_ring(S, W / 2, ghostY + 36, 88, 4, pad.killHold, XP_DOWN);
    centred(S, &xp_inter_28, XP_TEXT, "Hold to stop", ghostY + 88);
    char b[24]; snprintf(b, sizeof b, "%.1f s remaining", 2.f * (1.f - std::min(1.f, pad.killHold)));
    caption(b, ghostY + 128);
    lv_obj_t *frame = xp_box(S, 0, 0, W, H, XP_NONE, 0);
    lv_obj_set_style_border_color(frame, lv_color_hex(XP_DOWN), 0);
    lv_obj_set_style_border_width(frame, 2, 0);
    return;
  }
  if (pad.agentHold > 0) {
    // An agent key on its way to a hold: the ring fills toward start / stop.
    lv_obj_t *c = xp_box(S, 6, H - 82, W - 12, 76, XP_SURF2, 18);
    xp_image(c, &xp_ghost_think, 8, 76 - 62);
    xp_ring(c, 40, 38, 70, 4, pad.agentHold, XP_ACCENT);
    xp_eyebrow(c, upper(fold(pad.animLabel)).c_str(), 82, 14);
    label(c, &xp_inter_20, XP_TEXT, "Hold for the bot", 82, 32);
    return;
  }
  if (a.kind == KeyAnim::KillDone && a.active(now)) {
    const float p = a.progress(now);
    // The latch frame fades around the edge while the stopped summary is visible.
    lv_obj_t *f = xp_box(S, 0, 0, W, H, XP_NONE, 0);
    lv_obj_set_style_border_color(f, lv_color_hex(XP_DOWN), 0); lv_obj_set_style_border_width(f, int(8 * (1 - p)) + 2, 0);
    return;
  }
  if (a.kind == KeyAnim::Confirm && a.active(now)) xp_burst(S, W / 2, H / 2, a.progress(now), XP_ACCENT);
  if (pad.portfolio.visible || pad.listening || pad.reply.length()) return;
  if (refusalVisible(pad, now)) return;
  if (pad.pending) { keyChip(pad, now); return; }
  if (a.kind == KeyAnim::Select || a.kind == KeyAnim::BotToggle) return;   // drawn as the answer screen
  // the answer belongs to this key only when it came after the key's press (an older one is not shown under it)
  const bool answer = sheetHost && (int32_t)(pad.labelUntil - now) > 0 && pad.lastKeyLabel.length() &&
                      (a.kind == KeyAnim::None || int32_t(pad.labelAt - a.start) >= -250);
  if (a.active(now) || answer || (sheetHost && knobSheetVisible(pad, now))) keySheet(pad, now, answer);
}

/**
 * One frame. Which screen to show is a property of the state, not a mode the firmware keeps: a pending decision
 * outranks everything, and an unreachable desk outranks a stale price. (The order is padMirrorView's, padstate.h.)
 * Returns whether the screen hosts the key-answer sheet (home, positions, offline, receipt, ability, keymap).
 */
static void drawHardware(const PadState &p) {
  if(p.deskPage=="call"){
    // A strategy call from the desk (CoinGecko data): the ghost, NEW CALL, which way, why, the preset, the countdown,
    // and the three keys that answer it. Green / red only say up / down.
    const bool up=p.deskSide!="short";
    const uint32_t now=millis(),col=up?XP_UP:XP_DOWN;
    const int left=xorr::callSecondsLeft(p.deskCallUntil,now);
    xp_status_bar("Strategy call",p.deskNetwork.c_str(),XP_MUTED);
    lv_obj_t *hero=xp_hero(S,M,30,W-2*M,86);
    xp_image(hero,&xp_ghost_alerts,0,7);
    xp_eyebrow(hero,"NEW CALL",78,12);
    xp_text_right(hero,&xp_inter_16,XP_ACCENT,(String(left)+"s").c_str(),12,8);
    const char *arrow=up?"\xE2\x86\x91":"\xE2\x86\x93";
    xp_text_at(hero,&xp_inter_20,col,arrow,78,34);
    const int aw=xp_text_width(&xp_inter_20,arrow,0)+4;
    label(hero,&xp_inter_20,XP_TEXT,fit(fold(p.deskHeadline),&xp_inter_20,W-2*M-78-aw-6),78+aw,34);
    const float frac=p.deskCallMs?std::clamp(float(int32_t(p.deskCallUntil-now))/float(p.deskCallMs),0.f,1.f):0.f;
    xp_meter(hero,78,68,W-2*M-78-12,3,frac,XP_ACCENT);
    rows(124,{{p.deskRowNames[0].length()?p.deskRowNames[0]:String("Strategy"),fold(p.deskRowValues[0]),XP_TEXT},
              {p.deskRowNames[1].length()?p.deskRowNames[1]:String("Why"),fold(p.deskRowValues[1]),col},
              {p.deskRowNames[2].length()?p.deskRowNames[2]:String("Preset"),fold(p.deskRowValues[2]),XP_TEXT}});
    const char *caps[]={"BUY \xE2\x86\x91","SELL \xE2\x86\x93","\xE2\x9C\x97"},*words[]={"agree","fade","skip"};
    int total=0,widths[3];
    for(int i=0;i<3;i++){widths[i]=xp_text_width(&xp_inter_12,caps[i],0)+12+5+xp_text_width(&xp_inter_12,words[i],0);total+=widths[i];}
    const int gap=(W-2*M-total)/2;
    for(int i=0,x=M;i<3;i++){
      xp_keycap(S,caps[i],x,H-25);
      label(S,&xp_inter_12,XP_MUTED,words[i],x+xp_text_width(&xp_inter_12,caps[i],0)+12+5,H-23);
      x+=widths[i]+gap;
    }
    return;
  }
  if(p.deskPage=="market_tools"){
    xp_status_bar(p.deskVenue.c_str(),p.deskNetwork.c_str(),XP_MUTED);
    label(S,&xp_inter_20,XP_TEXT,fit(p.deskHeadline,&xp_inter_20,W-2*M),M,32);
    for(int i=0;i<3;i++)if(p.deskRowNames[i].length()){
      lv_obj_t *row=xp_row(S,M,66+i*38,W-2*M,34,false);
      label(row,&xp_inter_14,XP_MUTED,p.deskRowNames[i],10,8);
      xp_text_right(row,&xp_inter_16,XP_TEXT,p.deskRowValues[i].c_str(),10,7);
    }
    int start=std::min((p.deskChoice/3)*3,std::max(0,p.deskActionCount-3));
    for(int i=start;i<p.deskActionCount && i<start+3;i++)
      xp_button(S,M+(i-start)*101,198,94,36,p.deskPills[i].c_str(),i==p.deskChoice,true);
    return;
  }
  if(p.deskPage=="prediction"){
    xp_status_bar(p.deskVenue.length()?p.deskVenue.c_str():"XORR Markets",p.deskNetwork.c_str(),XP_MUTED);
    lv_obj_t *hero=xp_hero(S,M,38,W-2*M,122);
    xp_eyebrow(hero,"PREDICTION",12,14);
    label(hero,&xp_inter_20,XP_TEXT,fit(p.deskHeadline,&xp_inter_20,270),12,44);
    String cents=String(p.deskChoice==1?p.deskNoCents:p.deskYesCents)+" cents";
    xp_badge_at(hero,cents.c_str(),0,12,78);
    label(S,&xp_inter_14,XP_MUTED,p.deskWindow.length()?p.deskWindow+"   $5":String("Order size  $5"),M,171);
    xp_button(S,M,198,92,36,p.deskVenue=="Jupiter Prediction"?"YES / Up":"YES",p.deskChoice==0,true);
    xp_button(S,M+102,198,92,36,p.deskVenue=="Jupiter Prediction"?"NO / Down":"NO",p.deskChoice==1,true);
    xp_button(S,M+204,198,92,36,"Browse",p.deskChoice==2,true);
    return;
  }
  if(p.deskPage=="perp" || p.deskPage=="perp_fill"){
    xp_status_bar(p.deskVenue.length()?p.deskVenue.c_str():"Perps",p.deskNetwork.c_str(),XP_MUTED);
    if(p.deskPage=="perp_fill"){
      lv_obj_t *hero=xp_hero(S,M,40,W-2*M,124);
      xp_image(hero,&xp_ghost_success,12,24);label(hero,&xp_inter_20,XP_UP,p.deskHeadline.length()?p.deskHeadline:String("Order filled"),96,45);
      xp_button(S,M,198,144,36,"Back",p.deskChoice==0,true);
      xp_button(S,M+152,198,144,36,"Detail",p.deskChoice==1,true);
      return;
    }
    label(S,&xp_inter_20,XP_TEXT,p.deskOperation!="open"?p.deskHeadline:(p.deskSide=="short"?String("Short "):String("Long "))+p.deskMarket,M,32);
    const char *labels[]={"Venue","Size x Leverage","Liq price"};
    bool opening=p.deskOperation=="open";
    if(!opening)labels[1]=(p.deskOperation=="sl" || p.deskOperation=="tp")?"Trigger":p.deskOperation=="half" || p.deskOperation=="full"?"Reduce":"Collateral";
    bool fixed=p.deskOperation=="half" || p.deskOperation=="full";
    if(opening && p.deskChoice<2)labels[1]=p.deskChoice==0?(p.deskEditing?"Turning size":"Edit size"):(p.deskEditing?"Turning leverage":"Edit leverage");
    if(!opening && !fixed && p.deskChoice==0)labels[1]=p.deskOperation=="sl" || p.deskOperation=="tp"?"Edit trigger":"Edit collateral";
    String amount=p.deskOperation=="half"?"50%":p.deskOperation=="full"?"100%":"$"+String(p.deskSize);
    String values[]={p.deskVenue.length()?p.deskVenue:String("Phoenix"),opening?amount+" x "+String(p.deskLeverage):amount,
      !p.deskTicketId.length()?String("Refresh quote"):p.deskQuoted?price(p.deskLiquidation):String("No positive price")};
    for(int i=0;i<3;i++){
      lv_obj_t *row=xp_row(S,M,66+i*37,W-2*M,34,i==1 && (opening?p.deskChoice<2:!fixed && p.deskChoice==0));
      label(row,&xp_inter_14,XP_MUTED,labels[i],10,8);
      xp_text_right(row,&xp_inter_16,XP_TEXT,values[i].c_str(),10,7);
    }
    if(!opening){
      int choice=p.deskChoice+(fixed?1:0);
      xp_button(S,M,198,94,36,p.deskTicketId.length()?(p.deskNetwork=="Mainnet sim"?"Simulate":"Review"):"Quote",choice==1,true);
      xp_button(S,M+101,198,94,36,"Position",choice==2,true);
      xp_button(S,M+202,198,94,36,"Detail",choice==3,true);
      return;
    }
    if(p.deskChoice>=5){
      xp_button(S,M,198,94,36,p.deskTicketId.length()?"Review":"Quote",false,true);
      xp_button(S,M+101,198,94,36,"Detail",p.deskChoice==5,true);
      xp_button(S,M+202,198,94,36,"Markets",p.deskChoice==6,true);
      return;
    }
    xp_button(S,M,198,94,36,"Long",p.deskChoice==2,true);
    xp_button(S,M+101,198,94,36,"Short",p.deskChoice==3,true);
    xp_button(S,M+202,198,94,36,p.deskTicketId.length()?(p.deskNetwork=="Mainnet sim"?"Simulate":"Review"):"Quote",p.deskChoice==4,true);
    return;
  }
  if(p.deskPage=="alert"){
    xp_status_bar("Price alert","",XP_MUTED);
    lv_obj_t *hero=xp_hero(S,M,40,W-2*M,128);
    xp_image(hero,&xp_ghost_alerts,10,28);
    xp_eyebrow(hero,"ALERT HIT",88,36);
    label(hero,&xp_inter_20,XP_TEXT,fit(p.deskHeadline,&xp_inter_20,200),88,58);
    xp_button(S,M,198,144,36,"Buy $5",p.deskChoice==0,true);
    xp_button(S,M+152,198,144,36,"Dismiss",p.deskChoice==1,true);
    return;
  }
  if(p.deskPage=="limits"){
    xp_status_bar("Limits","Local fork",XP_MUTED);
    label(S,&xp_inter_20,XP_TEXT,p.deskOpen?"Grant limits":"Proposed limits",M,32);
    const char *names[]={"Per trade","Per day","Expires"};
    String values[]={"$"+String(p.deskPer),"$"+String(p.deskDay),p.deskExpiry.length()?p.deskExpiry:String(p.deskMinutes)+" min"};
    for(int i=0;i<3;i++){
      lv_obj_t *row=xp_row(S,M,63+i*40,W-2*M,37,p.deskChoice==i);
      label(row,&xp_inter_14,XP_MUTED,names[i],10,9);
      xp_text_right(row,&xp_inter_16,p.deskChoice==i?XP_ACCENT:XP_TEXT,values[i].c_str(),10,8);
    }
    xp_button(S,M,198,144,36,p.deskOpen?"Update":"Set limits",p.deskChoice==3,true);
    xp_button(S,M+152,198,144,36,"Revoke",p.deskChoice==4,p.deskOpen);
    return;
  }
  xp_status_bar(p.deskPage=="autopilot"?"Autopilot":"Hardware desk", "", XP_MUTED);
  lv_obj_t *hero=xp_hero(S,M,30,W-2*M,80);
  xp_image(hero,p.deskOpen ? &xp_ghost_agent : &xp_ghost_paused,8,10);
  label(hero,&xp_inter_14,XP_ACCENT,p.deskState,78,12);
  label(hero,&xp_inter_20,XP_TEXT,fit(p.deskHeadline,&xp_inter_20,208),78,35);
  if(p.deskPage=="autopilot"){
    label(S,&xp_inter_14,XP_TEXT,"Today $"+String(p.deskSpent,2)+" of $"+String(p.deskCap,2),M,115);
    xp_meter(S,M,138,W-2*M,3,p.deskCap>0 ? p.deskSpent/p.deskCap : 0,XP_ACCENT);
    for(int i=0;i<2;i++)label(S,&xp_inter_14,XP_MUTED,fit(p.deskTrades[i],&xp_inter_14,288),M+4,148+21*i);
    const char *names[]={p.deskOpen && !p.deskRunning?"Resume":"Pause","Trade now","Limits"};
    for(int i=0;i<3;i++)xp_button(S,M+i*100,198,96,36,names[i],p.deskChoice==i,i==2 || p.deskOpen || (i==0 && p.deskRunning));
  } else {
    xp_button(S,M,198,144,36,"Back",p.deskChoice==0,true);
    xp_button(S,M+152,198,144,36,"Detail",p.deskChoice==1,true);
  }
}

static bool drawScreen(const PadState &pad, const ChartState &ch) {
  highContrastTheme = pad.highContrast;
  const uint32_t now = millis();
  if (pad.factory) { drawFactory(pad); return false; }
  if (pad.detailVisible && pad.detailText.length() && !(pad.pending && pad.ok)) { drawDetail(pad); return false; }
  if (pad.killed) {
    if (pad.clearSigning && pad.flatten.review(std::string(pad.signalId.c_str())) && !pad.rearmRequested) { drawConfirm(pad, ch); return false; }
    drawKilled(pad); return false;
  }
  if (pad.updating) {
    header(pad);
    label(S, &xp_inter_20, XP_TEXT, "Updating", M, BAR + 6);
    xp_text_at(S, &xp_inter_44, XP_TEXT, (String(pad.otaProgress) + "%").c_str(), M - 2, BAR + 44);
    xp_meter(S, M, BAR + 112, W - 2 * M, 6, pad.otaProgress / 100.0, XP_ACCENT);
    caption("Keep USB power on", H - 22);
    return false;
  }
  if (pad.errorCode.length()) {
    header(pad);
    const int y = ghostHero(&xp_ghost_fixing, "Action needed", XP_TEXT, BAR + 4);
    chipAt(fit(fold(pad.errorCode), &xp_inter_12, W - 4 * M), y + 4, 2);
    centred(S, &xp_inter_14, XP_MUTED, fit(fold(pad.errorFix), &xp_inter_14, W - 2 * M), y + 32);
    caption("Key: dismiss \xC2\xB7 knob: details", H - 20);
    return false;
  }
  if (pad.alertsOnly) {
    header(pad);
    const int y = ghostHero(&xp_ghost_alerts, "Alerts only", XP_TEXT, BAR + 4);
    if (pad.alertNotice.length()) centred(S, &xp_inter_16, XP_TEXT, fit(fold(pad.alertNotice), &xp_inter_16, W - 2 * M), y + 6);
    caption("Desk offline \xC2\xB7 no trades", H - 20);
    return false;
  }
  if (pad.pairCode.length()) {
    header(pad);
    label(S, &xp_inter_20, XP_TEXT, "Pair", M, BAR + 8);
    xp_text_at(S, &xp_inter_28, XP_ACCENT, pad.pairCode.c_str(), M, BAR + 44);
    label(S, &xp_inter_14, XP_MUTED, "Same as the", M, BAR + 86);
    label(S, &xp_inter_14, XP_MUTED, "BLE passkey", M, BAR + 104);
    if (!pad.ok) xp_badge_at(S, "Offline", 3, M, BAR + 132);
    drawQr(S, pad.pairQr, W - M - 168, BAR + 6, 168);
    caption("Scan with the XOR app", H - 20);
    return false;
  }
  if (pad.abilityReview) {
    // The key being trusted, in full: the other exception to the budget.
    header(pad);
    label(S, &xp_inter_20, XP_TEXT, "Trust developer?", M, BAR + 6);
    lv_obj_t *c = xp_card(S, M, BAR + 38, W - 2 * M, 92);
    for (int i = 0; i < 4; ++i) label(c, &xp_inter_16, XP_TEXT, pad.abilityDeveloper.substring(i * 16, (i + 1) * 16), 12, 6 + i * 21);
    pills("No", "Hold to trust", true, pad.holdProgress);
    return false;
  }
  if (pad.tiltBlocked && !(pad.pending && pad.tiltAllowed) && !pad.fund.visible && !pad.portfolio.visible && !pad.predict.positionsVisible && !(pad.liqGuard.fresh(now) && !pad.pending)) { drawCooldown(pad, pad); return false; }
  if (padScanVisible(pad, now)) { drawScan(pad, pad.scan); return false; }
  if (pad.pending && pad.ok) { drawConfirm(pad, ch); return false; }
  if (pad.ok && !pad.listening && pad.liqGuard.fresh(now)) { drawLiqGuard(pad, pad.liqGuard); return false; }
  if (pad.listening) { drawListening(pad); return false; }
  if (!pad.ok) { drawOffline(pad); return true; }
  if (pad.deskPage.length() && padDeskAvailable(pad,now)) { drawHardware(pad); return false; }
  if (receiptVisible(pad, now)) { drawReceipt(pad); return false; }
  if (pad.fund.visible) { drawFund(pad, pad.fund); return false; }
  if (pad.portfolio.visible) { drawPortfolio(pad, pad.portfolio); return false; }
  if (pad.predict.positionsVisible) { drawOutcomePositions(pad, pad.predict, now); return false; }
  if (pad.abilityWidget.length() && !pad.reply.length()) {
    header(pad);
    xp_eyebrow(S, upper(fit(fold(pad.abilityName), &xp_inter_12, W - 2 * M)).c_str(), M, BAR + 8);
    lv_obj_t *w = xp_wrap(xp_text_at(S, &xp_inter_20, XP_TEXT, fold(pad.abilityWidget).c_str(), M, BAR + 28), W - 2 * M);
    lv_label_set_long_mode(w, LV_LABEL_LONG_DOT); lv_obj_set_height(w, 3 * lv_font_get_line_height(&xp_inter_20));
    return true;
  }
  if (pad.reply.length()) { drawReply(pad); return false; }
  if (refusalVisible(pad, now)) {
    header(pad);
    const int y = ghostHero(&xp_ghost_cooldown, "Refused", XP_DOWN, BAR + 8);
    const bool received = (int32_t)(pad.labelAt - pad.keyAnim.start) >= -1;
    const String reason = received && pad.lastKeyHeadline.length() ? fold(pad.lastKeyHeadline) : String("Refused by desk");
    centred(S, &xp_inter_16, XP_TEXT, fit(reason, &xp_inter_16, W - 2 * M), y + 6);
    pills("OK", nullptr);
    return false;
  }
  if (agentAnswer(pad, now)) { drawAnswer(pad, now); return false; }
  if (pad.journal.visible) { drawJournal(pad, pad.journal); return false; }
  if (pad.ambient.visible) { drawAmbient(pad, pad.ambient); return false; }
  if (pad.predict.enabled && (int32_t)(pad.keymapUntil - now) <= 0) { drawPredict(pad); return false; }
  if (knobSheetVisible(pad, now)) { drawHome(pad, ch); return true; }
  // Nothing open beside a live chart: stay on the chart rather than flipping to an empty positions page every 6 s.
  if (pad.positionsVisible || (pad.positionCount >= 0 && !(pad.positionCount == 0 && pad.chartLive) && (now / 6000) % 2 == 1)) { drawPositions(pad, now); return true; }
  if (pad.pending) { drawConfirm(pad, ch); return false; }
  if ((int32_t)(pad.keymapUntil - now) > 0) { drawKeymap(pad); return true; }
  drawHome(pad, ch);
  return true;
}

/** The Autopilot notice is up: a trade the desk made by itself, for a few seconds, never over a decision. */
inline bool noticeVisible(const PadState &p, uint32_t now) {
  return p.noticeTitle.length() && (int32_t)(p.noticeUntil - now) > 0 && p.ok && !p.pending && !p.killed && !p.factory &&
         !p.updating && !p.listening && !p.errorCode.length() && !p.pairCode.length() && !p.detailVisible &&
         p.killHold <= 0 && p.agentHold <= 0 && !p.keyAnim.active(now) && (int32_t)(p.labelUntil - now) <= 0;
}
/** The notice: the key sheet's shape, the side's arrow (green up, red down; muted when it was not sent), AUTOPILOT,
 * what it did, and who and where in one muted line. Any key closes it. */
static void noticeSheet(const PadState &p) {
  const int top = H - 76, h = 70;
  lv_obj_t *c = xp_box(S, 6, top, W - 12, h, XP_SURF2, 18);
  const int icx = 36, icy = h / 2, tx = 70, tw = W - 12 - tx - 12;
  const uint32_t col = p.noticeFailed ? XP_MUTED : p.noticeUp ? XP_UP : XP_DOWN;
  xp_box(c, icx - 22, icy - 22, 44, 44, p.noticeFailed ? XP_SURF3 : p.noticeUp ? XP_UP_BG : XP_DOWN_BG, 22);
  glyph(c, p.noticeFailed ? "\xE2\x9C\x97" : p.noticeUp ? "\xE2\x86\x91" : "\xE2\x86\x93", icx, icy, 1, col, 0);
  xp_eyebrow(c, "AUTOPILOT", tx, 10);
  label(c, &xp_inter_16, XP_TEXT, fit(fold(p.noticeTitle), &xp_inter_16, tw), tx, 26);
  label(c, &xp_inter_12, XP_MUTED, fit(fold(p.noticeDetail), &xp_inter_12, tw), tx, 48);
}

/** Build the frame on the active screen. display.h (or tools/uipreview) then refreshes it. */
static void drawFrame(const PadState &pad, const ChartState &ch) {
  beginFrame();
  const bool host = drawScreen(pad, ch);
  if (!pad.factory && !(pad.detailVisible && pad.detailText.length())) drawKeyAnim(pad, millis(), host);
  if (noticeVisible(pad, millis())) noticeSheet(pad);
  if (pad.highContrast) whiten(S);
}

/** Once at start: the logo table. */
static void begin() { xp_set_logos(XP_LOGOS, XP_LOGO_N); }

}  // namespace ui
