/* LVGL configuration for every Orak edition (ESP32-3248S035 and the Mac simulators), from orak-shell: sync.sh copies it
 * next to each edition's sketch, and each edition's tools/install-lv-conf.sh puts it where LVGL's Arduino build looks.
 * Anything not set here uses LVGL's default.
 * Copyright (c) 2026 Nivesh Gajengi. MIT License. */
#if 1
#ifndef LV_CONF_H
#define LV_CONF_H

#define LV_COLOR_DEPTH 16
#if defined(GORAK_SIM) || defined(ORAK_SIM)
#define LV_USE_STDLIB_MALLOC LV_STDLIB_BUILTIN
#define LV_MEM_SIZE (2048U * 1024U)
#else
/* on the ESP32, LVGL allocates from the heap (malloc), so nothing big sits in static DRAM */
#define LV_USE_STDLIB_MALLOC LV_STDLIB_CLIB
#endif
#define LV_DEF_REFR_PERIOD 16
#define LV_DPI_DEF 160

/* Koma's sprites are I4 (16 colours, 2.6 KB a frame in flash). LVGL's line-by-line path for indexed images reads out
 * of bounds once the image is scaled, so each frame is converted whole to ARGB8888 when drawn (72x72x4 = 20.7 KB of
 * heap, freed after the draw: there is no image cache). */
#define LV_BIN_DECODER_RAM_LOAD 1
#define LV_USE_OS LV_OS_NONE
#define LV_USE_LOG 0
#define LV_USE_ASSERT_NULL 1
#define LV_USE_ASSERT_MALLOC 1

/* fonts: Orak's own Geist fonts are in src/fonts; Montserrat only for LVGL's symbol glyphs */
#define LV_FONT_MONTSERRAT_14 1
#define LV_FONT_MONTSERRAT_16 0 /* unused: Montserrat is only for LVGL's symbol glyphs at 14 and 20 */
#define LV_FONT_MONTSERRAT_20 1
#define LV_FONT_DEFAULT &lv_font_montserrat_14

/* Flash budget (Nov 28): every edition sat at 94-96 % of the 3 MB app partition. The editions create only image,
 * chart, qrcode, spinner (arc), label, canvas and plain objects, so the widgets LVGL 9 builds by default and Orak never
 * uses are left out. Turn one back on here (for every edition) before using it. */
#define LV_USE_ANIMIMG 0
#define LV_USE_BUTTONMATRIX 0
#define LV_USE_CALENDAR 0
#define LV_USE_CHECKBOX 0
#define LV_USE_DROPDOWN 0
#define LV_USE_IMAGEBUTTON 0
#define LV_USE_KEYBOARD 0
#define LV_USE_LED 0
#define LV_USE_LINE 0
#define LV_USE_LIST 0
#define LV_USE_MENU 0
#define LV_USE_MSGBOX 0
#define LV_USE_ROLLER 0
#define LV_USE_SCALE 0
#define LV_USE_SLIDER 0
#define LV_USE_SPAN 0
#define LV_USE_SPINBOX 0
#define LV_USE_SWITCH 0
#define LV_USE_TEXTAREA 0
#define LV_USE_TABLE 0
#define LV_USE_TABVIEW 0
#define LV_USE_TILEVIEW 0
#define LV_USE_WIN 0
#define LV_USE_BUTTON 0
#define LV_USE_BAR 1 /* the arc and spinner build on it */
#define LV_USE_THEME_SIMPLE 0
#define LV_USE_THEME_MONO 0
#define LV_USE_CHART 1
#define LV_USE_QRCODE 1
/* live logos (orak_rlogo.c): 40 px PNGs from the image proxy, decoded once into the cache */
#define LV_USE_LODEPNG 1
#define LV_USE_SNAPSHOT 1
#define LV_USE_SPINNER 1
#define LV_USE_IMAGE 1
#define LV_USE_FLEX 1
#define LV_USE_GRID 0

#if defined(GORAK_SIM) || defined(ORAK_SIM)
#define LV_USE_SDL 1
#define LV_SDL_INCLUDE_PATH <SDL2/SDL.h>
#define LV_SDL_RENDER_MODE LV_DISPLAY_RENDER_MODE_DIRECT
#define LV_SDL_BUF_COUNT 1
#define LV_SDL_FULLSCREEN 0
#define LV_SDL_DIRECT_EXIT 1
#endif

#endif /* LV_CONF_H */
#endif
