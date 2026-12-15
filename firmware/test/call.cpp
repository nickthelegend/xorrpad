// MIT · Copyright (c) 2026 Nivesh Gajengi
// The CALL page (logic/call.h): which desk action each key sends while a strategy call is up, and its countdown.
#include "doctest.h"
#include "../xorrpad/logic/call.h"
#include "../xorrpad/logic/keys.h"
#include <cstdint>
#include <string>
using namespace xorr;

TEST_CASE("call: BUY and YES agree, SELL fades, NO skips") {
  CHECK(std::string(callKeyAction("buy"))=="desk:call_agree");
  CHECK(std::string(callKeyAction("yes"))=="desk:call_agree");
  CHECK(std::string(callKeyAction("long"))=="desk:call_agree");
  CHECK(std::string(callKeyAction("sell"))=="desk:call_fade");
  CHECK(std::string(callKeyAction("short"))=="desk:call_fade");
  CHECK(std::string(callKeyAction("no"))=="desk:call_skip");
}

TEST_CASE("call: every other key keeps its own job (KILL, MIC, agents, SCAN, PORTFOLIO)") {
  for(const char *id:{"kill","mic","momentum","grid","dca","risk","yield","rebalance","base","portfolio","fund","","BUY","yes ","desk:call_agree"})
    {CAPTURE(id);CHECK(callKeyAction(id)==nullptr);}
  CHECK(callKeyAction(nullptr)==nullptr);
  // The keys that answer a call are exactly the trade keys of the default keymap.
  for(const char *id:{"buy","yes","sell","no"}){CAPTURE(id);const KeyClass k=keyClass(id);
    CHECK((k==KeyClass::Buy || k==KeyClass::Sell || k==KeyClass::Confirm || k==KeyClass::Refuse));}
}

TEST_CASE("call: the countdown runs from the desk's seconds left and expires") {
  const uint32_t now=10000;
  const uint32_t until=callDeadline(now,45);
  CHECK(until==55000u);
  CHECK(callLive(until,now));CHECK(callSecondsLeft(until,now)==45);
  CHECK(callSecondsLeft(until,now+1)==45);CHECK(callSecondsLeft(until,now+1000)==44);
  CHECK(callLive(until,until-1));CHECK_FALSE(callLive(until,until));CHECK_FALSE(callLive(until,until+5000));
  CHECK(callSecondsLeft(until,until+5000)==0);
  CHECK_FALSE(callLive(callDeadline(now,0),now));CHECK_FALSE(callLive(callDeadline(now,-3),now));
  CHECK(callDeadline(now,100000)==now+600000u);   // never more than ten minutes
  // millis() wraps after ~49.7 days; the deadline still holds across it.
  const uint32_t late=0xFFFFF000u,u2=callDeadline(late,10);
  CHECK(callLive(u2,late+5000));CHECK_FALSE(callLive(u2,late+10000));
}
