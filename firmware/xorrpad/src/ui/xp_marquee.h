/* A row of text wider than its box scrolls in place: it holds at the start, moves XP_MARQUEE_STEP_PX every
 * XP_MARQUEE_STEP_MS, then holds on its end. Plain C with no LVGL, so firmware/test checks it on a laptop.
 * Copyright (c) 2026 Nivesh Gajengi. MIT License. */
#pragma once
#include <stdint.h>
#define XP_MARQUEE_HOLD_MS 900
#define XP_MARQUEE_STEP_MS 110
#define XP_MARQUEE_STEP_PX 8
/* how far left a `text_w` row in a `box_w` box is drawn, `elapsed` ms after it appeared */
static inline int xp_marquee_offset(int text_w, int box_w, uint32_t elapsed) {
  if (text_w <= box_w || box_w <= 0) return 0;
  const int room = text_w - box_w;
  if (elapsed <= XP_MARQUEE_HOLD_MS) return 0;
  const uint32_t off = (elapsed - XP_MARQUEE_HOLD_MS) / XP_MARQUEE_STEP_MS * XP_MARQUEE_STEP_PX;
  return off > (uint32_t)room ? room : (int)off;
}
