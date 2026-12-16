// MIT · Copyright (c) 2026 Nivesh Gajengi
// What a key press looks and sounds like on the pad, decided from its action id.
//
// Pure logic: no Arduino, no GFX. ui.h draws the animation this describes and
// audio.h plays the earcon; firmware/test/keys.cpp proves the mapping, the agent
// tap/hold gesture and the animation clock natively. docs/KEYS.md is the table.
#pragma once
#include <algorithm>
#include <cstdint>
#include <cstring>
#include "earcons.h"
#include "key-anim.h"
namespace xorr {

// Keys are classified by the action id POST /key receives, not by matrix cell:
// a desk keymap push turns every remappable key into ROLE_ACTION, so the id is
// the only thing that still says what the key does.
enum class KeyClass : uint8_t { Agent, Buy, Sell, Confirm, Refuse, Kill, Scan, Portfolio, Mic, Other };

inline bool agentAction(const char *id) {
  if(!id)return false;
  for(const char *a:{"momentum","grid","dca","risk","yield","rebalance"})if(!strcmp(id,a))return true;
  return false;
}
inline KeyClass keyClass(const char *id) {
  if(!id || !*id)return KeyClass::Other;
  if(agentAction(id))return KeyClass::Agent;
  if(!strcmp(id,"buy") || !strcmp(id,"long"))return KeyClass::Buy;
  if(!strcmp(id,"sell") || !strcmp(id,"short"))return KeyClass::Sell;
  if(!strcmp(id,"yes"))return KeyClass::Confirm;
  if(!strcmp(id,"no"))return KeyClass::Refuse;
  if(!strcmp(id,"kill"))return KeyClass::Kill;
  if(!strcmp(id,"base") || !strcmp(id,"scan"))return KeyClass::Scan;
  if(!strcmp(id,"portfolio") || !strcmp(id,"fund"))return KeyClass::Portfolio;
  if(!strcmp(id,"mic"))return KeyClass::Mic;
  return KeyClass::Other;
}
inline const char *deskShortcut(const char *id,bool knobDown,bool recording) {
  // A key the desk keymap binds straight to a desk page ("desk:perp", "desk:prediction", "desk:books",
  // "desk:autopilot") opens it with one press: the Dec 16 pad's knob is broken, so knob+key can't be held.
  if(id && !recording && !strncmp(id,"desk:",5) && id[5])return id;
  if(!knobDown || recording || !id)return nullptr;
  if(!strcmp(id,"portfolio"))return "desk:autopilot";
  if(!strcmp(id,"buy"))return "desk:perp";
  if(!strcmp(id,"sell") || !strcmp(id,"base") || !strcmp(id,"scan"))return "desk:prediction";
  return nullptr;
}

// The earcon a key plays when its press is sent. KILL and MIC have two phases
// each (hold/done, open/close) and choose them at the call site.
inline Chime keyChime(KeyClass k) {
  switch(k) {
    case KeyClass::Agent: return Chime::Select;
    case KeyClass::Buy: return Chime::Buy;
    case KeyClass::Sell: return Chime::Sell;
    case KeyClass::Confirm: return Chime::Accept;
    case KeyClass::Refuse: return Chime::Refuse;
    case KeyClass::Kill: return Chime::KillHold;
    case KeyClass::Scan: return Chime::Scan;
    case KeyClass::Portfolio: return Chime::Ledger;
    case KeyClass::Mic: return Chime::MicOpen;
    default: return Chime::Select;
  }
}

// An agent key is tapped to select that bot and run its evaluator, and held to
// start or stop the bot. The tap is sent on release, so a hold never also taps.
class KeyGesture {
  bool down=false,fired=false;uint32_t since=0;
public:
  static constexpr uint32_t holdMs=700;
  enum Event {None,Tap,Hold};
  void press(uint32_t now){if(!down){down=true;fired=false;since=now;}}
  Event release(){bool was=down && !fired;down=false;fired=false;return was?Tap:None;}
  Event tick(uint32_t now){if(!down || fired || uint32_t(now-since)<holdMs)return None;fired=true;return Hold;}
  void cancel(){down=false;fired=false;}
  bool held()const{return down;}
  float progress(uint32_t now)const{return down && !fired?std::min(1.f,float(uint32_t(now-since))/holdMs):0.f;}
};

inline KeyAnim keyAnimFor(KeyClass k) {
  switch(k) {
    case KeyClass::Agent: return KeyAnim::Select;
    case KeyClass::Buy: return KeyAnim::Buy;
    case KeyClass::Sell: return KeyAnim::Sell;
    case KeyClass::Confirm: return KeyAnim::Confirm;
    case KeyClass::Refuse: return KeyAnim::Refuse;
    case KeyClass::Kill: return KeyAnim::KillHold;
    case KeyClass::Scan: return KeyAnim::Scan;
    case KeyClass::Portfolio: return KeyAnim::Portfolio;
    case KeyClass::Mic: return KeyAnim::MicOpen;
    default: return KeyAnim::Select;
  }
}
}
