/* The pad's baked art (tools/padart/make-pad-art.py). Copyright (c) 2026 Nivesh Gajengi. MIT License. */
#pragma once
#include "lvgl.h"
#ifdef __cplusplus
extern "C" {
#endif
extern const lv_image_dsc_t xp_ghost_kill; /* kill-switch.png, 72 px */
extern const lv_image_dsc_t xp_ghost_offline; /* offline.png, 72 px */
extern const lv_image_dsc_t xp_ghost_listen; /* empty-inbox.png, 72 px */
extern const lv_image_dsc_t xp_ghost_success; /* filled.png, 72 px */
extern const lv_image_dsc_t xp_ghost_idle; /* agent-paused.png, 72 px */
extern const lv_image_dsc_t xp_ghost_scan; /* search.png, 64 px */
extern const lv_image_dsc_t xp_ghost_empty; /* empty-positions.png, 72 px */
extern const lv_image_dsc_t xp_ghost_fixing; /* fixing.png, 72 px */
extern const lv_image_dsc_t xp_ghost_pair; /* onb-keys.png, 72 px */
extern const lv_image_dsc_t xp_ghost_fund; /* deposit.png, 64 px */
extern const lv_image_dsc_t xp_ghost_cooldown; /* loss.png, 72 px */
extern const lv_image_dsc_t xp_ghost_alerts; /* alerts-empty.png, 72 px */
extern const lv_image_dsc_t xp_ghost_agent; /* call-megaphone.png, 60 px */
extern const lv_image_dsc_t xp_ghost_think; /* agent-thinking.png, 60 px */
extern const lv_image_dsc_t xp_ghost_paused; /* agent-paused.png, 60 px */
extern const lv_image_dsc_t xp_ghost_boton; /* onb-markets.png, 60 px */
extern const lv_image_dsc_t xp_ghost_kill_s; /* kill-switch.png, 56 px */
extern const lv_image_dsc_t xp_mark_16;
extern const lv_image_dsc_t xp_mark_28;
typedef struct {
  const char *key;
  const lv_image_dsc_t *img;
} xp_logo_t;
extern const xp_logo_t XP_LOGOS[];
extern const int XP_LOGO_N;
#ifdef __cplusplus
}
#endif
