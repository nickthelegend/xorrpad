/* xorrpad's LVGL kit. See xp_ui.h. Adapted from Nick's Orak shell kit (orak-shell/ui/orak_ui.c, MIT), rescaled to
 * 320x240 and recoloured to XORR. Copyright (c) 2026 Nivesh Gajengi. MIT License. */
#include "xp_ui.h"
#include <math.h>
#include <stdio.h>
#include <string.h>

lv_obj_t *XP_ROOT;
#define W XP_W
#define H XP_H

void xp_init(lv_obj_t *root) { XP_ROOT = root; }

/* ------------------------------------------------------------------ primitives */
lv_obj_t *xp_box(lv_obj_t *p, int x, int y, int w, int h, uint32_t bg, int radius) {
  lv_obj_t *o = lv_obj_create(p);
  lv_obj_remove_style_all(o);
  lv_obj_set_pos(o, x, y);
  lv_obj_set_size(o, w, h);
  if (bg != XP_NONE) {
    lv_obj_set_style_bg_color(o, lv_color_hex(bg), 0);
    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
  }
  lv_obj_set_style_radius(o, radius, 0);
  lv_obj_remove_flag(o, LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE);
  return o;
}
lv_obj_t *xp_text(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s) {
  lv_obj_t *l = lv_label_create(p);
  lv_obj_set_style_text_font(l, f, 0);
  lv_obj_set_style_text_color(l, lv_color_hex(color), 0);
  lv_label_set_text(l, s ? s : "");
  return l;
}
lv_obj_t *xp_text_at(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int x, int y) {
  lv_obj_t *l = xp_text(p, f, color, s);
  lv_obj_set_pos(l, x, y);
  return l;
}
lv_obj_t *xp_text_right(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int margin, int y) {
  lv_obj_t *l = xp_text(p, f, color, s);
  lv_obj_align(l, LV_ALIGN_TOP_RIGHT, -margin, y);
  return l;
}
lv_obj_t *xp_text_center(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int y) {
  lv_obj_t *l = xp_text(p, f, color, s);
  lv_obj_align(l, LV_ALIGN_TOP_MID, 0, y);
  return l;
}
lv_obj_t *xp_wrap(lv_obj_t *l, int w) {
  lv_obj_set_width(l, w);
  lv_label_set_long_mode(l, LV_LABEL_LONG_WRAP);
  return l;
}
lv_obj_t *xp_image(lv_obj_t *p, const lv_image_dsc_t *img, int x, int y) {
  lv_obj_t *i = lv_image_create(p);
  lv_image_set_src(i, img);
  lv_obj_set_pos(i, x, y);
  lv_obj_remove_flag(i, LV_OBJ_FLAG_CLICKABLE);
  return i;
}
void xp_grad(lv_obj_t *o, uint32_t top, uint32_t bottom) {
  lv_obj_set_style_bg_color(o, lv_color_hex(top), 0);
  lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
  lv_obj_set_style_bg_grad_color(o, lv_color_hex(bottom), 0);
  lv_obj_set_style_bg_grad_dir(o, LV_GRAD_DIR_VER, 0);
}
void xp_hgrad(lv_obj_t *o, uint32_t left, uint32_t right) {
  xp_grad(o, left, right);
  lv_obj_set_style_bg_grad_dir(o, LV_GRAD_DIR_HOR, 0);
}
int xp_text_width(const lv_font_t *f, const char *s, int letter_space) {
  lv_point_t pt;
  lv_text_get_size(&pt, s ? s : "", f, letter_space, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
  return pt.x;
}
int xp_height(lv_obj_t *o) {
  lv_obj_update_layout(o);
  return lv_obj_get_height(o);
}

/* ------------------------------------------------------------------ chrome */
void xp_status_bar(const char *chip, const char *right, uint32_t right_color) {
  /* the wordmark: the X mark, then ORR in Baloo, then the one mint dot */
  const int top = 4, mark = xp_mark_16.header.h;
  xp_image(XP_ROOT, &xp_mark_16, XP_M, top);
  /* ORR's capitals stand on the mark's baseline (xorr-v2 XorrWordmark) */
  const int base = top + mark - (xp_baloo_20.line_height - xp_baloo_20.base_line);
  lv_obj_t *orr = xp_text_at(XP_ROOT, &xp_baloo_20, XP_TEXT, "ORR", XP_M + mark + 1, base);
  lv_obj_set_style_text_letter_space(orr, 0, 0);
  lv_obj_update_layout(orr);
  int x = XP_M + mark + 1 + lv_obj_get_width(orr) + 2;
  xp_box(XP_ROOT, x, top + mark - 4, 4, 4, XP_MINT, 2);
  x += 12;
  if (chip && chip[0]) {
    lv_obj_t *c = xp_box(XP_ROOT, x, 4, LV_SIZE_CONTENT, 16, XP_SURF2, 8);
    lv_obj_set_style_pad_left(c, 14, 0);
    lv_obj_set_style_pad_right(c, 8, 0);
    xp_box(c, -8, 6, 4, 4, XP_ACCENT, 2);
    lv_obj_t *cl = xp_text(c, &xp_inter_12, XP_TEXT, chip);
    lv_obj_align(cl, LV_ALIGN_LEFT_MID, 0, 0);
  }
  if (right && right[0]) xp_text_right(XP_ROOT, &xp_inter_12, right_color, right, XP_M, 5);
}
lv_obj_t *xp_eyebrow_c(lv_obj_t *p, const char *s, int x, int y, uint32_t color) {
  lv_obj_t *l = xp_text_at(p, &xp_inter_12, color, s, x, y);
  lv_obj_set_style_text_letter_space(l, 1, 0);
  return l;
}
lv_obj_t *xp_eyebrow(lv_obj_t *p, const char *s, int x, int y) { return xp_eyebrow_c(p, s, x, y, XP_ACCENT); }

/* ------------------------------------------------------------------ surfaces */
lv_obj_t *xp_card(lv_obj_t *p, int x, int y, int w, int h) { return xp_box(p, x, y, w, h, XP_SURF, XP_R_CARD); }
lv_obj_t *xp_hero(lv_obj_t *p, int x, int y, int w, int h) {
  lv_obj_t *c = xp_box(p, x, y, w, h, XP_NONE, 18);
  xp_grad(c, 0x26213D, XP_SURF);
  /* a faint highlight along the top edge instead of a rim */
  lv_obj_t *sheen = xp_box(c, 18, 0, w - 36, 1, XP_ACCENT_HI, 0);
  lv_obj_set_style_bg_opa(sheen, LV_OPA_40, 0);
  return c;
}
lv_obj_t *xp_hero_red(lv_obj_t *p, int x, int y, int w, int h) {
  lv_obj_t *c = xp_box(p, x, y, w, h, XP_NONE, 18);
  xp_grad(c, 0x3A1210, XP_SURF);
  lv_obj_t *sheen = xp_box(c, 18, 0, w - 36, 1, XP_DOWN, 0);
  lv_obj_set_style_bg_opa(sheen, LV_OPA_40, 0);
  return c;
}
lv_obj_t *xp_money(lv_obj_t *p, const char *f, int x, int y, uint32_t color) {
  lv_obj_t *row = xp_box(p, x, y, LV_SIZE_CONTENT, LV_SIZE_CONTENT, XP_NONE, 0);
  lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW);
  lv_obj_set_flex_align(row, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_END, LV_FLEX_ALIGN_END);
  const char *dot = strrchr(f, '.');
  char whole[40];
  size_t n = dot ? (size_t)(dot - f) : strlen(f);
  if (n >= sizeof whole) n = sizeof whole - 1;
  memcpy(whole, f, n);
  whole[n] = 0;
  lv_obj_t *big = xp_text(row, &xp_inter_44, color, whole);
  lv_obj_set_style_text_letter_space(big, -1, 0);
  if (dot) {
    lv_obj_t *c = xp_text(row, &xp_inter_28, color == XP_TEXT ? XP_MUTED : color, dot);
    lv_obj_set_style_pad_bottom(c, 6, 0);
  }
  return row;
}
static lv_obj_t *pill(lv_obj_t *p, const char *s, uint32_t fg, uint32_t bg) {
  lv_obj_t *l = xp_text(p, &xp_inter_12, fg, s);
  lv_obj_set_style_bg_color(l, lv_color_hex(bg), 0);
  lv_obj_set_style_bg_opa(l, LV_OPA_COVER, 0);
  lv_obj_set_style_radius(l, 9, 0);
  lv_obj_set_style_pad_hor(l, 7, 0);
  lv_obj_set_style_pad_ver(l, 2, 0);
  return l;
}
lv_obj_t *xp_badge(lv_obj_t *p, const char *s, int kind) {
  static const uint32_t FG[] = {XP_ACCENT, XP_UP, XP_DOWN, XP_MUTED, XP_ACCENT_INK, 0x1A0604};
  static const uint32_t BG[] = {XP_ACCENT_BG, XP_UP_BG, XP_DOWN_BG, XP_SURF2, XP_ACCENT, XP_DOWN};
  if (kind < 0 || kind > 5) kind = 3;
  return pill(p, s, FG[kind], BG[kind]);
}
lv_obj_t *xp_badge_at(lv_obj_t *p, const char *s, int kind, int x, int y) {
  lv_obj_t *b = xp_badge(p, s, kind);
  lv_obj_set_pos(b, x, y);
  return b;
}
int xp_badge_right(lv_obj_t *p, const char *s, int kind, int right, int y) {
  lv_obj_t *b = xp_badge(p, s, kind);
  lv_obj_update_layout(b);
  int w = lv_obj_get_width(b);
  lv_obj_set_pos(b, right - w, y);
  return right - w;
}
lv_obj_t *xp_change(lv_obj_t *p, double pc, const char *suffix, int right, int y) {
  char c[32];
  snprintf(c, sizeof c, "%s%.2f%%%s", pc >= 0 ? "+" : "", pc, suffix ? suffix : "");
  lv_obj_t *l = pill(p, c, pc >= 0 ? XP_UP : XP_DOWN, pc >= 0 ? XP_UP_BG : XP_DOWN_BG);
  lv_obj_update_layout(l);
  lv_obj_set_pos(l, right - lv_obj_get_width(l), y);
  return l;
}
void xp_meter(lv_obj_t *p, int x, int y, int w, int h, double frac, uint32_t color) {
  xp_box(p, x, y, w, h, XP_SURF2, h / 2);
  if (!(frac > 0)) return;
  if (frac > 1) frac = 1;
  int fw = (int)(w * frac);
  if (fw < h) fw = h;
  lv_obj_t *f = xp_box(p, x, y, fw, h, color == XP_ACCENT ? XP_NONE : color, h / 2);
  if (color == XP_ACCENT) xp_hgrad(f, XP_ACCENT_LO, XP_ACCENT_HI);
}
static const xp_logo_t *LOGOS;
static int NLOGOS;
void xp_set_logos(const xp_logo_t *table, int n) {
  LOGOS = table;
  NLOGOS = n;
}
const lv_image_dsc_t *xp_logo(const char *sym) {
  if (!sym || !LOGOS) return NULL;
  char k[16];
  size_t n = 0;
  const char *s = sym[0] == '$' ? sym + 1 : sym;
  size_t l = strlen(s);
  /* "SOL-PERP", "SOL/USDC": the base asset is what has a logo */
  for (size_t i = 0; i < l; i++)
    if (s[i] == '-' || s[i] == '/' || s[i] == ' ') { l = i; break; }
  if (l > 2 && s[l - 1] == 'x' && s[l - 2] >= 'A' && s[l - 2] <= 'Z') l--;
  for (size_t i = 0; i < l && n < sizeof k - 1; i++) k[n++] = (char)(s[i] >= 'a' && s[i] <= 'z' ? s[i] - 32 : s[i]);
  k[n] = 0;
  for (int i = 0; i < NLOGOS; i++)
    if (!strcmp(LOGOS[i].key, k)) return LOGOS[i].img;
  return NULL;
}
void xp_mono(lv_obj_t *p, const char *sym, uint32_t c, int x, int y, int d) {
  const lv_image_dsc_t *logo = xp_logo(sym);
  if (logo) {
    lv_obj_t *i = lv_image_create(p);
    lv_image_set_src(i, logo);
    if ((int)logo->header.w != d) lv_image_set_scale(i, (uint32_t)(256 * d / logo->header.w));
    lv_obj_set_size(i, d, d);
    lv_image_set_inner_align(i, LV_IMAGE_ALIGN_CENTER);
    lv_obj_set_pos(i, x, y);
    lv_obj_remove_flag(i, LV_OBJ_FLAG_CLICKABLE);
    return;
  }
  lv_obj_t *m = xp_box(p, x, y, d, d, c, d / 2);
  lv_obj_set_style_bg_opa(m, LV_OPA_20, 0);
  char s[3] = {(sym && sym[0] >= 0x21 && sym[0] < 0x7f) ? sym[0] : '*', 0, 0};
  if (s[0] == '$' && sym[1]) s[0] = sym[1];
  if (s[0] >= 'a' && s[0] <= 'z') s[0] -= 32;
  lv_obj_t *l = xp_text(m, d >= 30 ? &xp_inter_16 : &xp_inter_12, c, s);
  lv_obj_center(l);
}
int xp_fact_in(lv_obj_t *card, int y, int w, const char *k, const char *v, uint32_t vc, bool rule) {
  if (rule) xp_box(card, 12, y, w - 24, 1, XP_LINE, 0);
  lv_obj_t *kl = xp_text_at(card, &xp_inter_14, XP_MUTED, k, 12, y + 4);
  int kw = xp_text_width(&xp_inter_14, k, 0);
  int vw = w - 24 - kw - 12;
  lv_obj_t *l = xp_text(card, &xp_inter_14, vc, v);
  int tw = xp_text_width(&xp_inter_14, v, 0);
  if (tw > vw) {
    xp_wrap(l, vw);
  }
  lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_RIGHT, 0);
  lv_obj_align(l, LV_ALIGN_TOP_RIGHT, -12, y + 4);
  (void)kl;
  int hh = xp_height(l);
  return (hh < 17 ? 17 : hh) + 7;
}

/* ------------------------------------------------------------------ states */
lv_obj_t *xp_ring(lv_obj_t *p, int cx, int cy, int d, int width, float frac, uint32_t color) {
  lv_obj_t *a = lv_arc_create(p);
  lv_obj_remove_style(a, NULL, LV_PART_KNOB);
  lv_obj_remove_flag(a, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_set_size(a, d, d);
  lv_obj_set_pos(a, cx - d / 2, cy - d / 2);
  lv_arc_set_bg_angles(a, 0, 360);
  lv_arc_set_rotation(a, 270);
  lv_arc_set_range(a, 0, 1000);
  if (frac < 0) frac = 0;
  if (frac > 1) frac = 1;
  lv_arc_set_value(a, (int32_t)(frac * 1000));
  lv_obj_set_style_arc_width(a, width, LV_PART_MAIN);
  lv_obj_set_style_arc_width(a, width, LV_PART_INDICATOR);
  lv_obj_set_style_arc_color(a, lv_color_hex(XP_SURF3), LV_PART_MAIN);
  lv_obj_set_style_arc_color(a, lv_color_hex(color), LV_PART_INDICATOR);
  lv_obj_set_style_arc_rounded(a, true, LV_PART_INDICATOR);
  lv_obj_set_style_arc_rounded(a, true, LV_PART_MAIN);
  lv_obj_set_style_pad_all(a, 0, 0);
  return a;
}
void xp_spinner(lv_obj_t *p, int cx, int cy, int d, uint32_t now, uint32_t color) {
  lv_obj_t *a = xp_ring(p, cx, cy, d, 3, 0.28f, color);
  lv_arc_set_rotation(a, (int32_t)((270 + now / 3) % 360));
}
int xp_empty_state(lv_obj_t *p, int y, const lv_image_dsc_t *art, const char *title, const char *body) {
  if (art) {
    lv_obj_t *i = xp_image(p, art, 0, y);
    lv_obj_align(i, LV_ALIGN_TOP_MID, 0, y);
    y += art->header.h + 6;
  }
  lv_obj_t *t = xp_wrap(xp_text(p, &xp_inter_16, XP_TEXT, title), W - 2 * XP_M);
  lv_obj_set_style_text_align(t, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_align(t, LV_ALIGN_TOP_MID, 0, y);
  y += xp_height(t) + 4;
  if (body && body[0]) {
    lv_obj_t *b = xp_wrap(xp_text(p, &xp_inter_14, XP_MUTED, body), W - 4 * XP_M);
    lv_obj_set_style_text_align(b, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_align(b, LV_ALIGN_TOP_MID, 0, y);
    y += xp_height(b);
  }
  return y;
}
lv_obj_t *xp_error_card(lv_obj_t *p, int x, int y, int w, const char *title, const char *err) {
  lv_obj_t *c = xp_box(p, x, y, w, LV_SIZE_CONTENT, XP_DOWN_BG, XP_R_CARD);
  lv_obj_set_style_pad_bottom(c, 10, 0);
  xp_box(c, 12, 15, 6, 6, XP_DOWN, 3);
  xp_wrap(xp_text_at(c, &xp_inter_16, XP_DOWN, title, 26, 8), w - 38);
  lv_obj_t *t = lv_obj_get_child(c, -1);
  int th = xp_height(t);
  xp_wrap(xp_text_at(c, &xp_inter_14, XP_TEXT, err, 12, 12 + th), w - 24);
  return c;
}
void xp_burst(lv_obj_t *p, int cx, int cy, float t, uint32_t color) {
  for (int i = 0; i < 3; i++) {
    float u = (t - i * 0.16f) / 0.7f;
    if (u <= 0 || u >= 1) continue;
    float e = 1 - (1 - u) * (1 - u) * (1 - u);
    int d = (int)(20 + (150 - i * 30) * e);
    lv_obj_t *r = xp_box(p, cx - d / 2, cy - d / 2, d, d, XP_NONE, d / 2);
    lv_obj_set_style_border_color(r, lv_color_hex(i == 1 ? XP_ACCENT_HI : color), 0);
    lv_obj_set_style_border_width(r, i == 0 ? 3 : 2, 0);
    lv_obj_set_style_border_opa(r, (lv_opa_t)(230 * (1 - u)), 0);
  }
}

/* ------------------------------------------------------------------ controls */
/* the largest of 16 / 14 / 12 px that fits `w` on one line */
static const lv_font_t *fit_font(const char *s, int w) {
  if (xp_text_width(&xp_inter_16, s, 0) <= w) return &xp_inter_16;
  if (xp_text_width(&xp_inter_14, s, 0) <= w) return &xp_inter_14;
  return &xp_inter_12;
}
static lv_obj_t *button_label(lv_obj_t *b, int w, const char *label, uint32_t color) {
  lv_obj_t *l = xp_text(b, fit_font(label, w - 16), color, label);
  lv_obj_set_width(l, w - 12);
  lv_label_set_long_mode(l, LV_LABEL_LONG_WRAP);
  lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_center(l);
  return l;
}
lv_obj_t *xp_button(lv_obj_t *p, int x, int y, int w, int h, const char *label, bool primary, bool enabled) {
  lv_obj_t *b = xp_box(p, x, y, w, h, XP_NONE, h / 2);
  if (primary && enabled) xp_grad(b, XP_ACCENT_HI, XP_ACCENT_LO);
  else {
    lv_obj_set_style_bg_color(b, lv_color_hex(enabled ? XP_SURF2 : XP_SURF), 0);
    lv_obj_set_style_bg_opa(b, LV_OPA_COVER, 0);
  }
  button_label(b, w, label, primary && enabled ? XP_ACCENT_INK : enabled ? XP_TEXT : XP_DIM);
  return b;
}
lv_obj_t *xp_button_red(lv_obj_t *p, int x, int y, int w, int h, const char *label) {
  lv_obj_t *b = xp_box(p, x, y, w, h, XP_DOWN, h / 2);
  button_label(b, w, label, 0x1A0604);
  return b;
}
lv_obj_t *xp_hold_button(lv_obj_t *p, int x, int y, int w, int h, const char *label, float progress, bool red) {
  lv_obj_t *b = xp_box(p, x, y, w, h, XP_NONE, h / 2);
  if (red) xp_grad(b, 0xFF6A61, XP_DOWN);
  else xp_grad(b, XP_ACCENT_HI, XP_ACCENT_LO);
  uint32_t ink = red ? 0x1A0604 : XP_ACCENT_INK;
  int d = h - 12;
  /* the ring sits in a dark well, so it reads as a dial filling up */
  lv_obj_t *well = xp_box(b, 6, 6, d, d, ink, d / 2);
  lv_obj_set_style_bg_opa(well, LV_OPA_20, 0);
  lv_obj_t *a = xp_ring(b, 6 + d / 2, 6 + d / 2, d, 3, progress, ink);
  lv_obj_set_style_arc_color(a, lv_color_hex(ink), LV_PART_MAIN);
  lv_obj_set_style_arc_opa(a, LV_OPA_20, LV_PART_MAIN);
  lv_obj_t *l = xp_text(b, fit_font(label, w - d - 28), ink, label);
  lv_obj_set_width(l, w - d - 24);
  lv_label_set_long_mode(l, LV_LABEL_LONG_WRAP);
  lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_align(l, LV_ALIGN_CENTER, (d + 6) / 2, 0);
  return b;
}
void xp_chips(lv_obj_t *p, int x, int y, int w, int h, const char *const *labels, int n, int active) {
  int gap = 6, cw = (w - (n - 1) * gap) / n;
  for (int i = 0; i < n; i++) {
    bool on = i == active;
    lv_obj_t *c = xp_box(p, x + i * (cw + gap), y, cw, h, on ? XP_NONE : XP_SURF2, h / 2);
    if (on) xp_grad(c, XP_ACCENT_HI, XP_ACCENT_LO);
    lv_obj_t *l = xp_text(c, &xp_inter_12, on ? XP_ACCENT_INK : XP_MUTED, labels[i]);
    lv_obj_center(l);
  }
}
lv_obj_t *xp_keycap(lv_obj_t *p, const char *s, int x, int y) {
  lv_obj_t *l = xp_text_at(p, &xp_inter_12, XP_TEXT, s, x, y);
  lv_obj_set_style_bg_color(l, lv_color_hex(XP_SURF2), 0);
  lv_obj_set_style_bg_opa(l, LV_OPA_COVER, 0);
  lv_obj_set_style_radius(l, 5, 0);
  lv_obj_set_style_pad_hor(l, 6, 0);
  lv_obj_set_style_pad_ver(l, 2, 0);
  return l;
}

/* ------------------------------------------------------------------ marquee */
lv_obj_t *xp_marquee(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int x, int y, int w,
                     uint32_t elapsed) {
  int lh = lv_font_get_line_height(f);
  lv_obj_t *clip = xp_box(p, x, y, w, lh, XP_NONE, 0);
  lv_obj_set_style_clip_corner(clip, false, 0);
  int tw = xp_text_width(f, s, 0);
  lv_obj_t *l = xp_text_at(clip, f, color, s, -xp_marquee_offset(tw, w, elapsed), 0);
  lv_label_set_long_mode(l, LV_LABEL_LONG_CLIP);
  lv_obj_set_width(l, tw + 2);
  return clip;
}

/* ------------------------------------------------------------------ chart */
/* a faded area under each line segment (the Orak shell's chart, after LVGL's example 5), its colour to nothing */
static void chart_draw(lv_event_t *e) {
  lv_draw_task_t *t = lv_event_get_draw_task(e);
  lv_draw_dsc_base_t *base = lv_draw_task_get_draw_dsc(t);
  if (base->part != LV_PART_ITEMS || lv_draw_task_get_type(t) != LV_DRAW_TASK_TYPE_LINE) return;
  lv_obj_t *obj = lv_event_get_target(e);
  lv_area_t co;
  lv_obj_get_coords(obj, &co);
  const lv_chart_series_t *ser = lv_chart_get_series_next(obj, NULL);
  lv_color_t c = lv_chart_get_series_color(obj, ser);
  lv_draw_line_dsc_t *ln = lv_draw_task_get_draw_dsc(t);
  int32_t full = lv_obj_get_height(obj);
  int32_t up = (int32_t)(LV_MIN(ln->p1.y, ln->p2.y) - co.y1) * 255 / full;
  int32_t lo = (int32_t)(LV_MAX(ln->p1.y, ln->p2.y) - co.y1) * 255 / full;
  const int32_t peak = 120;
  lv_draw_triangle_dsc_t tri;
  lv_draw_triangle_dsc_init(&tri);
  tri.p[0].x = ln->p1.x;
  tri.p[0].y = ln->p1.y;
  tri.p[1].x = ln->p2.x;
  tri.p[1].y = ln->p2.y;
  tri.p[2].x = ln->p1.y < ln->p2.y ? ln->p1.x : ln->p2.x;
  tri.p[2].y = LV_MAX(ln->p1.y, ln->p2.y);
  tri.bg_grad.dir = LV_GRAD_DIR_VER;
  tri.bg_grad.stops[0].color = c;
  tri.bg_grad.stops[0].opa = (lv_opa_t)(peak * (255 - up) / 255);
  tri.bg_grad.stops[0].frac = 0;
  tri.bg_grad.stops[1].color = c;
  tri.bg_grad.stops[1].opa = (lv_opa_t)(peak * (255 - lo) / 255);
  tri.bg_grad.stops[1].frac = 255;
  lv_draw_triangle(base->layer, &tri);
  lv_draw_rect_dsc_t r;
  lv_draw_rect_dsc_init(&r);
  r.bg_grad.dir = LV_GRAD_DIR_VER;
  r.bg_grad.stops[0].color = c;
  r.bg_grad.stops[0].frac = 0;
  r.bg_grad.stops[0].opa = (lv_opa_t)(peak * (255 - lo) / 255);
  r.bg_grad.stops[1].color = c;
  r.bg_grad.stops[1].frac = 255;
  r.bg_grad.stops[1].opa = 0;
  lv_area_t a = {(int32_t)ln->p1.x, (int32_t)LV_MAX(ln->p1.y, ln->p2.y) - 1, (int32_t)ln->p2.x - 1, co.y2};
  lv_draw_rect(base->layer, &r, &a);
}
static void range_of(const float *v, int n, double *lo, double *hi) {
  *lo = 1e18;
  *hi = -1e18;
  for (int i = 0; i < n; i++) {
    if (v[i] < *lo) *lo = v[i];
    if (v[i] > *hi) *hi = v[i];
  }
  if (n == 0) *lo = *hi = 0;
}
lv_obj_t *xp_chart(lv_obj_t *p, int x, int y, int w, int h, const float *v, int n, bool up, const char *tag) {
  lv_obj_t *ch = lv_chart_create(p);
  lv_obj_set_pos(ch, x, y);
  lv_obj_set_size(ch, w, h);
  lv_obj_set_style_bg_opa(ch, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(ch, 0, 0);
  lv_obj_set_style_radius(ch, 0, 0);
  lv_obj_set_style_pad_all(ch, 0, 0);
  lv_obj_set_style_pad_top(ch, 10, 0);
  lv_obj_set_style_pad_right(ch, 6, 0);
  lv_chart_set_div_line_count(ch, 0, 0);
  lv_chart_set_type(ch, LV_CHART_TYPE_LINE);
  lv_obj_set_style_size(ch, 0, 0, LV_PART_INDICATOR);
  lv_obj_set_style_line_width(ch, 2, LV_PART_ITEMS);
  lv_obj_remove_flag(ch, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
  lv_chart_set_point_count(ch, n > 1 ? n : 1);
  double lo, hi;
  range_of(v, n, &lo, &hi);
  double pad = (hi - lo) * 0.12 + fabs(hi) * 0.0005 + 1e-9;
  double scale = hi < 10 ? 10000 : 100;
  lv_chart_set_range(ch, LV_CHART_AXIS_PRIMARY_Y, (int32_t)((lo - pad) * scale), (int32_t)((hi + pad * 0.4) * scale));
  uint32_t col = up ? XP_UP : XP_DOWN;
  lv_chart_series_t *ser = lv_chart_add_series(ch, lv_color_hex(col), LV_CHART_AXIS_PRIMARY_Y);
  for (int i = 0; i < n; i++) lv_chart_set_value_by_id(ch, ser, i, (int32_t)(v[i] * scale));
  lv_obj_add_event_cb(ch, chart_draw, LV_EVENT_DRAW_TASK_ADDED, NULL);
  lv_obj_add_flag(ch, LV_OBJ_FLAG_SEND_DRAW_TASK_EVENTS);
  if (n > 1) {
    lv_obj_update_layout(ch);
    lv_point_t pt;
    lv_chart_get_point_pos_by_id(ch, ser, n - 1, &pt);
    int px = x + pt.x, py = y + pt.y;
    lv_obj_t *dot = xp_box(p, px - 5, py - 5, 10, 10, col, 5);
    lv_obj_set_style_border_color(dot, lv_color_hex(XP_BG), 0);
    lv_obj_set_style_border_width(dot, 2, 0);
    if (tag && tag[0]) {
      lv_obj_t *t = xp_badge(p, tag, up ? 1 : 2);
      lv_obj_update_layout(t);
      int tw = lv_obj_get_width(t), th = lv_obj_get_height(t);
      int tx = px - tw - 10, ty = py - th / 2;
      if (ty < y) ty = y;
      if (ty > y + h - th) ty = y + h - th;
      if (tx < x) tx = x;
      lv_obj_set_pos(t, tx, ty);
    }
  }
  return ch;
}
void xp_spark(lv_obj_t *p, int x, int y, int w, int h, const double *v, int n, uint32_t color) {
  if (n < 2) return;
  lv_obj_t *ch = lv_chart_create(p);
  lv_obj_set_pos(ch, x, y);
  lv_obj_set_size(ch, w, h);
  lv_obj_set_style_bg_opa(ch, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(ch, 0, 0);
  lv_obj_set_style_pad_all(ch, 0, 0);
  lv_chart_set_div_line_count(ch, 0, 0);
  lv_chart_set_type(ch, LV_CHART_TYPE_LINE);
  lv_obj_set_style_size(ch, 0, 0, LV_PART_INDICATOR);
  lv_obj_set_style_line_width(ch, 2, LV_PART_ITEMS);
  lv_obj_remove_flag(ch, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
  lv_chart_set_point_count(ch, n);
  double lo = 1e18, hi = -1e18;
  for (int i = 0; i < n; i++) {
    if (v[i] < lo) lo = v[i];
    if (v[i] > hi) hi = v[i];
  }
  double pad = (hi - lo) * 0.08 + fabs(hi) * 0.0002 + 1e-9, scale = hi < 10 ? 10000 : 100;
  lv_chart_set_range(ch, LV_CHART_AXIS_PRIMARY_Y, (int32_t)((lo - pad) * scale), (int32_t)((hi + pad) * scale));
  lv_chart_series_t *ser = lv_chart_add_series(ch, lv_color_hex(color), LV_CHART_AXIS_PRIMARY_Y);
  for (int i = 0; i < n; i++) lv_chart_set_value_by_id(ch, ser, i, (int32_t)(v[i] * scale));
}

/* ------------------------------------------------------------------ lists */
lv_obj_t *xp_row(lv_obj_t *p, int x, int y, int w, int h, bool selected) {
  lv_obj_t *r = xp_box(p, x, y, w, h, selected ? XP_SURF2 : XP_SURF, 12);
  if (selected) xp_box(r, 0, h / 2 - 9, 3, 18, XP_ACCENT, 2);
  return r;
}
