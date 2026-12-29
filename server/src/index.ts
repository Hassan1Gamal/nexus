import fs from 'fs';
import http from 'http';
import path from 'path';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import { CLIENT_DIST_DIR, getLanUrls, HOST, PORT } from './config';
import devicesRouter from './routes/devices';
import filesRouter from './routes/files';
import fleetRouter from './routes/fleet';
import subtitlesRouter from './routes/subtitles';
import {
  broadcastFleetUpdate,
  getEventClientCount,
  registerEventClient,
} from './services/events';
import { buildFleetSnapshot } from './services/telemetry';
import { handleTerminalWebSocket } from './ws/terminal';

const app = express();

app.use(cors());
app.use(express.json({ limit: '20mb' }));

// API Routes
app.use('/api', fleetRouter);
app.use('/api/devices', devicesRouter);
app.use('/api/devices', filesRouter);
app.use('/api/subtitles', subtitlesRouter);

// Serve built frontend statically (works automatically as soon as client/dist exists)
app.use(express.static(CLIENT_DIST_DIR));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) {
    next();
    return;
  }
  const indexPath = path.join(CLIENT_DIST_DIR, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
    return;
  }
  next();
});

// JSON 404 for unknown API routes
app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found' });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/ws/events') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      registerEventClient(ws);
      // Immediately send fresh fleet snapshot to newly connected client
      buildFleetSnapshot()
        .then((fleet) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'fleet:update', data: fleet }));
          }
        })
        .catch(() => {});
    });
    return;
  }

  const termMatch = pathname.match(/^\/ws\/terminal\/([a-zA-Z0-9_-]+)$/);
  if (termMatch) {
    const deviceId = termMatch[1];
    wss.handleUpgrade(req, socket, head, (ws) => {
      handleTerminalWebSocket(ws, deviceId).catch(() => {});
    });
    return;
  }

  socket.destroy();
});

// Periodic lightweight fleet reachability broadcast when UI clients are listening
const fleetPollInterval = setInterval(() => {
  if (getEventClientCount() === 0) return;
  buildFleetSnapshot()
    .then((fleet) => broadcastFleetUpdate(fleet))
    .catch(() => {});
}, 15000);

server.listen(PORT, HOST, () => {
  const lanUrls = getLanUrls();
  console.log(`[Nexus] Backend listening on http://localhost:${PORT}`);
  console.log(`[Nexus] LAN URLs: ${lanUrls.join(', ')}`);
  if (fs.existsSync(CLIENT_DIST_DIR)) {
    console.log(`[Nexus] Serving static client from ${CLIENT_DIST_DIR}`);
  } else {
    console.log(`[Nexus] Static client not built yet (${CLIENT_DIST_DIR})`);
  }
});

const shutdown = () => {
  clearInterval(fleetPollInterval);
  wss.close();
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
