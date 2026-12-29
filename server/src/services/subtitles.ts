import iconv from 'iconv-lite';
import { SubtitleFixResponse, SubtitlePreviewCue } from '../types';

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const REPLACEMENT_CHAR_REGEX = /\uFFFD/g;
const MOJIBAKE_LATIN_HINT_REGEX = /(?:Ø[\u0080-\u00BF]|Ù[\u0080-\u00BF]){2,}/g;

function countMatches(str: string, regex: RegExp): number {
  const matches = str.match(regex);
  return matches ? matches.length : 0;
}

function scoreArabicReadability(text: string): number {
  const arabic = countMatches(text, ARABIC_CHAR_REGEX);
  const bad = countMatches(text, REPLACEMENT_CHAR_REGEX);
  const mojibake = countMatches(text, MOJIBAKE_LATIN_HINT_REGEX);
  // Count unusual C1/extended latin chars typical of broken Arabic
  const latinExt = countMatches(text, /[\u00C0-\u00FF]/g);
  return arabic * 4 - bad * 12 - mojibake * 10 - latinExt * 1.5;
}

function isValidUtf8Buffer(buf: Buffer): boolean {
  const decoded = buf.toString('utf8');
  return !decoded.includes('\uFFFD');
}

function tryRepairLatin1Mojibake(text: string): { repaired: string; changed: boolean } {
  // Common case: UTF-8 Arabic bytes were previously mis-decoded as Latin-1 / Windows-1252 and re-saved as UTF-8
  // Example: "Ù…Ø±Ø­Ø¨Ø§" -> encode back as win1252/latin1 -> decode as utf8 -> "مرحبا"
  const originalScore = scoreArabicReadability(text);

  const candidates: string[] = [];
  try {
    const win1252Bytes = iconv.encode(text, 'win1252');
    candidates.push(win1252Bytes.toString('utf8'));
  } catch {
    // ignore
  }
  try {
    const latin1Bytes = Buffer.from(text, 'latin1');
    candidates.push(latin1Bytes.toString('utf8'));
  } catch {
    // ignore
  }

  let best = text;
  let bestScore = originalScore;
  for (const cand of candidates) {
    const candArabic = countMatches(cand, ARABIC_CHAR_REGEX);
    const candBad = countMatches(cand, REPLACEMENT_CHAR_REGEX);
    const candScore = scoreArabicReadability(cand);
    if (candArabic > 0 && candBad === 0 && candScore > bestScore + 4) {
      best = cand;
      bestScore = candScore;
    }
  }

  return { repaired: best, changed: best !== text };
}

interface DecodeResult {
  rawPreviewText: string;
  decodedText: string;
  detectedEncoding: string;
  mojibakeRepaired: boolean;
}

export function detectAndDecodeSubtitle(buffer: Buffer): DecodeResult {
  // 1. Check explicit BOMs first
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    const text = iconv.decode(buffer.subarray(2), 'utf16-le');
    return { rawPreviewText: text, decodedText: text, detectedEncoding: 'utf-16le', mojibakeRepaired: false };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const text = iconv.decode(buffer.subarray(2), 'utf16-be');
    return { rawPreviewText: text, decodedText: text, detectedEncoding: 'utf-16be', mojibakeRepaired: false };
  }

  const hasUtf8Bom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  const payload = hasUtf8Bom ? buffer.subarray(3) : buffer;

  // 2. If valid UTF-8, check if it contains double-encoded mojibake (e.g. Ù…Ø±Ø­Ø¨Ø§)
  if (isValidUtf8Buffer(payload)) {
    const utf8Text = payload.toString('utf8');
    const mojibakeAttempt = tryRepairLatin1Mojibake(utf8Text);
    if (mojibakeAttempt.changed) {
      return {
        rawPreviewText: utf8Text,
        decodedText: mojibakeAttempt.repaired,
        detectedEncoding: hasUtf8Bom ? 'utf-8-bom (mojibake)' : 'utf-8 (double-encoded mojibake)',
        mojibakeRepaired: true,
      };
    }

    // Check if UTF-8 actually had high-byte Arabic vs ASCII-only
    const arabicCount = countMatches(utf8Text, ARABIC_CHAR_REGEX);
    if (hasUtf8Bom || arabicCount > 0 || !/[\x80-\xFF]/.test(payload.toString('latin1'))) {
      return {
        rawPreviewText: utf8Text,
        decodedText: utf8Text,
        detectedEncoding: hasUtf8Bom ? 'utf-8-bom' : 'utf-8',
        mojibakeRepaired: false,
      };
    }
  }

  // 3. Compare Windows-1256 vs ISO-8859-6 vs UTF-8 fallback
  const win1256Text = iconv.decode(payload, 'windows-1256');
  const iso88596Text = iconv.decode(payload, 'iso-8859-6');
  const rawLatin1Preview = payload.toString('latin1');

  const win1256Score = scoreArabicReadability(win1256Text);
  const isoScore = scoreArabicReadability(iso88596Text);

  if (win1256Score >= isoScore && countMatches(win1256Text, ARABIC_CHAR_REGEX) > 0) {
    // Also check if someone saved UTF-8 mojibake inside CP1256
    return {
      rawPreviewText: rawLatin1Preview,
      decodedText: win1256Text,
      detectedEncoding: 'windows-1256',
      mojibakeRepaired: true,
    };
  }

  if (countMatches(iso88596Text, ARABIC_CHAR_REGEX) > 0) {
    return {
      rawPreviewText: rawLatin1Preview,
      decodedText: iso88596Text,
      detectedEncoding: 'iso-8859-6',
      mojibakeRepaired: true,
    };
  }

  // Fallback to UTF-8
  const fallback = payload.toString('utf8');
  return {
    rawPreviewText: rawLatin1Preview,
    decodedText: fallback,
    detectedEncoding: 'utf-8',
    mojibakeRepaired: false,
  };
}

function parseSrtTimeToMs(ts: string): number {
  const m = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return 0;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const ms = Number(m[4].padEnd(3, '0'));
  return ((h * 3600 + min * 60 + sec) * 1000) + ms;
}

function formatMsToSrtTime(totalMs: number): string {
  const clamped = Math.max(0, Math.round(totalMs));
  const h = Math.floor(clamped / 3600000);
  const min = Math.floor((clamped % 3600000) / 60000);
  const sec = Math.floor((clamped % 60000) / 1000);
  const ms = clamped % 1000;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

const TIMESTAMP_LINE_REGEX =
  /^(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})(.*)$/;

interface ParsedCue {
  index: number;
  timeLine: string;
  text: string;
}

function extractPreviewCues(srtText: string, maxCues = 5): ParsedCue[] {
  const normalized = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: ParsedCue[] = [];

  for (const block of blocks) {
    if (cues.length >= maxCues) break;
    const lines = block.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    let tsIdx = lines.findIndex((l) => TIMESTAMP_LINE_REGEX.test(l));
    if (tsIdx === -1) continue;

    const indexNum = tsIdx > 0 && /^\d+$/.test(lines[tsIdx - 1]) ? Number(lines[tsIdx - 1]) : cues.length + 1;
    const textLines = lines.slice(tsIdx + 1).join('\n');
    cues.push({
      index: indexNum,
      timeLine: lines[tsIdx],
      text: textLines,
    });
  }
  return cues;
}

export function fixArabicSubtitles(
  inputBuffer: Buffer,
  offsetMs: number,
  originalFileName = 'subtitle.srt'
): SubtitleFixResponse {
  const { rawPreviewText, decodedText, detectedEncoding, mojibakeRepaired } =
    detectAndDecodeSubtitle(inputBuffer);

  const normalized = decodedText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let cueCount = 0;
  const shiftedLines = lines.map((line) => {
    const match = line.trim().match(TIMESTAMP_LINE_REGEX);
    if (!match) return line;
    cueCount += 1;
    const startMs = parseSrtTimeToMs(match[1]) + offsetMs;
    const endMs = parseSrtTimeToMs(match[2]) + offsetMs;
    const tail = match[3] || '';
    return `${formatMsToSrtTime(startMs)} --> ${formatMsToSrtTime(endMs)}${tail}`;
  });

  // Output with UTF-8 BOM + CRLF for universal compatibility (VLC, MPC-HC, Win7/8, mpv)
  const fixedContentNoBom = shiftedLines.join('\r\n');
  const fixedWithBom = `\uFEFF${fixedContentNoBom}`;
  const fixedBuffer = Buffer.from(fixedWithBom, 'utf8');

  const beforeCues = extractPreviewCues(rawPreviewText, 5);
  const afterCues = extractPreviewCues(fixedContentNoBom, 5);

  const preview: SubtitlePreviewCue[] = afterCues.map((afterCue, i) => {
    const beforeCue = beforeCues[i];
    return {
      index: afterCue.index,
      beforeTime: beforeCue?.timeLine || afterCue.timeLine,
      afterTime: afterCue.timeLine,
      beforeText: beforeCue?.text || afterCue.text,
      afterText: afterCue.text,
    };
  });

  const cleanBase = originalFileName.replace(/\.srt$/i, '');
  const fixedFileName = cleanBase.endsWith('.fixed') ? `${cleanBase}.srt` : `${cleanBase}.fixed.srt`;

  return {
    ok: true,
    detectedEncoding,
    mojibakeRepaired,
    offsetMs,
    cueCount,
    preview,
    fixedFileName,
    fixedBase64: fixedBuffer.toString('base64'),
    fixedContent: fixedWithBom,
  };
}
