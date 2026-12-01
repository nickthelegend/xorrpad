#!/bin/sh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# LVGL's Arduino build reads <Arduino libraries>/lv_conf.h, one file for every sketch on this machine. The pad's
# firmware/lv_conf.h is byte for byte the configuration Nick's other LVGL device (the Orak shell) already installs
# there, so the two share it. This installs it when it is missing and refuses to overwrite a different one.
set -eu
cd "$(dirname "$0")"
LIBS="$(arduino-cli config get directories.user)/libraries"
if [ ! -f "$LIBS/lv_conf.h" ]; then cp lv_conf.h "$LIBS/lv_conf.h"; echo "installed $LIBS/lv_conf.h"; exit 0; fi
if cmp -s lv_conf.h "$LIBS/lv_conf.h"; then echo "lv_conf.h: installed copy matches"; exit 0; fi
echo "Setup required: $LIBS/lv_conf.h differs from firmware/lv_conf.h; another LVGL project owns it. Compare them first." >&2
exit 1
