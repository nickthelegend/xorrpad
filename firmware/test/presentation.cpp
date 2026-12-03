#include "doctest.h"
#include "../xorrpad/logic/presentation.h"
#include "../xorrpad/logic/portfolio.h"
#include "../xorrpad/logic/fund.h"
#include <numeric>
#include "../xorrpad/logic/accessibility.h"
#include "../xorrpad/src/ui/xp_marquee.h"

TEST_CASE("fund records bind the QR URI to the public address and supported cluster") {
  JsonDocument d;d["address"]="11111111111111111111111111111111";
  d["uri"]="solana:11111111111111111111111111111111?label=xorrpad%20agent";d["cluster"]="devnet";
  xorr::Fund f;REQUIRE(xorr::parseFund(d,f));CHECK(f.visible);CHECK(f.cluster=="devnet");
  auto address=f.address;
  d["cluster"]="mainnet-beta";REQUIRE(xorr::parseFund(d,f));
  d["cluster"]="localfork";REQUIRE(xorr::parseFund(d,f));CHECK(f.address==address);CHECK(f.cluster=="localfork");
  d["uri"]="solana:22222222222222222222222222222222?label=xorrpad%20agent";
  CHECK_FALSE(xorr::parseFund(d,f));CHECK(f.address==address);
  d["uri"]="https://example.com";CHECK_FALSE(xorr::parseFund(d,f));
  d["address"]="not an address";CHECK_FALSE(xorr::parseFund(d,f));
  d["address"]="11111111111111111111111111111111";d["uri"]="solana:11111111111111111111111111111111?label=xorrpad%20agent";
  d["cluster"]="testnet";CHECK_FALSE(xorr::parseFund(d,f));
  d["cluster"]="devnet";d["address"]=nullptr;CHECK_FALSE(xorr::parseFund(d,f));
}
TEST_CASE("PORTFOLIO short press, exact one-second hold, cancellation and clock wrap") {
  xorr::PortfolioKey key;using K=xorr::PortfolioKey;
  CHECK(key.release(10)==K::None);
  key.press(10);CHECK(key.tick(1009)==K::None);CHECK(key.release(1009)==K::Portfolio);
  key.press(10);CHECK(key.tick(1010)==K::Fund);CHECK(key.tick(5000)==K::None);CHECK(key.release(5000)==K::None);
  key.press(10);CHECK(key.release(1010)==K::Fund);
  key.press(0);key.cancel();CHECK(key.tick(1000)==K::None);CHECK(key.release(1200)==K::None);
  key.press(UINT32_MAX-499);CHECK(key.tick(499)==K::None);CHECK(key.tick(500)==K::Fund);
  key.press(0,true);CHECK(key.release(999)==K::None);
  key.press(0,true);CHECK(key.tick(1000)==K::Fund);
}

TEST_CASE("portfolio preserves unknown USD and the honest no-wallet message") {
  JsonDocument d;d["cluster"]="devnet";d["totalUsd"]=nullptr;
  auto row=d["rows"].to<JsonArray>().add<JsonObject>();row["symbol"]="SOL";row["amount"]=2.;row["usd"]=nullptr;
  xorr::Portfolio p;REQUIRE(xorr::parsePortfolio(d,p));CHECK(p.visible);CHECK_FALSE(p.hasTotal);
  REQUIRE(p.rows.size()==1);CHECK(p.rows[0].amount==2);CHECK_FALSE(p.rows[0].hasUsd);
  d["cluster"]="localfork";REQUIRE(xorr::parsePortfolio(d,p));CHECK(p.cluster=="localfork");
  CHECK_FALSE(p.hasTotal);d["cluster"]="unsupported";CHECK_FALSE(xorr::parsePortfolio(d,p));
  d.clear();d["message"]="Create your agent wallet in XOR Desktop";
  REQUIRE(xorr::parsePortfolio(d,p));CHECK(p.rows.empty());CHECK(p.message=="Create your agent wallet in XOR Desktop");
}
TEST_CASE("portfolio parser bounds rows and refuses invalid numeric values without replacing data") {
  JsonDocument d;d["cluster"]="mainnet-beta";d["totalUsd"]=4.5;
  auto row=d["rows"].to<JsonArray>().add<JsonObject>();row["symbol"]="USDC";row["amount"]=4.5;row["usd"]=4.5;
  xorr::Portfolio p;REQUIRE(xorr::parsePortfolio(d,p));CHECK(p.hasTotal);CHECK(p.totalUsd==4.5);CHECK(p.rows[0].hasUsd);
  d["rows"][0]["amount"]=-1;CHECK_FALSE(xorr::parsePortfolio(d,p));CHECK(p.totalUsd==4.5);
  d["rows"][0]["amount"]=1;d["totalUsd"]=INFINITY;CHECK_FALSE(xorr::parsePortfolio(d,p));
  d["totalUsd"]=4.5;for(int i=0;i<5;i++)d["rows"].as<JsonArray>().add(d["rows"][0]);CHECK_FALSE(xorr::parsePortfolio(d,p));
}

TEST_CASE("reply scrolling preserves the entire bounded reply, including long words") {
  std::string reply(2000, 'x');
  auto lines=xorr::replyLines(reply);
  std::string joined;
  for(auto &line:lines) { CHECK(line.size()<=24); joined+=line; }
  CHECK(joined==reply);
  CHECK(xorr::replyPages(lines.size())==11);
  CHECK(xorr::replyPage(6000,0,lines.size())==1);
  CHECK(xorr::replyPage(66000,0,lines.size())==0);
}
TEST_CASE("detail lines wrap words and only split oversized identifiers at underscores") {
  auto width = [](const std::string &s) { return int(s.size()); };
  auto lines = xorr::detailLines("Set PHOENIX_AUTHORITY now", 17, width);
  REQUIRE(lines.size()==3); CHECK(lines[1]=="PHOENIX_AUTHORITY");
  lines=xorr::detailLines("A_B_CDE verylongword\nend",4,width);
  REQUIRE(lines.size()==4);CHECK(lines[0]=="A_B_");CHECK(lines[1]=="CDE");
  CHECK(lines[2]=="verylongword");CHECK(lines[3]=="end");
}

TEST_CASE("home preserves cents when it labels the daily budget") {
  CHECK(xorr::budgetAmount(4.25) == "4.25");
  CHECK(xorr::budgetAmount(300) == "300");
  CHECK(xorr::budgetAmount(0) == "0");
  CHECK(xorr::budgetAmount(-1) == "--");
}
TEST_CASE("reply starts on its first page at arrival and survives the clock wrapping") {
  CHECK(xorr::replyPage(1000000,1000000,24)==0);
  CHECK(xorr::replyPage(3999,UINT32_MAX-2000,24)==1);
  CHECK(xorr::replyPages(0)==1);
  CHECK(xorr::replyPages(8)==1);
  CHECK(xorr::replyPages(9)==2);
  auto lines=xorr::replyLines("first\n\nthird");
  REQUIRE(lines.size()==3); CHECK(lines[1].empty()); CHECK(lines[2]=="third");
}
TEST_CASE("TFT colors retain each specified RGB565 channel") {
  CHECK(xorr::night==0x0000); CHECK(xorr::ink==0xf79d);
  CHECK(xorr::lime==0xcfa7); CHECK(xorr::mint==0x0ecf);
  CHECK(xorr::cobalt==0x2adf); CHECK(xorr::lavender==0xb53f);
}

TEST_CASE("idle policy has exact two and ten minute boundaries and wakes after wrap") {
  xorr::DisplayIdle idle;
  CHECK(idle.brightness(119999,220,false)==220);
  CHECK(idle.brightness(120000,220,false)==27);
  CHECK(idle.brightness(599999,220,false)==27);
  CHECK(idle.brightness(600000,220,false)==0);
  idle.wake(UINT32_MAX-10);
  CHECK(idle.brightness(20,220,false)==220);
  idle.wake(900000);
  CHECK(idle.brightness(900000,220,false)==220);
}
TEST_CASE("night mode and desk brightness clamp without making dim equal blank") {
  xorr::DisplayIdle idle;
  CHECK(idle.brightness(0,255,true)==40);
  CHECK(idle.brightness(120000,255,true)==5);
  CHECK(idle.brightness(120000,1,false)==1);
  CHECK(idle.brightness(0,-10,false)==1);
  CHECK(idle.brightness(0,1000,false)==255);
  CHECK(idle.brightness(600000,255,true)==0);
}
TEST_CASE("left handed key mapping is a permutation and never moves a fixed cell") {
  for(unsigned mask=0;mask<16;++mask) {
    bool movable[4];for(int c=0;c<4;++c)movable[c]=mask&(1<<c);
    unsigned seen=0;
    for(uint8_t c=0;c<4;++c) {
      auto dest=xorr::leftColumn(c,movable);
      CHECK(dest<4);CHECK(xorr::leftColumn(dest,movable)==c);
      if(!movable[c])CHECK(dest==c);
      seen|=1<<dest;
    }
    CHECK(seen==15);
  }
  bool firstRows[]={true,true,true,false};
  CHECK(xorr::leftColumn(0,firstRows)==2);
  CHECK(xorr::leftColumn(2,firstRows)==0);
  bool safetyRow[]={false,false,true,true};
  CHECK(xorr::leftColumn(0,safetyRow)==0);
  CHECK(xorr::leftColumn(1,safetyRow)==1);
  CHECK(xorr::leftColumn(2,safetyRow)==3);
}

#include "../xorrpad/logic/status-led.h"
TEST_CASE("killed LED wins over errors, pending signals, fill and hold") {
  for(uint32_t t=0;t<4000;t+=100) {
    auto color=xorr::statusLed(t,true,true,true,true,.5f);
    CHECK(color.r==100);CHECK(color.g==0);CHECK(color.b==0);
  }
}
TEST_CASE("LED palette animates smoothly and fill has a fully dark phase") {
  auto idle=xorr::statusLed(0,false,false,false,false);
  auto peak=xorr::statusLed(1500,false,false,false,false);
  CHECK(idle.b>0);CHECK(peak.b>idle.b);CHECK(peak.b>peak.g);CHECK(peak.g>peak.r);
  auto pending=xorr::statusLed(600,false,false,true,true);
  CHECK(pending.g>pending.r);CHECK(pending.r>pending.b);
  auto off=xorr::statusLed(0,false,false,false,true);
  CHECK(off.r==0);CHECK(off.g==0);CHECK(off.b==0);
  auto fill=xorr::statusLed(120,false,false,false,true);
  CHECK(fill.g>fill.b);CHECK(fill.b>fill.r);
  auto amber=xorr::statusLed(120,false,true,true,true);
  CHECK(amber.r==100);CHECK(amber.g==63);CHECK(amber.b==0);
  auto start=xorr::statusLed(0,false,false,true,false,0);
  auto end=xorr::statusLed(0,false,false,true,false,1);
  CHECK(end.g>start.g);
}

TEST_CASE("hidden signal screens cannot confirm even when the key is already held") {
  CHECK(xorr::confirmationVisible(true,true,false,false,false,false,false));
  CHECK_FALSE(xorr::confirmationVisible(true,true,false,false,false,false,false,true,false));
  CHECK(xorr::confirmationVisible(true,true,false,false,false,false,false,true,true));
  CHECK_FALSE(xorr::confirmationVisible(true,true,false,true,false,false,false,true,true));
  CHECK_FALSE(xorr::confirmationVisible(false,true,false,false,false,false,false));
  CHECK_FALSE(xorr::confirmationVisible(true,false,false,false,false,false,false));
  for(int overlay=0;overlay<5;++overlay) {
    bool flags[5]={false};flags[overlay]=true;
    CHECK_FALSE(xorr::confirmationVisible(true,true,flags[0],flags[1],flags[2],flags[3],flags[4]));
  }
}

#include "../xorrpad/logic/predict.h"
TEST_CASE("Predict records are bounded devnet reads; scroll and freshness survive clock wrap") {
  JsonDocument d;d["enabled"]=true;d["cluster"]="devnet";
  auto m=d["markets"].to<JsonArray>().add<JsonObject>();
  m["market"]="11111111111111111111111111111111";m["question"]="An outcome question?";m["probability"]=0.4;m["closesIn"]=3600;m["change24h"]=nullptr;
  xorr::Predict p;REQUIRE(xorr::parsePredict(d,p,UINT32_MAX-10));CHECK(p.enabled);CHECK_FALSE(p.markets[0].hasChange);
  CHECK(p.fresh(5));CHECK_FALSE(p.fresh(30000));p.scroll(-128);CHECK(p.selected==0);
  d["markets"].as<JsonArray>().add(m);d["markets"][1]["market"]="So11111111111111111111111111111111111111112";
  REQUIRE(xorr::parsePredict(d,p,10));p.scroll(-1);CHECK(p.selected==1);p.scroll(3);CHECK(p.selected==0);
  d["markets"][0]["probability"]=1.1;CHECK_FALSE(xorr::parsePredict(d,p,10));CHECK(p.markets.size()==2);
  d["markets"][0]["probability"]=0.4;d["cluster"]="mainnet-beta";CHECK_FALSE(xorr::parsePredict(d,p,10));
}
TEST_CASE("Predict two-step rule never turns a first YES or NO into an answer") {
  CHECK(std::string(xorr::predictKey(true,false,true))=="predict:yes");
  CHECK(std::string(xorr::predictKey(true,false,false))=="predict:no");
  CHECK(std::string(xorr::predictKey(true,true,true))=="yes");
  CHECK(std::string(xorr::predictKey(true,true,false))=="no");
  CHECK(std::string(xorr::predictKey(false,false,true))=="yes");
}
TEST_CASE("Outcome positions preserve YES and NO quantities and honest empty/setup") {
  JsonDocument d;d["cluster"]="devnet";auto r=d["positions"].to<JsonArray>().add<JsonObject>();
  r["name"]="Outcome";r["yes"]=2.;r["no"]=3.;xorr::Predict p;
  REQUIRE(xorr::parseOutcomePositions(d,p));CHECK(p.positionsVisible);CHECK(p.positions[0].yes==2);CHECK(p.positions[0].no==3);
  r["yes"]=-1;CHECK_FALSE(xorr::parseOutcomePositions(d,p));CHECK(p.positions[0].yes==2);
  d["positions"].to<JsonArray>();d["message"]="Setup required: connect devnet wallet";
  REQUIRE(xorr::parseOutcomePositions(d,p));CHECK(p.positions.empty());CHECK_FALSE(p.positionsMessage.empty());
}

#include "../xorrpad/logic/decision-confirm.h"
TEST_CASE("drawing a fee keeps the exact bytes the pad fingerprints and approves") {
  for (auto side : {"buy", "sell"}) {
    xorr::Signal signal{"0.001800","SOL","70.15358",side,"fee-check","5","meteora"};
    JsonDocument wire;
    auto trusted = wire["trusted"].to<JsonObject>();
    trusted["fee"]=signal.fee;trusted["market"]=signal.market;trusted["price"]=signal.price;
    trusted["side"]=signal.side;trusted["signalId"]=signal.id;trusted["size"]=signal.size;trusted["venue"]=signal.venue;
    wire["signalId"]=signal.id;wire["fingerprint"]=xorr::fingerprint(signal);
    xorr::DecisionConfirm confirm;REQUIRE(confirm.offer(wire,1));
    const auto before=confirm.signal().canonical();
    CHECK(xorr::displayFee(confirm.signal().fee)=="0.0018");
    CHECK(confirm.signal().canonical()==before);
    CHECK(xorr::fingerprint(confirm.signal())==wire["fingerprint"].as<std::string>());
    trusted["fee"]="0.0018";CHECK_FALSE(confirm.offer(wire,1));
  }
  CHECK(xorr::displayFee("0.001712")=="0.001712");
  CHECK(xorr::displayFee("0.000000")=="0");
  CHECK(xorr::displayFee("unknown")=="unknown");
}

TEST_CASE("new proposal cannot inherit a held YES; trusted confirmations require fresh tap or hold") {
  xorr::Signal s{"0.01","pmamm:market:yes","0.5","yes","decision","150","pmamm"};
  JsonDocument d;d["signalId"]=s.id;d["fingerprint"]=xorr::fingerprint(s);d["holdThreshold"]=100.;
  auto t=d["trusted"].to<JsonObject>();t["fee"]=s.fee;t["market"]=s.market;t["price"]=s.price;t["side"]=s.side;t["signalId"]=s.id;t["size"]=s.size;t["venue"]=s.venue;
  xorr::DecisionConfirm confirm;confirm.key(true,true,0);REQUIRE(confirm.offer(d,1));CHECK_FALSE(confirm.due(true,1,1000));
  confirm.key(true,true,1000);CHECK_FALSE(confirm.due(true,1,1799));CHECK(confirm.due(true,1,1800));CHECK_FALSE(confirm.due(true,1,1900));
  REQUIRE(confirm.offer(d,1));confirm.key(true,true,2000);CHECK_FALSE(confirm.due(true,2,3000));
  REQUIRE(confirm.offer(d,1));confirm.key(true,true,4000);
  CHECK_FALSE(confirm.due(xorr::confirmationVisible(true,true,false,false,false,false,false,true,false),1,4800));
  CHECK_FALSE(confirm.due(true,1,5000)); // Cooldown released the hold; fresh YES required.
  confirm.key(true,true,5100);CHECK(confirm.due(true,1,5900));
  d["fingerprint"]="tamper";CHECK_FALSE(confirm.offer(d,1));confirm.key(true,true,4000);CHECK_FALSE(confirm.due(true,1,5000));
}

#include "../xorrpad/logic/perps.h"
TEST_CASE("perps cockpit preserves unavailable values and rejects invalid or oversized records atomically") {
 JsonDocument d;d["positions"].to<JsonArray>();xorr::Perps p;
 d["message"]="Setup required: configure a public perp authority";
 REQUIRE(xorr::parsePerps(d,p,10));CHECK(p.positions.empty());CHECK_FALSE(p.message.empty());
 auto r=d["positions"].as<JsonArray>().add<JsonObject>();r["market"]="SOL";r["venue"]="phoenix";r["side"]="short";
 r["entry"]=123.;r["mark"]=125.;r["leverage"]=nullptr;r["liq"]=nullptr;r["nextFunding"]=nullptr;
 REQUIRE(xorr::parsePerps(d,p,20));CHECK(p.positions[0].entry==123);CHECK(std::isnan(p.positions[0].leverage));CHECK(std::isnan(p.positions[0].liq));CHECK(std::isnan(p.positions[0].nextFunding));
 r["liq"]=-1;CHECK_FALSE(xorr::parsePerps(d,p,30));CHECK(std::isnan(p.positions[0].liq));CHECK(p.at==20);
 r["liq"]=130.;r["distancePct"]=4.;REQUIRE(xorr::parsePerps(d,p,40));CHECK(p.positions[0].distancePct==4);
 r["mark"]=INFINITY;CHECK_FALSE(xorr::parsePerps(d,p,50));r["mark"]=125.;
 for(int i=0;i<6;i++)d["positions"].as<JsonArray>().add(r);
 CHECK_FALSE(xorr::parsePerps(d,p,50));CHECK(p.positions.size()==1);
}
TEST_CASE("liquidation guard requires a reduce-only half proposal and expires exactly at 30s across wrap") {
 JsonDocument d;d["active"]=true;d["id"]="native-test";d["market"]="LAYOUT TEST";d["mark"]=100.;d["liq"]=95.;d["distancePct"]=5.;
 auto proposal=d["proposal"].to<JsonObject>();proposal["venue"]="jupperps";proposal["reduceOnly"]=true;proposal["reducePct"]=50;
 xorr::LiqGuard g;REQUIRE(xorr::parseLiqGuard(d,g,UINT32_MAX-10));CHECK(g.fresh(5));CHECK(g.fresh(29988));CHECK_FALSE(g.fresh(29989));
 CHECK(std::string(xorr::liqKey(true))=="liq:yes");CHECK(std::string(xorr::liqKey(false))=="liq:no");
 proposal["reduceOnly"]=false;CHECK_FALSE(xorr::parseLiqGuard(d,g,0));CHECK(g.id=="native-test");
 proposal["reduceOnly"]=true;proposal["reducePct"]=100;CHECK_FALSE(xorr::parseLiqGuard(d,g,0));
 proposal["reducePct"]=50;d["mark"]=0;CHECK_FALSE(xorr::parseLiqGuard(d,g,0));
 d["active"]=false;REQUIRE(xorr::parseLiqGuard(d,g,0));CHECK_FALSE(g.active);CHECK(g.id.empty());
}
TEST_CASE("liquidation LED pulses red below the unchanged KILL priority") {
 auto lo=xorr::statusLed(0,false,false,false,false,-1,true),hi=xorr::statusLed(180,false,false,false,false,-1,true);
 CHECK(hi.r>lo.r);CHECK(hi.g==0);CHECK(hi.b==0);
 auto killed=xorr::statusLed(0,true,true,true,true,1,true);CHECK(killed.r==100);CHECK(killed.g==0);CHECK(killed.b==0);
}

TEST_CASE("the decision screen rounds the feed price it draws: 2 decimals from $1, 4 significant figures below") {
  CHECK(xorr::displayPrice("70.1535792335079")=="70.15");
  CHECK(xorr::displayPrice("1")=="1.00");
  CHECK(xorr::displayPrice("59952.731")=="59952.73");
  CHECK(xorr::displayPrice("0.5630000001")=="0.5630");
  CHECK(xorr::displayPrice("0.0000020341234")=="0.000002034");
  CHECK(xorr::displayPrice("0.98765")=="0.9877");
  CHECK(xorr::displayPrice("")=="");
  CHECK(xorr::displayPrice("unknown")=="unknown");
  CHECK(xorr::displayPrice("-3")=="-3");
}

TEST_CASE("a key answer longer than the status row scrolls in place instead of being cut with ...") {
  const std::string risk="RISK - no remembered position is past its 8% stop";
  CHECK(xorr::marquee("MARKET SOL",24,0)=="MARKET SOL");
  CHECK(xorr::marquee(risk,24,0)==risk.substr(0,24));
  CHECK(xorr::marquee(risk,24,xorr::marqueeHoldMs)==risk.substr(0,24));
  CHECK(xorr::marquee(risk,24,xorr::marqueeHoldMs+xorr::marqueeStepMs*5)==risk.substr(5,24));
  CHECK(xorr::marquee(risk,24,600000)==risk.substr(risk.size()-24));       // holds on its last characters
  for(uint32_t t=0;t<20000;t+=37) CHECK(xorr::marquee(risk,24,t).size()==24);
  // Every character is on screen before the label times out.
  const uint32_t shown=xorr::labelHoldMs(risk.size(),3500);
  CHECK(xorr::marquee(risk,24,shown-1500)==risk.substr(risk.size()-24));
  CHECK(xorr::labelHoldMs(10,3500)==3500);
  CHECK(xorr::labelHoldMs(risk.size(),3500)>=3500);
}

TEST_CASE("the LVGL answer row scrolls by pixels and stays up until its end has been read") {
  // the kit's marquee and the sketch's hold time share one clock
  CHECK(XP_MARQUEE_HOLD_MS==xorr::marqueeHoldMs);CHECK(XP_MARQUEE_STEP_MS==xorr::marqueeStepMs);CHECK(XP_MARQUEE_STEP_PX==xorr::marqueeStepPx);
  CHECK(xp_marquee_offset(200,214,60000)==0);                       // fits: never moves
  CHECK(xp_marquee_offset(500,214,0)==0);CHECK(xp_marquee_offset(500,214,XP_MARQUEE_HOLD_MS)==0);
  CHECK(xp_marquee_offset(500,214,XP_MARQUEE_HOLD_MS+XP_MARQUEE_STEP_MS*3)==3*XP_MARQUEE_STEP_PX);
  CHECK(xp_marquee_offset(500,214,600000)==286);                    // holds on its end
  int last=0;for(uint32_t t=0;t<20000;t+=37){int o=xp_marquee_offset(500,214,t);CHECK(o>=last);CHECK(o<=286);last=o;}
  CHECK(xp_marquee_offset(500,0,5000)==0);
  CHECK(xorr::labelHoldPx(200,214,3500)==3500);
  for(int text:{215,300,500,1200,4000}) {
    const uint32_t shown=xorr::labelHoldPx(text,214,3500);
    CHECK(shown>=3500);
    CHECK(xp_marquee_offset(text,214,shown-1500)==text-214);          // the whole answer is shown, then held 1.5 s
  }
}

TEST_CASE("venue setup notes become one count; KILL's summary becomes one short row") {
  const std::string note="Phoenix: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trader public key); Jupiter Perps: Setup required: JUPPERPS_AUTHORITY (funded wallet public key); pm-AMM: Setup required: SOLANA_ADDRESS";
  auto v=xorr::setupVenues(note);REQUIRE(v.size()==3);CHECK(v[0]=="Phoenix");CHECK(v[1]=="Jupiter Perps");CHECK(v[2]=="pm-AMM");
  CHECK(xorr::setupChip(note)=="3 venues need setup");
  CHECK(xorr::setupChip("phoenix: Setup required: position feed unavailable")=="1 venue needs setup");
  CHECK(xorr::setupChip("Nothing to flatten").empty());CHECK(xorr::setupChip("").empty());
  CHECK(xorr::stoppedRow("STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 1 RULE, 0 HIRES")=="1 bot \xC2\xB7 1 rule \xC2\xB7 0 hires");
  CHECK(xorr::stoppedRow("STOPPED: SCHEDULER, AUTOPILOT, 12 BOTS, 3 RULES, 1 HIRE")=="12 bots \xC2\xB7 3 rules \xC2\xB7 1 hire");
  CHECK(xorr::stoppedRow("something else").empty());CHECK(xorr::stoppedRow("").empty());
}

TEST_CASE("desk text keeps every glyph the pad's fonts have and folds the rest") {
  CHECK(xorr::glyphFold("MOMENTUM \xC2\xB7 SOL +0.98% inside the \xC2\xB1""2% trigger")=="MOMENTUM \xC2\xB7 SOL +0.98% inside the \xC2\xB1""2% trigger");
  CHECK(xorr::glyphFold("press \xE2\x9C\x93 or \xE2\x9C\x97 \xE2\x80\x94 \xE2\x80\xA6")=="press \xE2\x9C\x93 or \xE2\x9C\x97 \xE2\x80\x94 \xE2\x80\xA6");
  CHECK(xorr::glyphFold("a\tb\nc")=="a b c");                               // control bytes become spaces
  CHECK(xorr::glyphFold("\xE2\x82\xAC" "5")=="?5");                            // a glyph the font lacks: ?
  CHECK(xorr::glyphFold("ok \xF0\x9F\x98\x80")=="ok ?");                    // emoji
  CHECK(xorr::glyphFold("\xE2\x80\x9Cq\xE2\x80\x9D")=="\xE2\x80\x9Cq\xE2\x80\x9D");    // curly quotes are in the font
  CHECK(xorr::glyphFold("cut \xE2\x9C")=="cut ?");                            // a sequence cut off at the end
  CHECK(xorr::glyphFold("\x80x")=="?x");                                      // a stray continuation byte
  CHECK(xorr::glyphFold("")=="");
  for(long cp:{0x00B7L,0x2014L,0x2026L,0x2192L,0x2713L,0x2717L,0x00B1L})CHECK(xorr::padGlyph(cp));
  CHECK_FALSE(xorr::padGlyph(0x20AC));CHECK_FALSE(xorr::padGlyph(0x1F600));CHECK_FALSE(xorr::padGlyph(0x7F));
}

TEST_CASE("the panel spells the desk's check, cross and plus-minus instead of drawing ?") {
  CHECK(std::string(xorr::asciiFor(0x2713))=="YES");CHECK(std::string(xorr::asciiFor(0x2717))=="NO");
  CHECK(std::string(xorr::asciiFor(0x00B1))=="+/-");CHECK(std::string(xorr::asciiFor(0x00B7))==" - ");
  CHECK(xorr::asciiFor(0x1F600)==nullptr);
  for(long cp:{0x00B7L,0x2014L,0x2026L,0x2192L,0x2713L,0x2717L,0x00B1L})CHECK(std::string(xorr::asciiFor(cp)).size()<=3);  // fits ascii()'s 3x buffer
}

TEST_CASE("boot shows the other supported landscape orientation") {
  CHECK(std::string(xorr::bootOrientationHint(1)) == "Arrow down? Try rot 3");
  CHECK(std::string(xorr::bootOrientationHint(3)) == "Arrow down? Try rot 1");
}

TEST_CASE("agent detail uses its name once and preserves the full answer") {
  CHECK(xorr::agentDetailText("RISK · no position past its 8% stop") == "RISK\nno position past its 8% stop");
  CHECK(xorr::agentDetailText("GRID · SOL · price inside grid") == "GRID\nSOL · price inside grid");
  CHECK(xorr::agentDetailText("Unprefixed desk answer") == "ANSWER\nUnprefixed desk answer");
}

TEST_CASE("positions use neutral ink at the precision of the displayed P&L") {
  for (double flat : {0., -0., 0.0049, -0.0049}) {
    CHECK(xorr::displayPnl(flat).amount == "$0.00");
    CHECK(xorr::displayPnl(flat).direction == 0);
  }
  CHECK(xorr::displayPnl(-0.006).amount == "-$0.01");
  CHECK(xorr::displayPnl(-0.006).direction == -1);
  CHECK(xorr::displayPnl(0.006).amount == "+$0.01");
  CHECK(xorr::displayPnl(0.006).direction == 1);
  CHECK(xorr::displayPnl(NAN).amount == "$--");
}

TEST_CASE("bot status shows its agent, switch state and only real detail") {
  const auto on=xorr::botDisplay("MOMENTUM BOT ON · SPYx is inside the trigger");
  CHECK(on.name=="MOMENTUM"); CHECK(on.on); CHECK(on.hasDetail);
  const auto off=xorr::botDisplay("DCA BOT OFF");
  CHECK(off.name=="DCA"); CHECK_FALSE(off.on); CHECK_FALSE(off.hasDetail);
  CHECK(xorr::botDisplay("GRID · no remembered entry").name.empty());
  CHECK(xorr::botDisplay("GRID BOT BUSY").name.empty());
}
