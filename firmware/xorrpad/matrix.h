#pragma once
#include <Arduino.h>
#include "config.h"

// 4×4 scan, no diodes, INPUT_PULLUP rows + one column driven LOW at a time.
// Per-key debounce.
//
// The switches are not wired in the cells agents.h's KEYMAP (and the desk keymap, the 3D model and the
// safety cell list) give each cap, so every edge is translated from the physical switch to that cap's
// logical cell before anything else sees it. Measured 2026-12-16 with firmware/keytest on the pad as
// built, all 14 switches pressed and heard (keytest scans COL_PINS reversed, so its column c is 3 - c
// here). Before this table ↑ BUY sent NO, ✓ YES sent BUY, ↓ SELL sent YES and ✗ NO sent SCAN.
// Physical (row, col in COL_PINS order) → logical r*4+c; -1 = no switch on that crossing.
static const int8_t PHYS_TO_CELL[MATRIX_ROWS][MATRIX_COLS] = {
  // C0 · GPIO 18          C1 · GPIO 17         C2 · GPIO 8          C3 · GPIO 14
  { -1,                    0*4+2 /* DCA */,     0*4+1 /* GRID */,    0*4+0 /* MOMENTUM */ },   // R0 · GPIO 10
  { 1*4+2 /* REBALANCE */, 1*4+1 /* YIELD */,   1*4+0 /* RISK */,    2*4+3 /* SCAN */ },       // R1 · GPIO 11
  { 2*4+2 /* BUY */,       3*4+2 /* SELL */,    2*4+1 /* YES */,     2*4+0 /* NO */ },         // R2 · GPIO 12
  { -1,                    3*4+3 /* PORTFOLIO */, 3*4+1 /* MIC */,   3*4+0 /* KILL */ },       // R3 · GPIO 13
};
/** The physical switch behind a logical cell (for raw reads at boot); false if no switch sits there. */
inline bool physicalOf(int lr, int lc, uint8_t &pr, uint8_t &pc) {
  for (uint8_t r = 0; r < MATRIX_ROWS; r++) for (uint8_t c = 0; c < MATRIX_COLS; c++)
    if (PHYS_TO_CELL[r][c] == lr * 4 + lc) { pr = r; pc = c; return true; }
  return false;
}
class Matrix {
public:
  const char* name[MATRIX_ROWS][MATRIX_COLS] = {
    { "K1", "K2", "K3", "--" },
    { "K4", "K5", "K6", "K7" },
    { "K8", "K9", "K10","K11"},
    { "K12","K13","K14","--" }
  };
  bool held[MATRIX_ROWS][MATRIX_COLS] = {{false}};

  void begin() {
    for (uint8_t c = 0; c < MATRIX_COLS; c++) {
      pinMode(COL_PINS[c], OUTPUT);
      digitalWrite(COL_PINS[c], HIGH);
    }
    for (uint8_t r = 0; r < MATRIX_ROWS; r++)
      pinMode(ROW_PINS[r], INPUT_PULLUP);
  }

  // Call every loop. onChange(r,c,pressed) fires on debounced edges.
  void scan(void (*onChange)(uint8_t, uint8_t, bool)) {
    for (uint8_t c = 0; c < MATRIX_COLS; c++) {
      digitalWrite(COL_PINS[c], LOW);
      delayMicroseconds(5);
      for (uint8_t r = 0; r < MATRIX_ROWS; r++) {
        bool pressed = (digitalRead(ROW_PINS[r]) == LOW);
        if (pressed != _last[r][c]) { _t[r][c] = millis(); _last[r][c] = pressed; }
        if (millis() - _t[r][c] > DEBOUNCE_MS && pressed != held[r][c]) {
          held[r][c] = pressed;
          const int8_t cell = PHYS_TO_CELL[r][c];
          if (onChange && cell >= 0) onChange(cell / MATRIX_COLS, cell % MATRIX_COLS, pressed);
        }
      }
      digitalWrite(COL_PINS[c], HIGH);
    }
  }

private:
  static const uint16_t DEBOUNCE_MS = 15;
  bool     _last[MATRIX_ROWS][MATRIX_COLS] = {{false}};
  uint32_t _t[MATRIX_ROWS][MATRIX_COLS]    = {{0}};
};
