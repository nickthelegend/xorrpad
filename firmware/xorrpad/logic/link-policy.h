#pragma once
#include <cstddef>
#include <cstdint>
namespace xorr {
inline unsigned preferredTransport(uint32_t now, const uint32_t seen[4], const bool usable[4]) {
  for (unsigned i = 3; i > 0; --i)
    if (usable[i] && seen[i] && uint32_t(now - seen[i]) < 15000) return i;
  return 0;
}

// The USB cable, as the link sees it. On the S3's USB Serial/JTAG, bool(Serial) is HWCDC::isCDC_Connected(): it goes
// false whenever the SOF watchdog blinks ("known to flap even on a healthy link", HWCDC.cpp in core 3.3.10) and stays
// false until the host next clocks data. Dec 15 bench: each blink reset the verified USB session and drew "Desk offline"
// with the desk alive and answering. The cable counts as up while the host is seen OR bytes arrive, and only goes down
// after graceMs with neither.
struct UsbLiveness {
  static constexpr uint32_t graceMs = 3000;
  uint32_t at = 0;
  bool ever = false;
  void sample(uint32_t now, bool host, bool received) {
    if (host || received) { at = now; ever = true; }
  }
  bool up(uint32_t now) const { return ever && uint32_t(now - at) < graceMs; }
};

// Is the desk there? Only an authenticated frame from it says so, on any transport. The pad sends pad_view every
// second and the desk acks each one, so a live desk is heard at least once a second; offlineMs of silence means it is
// gone. A cable blink, a re-pair or a transport switch never shows "Desk offline" while frames keep arriving.
struct DeskLiveness {
  static constexpr uint32_t offlineMs = 8000;
  uint32_t at = 0;
  void frame(uint32_t now) { at = now ? now : 1; }
  bool online(uint32_t now) const { return at && uint32_t(now - at) < offlineMs; }
};

// How often the link says hello on a transport with no verified session. Fast while re-pairing, so a lost session
// (a desk restart, a reset after retries ran out) is back in about a second rather than five.
inline uint32_t helloInterval(bool established) { return established ? 5000 : 1000; }

// The radio while the USB link is verified (Dec 15 bench: the pad panicked every 4-7 minutes inside the Wi-Fi driver
// and lwIP's tiT task while Wi-Fi stayed associated beside a working USB link). Rule: once USB has carried a verified
// session for quietAfterMs, Wi-Fi goes off entirely (no backend poll, no telnet, no SNTP, no association). It comes
// back only after USB has had no verified session for resumeAfterMs, so a re-pair on the same cable never wakes it.
// usbOnly (XORR_LINK_USB builds) never starts Wi-Fi at all.
struct RadioPolicy {
  static constexpr uint32_t quietAfterMs = 2000, resumeAfterMs = 15000;
  bool usbOnly = false, quiet = false;
  uint32_t usbSince = 0, lostSince = 0;
  // Call every loop with whether USB is the active transport with a verified session. Returns whether Wi-Fi may run.
  bool tick(uint32_t now, bool usbVerified) {
    if (usbOnly) { quiet = true; return false; }
    if (usbVerified) {
      lostSince = 0;
      if (!usbSince) usbSince = now ? now : 1;
      if (uint32_t(now - usbSince) >= quietAfterMs) quiet = true;
    } else {
      usbSince = 0;
      if (quiet) {
        if (!lostSince) lostSince = now ? now : 1;
        if (uint32_t(now - lostSince) >= resumeAfterMs) { quiet = false; lostSince = 0; }
      }
    }
    return !quiet;
  }
  bool wifiAllowed() const { return !usbOnly && !quiet; }
};

// How long a verified session may go without an authenticated frame before the pad drops it and says hello again.
// USB and BLE: DeskLiveness::offlineMs, since the desk acks pad_view every second. Wi-Fi polls and backs off: 15 s.
inline uint32_t sessionStaleMs(bool wifi) { return wifi ? 15000 : DeskLiveness::offlineMs; }

// The desk no longer has the pad's session (Dec 16: after a desk restart the pad sat on a dead session for ~15 s). A
// desk that holds the session only sends sealed frames, so on a verified session either of these means it lost it:
//  - a plain frame: the v1 ping the desk sends when it opens the port, the plain "pairing required" result it answers
//    sealed frames with, or a new pair challenge;
//  - sealedFailures sealed frames in a row that do not open.
// Either counts only after quietMs without an authenticated frame, so a stray line on a live link cannot drop the
// session. The pad then drops it and says hello at once, and the desk re-pairs it in one round trip.
struct SessionWatch {
  static constexpr uint32_t quietMs = 1000;
  static constexpr uint8_t sealedFailures = 3;
  uint8_t unreadable = 0;
  void authenticated() { unreadable = 0; }
  // A frame this session cannot read (plain: not sealed at all). True: drop the session and say hello now.
  bool lost(bool plain, uint32_t now, uint32_t lastAuthenticated) {
    if (unreadable < 255) ++unreadable;
    const bool quiet = !lastAuthenticated || uint32_t(now - lastAuthenticated) >= quietMs;
    return quiet && (plain || unreadable >= sealedFailures);
  }
};

// Debug text on the USB stream (Dec 16). The desk reads its frames from that stream, so debug text goes there only
// while no desk reads it, or when the desk itself asked for it (its usbDebug setting); in XORR_LINK_USB builds only
// when asked. Even then it goes as whole "# " lines (debugLines), which the desk's reader skips: it parses only lines
// that start with "{".
inline bool debugOnUsb(bool usbOnlyBuild, bool deskOnUsb, bool deskAsked) {
  return deskAsked || (!usbOnlyBuild && !deskOnUsb);
}
// A desk reads the USB stream: the USB session is verified, or the host sent bytes within readingMs (the desk answers
// every hello and every sealed frame, so a desk on the cable is heard at least once a second).
inline bool deskReadsUsb(uint32_t now, uint32_t lastRx, bool usbVerified) {
  constexpr uint32_t readingMs = 15000;
  return usbVerified || (lastRx && uint32_t(now - lastRx) < readingMs);
}
// Cut debug text into wire lines: each non-empty line becomes "# " + text + "\n" (CR dropped, cut at 199 bytes), handed
// to emit(const char *, size_t) whole. Text without a final newline still ends its line.
template <class Emit> void debugLines(const char *s, size_t n, Emit emit) {
  constexpr size_t cap = 200;
  char line[cap];
  size_t k = 0;
  for (size_t i = 0; i <= n; ++i) {
    const char c = i < n ? s[i] : '\n';
    if (c == '\r') continue;
    if (c == '\n') {
      if (k) { line[k++] = '\n'; emit(static_cast<const char *>(line), k); }
      k = 0;
      continue;
    }
    if (!k) { line[0] = '#'; line[1] = ' '; k = 2; }
    if (k < cap - 1) line[k++] = c;
  }
}
}
