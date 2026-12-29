import Busboy from 'busboy';
import { Request, Router } from 'express';
import { isProtectedPath, normalizeRemotePath, sanitizeFileName } from '../services/safety';
import { withSftp } from '../services/ssh';
import { fixArabicSubtitles } from '../services/subtitles';
import { getDevice } from '../store/devices';

const router = Router();
const MAX_SRT_BYTES = 15 * 1024 * 1024; // 15 MB safety limit for subtitle files

interface ParsedSubtitleInput {
  buffer: Buffer | null;
  fileName: string;
  offsetMs: number;
  deviceId?: string;
  remotePath?: string;
  pushDeviceId?: string;
  pushDir?: string;
  outputFileName?: string;
  overwriteRemote?: boolean;
}

function parseMultipartSubtitle(req: Request): Promise<ParsedSubtitleInput> {
  return new Promise((resolve, reject) => {
    const fields: Record<string, string> = {};
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let fileName = 'subtitle.srt';

    const busboy = Busboy({
      headers: req.headers,
      limits: { fileSize: MAX_SRT_BYTES, files: 1, fields: 20 },
    });

    busboy.on('field', (name, val) => {
      fields[name] = val;
    });

    busboy.on('file', (_fieldName, stream, info) => {
      if (info.filename) {
        fileName = sanitizeFileName(info.filename);
      }
      stream.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes <= MAX_SRT_BYTES) {
          chunks.push(chunk);
        }
      });
    });

    busboy.on('error', (err: Error) => reject(err));
    busboy.on('finish', () => {
      resolve({
        buffer: chunks.length > 0 ? Buffer.concat(chunks) : null,
        fileName,
        offsetMs: Number(fields.offsetMs || 0) || 0,
        deviceId: fields.deviceId,
        remotePath: fields.remotePath,
        pushDeviceId: fields.pushDeviceId,
        pushDir: fields.pushDir,
        outputFileName: fields.outputFileName,
        overwriteRemote: fields.overwriteRemote === 'true',
      });
    });

    req.pipe(busboy);
  });
}

router.post('/fix', async (req, res) => {
  try {
    const contentType = String(req.headers['content-type'] || '');
    let input: ParsedSubtitleInput;

    if (contentType.includes('multipart/form-data')) {
      input = await parseMultipartSubtitle(req);
    } else {
      const body = req.body || {};
      let buf: Buffer | null = null;
      if (typeof body.base64 === 'string' && body.base64.length > 0) {
        buf = Buffer.from(body.base64, 'base64');
      } else if (typeof body.content === 'string') {
        buf = Buffer.from(body.content, 'utf8');
      }

      input = {
        buffer: buf,
        fileName:
          typeof body.fileName === 'string' && body.fileName.trim()
            ? sanitizeFileName(body.fileName)
            : typeof body.remotePath === 'string'
              ? sanitizeFileName(body.remotePath.split(/[\\/]/).pop() || 'subtitle.srt')
              : 'subtitle.srt',
        offsetMs: Number(body.offsetMs || 0) || 0,
        deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
        remotePath: typeof body.remotePath === 'string' ? body.remotePath : undefined,
        pushDeviceId: typeof body.pushDeviceId === 'string' ? body.pushDeviceId : undefined,
        pushDir: typeof body.pushDir === 'string' ? body.pushDir : undefined,
        outputFileName: typeof body.outputFileName === 'string' ? body.outputFileName : undefined,
        overwriteRemote: Boolean(body.overwriteRemote),
      };
    }

    // If remote deviceId + remotePath provided without uploaded buffer, pull via SFTP
    if (!input.buffer && input.deviceId && input.remotePath) {
      const sourceDevice = getDevice(input.deviceId);
      if (!sourceDevice) {
        res.status(404).json({ ok: false, error: `Source device not found: ${input.deviceId}` });
        return;
      }
      const normRemote = normalizeRemotePath(input.remotePath);
      input.buffer = await withSftp(sourceDevice, async (sftp) => {
        return new Promise<Buffer>((resolve, reject) => {
          const bufs: Buffer[] = [];
          let len = 0;
          const rs = sftp.createReadStream(normRemote);
          rs.on('data', (chunk: Buffer) => {
            len += chunk.length;
            if (len > MAX_SRT_BYTES) {
              rs.destroy(new Error('Subtitle file exceeds 15 MB limit'));
              return;
            }
            bufs.push(chunk);
          });
          rs.on('error', (err: Error) => reject(err));
          rs.on('end', () => resolve(Buffer.concat(bufs)));
        });
      });
    }

    if (!input.buffer || input.buffer.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Provide an uploaded .srt file, JSON content/base64, or remote deviceId + remotePath.',
      });
      return;
    }

    const result = fixArabicSubtitles(input.buffer, input.offsetMs, input.fileName);

    // Optionally push fixed UTF-8 BOM subtitle directly to target laptop via SFTP
    const targetDeviceId = input.pushDeviceId || (input.overwriteRemote ? input.deviceId : undefined);
    if (targetDeviceId) {
      const targetDevice = getDevice(targetDeviceId);
      if (!targetDevice) {
        res.status(404).json({ ok: false, error: `Push target device not found: ${targetDeviceId}` });
        return;
      }

      let destPath: string;
      if (input.overwriteRemote && input.remotePath && targetDeviceId === input.deviceId) {
        destPath = normalizeRemotePath(input.remotePath);
      } else {
        const destDir = normalizeRemotePath(input.pushDir || targetDevice.defaultDropDir);
        const destName = sanitizeFileName(input.outputFileName || result.fixedFileName);
        destPath = destDir.endsWith('/') ? `${destDir}${destName}` : `${destDir}/${destName}`;
      }

      if (isProtectedPath(destPath)) {
        res.status(403).json({ ok: false, error: `Refused to write subtitle to protected path: ${destPath}` });
        return;
      }

      const fixedBytes = Buffer.from(result.fixedContent, 'utf8');
      await withSftp(targetDevice, async (sftp) => {
        await new Promise<void>((resolve, reject) => {
          const ws = sftp.createWriteStream(destPath);
          ws.on('close', () => resolve());
          ws.on('error', (err: Error) => reject(err));
          ws.end(fixedBytes);
        });
      });

      result.pushed = {
        deviceId: targetDevice.id,
        remotePath: destPath,
      };
    }

    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: message });
  }
});

export default router;
