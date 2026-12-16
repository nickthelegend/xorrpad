#pragma once
#include <Arduino.h>
#include <string>
#include <vector>
#include "logic/presentation.h"
#include "logic/ambient-state.h"
#include "logic/scan-state.h"
#include "logic/journal-state.h"
#include "logic/predict-state.h"
#include "logic/perps-state.h"
#include "logic/flatten-state.h"
#include "logic/call.h"
#include "logic/key-anim.h"

// ─────────────────────────────────────────────────────────────────────────────
// What the pad knows, as plain data.
//
// Split out of net.h so the drawing code can be compiled and looked at on a
// laptop. ui.h renders these two structs and nothing else — no WiFi, no SPI —
// which is what makes tools/uipreview able to produce a PNG of exactly the
// frame the panel will show. A UI you can only inspect by flashing it is a UI
// you will not inspect.
// ─────────────────────────────────────────────────────────────────────────────

// Everything the pad reads back from the xorr-pad backend in one poll. This is
// the whole model the firmware holds: it keeps no opinion of its own about what
// is armed or what is in hand, because the backend is the only thing that knows.
struct PadPosition {
  String market; float qty=0, pnl=0; bool hasPnl=false;
};

struct PadState {
  String deskPage, deskState, deskHeadline, deskDetail, deskTrades[2];
  double deskSpent=0, deskCap=0;
  int deskChoice=0,deskPer=1,deskDay=5,deskMinutes=60;
  String deskExpiry,deskAlertId,deskTicketId,deskSide;
  String deskVenue,deskNetwork,deskMarket,deskOperation,deskWindow;
  String deskRowNames[3],deskRowValues[3],deskActions[12],deskPills[12];
  int deskActionCount=0;
  int deskYesCents=0,deskNoCents=0;
  int deskSize=10,deskLeverage=5;  // $10 x 5x: Jupiter Perps minimum collateral, sized for a small wallet
  double deskLiquidation=0;
  uint32_t deskCallUntil=0,deskCallMs=0;   // the CALL page's countdown (pad millis), and its whole length
  bool deskQuoted=false;
  bool deskEditing=false;
  bool deskOpen=false, deskRunning=false;
  xorr::Ambient ambient;
  xorr::Scan scan;
  xorr::Journal journal;
  xorr::Flatten flatten;
  bool tiltBlocked=false,tiltAllowed=false;String tiltReason;uint32_t tiltRemaining=0,tiltDuration=0;
  xorr::Predict predict;
  xorr::Perps perps;
  xorr::LiqGuard liqGuard;
  xorr::Fund fund;
  xorr::Portfolio portfolio;
  bool alertsOnly=false;String alertNotice;uint32_t alertUntil=0;
  bool abilityReview=false;
  String abilityDeveloper,abilityWidget,abilityName;
  bool sessionPolicy=false;
  bool clearSigning=false,clearLocalFork=false,blindSigning=false,blindAllowed=false,clearReviewed=false;
  size_t clearPage=0;uint32_t confirmDuration=800;
  std::vector<std::string> clearRows;
  bool positionsVisible=false;
  PadPosition positions[8]; uint8_t positionN=0; int positionCount=-1; bool chartLive=false; // the home chart is a live CoinGecko window
  uint32_t replyAt=0;
  bool factory=false; int factoryStage=0, factoryMic=0;
  String factoryInstruction;
  // The last key's animation (logic/key-anim.h), the live KILL hold (0..1), the
  // agent-key hold toward start/stop (0..1) and the words the animation carries.
  xorr::KeyAnimation keyAnim; float killHold=0, agentHold=0; String animLabel;
  String knobMode="size";
  double knobValue=100;
  float rearmProgress = 0;
  bool killed=false,rearmRequested=false,holdRequired=false,listening=false,highContrast=false;
  String fingerprint,signalSide,signalSize,signalPrice,signalFee,signalTitle,profile="Scalper",layer="Spot",pairCode,pairQr,errorCode,errorFix,reply;
  uint8_t otaProgress=0;bool updating=false;float holdProgress=0;int waveform[32]={};

  String keyLabels[14];uint32_t keymapUntil=0;
  bool signalReduceOnly=false;
  // "Take this trade?": who raised the decision (the desk's optional `source` / `agent` / `strategy`), its one-line
  // reason (`reason`, else the gate's `why`), and the whole countdown the desk gave (pad millis) for the meter.
  String signalSource, signalReason; uint32_t signalMs=0;
  // The Autopilot notice: a trade the desk made by itself (logic/desk-answer.h autoNotice), shown as a small sheet.
  String noticeId, noticeTitle, noticeDetail; uint32_t noticeUntil=0; bool noticeUp=true, noticeFailed=false;
  bool autoAccept = false;
  String link, signalId, signalState, receiptSignature, receiptExplorer, lastKeyLabel;
  // The main screen's six words for a key's answer and an agent's reply (the desk's `headline`); the full text is
  // the detail page the knob opens (detailText, captured when it opens).
  String lastKeyHeadline, voiceOff, replyHeadline, detailText;
  int detailPage = 0;
  bool detailVisible = false; uint32_t detailAt = 0;
  // What the receipt filled: the decision's side and market, the USD size and the cluster, as the desk sent them.
  String receiptSide, receiptSymbol, receiptCluster; float receiptUsd = 0;
  uint32_t signalDeadline=0, receiptUntil=0, labelUntil=0, labelAt=0;
  bool   ok        = false;   // did the poll succeed at all
  bool   armed     = false;
  bool   pending   = false;   // a decision is waiting on a ✓
  bool   chainOk   = false;
  bool   remembers = false;   // the store still has limits — false after a wipe
  String agent, market, mode, verdict;
  float  price      = 0;
  float  unrealised = 0;      // NaN-free: `hasPnl` says whether it means anything
  bool   hasPnl     = false;
  double spentToday = -1, dayLimit = -1;
  // The venue in hand, and whether the exchange behind the asset is open.
  // A tokenized share trades around the clock; the company's listing does not.
  String chain, venue, hoursState, hoursNote, nyTime;
  bool   marketOpen = false;
};

// Same priority predicate for drawing, gesture consumption and confirmation eligibility.
inline bool padScanVisible(const PadState &p,uint32_t now) {
 return p.scan.fresh(now) && p.ok && !p.factory && !p.killed && !p.updating && !p.errorCode.length() &&
  !p.alertsOnly && !p.pairCode.length() && !p.abilityReview && !p.tiltBlocked && !p.listening && !p.liqGuard.fresh(now);
}

inline bool receiptVisible(const PadState &p, uint32_t now) {
  return !p.pending && p.receiptSignature.length() && (int32_t)(p.receiptUntil - now) > 0;
}

inline bool refusalVisible(const PadState &p, uint32_t now) {
  return !p.pending && p.keyAnim.kind == xorr::KeyAnim::Refuse &&
    (p.keyAnim.active(now) || (int32_t)(p.labelUntil - now) > 0);
}

inline bool knobSheetVisible(const PadState &p, uint32_t now) {
  return p.keyAnim.kind == xorr::KeyAnim::Knob &&
    (p.keyAnim.active(now) || (int32_t)(p.labelUntil - now) > 0);
}

inline void selectMarket(PadState &p, const String &symbol) {
  if (p.market != symbol) {
    p.price = 0;
    p.hoursState = "";
    p.chartLive = false;
    p.market = symbol;
  }
}

inline bool padDeskAvailable(const PadState &p,uint32_t now) {
 return p.ok && !p.pending && !p.killed && !p.updating && !p.factory && !p.listening &&
   !(p.deskPage=="call" && !xorr::callLive(p.deskCallUntil,now)) &&
   !p.tiltBlocked && !p.abilityReview && !p.alertsOnly && !p.errorCode.length() && !p.pairCode.length() &&
   !p.detailVisible && !p.liqGuard.fresh(now) && !padScanVisible(p,now);
}

// The mirror uses the same visibility priority and pad uptime, including automatic pages.
inline const char *padMirrorView(const PadState &p,uint32_t now) {
 if(p.killed)return p.flatten.visible() && !p.rearmRequested?"flatten":"killed";
 if(p.tiltBlocked && !(p.pending && p.tiltAllowed) && !p.fund.visible && !p.portfolio.visible && !p.predict.positionsVisible && !(p.liqGuard.fresh(now) && !p.pending))return "cooldown";
 if(padScanVisible(p,now))return "scan";
 if(p.pending && p.ok)return "decision";
 if(p.ok && !p.listening && p.liqGuard.fresh(now))return "liq_guard";
 if(p.deskPage.length() && padDeskAvailable(p,now))return p.deskPage.c_str();
 if(p.fund.visible)return "fund";
 if(p.portfolio.visible)return "portfolio";
 if(p.predict.positionsVisible)return "outcomes";
 if(p.journal.visible)return "journal";
 if(p.ambient.visible)return "ambient";
 if(p.predict.enabled)return "predict";
 if(p.positionsVisible || (p.positionCount>=0 && !(p.positionCount==0 && p.chartLive) && (now/6000)%2==1))return "positions";
 return "home";
}

// GET /pad/chart — the market in hand as hourly closes, for the display pod.
struct ChartState {
  bool    ok = false;
  String  symbol, error;
  float   price = 0, change24h = 0, hi = 0, lo = 0;
  bool    hasChange = false;
  bool    live = false;   // the desk marked the price as a live CoinGecko tick, not the hourly candle feed
  String  window;         // the live window's length as the desk names it, e.g. "30 MIN"
  String  credit;         // an hourly chart's data source as the desk names it, e.g. "GECKOTERMINAL"
  uint8_t n = 0;
  float   closes[169];
};
