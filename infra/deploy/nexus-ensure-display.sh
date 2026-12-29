#!/usr/bin/env bash
# ==============================================================================
# Project Nexus - Event-Driven X11 Virtual Monitor Guard (Zero Polling!)
# Ensures RustDesk always has an active X11 RandR 1.5 display even when an
# external HDMI TV is turned off/unplugged and built-in eDP is disabled.
# Triggered ONLY on boot and real kernel DRM hotplug events (NEVER polled in a
# timer loop, avoiding XGrabServer/xfwm4 deadlocks on amdgpu).
# ==============================================================================

set -euo pipefail

export DISPLAY="${DISPLAY:-:0}"
export XAUTHORITY="${XAUTHORITY:-/home/${TARGET_USER:-user}/.Xauthority}"

# Use --listmonitors (reads cached RandR 1.5 state without forcing a DRM hardware probe)
MON_OUT="$(timeout 3 xrandr --listmonitors 2>/dev/null || true)"
if [[ -z "${MON_OUT}" ]]; then
  exit 0
fi

HAS_VIRTUAL="$(echo "${MON_OUT}" | grep -c 'NexusVirtual' || true)"
REAL_COUNT="$(echo "${MON_OUT}" | tail -n +2 | grep -v 'NexusVirtual' | grep -c '[^[:space:]]' || true)"

if [[ "${REAL_COUNT}" -eq 0 && "${HAS_VIRTUAL}" -eq 0 ]]; then
  # Only query Screen 0 dimensions when we actually need to create NexusVirtual
  DIM="$(timeout 3 xrandr --current 2>/dev/null | sed -n 's/.*current \([0-9]\+\) x \([0-9]\+\).*/\1 \2/p' | head -n 1 || true)"
  W="${DIM%% *}"
  H="${DIM#* }"
  if [[ -z "${W}" || -z "${H}" || "${W}" -lt 800 || "${H}" -lt 600 ]]; then
    W=1366
    H=768
    timeout 3 xrandr --fb "${W}x${H}" 2>/dev/null || true
  fi
  timeout 3 xrandr --setmonitor NexusVirtual "${W}/344x${H}/193+0+0" none
elif [[ "${REAL_COUNT}" -gt 0 && "${HAS_VIRTUAL}" -gt 0 ]]; then
  timeout 3 xrandr --delmonitor NexusVirtual || true
fi
