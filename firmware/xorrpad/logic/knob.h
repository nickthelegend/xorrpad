#pragma once
#include "safety.h"
namespace xorr {
class KnobControl {
  bool turned=false;
  uint32_t last=0;
public:
  // Market scrolls the market in hand; the desk owns the list, so its value is
  // only the last detent (+1/-1) sent, never an index the pad could get wrong.
  enum Mode {Size,Leverage,Slippage,Market};
  Mode mode=Size;
  double values[4]={100,1,50,0};
  // Size -> Market -> Leverage -> Slippage -> Size: the two settings a trade
  // needs most are one click apart.
  void cycle(){static const Mode next[4]={Market,Slippage,Size,Leverage};mode=next[mode];}
  const char *name()const{return mode==Size?"size":mode==Leverage?"leverage":mode==Slippage?"slippage":"market";}
  double turn(int delta,uint32_t now) {
    if(delta!=1 && delta!=-1)return values[mode];
    if(mode==Market){turned=true;last=now;return values[Market]=delta;}
    uint32_t interval=turned?uint32_t(now-last):1000;
    turned=true;last=now;
    return values[mode]=knob(values[mode],delta,interval,1,mode==Size?1000000:mode==Leverage?100:5000);
  }
};
class Encoder {
  int prev=0,accum=0;
public:
  void begin(int state){prev=state&3;accum=0;}
  int sample(int state) {
    state&=3;
    if((prev^state)==3) {prev=state;accum=0;return 0;}
    static const int8_t table[16]={0,-1,1,0,1,0,0,-1,-1,0,0,1,0,1,-1,0};
    accum+=table[(prev<<2)|state];prev=state;
    if(std::abs(accum)<4)return 0;
    int delta=accum>0?1:-1;accum=0;return delta;
  }
};
class KnobButton {
  bool raw=false,pressed=false,talking=false;
  uint32_t changed=0;
  Hold hold;
public:
  enum Event {None,Click,TalkStart,TalkEnd};
  Event sample(bool down,uint32_t now) {
    if(down!=raw){raw=down;changed=now;}
    if(uint32_t(now-changed)>=20 && pressed!=raw) {
      pressed=raw;
      if(pressed)hold.press(now);
      else {
        hold.release();
        if(talking){talking=false;return TalkEnd;}
        return Click;
      }
    }
    // Do not start PTT during release debounce.
    if(raw && hold.ready(now,600)){talking=true;return TalkStart;}
    return None;
  }
};
}
