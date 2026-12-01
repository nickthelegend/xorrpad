#!/bin/sh
set -eu
# The desk's pad mirror (desk/app/public/firmware-screen.{js,wasm}): firmware-screen.cpp, the firmware's own ui.h,
# the pad's kit, fonts and art, and LVGL 9.2 with firmware/lv_conf.h, compiled to WebAssembly.
# EMSDK is an installation directory, never a key or credential.
: "${EMSDK:?Setup required: EMSDK directory containing upstream/emscripten}"
: "${LVGL:=$HOME/Documents/Arduino/libraries/lvgl}"
cd "$(dirname "$0")/../.."
EM="$EMSDK/upstream/emscripten"
B=firmware/build/wasm-screen
mkdir -p "$B" desk/app/public
FLAGS="-Oz -w -ffp-contract=off -DLV_CONF_INCLUDE_SIMPLE -Ifirmware -I$LVGL"
objs=""
for c in $(find "$LVGL/src" -name '*.c') firmware/xorrpad/src/ui/*.c firmware/xorrpad/src/fonts/*.c firmware/xorrpad/src/art/*.c; do
  o="$B/$(printf '%s' "$c" | tr '/ ' '__').o"
  [ "$o" -nt "$c" ] || "$EM/emcc" $FLAGS -c "$c" -o "$o"
  objs="$objs $o"
done
"$EM/em++" -std=c++17 $FLAGS -DARDUINO=10819 -Itools/uipreview/shim -I"$HOME/Documents/Arduino/libraries/ArduinoJson/src" \
 tools/uipreview/firmware-screen.cpp $objs \
 -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 \
 -sEXPORTED_FUNCTIONS='["_screen_reset","_screen_set","_screen_close","_screen_chart","_screen_render"]' \
 -sEXPORTED_RUNTIME_METHODS='["ccall","HEAPU16"]' -o desk/app/public/firmware-screen.js
