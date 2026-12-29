import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Transform } from 'stream';
import Busboy from 'busboy';
import { Router } from 'express';
import { SFTPWrapper } from 'ssh2';
import {
  broadcastTransferComplete,
  broadcastTransferError,
  broadcastTransferProgress,
} from '../services/events';
import { isProtectedPath, normalizeRemotePath, sanitizeFileName } from '../services/safety';
import { openSftpSession, withSftp } from '../services/ssh';
import { getDevice } from '../store/devices';
import { DeviceConfig, FileEntry } from '../types';

const router = Router();

function joinRemotePath(dir: string, name: string): string {
  const cleanDir = normalizeRemotePath(dir);
  if (cleanDir === '/') return `/${name}`;
  if (cleanDir.endsWith('/')) return `${cleanDir}${name}`;
  return `${cleanDir}/${name}`;
}

function getParentPath(remotePath: string): string | null {
  const clean = normalizeRemotePath(remotePath);
  if (clean === '/' || /^[a-zA-Z]:\/?$/.test(clean)) return null;
  const trimmed = clean.endsWith('/') ? clean.slice(0, -1) : clean;
  const idx = trimmed.lastIndexOf('/');
  if (idx <= 0) return clean.startsWith('/') ? '/' : null;
  const parent = trimmed.slice(0, idx);
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}/`;
  return parent;
}

function buildBookmarks(device: DeviceConfig): Array<{ label: string; path: string }> {
  const seen = new Set<string>();
  const list: Array<{ label: string; path: string }> = [];
  const add = (label: string, p: string) => {
    const norm = normalizeRemotePath(p);
    if (!seen.has(norm.toLowerCase())) {
      seen.add(norm.toLowerCase());
      list.push({ label, path: norm });
    }
  };
  add('Default Drop', device.defaultDropDir);
  for (const dir of device.mediaDirs || []) {
    const name = dir.replace(/\\/g, '/').split('/').filter(Boolean).pop() || dir;
    add(name, dir);
  }
  return list;
}

function ensureRemoteDir(sftp: SFTPWrapper, dirPath: string): Promise<void> {
  return new Promise((resolve) => {
    sftp.stat(dirPath, (err) => {
      if (!err) {
        resolve();
        return;
      }
      sftp.mkdir(dirPath, () => {
        resolve();
      });
    });
  });
}

function toLocalWindowsPath(remotePath: string): string {
  const norm = normalizeRemotePath(remotePath);
  if (/^[a-zA-Z]:$/.test(norm)) return `${norm}\\`;
  return norm.replace(/\//g, '\\');
}

// 8a. SFTP (or local fs for isHost) Directory listing
router.get('/:id/files', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const rawPath =
    typeof req.query.path === 'string' && req.query.path.trim()
      ? req.query.path.trim()
      : device.defaultDropDir;
  const targetPath = normalizeRemotePath(rawPath);

  if (device.isHost) {
    try {
      const localDir = toLocalWindowsPath(targetPath);
      const dirents = await fs.promises.readdir(localDir, { withFileTypes: true });
      const entries: FileEntry[] = [];
      for (const d of dirents) {
        if (d.name === '$RECYCLE.BIN' || d.name === 'System Volume Information') continue;
        const fullLocal = path.join(localDir, d.name);
        try {
          const st = await fs.promises.stat(fullLocal);
          const isDir = st.isDirectory();
          entries.push({
            name: d.name,
            path: joinRemotePath(targetPath, d.name),
            isDir,
            size: isDir ? 0 : st.size,
            mtime: st.mtime.toISOString(),
            ext: isDir ? '' : path.extname(d.name).toLowerCase(),
          });
        } catch {
          // Skip unreadable system entries
        }
      }
      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });
      res.json({
        deviceId: device.id,
        path: targetPath,
        parentPath: getParentPath(targetPath),
        bookmarks: buildBookmarks(device),
        entries,
      });
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({
        ok: false,
        deviceId: device.id,
        path: targetPath,
        error: message,
        bookmarks: buildBookmarks(device),
        entries: [],
      });
      return;
    }
  }

  try {
    const entries = await withSftp(device, async (sftp) => {
      return new Promise<FileEntry[]>((resolve, reject) => {
        sftp.readdir(targetPath, (err, list) => {
          if (err) {
            reject(err);
            return;
          }
          const mapped: FileEntry[] = list
            .filter((item) => item.filename !== '.' && item.filename !== '..')
            .map((item) => {
              const isDir = item.attrs.isDirectory();
              const ext = isDir ? '' : path.extname(item.filename).toLowerCase();
              return {
                name: item.filename,
                path: joinRemotePath(targetPath, item.filename),
                isDir,
                size: item.attrs.size || 0,
                mtime: new Date((item.attrs.mtime || 0) * 1000).toISOString(),
                ext,
              };
            })
            .sort((a, b) => {
              if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
              return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
            });
          resolve(mapped);
        });
      });
    });

    res.json({
      deviceId: device.id,
      path: targetPath,
      parentPath: getParentPath(targetPath),
      bookmarks: buildBookmarks(device),
      entries,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({
      ok: false,
      deviceId: device.id,
      path: targetPath,
      error: message,
      bookmarks: buildBookmarks(device),
      entries: [],
    });
  }
});

// 8b. ZERO-RAM-BUFFERING Streaming Multi-GB File Upload (busboy -> ssh2 SFTP createWriteStream)
router.post('/:id/files/upload', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const rawDir =
    typeof req.query.dir === 'string' && req.query.dir.trim()
      ? req.query.dir.trim()
      : device.defaultDropDir;
  const targetDir = normalizeRemotePath(rawDir);
  const transferId =
    typeof req.query.transferId === 'string' && req.query.transferId.trim()
      ? req.query.transferId.trim()
      : `tr_${crypto.randomBytes(6).toString('hex')}`;

  const contentLength = Number(req.headers['content-length'] || 0);
  const contentType = String(req.headers['content-type'] || '');

  if (!contentType.includes('multipart/form-data')) {
    res.status(400).json({
      ok: false,
      error: 'Expected multipart/form-data upload with file field.',
    });
    return;
  }

  if (device.isHost) {
    const localDir = toLocalWindowsPath(targetDir);
    try {
      fs.mkdirSync(localDir, { recursive: true });
    } catch (err) {
      res.status(502).json({ ok: false, transferId, error: err instanceof Error ? err.message : String(err) });
      return;
    }

    const uploadedLocal: Array<{
      fileName: string;
      remotePath: string;
      sizeBytes: number;
      durationMs: number;
      avgSpeedMBps: number;
    }> = [];
    const localPromises: Promise<void>[] = [];
    let localResponded = false;

    const failLocal = (code: number, msg: string) => {
      if (localResponded) return;
      localResponded = true;
      res.status(code).json({ ok: false, transferId, error: msg });
    };

    const busboyLocal = Busboy({ headers: req.headers, limits: { files: 20, fields: 20 } });
    busboyLocal.on('file', (_fieldName, fileStream, info) => {
      const safeName = sanitizeFileName(info.filename || 'upload.bin');
      const destRemote = joinRemotePath(targetDir, safeName);
      const destLocal = path.join(localDir, safeName);
      const startTime = Date.now();
      let bytesSent = 0;
      let lastEmit = 0;
      const estimatedTotal = contentLength > 512 ? contentLength : 0;

      const p = new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(destLocal, { highWaterMark: 256 * 1024 });
        const tracker = new Transform({
          highWaterMark: 256 * 1024,
          transform(chunk: Buffer, _enc, cb) {
            bytesSent += chunk.length;
            const now = Date.now();
            if (now - lastEmit >= 150) {
              lastEmit = now;
              const elapsedSec = Math.max(0.05, (now - startTime) / 1000);
              const speedBps = bytesSent / elapsedSec;
              const totalBytes = Math.max(estimatedTotal, bytesSent);
              broadcastTransferProgress({
                transferId,
                deviceId: device.id,
                fileName: safeName,
                direction: 'upload',
                bytesSent,
                totalBytes,
                percent: totalBytes > 0 ? Math.min(99, Math.round((bytesSent / totalBytes) * 1000) / 10) : 0,
                speedMBps: Math.round((speedBps / (1024 * 1024)) * 100) / 100,
                etaSec: totalBytes > bytesSent && speedBps > 0 ? Math.ceil((totalBytes - bytesSent) / speedBps) : 0,
              });
            }
            cb(null, chunk);
          },
        });
        const onErr = (err: Error) => {
          broadcastTransferError({ transferId, deviceId: device.id, fileName: safeName, error: err.message });
          fileStream.unpipe();
          tracker.destroy();
          ws.destroy();
          reject(err);
        };
        fileStream.on('error', onErr);
        tracker.on('error', onErr);
        ws.on('error', onErr);
        ws.on('close', () => {
          const durationMs = Math.max(1, Date.now() - startTime);
          const avgSpeedMBps = Math.round((bytesSent / (1024 * 1024) / (durationMs / 1000)) * 100) / 100;
          broadcastTransferProgress({
            transferId,
            deviceId: device.id,
            fileName: safeName,
            direction: 'upload',
            bytesSent,
            totalBytes: bytesSent,
            percent: 100,
            speedMBps: avgSpeedMBps,
            etaSec: 0,
          });
          broadcastTransferComplete({
            transferId,
            deviceId: device.id,
            fileName: safeName,
            remotePath: destRemote,
            sizeBytes: bytesSent,
            durationMs,
            avgSpeedMBps,
          });
          uploadedLocal.push({ fileName: safeName, remotePath: destRemote, sizeBytes: bytesSent, durationMs, avgSpeedMBps });
          resolve();
        });
        fileStream.pipe(tracker).pipe(ws);
      });
      localPromises.push(p);
    });
    busboyLocal.on('error', (err: Error) => failLocal(400, err.message));
    busboyLocal.on('finish', async () => {
      try {
        await Promise.all(localPromises);
        if (localResponded) return;
        localResponded = true;
        if (uploadedLocal.length === 0) {
          res.status(400).json({ ok: false, transferId, error: 'No files were uploaded.' });
          return;
        }
        res.json({ ok: true, transferId, files: uploadedLocal });
      } catch (err) {
        failLocal(502, err instanceof Error ? err.message : String(err));
      }
    });
    req.pipe(busboyLocal);
    return;
  }

  let sftpSession: Awaited<ReturnType<typeof openSftpSession>> | null = null;
  try {
    sftpSession = await openSftpSession(device);
    await ensureRemoteDir(sftpSession.sftp, targetDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ ok: false, transferId, error: `SFTP connect failed: ${message}` });
    return;
  }

  const { sftp, close: closeSftp } = sftpSession;
  const uploadedFiles: Array<{
    fileName: string;
    remotePath: string;
    sizeBytes: number;
    durationMs: number;
    avgSpeedMBps: number;
  }> = [];

  const filePromises: Promise<void>[] = [];
  let responded = false;

  const finishError = (statusCode: number, message: string) => {
    if (responded) return;
    responded = true;
    closeSftp();
    res.status(statusCode).json({ ok: false, transferId, error: message });
  };

  const busboy = Busboy({
    headers: req.headers,
    // Allow multi-GB LAN movie transfers with zero arbitrary size ceiling
    limits: { files: 20, fields: 20 },
  });

  busboy.on('file', (_fieldName, fileStream, info) => {
    const safeName = sanitizeFileName(info.filename || 'upload.bin');
    const remotePath = joinRemotePath(targetDir, safeName);
    const startTime = Date.now();
    let bytesSent = 0;
    let lastEmit = 0;
    // Estimate total bytes from Content-Length (adjusted slightly for multipart overhead)
    const estimatedTotal = contentLength > 512 ? contentLength : 0;

    const uploadPromise = new Promise<void>((resolve, reject) => {
      // High-water mark tuned for fast LAN streaming without excessive RAM
      const writeStream = sftp.createWriteStream(remotePath, {
        flags: 'w',
        highWaterMark: 256 * 1024,
      });

      const progressTracker = new Transform({
        highWaterMark: 256 * 1024,
        transform(chunk: Buffer, _encoding, callback) {
          bytesSent += chunk.length;
          const now = Date.now();
          if (now - lastEmit >= 150) {
            lastEmit = now;
            const elapsedSec = Math.max(0.05, (now - startTime) / 1000);
            const speedBytesPerSec = bytesSent / elapsedSec;
            const speedMBps = Math.round((speedBytesPerSec / (1024 * 1024)) * 100) / 100;
            const totalBytes = Math.max(estimatedTotal, bytesSent);
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((bytesSent / totalBytes) * 1000) / 10) : 0;
            const etaSec =
              totalBytes > bytesSent && speedBytesPerSec > 0
                ? Math.ceil((totalBytes - bytesSent) / speedBytesPerSec)
                : 0;

            broadcastTransferProgress({
              transferId,
              deviceId: device.id,
              fileName: safeName,
              direction: 'upload',
              bytesSent,
              totalBytes,
              percent,
              speedMBps,
              etaSec,
            });
          }
          callback(null, chunk);
        },
      });

      const onErr = (err: Error) => {
        broadcastTransferError({
          transferId,
          deviceId: device.id,
          fileName: safeName,
          error: err.message,
        });
        fileStream.unpipe();
        progressTracker.destroy();
        writeStream.destroy();
        reject(err);
      };

      fileStream.on('error', onErr);
      progressTracker.on('error', onErr);
      writeStream.on('error', onErr);

      writeStream.on('close', () => {
        const durationMs = Math.max(1, Date.now() - startTime);
        const avgSpeedMBps =
          Math.round((bytesSent / (1024 * 1024) / (durationMs / 1000)) * 100) / 100;

        broadcastTransferProgress({
          transferId,
          deviceId: device.id,
          fileName: safeName,
          direction: 'upload',
          bytesSent,
          totalBytes: bytesSent,
          percent: 100,
          speedMBps: avgSpeedMBps,
          etaSec: 0,
        });

        broadcastTransferComplete({
          transferId,
          deviceId: device.id,
          fileName: safeName,
          remotePath,
          sizeBytes: bytesSent,
          durationMs,
          avgSpeedMBps,
        });

        uploadedFiles.push({
          fileName: safeName,
          remotePath,
          sizeBytes: bytesSent,
          durationMs,
          avgSpeedMBps,
        });
        resolve();
      });

      // Pure backpressured pipe: HTTP request -> busboy -> counter -> SFTP writeStream (0 RAM buffering)
      fileStream.pipe(progressTracker).pipe(writeStream);
    });

    filePromises.push(uploadPromise);
  });

  busboy.on('error', (err: Error) => {
    finishError(400, err.message);
  });

  busboy.on('finish', async () => {
    try {
      await Promise.all(filePromises);
      if (responded) return;
      responded = true;
      closeSftp();
      if (uploadedFiles.length === 0) {
        res.status(400).json({ ok: false, transferId, error: 'No files were uploaded.' });
        return;
      }
      res.json({ ok: true, transferId, files: uploadedFiles });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      finishError(502, message);
    }
  });

  req.on('aborted', () => {
    closeSftp();
  });

  req.pipe(busboy);
});

// 8c. Streaming SFTP File Download
router.get('/:id/files/download', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  if (!rawPath) {
    res.status(400).json({ ok: false, error: 'Query parameter "path" is required.' });
    return;
  }

  const remotePath = normalizeRemotePath(rawPath);
  if (remotePath.split('/').includes('..')) {
    res.status(400).json({ ok: false, error: 'Path traversal is not allowed.' });
    return;
  }

  if (device.isHost) {
    try {
      const localPath = toLocalWindowsPath(remotePath);
      const st = await fs.promises.stat(localPath);
      if (st.isDirectory()) {
        res.status(400).json({ ok: false, error: 'Cannot download a directory directly.' });
        return;
      }
      const fileName = sanitizeFileName(remotePath.split('/').pop() || 'download.bin');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(st.size));
      res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
      fs.createReadStream(localPath, { highWaterMark: 256 * 1024 }).pipe(res);
      return;
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
  }

  try {
    const session = await openSftpSession(device);
    const { sftp, close } = session;

    const stats = await new Promise<{ size: number; isDir: boolean }>((resolve, reject) => {
      sftp.stat(remotePath, (err, st) => {
        if (err) return reject(err);
        resolve({ size: st.size, isDir: st.isDirectory() });
      });
    });

    if (stats.isDir) {
      close();
      res.status(400).json({ ok: false, error: 'Cannot download a directory directly.' });
      return;
    }

    const fileName = sanitizeFileName(remotePath.split('/').pop() || 'download.bin');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(stats.size));
    res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);

    const readStream = sftp.createReadStream(remotePath, { highWaterMark: 256 * 1024 });
    readStream.on('error', (err: Error) => {
      close();
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: err.message });
      } else {
        res.destroy(err);
      }
    });
    res.on('close', () => {
      readStream.destroy();
      close();
    });
    readStream.on('end', () => {
      close();
    });
    readStream.pipe(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!res.headersSent) {
      res.status(502).json({ ok: false, error: message });
    }
  }
});

// 8d. Safe SFTP Delete (with strict protected-path blocklist!)
router.delete('/:id/files', async (req, res) => {
  const device = getDevice(req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: `Device not found: ${req.params.id}` });
    return;
  }

  const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  if (!rawPath) {
    res.status(400).json({ ok: false, error: 'Query parameter "path" is required.' });
    return;
  }

  if (isProtectedPath(rawPath)) {
    res.status(403).json({
      ok: false,
      error: `Refused to delete protected or unsafe path: ${rawPath}`,
    });
    return;
  }

  const remotePath = normalizeRemotePath(rawPath);

  if (device.isHost) {
    try {
      const localPath = toLocalWindowsPath(remotePath);
      const st = await fs.promises.stat(localPath);
      if (st.isDirectory()) {
        await fs.promises.rmdir(localPath);
      } else {
        await fs.promises.unlink(localPath);
      }
      res.json({ ok: true, deletedPath: remotePath });
      return;
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
  }

  try {
    await withSftp(device, async (sftp) => {
      const isDir = await new Promise<boolean>((resolve, reject) => {
        sftp.stat(remotePath, (err, st) => {
          if (err) return reject(err);
          resolve(st.isDirectory());
        });
      });

      await new Promise<void>((resolve, reject) => {
        if (isDir) {
          sftp.rmdir(remotePath, (err) => (err ? reject(err) : resolve()));
        } else {
          sftp.unlink(remotePath, (err) => (err ? reject(err) : resolve()));
        }
      });
    });

    res.json({ ok: true, deletedPath: remotePath });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ ok: false, error: message });
  }
});

export default router;
