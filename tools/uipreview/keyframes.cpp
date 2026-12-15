// MIT · Copyright (c) 2026 Nivesh Gajengi
// keyframes — render the pad's per-key animations as PNGs, from real desk records.
//
// Compiles the firmware's own ui.h (every pixel, LVGL through lvhost.h) and
// presentation.h (the wire-to-screen adapter) against the shim, with a
// controllable clock. The handful of
// record types the sketch handles itself in onPadMessage() (status, signal,
// signal_state, receipt, result, kill_sync) are mirrored below line for line,
// with a pointer to the sketch. tools/padsim/keys-capture.mjs drives it.
//
// NDJSON on stdin, one answer per line on stdout:
//   {"cmd":"record","record":{...}}           a record the desk sent the pad
//   {"cmd":"chart","chart":{...}}             GET /pad/chart, as net.h parses it
//   {"cmd":"clock","millis":N}                the pad's millis()
//   {"cmd":"anim","kind":"select","start":N,"tint":N,"value":V,"label":"..."}
//   {"cmd":"hold","kill":0..1,"agent":0..1}   live KILL / agent-key hold
//   {"cmd":"listening","on":true}             MIC held (the firmware's pad.listening)
//   {"cmd":"latch"} / {"cmd":"dismiss"}       latchKill() / a key dismissing the wallet card
//   {"cmd":"wake"}                            a key press that only clears ACTION NEEDED
//   {"cmd":"detail"} / {"cmd":"detail_close"} a knob click opening / closing the detail page
//   {"cmd":"review_done"}                     the clear-sign review was answered (leave it)
//   {"cmd":"render","out":"f.png","scale":2}  -> {"ok":true,"view":"home","hash":N}
#define SCREEN_CLOCK
#define ARDUINOJSON_ENABLE_ARDUINO_STREAM 0
#define ARDUINOJSON_ENABLE_ARDUINO_PRINT 0
#include "shim/Arduino.h"
#include "../../firmware/xorrpad/ui.h"
#include "lvhost.h"
#include "../../firmware/xorrpad/presentation.h"
#include "png.h"
#include "../../firmware/xorrpad/logic/journal.h"
#include "../../firmware/xorrpad/logic/accessibility.h"
#include <ctime>
#include "../../firmware/xorrpad/logic/knob.h"
#include <iostream>
#include <string>

// Inventory the labels in the rendered LVGL tree only when the rig takes a still.
static void labels(lv_obj_t *obj, JsonArray result) {
  if (lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN)) return;
  if (lv_obj_check_type(obj, &lv_label_class)) {
    const char *text = lv_label_get_text(obj);
    if (text && *text) result.add(std::string(text));
  }
  for (uint32_t i = 0; i < lv_obj_get_child_count(obj); ++i)
    labels(lv_obj_get_child(obj, i), result);
}
static xorr::KnobControl knob;
static PadState pad; static ChartState chart;

static xorr::KeyAnim animNamed(const char *n) {
  for (int i = 0; i <= 13; ++i) if (!strcmp(n, xorr::keyAnimName(xorr::KeyAnim(i)))) return xorr::KeyAnim(i);
  return xorr::KeyAnim::None;
}

// Mirrors firmware/xorrpad/xorrpad.ino onPadMessage() for the types it handles itself.
static void sketchMessage(JsonVariantConst d) {
  String type = d["type"] | "";
  if (type == "status") {
    pad.ok = true; pad.armed = !pad.killed && (d["armed"] | false); pad.autoAccept = !pad.killed && (d["autoAccept"] | false);
    selectMarket(pad, d["market"].as<String>()); pad.agent = d["agent"].as<String>(); pad.venue = d["venue"].as<String>();
    if (d["remembers"].is<bool>()) pad.remembers = d["remembers"];
  } else if (type == "signal") {
    if (pad.killed) return;
    pad.signalId = d["signalId"].as<String>(); pad.signalState = "awaiting";
    pad.signalDeadline = millis() + std::min((uint32_t)86400000, d["remainingMs"].as<uint32_t>());
    pad.pending = d["remainingMs"].as<uint32_t>() > 0; selectMarket(pad, d["market"].as<String>());
    pad.verdict = d["side"].as<String>() + " $" + String(d["sizeUsd"].as<float>()) + " " + d["why"].as<String>();
    pad.venue = d["venue"].as<String>(); pad.receiptUntil = 0;
  } else if (type == "signal_state") {
    if (d["signalId"].as<String>() == pad.signalId) { pad.signalState = d["state"].as<String>(); pad.pending = !pad.killed && pad.signalState == "awaiting"; }
  } else if (type == "receipt") {
    pad.pending = false; pad.receiptSignature = d["signature"].as<String>(); pad.receiptExplorer = d["explorer"].as<String>(); pad.receiptUntil = millis() + 15000;
  } else if (type == "result" && d["ok"] == true && d["summary"].is<const char *>()) {
    pad.lastKeyLabel = d["summary"].as<String>(); pad.lastKeyHeadline = d["headline"] | ""; pad.labelAt = millis(); pad.labelUntil = millis() + ui::answerHoldMs(pad, 3500);
    if (d["bot"].is<bool>()) { bool on = d["bot"]; pad.keyAnim.begin(xorr::KeyAnim::BotToggle, millis(), pad.keyAnim.tint, on ? 1 : 0); pad.animLabel = on ? "BOT ON" : "BOT OFF"; }
  } else if (type == "result" && d["ok"] == false) {
    pad.lastKeyLabel = d["error"].as<String>(); pad.lastKeyHeadline = d["headline"] | ""; pad.labelAt = millis(); pad.labelUntil = millis() + ui::answerHoldMs(pad, 5000);
  } else if (type == "kill_sync") {
    pad.killed = true; pad.pending = false; pad.armed = false; pad.signalId = "";
  } else if (type == "rearm_complete") {
    pad.killed = false;
  }
}

int main() {
  initCrc();
  lvhost::begin();
  std::string line;
  while (std::getline(std::cin, line)) {
    JsonDocument d, out;
    if (deserializeJson(d, line)) { std::cout << "{\"ok\":false,\"error\":\"bad json\"}" << std::endl; continue; }
    String cmd = d["cmd"] | "";
    out["ok"] = true;
    if (cmd == "clock") screenMillis = d["millis"] | 0u;
    else if (cmd == "record") { JsonVariantConst r = d["record"]; presentationMessage(r, pad, chart); sketchMessage(r); xorr::journalMessage(r, pad.journal, std::time(nullptr)); }
    else if (cmd == "journal") { pad.journal.visible = d["open"] == true; pad.journal.selected = 0; }
    else if (cmd == "ambient") {
      xorr::DisplayIdle idle;
      pad.ambient.visible = d["open"] == true && idle.ambientDue(millis(), presentationHome(pad));
      out["opened"] = pad.ambient.visible;
    }
    else if (cmd == "hardware_choice") pad.deskChoice=d["choice"] | 0;
    else if (cmd == "review") {
      pad.clearLocalFork=d["localFork"]==true;pad.ok=pad.pending=pad.clearSigning=pad.blindAllowed=true;pad.clearRows.clear();
      for(JsonVariantConst row:d["rows"].as<JsonArrayConst>())pad.clearRows.push_back(row.as<std::string>());
      pad.clearReviewed=d["reviewed"] == true;
      pad.holdProgress=pad.clearReviewed ? std::min(1.f,(d["heldMs"] | 0u)/3800.f) : 0.f;
      pad.clearPage=d["selected"] | 0;pad.fingerprint=d["fingerprint"] | "";
      pad.signalDeadline=millis()+(d["remainingMs"] | 0u);
    }
    // The review answered (the desk took the signature or refused it): the screen leaves the review.
    else if (cmd == "review_done") { pad.pending = pad.clearSigning = pad.clearReviewed = false; pad.clearRows.clear(); pad.holdProgress = 0; pad.fingerprint = ""; }
    else if (cmd == "chart") {
      JsonVariantConst c = d["chart"]; chart = ChartState();
      chart.ok = true; chart.symbol = c["symbol"] | ""; chart.error = c["error"] | ""; chart.price = c["price"] | 0.f;
      chart.hasChange = c["change24h"].is<float>(); chart.change24h = chart.hasChange ? c["change24h"].as<float>() : 0;
      chart.hi = c["hi"] | 0.f; chart.lo = c["lo"] | 0.f;
      for (JsonVariantConst v : c["closes"].as<JsonArrayConst>()) if (chart.n < sizeof(chart.closes) / sizeof(chart.closes[0])) chart.closes[chart.n++] = v.as<float>();
      if (chart.price > 0) pad.price = chart.price;
      pad.chainOk = chart.n > 0 || chart.price > 0;
    }
    else if (cmd == "anim") {
      pad.keyAnim.begin(animNamed(d["kind"] | ""), d["start"] | 0u, d["tint"] | 0, d["value"] | 0);
      pad.animLabel = d["label"] | "";
      if (pad.keyAnim.kind == xorr::KeyAnim::Knob) {
        if (!pad.keyAnim.value) knob.cycle();
        else if (d["setting"].is<double>()) knob.values[knob.mode] = d["setting"];
        else knob.turn(pad.keyAnim.value, millis());
        pad.knobMode = knob.name();
        pad.knobValue = knob.values[knob.mode];
        pad.labelUntil = millis() + 1800;
      }
    }
    else if (cmd == "hold") { pad.killHold = d["kill"] | 0.f; pad.agentHold = d["agent"] | 0.f; }
    else if (cmd == "listening") pad.listening = d["on"] | false;
    // The pad's own state changes, mirrored from the sketch: latchKill() and a
    // key press that only dismisses the wallet card (onKey), and the size the knob holds.
    else if (cmd == "latch") { pad.killed = true; pad.pending = false; pad.armed = pad.autoAccept = false; pad.signalId = ""; pad.listening = false; }
    else if (cmd == "dismiss_receipt") pad.receiptUntil = 0;
    else if (cmd == "dismiss") { pad.fund.visible = pad.portfolio.visible = pad.predict.positionsVisible = false; }
    // accessibility.h keyEvent(): a press while ACTION NEEDED (or a reply) is up only clears it.
    else if (cmd == "wake") { pad.errorCode = ""; pad.reply = ""; }
    else if (cmd == "chain") pad.chain = d["chain"] | "";
    // A knob click that opens (or closes) the detail page, as the sketch's loop() does.
    else if (cmd == "detail") {
      pad.detailText = ui::detailText(pad, millis());
      pad.detailVisible = pad.detailText.length() > 0;
      pad.detailAt = millis(); pad.detailPage = 0;
      out["opened"] = pad.detailVisible;
      if (pad.detailVisible) {
        const int nl = pad.detailText.indexOf("\n");
        const String body = nl > 0 ? pad.detailText.substring(nl + 1) : pad.detailText;
        const auto lines = xorr::detailLines(body.c_str(), ui::W - 32, [](const std::string &line) {
          return xp_text_width(&xp_inter_16, line.c_str(), 0);
        });
        out["pages"] = std::max(1, (int(lines.size()) + 5) / 6);
      }
    }
    else if (cmd == "detail_close") pad.detailVisible = false;
    else if (cmd == "render") {
      const String local = d["startup"] | "";
      if (local == "boot") ui::drawBoot(1);
      else if (local == "pairing" || local == "offline") {
        PadState disconnected;
        if (local == "pairing") { disconnected.pairCode = d["code"] | ""; disconnected.pairQr = d["qr"] | ""; }
        ui::drawFrame(disconnected, ChartState());
      } else ui::drawFrame(pad, chart);
      const uint16_t *px = lvhost::render(); uint32_t h = 2166136261u;
      for (int i = 0; i < ui::W * ui::H; ++i) { h ^= px[i]; h *= 16777619u; }
      // The mirror groups overlays under their host view. A still identifies the visible overlay.
      const bool detail = !pad.factory && pad.detailVisible && pad.detailText.length() && !(pad.pending && pad.ok);
      out["view"] = local.length() ? local.c_str() : detail ? "detail" : padMirrorView(pad, millis());
      out["hash"] = h;
      if (d["labels"] == true) labels(lv_screen_active(), out["labels"].to<JsonArray>());
      out["entries"] = pad.journal.entries.size(); out["positions"] = pad.positionCount;
      if (const auto *entry = pad.journal.current()) out["journalResult"] = entry->result.c_str();
      out["price"] = pad.price; out["chart"] = chart.n;
      out["spentUsd"] = pad.spentToday; out["limitUsd"] = pad.dayLimit;
      if (pad.errorCode.length()) out["error"] = pad.errorCode.c_str();
      out["anim"] = xorr::keyAnimName(pad.keyAnim.active(millis()) ? pad.keyAnim.kind : xorr::KeyAnim::None);
      const char *file = d["out"] | "";
      if (*file && !writePng(file, px, ui::W, ui::H, d["scale"] | 2)) { out["ok"] = false; out["error"] = "write failed"; }
    }
    else { out["ok"] = false; out["error"] = "unknown cmd"; }
    serializeJson(out, std::cout); std::cout << std::endl;
  }
}
