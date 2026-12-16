#pragma once
// The USB stream the desk reads its frames from (Dec 16). Everything the pad writes to it goes through here:
//  - line(): one lock, whole lines only. A line is written only if the CDC TX ring has room for all of it, so the S3
//    CDC never cuts one: not its FIFO-replacement path while bool(Serial) blinks false (that drops the OLDEST queued
//    bytes, the middle of an earlier frame), and not a short write when the host stops reading. A line that does not
//    fit is dropped whole. Sealed frames are retried by the session, and hellos repeat every second.
//  - debug(): debug text, only while no desk reads the stream or when the desk asked for it (logic/link-policy.h
//    debugOnUsb), and only as whole "# " lines the desk's reader skips.
// ESP-IDF's own error logs write straight into the USB Serial/JTAG FIFO (secondary console in the core's sdkconfig),
// past this lock and in the middle of whatever frame is going out: they are off whenever a desk reads the stream.
#include <Arduino.h>
#include <esp_log.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <cstdarg>
#include <cstring>
#include "config.h"
#include "logic/link-policy.h"

namespace usbwire {
struct State {
  SemaphoreHandle_t lock = nullptr;
  volatile bool deskOnUsb = XORR_LINK_USB != 0, deskAsked = false;
};
inline State &state() {
  static State s;
  return s;
}
// ESP-IDF logs: the sdkconfig level (errors) while no desk reads USB, none while one does, none in release builds.
inline void idfLogs(bool on) {
  esp_log_level_set("*", (!XORR_RELEASE && on) ? (esp_log_level_t)CONFIG_LOG_DEFAULT_LEVEL : ESP_LOG_NONE);
}
// setup(), right after Serial.begin() and before any other task can write.
inline void begin() {
  State &s = state();
  if (!s.lock) s.lock = xSemaphoreCreateMutex();
  Serial.setDebugOutput(false);   // no ROM printf bytes into the CDC ring
  idfLogs(!s.deskOnUsb);
}
// Whole line or nothing (see above). Any task.
inline bool line(const uint8_t *p, size_t n) {
  if (!n) return true;
  State &s = state();
  if (s.lock && xSemaphoreTake(s.lock, pdMS_TO_TICKS(50)) != pdTRUE) return false;
  const bool ok = Serial.availableForWrite() >= (int)n && Serial.write(p, n) == n;
  if (s.lock) xSemaphoreGive(s.lock);
  return ok;
}
inline bool line(const String &text) { return line((const uint8_t *)text.c_str(), text.length()); }

// Loop: whether a desk reads the USB stream now, and whether it asked for debug text there.
inline void desk(bool onUsb, bool asked) {
  State &s = state();
  const bool reads = XORR_LINK_USB || onUsb;
  s.deskAsked = asked;
  if (reads == s.deskOnUsb) return;
  s.deskOnUsb = reads;
  idfLogs(!reads);
}
inline bool debugAllowed() {
  const State &s = state();
  return xorr::debugOnUsb(XORR_LINK_USB, s.deskOnUsb, s.deskAsked);
}
// Debug text, as whole "# " lines, or nowhere. Any task.
inline void debug(const char *text, size_t n) {
  if (!debugAllowed()) return;
  xorr::debugLines(text, n, [](const char *l, size_t k) { line((const uint8_t *)l, k); });
}
inline void debug(const char *text) { debug(text, strlen(text)); }
inline void debugf(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
inline void debugf(const char *fmt, ...) {
  if (!debugAllowed()) return;
  char b[256];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(b, sizeof b, fmt, ap);
  va_end(ap);
  debug(b);
}
}  // namespace usbwire
