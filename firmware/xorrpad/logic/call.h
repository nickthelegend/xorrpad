// MIT · Copyright (c) 2026 Nivesh Gajengi
// The CALL page: a strategy call from the desk (desk/main/strategy-calls.mjs, read from CoinGecko) waits on the pad
// for one key, with a countdown. Nothing here trades: each key only asks the desk, which builds the perp ticket
// through its own gate; the ticket still needs YES / hold-to-sign like any other.
#pragma once
#include <cstdint>
#include <cstring>

namespace xorr {

/** The desk action a key sends while a CALL page is up, or nullptr when the key keeps its usual job
 *  (it then closes the page, like on every other desk page). Ids are the keymap's (agents.h KEYMAP). */
inline const char *callKeyAction(const char *id) {
  if (!id) return nullptr;
  if (!std::strcmp(id, "buy") || !std::strcmp(id, "yes") || !std::strcmp(id, "long")) return "desk:call_agree";
  if (!std::strcmp(id, "sell") || !std::strcmp(id, "short")) return "desk:call_fade";
  if (!std::strcmp(id, "no")) return "desk:call_skip";
  return nullptr;
}

/** The pad-local deadline for a call the desk says has `ttlSeconds` left (clamped to 0..10 min). */
inline uint32_t callDeadline(uint32_t now, long ttlSeconds) {
  if (ttlSeconds < 0) ttlSeconds = 0;
  if (ttlSeconds > 600) ttlSeconds = 600;
  return now + uint32_t(ttlSeconds) * 1000u;
}
/** Still answerable at `now` (wrap-safe, like every other pad deadline). */
inline bool callLive(uint32_t until, uint32_t now) { return int32_t(until - now) > 0; }
/** Whole seconds left, rounded up, for the countdown. */
inline int callSecondsLeft(uint32_t until, uint32_t now) {
  const int32_t left = int32_t(until - now);
  return left > 0 ? int((left + 999) / 1000) : 0;
}

}  // namespace xorr
