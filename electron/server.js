const http = require('http');
const path = require('path');
const os = require('os');
const next = require('next');
const fs = require('fs');
const dotenv = require('dotenv');

function resolveLogFile() {
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      const userDataDir = app.getPath('userData');
      if (userDataDir) {
        fs.mkdirSync(userDataDir, { recursive: true });
        return path.join(userDataDir, 'gpower-desktop.log');
      }
    }
  } catch {
    // Electron app not available
  }
  return path.join(os.tmpdir(), 'gpower-desktop.log');
}

const logFile = resolveLogFile();

function logToFile(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(logFile, line);
  } catch {
    // ignore file write errors
  }
}

function formatArg(a) {
  if (a instanceof Error) {
    return `${a.name}: ${a.message}\n${a.stack || ''}`;
  }
  if (typeof a === 'object' && a !== null) {
    try {
      return JSON.stringify(a);
    } catch {
      return String(a);
    }
  }
  return String(a);
}

// Mirror all console outputs to log file
const origLog = console.log;
const origErr = console.error;
const origWarn = console.warn;

console.log = (...args) => {
  origLog(...args);
  logToFile('[LOG] ' + args.map(formatArg).join(' '));
};

console.error = (...args) => {
  origErr(...args);
  logToFile('[ERR] ' + args.map(formatArg).join(' '));
};

console.warn = (...args) => {
  origWarn(...args);
  logToFile('[WARN] ' + args.map(formatArg).join(' '));
};

// Locate and load .env.local
function loadEnvironment(appDir) {
  const envCandidates = [
    process.resourcesPath ? path.join(process.resourcesPath, '.env.local') : null,
    process.resourcesPath ? path.join(process.resourcesPath, 'app.asar.unpacked', '.env.local') : null,
    path.join(path.dirname(process.execPath), 'resources', '.env.local'),
    path.join(process.cwd(), 'resources', '.env.local'),
    path.join(appDir, '.env.local'),
    path.join(process.cwd(), '.env.local'),
    path.join(__dirname, '..', '.env.local'),
  ].filter(Boolean);

  let isPackaged = false;
  try {
    const { app } = require('electron');
    isPackaged = Boolean(app && app.isPackaged);
  } catch {
    // not in electron main context
  }

  for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
      try {
        const raw = fs.readFileSync(envPath, 'utf8');
        const parsed = dotenv.parse(raw);
        for (const [k, v] of Object.entries(parsed)) {
          if (k === 'NODE_ENV' && isPackaged) continue;
          if (process.env[k] === undefined || process.env[k] === '') {
            process.env[k] = v;
          }
        }
      } catch {
        // ignore parse fallback
      }

      if (isPackaged) {
        process.env.NODE_ENV = 'production';
      }

      if (process.resourcesPath) {
        process.env.RESOURCES_PATH = process.resourcesPath;
      }

      console.log(
        `[Electron Server] Loaded environment from: ${envPath} (MONGODB_URI set: ${!!process.env.MONGODB_URI})`
      );
      return;
    }
  }
  if (isPackaged) {
    process.env.NODE_ENV = 'production';
  }
  console.warn('[Electron Server] No .env.local found in standard paths, relying on system env.');
}

function checkPortAvailable(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const tester = http
      .createServer()
      .once('error', () => {
        resolve(false);
      })
      .once('listening', () => {
        tester.once('close', () => resolve(true)).close();
      })
      .listen(port, host);
  });
}

async function findAvailablePort(preferredPort = 3000) {
  let port = preferredPort;
  while (port < preferredPort + 50) {
    const isAvail = await checkPortAvailable(port);
    if (isAvail) return port;
    port++;
  }
  return 0; // OS assigns an ephemeral port
}

async function startNextServer({ appDir, preferredPort = 3000 }) {
  loadEnvironment(appDir);

  const requestedPort = await findAvailablePort(preferredPort);
  console.log(`[Electron Server] Preparing Next.js on port ${requestedPort || 'ephemeral'}...`);

  const app = next({
    dev: false,
    dir: appDir,
    hostname: '127.0.0.1',
    port: requestedPort || preferredPort,
  });

  const handle = app.getRequestHandler();
  await app.prepare();

  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0];
    logToFile(`${req.method} ${cleanPath}`);
    Promise.resolve(handle(req, res)).catch((err) => {
      console.error('[Electron Server] Request handler error:', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Internal Server Error');
      }
    });
  });

  return new Promise((resolve, reject) => {
    let retriedEphemeral = false;

    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE' && !retriedEphemeral) {
        retriedEphemeral = true;
        console.warn(`[Electron Server] Port ${requestedPort} became busy; retrying on ephemeral port...`);
        server.listen(0, '127.0.0.1');
        return;
      }
      console.error(`[Electron Server] Server error: ${err.message || err}`);
      reject(err);
    });

    server.listen(requestedPort, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
      const url = `http://127.0.0.1:${actualPort}`;
      console.log(`[Electron Server] Next.js ready and listening at ${url}`);
      resolve({
        server,
        port: actualPort,
        url,
      });
    });
  });
}

module.exports = {
  startNextServer,
  checkPortAvailable,
  loadEnvironment,
  logToFile,
};
