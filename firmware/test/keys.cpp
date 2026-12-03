// MIT · Copyright (c) 2026 Nivesh Gajengi
// Every key's dispatch class, earcon and animation; the agent tap/hold gesture;
// the KILL hold ring; the knob's market mode. docs/KEYS.md cites these cases.
#include "doctest.h"
#include "../xorrpad/logic/keys.h"
#include "../xorrpad/logic/kill-switch.h"
#include "../xorrpad/logic/knob.h"
#include <set>
#include <string>
using namespace xorr;

// The fourteen ids the default keymap sends (agents.h KEYMAP, desk/main/padlink.mjs ACTIONS).
static const char *DEFAULT_IDS[14]={"momentum","grid","dca","risk","yield","rebalance","no","yes","buy","base","kill","mic","sell","portfolio"};

TEST_CASE("keys: every default key id dispatches to exactly one class") {
  const KeyClass want[14]={KeyClass::Agent,KeyClass::Agent,KeyClass::Agent,KeyClass::Agent,KeyClass::Agent,KeyClass::Agent,
    KeyClass::Refuse,KeyClass::Confirm,KeyClass::Buy,KeyClass::Scan,KeyClass::Kill,KeyClass::Mic,KeyClass::Sell,KeyClass::Portfolio};
  for(int i=0;i<14;++i){CAPTURE(DEFAULT_IDS[i]);CHECK(keyClass(DEFAULT_IDS[i])==want[i]);}
  CHECK(keyClass("scan")==KeyClass::Scan);CHECK(keyClass("fund")==KeyClass::Portfolio);
  CHECK(keyClass("long")==KeyClass::Buy);CHECK(keyClass("short")==KeyClass::Sell);
  for(const char *other:{"","ability:morning","autopilot","MOMENTUM","momentum:hold","yes "})CHECK(keyClass(other)==KeyClass::Other);
  CHECK(keyClass(nullptr)==KeyClass::Other);
  CHECK_FALSE(agentAction(nullptr));CHECK_FALSE(agentAction("buy"));CHECK(agentAction("rebalance"));
}

TEST_CASE("keys: each key class has its own earcon and its own animation") {
  const KeyClass classes[]={KeyClass::Agent,KeyClass::Buy,KeyClass::Sell,KeyClass::Confirm,KeyClass::Refuse,KeyClass::Kill,KeyClass::Scan,KeyClass::Portfolio,KeyClass::Mic};
  std::set<int> chimes,anims;
  for(auto k:classes){chimes.insert(int(keyChime(k)));anims.insert(int(keyAnimFor(k)));CHECK(keyAnimMs(keyAnimFor(k))>0);}
  CHECK(chimes.size()==9);CHECK(anims.size()==9);
  // The two-phase keys have a distinct second phase too.
  CHECK(keyChime(KeyClass::Kill)==Chime::KillHold);CHECK(earcon(Chime::Kill).name!=std::string(earcon(Chime::KillHold).name));
  CHECK(keyChime(KeyClass::Mic)==Chime::MicOpen);CHECK(std::string(earcon(Chime::MicClose).name)=="mic_close");
  CHECK(keyChime(KeyClass::Confirm)==Chime::Accept);CHECK(keyChime(KeyClass::Refuse)==Chime::Refuse);
  for(auto a:{KeyAnim::KillDone,KeyAnim::MicClose,KeyAnim::Knob,KeyAnim::BotToggle})CHECK(anims.count(int(a))==0);
}

TEST_CASE("keys: earcon wire names are the ones padlink accepts") {
  std::set<std::string> names;
#define EARCON(kind,name,a,b,c,d,peak) names.insert(#name);
#include "../xorrpad/logic/earcons-table.h"
#undef EARCON
  for(const char *n:{"accept","refuse","fill","alert","kill","liq_alarm","cooldown","tick","select","buy","sell","kill_hold","mic_open","mic_close","scan","ledger"})CHECK(names.count(n)==1);
  CHECK(names.size()==16);
}

TEST_CASE("keys: agent tap is sent on release, before the 700 ms hold") {
  KeyGesture g;g.press(1000);CHECK(g.tick(1699)==KeyGesture::None);CHECK(g.release()==KeyGesture::Tap);
  CHECK(g.release()==KeyGesture::None);CHECK_FALSE(g.held());
}
TEST_CASE("keys: agent hold fires once at 700 ms and its release never also taps") {
  KeyGesture g;g.press(0);CHECK(g.progress(350)==doctest::Approx(0.5));
  CHECK(g.tick(700)==KeyGesture::Hold);CHECK(g.tick(5000)==KeyGesture::None);CHECK(g.progress(800)==0);
  CHECK(g.release()==KeyGesture::None);
  g.press(10000);g.press(10600);CHECK(g.tick(10699)==KeyGesture::None);CHECK(g.tick(10700)==KeyGesture::Hold);
}
TEST_CASE("keys: agent hold survives the millis() wrap and cancel drops it") {
  KeyGesture g;g.press(0xffffff00u);CHECK(g.tick(0x000001bcu)==KeyGesture::Hold);
  g.press(5);g.cancel();CHECK(g.release()==KeyGesture::None);CHECK(g.tick(10000)==KeyGesture::None);
}

TEST_CASE("keys: animations run for their own length, KILL's ring until cleared") {
  KeyAnimation a;CHECK_FALSE(a.active(0));
  a.begin(KeyAnim::Confirm,100,0,0);CHECK(a.active(100));CHECK(a.progress(100)==0);CHECK(a.progress(420)==doctest::Approx(0.5));
  CHECK(a.active(739));CHECK_FALSE(a.active(740));CHECK(a.progress(10000)==1);
  a.begin(KeyAnim::Knob,0xfffffff0u,0,1);CHECK(a.active(0x100u));CHECK(a.value==1);
  a.begin(KeyAnim::KillHold,0);CHECK(a.active(1000000));a.clear();CHECK_FALSE(a.active(1));
  CHECK(easeOut(0)==0);CHECK(easeOut(1)==1);CHECK(easeOut(0.5f)>0.5f);CHECK(easeOut(-1)==0);CHECK(easeOut(2)==1);
  CHECK(std::string(keyAnimName(KeyAnim::BotToggle))=="bot_toggle");
}
TEST_CASE("keys: agent orbs keep their desk colours, and none is CONFIRM green or REFUSE red") {
  CHECK(agentTint("grid")==rgb565of(0xc79bff));CHECK(agentTint("rebalance")==rgb565of(0x5ad9e8));
  CHECK(agentTint("buy")==0);CHECK(agentTint(nullptr)==0);
  const uint16_t mint=rgb565of(0x0dd87e),red=0xfa27;std::set<uint16_t> seen;
  for(const char *a:{"momentum","grid","dca","risk","yield","rebalance"}){
    uint16_t t=agentTint(a);CHECK(t!=0);CHECK(t!=mint);CHECK(t!=red);seen.insert(t);
    int r=(t>>11)<<3,g=((t>>5)&63)<<2,b=(t&31)<<3;CAPTURE(a);
    CHECK_FALSE((g>r+60 && g>b+60));   // not a green
    CHECK_FALSE((r>g+80 && r>b+80));   // not a red
  }
  CHECK(seen.size()==6);
}
TEST_CASE("keys: KILL ring fills over two seconds, resets on release and stays empty once killed") {
  KillSwitch k;CHECK(k.killProgress(0)==0);
  k.killKey(true,1000);CHECK(k.killHeld());CHECK(k.killProgress(2000)==doctest::Approx(0.5));CHECK_FALSE(k.killDue(2999));
  k.killKey(false,2500);CHECK(k.killProgress(2600)==0);CHECK_FALSE(k.killDue(9000));
  k.killKey(true,10000);CHECK(k.killProgress(12000)==1);CHECK(k.killDue(12000));k.kill();CHECK(k.killProgress(12500)==0);
}

TEST_CASE("keys: knob click order is size, market, leverage, slippage") {
  KnobControl k;CHECK(std::string(k.name())=="size");
  k.cycle();CHECK(k.mode==KnobControl::Market);CHECK(std::string(k.name())=="market");
  k.cycle();CHECK(k.mode==KnobControl::Leverage);k.cycle();CHECK(k.mode==KnobControl::Slippage);k.cycle();CHECK(k.mode==KnobControl::Size);
}
TEST_CASE("keys: knob market mode sends one detent and never changes size") {
  KnobControl k;k.cycle();CHECK(k.turn(1,0)==1);CHECK(k.turn(-1,10)==-1);CHECK(k.turn(-1,20)==-1);
  CHECK(k.turn(3,30)==-1);CHECK(k.values[KnobControl::Size]==100);
  k.cycle();k.cycle();k.cycle();CHECK(k.mode==KnobControl::Size);CHECK(k.turn(1,5000)==101);
}

TEST_CASE("hardware desk chords leave plain keys and push-to-talk available"){
  for(const auto *id:DEFAULT_IDS) {
    CHECK(deskShortcut(id,false,false)==nullptr);
    CHECK(deskShortcut(id,true,true)==nullptr);
  }
  CHECK(std::string(deskShortcut("portfolio",true,false))=="desk:autopilot");
  CHECK(std::string(deskShortcut("buy",true,false))=="desk:perp");
  for(const auto *id:{"sell","base","scan"})CHECK(std::string(deskShortcut(id,true,false))=="desk:prediction");
  CHECK(deskShortcut("kill",true,false)==nullptr);
}
