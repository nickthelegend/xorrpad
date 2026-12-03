#pragma once
#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>
#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace xorr {
inline const char *bootOrientationHint(uint8_t rotation) {
  return rotation == 3 ? "Arrow down? Try rot 1" : "Arrow down? Try rot 3";
}

/** Offset of the separator after the desk's short agent name. */
inline size_t agentLabelEnd(const std::string &answer) {
  const auto end = answer.find(" · ");
  return end > 0 && end <= 24 ? end : std::string::npos;
}
inline std::string agentDetailText(const std::string &answer) {
  const auto end = agentLabelEnd(answer);
  if (end == std::string::npos) return "ANSWER\n" + answer;
  return answer.substr(0, end) + "\n" + answer.substr(end + sizeof(" · ") - 1);
}
struct BotDisplay {
  std::string name;
  bool on = false, hasDetail = false;
};
inline BotDisplay botDisplay(const std::string &summary) {
  const auto cut = summary.find(" BOT ");
  if (!cut || cut == std::string::npos) return {};
  const auto state = summary.substr(cut + 5);
  const auto detail = state.find(" · ");
  const auto status = state.substr(0, detail);
  if (status != "ON" && status != "OFF") return {};
  return {summary.substr(0, cut), status == "ON", detail != std::string::npos && detail + 4 < state.size()};
}
struct Fund { bool visible=false; std::string address,uri,cluster; };
struct PortfolioRow { std::string symbol; double amount=0,usd=0; bool hasUsd=false; };
struct Portfolio {
  bool visible=false,hasTotal=false; double totalUsd=0;
  std::string cluster,message; std::vector<PortfolioRow> rows;
};
constexpr uint16_t rgb565(uint32_t rgb) {
  return uint16_t(((rgb >> 8) & 0xf800) | ((rgb >> 5) & 0x07e0) | ((rgb >> 3) & 0x001f));
}
constexpr uint16_t night = rgb565(0x030304), ink = rgb565(0xf3f0e8),
  lime = rgb565(0xc8f53c), mint = rgb565(0x0dd87e),
  cobalt = rgb565(0x2f5bff), lavender = rgb565(0xb7a6ff);

inline bool confirmationVisible(bool online,bool pending,bool factory,bool killed,bool updating,bool error,bool pairing,bool tiltBlocked=false,bool tiltAllowed=false) {
  return online && pending && !factory && !killed && !updating && !error && !pairing && (!tiltBlocked || tiltAllowed);
}

// Fixed-width pages keep every character, including long words and line breaks.
inline std::vector<std::string> replyLines(const std::string &s, size_t columns = 24) {
  std::vector<std::string> lines;
  if (!columns) return lines;
  size_t start=0;
  while(start<s.size()) {
    size_t newline=s.find('\n',start);
    size_t end=std::min(start+columns,s.size());
    bool hard=newline!=std::string::npos && newline<end;
    if(hard)end=newline;
    else if(end<s.size()) {
      size_t space=s.rfind(' ',end-1);
      if(space!=std::string::npos && space>=start)end=space+1;
    }
    lines.push_back(s.substr(start,end-start));
    start=end+(hard?1:0);
  }
  return lines;
}
inline size_t replyPages(size_t lines) { return std::max(size_t(1), (lines + 7) / 8); }
inline size_t replyPage(uint32_t now, uint32_t started, size_t lines) {
  return (uint32_t(now - started) / 6000) % replyPages(lines);
}
/** Pack words into measured lines. Keep a long identifier whole unless an underscore offers a break. */
template<class Measure>
inline std::vector<std::string> detailLines(const std::string &body, int width, Measure measure) {
  std::vector<std::string> lines;
  std::string line;
  size_t pos = 0;
  while (pos < body.size()) {
    if (body[pos] == '\n') { lines.push_back(line); line.clear(); ++pos; continue; }
    if (body[pos] == ' ') { ++pos; continue; }
    const size_t end = body.find_first_of(" \n", pos);
    std::string word = body.substr(pos, end - pos);
    pos = end == std::string::npos ? body.size() : end;
    if (!line.empty() && measure(line + " " + word) > width) {
      lines.push_back(line); line.clear();
    }
    while (measure(word) > width) {
      size_t cut = word.rfind('_');
      while (cut != std::string::npos && measure(word.substr(0,cut+1)) > width)
        cut = cut ? word.rfind('_',cut-1) : std::string::npos;
      if (cut == std::string::npos) break;
      lines.push_back(word.substr(0,cut+1)); word.erase(0,cut+1);
    }
    if (!line.empty()) line += " ";
    line += word;
  }
  if (!line.empty()) lines.push_back(line);
  return lines;
}
inline std::string budgetAmount(double usd) {
  if (!std::isfinite(usd) || usd < 0) return "--";
  char amount[48];
  snprintf(amount, sizeof amount, std::floor(usd) == usd ? "%.0f" : "%.2f", usd);
  return amount;
}

struct DisplayPnl { int direction; std::string amount; };
inline DisplayPnl displayPnl(double value) {
  if (!std::isfinite(value)) return {0, "$--"};
  char cents[64];
  std::snprintf(cents, sizeof cents, "%.2f", std::fabs(value));
  if (std::string(cents) == "0.00") return {0, "$0.00"};
  return {value < 0 ? -1 : 1, std::string(value < 0 ? "-$" : "+$") + cents};
}
/** A price as the pad shows it: two decimals from $1 up, four significant figures below. The desk sends the
 * feed's own decimal string (70.1535792335079) inside the trusted fields the fingerprint covers; only the
 * drawn copy is rounded, and anything that is not a positive finite number is shown as sent. */
inline std::string displayPrice(const std::string &raw) {
  char *end=nullptr; const double v=std::strtod(raw.c_str(),&end);
  if(raw.empty() || !end || *end || !std::isfinite(v) || v<=0) return raw;
  char buf[48];
  if(v>=1) std::snprintf(buf,sizeof buf,"%.2f",v);
  else {
    int decimals=3-int(std::floor(std::log10(v)));
    decimals=std::max(0,std::min(decimals,12));
    std::snprintf(buf,sizeof buf,"%.*f",decimals,v);
  }
  return buf;
}
/** Only remove insignificant trailing digits from the existing displayed precision. */
inline std::string displayFee(const std::string &raw) {
  auto drawn = displayPrice(raw);
  if (drawn.find('.') != std::string::npos && drawn.find_first_not_of("0123456789.") == std::string::npos) {
    while (!drawn.empty() && drawn.back() == '0') drawn.pop_back();
    if (!drawn.empty() && drawn.back() == '.') drawn.pop_back();
  }
  return drawn;
}
/** The one-line status row (size-2 font, `columns` wide) shows a key's answer. One that does not fit scrolls as a
 * marquee in the same row and font instead of being cut with "...": it holds `holdMs`, moves one character every
 * `stepMs`, then holds on its last characters. labelHoldMs() keeps a long answer up long enough to be read. */
constexpr uint32_t marqueeHoldMs=900, marqueeStepMs=110;
inline std::string marquee(const std::string &s, size_t columns, uint32_t elapsedMs) {
  if(s.size()<=columns || !columns) return s;
  const size_t room=s.size()-columns;
  size_t offset=elapsedMs<=marqueeHoldMs?0:size_t((elapsedMs-marqueeHoldMs)/marqueeStepMs);
  return s.substr(std::min(offset,room),columns);
}
inline uint32_t labelHoldMs(size_t length, uint32_t baseMs, size_t columns=24) {
  if(length<=columns) return baseMs;
  return std::max<uint32_t>(baseMs, marqueeHoldMs + uint32_t(length-columns)*marqueeStepMs + 1500);
}
/** The LVGL pad scrolls a row by pixels (src/ui/xp_ui.c xp_marquee: hold, then 8 px every marqueeStepMs, then hold on
 * the end). An answer `textPx` wide in a `boxPx` row stays up long enough to reach its end and be read there. */
constexpr int marqueeStepPx=8;
inline uint32_t labelHoldPx(int textPx, int boxPx, uint32_t baseMs) {
  if(textPx<=boxPx || boxPx<=0) return baseMs;
  const uint32_t steps=uint32_t((textPx-boxPx+marqueeStepPx-1)/marqueeStepPx);
  return std::max<uint32_t>(baseMs, marqueeHoldMs + steps*marqueeStepMs + 1500);
}
/** ASCII for the punctuation the desk sends (the panel font is ASCII only). nullptr: not one we know. */
inline const char *asciiFor(long cp) {
  switch (cp) {
    case 0x00B7: case 0x2022: return " - ";            // middot, bullet
    case 0x2014: case 0x2013: return "-";              // em / en dash
    case 0x2018: case 0x2019: return "'";
    case 0x201C: case 0x201D: return "\"";
    case 0x2026: return "...";
    case 0x2192: return "->";
    case 0x2713: case 0x2714: return "YES";            // ✓: "press YES", the key's own name
    case 0x2717: case 0x2715: return "NO";             // ✗
    case 0x00B1: return "+/-";                         // ±
    default: return nullptr;
  }
}
/** The venues a desk note says need setup ("Phoenix: Setup required: …; Jupiter Perps: Setup required: …"): the
 * pad's main screens say only how many, and the note itself is the detail page. */
inline std::vector<std::string> setupVenues(const std::string &note) {
  std::vector<std::string> out;
  size_t start = 0;
  while (start < note.size()) {
    size_t end = note.find("; ", start);
    if (end == std::string::npos) end = note.size();
    const std::string part = note.substr(start, end - start);
    const size_t colon = part.find(": Setup required");
    if (colon != std::string::npos && colon > 0) out.push_back(part.substr(0, colon));
    start = end + 2;
  }
  return out;
}
inline std::string setupChip(const std::string &note) {
  const size_t n = setupVenues(note).size();
  return n ? std::to_string(n) + (n == 1 ? " venue needs setup" : " venues need setup") : std::string();
}
/** KILL's desk summary "STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 1 RULE, 0 HIRES" as one short row "1 bot · 1 rule · 0
 * hires"; empty when the desk sent something else. */
inline std::string stoppedRow(const std::string &stopped) {
  auto count = [&](const char *word, long &n) {
    const size_t at = stopped.find(word);
    if (at == std::string::npos || at < 1 || stopped[at - 1] < '0' || stopped[at - 1] > '9') return false;
    size_t b = at - 1; while (b > 0 && stopped[b - 1] >= '0' && stopped[b - 1] <= '9') b--;
    n = std::strtol(stopped.c_str() + b, nullptr, 10);
    return true;
  };
  long bots = 0, rules = 0, hires = 0;
  if (stopped.rfind("STOPPED:", 0) != 0 || !count(" BOT", bots) || !count(" RULE", rules) || !count(" HIRE", hires)) return {};
  auto n = [](long k, const char *w) { return std::to_string(k) + " " + w + (k == 1 ? "" : "s"); };
  return n(bots, "bot") + " \xC2\xB7 " + n(rules, "rule") + " \xC2\xB7 " + n(hires, "hire");
}
/** The punctuation the pad's own fonts (src/fonts, Inter) carry beyond ASCII: the desk's middots, dashes, ellipsis,
 * arrows, ± and ✓ / ✗ are drawn as themselves. */
inline bool padGlyph(long cp) {
  if (cp >= 0x20 && cp < 0x7F) return true;
  switch (cp) {
    case 0x00B7: case 0x00B1: case 0x00D7: case 0x2022: case 0x2014: case 0x2013: case 0x2026: case 0x2192:
    case 0x2191: case 0x2193: case 0x2264: case 0x2265: case 0x2713: case 0x2717: case 0x2018: case 0x2019:
    case 0x201C: case 0x201D: case 0x2248: case 0x2212: return true;
    default: return false;
  }
}
/** Desk text as the pad's fonts can draw it: what the font has stays as sent, what it lacks folds to the ASCII above
 * (or '?'), and control bytes become spaces. Never drops a character silently. */
inline std::string glyphFold(const std::string &in) {
  std::string out;
  out.reserve(in.size());
  const size_t n = in.size();
  for (size_t i = 0; i < n; i++) {
    const unsigned char ch = (unsigned char)in[i];
    if (ch < 0x80) { out += (ch >= 0x20 && ch < 0x7F) ? char(ch) : ' '; continue; }
    const size_t extra = ch >= 0xF0 ? 3 : ch >= 0xE0 ? 2 : ch >= 0xC0 ? 1 : 0;
    long cp = ch & (0x7F >> (extra + 1));
    size_t k = 1;
    for (; k <= extra && i + k < n && ((unsigned char)in[i + k] & 0xC0) == 0x80; k++) cp = (cp << 6) | ((unsigned char)in[i + k] & 0x3F);
    if (!extra || k <= extra) { out += '?'; i += k - 1; continue; }  // a stray or cut-off byte sequence
    if (padGlyph(cp)) out.append(in, i, extra + 1);
    else if (const char *t = asciiFor(cp)) out += t;
    else out += '?';
    i += extra;
  }
  return out;
}
} // namespace xorr
