/* xorrpad's LVGL kit: the pieces every pad screen is drawn with.
 *
 * Adapted from Nick's Orak shell UI kit (grokbot/projects/orak-shell/ui/orak_ui.{h,c}, MIT, same author): its tokens,
 * status bar, cards, hero, amounts with dim cents, badges and change pills, the line chart with a faded area and a
 * last-price tag, list rows, the hold-to-sign ring, the success burst and the empty / error states. Rescaled for the
 * pad's 2.8" ILI9341 (320x240, landscape) and recoloured to XORR (xorr-v2 src/ui/tokens.ts): a black stage, one lavender
 * accent with deep-purple ink on it, white text, and green / red only for up / down and fills. No outlines.
 *
 * The pad redraws a whole frame from its state (ui.h rebuilds the screen every draw), so nothing here animates by
 * itself: every moving part takes its progress or the clock as an argument. That keeps a frame a pure function of
 * (state, millis), which is what lets tools/uipreview render the exact frame the panel shows.
 *
 * Copyright (c) 2026 Nivesh Gajengi. MIT License. */
#pragma once
#include "lvgl.h"
#include "../art/xp_art.h"
#include "xp_marquee.h"
#include <stdbool.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

/* ------------------------------------------------------------------ tokens (xorr-v2 src/ui/tokens.ts) */
#define XP_BG 0x000000        /* bg: the stage */
#define XP_SURF 0x121214      /* sheetBg: the one raised plane (cards) */
#define XP_SURF2 0x1E1C25     /* control: chips, secondary buttons */
#define XP_SURF3 0x33303C     /* glassTop: pressed / the track a ring fills */
#define XP_LINE 0x232328      /* hairlineStrong: rules inside a card only */
#define XP_TEXT 0xF7F7F8      /* ink */
#define XP_MUTED 0xA0A0AA     /* ink55 */
#define XP_DIM 0x62626C       /* tabOff */
#define XP_ACCENT 0xAB9FF2    /* the lavender accent */
#define XP_ACCENT_HI 0xC4BBF7 /* the top of a lavender gradient */
#define XP_ACCENT_LO 0x9688EC /* the bottom of a lavender gradient */
#define XP_ACCENT_DEEP 0x7D6FD9
#define XP_ACCENT_INK 0x160F33 /* words on lavender: deep purple, never white */
#define XP_ACCENT_BG 0x1D1A29 /* the accent at 16 % on the stage */
#define XP_MINT 0x0DD87E      /* brandMint: the dot beside the wordmark, nothing else */
#define XP_UP 0x30D158
#define XP_UP_BG 0x0A2412     /* up at 14 % */
#define XP_DOWN 0xFF453A
#define XP_DOWN_BG 0x2A0D0B   /* down at 14 % */
#define XP_NONE 0xFFFFFFFF
#define XP_W 320
#define XP_H 240
#define XP_M 12      /* the side margin */
#define XP_R_CARD 14
#define XP_BAR_H 24  /* the status bar */

LV_FONT_DECLARE(xp_inter_12) /* SemiBold: eyebrows, meta, hints */
LV_FONT_DECLARE(xp_inter_14) /* Medium: body, facts */
LV_FONT_DECLARE(xp_inter_16) /* SemiBold: titles, rows, answers */
LV_FONT_DECLARE(xp_inter_20) /* SemiBold: headlines */
LV_FONT_DECLARE(xp_inter_28) /* Bold: the big word on a state, the compare code */
LV_FONT_DECLARE(xp_inter_44) /* Bold, digits only: the price */
LV_FONT_DECLARE(xp_baloo_20) /* ExtraBold, capitals only: the wordmark */

/* The screen every helper draws on when it isn't given a parent; ui.h sets it each frame. */
extern lv_obj_t *XP_ROOT;
void xp_init(lv_obj_t *root);

/* ------------------------------------------------------------------ primitives */
lv_obj_t *xp_box(lv_obj_t *p, int x, int y, int w, int h, uint32_t bg, int radius);
lv_obj_t *xp_text(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s);
lv_obj_t *xp_text_at(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int x, int y);
lv_obj_t *xp_text_right(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int margin, int y);
lv_obj_t *xp_text_center(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int y);
lv_obj_t *xp_wrap(lv_obj_t *l, int w);
lv_obj_t *xp_image(lv_obj_t *p, const lv_image_dsc_t *img, int x, int y);
void xp_grad(lv_obj_t *o, uint32_t top, uint32_t bottom);
void xp_hgrad(lv_obj_t *o, uint32_t left, uint32_t right);
int xp_text_width(const lv_font_t *f, const char *s, int letter_space);
int xp_height(lv_obj_t *o); /* after a layout pass */

/* ------------------------------------------------------------------ chrome */
/* the top 24 px: the XORR mark and ORR with its mint dot, a chip (`chip`, may be NULL), and `right` on the right */
void xp_status_bar(const char *chip, const char *right, uint32_t right_color);
/* a small caps heading in lavender with letter spacing */
lv_obj_t *xp_eyebrow(lv_obj_t *p, const char *s, int x, int y);
lv_obj_t *xp_eyebrow_c(lv_obj_t *p, const char *s, int x, int y, uint32_t color);

/* ------------------------------------------------------------------ surfaces */
lv_obj_t *xp_card(lv_obj_t *p, int x, int y, int w, int h);
/* the hero: a card whose fill runs from deep lavender to the surface (no rim: XORR draws no outlines) */
lv_obj_t *xp_hero(lv_obj_t *p, int x, int y, int w, int h);
/* the same in red, for KILL */
lv_obj_t *xp_hero_red(lv_obj_t *p, int x, int y, int w, int h);
/* a big amount with its cents smaller and dimmer: "$1,234" + ".56" (44 / 28 px). Returns the row. */
lv_obj_t *xp_money(lv_obj_t *p, const char *formatted, int x, int y, uint32_t color);
/* a pill: kind 0 lavender, 1 up (green), 2 down (red), 3 muted, 4 solid lavender, 5 solid red */
lv_obj_t *xp_badge(lv_obj_t *p, const char *s, int kind);
lv_obj_t *xp_badge_at(lv_obj_t *p, const char *s, int kind, int x, int y);
/* lay a badge right-aligned so its right edge is at `right`; returns its left edge */
int xp_badge_right(lv_obj_t *p, const char *s, int kind, int right, int y);
/* a change pill "+1.24%" / "-0.40%" (green / red), right edge at `right` */
lv_obj_t *xp_change(lv_obj_t *p, double pct, const char *suffix, int right, int y);
/* a progress bar, frac 0..1, in `color` (XP_ACCENT draws the lavender gradient) */
void xp_meter(lv_obj_t *p, int x, int y, int w, int h, double frac, uint32_t color);

/* Real logos (src/art/xp_art.h): keys are upper-case symbols without '$' and without an xStock's trailing 'x'. */
void xp_set_logos(const xp_logo_t *table, int n);
const lv_image_dsc_t *xp_logo(const char *sym);
/* an asset's mark: its real logo when there is one, else a tinted circle with its first letter */
void xp_mono(lv_obj_t *p, const char *sym, uint32_t c, int x, int y, int d);
/* key: value inside a card at y, with a hairline above when `rule`. The value wraps (never "…"); returns the row's
 * height so the caller can stack rows. */
int xp_fact_in(lv_obj_t *card, int y, int w, const char *k, const char *v, uint32_t vc, bool rule);

/* ------------------------------------------------------------------ states */
/* an arc that turns with the clock (no animation object: `now` drives it) */
void xp_spinner(lv_obj_t *p, int cx, int cy, int d, uint32_t now, uint32_t color);
/* centred art + title + body, from y */
int xp_empty_state(lv_obj_t *p, int y, const lv_image_dsc_t *art, const char *title, const char *body);
/* the red card with a dot and a title, its message wrapped in full */
lv_obj_t *xp_error_card(lv_obj_t *p, int x, int y, int w, const char *title, const char *err);
/* lavender rings that open out from (cx, cy): t runs 0..1 over the burst */
void xp_burst(lv_obj_t *p, int cx, int cy, float t, uint32_t color);
/* a ring: track in XP_SURF3, `frac` of it lit in `color`, starting at 12 o'clock */
lv_obj_t *xp_ring(lv_obj_t *p, int cx, int cy, int d, int width, float frac, uint32_t color);

/* ------------------------------------------------------------------ controls */
/* a pill button: primary = the lavender gradient with deep ink, else the raised control surface */
lv_obj_t *xp_button(lv_obj_t *p, int x, int y, int w, int h, const char *label, bool primary, bool enabled);
/* a red pill, for KILL's executes */
lv_obj_t *xp_button_red(lv_obj_t *p, int x, int y, int w, int h, const char *label);
/* the hold-to-sign button: a ring in a dark well fills with `progress` (0..1) as the key is held */
lv_obj_t *xp_hold_button(lv_obj_t *p, int x, int y, int w, int h, const char *label, float progress, bool red);
/* a row of n pill chips across [x, x+w]; the active one is lavender */
void xp_chips(lv_obj_t *p, int x, int y, int w, int h, const char *const *labels, int n, int active);
/* a key cap: what a physical key does, as a small raised label ("YES", "NO", "KNOB") */
lv_obj_t *xp_keycap(lv_obj_t *p, const char *s, int x, int y);

/* ------------------------------------------------------------------ text that does not fit */
/* One line in `font`, clipped to [x, x+w]: when wider it scrolls left in place (a marquee), holding `hold_ms` at the
 * start, moving `px_per_step` every `step_ms`, then holding on its end. `elapsed` is the time since it appeared. */
lv_obj_t *xp_marquee(lv_obj_t *p, const lv_font_t *f, uint32_t color, const char *s, int x, int y, int w,
                     uint32_t elapsed);
/* the offset it draws at is xp_marquee_offset() (xp_marquee.h, tested in firmware/test) */

/* ------------------------------------------------------------------ chart */
/* a line with a faded area under it (green when up, red when down), a dot on the last point and a tag beside it */
lv_obj_t *xp_chart(lv_obj_t *p, int x, int y, int w, int h, const float *v, int n, bool up, const char *tag);
/* a row sparkline */
void xp_spark(lv_obj_t *p, int x, int y, int w, int h, const double *v, int n, uint32_t color);

/* ------------------------------------------------------------------ lists */
/* a row: selected rows get the raised surface and a lavender tick on the left */
lv_obj_t *xp_row(lv_obj_t *p, int x, int y, int w, int h, bool selected);

#ifdef __cplusplus
}
#endif
