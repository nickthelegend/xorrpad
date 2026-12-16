#pragma once
#include <Arduino.h>
#include <functional>
#include "config.h"

// ─────────────────────────────────────────────────────────────────────────────
// One task owns every socket.
//
// Dec 15 bench: the pad panicked every 4-7 minutes in lwIP's tiT task (pbuf_free "p->ref > 0" freeing an acked TCP
// segment) and in the Wi-Fi driver (ppCalTxAMPDULength, LoadProhibited), with sockets opened from two tasks: the loop
// (desk Wi-Fi POST, telnet, the setup portal, legacy HTTP) and the price-alerts worker (HTTPS to Jupiter). Now the
// "net" task below makes every socket call, in order: jobs posted by the loop, then its service pass (telnet, the
// Wi-Fi portal, Wi-Fi on/off for the USB link). The loop only queues work and reads results, so it never blocks on
// the network except for the legacy v1 HTTP calls it has always waited on (run()).
//
// XORR_LINK_USB builds never start Wi-Fi, so there is no net task at all.
// ─────────────────────────────────────────────────────────────────────────────
class NetCall {
public:
  typedef std::function<void()> Fn;
  // Start the task. `service` runs on it between jobs, every ~20 ms.
  bool begin(Fn service) {
#if XORR_LINK_USB
    (void)service;
    return false;
#else
    if (_task) return true;
    _service = service;
    _jobs = xQueueCreate(8, sizeof(Job));
    _done = xSemaphoreCreateBinary();
    if (!_jobs || !_done) return false;
    // 16 KB: a TLS handshake (HTTPS backend, Jupiter price API) runs on this stack.
    if (xTaskCreatePinnedToCore(worker, "net", 16384, this, 1, &_task, tskNO_AFFINITY) != pdPASS) _task = nullptr;
    return _task != nullptr;
#endif
  }
  bool running() const { return _task != nullptr; }
  bool onTask() const { return _task && xTaskGetCurrentTaskHandle() == _task; }
  // Fire and forget: `fn` runs later on the net task. It must own what it captures (copies, never loop references).
  bool post(Fn fn) {
    if (!_task) return false;
    Job j{new Fn(std::move(fn)), false};
    if (xQueueSend(_jobs, &j, 0) != pdTRUE) { delete j.fn; return false; }
    return true;
  }
  // Run `fn` on the net task and wait until it has finished. Loop task only (one caller at a time).
  void run(Fn fn) {
    if (!_task || onTask()) { fn(); return; }
    Job j{&fn, true};
    xQueueSend(_jobs, &j, portMAX_DELAY);
    xSemaphoreTake(_done, portMAX_DELAY);
  }

private:
  struct Job { Fn *fn; bool wait; };
  QueueHandle_t _jobs = nullptr;
  SemaphoreHandle_t _done = nullptr;
  TaskHandle_t _task = nullptr;
  Fn _service;
  static void worker(void *arg) {
    auto *self = static_cast<NetCall *>(arg);
    Job j;
    for (;;) {
      if (xQueueReceive(self->_jobs, &j, pdMS_TO_TICKS(20)) == pdTRUE) {
        (*j.fn)();
        if (j.wait) xSemaphoreGive(self->_done);
        else delete j.fn;
      }
      if (self->_service) self->_service();
    }
  }
};
