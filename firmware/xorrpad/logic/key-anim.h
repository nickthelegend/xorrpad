// MIT · Copyright (c) 2026 Nivesh Gajengi
// The pad's per-key animation clock. No dependencies, so padstate.h, the native
// renderer and the WASM mirror all compile it. ui.h draws it; logic/keys.h picks it.
#pragma once
#include <algorithm>
#include <cstdint>
#include <cstring>
namespace xorr {
// One short on-screen animation per key class. KillHold has no fixed length: it
// is drawn from the KILL key's live hold progress and ends on release or latch.
enum class KeyAnim : uint8_t { None, Select, Buy, Sell, Confirm, Refuse, KillHold, KillDone, Scan, Portfolio, MicOpen, MicClose, Knob, BotToggle };
inline uint32_t keyAnimMs(KeyAnim a) {
  switch(a) {
    case KeyAnim::Select: return 560;
    case KeyAnim::Buy: case KeyAnim::Sell: return 520;
    case KeyAnim::Confirm: return 640;
    case KeyAnim::Refuse: return 480;
    case KeyAnim::KillHold: return 2000;
    case KeyAnim::KillDone: return 900;
    case KeyAnim::Scan: return 960;
    case KeyAnim::Portfolio: return 600;
    case KeyAnim::MicOpen: case KeyAnim::MicClose: return 420;
    case KeyAnim::Knob: return 320;
    case KeyAnim::BotToggle: return 700;
    default: return 0;
  }
}
inline const char *keyAnimName(KeyAnim a) {
  static const char *names[]={"none","select","buy","sell","confirm","refuse","kill_hold","kill_done","scan","portfolio","mic_open","mic_close","knob","bot_toggle"};
  return names[std::min<unsigned>(unsigned(a),13)];
}
// Each agent's orb colour on screen: the desk's agent orbs (renderer AGENTS c1),
// in RGB565. YIELD's desk orb is green; on the pad it is lime, because green
// (mint) means CONFIRM and red means REFUSE/KILL and nothing else.
constexpr uint16_t rgb565of(uint32_t rgb){return uint16_t(((rgb>>8)&0xf800)|((rgb>>5)&0x07e0)|((rgb>>3)&0x001f));}
inline uint16_t agentTint(const char *id) {
  if(!id)return 0;
  struct T{const char *id;uint32_t rgb;};
  static const T tints[]={{"momentum",0x5b93ff},{"grid",0xc79bff},{"dca",0xf0be55},{"risk",0xb58cff},{"yield",0xc8f53c},{"rebalance",0x5ad9e8}};
  for(const auto &t:tints)if(!strcmp(id,t.id))return rgb565of(t.rgb);
  return 0;
}
struct KeyAnimation {
  KeyAnim kind=KeyAnim::None;uint32_t start=0;uint16_t tint=0;int value=0;
  void begin(KeyAnim k,uint32_t now,uint16_t color=0,int v=0){kind=k;start=now;tint=color;value=v;}
  void clear(){kind=KeyAnim::None;}
  bool active(uint32_t now)const{return kind!=KeyAnim::None && (kind==KeyAnim::KillHold || uint32_t(now-start)<keyAnimMs(kind));}
  // 0 at the press, 1 at the end; KillHold reports elapsed hold time against two seconds.
  float progress(uint32_t now)const{uint32_t d=keyAnimMs(kind);return d?std::min(1.f,float(uint32_t(now-start))/d):1.f;}
};
inline float easeOut(float t){t=std::clamp(t,0.f,1.f);float u=1-t;return 1-u*u*u;}
}
