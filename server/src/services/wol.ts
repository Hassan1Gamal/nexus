import { execFile } from 'child_process';
import dgram from 'dgram';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export function normalizeMac(raw: string): string | null {
  const cleaned = raw.trim().replace(/[-.]/g, ':').toUpperCase();
  if (/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned)) {
    return cleaned;
  }
  const compact = raw.trim().replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (compact.length === 12) {
    return compact.match(/.{2}/g)!.join(':');
  }
  return null;
}

export async function lookupMacFromArp(ip: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('arp', ['-a'], { timeout: 3000 });
    const escapedIp = ip.replace(/\./g, '\\.');
    const regex = new RegExp(`\\b${escapedIp}\\b\\s+([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})`, 'i');
    const match = stdout.match(regex);
    if (match && match[1]) {
      return normalizeMac(match[1]);
    }
  } catch {
    // ignore ARP errors
  }
  return null;
}

function buildMagicPacket(mac: string): Buffer {
  const macBytes = Buffer.from(mac.replace(/:/g, ''), 'hex');
  if (macBytes.length !== 6) {
    throw new Error(`Invalid MAC address: ${mac}`);
  }
  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6);
  }
  return packet;
}

export async function sendWakeOnLan(
  macAddress: string,
  deviceIp?: string
): Promise<{ macAddress: string; packetsSent: number; broadcastTargets: string[] }> {
  const normalized = normalizeMac(macAddress);
  if (!normalized) {
    throw new Error(`Invalid MAC address format: ${macAddress}`);
  }

  const packet = buildMagicPacket(normalized);
  const targets = new Set<string>(['255.255.255.255']);
  if (deviceIp) {
    const parts = deviceIp.split('.');
    if (parts.length === 4) {
      targets.add(`${parts[0]}.${parts[1]}.${parts[2]}.255`);
    }
  }
  const broadcastTargets = Array.from(targets);

  let packetsSent = 0;
  await new Promise<void>((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', (err) => {
      try {
        socket.close();
      } catch {
        // ignore
      }
      reject(err);
    });

    socket.bind(0, () => {
      try {
        socket.setBroadcast(true);
      } catch {
        // ignore
      }

      const sends: Promise<void>[] = [];
      for (const target of broadcastTargets) {
        for (const port of [9, 7]) {
          sends.push(
            new Promise<void>((res) => {
              socket.send(packet, 0, packet.length, port, target, (err) => {
                if (!err) packetsSent += 1;
                res();
              });
            })
          );
        }
      }

      Promise.all(sends)
        .then(() => {
          socket.close();
          resolve();
        })
        .catch((err) => {
          socket.close();
          reject(err);
        });
    });
  });

  return { macAddress: normalized, packetsSent, broadcastTargets };
}
