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
// tools/uipreview hands it one that writes a PNG, so the PNG is the frame the panel shows.
//
// A frame is rebuilt from the state every draw (drawFrame cleans the screen and builds it again), so a frame depends
// on (state, millis) and nothing else: no LVGL animation runs between draws.
//
// WHAT THIS SCREEN IS FOR
//
// It is read from two feet away, at a glance, by someone who is doing something else. So it answers three questions
// in descending size: what is it worth (the price), is anyone minding it (armed / stopped / waiting on you), and is the
// exchange open (the hours strip). These are tokenized shares: NVDAx trades at 3am on a Sunday and the New York Stock
// Exchange does not, so the hours strip is never absent and never subtle.
//
// THE LOOK is XORR's (xorr-v2 src/ui/tokens.ts): a black stage, one lavender accent with deep-purple ink on it, white
// text, green and red only for up / down and fills, no outlines; Inter, and Baloo 2 for the wordmark; the XORR ghost
// where a state wants a face.
// ─────────────────────────────────────────────────────────────────────────────
namespace ui {

constexpr int W = 320, H = 240;
static constexpr int M = XP_M;

static bool highContrastTheme = false;
static lv_obj_t *S = nullptr;   // this frame's screen

// ── text ───────────────────────────────────────────────────────────────────
/** Desk text as the pad's fonts draw it (logic/presentation.h glyphFold): nothing dropped, nothing as noise. */
static String fold(const String &s) { return String(xorr::glyphFold(std::string(s.c_str())).c_str()); }
static String fold(const std::string &s) { return String(xorr::glyphFold(s).c_str()); }
static String upper(String s) { s.toUpperCase(); return s; }

static void fmtPrice(char *b, size_t n, float p) {
  if (p <= 0)          snprintf(b, n, "$--");
  else if (p >= 10000) snprintf(b, n, "$%.0f", p);
  else if (p >= 100)   snprintf(b, n, "$%.2f", p);
  else if (p >= 1)     snprintf(b, n, "$%.3f", p);
  else                 snprintf(b, n, "$%.4f", p);
}
/** "$59563" -> "$59,563": the same digits, grouped, for the big price only. */
static void groupThousands(char *b, size_t n) {
  char *dot = strchr(b, '.'); size_t whole = dot ? size_t(dot - b) : strlen(b);
  const size_t lead = b[0] == '$' ? 1 : 0, digits = whole - lead;
  if (digits <= 3) return;
  char out[48]; size_t o = 0;
  for (size_t i = 0; i < strlen(b) && o < sizeof out - 1; i++) {
    out[o++] = b[i];
    if (i >= lead && i < whole - 1 && (whole - 1 - i) % 3 == 0) out[o++] = ',';
  }
  out[o] = 0; snprintf(b, n, "%s", out);
}
static lv_obj_t *label(lv_obj_t *p, const lv_font_t *f, uint32_t col, const String &s, int x, int y) {
  return xp_text_at(p, f, col, s.c_str(), x, y);
}
static lv_obj_t *para(lv_obj_t *p, const lv_font_t *f, uint32_t col, const String &s, int x, int y, int w) {
  return xp_wrap(xp_text_at(p, f, col, s.c_str(), x, y), w);
}
/** A paragraph that may not fit in `maxH`: it shows page `page` of the lines that do, never a cut line. Returns the
 * number of pages. */
static int pagedPara(lv_obj_t *p, const lv_font_t *f, uint32_t col, const String &s, int x, int y, int w, int maxH, int page, bool centre = false) {
  lv_obj_t *box = xp_box(p, x, y, w, maxH, XP_NONE, 0);
  lv_obj_t *l = para(box, f, col, s, 0, 0, w);
  if (centre) lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
  const int lh = lv_font_get_line_height(f), per = std::max(1, maxH / lh), lines = std::max(1, xp_height(l) / lh);
  const int pages = (lines + per - 1) / per;
  lv_obj_set_y(l, -(page % pages) * per * lh);
  lv_obj_set_height(box, per * lh);
  return pages;
}
/** "2/3" in a muted pill, right-aligned at (W - M, y), when a paged paragraph has more than one page. */
static void pageBadge(int pages, int page, int y) {
  if (pages <= 1) return;
  char b[16]; snprintf(b, sizeof b, "%d/%d", page % pages + 1, pages);
  xp_badge_right(S, b, 3, W - M, y);
}
/** Desk text in one row: scrolls in place when longer (never cut with "…"). */
static lv_obj_t *row(lv_obj_t *p, const lv_font_t *f, uint32_t col, const String &s, int x, int y, int w, uint32_t elapsed) {
  return xp_marquee(p, f, col, s.c_str(), x, y, w, elapsed);
}
/** A row that loops: hold, scroll to the end, hold, start again — for text with no "appeared at" time. */
static lv_obj_t *loopRow(lv_obj_t *p, const lv_font_t *f, uint32_t col, const String &s, int x, int y, int w, uint32_t now) {
  const int tw = xp_text_width(f, s.c_str(), 0);
  if (tw <= w) return xp_text_at(p, f, col, s.c_str(), x, y);
  const uint32_t steps = uint32_t((tw - w + XP_MARQUEE_STEP_PX - 1) / XP_MARQUEE_STEP_PX);
  const uint32_t cycle = XP_MARQUEE_HOLD_MS + steps * XP_MARQUEE_STEP_MS + 1600;
  return xp_marquee(p, f, col, s.c_str(), x, y, w, now % cycle);
}

/** Badges laid left to right from (x, y), 4 px apart. Returns where the next thing goes. */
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
static void statusBar(const PadState &pad) {
  String right;
  if (pad.link.length()) right = pad.link;
  if (pad.nyTime.length()) { if (right.length()) right += " \xC2\xB7 "; right += pad.nyTime + " NY"; }
  xp_status_bar(fold(profileChip(pad)).c_str(), right.c_str(), XP_MUTED);
}
/** A sub-screen's top: title, an optional line under it, and the bar's wordmark kept small on the right. */
static int titleBar(const String &title, const String &sub = String(), uint32_t col = XP_TEXT) {
  label(S, &xp_inter_20, col, title, M, 6);
  xp_image(S, &xp_mark_16, W - M - 16, 9);
  if (sub.length()) { loopRow(S, &xp_inter_12, XP_MUTED, sub, M, 32, W - 2 * M, millis()); return 52; }
  return 36;
}
/** The bottom hint: what the keys do here, in small caps. */
static void hint(const String &s) {
  const String t = fold(s);
  loopRow(S, &xp_inter_12, XP_DIM, t, M, H - 6 - lv_font_get_line_height(&xp_inter_12), W - 2 * M, millis());
}
static uint32_t hoursColour(const String &st) {
  if (st == "OPEN") return XP_UP;
  if (st == "PRE" || st == "AFTER" || st == "CRYPTO") return XP_ACCENT;
  return XP_MUTED;   // weekend / holiday / overnight: the listing is shut, the token trades anyway
}
static const char *hoursTag(const String &st) {
  if (st == "OPEN")      return "NYSE open";
  if (st == "PRE")       return "Pre-market";
  if (st == "AFTER")     return "After hours";
  if (st == "WEEKEND")   return "Weekend";
  if (st == "HOLIDAY")   return "Holiday";
  if (st == "OVERNIGHT") return "Overnight";
  if (st == "CRYPTO")    return "24/7";
  return "Market";
}
/** The hours strip: always drawn on the home screen, at the bottom. Returns its top. */
static int hoursStrip(const PadState &pad, int bottom) {
  const bool known = pad.hoursState.length() > 0;
  const uint32_t col = known ? hoursColour(pad.hoursState) : XP_DIM;
  const String tag = known ? String(hoursTag(pad.hoursState)) : String("Market");
  const String note = !known ? String("the desk did not say whether the exchange is open")
                    : pad.hoursNote.length() ? fold(pad.hoursNote) : String(pad.marketOpen ? "the exchange is open" : "this trades anyway");
  const int tagW = xp_text_width(&xp_inter_16, tag.c_str(), 0);
  const int noteX = 26 + tagW + 10, noteW = W - 2 * M - noteX - 10;
  const int noteH = std::max(16, [&] { lv_obj_t *t = para(S, &xp_inter_12, XP_MUTED, note, 0, 0, noteW); int h = xp_height(t); lv_obj_delete(t); return h; }());
  const int h = std::max(32, noteH + 14), top = bottom - h;
  lv_obj_t *c = xp_box(S, M, top, W - 2 * M, h, XP_SURF, 12);
  xp_box(c, 12, h / 2 - 4, 8, 8, col, 4);
  label(c, &xp_inter_16, XP_TEXT, tag, 26, h / 2 - 10);
  lv_obj_t *n = para(c, &xp_inter_12, XP_MUTED, note, noteX, 0, noteW);
  lv_obj_align(n, LV_ALIGN_LEFT_MID, noteX, 0);
  return top;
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

// ── screens ───────────────────────────────────────────────────────────────

void drawOffline(const PadState &pad) {
  statusBar(pad);
  xp_empty_state(S, 34, &xp_ghost_offline, "No answer from the desk",
                 "The pad is not making anything up while it cannot reach the backend. Check the desk app is running and the URL in settings.");
  lv_obj_t *b = xp_badge(S, "OFFLINE \xC2\xB7 nothing will execute", 2);
  lv_obj_align(b, LV_ALIGN_BOTTOM_MID, 0, -8);
}

/** Market pulse: what it is worth, who is minding it, is the floor open. */
void drawHome(const PadState &pad, const ChartState &ch) {
  statusBar(pad);
  const String sym = pad.market.length() ? pad.market : String("--");
  xp_mono(S, sym.c_str(), XP_ACCENT, M, 30, 34);
  label(S, &xp_inter_20, XP_TEXT, fold(sym), 54, 27);
  // the agent holding the baton, and what it can spend
  String sub = pad.agent.length() ? pad.agent : String("no agent");
  if (pad.dayLimit > 0) sub += String(" \xC2\xB7 $") + String(pad.spentToday >= 0 ? pad.spentToday : 0) + " of $" + String(pad.dayLimit) + " today";
  int right = W - M;
  if (!pad.armed) right = xp_badge_right(S, "STOPPED", 5, right, 30) - 4;
  else            right = xp_badge_right(S, "ARMED", 0, right, 30) - 4;
  if (pad.autoAccept) right = xp_badge_right(S, "AUTO", 4, right, 30) - 4;
  if (!pad.remembers) { const int bx = badgeRow(54, 51, {{"MEMORY WIPED", 2}}); label(S, &xp_inter_12, XP_MUTED, "running on fallback limits", bx, 53); }
  else loopRow(S, &xp_inter_12, XP_MUTED, fold(sub), 54, 52, W - M - 54, millis());

  // the price: the chart's close when it is for this market, else /pad's
  const bool fresh = ch.ok && ch.symbol == pad.market;
  const float px = (fresh && ch.price > 0) ? ch.price : pad.price;
  char buf[48];
  fmtPrice(buf, sizeof buf, px); groupThousands(buf, sizeof buf);
  xp_money(S, buf, M - 2, 66, px > 0 ? XP_TEXT : XP_DIM);
  if (fresh && ch.hasChange) xp_change(S, ch.change24h, " 24h", W - M, 92);
  else xp_badge_right(S, "24h --", 3, W - M, 92);

  const int stripTop = hoursStrip(pad, H - 6);
  const int Y0 = 122, Y1 = stripTop - 6;
  if (fresh && ch.n >= 2 && ch.hi > ch.lo) {
    const bool rising = ch.closes[ch.n - 1] >= ch.closes[0];
    xp_chart(S, 2, Y0, W - 4, Y1 - Y0, ch.closes, ch.n, rising, nullptr);
    fmtPrice(buf, sizeof buf, ch.hi); label(S, &xp_inter_12, XP_DIM, buf, M, Y0 - 4);
    snprintf(buf, sizeof buf, "%uh", (unsigned)(ch.n - 1));
    xp_text_right(S, &xp_inter_12, XP_DIM, buf, M, Y0 - 4);
  } else {
    const String why = ch.error.length() ? fold(ch.error) : !pad.chainOk ? String("the chain is not answering") : String("waiting for the chart");
    xp_spinner(S, W / 2, (Y0 + Y1) / 2 - 10, 22, millis(), XP_ACCENT);
    lv_obj_t *t = para(S, &xp_inter_14, XP_MUTED, why, M, 0, W - 2 * M);
    lv_obj_set_style_text_align(t, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_y(t, (Y0 + Y1) / 2 + 6);
  }
}

/** Facts in a 2-column grid card: each cell an eyebrow and its value, wrapped in full. Returns the card's bottom. */
struct Cell { const char *k; String v; uint32_t col; };
static int factGrid(int y, const Cell *cells, int n) {
  lv_obj_t *card = xp_card(S, M, y, W - 2 * M, 10);
  const int cw = (W - 2 * M - 36) / 2;
  int cy = 8;
  for (int i = 0; i < n; i += 2) {
    int rowH = 0;
    for (int j = 0; j < 2 && i + j < n; j++) {
      const int cx = 12 + j * (cw + 12);
      xp_eyebrow_c(card, cells[i + j].k, cx, cy, XP_MUTED);
      lv_obj_t *v = para(card, &xp_inter_16, cells[i + j].col, cells[i + j].v, cx, cy + 15, cw);
      rowH = std::max(rowH, 15 + xp_height(v));
    }
    cy += rowH + 6;
  }
  lv_obj_set_height(card, cy + 2);
  return y + cy + 2;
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
 * A decision is waiting on a human. The pad never signs on its own: it can reason its way to a trade, but a person
 * presses YES. The fields are exactly the ones the decision has always shown (the desk's trusted side, size, price
 * rounded by xorr::displayPrice, fee, venue, the compare code); only their look changed.
 */
void drawConfirm(const PadState &pad, const ChartState &ch) {
  (void)ch;
  if (pad.clearSigning) {
    const uint32_t col = pad.blindSigning ? XP_DOWN : XP_ACCENT;
    if (pad.blindSigning) lv_obj_set_style_bg_color(S, lv_color_hex(0x300806), 0);
    label(S, &xp_inter_20, col, pad.sessionPolicy ? "Signing policy" : pad.blindSigning ? "Blind sign" : "Clear signing", M, 6);
    char secs[16]; snprintf(secs, sizeof secs, "%ds", secondsLeft(pad));
    xp_badge_right(S, secs, 3, W - M, 10);
    int y = 36;
    if (!pad.sessionPolicy) {
      xp_eyebrow_c(S, "SHA256 / BASE58", M, y + 8, XP_MUTED);
      lv_obj_t *fp = xp_text(S, &xp_inter_28, col, pad.fingerprint.c_str());
      lv_obj_align(fp, LV_ALIGN_TOP_RIGHT, -M, y - 2);
      y += 36;
    }
    const String page = String((unsigned)pad.clearPage + 1) + " / " + String((unsigned)pad.clearRows.size());
    xp_eyebrow_c(S, (String("TURN KNOB TO REVIEW \xC2\xB7 ") + page).c_str(), M, y, XP_MUTED);
    lv_obj_t *card = xp_card(S, M, y + 18, W - 2 * M, 96);
    if (pad.clearPage < pad.clearRows.size()) para(card, &xp_inter_16, XP_TEXT, fold(pad.clearRows[pad.clearPage]), 12, 8, W - 2 * M - 24);
    const char *h = pad.sessionPolicy ? (!pad.clearReviewed ? "REVIEW ALL PAGES FIRST" : "HOLD YES 3.8s TO STORE POLICY")
                  : !pad.blindAllowed ? "BLIND SIGNING DISABLED ON DESK" : !pad.clearReviewed ? "REVIEW ALL PAGES FIRST"
                  : pad.blindSigning ? "HOLD YES 3.8s (+3s BLIND)" : "HOLD YES 800ms";
    const bool canHold = pad.clearReviewed && (pad.sessionPolicy || pad.blindAllowed);
    if (canHold) xp_hold_button(S, M, H - 46, 196, 38, h, pad.holdProgress, pad.blindSigning);
    else {
      lv_obj_t *b = xp_box(S, M, H - 46, 196, 38, XP_SURF2, 19);
      lv_obj_t *l = para(b, &xp_inter_12, col, h, 0, 0, 180);
      lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0); lv_obj_center(l);
    }
    xp_button(S, 216, H - 46, W - M - 216, 38, "NO / REFUSE", false, true);
    return;
  }

  // the ask: CHECK and the profile it was asked under, the countdown, AUTO
  int x = M;
  if (pad.signalReduceOnly) x = badgeRow(M, 6, {{"REDUCE 50%", 5}});
  else { xp_eyebrow(S, "CHECK", M, 7); x = M + xp_text_width(&xp_inter_12, "CHECK", 5) + 8; }
  label(S, &xp_inter_12, XP_MUTED, fold(pad.profile + " / " + pad.layer), x, 7);
  char secs[16]; snprintf(secs, sizeof secs, "%ds", secondsLeft(pad));
  int right = xp_badge_right(S, secs, secondsLeft(pad) <= 10 ? 2 : 3, W - M, 5) - 4;
  if (pad.autoAccept) xp_badge_right(S, "AUTO", 4, right, 5);
  // the side and the market, as big as they go
  const String side = pad.signalReduceOnly ? String("Reduce") : upper(fold(pad.signalSide));
  lv_obj_t *sl = label(S, &xp_inter_28, pad.signalReduceOnly ? XP_DOWN : sideColour(pad.signalSide), side, M, 18);
  const int sideW = xp_height(sl) ? lv_obj_get_width(sl) : 0;
  const String market = fold(pad.market);
  int y = 52;
  if (xp_text_width(&xp_inter_28, market.c_str(), 0) <= W - 2 * M - sideW - 10) label(S, &xp_inter_28, XP_TEXT, market, M + sideW + 10, 18);
  else { lv_obj_t *m = para(S, &xp_inter_16, XP_TEXT, market, M + sideW + 10, 22, W - 2 * M - sideW - 10); y = std::max(y, 22 + xp_height(m) + 2); }
  // the agent's reason: one row that scrolls round
  loopRow(S, &xp_inter_12, XP_MUTED, fold(pad.verdict), M, y, W - 2 * M, millis());
  y += 18;
  const Cell cells[] = {
    {"VENUE", fold(pad.venue), XP_TEXT},
    {"SIZE", String("$") + pad.signalSize, XP_TEXT},
    {"PRICE", String("$") + String(xorr::displayPrice(pad.signalPrice.c_str()).c_str()), XP_TEXT},
    {"FEE", pad.signalFee == "unknown" ? String("UNKNOWN") : String("$") + pad.signalFee, uint32_t(pad.signalFee == "unknown" ? XP_MUTED : XP_TEXT)},
  };
  y = factGrid(y, cells, 4) + 4;
  if (pad.fingerprint.length()) {
    // the code the desk and the phone show for this exact decision
    lv_obj_t *c = xp_box(S, M, y, W - 2 * M, 36, XP_ACCENT_BG, 12);
    xp_eyebrow_c(c, "COMPARE WITH", 12, 3, XP_MUTED);
    xp_eyebrow_c(c, "DESK + PHONE", 12, 18, XP_MUTED);
    lv_obj_t *fp = xp_text(c, &xp_inter_28, XP_ACCENT, pad.fingerprint.c_str());
    lv_obj_align(fp, LV_ALIGN_RIGHT_MID, -12, 0);
    y += 40;
  }
  const int by = std::max(y + 2, H - 40);
  if (pad.holdRequired) xp_hold_button(S, M, by, 176, 34, "HOLD YES 800ms", pad.holdProgress, false);
  else xp_button(S, M, by, 176, 34, "TAP YES", true, true);
  xp_button(S, M + 182, by, W - 2 * M - 182, 34, "NO / REFUSE", false, true);
}

/**
 * The boot card. Checks the wiring and the way up before there is any data: six colour swatches, a frame on the
 * panel's very edge, and an arrow that must point up the slant. Wrong way round? `rot 3` (or `rot 1`) on telnet.
 */
static void drawBoot(uint8_t rotation) {
  highContrastTheme = false;
  beginFrame();
  const uint32_t bars[6] = {XP_UP, XP_DOWN, XP_ACCENT, XP_ACCENT_DEEP, XP_TEXT, XP_MUTED};
  for (int i = 0; i < 6; i++) xp_box(S, i * W / 6, 0, W / 6 + 1, 6, bars[i], 0);
  lv_obj_t *edge = xp_box(S, 0, 0, W, H, XP_NONE, 0);
  lv_obj_set_style_border_color(edge, lv_color_hex(XP_SURF3), 0); lv_obj_set_style_border_width(edge, 1, 0);
  xp_image(S, &xp_mark_28, M + 2, 34);
  lv_obj_t *orr = label(S, &xp_baloo_20, XP_TEXT, "ORR", M + 32, 34 + 28 - (xp_baloo_20.line_height - xp_baloo_20.base_line));
  xp_box(S, M + 34 + (xp_height(orr) ? lv_obj_get_width(orr) : 0), 34 + 28 - 5, 5, 5, XP_MINT, 3);
  label(S, &xp_inter_14, XP_MUTED, "pad \xC2\xB7 firmware " XORR_FW_VERSION, M + 2, 70);
  xp_eyebrow_c(S, "DISPLAY", M + 2, 104, XP_DIM);
  char b[48]; snprintf(b, sizeof b, "ILI9341  %dx%d  rot %u", W, H, rotation);
  label(S, &xp_inter_14, XP_TEXT, b, M + 2, 120);
  xp_eyebrow_c(S, "IF THE ARROW POINTS DOWN THE SLANT", M + 2, 146, XP_DIM);
  label(S, &xp_inter_14, XP_MUTED, "telnet in, type  rot 1  or  rot 3", M + 2, 162);
  // the arrow: a lavender chevron on a stem
  lv_obj_t *stem = xp_box(S, 262, 66, 18, 56, XP_ACCENT, 6); (void)stem;
  for (int i = 0; i < 18; i++) xp_box(S, 271 - i - 4, 44 + i, 2 * i + 8 + 1, 2, XP_ACCENT, 0);
  label(S, &xp_inter_20, XP_ACCENT, "UP", 258, 128);
  lv_obj_t *c = xp_card(S, M, H - 44, W - 2 * M, 34);
  xp_spinner(c, 20, 17, 16, millis(), XP_ACCENT);
  label(c, &xp_inter_16, XP_TEXT, "Connecting", 38, 7);
  label(c, &xp_inter_12, XP_MUTED, "joining wifi, then the desk", 46 + xp_text_width(&xp_inter_16, "Connecting", 0), 10);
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

static void drawFund(const xorr::Fund &fund) {
  label(S, &xp_inter_20, XP_TEXT, "Fund", M, 6);
  xp_badge_at(S, fund.cluster.c_str(), fund.cluster == "devnet" ? 0 : 1, 70, 10);
  xp_eyebrow(S, "AGENT WALLET", M, 42);
  lv_obj_t *t = para(S, &xp_inter_14, XP_TEXT, "Send SOL or USDC to fund your agent", M, 58, 120);
  const int y = 58 + xp_height(t) + 12;
  xp_eyebrow_c(S, "ADDRESS", M, y, XP_MUTED);
  const String address(fund.address.c_str());
  label(S, &xp_inter_14, XP_TEXT, address.length() > 12 ? address.substring(0, 6) + "\xE2\x80\xA6" + address.substring(address.length() - 6) : address, M, y + 16);
  drawQr(S, String(fund.uri.c_str()), 140, 30, 168);
  hint("Any key to close");
}

static void drawPortfolio(const xorr::Portfolio &p) {
  label(S, &xp_inter_20, XP_TEXT, "Portfolio", M, 6);
  if (!p.message.empty()) {
    xp_badge_right(S, "AGENT WALLET", 0, W - M, 10);
    xp_empty_state(S, 40, &xp_ghost_fund, fold(p.message).c_str(), "");
    hint("Any key to close");
    return;
  }
  xp_badge_right(S, p.cluster.c_str(), p.cluster == "devnet" ? 0 : 1, W - M, 10);
  char line[64];
  if (p.hasTotal) { snprintf(line, sizeof line, "$%.2f", p.totalUsd); xp_money(S, line, M - 1, 30, XP_TEXT); }
  else label(S, &xp_inter_20, XP_MUTED, "USD unavailable", M, 44);
  for (size_t i = 0; i < p.rows.size() && i < 5; ++i) {
    const auto &r = p.rows[i];
    const int y = 88 + int(i) * 26;
    lv_obj_t *rw = xp_row(S, M, y, W - 2 * M, 24, false);
    xp_mono(rw, r.symbol.c_str(), XP_ACCENT, 6, 2, 20);
    label(rw, &xp_inter_14, XP_TEXT, fold(r.symbol), 34, 3);
    snprintf(line, sizeof line, "%.6g", r.amount);
    lv_obj_t *a = xp_text(rw, &xp_inter_14, XP_TEXT, line); lv_obj_align(a, LV_ALIGN_TOP_RIGHT, -96, 3);
    if (r.hasUsd) snprintf(line, sizeof line, "$%.2f", r.usd); else snprintf(line, sizeof line, "--");
    lv_obj_t *u = xp_text(rw, &xp_inter_14, r.hasUsd ? XP_TEXT : XP_DIM, line); lv_obj_align(u, LV_ALIGN_TOP_RIGHT, -10, 3);
  }
  hint(p.cluster == "devnet" ? "Devnet \xC2\xB7 test tokens, no USD market value" : "Live balances \xC2\xB7 any key to close \xC2\xB7 -- unpriced");
}

static String perpValue(double value, const char *prefix = "", const char *suffix = "") {
  if (!std::isfinite(value)) return "unavailable";
  char b[48]; snprintf(b, sizeof b, "%s%.6g%s", prefix, value, suffix); return b;
}
static void drawPerp(const xorr::PerpPosition &p) {
  label(S, &xp_inter_20, XP_TEXT, "Positions", M, 6);
  xp_badge_right(S, "PERPS", 0, W - M, 10);
  xp_mono(S, p.market.c_str(), XP_ACCENT, M, 34, 28);
  label(S, &xp_inter_20, XP_TEXT, fold(p.market), 48, 33);
  xp_badge_at(S, upper(fold(p.side)).c_str(), sideColour(String(p.side.c_str())) == XP_DOWN ? 2 : 1, 48 + xp_text_width(&xp_inter_20, fold(p.market).c_str(), 0) + 8, 37);
  label(S, &xp_inter_12, XP_MUTED, fold(p.venue) + " \xC2\xB7 mainnet read", 48, 56);
  const Cell cells[] = {
    {"ENTRY", perpValue(p.entry, "$"), XP_TEXT}, {"MARK", perpValue(p.mark, "$"), XP_TEXT},
    {"LEVERAGE", perpValue(p.leverage, "", "x"), XP_TEXT}, {"LIQUIDATION", perpValue(p.liq, "$"), XP_TEXT},
  };
  int y = factGrid(76, cells, 4) + 8;
  label(S, &xp_inter_12, XP_MUTED, "Liq distance", M, y);
  xp_text_right(S, &xp_inter_12, std::isfinite(p.distancePct) && p.distancePct <= 10 ? XP_DOWN : XP_TEXT, perpValue(p.distancePct, "", "%").c_str(), M, y);
  xp_meter(S, M, y + 18, W - 2 * M, 5, std::isfinite(p.distancePct) ? std::min(100., p.distancePct) / 100 : 0,
           std::isfinite(p.distancePct) && p.distancePct <= 10 ? XP_DOWN : XP_UP);
  label(S, &xp_inter_12, XP_MUTED, std::isfinite(p.nextFunding) ? "Next funding UTC epoch " + perpValue(p.nextFunding) : String("Next funding unavailable"), M, y + 30);
  hint("Venue values \xC2\xB7 unavailable stays unknown");
}
static void drawLiqGuard(const xorr::LiqGuard &g) {
  xp_hero_red(S, 6, 6, W - 12, 92);
  label(S, &xp_inter_28, XP_DOWN, "Liq guard", M + 6, 12);
  xp_image(S, &xp_ghost_cooldown, W - 88, 22);
  loopRow(S, &xp_inter_16, XP_TEXT, fold(g.market + " / " + g.venue), M + 6, 50, W - 120, millis());
  xp_badge_at(S, "RISK \xC2\xB7 REDUCE ONLY", 2, M + 6, 74);
  const Cell cells[] = {{"MARK", perpValue(g.mark, "$"), XP_TEXT}, {"LIQUIDATION", perpValue(g.liq, "$"), XP_TEXT}};
  int y = factGrid(104, cells, 2) + 6;
  label(S, &xp_inter_12, XP_MUTED, "Distance", M, y);
  xp_text_right(S, &xp_inter_12, XP_DOWN, perpValue(g.distancePct, "", "%").c_str(), M, y);
  xp_meter(S, M, y + 16, W - 2 * M, 6, std::min(100., g.distancePct) / 100, XP_DOWN);
  label(S, &xp_inter_16, XP_TEXT, "Reduce 50%?", M, y + 30);
  xp_keycap(S, "YES", 120, y + 32); xp_keycap(S, "NO", 160, y + 32);
  hint("YES proposes \xC2\xB7 review before signing \xC2\xB7 existing permissions apply");
}

static void drawPositions(const PadState &pad, uint32_t now) {
  const size_t spotPages = std::max(size_t(1), (size_t(pad.positionN) + 3) / 4);
  const bool fresh = uint32_t(now - pad.perps.at) < 30000;
  const size_t perpN = fresh ? pad.perps.positions.size() : 0;
  const size_t pages = spotPages + perpN;
  const size_t page = pad.positionsVisible && perpN ? spotPages : (now / 12000) % pages;
  if (page >= spotPages) { drawPerp(pad.perps.positions[page - spotPages]); return; }
  statusBar(pad);
  label(S, &xp_inter_20, XP_TEXT, "Positions", M, 28);
  char line[64];
  if (pad.hasPnl) { snprintf(line, sizeof line, "Book PnL %s$%.2f", pad.unrealised >= 0 ? "+" : "-", fabsf(pad.unrealised)); xp_badge_right(S, line, pad.unrealised >= 0 ? 1 : 2, W - M, 32); }
  else { xp_badge_right(S, "Book PnL --", 3, W - M, 32); }
  if (!pad.hasPnl) label(S, &xp_inter_12, XP_DIM, "price or basis missing", M, 52);
  int emptyEnd = 0;
  if (!pad.positionCount) emptyEnd = xp_empty_state(S, 64, &xp_ghost_empty, "No open positions", "");
  else if (!pad.positionN) emptyEnd = xp_empty_state(S, 64, &xp_ghost_empty, "Position details unavailable", "");
  if (!perpN && !pad.perps.message.empty() && pad.positionN) loopRow(S, &xp_inter_12, XP_MUTED, fold(pad.perps.message), M, 208, W - 2 * M, now);
  for (size_t i = page * 4; i < pad.positionN && i < (page + 1) * 4; ++i) {
    const auto &p = pad.positions[i];
    const int y = 70 + int(i % 4) * 34;
    lv_obj_t *r = xp_row(S, M, y, W - 2 * M, 30, false);
    xp_mono(r, p.market.c_str(), XP_ACCENT, 6, 4, 22);
    label(r, &xp_inter_16, XP_TEXT, fold(p.market), 36, 6);
    snprintf(line, sizeof line, "Qty %.6g", p.qty);
    label(r, &xp_inter_12, XP_MUTED, line, 36 + xp_text_width(&xp_inter_16, fold(p.market).c_str(), 0) + 8, 9);
    if (p.hasPnl) snprintf(line, sizeof line, "%s$%.2f", p.pnl >= 0 ? "+" : "-", fabsf(p.pnl)); else snprintf(line, sizeof line, "PnL --");
    lv_obj_t *v = xp_text(r, &xp_inter_16, p.hasPnl ? (p.pnl >= 0 ? XP_UP : XP_DOWN) : XP_DIM, line);
    lv_obj_align(v, LV_ALIGN_TOP_RIGHT, -10, 6);
  }
  if (!perpN && !pad.perps.message.empty() && !pad.positionN) {
    // the perp venues' own answer, in full: paged when it runs past the room above the hint
    const int y = (emptyEnd ? emptyEnd : 150) + 4;
    const int pages = pagedPara(S, &xp_inter_12, XP_MUTED, fold(pad.perps.message), M, y, W - 2 * M - 34, H - 24 - y, int(now / 5000), true);
    pageBadge(pages, int(now / 5000), y);
  }
  snprintf(line, sizeof line, "%d open \xC2\xB7 %u shown \xC2\xB7 page %u/%u", pad.positionCount, unsigned(pad.positionN), unsigned(page + 1), unsigned(pages));
  hint(line);
}

static void drawPredict(const PadState &pad) {
  const auto &p = pad.predict;
  label(S, &xp_inter_20, XP_TEXT, "Predict", M, 6);
  int r = xp_badge_right(S, "devnet", 0, W - M, 10) - 4;
  xp_badge_right(S, "pm-AMM", 3, r, 10);
  if (!p.fresh(millis())) {
    xp_empty_state(S, 34, &xp_ghost_think, "Setup required",
                   fold(p.message.empty() ? std::string("Refresh open, funded devnet markets in XOR Desktop") : p.message).c_str());
    hint("No live quote \xC2\xB7 connect the desk \xC2\xB7 nothing will trade");
    return;
  }
  const auto &m = p.markets[p.selected];
  lv_obj_t *q = para(S, &xp_inter_16, XP_TEXT, fold(m.question), M, 36, W - 2 * M);
  const int y = 36 + std::min(60, xp_height(q)) + 8;
  if (xp_height(q) > 60) { lv_obj_delete(q); pagedPara(S, &xp_inter_16, XP_TEXT, fold(m.question), M, 36, W - 2 * M, 60, int(millis() / 5000)); }
  // the quoted YES probability as a ring
  xp_ring(S, 64, y + 52, 92, 8, float(m.probability), XP_UP);
  char b[64]; snprintf(b, sizeof b, "%.0f%%", m.probability * 100);
  lv_obj_t *pc = xp_text(S, &xp_inter_28, XP_TEXT, b); lv_obj_align(pc, LV_ALIGN_TOP_LEFT, 64 - xp_text_width(&xp_inter_28, b, 0) / 2, y + 30);
  label(S, &xp_inter_12, XP_UP, "YES", 54, y + 64);
  const int x = 128;
  if (m.hasChange) { snprintf(b, sizeof b, "24h %+.2f pp", m.change24h); label(S, &xp_inter_14, m.change24h >= 0 ? XP_UP : XP_DOWN, b, x, y + 8); }
  else label(S, &xp_inter_14, XP_MUTED, "24h unavailable", x, y + 8);
  const uint32_t elapsed = uint32_t(millis() - p.receivedAt) / 1000, left = m.closesIn > elapsed ? m.closesIn - elapsed : 0;
  if (left >= 86400) snprintf(b, sizeof b, "Closes in %ud %uh", unsigned(left / 86400), unsigned(left % 86400 / 3600));
  else snprintf(b, sizeof b, "Closes in %uh %um", unsigned(left / 3600), unsigned(left % 3600 / 60));
  label(S, &xp_inter_14, XP_TEXT, b, x, y + 28);
  snprintf(b, sizeof b, "%u / %u \xC2\xB7 turn knob", unsigned(p.offset + p.selected + 1), unsigned(p.total ? p.total : p.markets.size()));
  label(S, &xp_inter_12, XP_MUTED, b, x, y + 50);
  label(S, &xp_inter_12, XP_ACCENT, "mUSDC \xC2\xB7 test tokens", x, y + 68);
  snprintf(b, sizeof b, "YES / NO: propose \xC2\xB7 buy $%.2f \xC2\xB7 then YES accepts", p.sizeUsd);
  hint(b);
}
static void drawOutcomePositions(const xorr::Predict &p, uint32_t now) {
  label(S, &xp_inter_20, XP_TEXT, "Outcome positions", M, 6);
  xp_badge_right(S, "devnet", 0, W - M, 10);
  if (!p.positionsMessage.empty()) xp_empty_state(S, 44, &xp_ghost_empty, fold(p.positionsMessage).c_str(), "");
  else if (p.positions.empty()) xp_empty_state(S, 50, &xp_ghost_empty, "No outcome positions", "");
  const size_t page = (now / 12000) % std::max(size_t(1), (p.positions.size() + 2) / 3);
  for (size_t i = page * 3; i < p.positions.size() && i < (page + 1) * 3; ++i) {
    const int y = 40 + int(i % 3) * 52;
    lv_obj_t *r = xp_row(S, M, y, W - 2 * M, 48, false);
    loopRow(r, &xp_inter_14, XP_TEXT, fold(p.positions[i].question), 10, 6, W - 2 * M - 20, now);
    char b[64]; snprintf(b, sizeof b, "YES %.6g \xC2\xB7 NO %.6g shares", p.positions[i].yes, p.positions[i].no);
    label(r, &xp_inter_12, XP_MUTED, b, 10, 27);
  }
  hint("pm-AMM \xC2\xB7 any key to close \xC2\xB7 hold for FUND");
}

inline void drawJournal(const xorr::Journal &j) {
  label(S, &xp_inter_20, XP_TEXT, "Pad journal", M, 6);
  if (!j.healthy) { xp_error_card(S, M, 44, W - 2 * M, "Setup required", "journal storage"); return; }
  auto r = j.current();
  if (!r) { xp_empty_state(S, 40, &xp_ghost_idle, "No decisions yet", ""); hint("Press knob / key to close"); return; }
  xp_badge_right(S, (String(unsigned(j.selected + 1)) + " / " + String(unsigned(j.entries.size()))).c_str(), 3, W - M, 10);
  label(S, &xp_inter_12, XP_MUTED, "newest first \xC2\xB7 turn knob", M, 32);
  label(S, &xp_inter_20, sideColour(String(r->action.c_str())), upper(fold(r->action)), M, 50);
  label(S, &xp_inter_20, XP_TEXT, fold(r->market), M + 8 + xp_text_width(&xp_inter_20, upper(fold(r->action)).c_str(), 0), 50);
  char when[48];
  if (r->time) { time_t stamp = r->time; struct tm t; gmtime_r(&stamp, &t); snprintf(when, sizeof when, "%04d-%02d-%02d %02d:%02d UTC", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min); }
  else snprintf(when, sizeof when, "Time unavailable");
  const Cell cells[] = {
    {"SIZE", r->size.empty() ? String("unavailable") : String("$") + r->size.c_str(), XP_TEXT},
    {"VENUE", r->venue.empty() ? String("unavailable") : fold(r->venue), XP_TEXT},
  };
  int y = factGrid(78, cells, 2) + 4;
  label(S, &xp_inter_12, XP_MUTED, when, M, y);
  const bool filled = r->result == "filled";
  xp_badge_right(S, fold(r->result).c_str(), filled ? 1 : 2, W - M, y - 2);
  pageBadge(pagedPara(S, &xp_inter_12, XP_TEXT, fold(filled ? r->signature : r->reason), M, y + 20, W - 2 * M - 34, 48, int(millis() / 5000)), int(millis() / 5000), y + 20);
  hint("Read only \xC2\xB7 press knob or key to close");
}
inline void drawAmbient(const xorr::Ambient &a) {
  const bool fresh = a.fresh(millis());
  xp_eyebrow_c(S, "DESK CLOCK \xC2\xB7 UTC", M, 8, XP_MUTED);
  const uint64_t now = a.epoch + uint32_t(millis() - a.receivedAt) / 1000;
  char clock[12]; snprintf(clock, sizeof clock, "%02u:%02u", unsigned(now / 3600 % 24), unsigned(now / 60 % 60));
  xp_text_at(S, &xp_inter_44, fresh ? XP_TEXT : XP_DIM, fresh ? clock : "--:--", M - 2, 22);
  xp_image(S, &xp_ghost_idle, W - M - 72, 8);
  label(S, &xp_inter_16, XP_ACCENT, fresh && std::isfinite(a.price) ? String("SOL $") + String(float(a.price)) : String("SOL unavailable"), M, 78);
  if (fresh && a.closes.size() > 1) xp_spark(S, M, 100, W - 2 * M, 34, a.closes.data(), int(a.closes.size()), a.closes.back() >= a.closes.front() ? XP_UP : XP_DOWN);
  label(S, &xp_inter_14, XP_TEXT, fresh && std::isfinite(a.pnl) ? String("Book P/L $") + String(float(a.pnl)) : String("Book P/L: Setup required"), M, 142);
  String funding = "Funding: unavailable";
  if (fresh && std::isfinite(a.nextFunding) && a.nextFunding > double(now)) { uint32_t left = a.nextFunding - now; funding = String("Funding in ") + String(left / 60) + "m " + String(left % 60) + "s"; }
  label(S, &xp_inter_12, XP_MUTED, funding, M, 162);
  loopRow(S, &xp_inter_12, XP_MUTED, fresh ? fold(a.hours) : String("Setup required: refresh desk link"), M, 178, W - 2 * M, millis());
  loopRow(S, &xp_inter_12, XP_MUTED, fresh ? fold(a.crew) : String("Crew: unavailable"), M, 194, W - 2 * M, millis());
  hint("First key / turn wakes only");
}
static void drawCooldown(const PadState &p) {
  label(S, &xp_inter_20, XP_TEXT, "Cooldown", M, 6);
  xp_badge_right(S, "NEW TRADES PAUSED", 2, W - M, 10);
  para(S, &xp_inter_14, XP_MUTED, fold(p.tiltReason), M, 34, W - 2 * M);
  const float fraction = p.tiltDuration ? std::min(1.f, float(p.tiltRemaining) / p.tiltDuration) : 1.f;
  xp_image(S, &xp_ghost_cooldown, M + 10, 78);
  xp_ring(S, 220, 124, 96, 8, fraction, XP_ACCENT);
  const String remaining = p.tiltRemaining ? String(p.tiltRemaining / 60) + ":" + (p.tiltRemaining % 60 < 10 ? "0" : "") + String(p.tiltRemaining % 60) : String("--:--");
  lv_obj_t *t = xp_text(S, &xp_inter_28, XP_TEXT, remaining.c_str());
  lv_obj_set_pos(t, 220 - xp_text_width(&xp_inter_28, remaining.c_str(), 0) / 2, 108);
  label(S, &xp_inter_14, XP_TEXT, "Desk cannot clear early.", M, 184);
  hint("KILL / NO / PORTFOLIO / reduce-only work");
}

static void drawScan(const xorr::Scan &s) {
  label(S, &xp_inter_20, XP_TEXT, "Scan", M, 6);
  char b[64]; snprintf(b, sizeof b, "%u checked \xC2\xB7 %u unavailable", s.checkedCount, s.unavailableCount);
  xp_badge_right(S, b, 3, W - M, 10);
  xp_image(S, &xp_ghost_scan, W - M - 64, 34);
  // the summary is the answer: wrapped in full, paged when it runs past its box
  pageBadge(pagedPara(S, &xp_inter_14, XP_TEXT, fold(s.summary), M, 36, W - 2 * M - 70, 68, int(millis() / 4000)), int(millis() / 4000), 104);
  String checked;
  for (size_t i = 0; i < s.markets.size(); ++i) { if (i) checked += ", "; checked += s.markets[i].symbol.c_str(); if (!s.markets[i].error.empty()) checked += " (N/A)"; }
  if (s.markets.empty()) checked = "Markets unavailable / Setup required";
  if (s.checkedCount + s.unavailableCount > s.markets.size()) checked += String(" +") + String(unsigned(s.checkedCount + s.unavailableCount - s.markets.size())) + " more";
  xp_eyebrow_c(S, "MARKETS", M, 110, XP_MUTED);
  para(S, &xp_inter_12, XP_MUTED, fold(checked), M, 126, W - 2 * M);
  lv_obj_t *c = xp_card(S, M, 166, W - 2 * M, 44);
  xp_eyebrow(c, "TOP SETUP", 12, 6);
  loopRow(c, &xp_inter_14, s.top.empty() ? XP_DIM : XP_TEXT, s.top.empty() ? String("none") : fold(s.top), 12, 22, W - 2 * M - 24, millis());
  hint("Any key: dismiss \xC2\xB7 returns after 8 seconds");
}

static void drawKeymap(const PadState &pad) {
  label(S, &xp_inter_20, XP_TEXT, "Programmed keys", M, 6);
  xp_badge_right(S, "SAVED", 0, W - M, 10);
  for (int i = 0; i < 14; i++) {
    const int x = M + (i % 3) * 100, y = 36 + (i / 3) * 34;
    lv_obj_t *k = xp_box(S, x, y, 94, 28, XP_SURF2, 9);
    lv_obj_t *l = xp_text(k, &xp_inter_12, XP_TEXT, fold(pad.keyLabels[i]).c_str());
    lv_obj_set_width(l, 86); lv_label_set_long_mode(l, LV_LABEL_LONG_WRAP); lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_center(l);
  }
  hint("Desk keymap stored in NVS");
}

static void drawKilled(const PadState &pad) {
  if (pad.flatten.visible() && !pad.rearmRequested) {
    const auto &f = pad.flatten;
    xp_image(S, &xp_ghost_kill_s, W - M - 56, 4);
    lv_obj_t *title = label(S, &xp_inter_28, XP_DOWN, "Flatten all", M, 4);
    badgeRow(M + (xp_height(title) ? lv_obj_get_width(title) : 0) + 10, 15, {{"KILLED", 5}});
    badgeRow(M, 40, {{"REDUCE ONLY", 2}, {"LATCH STAYS ON", 2}});
    // What KILL did on the desk leads; venue setup notes follow, smaller and muted, never hidden.
    int y = 64;
    const uint32_t page = millis() / 5000;
    if (!f.stopped.empty()) { pagedPara(S, &xp_inter_14, XP_TEXT, fold(f.stopped), M, y, W - 2 * M, 36, int(page)); y += 38; }
    // the three counts as tiles
    const unsigned counts[3] = {f.orders, f.perps, f.outcomes}; const char *names[3] = {"orders", "perps", "outcomes"};
    const int tw = (W - 2 * M - 12) / 3;
    for (int i = 0; i < 3; i++) {
      lv_obj_t *t = xp_box(S, M + i * (tw + 6), y, tw, 26, XP_SURF, 9);
      const String n(counts[i]);
      label(t, &xp_inter_16, XP_TEXT, n, 10, 4);
      label(t, &xp_inter_12, XP_MUTED, names[i], 16 + xp_text_width(&xp_inter_16, n.c_str(), 0), 6);
    }
    y += 32;
    const int bottom = H - 42, room = bottom - y - 2;
    if (f.rows.empty()) {
      pageBadge(pagedPara(S, &xp_inter_12, f.stopped.empty() ? XP_TEXT : XP_MUTED, fold(f.message), M, y, W - 2 * M - 34, room, int(page)), int(page), y);
    } else {
      const size_t per = size_t(std::max(1, (room - 16) / 16)), pages = (f.rows.size() + per - 1) / per, pg = f.page % pages;
      for (size_t i = 0; i < per && pg * per + i < f.rows.size(); ++i) loopRow(S, &xp_inter_12, XP_TEXT, fold(f.rows[pg * per + i]), M, y + int(i) * 16, W - 2 * M, millis());
      loopRow(S, &xp_inter_12, XP_MUTED, f.message.empty() ? String("Page ") + String(unsigned(pg + 1)) + "/" + String(unsigned(pages)) + " \xC2\xB7 turn knob" : fold(f.message), M, bottom - 16, W - 2 * M, millis());
    }
    if (f.live(millis())) {
      xp_hold_button(S, M, H - 40, 196, 34, "HOLD YES: EXECUTE", pad.holdProgress, true);
      xp_button(S, M + 202, H - 40, W - 2 * M - 202, 34, "NO: KEEP LATCH", false, true);
    } else {
      lv_obj_t *b = xp_box(S, M, H - 40, W - 2 * M, 34, XP_SURF2, 17);
      lv_obj_t *l = xp_text(b, &xp_inter_14, XP_MUTED, (fold(f.state) + " \xC2\xB7 latch remains on").c_str()); lv_obj_center(l);
    }
    return;
  }
  xp_image(S, &xp_ghost_kill, W - M - 72, 18);
  label(S, &xp_inter_28, XP_DOWN, "Killed", M, 22);
  label(S, &xp_inter_16, XP_TEXT, "Trading is latched off", M, 62);
  para(S, &xp_inter_14, XP_MUTED, pad.rearmRequested ? "Desk requested rearm. Hold YES for 800ms." : "Request rearm from the desk, then hold YES on this pad.", M, 104, W - 2 * M);
  if (pad.rearmRequested) xp_hold_button(S, M, 150, 200, 36, "HOLD YES: REARM", pad.rearmProgress, false);
  else xp_meter(S, M, 160, W - 2 * M, 6, pad.rearmProgress, XP_ACCENT);
  if (pad.pairCode.length()) { xp_eyebrow_c(S, "PAIR CODE", M, 206, XP_MUTED); label(S, &xp_inter_16, XP_TEXT, pad.pairCode, M + 80, 202); }
}

static void drawFactory(const PadState &pad) {
  label(S, &xp_inter_20, XP_TEXT, "Factory \xC2\xB7 self test", M, 6);
  para(S, &xp_inter_14, XP_TEXT, fold(pad.factoryInstruction), M, 34, W - 2 * M);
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
  xp_image(S, &xp_ghost_listen, M, 14);
  xp_eyebrow(S, "MIC OPEN", 96, 26);
  label(S, &xp_inter_28, XP_ACCENT, "Listening", 96, 42);
  // the live level, 32 bars from the mic
  for (int i = 0; i < 32; i++) {
    const int h = std::min(40, std::max(1, pad.waveform[i]));
    xp_box(S, 18 + i * 9, 140 - h, 5, 2 * h + 1, i >= 28 ? XP_ACCENT_HI : XP_ACCENT, 2);
  }
  hint("Release MIC or knob to send");
}

static void drawReceipt(const PadState &pad) {
  statusBar(pad);
  lv_obj_t *hero = xp_hero(S, 6, 28, W - 12, 72);
  xp_image(hero, &xp_ghost_success, W - 12 - 80, 0);
  xp_eyebrow(hero, "RECEIPT", 12, 8);
  label(hero, &xp_inter_28, XP_UP, "Confirmed", 12, 20);
  const String sig = pad.receiptSignature;
  xp_badge_at(hero, (sig.length() > 16 ? sig.substring(0, 8) + "\xE2\x80\xA6" + sig.substring(sig.length() - 8) : sig).c_str(), 1, 12, 50);
  xp_eyebrow_c(S, "CONFIRMED SIGNATURE", M, 104, XP_MUTED);
  lv_obj_t *s = para(S, &xp_inter_12, XP_TEXT, sig, M, 118, W - 2 * M);
  const int y = 118 + xp_height(s) + 4;
  xp_eyebrow_c(S, "EXPLORER", M, y, XP_MUTED);
  pageBadge(pagedPara(S, &xp_inter_12, XP_MUTED, pad.receiptExplorer, M, y + 15, W - 2 * M, H - (y + 15) - 4, int(millis() / 5000)), int(millis() / 5000), y - 3);
}

static void drawReply(const PadState &pad) {
  xp_image(S, &xp_ghost_agent, W - M - 52, 2);
  xp_eyebrow(S, "AGENT REPLY", M, 10);
  const String body = fold(pad.reply);
  const auto lines = xorr::replyLines(body.c_str());
  const size_t page = xorr::replyPage(millis(), pad.replyAt, lines.size());
  for (size_t i = page * 8; i < lines.size() && i < (page + 1) * 8; ++i)
    label(S, &xp_inter_16, XP_TEXT, lines[i].c_str(), M, 32 + int(i % 8) * 21);
  char counter[48]; snprintf(counter, sizeof counter, "%u/%u \xC2\xB7 scrolls every 6s", unsigned(page + 1), unsigned(xorr::replyPages(lines.size())));
  hint(String(counter) + " \xC2\xB7 " + profileChip(pad));
}

// ── the key sheet: what the last key did, and its answer ──────────────────
// One short animation per key class (logic/key-anim.h), drawn from the clock, over whatever screen the press landed
// on; the desk's answer to it (pad.lastKeyLabel) sits in the same sheet and scrolls in place when it is longer than
// the row. Green and red are only BUY / SELL, a confirm and a refuse or KILL. Nothing here is data the desk did not send.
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
  else if (pad.knobMode == "leverage") snprintf(b, sizeof b, "%.0fx", pad.knobValue);
  else if (pad.knobMode == "slippage") snprintf(b, sizeof b, "%.0f bps", pad.knobValue);
  else snprintf(b, sizeof b, "turn to scroll");
  return b;
}
/** The answer row's width in the key sheet, and the font it is set in. */
static constexpr int ANSWER_X = 82, ANSWER_W = W - 12 - ANSWER_X - 12;
#define ANSWER_FONT xp_inter_20
/** Does a key's answer scroll (the sketch redraws at the marquee's step while it does)? */
inline bool answerScrolls(const String &label) { return xp_text_width(&ANSWER_FONT, fold(label).c_str(), 0) > ANSWER_W; }
/** How long a key's answer stays up: at least `baseMs`, and long enough for its row to scroll to the end and hold. */
inline uint32_t answerHoldMs(const String &label, uint32_t baseMs) {
  return xorr::labelHoldPx(xp_text_width(&ANSWER_FONT, fold(label).c_str(), 0), ANSWER_W, baseMs);
}
/** The sheet. `answer`: the key's answer row is up (only on the screens that host it). */
static void keySheet(const PadState &pad, uint32_t now, bool answer) {
  using xorr::KeyAnim;
  const auto &a = pad.keyAnim;
  const bool anim = a.active(now);
  const float p = anim ? a.progress(now) : 1.f, e = xorr::easeOut(p);
  const KeyAnim kind = a.kind;
  const bool agent = kind == KeyAnim::Select || kind == KeyAnim::BotToggle;
  const String said = answer ? fold(pad.lastKeyLabel) : String();
  const int top = 136, h = H - 6 - top;
  xp_box(S, 0, top - 6, W, H - top + 6, XP_BG, 0);   // the screen under it stops here
  lv_obj_t *c = xp_box(S, 6, top, W - 12, h, XP_SURF, 18);
  lv_obj_t *sheen = xp_box(c, 18, 0, W - 48, 1, XP_ACCENT_HI, 0); lv_obj_set_style_bg_opa(sheen, LV_OPA_20, 0);
  const int gx = 8, gs = 64, tx = ANSWER_X, tw = ANSWER_W;
  const int icx = gx + gs / 2, icy = h / 2;
  // An agent's answer reads "MOMENTUM · SOL +0.98% …": its name heads the sheet and the rest is the answer.
  String eyebrow = fold(pad.animLabel), body = said;
  const int dot = said.indexOf(" \xC2\xB7 ");
  if (agent && dot > 0) { eyebrow = said.substring(0, dot); body = said.substring(dot + 4); }
  uint32_t eyebrowCol = XP_ACCENT;
  switch (kind) {
    case KeyAnim::Select: case KeyAnim::BotToggle: {
      // thinking while the key's animation runs, then the ghost speaks the answer; a held key shows the bot's state
      const lv_image_dsc_t *g = kind == KeyAnim::BotToggle ? (a.value < 0 ? &xp_ghost_think : a.value ? &xp_ghost_boton : &xp_ghost_paused)
                              : anim || !said.length() ? &xp_ghost_think : &xp_ghost_agent;
      xp_image(c, g, gx + 2, h - 62);
      if (anim && kind == KeyAnim::Select) xp_ring(c, icx, icy, 70, 3, e, XP_ACCENT);
      if (kind == KeyAnim::BotToggle && a.value >= 0 && dot < 0) eyebrow = a.value ? "BOT ON" : "BOT OFF";
      if (!body.length()) body = "asking the desk\xE2\x80\xA6";
      break;
    }
    case KeyAnim::Buy: case KeyAnim::Sell: {
      const bool up = kind == KeyAnim::Buy;
      xp_box(c, icx - 26, icy - 26, 52, 52, up ? XP_UP_BG : XP_DOWN_BG, 26);
      glyph(c, up ? "\xE2\x86\x91" : "\xE2\x86\x93", icx, icy, p, up ? XP_UP : XP_DOWN, up ? 10 : -10);
      eyebrowCol = up ? XP_UP : XP_DOWN;
      break;
    }
    case KeyAnim::Confirm: {
      xp_box(c, icx - 26, icy - 26, 52, 52, XP_ACCENT_BG, 26);
      xp_ring(c, icx, icy, 52, 3, e, XP_ACCENT);
      glyph(c, "\xE2\x9C\x93", icx, icy, p, XP_ACCENT);
      break;
    }
    case KeyAnim::Refuse: {
      xp_box(c, icx - 26, icy - 26, 52, 52, XP_DOWN_BG, 26);
      glyph(c, "\xE2\x9C\x97", icx, icy, p, XP_DOWN);
      eyebrowCol = XP_DOWN;
      break;
    }
    case KeyAnim::Scan: {
      xp_image(c, &xp_ghost_scan, gx + 2, h - 64);
      if (anim) xp_ring(c, icx, icy, 70, 3, e, XP_ACCENT);
      break;
    }
    case KeyAnim::Portfolio: {
      // a ledger: three rows rule themselves in
      for (int i = 0; i < 3; i++) {
        const float t = std::clamp(p * 1.8f - i * 0.3f, 0.f, 1.f);
        const int y = icy - 16 + i * 16;
        xp_box(c, icx - 22, y - 2, 4, 4, t > 0 ? XP_TEXT : XP_SURF3, 2);
        xp_box(c, icx - 14, y - 2, std::max(1, int(36 * xorr::easeOut(t))), 4, i == 0 ? XP_TEXT : XP_MUTED, 2);
      }
      break;
    }
    case KeyAnim::MicOpen: case KeyAnim::MicClose: {
      xp_image(c, &xp_ghost_listen, gx, h - 66);
      if (anim) { const float t = kind == KeyAnim::MicOpen ? e : 1 - e; xp_ring(c, icx, icy, 40 + int(30 * t), 2, 1, XP_ACCENT); }
      break;
    }
    case KeyAnim::Knob: {
      // the knob's four settings as chips, the live one lavender, its value big, the desk's answer under it
      static const char *const modes[] = {"Size", "Market", "Leverage", "Slippage"};
      const int active = pad.knobMode == "size" ? 0 : pad.knobMode == "market" ? 1 : pad.knobMode == "leverage" ? 2 : 3;
      xp_chips(c, 10, 10, W - 32, 24, modes, 4, active);
      label(c, &xp_inter_28, XP_TEXT, knobValue(pad), 12, 40);
      if (said.length()) row(c, &xp_inter_14, XP_MUTED, said, 12, h - 22, W - 36, now - pad.labelAt);
      if (anim) { const int dir = a.value > 0 ? 1 : a.value < 0 ? -1 : 0; if (dir) xp_badge_right(c, dir > 0 ? "next \xE2\x86\x92" : "previous", 0, W - 24, 46); }
      return;
    }
    default:
      if (!said.length()) { lv_obj_delete(c); return; }
      xp_image(c, &xp_ghost_think, gx + 2, h - 62);
      break;
  }
  xp_eyebrow_c(c, upper(eyebrow).c_str(), tx, 14, eyebrowCol);
  if (body.length()) row(c, &ANSWER_FONT, XP_TEXT, body, tx, 32, tw, now - pad.labelAt);
  label(c, &xp_inter_12, XP_DIM, kind == KeyAnim::Select ? String("tap: ask \xC2\xB7 hold: start / stop the bot") : fold(profileChip(pad)), tx, h - 22);
}
/** Over a decision the sheet would cover the facts, so a key's animation there is a small chip at the top. */
static void keyChip(const PadState &pad, uint32_t now) {
  using xorr::KeyAnim;
  const auto &a = pad.keyAnim;
  if (!a.active(now)) return;
  const uint32_t col = a.kind == KeyAnim::Refuse ? XP_DOWN : a.kind == KeyAnim::Buy ? XP_UP : a.kind == KeyAnim::Sell ? XP_DOWN : XP_ACCENT;
  // beside the side and market, where the decision has room
  xp_badge_right(S, fold(pad.animLabel).c_str(), col == XP_ACCENT ? 4 : col == XP_UP ? 1 : 5, W - M, 26);
}
inline void drawKeyAnim(const PadState &pad, uint32_t now, bool sheetHost) {
  using xorr::KeyAnim;
  const auto &a = pad.keyAnim;
  if (pad.killHold > 0 && !pad.killed) {
    // KILL held: a red ring fills over the full two seconds; release cancels it.
    lv_obj_t *veil = xp_box(S, 0, 0, W, H, XP_BG, 0); lv_obj_set_style_bg_opa(veil, LV_OPA_80, 0);
    lv_obj_t *c = xp_hero_red(S, W / 2 - 86, 20, 172, 200);
    xp_image(c, &xp_ghost_kill, 86 - 36, 20);
    xp_ring(c, 86, 56, 110, 6, std::min(1.f, pad.killHold), XP_DOWN);
    label(c, &xp_inter_28, XP_DOWN, "KILL", 86 - xp_text_width(&xp_inter_28, "KILL", 0) / 2, 120);
    char b[24]; snprintf(b, sizeof b, "hold %.1fs", 2.f * (1.f - std::min(1.f, pad.killHold)));
    label(c, &xp_inter_14, XP_TEXT, b, 86 - xp_text_width(&xp_inter_14, b, 0) / 2, 156);
    return;
  }
  if (pad.agentHold > 0) {
    // An agent key on its way to a hold: the ring fills toward start / stop.
    lv_obj_t *c = xp_box(S, 6, 138, W - 12, H - 144, XP_SURF, 18);
    xp_image(c, &xp_ghost_think, 10, H - 144 - 62);
    xp_ring(c, 42, (H - 144) / 2, 74, 4, pad.agentHold, XP_ACCENT);
    xp_eyebrow(c, upper(fold(pad.animLabel)).c_str(), 82, 14);
    label(c, &xp_inter_20, XP_TEXT, "Hold to start / stop", 82, 32);
    label(c, &xp_inter_12, XP_DIM, "release now to just ask", 82, H - 144 - 22);
    return;
  }
  if (a.kind == KeyAnim::KillDone && a.active(now)) {
    // Latched: red rings leave the centre and the edge burns in.
    const float p = a.progress(now);
    xp_burst(S, W / 2, H / 2, p, XP_DOWN);
    const int edge = int(8 * (1 - p)) + 2;
    lv_obj_t *f = xp_box(S, 0, 0, W, H, XP_NONE, 0);
    lv_obj_set_style_border_color(f, lv_color_hex(XP_DOWN), 0); lv_obj_set_style_border_width(f, edge, 0);
    return;
  }
  if (a.kind == KeyAnim::Confirm && a.active(now)) xp_burst(S, W / 2, H / 2, a.progress(now), XP_ACCENT);
  if (pad.pending) { keyChip(pad, now); return; }
  const bool answer = sheetHost && (int32_t)(pad.labelUntil - now) > 0 && pad.lastKeyLabel.length();
  if (a.active(now) || answer) keySheet(pad, now, answer);
}

/**
 * One frame. Which screen to show is a property of the state, not a mode the firmware keeps: a pending decision
 * outranks everything, and an unreachable desk outranks a stale price. (The order is padMirrorView's, padstate.h.)
 * Returns whether the screen hosts the key-answer sheet (home, positions, offline, receipt, ability, keymap).
 */
static bool drawScreen(const PadState &pad, const ChartState &ch) {
  highContrastTheme = pad.highContrast;
  const uint32_t now = millis();
  if (pad.factory) { drawFactory(pad); return false; }
  if (pad.killed) {
    if (pad.clearSigning && pad.flatten.review(std::string(pad.signalId.c_str())) && !pad.rearmRequested) { drawConfirm(pad, ch); return false; }
    drawKilled(pad); return false;
  }
  if (pad.updating) {
    label(S, &xp_inter_20, XP_TEXT, "Updating", M, 6);
    xp_text_at(S, &xp_inter_44, XP_TEXT, (String(pad.otaProgress) + "%").c_str(), M - 2, 70);
    xp_meter(S, M, 140, W - 2 * M, 8, pad.otaProgress / 100.0, XP_ACCENT);
    label(S, &xp_inter_14, XP_MUTED, "Keep USB power connected", M, 160);
    return false;
  }
  if (pad.errorCode.length()) {
    xp_image(S, &xp_ghost_fixing, W - M - 72, 6);
    label(S, &xp_inter_20, XP_TEXT, "Action needed", M, 14);
    xp_error_card(S, M, 84, W - 2 * M, fold(pad.errorCode).c_str(), fold(pad.errorFix).c_str());
    hint("Key: dismiss \xC2\xB7 retry the action");
    return false;
  }
  if (pad.alertsOnly) {
    xp_image(S, &xp_ghost_alerts, W - M - 72, 6);
    label(S, &xp_inter_20, XP_TEXT, "Desk offline", M, 14);
    xp_badge_at(S, "ALERTS ONLY", 0, M, 44);
    para(S, &xp_inter_14, XP_MUTED, "Desk offline \xC2\xB7 alerts only \xC2\xB7 nothing will trade", M, 70, W - 2 * M - 80);
    if (pad.alertNotice.length()) { lv_obj_t *c = xp_card(S, M, 120, W - 2 * M, 10); lv_obj_t *t = para(c, &xp_inter_16, XP_TEXT, fold(pad.alertNotice), 12, 10, W - 2 * M - 24); lv_obj_set_height(c, xp_height(t) + 20); }
    return false;
  }
  if (pad.pairCode.length()) {
    drawQr(S, pad.pairQr, 140, 32, 170);
    label(S, &xp_inter_20, XP_TEXT, "Pair", M, 6);
    xp_image(S, &xp_mark_16, W - M - 16, 9);
    xp_eyebrow_c(S, "ENTER CODE", M, 40, XP_MUTED);
    label(S, &xp_inter_28, XP_ACCENT, pad.pairCode, M, 56);
    label(S, &xp_inter_14, XP_TEXT, "BLE passkey", M, 100);
    label(S, &xp_inter_14, XP_TEXT, "is the same", M, 118);
    xp_image(S, &xp_ghost_pair, M, 140);
    if (!pad.ok) xp_badge_at(S, "offline: nothing will execute", 2, 140, 210);
    else label(S, &xp_inter_12, XP_MUTED, "Scan with XOR app / desk", 140, 214);
    return false;
  }
  if (pad.abilityReview) {
    label(S, &xp_inter_20, XP_TEXT, "Trust developer?", M, 6);
    label(S, &xp_inter_14, XP_MUTED, "Compare this full key with your developer:", M, 34);
    lv_obj_t *c = xp_card(S, M, 56, W - 2 * M, 92);
    for (int i = 0; i < 4; ++i) label(c, &xp_inter_16, XP_TEXT, pad.abilityDeveloper.substring(i * 16, (i + 1) * 16), 12, 6 + i * 21);
    label(S, &xp_inter_12, XP_MUTED, "This replaces your trusted developer and abilities.", M, 154);
    xp_hold_button(S, M, H - 46, 190, 36, "HOLD YES 800ms", pad.holdProgress, false);
    xp_button(S, 210, H - 46, W - M - 210, 36, "NO: CANCEL", false, true);
    return false;
  }
  if (pad.tiltBlocked && !(pad.pending && pad.tiltAllowed) && !pad.fund.visible && !pad.portfolio.visible && !pad.predict.positionsVisible && !(pad.liqGuard.fresh(now) && !pad.pending)) { drawCooldown(pad); return false; }
  if (padScanVisible(pad, now)) { drawScan(pad.scan); return false; }
  if (pad.pending && pad.ok) { drawConfirm(pad, ch); return false; }
  if (pad.ok && !pad.listening && pad.liqGuard.fresh(now)) { drawLiqGuard(pad.liqGuard); return false; }
  if (pad.listening) { drawListening(pad); return false; }
  if (!pad.ok) { drawOffline(pad); return true; }
  if (pad.receiptSignature.length() && (int32_t)(pad.receiptUntil - now) > 0) { drawReceipt(pad); return true; }
  if (pad.fund.visible) { drawFund(pad.fund); return false; }
  if (pad.portfolio.visible) { drawPortfolio(pad.portfolio); return false; }
  if (pad.predict.positionsVisible) { drawOutcomePositions(pad.predict, now); return false; }
  if (pad.abilityWidget.length() && !pad.reply.length()) {
    statusBar(pad);
    xp_eyebrow(S, (String("ABILITY \xC2\xB7 ") + upper(fold(pad.abilityName))).c_str(), M, 32);
    para(S, &xp_inter_20, XP_TEXT, fold(pad.abilityWidget), M, 52, W - 2 * M);
    return true;
  }
  if (pad.reply.length()) { drawReply(pad); return false; }
  if (pad.journal.visible) { drawJournal(pad.journal); return false; }
  if (pad.ambient.visible) { drawAmbient(pad.ambient); return false; }
  if (pad.predict.enabled && (int32_t)(pad.keymapUntil - now) <= 0) { drawPredict(pad); return false; }
  if (pad.positionsVisible || (pad.positionCount >= 0 && (now / 6000) % 2 == 1)) { drawPositions(pad, now); return true; }
  if (pad.pending) { drawConfirm(pad, ch); return false; }
  if ((int32_t)(pad.keymapUntil - now) > 0) { drawKeymap(pad); return true; }
  drawHome(pad, ch);
  return true;
}

/** Build the frame on the active screen. display.h (or tools/uipreview) then refreshes it. */
static void drawFrame(const PadState &pad, const ChartState &ch) {
  beginFrame();
  const bool host = drawScreen(pad, ch);
  if (!pad.factory) drawKeyAnim(pad, millis(), host);
  if (pad.highContrast) whiten(S);
}

/** Once at start: the logo table. */
static void begin() { xp_set_logos(XP_LOGOS, XP_LOGO_N); }

}  // namespace ui
