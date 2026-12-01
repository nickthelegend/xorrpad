// MIT · Copyright (c) 2026 Nivesh Gajengi
// The pad's LVGL display, on a laptop: the same LVGL, lv_conf.h, kit, fonts, art and ui.h the ESP32 builds, with a
// flush that copies the frame into memory instead of sending it to the ILI9341. writePng() then saves exactly that frame.
#pragma once
#include <lvgl.h>
#include <cstring>
namespace lvhost {
inline uint16_t fb[ui::W * ui::H];
inline lv_display_t *disp = nullptr;
inline void flush(lv_display_t *d, const lv_area_t *a, uint8_t *px) {
  const int w = lv_area_get_width(a);
  for (int y = a->y1; y <= a->y2; y++) memcpy(&fb[y * ui::W + a->x1], px + size_t(y - a->y1) * w * 2, size_t(w) * 2);
  lv_display_flush_ready(d);
}
inline uint32_t tick() { return millis(); }
/** Once: LVGL, a 320x240 RGB565 display drawn whole into one buffer, and the pad's logo table. */
inline void begin() {
  lv_init();
  lv_tick_set_cb(tick);
  disp = lv_display_create(ui::W, ui::H);
  static uint8_t buf[ui::W * ui::H * 2];
  lv_display_set_buffers(disp, buf, nullptr, sizeof buf, LV_DISPLAY_RENDER_MODE_FULL);
  lv_display_set_flush_cb(disp, flush);
  ui::begin();
}
/** Draw what ui.h built on the active screen and return the frame. */
inline const uint16_t *render() {
  lv_obj_invalidate(lv_screen_active());
  lv_refr_now(disp);
  return fb;
}
}  // namespace lvhost
