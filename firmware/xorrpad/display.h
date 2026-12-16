#pragma once
#include <Arduino.h>
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include <lvgl.h>
#include "config.h"
#include "usbwire.h"
#include "padstate.h"
#include "ui.h"
#include <esp_heap_caps.h>

// ─────────────────────────────────────────────────────────────────────────────
// The display pod: a 2.8" ILI9341 (320x240, SPI — LCDwiki MSP2807) laid
// landscape in cad/part_display.py, its header on the right. Touch is unwired.
//
// This file is only the device. It owns the SPI bus, the panel, LVGL's display
// and the way up; every pixel it shows is drawn by ui.h (LVGL 9.2 with the pad's
// kit in src/ui), which knows nothing about hardware and can therefore be
// rendered on a laptop by tools/uipreview. Keeping the split honest is what
// makes the layout reviewable without a board on the desk.
//
// LVGL draws each frame whole into one of two 153,600-byte buffers in PSRAM and
// hands it to flush(), which sends it over SPI in one blit through the panel
// driver; a redraw never flickers or shows half a frame. The keys and the knob
// do not go through LVGL's input devices: they change PadState, and the frame
// is rebuilt from it.
// ─────────────────────────────────────────────────────────────────────────────
class Display {
public:
  static constexpr int W = ui::W, H = ui::H;

  bool begin() {
    if(XORR_CORE)return false; // No SPI or panel access on the screenless Core.
    if (TFT_BLK >= 0) { pinMode(TFT_BLK, OUTPUT); digitalWrite(TFT_BLK, LOW); }
    _spi = new SPIClass(FSPI);
    _spi->begin(TFT_SCK, -1, TFT_MOSI, TFT_CS);   // no MISO: the module's SDO stays unconnected
    _tft = new Adafruit_ILI9341(_spi, TFT_DC, TFT_CS, TFT_RST);
    _tft->begin(TFT_SPI_HZ);
    _tft->setRotation(_rotation);
    const size_t bytes = size_t(W) * H * sizeof(uint16_t);
    _buf[0] = heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    _buf[1] = heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); // two explicit PSRAM draw buffers
    _ok = _buf[0] && _buf[1] && esp_ptr_external_ram(_buf[0]) && esp_ptr_external_ram(_buf[1]);
    if (_ok) {
      lv_init();
      lv_tick_set_cb(tick);
      _disp = lv_display_create(W, H);
      lv_display_set_user_data(_disp, this);
      lv_display_set_flush_cb(_disp, flush);
      lv_display_set_buffers(_disp, _buf[0], _buf[1], bytes, LV_DISPLAY_RENDER_MODE_FULL);
      ui::begin();
      testCard(false);
    } else {
      heap_caps_free(_buf[0]); heap_caps_free(_buf[1]); _buf[0] = _buf[1] = nullptr;
      _tft->fillScreen(ILI9341_BLACK); _tft->setTextColor(ILI9341_WHITE);
      _tft->setCursor(12, 30); _tft->setTextSize(2); _tft->println("DISPLAY_RAM");
      _tft->setCursor(12, 62); _tft->setTextSize(1); _tft->println("Enable OPI PSRAM; reboot");
    }
    if (TFT_BLK >= 0) digitalWrite(TFT_BLK, HIGH);
    if(!XORR_RELEASE)usbwire::debugf("display: ILI9341 %dx%d over SPI at %u MHz, rotation %u, LVGL %s\n",
                  W, H, (unsigned)(TFT_SPI_HZ / 1000000), _rotation, _ok ? "ok" : "FAILED");
    return _ok;
  }

  void testCard(bool diagnostic = true) {
    if (!_ok) return;
    ui::drawBoot(_rotation, diagnostic);
    refresh();
  }

  void draw(const PadState &pad, const ChartState &ch) {
    if (!_ok) return;
    const uint32_t t0 = millis();
    ui::drawFrame(pad, ch);
    refresh();
    _frameMs = millis() - t0;
    _frames++;
    _chartN = (ch.ok && ch.symbol == pad.market) ? ch.n : 0;
  }

  void brightness(int value) {
    if(XORR_CORE)return;
    value=std::clamp(value,0,255);
    if(TFT_BLK>=0 && value!=_brightness){analogWrite(TFT_BLK,value);_brightness=value;}
  }
  // Landscape only — the pod lays the panel on its side; 1 and 3 are its two ways round.
  bool rotate(uint8_t r) {
    if (!_ok || (r != 1 && r != 3)) return false;
    _rotation = r;
    _tft->setRotation(r);
    return true;
  }

  String info() const {
    char b[176];
    snprintf(b, sizeof b, "display %s: ILI9341 %dx%d LVGL, rotation %u, %u MHz, %lu frames (last %lu ms), chart %u closes",
             _ok ? "ok" : "FAILED", W, H, _rotation, (unsigned)(TFT_SPI_HZ / 1000000),
             (unsigned long)_frames, (unsigned long)_frameMs, (unsigned)_chartN);
    return String(b);
  }

private:
  SPIClass *_spi = nullptr;
  Adafruit_ILI9341 *_tft = nullptr;
  lv_display_t *_disp = nullptr;
  void *_buf[2] = {nullptr, nullptr};
  int _brightness=-1;
  bool _ok = false;
  uint8_t _rotation = TFT_ROTATION;
  uint16_t _chartN = 0;
  uint32_t _frames = 0, _frameMs = 0;

  static uint32_t tick() { return millis(); }
  // LVGL's flush: the whole frame, sent over SPI by the panel driver (synchronous, so it is done when this returns).
  static void flush(lv_display_t *d, const lv_area_t *a, uint8_t *px) {
    Display *self = static_cast<Display *>(lv_display_get_user_data(d));
    self->_tft->drawRGBBitmap(a->x1, a->y1, reinterpret_cast<uint16_t *>(px), lv_area_get_width(a), lv_area_get_height(a));
    lv_display_flush_ready(d);
  }
  void refresh() {
    lv_obj_invalidate(lv_screen_active());
    lv_refr_now(_disp);
  }
};
