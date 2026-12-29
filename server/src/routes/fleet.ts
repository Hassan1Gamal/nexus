import fs from 'fs';
import { Router } from 'express';
import {
  ANDROID_APK_PATH,
  getLanUrls,
  loadRustDeskConfig,
  PORT,
  RUSTDESK_ANDROID_APK_PATH,
} from '../config';
import { buildFleetSnapshot } from '../services/telemetry';
import { broadcastFleetUpdate } from '../services/events';
import { getDevice, listDevices, patchDevice, toFleetDevice } from '../store/devices';

const router = Router();
const startedAt = Date.now();

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'nexus',
    version: '1.0.0',
    port: PORT,
    lanUrls: getLanUrls(),
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
  });
});

router.get('/fleet', async (_req, res) => {
  try {
    const fleet = await buildFleetSnapshot();
    res.json(fleet);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: message });
  }
});

router.patch('/devices/:id', async (req, res) => {
  const { id } = req.params;
  if (!getDevice(id)) {
    res.status(404).json({ ok: false, error: `Device not found: ${id}` });
    return;
  }

  try {
    const updated = patchDevice(id, req.body || {});
    if (!updated) {
      res.status(404).json({ ok: false, error: `Device not found: ${id}` });
      return;
    }

    // Broadcast updated fleet asynchronously
    buildFleetSnapshot()
      .then((fleet) => broadcastFleetUpdate(fleet))
      .catch(() => {});

    res.json({ ok: true, device: toFleetDevice(updated) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});

router.get('/android/apk', (_req, res) => {
  if (!fs.existsSync(ANDROID_APK_PATH)) {
    res.status(404).json({ ok: false, error: 'Nexus.apk not found yet.' });
    return;
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="Nexus.apk"');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(ANDROID_APK_PATH);
});

router.get('/android/rustdesk-apk', (_req, res) => {
  if (!fs.existsSync(RUSTDESK_ANDROID_APK_PATH)) {
    res.status(404).json({ ok: false, error: 'rustdesk-android.apk not staged yet.' });
    return;
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="rustdesk-1.5.5-aarch64-signed.apk"');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(RUSTDESK_ANDROID_APK_PATH);
});

router.get('/android/config', (_req, res) => {
  const rd = loadRustDeskConfig();
  const devices = listDevices().map((d) => ({
    id: d.id,
    name: d.name,
    ip: d.ip,
    rustdeskId: d.rustdeskId || '',
  }));
  res.json({
    serverIp: rd?.serverIp || '',
    tailscaleIp: rd?.tailscaleIp || '',
    publicKey: rd?.publicKey || '',
    defaultUnattendedPassword: rd?.defaultUnattendedPassword || '',
    apkAvailable: fs.existsSync(ANDROID_APK_PATH),
    apkUrl: '/api/android/apk',
    rustdeskApkAvailable: fs.existsSync(RUSTDESK_ANDROID_APK_PATH),
    rustdeskApkUrl: '/api/android/rustdesk-apk',
    devices,
  });
});

export default router;
