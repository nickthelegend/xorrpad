// ─────────────────────────────────────────────────────────────────────────────
// xorr-pad — an ESP32-S3 trading surface for the xorr-pad backend.
//
// A pad on the desk for taking real trades on Base. Every key here is a real
// control on the backend, and the backend is the only thing that decides: this
// firmware holds no opinion about what is armed, what is in hand, or what a
// trade is worth. It presses keys, shows what came back, and speaks.
//
// NOTHING ON THIS PAD CAN MOVE MONEY ON ITS OWN. BUY and SELL raise a decision;
// only ✓ can execute it, only while the backend says it is armed, and the same
// gate answers whether the key was pressed here or on screen.
//
// Boot flow:
//   1. No WiFi saved (or the reset key held at power-on) → raise the
//      "xorr-pad-setup" captive portal: pick a network, enter the backend URL
//      and pad token, save.
//   2. Join, remember it in flash, start the telnet debug console.
//   3. Poll GET /pad and say "connected" through the amp.
//   4. Run: agent and market keys take the baton and bring a market in hand;
//      BUY/SELL raise a decision; ✓ executes it; hold MIC to speak an order.
//
// Config & wiring: config.h.  Key map: agents.h.  Backend: xorr-pad/desktop.
// ─────────────────────────────────────────────────────────────────────────────

#include "config.h"
#include "settings.h"
#include "clear-sign.h"
#include "price-alerts.h"
#include "abilities.h"
#include "agents.h"
#include "keymap.h"
#include "link.h"
#include "matrix.h"
#include "factory.h"
#include "audio.h"
#include "telnet.h"
#include "logic/release.h"
#include <esp_log.h>
#include "net.h"
#include "provision.h"
#include "display.h"
#include "presentation.h"
#include "accessibility.h"
#include "logic/status-led.h"
#include "ota.h"
#include "logic/kill-switch.h"
#include "logic/decision-confirm.h"
#include "logic/keys.h"
#include "profiles.h"
#include "knob.h"
#include "health.h"
#include "tilt-guard.h"
#include "journal.h"
#include "netcall.h"
#include "logic/desk-answer.h"
#include "logic/link-policy.h"
// The secure ready/config path runs HTTP + TLS client, ChaCha decrypt and every settings handler on the
// loop task; the default 8 KB stack overflows there on hardware (panic reset right after pairing).
SET_LOOP_TASK_STACK_SIZE(16 * 1024);

Factory factory;
xorr::FactoryReset factoryReset;
Display    screen;            // the display pod
ChartState chartNow;
uint32_t   nextChart   = 0;
bool       screenDirty = true;
uint32_t   screenHoldUntil = 0;       // the test card stays up until then

Matrix     matrix;
Audio      audio;
Telnet     telnet;
Net        net;
Provision  provision;
Settings   settings;
PadLink    padlink;
Health health;
Ota ota;
Accessibility accessibility;
bool amountSpoken=false;
uint32_t rebootAt=0;
Profiles profiles;
Knob knob;
xorr::KnobControl knobControl;
// The one task that makes socket calls (netcall.h), and the radio while the USB link is verified (logic/link-policy.h).
NetCall netcall;
xorr::RadioPolicy radio;
volatile bool wifiWanted = !XORR_LINK_USB;   // loop writes, net task reads

void onTelnetCommand(const String &line);
// Debug console "press <key> [ms]": the desk presses a key through the same onKey path as the matrix (pages, chimes,
// key effects), then releases it after ms. Never YES, never a call's agree/fade: money moves only by the owner's hand.
struct RemotePress { uint8_t r=0,c=0; uint32_t releaseAt=0; bool down=false; } remotePress;
// Debug console "rearm": holds only the kill switch's re-arm timer (never onKey, never the flatten plan's YES),
// and only inside the 15 s window the desk opened with /pad/rearm. Re-arming moves no money.
uint32_t remoteRearmUntil=0;
uint32_t lastActionChime=0;
void actionChime(xorr::Chime kind){ if(uint32_t(millis()-lastActionChime)<250)return; lastActionChime=millis(); audio.chime(kind); }
xorr::UsbDebugGate usbDebugGate;
bool telnetStarted=false, keymapShown=false;
PadLink::Transport recTransport=PadLink::NONE;
bool recStreaming=false;
uint32_t recEpoch=0;
xorr::VoicePlayback playback;
xorr::VoiceGate voiceGate;

int16_t   *recBuf = nullptr;
const size_t REC_CAP = (size_t)AUDIO_SAMPLE_RATE * REC_SECONDS_MAX;
size_t     recLen = 0;
bool       recording = false;
uint32_t   recAutoStopAt = 0;          // 0 = manual (hold); else a ms deadline

// The backend's state, refreshed by the poll. The pad renders this and nothing
// of its own — if the two ever disagree, the backend is right.
PadState   pad;
xorr::KillSwitch killSwitch;
PadLink::Transport rearmTransport = PadLink::NONE;
ClearSigning clearSigning;
xorr::DecisionConfirm decisionConfirm;
xorr::FlattenConfirm flattenConfirm;
Abilities abilities;
PriceAlerts priceAlerts;
TiltGuard tiltGuard;
TradeJournal tradeJournal;

// Every key's animation and label start here (logic/keys.h, drawn by ui.h).
uint16_t   keyTintNow = 0;
void keyFx(xorr::KeyAnim anim, uint16_t tint, const String &label, int value = 0) {
  pad.keyAnim.begin(anim, millis(), tint, value); pad.animLabel = label;
  screenHoldUntil = 0; screenDirty = true;
}
// Agent keys: tap = select + evaluate (sent on release), hold = start/stop the bot.
xorr::KeyGesture agentGesture;
uint8_t gestureR = 0, gestureC = 0;

bool persistKill(bool killed) {
  Preferences p;
  if (!p.begin("xorrsafety", false)) return false;
  bool ok = p.putUChar("killed", killed ? 1 : 0) == 1;
  p.end();
  return ok;
}
void showKillState() {
  pad.killed = padlink.killed = killSwitch.killed;
  pad.rearmRequested = killSwitch.requested;
  pad.rearmProgress = killSwitch.progress(millis());
  if (killSwitch.killed) { pad.armed = pad.autoAccept = false;if(!pad.clearSigning || !pad.flatten.review(std::string(pad.signalId.c_str())))pad.pending=false; }
}
void latchKill() {
  killSwitch.kill();decisionConfirm.reset();
  clearSigning.reset(pad);pad.flatten=xorr::Flatten();flattenConfirm.offer(padlink.connectionEpoch());
  persistKill(true); // Local disarm precedes every network operation.
  padlink.stopInputs();
  recording = recStreaming = false;
  pad.listening=false;
  recLen = 0;
  pad.signalId = "";
  pad.receiptUntil = pad.keymapUntil = 0;
  showKillState();
  rgbLedWrite(STATUS_LED, 100, 0, 0);
  agentGesture.cancel(); pad.agentHold = pad.killHold = 0;
  keyFx(xorr::KeyAnim::KillDone, 0, "KILLED");
  JsonDocument d; d["type"] = padlink.secureReady() ? "kill" : "key";
  d["action"] = "kill"; d["edge"] = "down"; d["id"] = padlink.eventId();
  padlink.send(d);
  audio.chime(xorr::Chime::Kill);
}
uint32_t   nextPoll = 0;
uint8_t    keyR = 0, keyG = 20, keyB = 0;   // colour of the last key that owned the light


inline void led(uint8_t r, uint8_t g, uint8_t b) {
  if(killSwitch.killed)rgbLedWrite(STATUS_LED,(millis()/180)%2?100:15,0,0);
  else rgbLedWrite(STATUS_LED,r,g,b);
}

// One language, ordered by urgency. KILL always wins.
void ledFromState() {
  uint32_t now=millis();
  if(!killSwitch.killed && !pad.tiltBlocked && !pad.liqGuard.fresh(now) && pad.alertsOnly && (int32_t)(pad.alertUntil-now)>0){led(0,100,40);return;}
  // The light pulses while the pad is asking: a decision ("Take this trade?"), a strategy call, Alert hit, or a
  // spoken trade waiting on Confirm. It pulses with sound muted too.
  const bool asking=pad.ok && (pad.pending || (padDeskAvailable(pad,now) && (pad.deskPage=="call" || pad.deskPage=="alert" ||
    (pad.deskPage=="market_tools" && xorr::deskCommandIndex(pad.deskActions,pad.deskActionCount,{"confirm"})>=0))));
  auto color=xorr::soundStatusLed(now,pad.tiltBlocked,killSwitch.killed,pad.errorCode.length(),
    asking,(int32_t)(pad.receiptUntil-now)>0,-1,pad.liqGuard.fresh(now));
  led(color.r,color.g,color.b);
}

// Messages are applied on loop(), including BLE callbacks queued by link.h.
bool usbDebugAllowed() {
  return usbDebugGate.check(padlink.secureReady(), padlink.active() == PadLink::USB,
                            padlink.connectionEpoch());
}
#ifdef XORR_BENCH
void benchLog(const char *fmt, ...) {
  char b[240]; va_list ap; va_start(ap, fmt); vsnprintf(b, sizeof b, fmt, ap); va_end(ap);
  telnet.logf("%s", b);
}
#endif
// Net task only (netcall.h): the setup portal, telnet, and Wi-Fi itself, which goes off while USB is verified.
void netService() {
  static bool radioOn = true;
  const bool want = wifiWanted;
  if (want != radioOn) {
    radioOn = want;
    if (!want) {
      telnet.service(false);                     // close the client and the server first
      if (esp_sntp_enabled()) esp_sntp_stop();
      provision.stop();                          // portal closed, disconnected, radio off
    } else provision.resume();                   // rejoin without blocking
  }
  if (!radioOn) return;
  provision.poll();
  telnet.service(WiFi.isConnected());
}

// The Autopilot notice (logic/desk-answer.h): a trade the desk made by itself, for 6 s. Never over a decision.
void showAutoNotice(const String &id, const String &state, const String &side, const String &market, const String &usd,
                    const String &venue, const String &source, const String &reason) {
  static String shownId, shownState;
  if (id == shownId && state == shownState) return;
  xorr::AutoNotice n;
  if (!xorr::autoNotice(id.c_str(), state.c_str(), side.c_str(), market.c_str(), usd.c_str(), venue.c_str(),
                        source.c_str(), reason.c_str(), n)) return;
  const bool done = state == "executed" || state == "filled";
  if (!done && !n.failed) return;   // accepted / auto_accepted: wait for how it ended
  shownId = id; shownState = state;
  pad.noticeId = id; pad.noticeTitle = n.title.c_str(); pad.noticeDetail = n.detail.c_str();
  pad.noticeUp = n.up; pad.noticeFailed = n.failed; pad.noticeUntil = millis() + 6000;
  accessibility.idle.wake(millis()); screenHoldUntil = 0; screenDirty = true;
  audio.chime(n.failed ? xorr::Chime::Error : xorr::Chime::Fill);   // obeys mute, quiet hours and volume 0
}
// A trade id the desk said it took by itself (auto_accepted comes before the automatic flag is set on the decision).
bool autoTrade(const String &id, bool add) {
  static String ids[4]; static uint8_t next = 0;
  for (auto &k : ids) if (k == id) return true;
  if (add && id.length()) { ids[next] = id; next = (next + 1) % 4; return true; }
  return false;
}

void onPadMessage(JsonVariantConst d) {
  if (factory.active || factoryReset.active) return;
  tradeJournal.message(d,padlink.secureReady(),pad);
  tiltGuard.message(d,padlink.secureReady(),pad);
  JsonDocument alertResponse;
  if(priceAlerts.message(d,padlink.secureReady(),alertResponse)){padlink.send(alertResponse);return;}
  JsonDocument abilityResponse;
  bool abilityIdle=health.displayUp && !padlink.blePairing && !accessibility.idle.blank(millis()) && !killSwitch.killed && !ota.busy && !pad.pending && !recording && !clearSigning.active && !pad.errorCode.length() && !pad.pairCode.length();
  if(abilities.message(d,padlink.connectionEpoch(),padlink.secureReady(),abilityIdle,pad,abilityResponse)){padlink.send(abilityResponse);screenDirty=true;screenHoldUntil=0;return;}
  if(abilities.reviewing() && d["type"]!="kill_sync")return;
  if(d["type"]=="pulse")abilities.priceAt=millis();
  bool flattenReview=killSwitch.killed && !killSwitch.requested && pad.flatten.state=="executing" && !pad.flatten.legId.empty();
  bool signingBlocked=ota.busy || (killSwitch.killed && (!flattenReview || (d["type"]=="session_status" && !pad.flatten.review(d["signalId"] | "")) || d["type"]=="session_policy"));
  if(clearSigning.message(d,padlink.connectionEpoch(),padlink.secureReady(),signingBlocked,pad)) {
    screenDirty=true;screenHoldUntil=0;return;
  }
  String debugType = d["type"] | "";
  if(debugType=="flatten" && (!padlink.secureReady() || !killSwitch.killed))return;
  if (debugType == "config" || debugType == "ready") {
    usbDebugGate.configure(d["usbDebug"] | false, padlink.secureReady(),
                           padlink.active() == PadLink::USB, padlink.connectionEpoch());
    telnet.usbDebug = usbDebugAllowed();
  }
  if (debugType == "debug") {
    if (usbDebugAllowed()) onTelnetCommand(d["command"] | "");
    return;
  }
  std::string priorGuard=pad.liqGuard.id;bool hadGuard=pad.liqGuard.fresh(millis());
  if(debugType=="hardware" && !padlink.secureReady())return;
  if(debugType=="hardware" && (d["page"]=="alert" || d["page"]=="call") && pad.deskAlertId!=(d["id"] | "")){
    accessibility.idle.wake(millis());screenHoldUntil=0;audio.chime(xorr::Chime::Error);
  } else if(debugType=="hardware" && (d["page"] | "")[0]) actionChime(xorr::Chime::Select);   // a desk page opened
  if(debugType=="reply"){ String h=d["headline"] | ""; actionChime(h=="Sent"?xorr::Chime::Fill:(h=="Not sent"||h=="Refused")?xorr::Chime::Error:xorr::Chime::Select); }
  if(debugType=="result" && d["ok"]==false) actionChime(xorr::Chime::Refuse);
  if(debugType=="portfolio" || debugType=="fund") actionChime(xorr::Chime::Ledger);
  if(debugType=="signal") telnet.logf("  ◂ decision %s %s $%s · awaiting YES/NO\n",(const char*)(d["side"] | ""),(const char*)(d["symbol"] | d["market"] | ""),String(d["sizeUsd"] | 0.0f,2).c_str());
  if(debugType=="hardware" || debugType=="reply" || debugType=="result")
    telnet.logf("  ◂ %s %s %s\n",debugType.c_str(),(const char*)(d["page"] | ""),(const char*)(d["headline"] | ""));
  // The decision on screen changed state: accepted/signed, refused/expired, failed.
  if(debugType=="signal_state" && pad.signalId.length() && pad.signalId==(const char*)(d["signalId"] | "")){
    String st=d["state"] | "";
    if(st=="accepted" || st=="signed")actionChime(xorr::Chime::Accept);
    else if(st=="refused" || st=="expired")actionChime(xorr::Chime::Refuse);
    else if(st=="failed")actionChime(xorr::Chime::Error);
  }
  // FLATTEN ALL: a new plan to answer (the renewals keep the same id and stay quiet), then executing, complete, failed.
  if(debugType=="flatten" && killSwitch.killed){
    std::string fid=d["id"] | "",st=d["state"] | "";
    if(fid!=pad.flatten.id){ if(st=="awaiting")actionChime(xorr::Chime::Error); }
    else if(st!=pad.flatten.state){
      if(st=="executing")actionChime(xorr::Chime::Accept);
      else if(st=="complete")actionChime(xorr::Chime::Fill);
      else if(st=="failed")actionChime(xorr::Chime::Error);
    }
    telnet.logf("  ◂ flatten %s %s\n",st.c_str(),(const char*)(d["message"] | ""));
  }
  if (debugType == "result" && pad.keyAnim.kind == xorr::KeyAnim::Refuse && !(d["headline"] | "")[0])
    telnet.println("Refused by desk: missing headline");
  presentationMessage(d,pad,chartNow);
  if(d["type"]=="flatten") {
    flattenConfirm.offer(padlink.connectionEpoch());pad.holdProgress=0;pad.ok=true;
    if(pad.flatten.review(pad.flatten.legId))tiltGuard.accept(pad.flatten.legId);
    accessibility.idle.wake(millis());screenHoldUntil=0;
  }
  if(d["type"]=="liq_guard" && pad.liqGuard.fresh(millis())) {
    accessibility.idle.wake(millis());screenHoldUntil=0;
    if(!hadGuard || priorGuard!=pad.liqGuard.id)audio.chime(xorr::Chime::LiqAlarm);
  }
  String type=d["type"] | "";
  if((type=="fund" && pad.fund.visible) || (type=="portfolio" && pad.portfolio.visible) || (type=="outcome_positions" && pad.predict.positionsVisible)) {
    accessibility.idle.wake(millis());screenHoldUntil=0;
  }
  if(type=="scan" && pad.scan.fresh(millis())){accessibility.idle.wake(millis());screenHoldUntil=0;}
  if(type=="signal")amountSpoken=false;
  if(type=="config" || type=="ready") {
    if(padlink.secureReady() && !d["sounds"].isNull() && !audio.configure(d["sounds"])) {pad.errorCode="SOUND_SETTINGS";pad.errorFix="Retry desk sound settings";}
    if(padlink.secureReady() && !accessibility.patch(d)) {
      pad.errorCode="UI_SETTINGS";pad.errorFix="Retry desk display settings";
    }
    pad.highContrast=accessibility.highContrast();
    accessibility.labels(pad);
  }
  if(type.startsWith("ota_")) {
    if(!padlink.secureReady()) return;
    bool ok=ota.message(d);
    pad.updating=ota.busy || (ok && type=="ota_end");pad.otaProgress=ota.progress;
    JsonDocument result;result["type"]="ota_result";result["id"]=d["id"];result["ok"]=ok;result["error"]=ota.error;result["channel"]=ota.selectedChannel();padlink.send(result);
    if(!ok){pad.errorCode="OTA_REFUSED";pad.errorFix=ota.error;}
    else if(type=="ota_end")rebootAt=millis()+1500;
    screenHoldUntil=0;screenDirty=true;return;
  }
  if(type=="error")audio.chime(xorr::Chime::Error);
  if(type=="crash_saved") health.crashSaved(d);
  else if (type == "kill_sync") { latchKill(); }
  else if (type == "profiles" || type == "profile_map" || type == "profile_select") {
    bool ok=false;
    if(padlink.secureReady()) {
      if(type=="profiles")ok=profiles.metadata(d);
      else if(type=="profile_map")ok=profiles.map(d,pad.pending || recording);
      else if(d["profile"].is<int>() && d["layer"].is<int>())
        ok=profiles.select(d["profile"],d["layer"],pad.pending || recording);
    }
    JsonDocument ack;ack["type"]="profile_state";ack["ok"]=ok;
    ack["profile"]=profiles.active();ack["layer"]=profiles.layer();padlink.send(ack);
  }
  else if (type == "rearm_request" && padlink.secureReady()) {
    clearSigning.reset(pad);flattenConfirm.offer(padlink.connectionEpoch());
    killSwitch.request(true, millis()); rearmTransport=padlink.active(); showKillState();
  } else if (type == "rearm_complete") {
    uint32_t now=millis();
    bool online=padlink.secureReady() && !padlink.blePairing && rearmTransport==padlink.active();
    if(killSwitch.canComplete(now,online))killSwitch.complete(now,online,persistKill(false));
    if(!killSwitch.killed)pad.flatten=xorr::Flatten();
    showKillState();
  } else if(type=="keymap") {
#ifdef XORR_FORCE_LEGACY
    return;  // bench build keeps the built-in key layout
#endif
    uint32_t previousRevision=keymapRevision;
    bool ok=applyKeymap(d);
    JsonDocument ack;ack["type"]="keymap_state";ack["revision"]=d["revision"];ack["ok"]=ok;padlink.send(ack);
    if(ok && (!keymapShown || previousRevision!=keymapRevision)){
      int i=0;for(int r=0;r<4;r++)for(int c=0;c<4;c++)if(liveKeys[r][c].role!=ROLE_NONE)pad.keyLabels[i++]=accessibility.key(r,c).label;
      pad.keymapUntil=millis()+4000;keymapShown=true;
    }
  } else if(type=="status") {
    pad.ok=true;pad.armed=!killSwitch.killed && (d["armed"] | false);pad.autoAccept=!killSwitch.killed && (d["autoAccept"] | false);
    selectMarket(pad, d["market"].as<String>());pad.agent=d["agent"].as<String>();pad.venue=d["venue"].as<String>();pad.link=padlink.name();
    if(d["remembers"].is<bool>())pad.remembers=d["remembers"];
  } else if(type=="signal") {
    if(killSwitch.killed)return;
    if(padlink.secureReady() && !decisionConfirm.offer(d,padlink.connectionEpoch())) {
      pad.pending=false;pad.errorCode="QUOTE_REQUIRED";pad.errorFix="Refresh the executable quote";return;
    }
    pad.holdRequired=decisionConfirm.needsHold();
    // "Take this trade?" — a new decision lights the screen and plays the alert earcon (mute, quiet hours and
    // volume 0 silence it; the LED still pulses). A re-sent one (the desk repeats it after a re-pair) does not.
    const bool fresh=!pad.pending || pad.signalId!=d["signalId"].as<String>();
    const uint32_t remaining=min((uint32_t)86400000,d["remainingMs"].as<uint32_t>());
    pad.signalId=d["signalId"].as<String>();pad.signalState="awaiting";
    pad.signalDeadline=millis()+remaining;
    if(fresh || remaining>pad.signalMs)pad.signalMs=remaining;
    pad.pending=remaining>0;selectMarket(pad, d["market"].as<String>());
    pad.verdict=d["side"].as<String>()+" $"+String(d["sizeUsd"].as<float>(),2)+" "+d["why"].as<String>();
    pad.venue=d["venue"].as<String>();pad.receiptUntil=0;
    if(fresh && pad.pending){accessibility.idle.wake(millis());screenHoldUntil=0;pad.noticeUntil=0;audio.chime(xorr::Chime::Error);}
  } else if(type=="signal_state") {
    if(d["signalId"].as<String>()==pad.signalId){pad.signalState=d["state"].as<String>();pad.pending=!killSwitch.killed && pad.signalState=="awaiting";}
    // A trade the desk took by itself (auto-accept: a rule, a bot, the Autopilot): the small notice, from the journal
    // row the desk sent just before (journal_decision), never from anything the pad made up.
    const String id=d["signalId"] | "",state=d["state"] | "";
    if(autoTrade(id,d["autoAccept"]==true || state=="auto_accepted") && !killSwitch.killed)
      if(const auto *row=pad.journal.find(std::string(id.c_str())))
        showAutoNotice(id,state,row->action.c_str(),row->market.c_str(),row->size.c_str(),row->venue.c_str(),"",d["reason"] | "");
  } else if(type=="auto_trade") {
    // The desk's own report of an automatic trade (when it sends one): {signalId, state, side, symbol, sizeUsd, venue,
    // source, reason}. Same notice, with the source it names.
    if(!killSwitch.killed) {
      String usd=d["sizeUsd"].is<float>()?String(d["sizeUsd"].as<float>(),2):String(d["sizeUsd"] | "");
      showAutoNotice(d["signalId"] | "",d["state"] | "",d["side"] | "",String(d["symbol"].is<const char*>()?d["symbol"].as<const char*>():(d["market"] | "")),
                     usd,d["venue"] | "",d["source"] | "",d["reason"] | "");
    }
  } else if(type=="receipt") {
    // An automatic trade's notice already played the fill earcon for this receipt.
    if(!(pad.noticeId.length() && pad.noticeId==(d["signalId"] | "") && (int32_t)(pad.noticeUntil-millis())>0))audio.chime(xorr::Chime::Fill);
    pad.pending=false;pad.receiptSignature=d["signature"].as<String>();pad.receiptExplorer=d["explorer"].as<String>();pad.receiptUntil=millis()+15000;
  } else if(type=="result" && d["ok"]==true && d["summary"].is<const char*>()) {
    pad.lastKeyLabel=d["summary"].as<String>();pad.lastKeyHeadline=d["headline"] | "";pad.labelAt=millis();pad.labelUntil=millis()+ui::answerHoldMs(pad,3500);
    if(d["bot"].is<bool>())keyFx(xorr::KeyAnim::BotToggle,keyTintNow,d["bot"].as<bool>()?"BOT ON":"BOT OFF",d["bot"].as<bool>()?1:0);
  } else if(type=="result" && d["ok"]==false) {
    pad.lastKeyLabel=d["error"].as<String>();pad.lastKeyHeadline=d["headline"] | "";pad.labelAt=millis();pad.labelUntil=millis()+ui::answerHoldMs(pad,5000);
    if(pad.predict.enabled) {pad.errorCode="PREDICT_REQUEST";pad.errorFix=pad.lastKeyLabel;}
  } else if (type == "tts") {
    if (!d["stream"].is<const char*>() || !d["seq"].is<uint32_t>() ||
        !d["end"].is<bool>() || !d["sampleRate"].is<int>()) {playback.reset();return;}
    bool opus=d["codec"]=="opus";
    String codec=d["codec"] | "pcm";
    std::vector<uint8_t> bytes;
    if (!secure::decode(d[opus?"data":"pcm"] | "",bytes,opus?256:512)) {
      playback.reset();return;
    }
    int16_t pcm[xorr::voiceFrame];
    int n=playback.decode(d["stream"].as<std::string>(),d["seq"],codec.c_str(),
        d["sampleRate"],bytes.data(),bytes.size(),d["end"],padlink.active()==PadLink::BLE,pcm);
    if(n>0) audio.writeSpk(pcm,n);
  }

  screenDirty=true;
}

bool sendLinkedKey(const String &action) {
  if(action=="yes" && !tiltGuard.allows(pad) && !presentationLiqVisible(pad)) {screenDirty=true;audio.chime(xorr::Chime::Refuse);return true;}
  if(clearSigning.active && (action=="yes" || action=="no"))return true;
  if((action=="yes" || action=="no") && presentationLiqVisible(pad)) {
    if(!padlink.secureReady())return true;
    JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["edge"]="down";
    d["action"]=xorr::liqKey(action=="yes");d["guardId"]=pad.liqGuard.id;padlink.send(d);
    pad.liqGuard.active=false;screenDirty=true;return true;
  }
  if((action=="yes" || action=="no") && !pad.pending && pad.predict.enabled) {
    if(!presentationPredictVisible(pad) || !pad.predict.fresh(millis()) || !padlink.secureReady())return true;
    JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["edge"]="down";
    d["action"]=xorr::predictKey(true,false,action=="yes");
    d["market"]=pad.predict.markets[pad.predict.selected].market;padlink.send(d);return true;
  }
  // ✓ / ✗ with no decision and no desk page on screen still reach the desk (logic/desk-answer.h): a trade it holds
  // for a spoken yes takes them, and otherwise it answers that nothing is pending. A decision on screen keeps the
  // trusted path below (signalId, compare code, hold).
  if(xorr::answersHeldTrade(action.c_str(),pad.pending,pad.deskPage.length() && padDeskAvailable(pad,millis())) &&
     padlink.secureReady() && !padlink.blePairing && !killSwitch.killed && !clearSigning.active) {
    JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["action"]=action;d["edge"]="down";padlink.send(d);
    if(action=="yes"){keyFx(xorr::KeyAnim::Confirm,0,"YES");audio.chime(xorr::Chime::Accept);}
    return true;
  }
  if(action=="yes" && !presentationConfirmationVisible(pad))return true;
  if (action == "yes" && padlink.blePairing)
    return true;
  if(killSwitch.killed && action!="kill")return true;
  if(!padlink.ready())return false;
  JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["action"]=action;d["edge"]="down";
  if(action=="yes" && padlink.secureReady())return true; // trusted tap/hold is emitted from loop()
  if(action=="yes" || action=="no") {
    if(!pad.pending || (int32_t)(pad.signalDeadline-millis())<=0)return true;
    d["signalId"]=pad.signalId;
    if(action=="no")tradeJournal.result(pad,"refused","Refused on pad");
  }
  padlink.send(d);return true;
}

// ── recording ────────────────────────────────────────────────────────────────
void stopAndSend();
void startRecording(uint32_t autoStopMs = 0) {
  if (!recBuf || recording || killSwitch.killed ||
      (!padlink.ready() && !padlink.legacy))
    return;
  // No "select an agent first" gate: the backend always has one holding the
  // baton, so a spoken order is never homeless. Refusing here would invent a
  // rule the backend does not have.
  recEpoch=padlink.connectionEpoch();
  recTransport = padlink.active();
  recStreaming = padlink.ready();
  if (!padlink.newVoice()) {
    pad.lastKeyLabel="Voice codec unavailable";pad.labelAt=millis();pad.lastKeyHeadline="";pad.labelUntil=millis()+ui::answerHoldMs(pad,4000);
    audio.chime(xorr::Chime::Error);return;
  }
  voiceGate.reset();
  for(auto &bar:pad.waveform) bar=0;
  recLen = 0;
  recording = true;
  pad.listening = true;
  if(!audio.micStart()) telnet.logf("  mic task unavailable: direct reads\n");
  screenHoldUntil=0;screenDirty=true;
  recAutoStopAt = autoStopMs ? millis() + autoStopMs : 0;
  ledFromState();
  audio.chimeNow(xorr::Chime::MicOpen);
  keyFx(xorr::KeyAnim::MicOpen, 0, "MIC OPEN");
  telnet.logf("  ● recording…\n");
}

// Everything the capture task has buffered goes to the desk: at most `blocks` blocks of 16 ms per call, so a long
// stall never floods the 32-message send queue (the rest waits in the ring for the next pass).
void pumpMic(int blocks) {
  for (int k = 0; k < blocks && recording && recBuf; ++k) {
    int16_t block[256];
    size_t n = audio.readMic(block, 256);
    if(recStreaming && (!padlink.ready() || padlink.active()!=recTransport || padlink.connectionEpoch()!=recEpoch)) {
      recording=pad.listening=false;audio.micStop();pad.lastKeyHeadline="";pad.lastKeyLabel="Voice link lost";
      pad.labelAt=millis();pad.lastKeyHeadline="";pad.labelUntil=millis()+ui::answerHoldMs(pad,4000);screenDirty=true;playback.reset();return;
    }
    if (!n) return;
    int level=voiceGate.process(block,n);
    for(int i=0;i<31;++i) pad.waveform[i]=pad.waveform[i+1];
    pad.waveform[31]=level;
    if(recStreaming && !padlink.voice(block,n,false)) {
      recording=pad.listening=false;audio.micStop();pad.lastKeyHeadline="";pad.lastKeyLabel="Voice congested: retry";
      pad.labelAt=millis();pad.lastKeyHeadline="";pad.labelUntil=millis()+ui::answerHoldMs(pad,4000);screenDirty=true;audio.chime(xorr::Chime::Error);return;
    }
    for (size_t i = 0; i < n && recLen < REC_CAP; i++) recBuf[recLen++] = block[i];
    if (recLen >= REC_CAP) { telnet.logf("  (max length)\n"); stopAndSend(); return; }
  }
}

void stopAndSend() {
  if (!recording)
    return;
  // Released: send what is still buffered (the last words) before closing the stream.
  static bool draining = false;
  if (!draining) { draining = true; pumpMic(24); draining = false; if (!recording) return; }
  audio.micStop();
  telnet.logf("  mic: %.2fs captured, %.2fs dropped, %.2fs sent\n", audio.micCaptured / 16000.0f,
              audio.micDropped / 16000.0f, recLen / 16000.0f);
  recording = false;
  pad.listening = false;screenDirty=true;
  ledFromState();
  audio.chimeNow(xorr::Chime::MicClose);
  keyFx(xorr::KeyAnim::MicClose, 0, "SENT TO AGENT");
  float secs = (float)recLen / AUDIO_SAMPLE_RATE;
  if (recStreaming) {
    if (padlink.active()==recTransport && !padlink.voice(nullptr,0,true)) {
      pad.lastKeyLabel="Voice congested: retry";pad.labelAt=millis();pad.lastKeyHeadline="";pad.labelUntil=millis()+ui::answerHoldMs(pad,4000);
      audio.chime(xorr::Chime::Error);
    }
    nextPoll = 0;
    return;
  }
  if (recLen < AUDIO_SAMPLE_RATE / 4) { // < 0.25 s
    telnet.logf("  … too short (%.2fs), ignored\n", secs);
    return;
  }
  telnet.logf("  … captured %.1fs, sending\n", secs);
  String heard, said, action, voiceOff;
  bool ok = net.talk(recBuf, recLen, audio, heard, said, action, voiceOff);
  if (ok || voiceOff.length()) {
    pad.reply = ok ? said.substring(0, 2000) : String("Type your question on the desk.");
    pad.replyHeadline = ok ? String() : String("Microphone unavailable");
    pad.voiceOff = voiceOff;
    pad.replyAt = millis();
    screenDirty = true;
  }
  if (ok) {
    telnet.logf("  heard : %s\n  action: %s\n  said  : %s\n", heard.c_str(),
                action.c_str(), said.c_str());
    // A spoken order leaves a decision waiting on a ✓ — the poll will pick it
    // up and the light will start breathing amber on its own.
    nextPoll = 0;
  } else {
    telnet.logf("  ✗ voice request failed (backend at %s?)\n",
                settings.backendUrl);
    audio.chime(xorr::Chime::Error);
  }
}

// ── keys ─────────────────────────────────────────────────────────────────────
// Send one key id and report what came back. A refusal is not a failure: the
// backend says "disarmed" or "not in the allowlist" and the pad says it too,
// out loud, rather than blinking something the operator has to interpret.
void sendKey(const KeyBind &kb, const char *action = nullptr) {
  if(killSwitch.killed)return;
  const char *id = action ? action : kb.id;
  const xorr::KeyClass cls = xorr::keyClass(kb.id);
  if(kb.role==ROLE_CONFIRM && !tiltGuard.allows(pad) && !presentationLiqVisible(pad)){audio.chime(xorr::Chime::Refuse);keyFx(xorr::KeyAnim::Refuse,0,"TILT GUARD");return;}
  keyR = kb.r; keyG = kb.g; keyB = kb.b; keyTintNow = xorr::agentTint(kb.id);
  pad.lastKeyHeadline="";pad.lastKeyLabel=action?String(kb.label)+" HOLD":String(kb.label);pad.labelAt=millis();pad.labelUntil=millis()+1800;screenDirty=true;
  // ✓ animates and chimes where the trusted confirmation is actually emitted (loop()).
  if(cls!=xorr::KeyClass::Confirm)keyFx(action?xorr::KeyAnim::BotToggle:xorr::keyAnimFor(cls),keyTintNow,action?String(kb.label)+" BOT":String(kb.label),-1);
  if(sendLinkedKey(id)){if(kb.role!=ROLE_CONFIRM)audio.chime(xorr::keyChime(cls));return;}
  if(!padlink.legacy){pad.lastKeyLabel="offline: nothing will execute";pad.labelAt=millis();pad.lastKeyHeadline="";pad.labelUntil=millis()+ui::answerHoldMs(pad,4000);return;}
  if((kb.role==ROLE_CONFIRM || kb.role==ROLE_REFUSE) && pad.signalId.length()){
    pad.lastKeyLabel="Signal link offline";pad.labelAt=millis();pad.lastKeyHeadline="";pad.labelUntil=millis()+ui::answerHoldMs(pad,4000);return;
  }
  if(kb.role==ROLE_CONFIRM && !tiltGuard.accept(std::string(padlink.eventId().c_str())))return;
  String err;
  if (net.key(id, err)) {
    telnet.logf("  ▸ %s\n", kb.label);
    audio.chime(xorr::keyChime(cls));
  } else {
    telnet.logf("  ✗ %s refused: %s\n", kb.label, err.c_str());
    audio.chime(xorr::Chime::Error);
    if (err.length()) net.speak(err, audio);
  }
  nextPoll = 0;                       // reflect the new state immediately
}

xorr::PortfolioKey portfolioKey;
uint16_t dismissedKeys=0;
void walletKeyAction(xorr::PortfolioKey::Action action) {
  if(action==xorr::PortfolioKey::None)return;
  audio.chime(xorr::Chime::Ledger);keyFx(xorr::KeyAnim::Portfolio,0,action==xorr::PortfolioKey::Fund?"FUND":"PORTFOLIO");
  if(!sendLinkedKey(action==xorr::PortfolioKey::Fund?"fund":"portfolio")) {
    pad.lastKeyLabel="Connect XOR Desktop to view your wallet";pad.labelAt=millis();pad.lastKeyHeadline="";pad.labelUntil=millis()+ui::answerHoldMs(pad,4000);
  }
  screenDirty=true;
}
bool deskChord=false;
uint32_t deskRefreshAt=0;
// Knob stand-ins (the Dec 16 pad's knob is broken): NEXT / PREV MKT turn it and ✓ clicks it on a desk page.
int keyTurn=0;
bool keyClick=false;
void deskRequest(const char *action) {
  JsonDocument d;d["type"]="key";d["edge"]="down";d["id"]=padlink.eventId();d["action"]=action;
  if(!strcmp(action,"desk:autopilot")){d["refresh"]=pad.deskPage=="autopilot";deskRefreshAt=millis();}

  d["ticket"]=pad.deskTicketId;
  if(pad.deskVenue.length())d["venue"]=pad.deskVenue;
  d["symbol"]=pad.deskMarket;d["side"]=pad.deskSide=="short"?"short":"long";
  if(!strcmp(action,"desk:ticket_action"))d["command"]=pad.deskActions[pad.deskChoice];
  if(!strcmp(action,"desk:perp"))d["operation"]=pad.deskOperation;
  if(!strcmp(action,"desk:perp")){d["size"]=pad.deskSize;d["leverage"]=pad.deskLeverage;d["side"]=pad.deskSide=="short"?"short":"long";}
  if(!strcmp(action,"desk:outcome"))d["side"]=pad.deskChoice==0?"yes":"no";
  if(pad.deskPage=="alert")d["alert"]=pad.deskAlertId;
  if(!strcmp(action,"desk:set")){d["per"]=pad.deskPer;d["day"]=pad.deskDay;d["minutes"]=pad.deskMinutes;d["keepExpiry"]=pad.deskExpiry.length()>0;}
  padlink.send(d);
}
void onKey(uint8_t r, uint8_t c, bool pressed) {
  if (factory.active) { factory.key(r,c,pressed); return; }
  if (factoryReset.active) return;
  bool consumed=accessibility.keyEvent(r,c,pressed,pad);
  screen.brightness(accessibility.brightness(millis()));
  screenDirty=true;screenHoldUntil=0;
  // Every press sounds, even one that only closes a card or label; a key's own sound replaces this one.
  if(pressed)actionChime(xorr::Chime::Select);
  if(consumed)return;
  const KeyBind &kb=accessibility.key(r,c);
  const uint16_t bit=uint16_t(1)<<(r*4+c);
  if(!pressed && (dismissedKeys&bit)){dismissedKeys&=~bit;return;}
  if(pressed && kb.role!=ROLE_KILL && padDeskAvailable(pad,millis()) && padlink.secureReady()) {
    // With a desk page or the detail sheet up, the market keys move the highlighted pill (a knob turn).
    if((pad.deskPage.length() || pad.detailVisible) && pad.deskPage!="call" && kb.id && (!strcmp(kb.id,"market") || !strcmp(kb.id,"market:prev"))) {
      keyTurn+=strcmp(kb.id,"market")?-1:1;dismissedKeys|=bit;return;
    }
    if(const char *action=xorr::deskShortcut(kb.id,knob.down(),recording)) {
      if(!strcmp(action,"desk:perp")){pad.deskOperation="open";pad.deskSide="long";pad.deskVenue="";pad.deskSize=10;pad.deskLeverage=5;
        // PERPS opens the market in hand when Jupiter Perps lists it (BTC, ETH), else SOL.
        pad.deskMarket=(pad.market=="cbBTC"||pad.market=="BTC")?"BTC":(pad.market=="ETH"||pad.market.startsWith("ETH@"))?"ETH":"SOL";}
      deskChord=true;dismissedKeys|=bit;actionChime(xorr::Chime::Select);deskRequest(action);return;
    }
    // A strategy call (logic/call.h): BUY / YES agree, SELL fades, NO skips. The desk answers with the perp ticket
    // (which still needs YES / hold-to-sign) or closes the page; any other key closes it as on every desk page.
    if(pad.deskPage=="call") if(const char *action=xorr::callKeyAction(kb.id)) {
      audio.chime(xorr::keyChime(xorr::keyClass(kb.id)));dismissedKeys|=bit;deskRequest(action);return;
    }
    // ✓ / ✗ answer a confirm or notification page (logic/desk-answer.h): voice confirm's Confirm / Cancel, a
    // prediction order's Review, Alert hit's Buy $5 / Dismiss, the perp ticket's Review, a fill's position tools.
    // A page's own command is sent with desk:ticket_action exactly as a knob click on that pill would send it.
    // The perp ticket's pills (size, leverage, Long, Short, Review, Detail, Tools) all act on a click, so ✓ clicks the
    // highlighted one: NEXT / PREV MKT to Short then ✓ picks Short; on Review ✓ sends it exactly as before.
    if(kb.role==ROLE_CONFIRM && pad.deskPage=="perp") {
      audio.chime(xorr::Chime::Accept);keyClick=true;dismissedKeys|=bit;return;
    }
    if(kb.role==ROLE_CONFIRM || kb.role==ROLE_REFUSE) {
      const auto answer=xorr::deskAnswer(pad.deskPage,pad.deskActions,pad.deskActionCount,kb.role==ROLE_CONFIRM?"yes":"no",pad.deskTicketId.length()>0);
      if(answer.kind!=xorr::DeskAnswer::Close) {
        if(answer.kind==xorr::DeskAnswer::Command)pad.deskChoice=answer.command;
        audio.chime(kb.role==ROLE_CONFIRM?xorr::Chime::Accept:xorr::Chime::Refuse);
        keyFx(kb.role==ROLE_CONFIRM?xorr::KeyAnim::Confirm:xorr::KeyAnim::Refuse,0,kb.role==ROLE_CONFIRM?"YES":"NO");
        dismissedKeys|=bit;deskRequest(answer.action);return;
      }
      // No YES answer of its own: ✓ clicks the highlighted pill, as the knob would (✗ still closes the page).
      if(kb.role==ROLE_CONFIRM && (pad.deskPage.length() || pad.detailVisible) && pad.deskPage!="call") {
        audio.chime(xorr::Chime::Accept);keyClick=true;dismissedKeys|=bit;return;
      }
    }
    if(pad.deskPage.length()) {pad.deskPage="";dismissedKeys|=bit;return;}
  }
  if (pressed && receiptVisible(pad, millis())) {
    pad.receiptUntil = 0;
    if (kb.role != ROLE_KILL) { dismissedKeys |= bit; return; }
  }
  // The Autopilot notice: the first key only closes it (KILL keeps its job), as on a receipt.
  if (pressed && ui::noticeVisible(pad, millis())) {
    pad.noticeUntil = 0;
    if (kb.role != ROLE_KILL) { dismissedKeys |= bit; return; }
  }
  if(pressed && kb.role==ROLE_KILL)pad.deskPage="";
  if(pressed && padScanVisible(pad,millis()) && pad.scan.dismiss(millis())){if(kb.role!=ROLE_KILL){dismissedKeys|=bit;return;}}
  if(pressed && pad.journal.visible){pad.journal.visible=false;if(kb.role!=ROLE_KILL){dismissedKeys|=bit;return;}}
  if(pressed && pad.detailVisible){pad.detailVisible=false;if(kb.role!=ROLE_KILL){dismissedKeys|=bit;return;}}
  if (pressed && kb.role != ROLE_KILL && refusalVisible(pad, millis())) {
    pad.keyAnim.clear(); pad.labelUntil = 0; dismissedKeys |= bit; return;
  }
  if(pressed && kb.role==ROLE_CONFIRM && pad.pending && !tiltGuard.allows(pad))tradeJournal.result(pad,"blocked",pad.tiltReason.c_str());
  bool walletVisible=presentationWalletVisible(pad);
  bool portfolio=kb.id && String(kb.id)=="portfolio";
  if(pressed && walletVisible) {
    bool wasFund=pad.fund.visible;
    if(pad.predict.positionsVisible && padlink.secureReady()) {
      JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["action"]="predict:close";d["edge"]="down";padlink.send(d);
    }
    pad.fund.visible=false;pad.portfolio.visible=false;pad.predict.positionsVisible=false;
    portfolioKey.cancel();
    // KILL retains its safety action; other keys only dismiss the wallet card.
    if(kb.role!=ROLE_KILL) {
      if(portfolio && !wasFund)portfolioKey.press(millis(),true);
      else dismissedKeys|=bit;
      return;
    }
  }
  if(pressed && !portfolio)portfolioKey.cancel();
  if(abilities.reviewing() && kb.role!=ROLE_KILL){
    if(kb.role==ROLE_CONFIRM || kb.role==ROLE_REFUSE)abilities.key(kb.role==ROLE_CONFIRM,pressed,pad);
    return;
  }
  if(clearSigning.active && (kb.role==ROLE_CONFIRM || kb.role==ROLE_REFUSE)){
    bool safe=padlink.secureReady() && !padlink.blePairing && (!killSwitch.killed || (!killSwitch.requested && pad.flatten.review(std::string(pad.signalId.c_str())))) && !ota.busy && health.displayUp && millis()>=screenHoldUntil;
    if(kb.role==ROLE_CONFIRM)clearSigning.key(pressed,padlink.connectionEpoch(),safe && tiltGuard.allows(pad) && presentationConfirmationVisible(pad));
    else if(pressed){JsonDocument result;if(clearSigning.answer(false,padlink.connectionEpoch(),safe,pad,result)){tradeJournal.response(result,pad);padlink.send(result);audio.chime(xorr::Chime::Refuse);}}
    return;
  }
  if (pressed)   // diagnostic: raw position + current mapping, for remapping
    telnet.logf("  [KEY] row=%u col=%u  = %s\n", r, c, kb.label ? kb.label : "unbound");

  if(kb.role==ROLE_KILL) {
    killSwitch.killKey(pressed,millis());
    if(pressed && !killSwitch.killed){audio.chime(xorr::Chime::KillHold);agentGesture.cancel();}
    return;
  }
  if(killSwitch.killed && !killSwitch.requested && !clearSigning.active) {
    bool visible=pad.flatten.live(millis()) && padlink.secureReady() && !padlink.blePairing && !ota.busy && millis()>=screenHoldUntil;
    if(kb.role==ROLE_CONFIRM)flattenConfirm.key(pressed,visible,padlink.connectionEpoch(),millis());
    if(kb.role==ROLE_REFUSE && pressed && pad.flatten.visible() && padlink.secureReady()) {
      JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["edge"]="down";d["action"]="flatten:no";d["planId"]=pad.flatten.id;d["fingerprint"]=pad.flatten.fingerprint;padlink.send(d);
      pad.flatten.state="refused";pad.flatten.message="Latch remains on";flattenConfirm.offer(padlink.connectionEpoch());audio.chime(xorr::Chime::Refuse);keyFx(xorr::KeyAnim::Refuse,0,"LATCH STAYS");
    }
    return;
  }
  if(kb.role==ROLE_CONFIRM) {
    killSwitch.confirmKey(pressed,millis(),padlink.secureReady() && !padlink.blePairing);
    if(killSwitch.killed)return;
    decisionConfirm.key(pressed,tiltGuard.allows(pad) && presentationConfirmationVisible(pad) && !pad.clearSigning && padlink.secureReady() &&
      !padlink.blePairing && millis()>=screenHoldUntil,millis());
    if(pressed && pad.pending && padlink.secureReady() && !padlink.blePairing && accessibility.speakAmounts() && !amountSpoken) {
      amountSpoken=true;JsonDocument d;d["type"]="speak_amount";d["signalId"]=pad.signalId;padlink.send(d);
    }
  }
  if(killSwitch.killed)return;
  if(kb.role==ROLE_REFUSE && pressed)decisionConfirm.reset();
  if(portfolio) {
    if(pressed && pad.tiltBlocked){pad.pending=false;decisionConfirm.reset();}
    if(pressed)portfolioKey.press(millis());
    else walletKeyAction(portfolioKey.release(millis()));
    return;
  }
  if(pressed && kb.id) {
    String action=kb.id;
    if(action=="profile:next") {profiles.next(pad.pending || recording);return;}
    if(action=="layer:next") {profiles.nextLayer(pad.pending || recording);return;}
    if(action=="voice") {profiles.voice=!profiles.voice;return;}
  }
  switch (kb.role) {
    case ROLE_MIC:
      if (pressed) startRecording(); else stopAndSend();
      return;

    case ROLE_AGENT: case ROLE_MARKET: case ROLE_ACTION:
    case ROLE_CONFIRM: case ROLE_REFUSE:
      if (xorr::agentAction(kb.id)) {
        if (pressed) { agentGesture.press(millis()); gestureR = r; gestureC = c; keyTintNow = xorr::agentTint(kb.id); pad.keyAnim.tint = keyTintNow; }
        else if (r == gestureR && c == gestureC && agentGesture.release() == xorr::KeyGesture::Tap) sendKey(kb);
        return;
      }
      if (pressed) sendKey(kb);
      return;

    default:
      if (pressed) telnet.logf("  %s (unbound)\n", matrix.name[r][c]);
  }
}

// ── telnet commands ──────────────────────────────────────────────────────────
void onTelnetCommand(const String &line) {
  if (XORR_RELEASE && !usbDebugAllowed()) return;
  String cmd = line; cmd.toLowerCase();
  if (cmd == "help") {
    telnet.println("help · status · pad · map · ip · heap · key <id> · say <t> · talk · url <u> · token <t> · screen · testcard · rot <1|3> · reset-wifi · reboot");
  } else if (cmd == "screen") {
    telnet.println(screen.info());
    telnet.logf("pad %s · market %s · chart %s %s\n", pad.ok ? "ok" : "no backend", pad.market.c_str(),
                chartNow.ok ? chartNow.symbol.c_str() : "none", chartNow.error.c_str());
  } else if (cmd == "testcard") {
    screen.testCard();
    screenHoldUntil = millis() + 15000;
    telnet.println("test card up for 15 s");
  } else if (cmd.startsWith("rot ")) {
    int r = line.substring(4).toInt();
    if (screen.rotate(r)) {
      screen.testCard();
      screenHoldUntil = millis() + 8000;
      telnet.logf("display rotation %d — test card up for 8 s (set TFT_ROTATION in config.h to keep it)\n", r);
    } else {
      telnet.println("rot 1 or rot 3 — the pod holds the panel landscape");
    }
  } else if (cmd == "status") {
    telnet.logf("wifi %s  ip %s  rssi %ddBm  heap %u  psram %u\n",
                WiFi.isConnected() ? "up" : "down", WiFi.localIP().toString().c_str(),
                WiFi.RSSI(), ESP.getFreeHeap(), ESP.getFreePsram());
    telnet.logf("backend %s  (%s, token %s)\n",
                settings.backendUrl, settings.secure() ? "https" : "http",
                settings.padToken[0] ? "set" : "none");
    telnet.logf("pad: %s · %s in hand · agent %s · %s%s\n",
                pad.ok ? (pad.armed ? "ARMED" : "STOPPED") : "no backend",
                pad.market.c_str(), pad.agent.c_str(),
                pad.pending ? "a decision is waiting on a ✓" : "nothing in hand",
                pad.remembers ? "" : " · MEMORY WIPED");
  } else if (cmd == "map") {
    for (uint8_t r = 0; r < MATRIX_ROWS; r++) {
      char line[128] = "";
      for (uint8_t c = 0; c < MATRIX_COLS; c++) {
        const KeyBind &k = keyAt(r, c);
        const char *nm = k.label ? k.label : "-";
        strncat(line, nm, sizeof(line) - strlen(line) - 4);
        strncat(line, " | ", sizeof(line) - strlen(line) - 1);
      }
      telnet.logf("  r%u: %s\n", r, line);
    }
  } else if (cmd == "ip") {
    telnet.println(WiFi.localIP().toString());
  } else if (cmd == "heap") {
    telnet.logf("heap %u  psram %u\n", ESP.getFreeHeap(), ESP.getFreePsram());
  } else if (cmd == "pad") {
    PadState st;
    if (!net.pad(st)) { telnet.println("backend did not answer"); }
    else telnet.logf("armed=%d pending=%d chain=%d remembers=%d agent=%s market=%s price=%.4f spent=%.2f/%.2f\n",
                     st.armed, st.pending, st.chainOk, st.remembers,
                     st.agent.c_str(), st.market.c_str(), st.price, st.spentToday, st.dayLimit);
  } else if (cmd.startsWith("chime ")) {
    String w=line.substring(6); w.trim(); bool found=false; xorr::Chime kind=xorr::Chime::Accept;
#define EARCON(k, name, a, b, c, d, peak) if(!found && w==#name){kind=xorr::Chime::k;found=true;}
#include "logic/earcons-table.h"
#undef EARCON
    if(!found){telnet.logf("  ✗ chime %s: unknown (accept refuse fill alert kill select buy sell ledger scan …)\n",w.c_str());return;}
    telnet.logf("  ♪ chime %s · speaker %s · volume %d · mute %d · audible now %d\n",w.c_str(),audio.speakerUp?"up":"DOWN",
      audio.volume,audio.sounds.mute,audio.sounds.allowed(kind,audio.utcMinute()));
    audio.chime(kind);
  } else if (cmd == "rearm") {
    bool online=padlink.secureReady() && !padlink.blePairing && rearmTransport==padlink.active();
    if(!killSwitch.killed){telnet.logf("  ✗ rearm: the pad is not killed\n");return;}
    if(!killSwitch.window(millis(),online)){audio.chime(xorr::Chime::Refuse);
      telnet.logf("  ✗ rearm: no re-arm request open (POST /pad/rearm first, then rearm within 15 s)\n");return;}
    killSwitch.confirmKey(true,millis(),online); remoteRearmUntil=millis()+1100;
    telnet.logf("  ▸ rearm: holding the re-arm timer 1100 ms\n");
  } else if (cmd.startsWith("press ")) {
    String rest=line.substring(6); rest.trim();
    int sp=rest.indexOf(' '); String id=sp<0?rest:rest.substring(0,sp);
    uint32_t ms=sp<0?120:(uint32_t)constrain(rest.substring(sp+1).toInt(),40,3000);
    int fr=-1,fc=-1;
    for(int r=0;r<4 && fr<0;r++)for(int c=0;c<4;c++){const KeyBind &k=accessibility.key(r,c);if(k.id && id==k.id){fr=r;fc=c;break;}}
    if(fr<0){telnet.logf("  ✗ press %s: no such key on this map\n",id.c_str());return;}
    const KeyBind &kb=accessibility.key(fr,fc);
    const char *call=pad.deskPage=="call"?xorr::callKeyAction(kb.id):nullptr;
    if(kb.role==ROLE_CONFIRM){audio.chime(xorr::Chime::Refuse);telnet.logf("  ✗ press %s refused: remote presses never send YES (owner's hand)\n",id.c_str());return;}
    if(call && strcmp(call,"desk:call_skip")){audio.chime(xorr::Chime::Refuse);telnet.logf("  ✗ press %s refused: a call's agree/fade trades; owner's hand\n",id.c_str());return;}
    if(remotePress.down){telnet.logf("  ✗ press %s: previous press still held\n",id.c_str());return;}
    if(killSwitch.killed && kb.role!=ROLE_KILL && kb.role!=ROLE_REFUSE){audio.chime(xorr::Chime::Refuse);
      telnet.logf("  ✗ press %s: pad is KILLED, keys locked until re-arm (only YES/NO on the flatten page and KILL work)\n",id.c_str());return;}
    // A toast, the Autopilot notice or a scan card would eat this press (the first key only closes them): clear
    // them first, so a remote press always lands on the page underneath, and say so.
    if(receiptVisible(pad,millis()) || ui::noticeVisible(pad,millis()) || padScanVisible(pad,millis()) || refusalVisible(pad,millis()) || pad.detailVisible){
      telnet.logf("  ▸ press %s: cleared %s%s%s%s%s first\n",id.c_str(),receiptVisible(pad,millis())?"toast ":"",ui::noticeVisible(pad,millis())?"notice ":"",
        padScanVisible(pad,millis())?"scan ":"",refusalVisible(pad,millis())?"refusal-label ":"",pad.detailVisible?"detail":"");
      pad.receiptUntil=0;pad.noticeUntil=0;pad.scan.dismiss(millis());pad.keyAnim.clear();pad.labelUntil=0;pad.detailVisible=false;
    }
    lastActionChime=0;actionChime(xorr::Chime::Select);
    telnet.logf("  ▸ press %s [%d,%d] %u ms · before view=%s page=%s\n",id.c_str(),fr,fc,ms,padMirrorView(pad,millis()),pad.deskPage.c_str());
    onKey(fr,fc,true); remotePress.r=fr; remotePress.c=fc; remotePress.releaseAt=millis()+ms; remotePress.down=true;
  } else if (cmd.startsWith("key ")) {
    String id = line.substring(4); id.trim();
    if(id=="kill") { latchKill(); return; }
    if(killSwitch.killed) { telnet.println("Kill latch active"); return; }
    String control=id;control.toLowerCase();
    if(control=="yes" && (tiltGuard.blocked() || !tiltGuard.accept(std::string(padlink.eventId().c_str())))){
      telnet.println("Tilt guard: new trade approval refused");return;
    }
    String err;
    telnet.logf(net.key(id, err) ? "  ▸ %s ok\n" : "  ✗ %s refused: ", id.c_str());
    if (err.length()) telnet.logf("%s\n", err.c_str());
    nextPoll = 0;
  } else if (cmd.startsWith("say ")) {
    String t = line.substring(4);
    telnet.logf("speaking: %s\n", t.c_str());
    if (!net.speak(t, audio)) telnet.logf("  speak failed\n");
  } else if (cmd == "talk") {
    telnet.logf("hands-free talk (%dms)…\n", TELNET_TALK_MS);
    startRecording(TELNET_TALK_MS);
  } else if (cmd.startsWith("url ")) {
    String u = line.substring(4); u.trim();          // original case — URLs matter
    settings.set(u.c_str(), settings.padToken);      // repoint backend, keep token + WiFi
    telnet.logf("backend URL → %s\n", settings.backendUrl);
    PadState st;
    if (net.pad(st)) {
      telnet.logf("  ✓ reachable (%s, %s)\n", st.mode.c_str(), st.armed ? "armed" : "stopped");
      net.speak("Backend connected.", audio);
    } else {
      telnet.logf("  ✗ not reachable yet — check the IP/port and that the backend is running\n");
    }
  } else if (cmd.startsWith("token ")) {
    String t = line.substring(6); t.trim();
    settings.set(settings.backendUrl, t.c_str());
    telnet.logf("pad token %s\n", t.length() ? "set" : "cleared");
  } else if (cmd == "reset-wifi") {
    telnet.println("wiping WiFi + settings, rebooting into the portal…");
    provision.resetWifi(); Settings::erase();
    delay(400); ESP.restart();
  } else if (cmd == "reboot") {
    telnet.println("rebooting…"); delay(200); ESP.restart();
  } else {
    telnet.println("unknown — 'help'");
  }
}

// K1 held at power-on? (used to force re-provisioning). Reads the matrix raw.
bool talkKeyHeldAtBoot() {
  digitalWrite(COL_PINS[TALK_COL], LOW);
  delayMicroseconds(20);
  bool held = digitalRead(ROW_PINS[TALK_ROW]) == LOW;
  digitalWrite(COL_PINS[TALK_COL], HIGH);
  return held;
}

// ── lifecycle ────────────────────────────────────────────────────────────────
void setup() {
#if !XORR_LINK_USB
  // Keep Wi-Fi TX buffers in internal RAM. The default dynamic+PSRAM-cached TX buffers crashed the Wi-Fi
  // driver on this S3 (ppCalTxAMPDULength / rcReachRetryLimit LoadProhibited) under steady desk traffic.
  // (Was bench-only until Dec 16; every build with Wi-Fi takes it now.)
  WiFi.useStaticBuffers(true);
#endif
  telnet.debugAllowed = usbDebugAllowed;
  if (XORR_RELEASE) esp_log_level_set("*", ESP_LOG_NONE);
  // Desk frames (pair, ready, keymap, ticks) are longer than the 256-byte default USB CDC RX buffer, and
  // the loop is busy drawing between reads: the tail of a frame was dropped and USB pairing never answered.
  Serial.setRxBufferSize(8192);
  // And the TX ring: when bool(Serial) blinks false the S3 CDC keeps only the newest bytes that fit its ring (256 by
  // default), which cut 1-4 KB sealed frames in half until the session's retries ran out and it reset.
  Serial.setTxBufferSize(8192);
  Serial.begin(115200);
  // Everything written to USB from here on is a whole line through one lock; debug text stays off the stream while a
  // desk reads it, and so do ESP-IDF's own error logs (usbwire.h).
  usbwire::begin();
  uint32_t s = millis(); while (!Serial && millis() - s < 1200) {}
  led(0, 0, 60);                        // blue = booting

  matrix.begin();
  factory.boot();
  Preferences safety;
  bool safetyOK=safety.begin("xorrsafety",false);
  bool readable=safetyOK && (!safety.isKey("killed") || safety.getType("killed")==PT_U8);
  killSwitch.restore(readable?safety.getUChar("killed",0):1,readable);
  if(safetyOK)safety.end();
  showKillState();
  tradeJournal.begin(pad);
  tiltGuard.begin();tiltGuard.update(pad);
  clearSigning.authorize=[&](const std::string &id){return tiltGuard.accept(id);};
  ota.begin();
  loadKeymap();
  profiles.begin();
  knob.begin();
  accessibility.begin();
  pad.highContrast=accessibility.highContrast();
  health.begin(screen.begin());                       // shows the test card while WiFi comes up
  screen.brightness(accessibility.brightness(millis()));
  screenHoldUntil = millis() + 3000;
  bool audioOK = audio.begin();
  audio.onChime=[&](xorr::Chime kind){
    if(!padlink.secureReady())return;
    JsonDocument d;d["type"]="earcon";d["id"]=padlink.eventId();d["kind"]=xorr::earcon(kind).name;d["audible"]=audio.sounds.allowed(kind,audio.utcMinute());d["volume"]=audio.volume;padlink.send(d);
  };
  factory.hardware(health.displayUp, audioOK);
  if (!audioOK) if (!XORR_RELEASE) usbwire::debug("!! audio init failed");
  recBuf = (int16_t *)ps_malloc(REC_CAP * sizeof(int16_t));
  if (!recBuf) if (!XORR_RELEASE) usbwire::debug("!! PSRAM alloc failed — enable Tools → PSRAM: OPI PSRAM");

  settings.load();
  net.begin(&settings, &padlink.legacy, &netcall);
  padlink.begin(&settings,onPadMessage,&netcall);
  if (factory.active) { WiFi.mode(WIFI_STA); return; }
  radio.usbOnly = XORR_LINK_USB;
  netcall.begin(netService);   // no task in XORR_LINK_USB builds
  abilities.begin();
  priceAlerts.begin(&netcall);
  clearSigning.deviceSigner=[](const uint8_t *hash,size_t n){return std::string(padlink.identity.sign(String(reinterpret_cast<const char*>(hash),n)).c_str());};
  if (!XORR_RELEASE) usbwire::debugf("xorrpad firmware %s\n",XORR_FW_VERSION);

#if XORR_LINK_USB
  // USB link only: no portal, no Wi-Fi, no Bluetooth, no telnet. The desk pairs over the cable.
  if (!XORR_RELEASE) usbwire::debug("USB link only: Wi-Fi and Bluetooth stay off");
  ledFromState();
  return;
#endif
  bool forcePortal = talkKeyHeldAtBoot();
  if (forcePortal) {
    if (!XORR_RELEASE) usbwire::debug("K1 held → re-provisioning");
    provision.resetWifi();
    led(60, 0, 60);                     // magenta = portal
  } else {
    led(0, 40, 40);                     // cyan = connecting / portal
  }

  if (!XORR_RELEASE) usbwire::debugf("provisioning… (join \"%s\" if the portal opens)\n", PORTAL_AP_NAME);
  bool up = false;                      // portal stays available while USB/BLE work
  netcall.run([&] { up = provision.run(settings); });   // its sockets belong to the net task

  if (!up) {
    if (!XORR_RELEASE) usbwire::debug("!! WiFi not connected");
    ledFromState();
    return;                             // loop() will still scan keys / poll
  }

  if (!XORR_RELEASE) usbwire::debugf("WiFi up: %s\n", WiFi.localIP().toString().c_str());
  if (!XORR_RELEASE) { telnet.begin(TELNET_PORT);telnetStarted=true; }
  telnet.onCommand(onTelnetCommand);
  if (!XORR_RELEASE) usbwire::debugf("telnet:  telnet %s %u\n", WiFi.localIP().toString().c_str(), TELNET_PORT);
  if (!XORR_RELEASE) usbwire::debugf("backend: %s  (token %s)\n", settings.backendUrl, settings.padToken[0] ? "set" : "none");

  // Announce we're up — through the amp, from the backend's own TTS, and say
  // something true rather than a generic chime: whether it is armed, and what
  // it still remembers. A pad that says "connected" while the store is wiped
  // has told the operator nothing they needed.
  if (!killSwitch.killed && net.pad(pad)) {
    if (!XORR_RELEASE) usbwire::debugf("backend ok (%s, %s)\n", pad.mode.c_str(), pad.armed ? "armed" : "stopped");
    String hello = String("xorr pad connected. ") +
                   (pad.armed ? "Armed, " : "Trading is stopped, ") +
                   pad.market + " in hand." +
                   (pad.remembers ? "" : " Memory is wiped — it will refuse anything but the smallest trade.");
#ifdef XORR_BENCH
    audio.beep(1320, 40);   // bench build: no spoken greeting (a speech burst on USB power can brown the board out)
#else
    if (!net.speak(hello, audio)) audio.beep(1320, 120);
#endif
  } else {
    if (!XORR_RELEASE) usbwire::debug("!! backend not reachable — check the URL in the portal (reset-wifi to change)");
    audio.beep(880, 60); audio.beep(660, 120);   // fell-back chime
  }
  ledFromState();
  if (!XORR_RELEASE) usbwire::debug("Ready. An agent or market key sets the hand; BUY/SELL propose; ✓ executes.");
}

// Reset is physical only. Suspend input/network work throughout the countdown.
bool serviceFactoryReset() {
  static bool failed = false;
  bool due = factoryReset.tick(Factory::resetHeld(), millis());
  if (!factoryReset.active && !failed) return false;
  accessibility.idle.wake(millis());screen.brightness(accessibility.brightness(millis()));
  matrix.scan(nullptr); // Consume chord edges without dispatching actions.
  if (esp_task_wdt_status(nullptr) == ESP_OK) esp_task_wdt_reset();
  padlink.stopInputs();
  recording = recStreaming = pad.listening = false;
  pad.pending = pad.armed = pad.autoAccept = false; pad.signalId = "";
  killSwitch.confirmKey(false,millis(),false);
  PadState reset;
  reset.factory = true;
  reset.factoryInstruction = failed ? "RESET FAILED - keep unit offline; reboot and retry"
      : "Hold 01+13: " + String(factoryReset.remaining(millis())) + "s; release to cancel";
  screen.draw(reset, chartNow);
  rgbLedWrite(STATUS_LED, 64, 20, 0);
  if (due && !failed) {
    WiFi.disconnect(true, true);
    WiFi.mode(WIFI_OFF);
    NimBLEDevice::deinit(true);
    nvs_flash_deinit_partition("profiles");
    nvs_flash_deinit();
    esp_err_t profilesErased = nvs_flash_erase_partition("profiles");
    esp_err_t nvsErased = nvs_flash_erase();
    if (profilesErased == ESP_OK && nvsErased == ESP_OK) ESP.restart();
    failed = true; // Never resume trade inputs or claim success after a failed wipe.
  }
  return true;
}

void loop() {
  audio.tick();
  telnet.usbDebug = usbDebugAllowed();
  usbwire::desk(padlink.deskReadsUsb(millis()), telnet.usbDebug);
  if (!factory.active && serviceFactoryReset()) { delay(1); return; }
  if (factory.active) {
    matrix.scan(onKey);
    auto event = knob.tick();
    padlink.tick();
    health.keysScanned = true;
    health.tick(padlink);
    factory.tick(padlink, audio, event == Knob::Turn, event == Knob::Click);
    PadState test;
    test.factory = true; test.factoryInstruction = factory.instruction;
    test.factoryStage = factory.currentStage(); test.factoryMic = factory.micLevel();
    static uint32_t drawAt = 0;
    if (millis() - drawAt >= 100) { drawAt = millis(); screen.draw(test, chartNow); }
    delay(1); return;
  }

  health.tick(padlink);
  ota.health(health.displayUp,health.keysScanned,padlink.secureReady());
  if(rebootAt && (int32_t)(millis()-rebootAt)>=0 && padlink.idle())ESP.restart();
  padlink.killed = killSwitch.killed;
  padlink.tick();   // (the setup portal is serviced on the net task: netService)
  // The radio while the USB link is verified (logic/link-policy.h RadioPolicy): Wi-Fi off once USB has carried a
  // verified session for 2 s, back on after the cable has had none for 15 s. XORR_LINK_USB: never on.
  {
    const bool allow = radio.tick(millis(), padlink.usbVerified());
    padlink.allowWifi(allow);
    if (allow != wifiWanted) {
      wifiWanted = allow;
      if (!allow) priceAlerts.clockStopped();
      telnet.logf(allow ? "  radio: no verified USB link for 15 s, Wi-Fi back on\n" : "  radio: USB link verified, Wi-Fi off\n");
    }
  }
  pad.killHold = killSwitch.killProgress(millis());
  if(killSwitch.killDue(millis()))latchKill();
  if(killSwitch.killed)agentGesture.cancel();
  if(agentGesture.tick(millis())==xorr::KeyGesture::Hold) {
    const KeyBind &held=accessibility.key(gestureR,gestureC);
    if(xorr::agentAction(held.id)){String hold=String(held.id)+":hold";sendKey(held,hold.c_str());}
  }
  {float h=agentGesture.progress(millis());pad.agentHold=h>0.25f?(h-0.25f)/0.75f:0;}
  if(pad.keyAnim.active(millis()) || pad.killHold>0 || pad.agentHold>0)screenDirty=true;
  if(killSwitch.tick(millis(),padlink.secureReady() && !padlink.blePairing && rearmTransport==padlink.active())) {
    JsonDocument d; d["type"]="rearm_confirm"; d["heldMs"]=800; padlink.send(d);
  }
  showKillState();
  tiltGuard.tick(padlink,pad);
  static bool wasCooling=false;
  if(pad.tiltBlocked && !wasCooling){accessibility.idle.wake(millis());screenHoldUntil=0;screenDirty=true;audio.chime(xorr::Chime::Cooldown);}
  wasCooling=pad.tiltBlocked;
  profiles.refresh(pad.pending || recording);
  pad.profile=profiles.name();pad.layer=profiles.layerName();
  static String reportedProfile;static uint32_t profileEpoch=0;
  String profileState=pad.profile+"/"+pad.layer;
  if(padlink.secureReady() && (profileState!=reportedProfile || profileEpoch!=padlink.connectionEpoch())) {
    reportedProfile=profileState;profileEpoch=padlink.connectionEpoch();
    JsonDocument d;d["type"]="profile_state";d["ok"]=true;d["profile"]=profiles.active();d["layer"]=profiles.layer();padlink.send(d);
  }
  pad.highContrast=accessibility.highContrast();
  screen.brightness(accessibility.brightness(millis()));
  auto event=knob.tick();
  if(deskChord){
    if(event==Knob::Click || event==Knob::TalkEnd)deskChord=false;
    event=Knob::None;
  }
  if(!padlink.secureReady())pad.deskPage="";
  if(pad.deskPage=="call" && !xorr::callLive(pad.deskCallUntil,millis())){pad.deskPage="";screenDirty=true;}
  bool ambientKnob=accessibility.ambientWake.knob(knob.down(),event!=Knob::None,event==Knob::Click || event==Knob::TalkEnd,pad.ambient.visible);
  if(ambientKnob){pad.ambient.visible=false;accessibility.idle.wake(millis());event=Knob::None;screenDirty=true;}
  bool wakeKnob=event!=Knob::None && accessibility.idle.blank(millis());
  if(event!=Knob::None){accessibility.idle.wake(millis());screen.brightness(accessibility.brightness(millis()));screenDirty=true;}
  if(wakeKnob && event!=Knob::TalkEnd)event=Knob::None;
  if(event==Knob::None && keyTurn){event=Knob::Turn;knob.delta=keyTurn;keyTurn=0;screenDirty=true;}
  else if(event==Knob::None && keyClick){event=Knob::Click;keyClick=false;screenDirty=true;}
  if(event==Knob::Turn)audio.chime(xorr::Chime::Tick);
  if(clearSigning.active && pad.pending && event==Knob::Turn){clearSigning.page(knob.delta,pad);event=Knob::None;}
  if(killSwitch.killed && pad.flatten.visible() && event==Knob::Turn){
    unsigned pages=std::max(size_t(1),(pad.flatten.rows.size()+3)/4);
    pad.flatten.page=(pad.flatten.page+pages+knob.delta%int(pages))%pages;event=Knob::None;
    flattenConfirm.offer(padlink.connectionEpoch());
  }
  if(pad.deskPage.length() && padDeskAvailable(pad,millis())){
    const bool home=pad.deskPage=="autopilot";
    const bool limits=pad.deskPage=="limits";
    const bool perp=pad.deskPage=="perp";
    const bool managing=perp && pad.deskOperation!="open";
    const bool fixed=pad.deskOperation=="half" || pad.deskOperation=="full";
    const int count=pad.deskPage=="market_tools"?std::max(1,pad.deskActionCount):managing?(fixed?3:4):perp?7:limits?5:home || pad.deskPage=="prediction"?3:2;
    if(perp && pad.deskEditing && event==Knob::Turn){
      int &v=pad.deskChoice==0?pad.deskSize:pad.deskLeverage;
      bool trigger=pad.deskOperation=="tp" || pad.deskOperation=="sl";
      int step=trigger && pad.deskMarket=="BTC"?50:1;
      v=std::max(1,std::min(pad.deskChoice==0?(trigger?1000000:1000):100,v+knob.delta*step));
      pad.deskTicketId="";event=Knob::None;
    }
    if(limits && pad.deskEditing && event==Knob::Turn){
      int &value=pad.deskChoice==0?pad.deskPer:pad.deskChoice==1?pad.deskDay:pad.deskMinutes;
      value=std::max(1,std::min(pad.deskChoice==2?43200:1000,value+knob.delta*(pad.deskChoice==2?5:1)));
      if(pad.deskChoice==2)pad.deskExpiry="";
      event=Knob::None;
    }
    if(home && uint32_t(millis()-deskRefreshAt)>=15000)deskRequest("desk:autopilot");
    if(event==Knob::Turn){pad.deskChoice=(pad.deskChoice+knob.delta%count+count)%count;event=Knob::None;}
    if(event==Knob::Click){
      if(pad.deskPage=="market_tools" && pad.deskActionCount){
        if(pad.deskActions[pad.deskChoice]=="detail"){pad.detailText=pad.deskDetail;pad.detailVisible=true;pad.detailPage=0;pad.detailAt=millis();}
        else deskRequest("desk:ticket_action");
      }
      else if(pad.deskPage=="prediction"){
        if(pad.deskChoice==2)deskRequest("desk:browse");
        else deskRequest("desk:outcome");
      }
      else if(managing){
        int choice=pad.deskChoice+(fixed?1:0);
        if(choice==0)pad.deskEditing=!pad.deskEditing;
        else if(choice==1)deskRequest(pad.deskTicketId.length()?"desk:perp_sign":"desk:perp");
        else if(choice==2)deskRequest("desk:perp_tools");
        else{pad.detailText=pad.deskDetail;pad.detailVisible=true;pad.detailPage=0;pad.detailAt=millis();}
      }
      else if(perp){
        if(pad.deskChoice<2)pad.deskEditing=!pad.deskEditing;
        else if(pad.deskChoice<4){if(pad.deskOperation=="open")pad.deskSide=pad.deskChoice==2?"long":"short";deskRequest("desk:perp");}
        else if(pad.deskChoice==6)deskRequest("desk:perp_tools");
        else if(pad.deskChoice==5){pad.detailText=pad.deskVenue+"\n"+pad.deskDetail;pad.detailVisible=true;pad.detailPage=0;pad.detailAt=millis();}
        else deskRequest(pad.deskTicketId.length()?"desk:perp_sign":"desk:perp");
      }
      else if(pad.deskPage=="alert")deskRequest(pad.deskChoice==0?"desk:alert_buy":"desk:dismiss");
      else if(limits){
        if(pad.deskChoice<3)pad.deskEditing=!pad.deskEditing;
        else if(pad.deskChoice==3 || pad.deskOpen)deskRequest(pad.deskChoice==3?"desk:set":"desk:revoke");
      }
      else if(pad.deskPage=="call"){pad.detailText="Call\n"+pad.deskDetail;pad.detailVisible=true;pad.detailPage=0;pad.detailAt=millis();}
      else if(!home && pad.deskChoice==1){pad.detailText="Desk\n"+pad.deskDetail;pad.detailVisible=true;pad.detailPage=0;pad.detailAt=millis();}
      else if(!home)deskRequest(pad.deskPage=="perp_fill"?"desk:perp_tools":"desk:autopilot");
      else if(pad.deskChoice==2)deskRequest("desk:limits");
      else if(pad.deskOpen || (pad.deskRunning && pad.deskChoice==0))
        deskRequest(pad.deskChoice==1?"desk:trade":pad.deskRunning?"desk:pause":"desk:resume");
      event=Knob::None;
    }
  }
  // The detail page: a knob click opens the full text behind the main screen (ui::detailText) and closes it again;
  // it also closes by itself after 30 s. A decision on the table always outranks it.
  if (pad.detailVisible && event == Knob::Turn) {
    pad.detailPage += int((millis() - pad.detailAt) / 6000) + knob.delta;
    pad.detailAt = millis(); event = Knob::None; screenDirty = true;
  }
  if(pad.detailVisible && (event==Knob::Click || (int32_t)(millis()-pad.detailAt)>30000 || pad.pending)){
    if(event==Knob::Click)event=Knob::None;
    pad.detailVisible=false;screenDirty=true;
  } else if(event==Knob::Click && !pad.pending && !clearSigning.active && !pad.journal.visible && !knobSheetVisible(pad,millis())) {
    String detail=ui::detailText(pad,millis());
    if(detail.length()){pad.detailText=detail;pad.detailVisible=true;pad.detailPage=0;pad.detailAt=millis();event=Knob::None;screenDirty=true;}
  }
  if(pad.journal.visible && event!=Knob::None){
    if(event==Knob::Turn)pad.journal.scroll(knob.delta);
    else if(event==Knob::Click)pad.journal.visible=false;
    event=Knob::None;screenDirty=true;
  } else if(event==Knob::Click && presentationHome(pad) && !knobSheetVisible(pad,millis())){
    pad.journal.visible=true;pad.journal.selected=0;pad.labelUntil=0;event=Knob::None;screenDirty=true;
  }
  if(event==Knob::TalkStart)startRecording();
  else if(event==Knob::TalkEnd)stopAndSend();
  else if(event==Knob::Click) {
    knobControl.cycle();
    pad.lastKeyHeadline="";pad.lastKeyLabel=knobControl.mode==xorr::KnobControl::Market?String("market: turn to scroll"):String(knobControl.name())+" "+String(knobControl.values[knobControl.mode],0);pad.labelAt=millis();pad.labelUntil=millis()+1800;
    String mode=knobControl.name();mode.toUpperCase();keyFx(xorr::KeyAnim::Knob,0,mode,0);
  }
  else if(event==Knob::Turn) {
    if(profiles.voice){audio.volume=xorr::voiceVolume(audio.volume,knob.delta);audio.sounds.volume=audio.volume;pad.lastKeyHeadline="";pad.lastKeyLabel="Volume "+String(audio.volume)+"%";pad.labelAt=millis();pad.labelUntil=millis()+1800;}
    else if(presentationPredictVisible(pad)) {
      pad.predict.scroll(knob.delta);pad.labelUntil=0;
      JsonDocument d;d["type"]="knob";d["id"]=padlink.eventId();d["mode"]="predict";d["delta"]=knob.delta;padlink.send(d);
    }
    else if(!killSwitch.killed && padlink.ready() && !pad.pending && !recording) {
      double value=knobControl.turn(knob.delta,millis());
      const bool market=knobControl.mode==xorr::KnobControl::Market;
      pad.lastKeyHeadline="";pad.lastKeyLabel=market?String(knob.delta>0?"market: next":"market: previous"):String(knobControl.name())+" "+String(value,0);pad.labelAt=millis();pad.labelUntil=millis()+1800;
      String mode=knobControl.name();mode.toUpperCase();
      keyFx(xorr::KeyAnim::Knob,0,market?mode:mode+" "+String(value,0),knob.delta);
      JsonDocument d;d["type"]="knob";d["id"]=padlink.eventId();
      d["mode"]=knobControl.name();if(market)d["delta"]=knob.delta;else d["value"]=value;d["sizeUsd"]=knobControl.values[0];padlink.send(d);
    }
  }
  pad.knobMode=knobControl.name();pad.knobValue=knobControl.values[knobControl.mode];
#ifdef XORR_BENCH
  pad.pairCode = "";  // bench build: no pairing screen
#else
  pad.pairCode = padlink.secureReady() && !padlink.blePairing ? "" : padlink.identity.code;
#endif
  pad.pairQr = padlink.identity.qr();
  if(!XORR_RELEASE && WiFi.isConnected() && !telnetStarted){telnet.begin(TELNET_PORT);telnet.onCommand(onTelnetCommand);telnetStarted=true;}
  static uint32_t tickScreen=0;
  if(millis()-tickScreen>=250){tickScreen=millis();screenDirty=true;}
  if(pad.pending && pad.signalId.length() && (int32_t)(pad.signalDeadline-millis())<=0){pad.pending=false;pad.signalState="expired";tradeJournal.result(pad,"expired","Decision deadline elapsed");}
  // "Desk offline" only when nothing authenticated came from the desk for DeskLiveness::offlineMs (any transport).
  // A cable blink or a one-second re-pair no longer draws it while frames keep arriving.
  if(!padlink.legacy && !padlink.deskOnline(millis()))pad.ok=false;
  {JsonDocument result;
    bool safe=padlink.secureReady() && !padlink.blePairing && (!killSwitch.killed || (!killSwitch.requested && pad.flatten.review(std::string(pad.signalId.c_str())))) && !ota.busy && health.displayUp && millis()>=screenHoldUntil;
    if(clearSigning.tick(padlink.connectionEpoch(),safe,presentationConfirmationVisible(pad),pad,result)){tradeJournal.response(result,pad);padlink.send(result);audio.chime(xorr::Chime::Accept);}
  }
  if(killSwitch.killed && !clearSigning.active) {
    pad.holdProgress=flattenConfirm.progress(millis());
    if(flattenConfirm.due(pad.flatten,true,killSwitch.requested,padlink.secureReady() && !padlink.blePairing && !ota.busy,padlink.connectionEpoch(),millis())) {
      JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["edge"]="down";d["action"]="flatten:yes";d["planId"]=pad.flatten.id;d["fingerprint"]=pad.flatten.fingerprint;d["heldMs"]=800;
      padlink.send(d);pad.flatten.state="executing";audio.chime(xorr::Chime::Accept);keyFx(xorr::KeyAnim::Confirm,0,"FLATTEN");
    }
  }
  bool decisionVisible=tiltGuard.allows(pad) && presentationConfirmationVisible(pad) && !pad.clearSigning && padlink.secureReady() &&
    !padlink.blePairing && millis()>=screenHoldUntil;
  if(!pad.clearSigning && !killSwitch.killed)pad.holdProgress=decisionConfirm.progress(millis());
  if(decisionConfirm.due(decisionVisible,padlink.connectionEpoch(),millis())) {
    if(!tiltGuard.accept(decisionConfirm.signal().id)){decisionConfirm.reset();screenDirty=true;return;}
    JsonDocument d;d["type"]="key";d["id"]=padlink.eventId();d["action"]="yes";d["edge"]="down";
    d["signalId"]=decisionConfirm.signal().id;d["fingerprint"]=xorr::fingerprint(decisionConfirm.signal());
    d["heldMs"]=decisionConfirm.heldMs(millis());padlink.send(d);audio.chime(xorr::Chime::Accept);
    keyFx(xorr::KeyAnim::Confirm,0,"CONFIRMED");
  }
  tradeJournal.tick(padlink,pad);
  int abilityChime=-1;
  abilities.tick(padlink.connectionEpoch(),padlink.secureReady(),health.displayUp && !padlink.blePairing && !accessibility.idle.blank(millis()) && !killSwitch.killed && !ota.busy && !pad.pending && !recording && !pad.listening && !clearSigning.active && !pad.errorCode.length() && !pad.pairCode.length() && !killSwitch.requested,pad,abilityChime);
  if(abilityChime>=0)audio.chime(abilityChime?xorr::Chime::Fill:xorr::Chime::Accept);
  matrix.scan(onKey);
  if(remoteRearmUntil && int32_t(millis()-remoteRearmUntil)>=0){
    remoteRearmUntil=0; killSwitch.confirmKey(false,millis(),false);
    telnet.logf("  ▸ rearm released · killed=%d\n",killSwitch.killed);
  }
  if(remotePress.down && int32_t(millis()-remotePress.releaseAt)>=0){
    remotePress.down=false; onKey(remotePress.r,remotePress.c,false);
    telnet.logf("  ▸ released · view=%s page=%s killed=%d pending=%d\n",padMirrorView(pad,millis()),pad.deskPage.c_str(),killSwitch.killed,pad.pending);
  }
  if(killSwitch.killed || ota.busy || pad.pending || recording || !padlink.ready())portfolioKey.cancel();
  else walletKeyAction(portfolioKey.tick(millis()));
  health.keysScanned=true;
  telnet.poll();

  // One cheap poll a second keeps the light honest — armed, waiting on a ✓,
  // or forgotten. Skipped while recording so the mic never stutters.
  if (!killSwitch.killed && !recording && !padlink.ready() && padlink.wifiUp() && millis() >= nextPoll) {
    nextPoll = millis() + PAD_POLL_MS;
    PadState fresh;
    if (net.pad(fresh)) {fresh.highContrast=accessibility.highContrast();fresh.journal=pad.journal;fresh.ambient=pad.ambient;fresh.scan=pad.scan;pad = fresh;} else pad.ok = false;
    screenDirty = true;
  }
  if(priceAlerts.tick(padlink.ready() || (padlink.legacy && pad.ok),padlink.wifiUp(),
      !killSwitch.killed && !ota.busy && !recording && !pad.pending && !clearSigning.active,pad)){
    accessibility.idle.wake(millis());audio.chime(xorr::Chime::Error);screenDirty=true;
  }
  ledFromState();

  // The display pod. The chart is hourly candles, so it is fetched once a
  // minute — or at once when the market in hand changes — while the screen
  // redraws after every poll so the price and the state stay live.
  if (!recording && padlink.wifiUp() && !pad.alertsOnly && !pad.pending && millis() >= nextChart) {
    nextChart = millis() + CHART_POLL_MS;
    ChartState fresh;
    if (net.chart(fresh)) {
      chartNow = fresh;
      telnet.logf("  chart %s: %u closes, $%.2f, %+.2f%% 24h %s\n", fresh.symbol.c_str(),
                  (unsigned)fresh.n, fresh.price, fresh.change24h, fresh.error.c_str());
    } else {
      chartNow.ok = false;
      telnet.logf("  chart unavailable %s\n", fresh.error.c_str());
    }
    screenDirty = true;
  }
  if (pad.ok && chartNow.ok && chartNow.symbol != pad.market) nextChart = 0;
  if(pad.pending || pad.killed || pad.tiltBlocked || pad.liqGuard.fresh(millis()) || pad.fund.visible || pad.portfolio.visible || pad.reply.length() || pad.errorCode.length())pad.journal.visible=false;
  if(pad.scan.visible && !pad.scan.fresh(millis())){pad.scan.visible=false;screenDirty=true;}
  bool ambient=accessibility.idle.ambientDue(millis(),presentationHome(pad),accessibility.ambientEnabled);
  if(ambient!=pad.ambient.visible){pad.ambient.visible=ambient;screenDirty=true;}
  screen.brightness(ambient?std::min(40,accessibility.brightness(accessibility.idle.last)):accessibility.brightness(millis()));
  static String lastView;static int lastSelected=-1;static uint32_t viewEpoch=0,lastViewAt=0;
  String mirrorView=padMirrorView(pad,millis());
  int mirrorSelected=pad.deskPage.length() && mirrorView==pad.deskPage?pad.deskChoice:mirrorView=="journal"?pad.journal.selected:mirrorView=="predict"?pad.predict.selected:mirrorView=="flatten"?pad.flatten.page:0;
  if(padlink.secureReady() && (lastView!=mirrorView || lastSelected!=mirrorSelected || viewEpoch!=padlink.connectionEpoch() || uint32_t(millis()-lastViewAt)>=1000)){
    JsonDocument view;view["type"]="pad_view";view["screen"]=mirrorView;view["selected"]=mirrorSelected;view["millis"]=millis();padlink.send(view);
    lastView=mirrorView;lastSelected=mirrorSelected;lastViewAt=millis();viewEpoch=padlink.connectionEpoch();
  }
  static uint32_t ambientSecond=0,callSecond=0;
  if(pad.deskPage=="call" && callSecond!=millis()/1000){callSecond=millis()/1000;screenDirty=true;}   // the countdown
  if(ambient && ambientSecond!=millis()/1000){ambientSecond=millis()/1000;screenDirty=true;}
  if (screenDirty && millis() >= screenHoldUntil) {
    screenDirty = false;
    screen.draw(pad, chartNow);
    abilities.shown(health.displayUp && !accessibility.idle.blank(millis()) && pad.abilityReview && !pad.killed && !pad.updating && !pad.errorCode.length() && !pad.pairCode.length());
    if(health.displayUp && presentationConfirmationVisible(pad))clearSigning.shown(pad);
  }

  if (recording && recBuf) {
    pumpMic(16);
    if (recording && recAutoStopAt && millis() >= recAutoStopAt) stopAndSend();
  } else if (audio.micOn) audio.micStop();   // any other way a recording ended
}
