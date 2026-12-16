#pragma once
#include <ArduinoJson.h>
#include <cmath>
#include "padstate.h"
#include "logic/predict.h"
#include "logic/ambient.h"
#include "logic/scan.h"
#include "logic/perps.h"
#include "logic/flatten.h"
#include "logic/presentation.h"
#include "logic/portfolio.h"
#include "logic/fund.h"

inline bool presentationConfirmationVisible(const PadState &pad) {
  return !padScanVisible(pad,millis()) && xorr::confirmationVisible(pad.ok,pad.pending,pad.factory,pad.killed && !(pad.clearSigning && pad.flatten.review(std::string(pad.signalId.c_str()))),
    pad.updating,pad.errorCode.length(),pad.pairCode.length(),pad.tiltBlocked,pad.tiltAllowed);
}
inline bool presentationWalletVisible(const PadState &pad) {
  return (pad.fund.visible || pad.portfolio.visible || pad.predict.positionsVisible) && pad.ok && !pad.pending &&
    !pad.factory && !pad.killed && !pad.updating && !pad.errorCode.length() &&
    !pad.liqGuard.fresh(millis()) && !pad.alertsOnly && !pad.pairCode.length() && !pad.abilityReview && !pad.listening &&
    !(pad.receiptSignature.length() && (int32_t)(pad.receiptUntil-millis())>0);
}

inline bool presentationLiqVisible(const PadState &p) {
  return p.liqGuard.fresh(millis()) && p.ok && !p.pending && !p.killed && !p.factory && !p.updating &&
    !p.errorCode.length() && !p.pairCode.length() && !p.alertsOnly && !p.abilityReview && !p.listening;
}
inline bool presentationPredictVisible(const PadState &p) {
  return !p.tiltBlocked && !presentationLiqVisible(p) && p.predict.enabled && p.ok && !p.pending && !p.killed && !p.factory && !p.updating &&
    !p.errorCode.length() && !p.pairCode.length() && !p.alertsOnly && !p.abilityReview &&
    !p.listening && !p.fund.visible && !p.portfolio.visible && !p.predict.positionsVisible &&
    !p.reply.length() && !p.abilityWidget.length() &&
    !(p.receiptSignature.length() && (int32_t)(p.receiptUntil-millis())>0) &&
    (int32_t)(p.keymapUntil-millis())<=0;
}

inline bool presentationHome(const PadState &p) {
 return !p.scan.fresh(millis()) && !p.journal.visible && !p.pending && !p.killed && !p.factory && !p.updating && !p.tiltBlocked && !p.liqGuard.fresh(millis()) &&
  !p.errorCode.length() && !p.pairCode.length() && !p.alertsOnly && !p.abilityReview && !p.listening &&
  !p.fund.visible && !p.portfolio.visible && !p.predict.positionsVisible && !p.predict.enabled && !p.positionsVisible &&
  !p.reply.length() && !p.abilityWidget.length() && (int32_t)(p.receiptUntil-millis())<=0 && (int32_t)(p.keymapUntil-millis())<=0;
}

// Thin wire-to-screen adapter. Only desk-supplied values become market data.
inline void presentationMessage(JsonVariantConst d, PadState &pad, ChartState &chart) {
  String type = d["type"] | "";
  if(type=="hardware") {
    if(d["refresh"]==true && pad.deskPage!="autopilot")return;
    pad.deskPage=d["page"] | ""; pad.deskHeadline=d["headline"] | "";
    pad.deskDetail=d["detail"] | ""; pad.deskState=d["state"] | "";
    pad.deskOpen=d["open"] | false; pad.deskRunning=d["running"] | false;
    pad.deskSpent=d["spent"] | 0.; pad.deskCap=d["cap"] | 0.;
    for(int i=0;i<2;i++)pad.deskTrades[i]=d["trades"][i] | "";
    pad.deskYesCents=d["yesCents"] | 0;pad.deskNoCents=d["noCents"] | 0;
    pad.deskTicketId=d["id"] | "";pad.deskSide=d["side"] | "long";
    pad.deskSize=d["size"] | 10;pad.deskLeverage=d["leverage"] | 5;
    pad.deskLiquidation=d["liquidation"] | 0.;pad.deskQuoted=!d["liquidation"].isNull();
    pad.deskVenue=d["venue"] | "";pad.deskNetwork=d["network"] | "";
    pad.deskWindow=d["window"] | "";
    pad.deskMarket=d["symbol"] | "SOL";pad.deskOperation=d["operation"] | "open";
    for(int i=0;i<3;i++){pad.deskRowNames[i]=d["rows"][i][0] | "";pad.deskRowValues[i]=d["rows"][i][1] | "";}
    pad.deskActionCount=0;
    for(JsonVariantConst item:d["actions"].as<JsonArrayConst>()){
      if(pad.deskActionCount==12 || !item[0].is<const char*>() || !item[1].is<const char*>())break;
      int i=pad.deskActionCount++;pad.deskPills[i]=item[0].as<const char*>();pad.deskActions[i]=item[1].as<const char*>();
    }
    pad.deskAlertId=d["id"] | "";
    pad.deskPer=d["per"] | 1;pad.deskDay=d["day"] | 5;pad.deskMinutes=d["minutes"] | 60;
    pad.deskExpiry=d["expiry"] | "";pad.deskEditing=false;
    // A strategy call answers only while its countdown runs (logic/call.h); the desk sends the seconds left.
    pad.deskCallMs=pad.deskPage=="call"?uint32_t(std::max(0L,std::min(600L,(long)(d["ttl"] | 0L))))*1000u:0;
    pad.deskCallUntil=pad.deskPage=="call"?xorr::callDeadline(millis(),d["ttl"] | 0L):0;
    if(d["refresh"]!=true)pad.deskChoice=0;pad.reply="";pad.keyAnim=xorr::KeyAnimation();
  } else if(type=="scan") {
    if(xorr::parseScan(d,pad.scan,millis())) {
      pad.ambient.visible=pad.journal.visible=pad.fund.visible=pad.portfolio.visible=false;
      pad.predict.positionsVisible=false;pad.reply="";pad.labelUntil=pad.receiptUntil=0;
    }
  } else if(type=="ambient") {
    if(!xorr::parseAmbient(d,pad.ambient,millis()))pad.ambient=xorr::Ambient();
  } else if(type=="flatten") {
    if(!xorr::parseFlatten(d,pad.flatten,millis()))pad.flatten=xorr::Flatten();
  } else if(type=="perps") {
    if(!xorr::parsePerps(d,pad.perps,millis())){pad.perps=xorr::Perps();pad.perps.message="Setup required: refresh perp positions";}
  } else if(type=="liq_guard") {
    if(!xorr::parseLiqGuard(d,pad.liqGuard,millis()))pad.liqGuard=xorr::LiqGuard();
  } else if(type=="predict") {
    if(!xorr::parsePredict(d,pad.predict,millis())) {pad.predict.markets.clear();pad.predict.message="Setup required: refresh prediction feed";}
  } else if(type=="outcome_positions") {
    if(xorr::parseOutcomePositions(d,pad.predict)) {
      pad.fund.visible=pad.portfolio.visible=false;pad.reply="";pad.labelUntil=pad.receiptUntil=0;
    }
  } else if (type == "fund") {
    pad.predict.positionsVisible=false;
    if(xorr::parseFund(d,pad.fund)) {
      pad.portfolio.visible=false;pad.reply="";pad.labelUntil=0;pad.receiptUntil=0;
    } else pad.fund.visible=false;
  } else if (type == "portfolio") {
    pad.predict.positionsVisible=false;
    pad.fund.visible=false;
    pad.reply="";pad.labelUntil=0;pad.receiptUntil=0;
    if(!xorr::parsePortfolio(d,pad.portfolio))pad.portfolio.visible=false;
  } else if (type == "error") {
    pad.errorCode = d["code"] | "LINK_ERROR";
    pad.errorFix = d["fix"] | "Reconnect the desk";
  } else if (type == "reply") {
    pad.fund.visible=false;
    pad.portfolio.visible=false;
    pad.reply = d["text"].as<String>().substring(0, 2000);
    pad.replyHeadline = d["headline"] | "";
    pad.voiceOff = d["voiceOff"] | "";
    pad.replyAt = millis();
  } else if (type == "receipt") {
    pad.fund.visible=false;
    pad.portfolio.visible=false;
    pad.reply = ""; pad.errorCode = "";
    pad.receiptSide = d["side"] | ""; pad.receiptSymbol = d["symbol"] | "";
    pad.receiptCluster = d["cluster"] | ""; pad.receiptUsd = d["usd"].is<float>() ? d["usd"].as<float>() : 0;
  } else if (type == "signal") {
    pad.fund.visible=false;
    pad.portfolio.visible=false;
    pad.reply = "";
    pad.signalReduceOnly=d["reduceOnly"]==true;
    auto trusted = d["trusted"];
    pad.fingerprint = d["fingerprint"] | "";
    pad.signalSide = trusted["side"].is<const char*>() ? trusted["side"].as<String>() : d["side"] | "";
    pad.signalSize = trusted["size"] | String(d["sizeUsd"].as<float>(), 2);
    pad.signalPrice = trusted["price"] | "";
    pad.signalFee = trusted["fee"] | "";
    // What the ticket trades, in words: the desk's title (an outcome market's name), else the signal's own symbol.
    // Empty keeps the old behaviour (the market in hand).
    pad.signalTitle = String(d["title"] | "").substring(0, 40);
    // "Take this trade?": who raised it and why, in one line each. Only what the desk sent; nothing is made up.
    const char *source = d["source"].is<const char*>() ? d["source"].as<const char*>()
                       : d["agent"].is<const char*>() ? d["agent"].as<const char*>()
                       : d["strategy"].is<const char*>() ? d["strategy"].as<const char*>() : "";
    pad.signalSource = String(source).substring(0, 24);
    pad.signalReason = String(d["reason"].is<const char*>() ? d["reason"].as<const char*>() : (d["why"] | "")).substring(0, 180);
  } else if (type == "tick" && !pad.pending) {
    // A live price tick (CoinGecko, via the desk) for the market in hand: move the price and the chart's last point
    // between pulses. `closes` (optional) replaces the whole window, as a pulse does; `roll` means a bucket closed, so
    // the window shifts one point left and the new price starts the next bucket.
    const String symbol = d["market"] | "";
    const float price = d["price"] | 0.f;
    if (!symbol.length() || (pad.market.length() && pad.market != symbol) || !std::isfinite(price) || price <= 0) return;
    constexpr uint8_t liveCap = 120;
    pad.price = price;
    chart.symbol = symbol; chart.price = price; chart.ok = true; chart.live = pad.chartLive = true;
    if (d["window"].is<const char*>()) chart.window = d["window"].as<String>().substring(0, 12);
    if (d["closes"].is<JsonArrayConst>()) {
      chart.n = 0;
      for (auto value : d["closes"].as<JsonArrayConst>()) {
        if (chart.n == liveCap) break;
        float close = value.as<float>();
        if (!value.is<float>() || !std::isfinite(close) || close <= 0) continue;
        chart.closes[chart.n++] = close;
      }
    } else if (d["roll"] == true && chart.n > 0) {
      if (chart.n >= liveCap) { std::memmove(chart.closes, chart.closes + 1, sizeof(float) * (chart.n - 1)); chart.n--; }
      chart.closes[chart.n++] = price;
    }
    if (chart.n == 0) chart.closes[chart.n++] = price;
    else chart.closes[chart.n - 1] = price;
    chart.lo = chart.hi = chart.closes[0];
    for (uint8_t i = 1; i < chart.n; i++) { chart.lo = std::min(chart.lo, chart.closes[i]); chart.hi = std::max(chart.hi, chart.closes[i]); }
  } else if (type == "pulse" && !pad.pending) {
    if (d["market"].is<const char*>()) {
      const String symbol = d["market"].as<String>();
      if (pad.market.length() && pad.market != symbol) return;  // pulse finished after a market change
      selectMarket(pad, symbol);
    }
    pad.price = d["price"] | 0.f;
    pad.hasPnl = d["unrealised"].is<float>() && std::isfinite(d["unrealised"].as<float>());
    pad.unrealised = pad.hasPnl ? d["unrealised"].as<float>() : 0;
    pad.positionCount = d["positions"] | -1;
    pad.positionN = 0;
    for (auto row : d["positionDetails"].as<JsonArrayConst>()) {
      if (pad.positionN == 8) break;
      if (!row["market"].is<const char*>() || !row["qty"].is<float>() ||
          !std::isfinite(row["qty"].as<float>()) || row["qty"].as<float>() <= 0) continue;
      auto &position = pad.positions[pad.positionN++];
      position.market = row["market"].as<String>().substring(0, 16);
      position.qty = row["qty"].as<float>();
      position.hasPnl = row["pnl"].is<float>() && std::isfinite(row["pnl"].as<float>());
      position.pnl = position.hasPnl ? row["pnl"].as<float>() : 0;
    }
    pad.chainOk = d["chainOk"] | false;
    pad.spentToday = d["spentToday"] | -1.0; pad.dayLimit = d["dayLimit"] | -1.0;
    pad.hoursState = d["hoursState"] | ""; pad.hoursNote = d["hoursNote"] | "";
    pad.nyTime = d["nyTime"] | ""; pad.marketOpen = d["marketOpen"] | false;
    chart.symbol = pad.market; chart.price = pad.price;
    chart.hasChange = d["change24h"].is<float>() && std::isfinite(d["change24h"].as<float>());
    chart.change24h = chart.hasChange ? d["change24h"].as<float>() : 0;
    chart.n = 0;
    // A live CoinGecko window is 120 closes (30 min of 15 s buckets); the candle feeds send 48.
    const uint8_t cap = d["live"] == true ? 120 : 48;
    for (auto value : d["closes"].as<JsonArrayConst>()) {
      if (chart.n == cap) break;
      float price = value.as<float>();
      if (!value.is<float>() || !std::isfinite(price) || price <= 0) continue;
      chart.closes[chart.n++] = price;
      if (chart.n == 1) chart.lo = chart.hi = price;
      else { chart.lo = std::min(chart.lo, price); chart.hi = std::max(chart.hi, price); }
    }
    chart.ok = std::isfinite(chart.price) && chart.price > 0;
    chart.live = pad.chartLive = d["live"] == true;
    chart.window = chart.live && d["window"].is<const char*>() ? d["window"].as<String>().substring(0, 12) : String();
    chart.credit = !chart.live && d["credit"].is<const char*>() ? d["credit"].as<String>().substring(0, 16) : String();
  }
}
