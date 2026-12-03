# Render the pad's real screens as PNGs, on this machine.
#
# Compiles firmware/xorrpad/ui.h (the file the ESP32 runs) with the same LVGL 9.2 library, firmware/lv_conf.h,
# the pad's kit (src/ui), fonts (src/fonts) and art (src/art), against the Arduino shim in shim/. No board required.
#
#   make            build preview and keyframes
#   make shots      build and render into out/
#   make open       render and open the folder (macOS)

LVGL ?= $(HOME)/Documents/Arduino/libraries/lvgl
JSON ?= $(HOME)/Documents/Arduino/libraries/ArduinoJson/src
OUT ?= out
SCALE ?= 2
B = build
FW = ../../firmware/xorrpad

CC ?= cc
CXX ?= c++
LVFLAGS = -DLV_CONF_INCLUDE_SIMPLE -I../../firmware -I$(LVGL)
# no fused multiply-add: the WASM build (build-web-screen.sh) must round every float the same way
CFLAGS = -O1 -w -ffp-contract=off $(LVFLAGS)
CXXFLAGS = -std=c++17 -O1 -w -ffp-contract=off -DARDUINO=10819 -Ishim -I$(JSON) $(LVFLAGS)

LVGL_SRC := $(shell find $(LVGL)/src -name '*.c')
LVGL_OBJ := $(patsubst $(LVGL)/%.c,$(B)/lvgl/%.o,$(LVGL_SRC))
PAD_SRC := $(wildcard $(FW)/src/ui/*.c) $(wildcard $(FW)/src/fonts/*.c) $(wildcard $(FW)/src/art/*.c)
PAD_OBJ := $(patsubst $(FW)/src/%.c,$(B)/pad/%.o,$(PAD_SRC))
UI_DEPS = shim/Arduino.h lvhost.h png.h $(FW)/ui.h $(FW)/padstate.h $(FW)/logic/presentation.h $(FW)/logic/key-anim.h $(FW)/src/ui/xp_ui.h $(FW)/src/art/xp_art.h

all: preview keyframes

$(B)/liblvgl.a: $(LVGL_OBJ)
	@ar rcs $@ $^
$(B)/lvgl/%.o: $(LVGL)/%.c ../../firmware/lv_conf.h
	@mkdir -p $(dir $@)
	@$(CC) $(CFLAGS) -c -o $@ $<
$(B)/pad/%.o: $(FW)/src/%.c ../../firmware/lv_conf.h $(FW)/src/ui/xp_ui.h $(FW)/src/art/xp_art.h
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -c -o $@ $<

preview: preview.cpp $(UI_DEPS) $(PAD_OBJ) $(B)/liblvgl.a ../../firmware/xorrpad/logic/portfolio.h ../../firmware/xorrpad/logic/fund.h ../../firmware/xorrpad/logic/perps.h ../../firmware/xorrpad/logic/perps-state.h
	$(CXX) $(CXXFLAGS) -o $@ preview.cpp $(PAD_OBJ) $(B)/liblvgl.a

# Per-key animation frames from real desk records (tools/padsim/keys-capture.mjs).
keyframes: keyframes.cpp $(UI_DEPS) $(PAD_OBJ) $(B)/liblvgl.a ../../firmware/xorrpad/presentation.h
	$(CXX) $(CXXFLAGS) -o $@ keyframes.cpp $(PAD_OBJ) $(B)/liblvgl.a

# The desk's 3D pad and mirror tests compare this native build of firmware-screen.cpp with the shipped WASM.
screen-native: firmware-screen.cpp $(FW)/presentation.h $(UI_DEPS) $(PAD_OBJ) $(B)/liblvgl.a
	$(CXX) $(CXXFLAGS) -DSCREEN_NATIVE_TEST -o $@ firmware-screen.cpp $(PAD_OBJ) $(B)/liblvgl.a

shots: preview
	@./preview $(OUT) $(SCALE)

open: shots
	@open $(OUT)

clean:
	rm -rf preview preview.dSYM keyframes screen-native $(OUT) $(B)

.PHONY: all shots open clean
