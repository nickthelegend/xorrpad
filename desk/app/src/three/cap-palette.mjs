/**
 * xorrpad keycaps in one blue family (Nick, Nov 21): ice caps with cobalt legends on the trade keys, cobalt caps for
 * Buy and two agent keys, one sky cap, navy caps behind. No pink, orange, purple, lavender or lime. Values are sRGB
 * hex; glTF base colours are linear, so `linearFactor` converts. Geometry and the screen are untouched.
 */
const ICE = { cap: "#E9EFFF", legend: "#1650D0" };
const COBALT = { cap: "#1650D0", legend: "#EEF3FF" };
const SKY = { cap: "#4F8BF5", legend: "#0B1A45" };
const NAVY = { cap: "#102048", legend: "#8DB4FF" };

export const CAP_PALETTE = {
  buy: COBALT,
  grid: COBALT,
  yield: COBALT,
  risk: SKY,
  sell: ICE,
  yes: ICE,
  no: ICE,
  portfolio: ICE,
  mic: ICE,
  kill: ICE,
  dca: NAVY,
  momentum: NAVY,
  rebalance: NAVY,
  base: NAVY,
};

/** The sRGB hex for a cap or legend material ("buy-mat", "buy-legend-mat"), or undefined for any other part. */
export function capColor(materialName) {
  const m = /^([a-z]+)(-legend)?-mat$/.exec(materialName || "");
  const entry = m && CAP_PALETTE[m[1]];
  return entry ? (m[2] ? entry.legend : entry.cap) : undefined;
}

/** `#RRGGBB` to a linear glTF baseColorFactor. */
export function linearFactor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255), 1];
}
