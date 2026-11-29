# Render the pad's real screens as PNGs, on this machine.
#
# Compiles firmware/xorrpad/ui.h — the file the ESP32 runs — against
# Adafruit_GFX and the shim in shim/. No board required.
#
#   make            build
#   make shots      build and render into out/
#   make open       render and open the folder (macOS)

GFX ?= $(HOME)/Documents/Arduino/libraries/Adafruit_GFX_Library
OUT ?= out
SCALE ?= 2

CXX ?= c++
JSON ?= $(HOME)/Documents/Arduino/libraries/ArduinoJson/src
CXXFLAGS = -std=c++17 -O1 -w -DARDUINO=10819 -Ishim -I$(GFX) -I$(JSON)

SRC = preview.cpp $(GFX)/Adafruit_GFX.cpp

preview: $(SRC) shim/Arduino.h shim/qrcode.h vendor/qrcode/qrcodegen.c vendor/qrcode/qrcodegen.h ../../firmware/xorrpad/ui.h ../../firmware/xorrpad/padstate.h ../../firmware/xorrpad/logic/portfolio.h ../../firmware/xorrpad/logic/fund.h ../../firmware/xorrpad/logic/perps.h ../../firmware/xorrpad/logic/perps-state.h
	@test -d "$(GFX)" || { echo "Adafruit_GFX not found at $(GFX) — set GFX=/path/to/Adafruit_GFX_Library"; exit 1; }
	$(CXX) $(CXXFLAGS) -o $@ $(SRC)

# Per-key animation frames from real desk records (tools/padsim/keys-capture.mjs).
keyframes: keyframes.cpp png.h shim/Arduino.h ../../firmware/xorrpad/ui.h ../../firmware/xorrpad/presentation.h ../../firmware/xorrpad/padstate.h ../../firmware/xorrpad/logic/key-anim.h
	@test -d "$(GFX)" || { echo "Adafruit_GFX not found at $(GFX) — set GFX=/path/to/Adafruit_GFX_Library"; exit 1; }
	$(CXX) $(CXXFLAGS) -o $@ keyframes.cpp $(GFX)/Adafruit_GFX.cpp

shots: preview
	@./preview $(OUT) $(SCALE)

open: shots
	@open $(OUT)

clean:
	rm -rf preview preview.dSYM keyframes $(OUT)

.PHONY: shots open clean
