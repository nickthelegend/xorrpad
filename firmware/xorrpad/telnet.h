#pragma once
#include <Arduino.h>
#include "config.h"
#include "usbwire.h"
#if !XORR_RELEASE && !XORR_LINK_USB
#define XORR_TELNET 1
#include <WiFi.h>
#else
#define XORR_TELNET 0
#endif

// A tiny telnet server: mirror every log line to a connected client, and accept
// one-line commands back. Lets you watch the pad and drive it over WiFi with
// plain `telnet <ip>` — no USB cable, which the S3's flaky CDC makes precious.
//
// Sockets live on the net task only (netcall.h): the loop writes log lines into a small ring and runs the commands the
// net task read; service() (net task) accepts, reads and writes. It closes the client and the server whenever Wi-Fi is
// down or off (the USB link turns Wi-Fi off while it is verified), and reopens them when Wi-Fi is back.
class Telnet {
public:
  bool usbDebug=false;
  bool (*debugAllowed)() = nullptr;
  typedef void (*CmdHandler)(const String &line);

  // Loop task: ask for the server on `port`. The net task opens it once Wi-Fi is up.
  void begin(uint16_t port) {
#if XORR_TELNET
    _port = port;
    if (!_cmds) _cmds = xQueueCreate(4, sizeof(Line));
    _wanted = true;
#else
    (void)port;
#endif
  }
  void onCommand(CmdHandler cb) {
#if XORR_TELNET
    _cb = cb;
#else
    (void)cb;
#endif
  }

  // Loop task: run the commands the net task read.
  void poll() {
#if XORR_TELNET
    Line l;
    while (_cmds && xQueueReceive(_cmds, &l, 0) == pdTRUE)
      if (_cb) _cb(String(l.s));
#endif
  }

  // Net task only: accept, read lines into the command queue, send the log ring.
  void service(bool wifi) {
#if XORR_TELNET
    if (!_wanted || !wifi) { close(); return; }
    if (!_server) _server = new WiFiServer(_port); // heap so the port comes from NVS
    if (!_listening) { _server->begin(); _server->setNoDelay(true); _listening = true; }
    if (_server->hasClient()) {
      WiFiClient nc = _server->accept();   // (was available(); renamed in core 3.x)
      if (_client && _client.connected()) {
        nc.println("busy — a client is already attached");
        nc.stop();
      } else {
        _client = nc;
        _client.setNoDelay(true);
        _client.print("\r\norchestrator-pad · type 'help'\r\n");
      }
    }
    const bool up = _client && _client.connected();
    if (up != _attached) { portENTER_CRITICAL(&_mux); _head = _tail = 0; _attached = up; portEXIT_CRITICAL(&_mux); }
    if (!up) return;
    while (_client.available()) {
      char ch = _client.read();
      if (ch == '\r') continue;
      if (ch == '\n') {
        String line = _line;
        _line = "";
        line.trim();
        if (line.length() && _cmds) { Line l; strlcpy(l.s, line.c_str(), sizeof l.s); xQueueSend(_cmds, &l, 0); }
      } else if (_line.length() < 220) {
        _line += ch;
      }
    }
    char out[256];
    for (size_t n; (n = take(out, sizeof out)) > 0;) _client.write((const uint8_t *)out, n);
#else
    (void)wifi;
#endif
  }

  void logf(const char *fmt, ...) {
    if(XORR_RELEASE && (!usbDebug || !debugAllowed || !debugAllowed()))return;
    char buf[256];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof(buf), fmt, ap);
    va_end(ap);
    // USB: whole "# " lines, and only while no desk reads frames there or the desk asked for them (usbwire.h).
    usbwire::debug(buf);
#if XORR_TELNET
    put(buf, strlen(buf));
#endif
  }
  void println(const String &s) {
    if(XORR_RELEASE && (!usbDebug || !debugAllowed || !debugAllowed()))return;
    usbwire::debug(s.c_str(), s.length());
#if XORR_TELNET
    put(s.c_str(), s.length());
    put("\r\n", 2);
#endif
  }

private:
#if XORR_TELNET
  struct Line { char s[224]; };
  WiFiServer *_server = nullptr;
  WiFiClient _client;
  String _line;
  CmdHandler _cb = nullptr;
  QueueHandle_t _cmds = nullptr;
  uint16_t _port = TELNET_PORT;
  volatile bool _wanted = false, _attached = false;
  bool _listening = false;
  // The log ring between the loop (put) and the net task (take). Bytes are dropped when a client reads too slowly.
  portMUX_TYPE _mux = portMUX_INITIALIZER_UNLOCKED;
  char _ring[2048];
  size_t _head = 0, _tail = 0;
  void put(const char *s, size_t n) {
    if (!_attached) return;
    portENTER_CRITICAL(&_mux);
    for (size_t i = 0; i < n; i++) {
      size_t next = (_head + 1) % sizeof _ring;
      if (next == _tail) break;
      _ring[_head] = s[i]; _head = next;
    }
    portEXIT_CRITICAL(&_mux);
  }
  size_t take(char *out, size_t cap) {
    size_t n = 0;
    portENTER_CRITICAL(&_mux);
    while (n < cap && _tail != _head) { out[n++] = _ring[_tail]; _tail = (_tail + 1) % sizeof _ring; }
    portEXIT_CRITICAL(&_mux);
    return n;
  }
  void close() {
    if (_client) _client.stop();
    if (_server && _listening) _server->end();
    _listening = false;
    _line = "";
    portENTER_CRITICAL(&_mux); _head = _tail = 0; _attached = false; portEXIT_CRITICAL(&_mux);
  }
#endif
};
