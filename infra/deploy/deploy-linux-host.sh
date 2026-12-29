#!/usr/bin/env bash
# ==============================================================================
# Project Nexus - 1-Click Unattended RustDesk Host Deployment for Linux (X11)
# Target: Linux Mint 22.3 (Ubuntu 24.04 base, X11 XFCE/Nemo) & Ubuntu 24.04 x64
# SAFETY: Strictly NEVER touches sawtak-bridge.service or Sawtak AI!
# ==============================================================================

set -euo pipefail

SERVER_IP="${NEXUS_SERVER_IP:-YOUR_SERVER_IP}"
PUBLIC_KEY="${NEXUS_PUBLIC_KEY:-YOUR_ED25519_PUBLIC_KEY}"
PASSWORD="${NEXUS_PASSWORD:-YOUR_UNATTENDED_PASSWORD}"
TARGET_USER="${NEXUS_TARGET_USER:-${SUDO_USER:-user}}"
USE_SCITER="0"
VERSION="1.5.5"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --server)   SERVER_IP="$2"; shift 2 ;;
    --key)      PUBLIC_KEY="$2"; shift 2 ;;
    --password) PASSWORD="$2"; shift 2 ;;
    --user)     TARGET_USER="$2"; shift 2 ;;
    --sciter)   USE_SCITER="1"; shift ;;
    -h|--help)
      echo "Usage: sudo $0 [--server IP] [--key PUBKEY] [--password PASS] [--user USERNAME] [--sciter]"
      exit 0
      ;;
    *)
      echo "[NEXUS-ERR] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "${EUID}" -ne 0 ]]; then
  echo "[NEXUS-ERR] Please run as root (e.g., sudo bash $0)." >&2
  exit 1
fi

log() { echo "[NEXUS-DEPLOY] $*"; }
warn() { echo "[NEXUS-WARN]   $*" >&2; }

# 0. Safety check: record sawtak-bridge.service status (system & user) if present (NEVER modify it!)
SAWTAK_PRESENT="0"
SAWTAK_SCOPE="system"
if [[ -n "${TARGET_USER}" ]] && id "${TARGET_USER}" >/dev/null 2>&1; then
  TARGET_UID="$(id -u "${TARGET_USER}")"
  if [[ -d "/run/user/${TARGET_UID}" ]]; then
    USER_SAWTAK="$(sudo -u "${TARGET_USER}" XDG_RUNTIME_DIR="/run/user/${TARGET_UID}" systemctl --user is-active sawtak-bridge.service 2>/dev/null || true)"
    if [[ "${USER_SAWTAK}" == "active" || "${USER_SAWTAK}" == "activating" ]]; then
      SAWTAK_PRESENT="1"
      SAWTAK_SCOPE="user(${TARGET_USER})"
      SAWTAK_BEFORE="${USER_SAWTAK}"
      log "Safety Guard: detected ${SAWTAK_SCOPE} sawtak-bridge.service (status=${SAWTAK_BEFORE}). It will NOT be touched."
    fi
  fi
fi
if [[ "${SAWTAK_PRESENT}" == "0" ]] && systemctl list-unit-files 2>/dev/null | grep -q '^sawtak-bridge\.service'; then
  SAWTAK_PRESENT="1"
  SAWTAK_BEFORE="$(systemctl is-active sawtak-bridge.service 2>/dev/null || true)"
  log "Safety Guard: detected system sawtak-bridge.service (status=${SAWTAK_BEFORE}). It will NOT be touched."
fi

# 1. Select RustDesk 1.5.5 .deb package
if [[ "${USE_SCITER}" == "1" ]]; then
  DEB_URL="https://github.com/rustdesk/rustdesk/releases/download/${VERSION}/rustdesk-${VERSION}-x86_64-sciter.deb"
  log "Selected lightweight Sciter build: rustdesk-${VERSION}-x86_64-sciter.deb"
else
  DEB_URL="https://github.com/rustdesk/rustdesk/releases/download/${VERSION}/rustdesk-${VERSION}-x86_64.deb"
  log "Selected standard Ubuntu/Mint X11 build: rustdesk-${VERSION}-x86_64.deb"
fi

TMP_DIR="$(mktemp -d /tmp/nexus-rustdesk.XXXXXX)"
trap 'rm -rf "${TMP_DIR}"' EXIT
DEB_FILE="${TMP_DIR}/rustdesk.deb"

# 2. Download .deb package
log "Downloading ${DEB_URL} ..."
if command -v curl >/dev/null 2>&1; then
  curl -fL --retry 3 -o "${DEB_FILE}" "${DEB_URL}"
elif command -v wget >/dev/null 2>&1; then
  wget -O "${DEB_FILE}" "${DEB_URL}"
else
  echo "[NEXUS-ERR] Neither curl nor wget is available." >&2
  exit 1
fi

# 3. Install .deb package and dependencies (never removes unrelated services)
log "Installing RustDesk package..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq "${DEB_FILE}"

# 4. Stop rustdesk.service before writing config (avoid overwrite race)
log "Stopping rustdesk service before writing RustDesk2.toml..."
systemctl stop rustdesk.service 2>/dev/null || true
sleep 1

write_toml() {
  local cfg_dir="$1"
  local owner="$2"
  mkdir -p "${cfg_dir}"
  cat > "${cfg_dir}/RustDesk2.toml" <<EOF
rendezvous_server = '${SERVER_IP}:21116'
nat_type = 1
serial = 0

[options]
custom-rendezvous-server = '${SERVER_IP}'
relay-server = '${SERVER_IP}'
key = '${PUBLIC_KEY}'
direct-server = 'Y'
enable-audio = 'Y'
enable-clipboard = 'Y'
enable-file-copy-paste = 'Y'
verification-method = 'use-both-passwords'
av1-test = 'N'
EOF
  if [[ -n "${owner}" ]] && id "${owner}" >/dev/null 2>&1; then
    chown -R "${owner}:${owner}" "${cfg_dir}"
  fi
  chmod 600 "${cfg_dir}/RustDesk2.toml"
  log "Wrote ${cfg_dir}/RustDesk2.toml"
}

# Write root (service) config AND desktop user config
write_toml "/root/.config/rustdesk" "root"
if [[ -n "${TARGET_USER}" ]] && id "${TARGET_USER}" >/dev/null 2>&1; then
  USER_HOME="$(getent passwd "${TARGET_USER}" | cut -d: -f6)"
  if [[ -n "${USER_HOME}" && -d "${USER_HOME}" ]]; then
    write_toml "${USER_HOME}/.config/rustdesk" "${TARGET_USER}"
  fi
fi

# 5. Apply lightweight CPU/IO scheduling drop-in (prevents encoder from starving Xorg/mpv on low-TDP CPUs)
mkdir -p /etc/systemd/system/rustdesk.service.d
cat > /etc/systemd/system/rustdesk.service.d/nexus-lightweight.conf <<'EOF'
[Service]
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=6
CPUQuota=75%
EOF

# 6. Enable and start rustdesk systemd service
log "Enabling and starting rustdesk.service..."
systemctl daemon-reload
systemctl enable --now rustdesk.service
sleep 3

# 6. Set permanent unattended password
log "Setting permanent unattended access password..."
rustdesk --password "${PASSWORD}" || {
  warn "First --password attempt failed; retrying after 3s..."
  sleep 3
  rustdesk --password "${PASSWORD}"
}

# 7. Allow Direct LAN IP port 21118/tcp if UFW is active
if command -v ufw >/dev/null 2>&1; then
  if ufw status 2>/dev/null | grep -q "Status: active"; then
    log "UFW is active; allowing TCP 21118 from LAN for Direct IP access..."
    ufw allow from 192.168.1.0/24 to any port 21118 proto tcp comment "Project Nexus RustDesk Direct LAN" >/dev/null || true
  fi
fi

# 8. Verify sawtak-bridge.service remained untouched
if [[ "${SAWTAK_PRESENT}" == "1" ]]; then
  if [[ "${SAWTAK_SCOPE}" == user* ]]; then
    TARGET_UID="$(id -u "${TARGET_USER}")"
    SAWTAK_AFTER="$(sudo -u "${TARGET_USER}" XDG_RUNTIME_DIR="/run/user/${TARGET_UID}" systemctl --user is-active sawtak-bridge.service 2>/dev/null || true)"
  else
    SAWTAK_AFTER="$(systemctl is-active sawtak-bridge.service 2>/dev/null || true)"
  fi
  log "Safety Guard Verified (${SAWTAK_SCOPE}): sawtak-bridge.service status=${SAWTAK_AFTER} (was ${SAWTAK_BEFORE})."
fi

# 9. Retrieve and output RustDesk ID & LAN IP
sleep 2
RUSTDESK_ID="$(rustdesk --get-id 2>/dev/null | tr -d '\r' | grep -Eo '[0-9]{6,12}' | tail -n 1 || true)"
LOCAL_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"

echo ""
echo "=========================================================="
echo "  PROJECT NEXUS - LINUX RUSTDESK HOST DEPLOYMENT COMPLETE"
echo "=========================================================="
echo "  ID / Relay Server : ${SERVER_IP}"
echo "  Direct LAN Access : ENABLED (port 21118)"
echo "  Host LAN IP       : ${LOCAL_IP}"
echo "  Host RustDesk ID  : ${RUSTDESK_ID}"
echo "=========================================================="
echo "NEXUS_RUSTDESK_ID=${RUSTDESK_ID}"
echo "NEXUS_DIRECT_IP=${LOCAL_IP}"
echo "NEXUS_SERVER_IP=${SERVER_IP}"
