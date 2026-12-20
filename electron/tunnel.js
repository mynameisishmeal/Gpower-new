const { app, ipcMain, safeStorage, shell } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const CLOUDFLARED_DOWNLOAD_URLS = {
  win32: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
  linux: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
  darwin: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz',
};

const QUICK_URL_REGEX = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const LOGIN_URL_REGEX = /https:\/\/dash\.cloudflare\.com\/argotunnel\?[^\s]+/i;
const HOSTNAME_REGEX = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;

let mainWindowRef = null;
let tunnelProc = null;
let loginProc = null;
let ipcRegistered = false;
let activeLocalPort = 3000;

let tunnelState = {
  status: 'stopped', // stopped | downloading | starting | connected | error | authenticating
  mode: 'quick', // quick | named
  publicUrl: '',
  autoStart: false,
  hasToken: false,
  hasCloudflareCert: false,
  namedAuthMethod: 'token', // token | oauth
  customHostname: '',
  tunnelId: '',
  tunnelName: '',
  binaryInstalled: false,
  downloadPercent: 0,
  message: '',
  lastError: '',
  updatedAt: new Date().toISOString(),
};

function getConfigFilePath() {
  return path.join(app.getPath('userData'), 'cloudflare-tunnel.json');
}

function getBinDir() {
  return path.join(app.getPath('userData'), 'bin');
}

function getLocalBinaryPath() {
  const filename = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  return path.join(getBinDir(), filename);
}

function getCertPath() {
  return path.join(os.homedir(), '.cloudflared', 'cert.pem');
}

function getNamedConfigPath() {
  return path.join(app.getPath('userData'), 'cf-named-config.yml');
}

function getNamedCredsPath(tunnelId) {
  return path.join(app.getPath('userData'), `cf-creds-${tunnelId}.json`);
}

function findInstalledCloudflared() {
  const localPath = getLocalBinaryPath();
  if (fs.existsSync(localPath)) return localPath;

  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\cloudflared\\cloudflared.exe',
      'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }
  return null;
}

function encryptSecret(plain) {
  if (!plain) return '';
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      return `enc:${safeStorage.encryptString(plain).toString('base64')}`;
    }
  } catch {
    // fallback if DPAPI unavailable
  }
  return `b64:${Buffer.from(plain, 'utf8').toString('base64')}`;
}

function decryptSecret(stored) {
  if (!stored || typeof stored !== 'string') return '';
  try {
    if (stored.startsWith('enc:') && safeStorage && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    }
    if (stored.startsWith('b64:')) {
      return Buffer.from(stored.slice(4), 'base64').toString('utf8');
    }
  } catch {
    return '';
  }
  return '';
}

function loadConfig() {
  try {
    const file = getConfigFilePath();
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveConfig(partial) {
  const current = loadConfig();
  const next = { ...current, ...partial };
  try {
    fs.mkdirSync(path.dirname(getConfigFilePath()), { recursive: true });
    fs.writeFileSync(getConfigFilePath(), JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('[CloudflareTunnel] Failed to save config:', err?.message || err);
  }
  return next;
}

function getCleanStatus() {
  const cfg = loadConfig();
  return {
    status: tunnelState.status,
    mode: tunnelState.mode || cfg.mode || 'quick',
    publicUrl: tunnelState.publicUrl || (cfg.mode === 'named' ? cfg.publicUrl || '' : ''),
    autoStart: Boolean(cfg.autoStart),
    hasToken: Boolean(cfg.encryptedToken),
    hasCloudflareCert: fs.existsSync(getCertPath()),
    namedAuthMethod: cfg.namedAuthMethod || 'token',
    customHostname: cfg.customHostname || '',
    tunnelId: cfg.tunnelId || '',
    tunnelName: cfg.tunnelName || '',
    binaryInstalled: Boolean(findInstalledCloudflared()),
    downloadPercent: tunnelState.downloadPercent || 0,
    message: tunnelState.message || '',
    lastError: tunnelState.lastError || '',
    updatedAt: tunnelState.updatedAt,
  };
}

function emitStatus(updates = {}) {
  tunnelState = {
    ...tunnelState,
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  const payload = getCleanStatus();
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send('tunnel:status', payload);
  }
  return payload;
}

function downloadFileFollowingRedirects(url, destPath, onProgress, redirectsLeft = 6) {
  return new Promise((resolve, reject) => {
    if (redirectsLeft <= 0) {
      reject(new Error('Too many redirects downloading cloudflared'));
      return;
    }
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Gpower-CRM-Desktop' } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).href;
          downloadFileFollowingRedirects(nextUrl, destPath, onProgress, redirectsLeft - 1)
            .then(resolve)
            .catch(reject);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`Failed to download cloudflared (HTTP ${res.statusCode})`));
          return;
        }

        const total = parseInt(res.headers['content-length'] || '0', 10);
        let received = 0;
        const out = fs.createWriteStream(destPath);

        res.on('data', (chunk) => {
          received += chunk.length;
          if (total > 0 && typeof onProgress === 'function') {
            onProgress(Math.min(100, Math.round((received * 100) / total)));
          }
        });
        res.pipe(out);
        out.on('finish', () => {
          out.close(() => resolve(destPath));
        });
        out.on('error', (err) => {
          fs.unlink(destPath, () => {});
          reject(err);
        });
      }
    );
    req.on('error', (err) => reject(err));
    req.setTimeout(60000, () => {
      req.destroy(new Error('Download timed out'));
    });
  });
}

async function ensureCloudflaredBinary() {
  const existing = findInstalledCloudflared();
  if (existing) return existing;

  const downloadUrl = CLOUDFLARED_DOWNLOAD_URLS[process.platform];
  if (!downloadUrl) {
    throw new Error(`Automatic cloudflared download is not supported on ${process.platform}`);
  }

  fs.mkdirSync(getBinDir(), { recursive: true });
  const finalPath = getLocalBinaryPath();
  const tmpPath = `${finalPath}.${crypto.randomUUID()}.tmp`;

  emitStatus({
    status: 'downloading',
    downloadPercent: 0,
    message: 'Downloading remote connection helper...',
    lastError: '',
  });

  try {
    let lastEmittedPct = -1;
    await downloadFileFollowingRedirects(downloadUrl, tmpPath, (pct) => {
      if (pct >= lastEmittedPct + 5 || pct === 100) {
        lastEmittedPct = pct;
        emitStatus({
          status: 'downloading',
          downloadPercent: pct,
          message: `Downloading remote connection helper (${pct}%)...`,
        });
      }
    });
    fs.renameSync(tmpPath, finalPath);
    if (process.platform !== 'win32') {
      fs.chmodSync(finalPath, 0o755);
    }
    emitStatus({ binaryInstalled: true, downloadPercent: 100 });
    return finalPath;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

/**
 * Publishes the active Cloudflare Tunnel URL directly into MongoDB's global Settings document
 * so every Z108 terminal on 4G or remote Wi-Fi picks up the Shop PC tunnel automatically.
 */
async function syncTunnelUrlToMongo(publicUrl, mode) {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri || !publicUrl) return false;

  let client = null;
  try {
    const mongoose = require('mongoose');
    const MongoClient = mongoose.mongo.MongoClient;
    client = new MongoClient(mongoUri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    await client.connect();
    const db = client.db();
    const settingsCol = db.collection('settings');

    const existingDoc =
      (await settingsCol.findOne({ singletonKey: 'global' })) || (await settingsCol.findOne({}));
    const currentEndpoints = Array.isArray(existingDoc?.serverEndpoints)
      ? existingDoc.serverEndpoints
      : [];

    const filtered = currentEndpoints.filter(
      (ep) => ep && ep.id !== 'cf-tunnel' && ep.url !== publicUrl
    );
    const localPcs = filtered.filter((ep) => ep.type === 'local-pc');
    const others = filtered.filter((ep) => ep.type !== 'local-pc');

    const cfEntry = {
      id: 'cf-tunnel',
      name: mode === 'named' ? 'Shop Computer (Permanent Link)' : 'Shop Computer (Remote Link)',
      url: publicUrl.replace(/\/+$/, ''),
      type: 'cloudflare',
      priority: localPcs.length + 1,
      enabled: true,
    };

    const reindexed = [...localPcs, cfEntry, ...others].map((ep, idx) => ({
      ...ep,
      priority: idx + 1,
    }));

    const targetFilter = existingDoc?._id ? { _id: existingDoc._id } : { singletonKey: 'global' };
    await settingsCol.updateOne(
      targetFilter,
      {
        $set: {
          singletonKey: 'global',
          serverEndpoints: reindexed,
          'cloudflareTunnel.enabled': true,
          'cloudflareTunnel.mode': mode,
          'cloudflareTunnel.publicUrl': publicUrl.replace(/\/+$/, ''),
          'cloudflareTunnel.updatedAt': new Date(),
        },
      },
      { upsert: true }
    );

    console.log(`[CloudflareTunnel] Synced live URL to MongoDB Settings: ${publicUrl}`);
    return true;
  } catch (err) {
    console.warn('[CloudflareTunnel] Could not sync URL to MongoDB:', err?.message || err);
    return false;
  } finally {
    if (client) {
      await client.close().catch(() => {});
    }
  }
}

function stopTunnel() {
  if (tunnelProc) {
    const proc = tunnelProc;
    tunnelProc = null;
    try {
      proc.kill();
    } catch {
      // ignore
    }
  }
  if (loginProc) {
    const lproc = loginProc;
    loginProc = null;
    try {
      lproc.kill();
    } catch {
      // ignore
    }
  }
  return emitStatus({
    status: 'stopped',
    ...(tunnelState.mode === 'quick' ? { publicUrl: '' } : {}),
    message: 'Remote link turned off',
    lastError: '',
  });
}

async function startQuickTunnel(port = activeLocalPort) {
  stopTunnel();
  activeLocalPort = port || activeLocalPort || 3000;

  let binPath;
  try {
    binPath = await ensureCloudflaredBinary();
  } catch (err) {
    return emitStatus({
      status: 'error',
      mode: 'quick',
      lastError: err?.message || 'Could not download remote connection helper',
      message: 'Could not download remote connection helper',
    });
  }

  saveConfig({ mode: 'quick' });
  emitStatus({
    status: 'starting',
    mode: 'quick',
    publicUrl: '',
    message: 'Starting free Quick Link...',
    lastError: '',
  });

  return new Promise((resolve) => {
    let settled = false;
    let urlFound = false;
    const args = [
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--url',
      `http://127.0.0.1:${activeLocalPort}`,
    ];
    const proc = spawn(binPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    tunnelProc = proc;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(
          emitStatus({
            status: 'starting',
            mode: 'quick',
            message: 'Still connecting... please wait a moment.',
          })
        );
      }
    }, 15000);

    const handleOutput = (chunk) => {
      if (tunnelProc !== proc) return;
      const text = chunk.toString('utf8');
      const match = text.match(QUICK_URL_REGEX);
      if (match && !urlFound) {
        urlFound = true;
        clearTimeout(timer);
        const liveUrl = match[0];
        saveConfig({ mode: 'quick', publicUrl: liveUrl });
        const payload = emitStatus({
          status: 'connected',
          mode: 'quick',
          publicUrl: liveUrl,
          message: 'Quick Link is live and shared with your Z108 handhelds',
          lastError: '',
        });
        void syncTunnelUrlToMongo(liveUrl, 'quick');
        if (!settled) {
          settled = true;
          resolve(payload);
        }
      }
    };

    proc.stdout.on('data', handleOutput);
    proc.stderr.on('data', handleOutput);

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (tunnelProc === proc) tunnelProc = null;
      const payload = emitStatus({
        status: 'error',
        mode: 'quick',
        publicUrl: '',
        lastError: err?.message || 'Could not start remote link',
        message: 'Quick Link failed to start',
      });
      if (!settled) {
        settled = true;
        resolve(payload);
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      const wasActive = tunnelProc === proc;
      if (wasActive) {
        tunnelProc = null;
        if (tunnelState.status !== 'stopped') {
          emitStatus({
            status: urlFound ? 'stopped' : 'error',
            mode: 'quick',
            publicUrl: '',
            ...(urlFound
              ? { message: code === 0 ? 'Quick Link turned off' : `Quick Link stopped unexpectedly (code ${code})` }
              : {
                  lastError: `Could not connect Quick Link (code ${code})`,
                  message: 'Quick Link could not connect',
                }),
          });
        }
      }
      if (!settled) {
        settled = true;
        resolve(getCleanStatus());
      }
    });
  });
}

async function startNamedTunnelWithToken({ token, publicUrl, autoStart }, port = activeLocalPort) {
  stopTunnel();
  activeLocalPort = port || activeLocalPort || 3000;

  const cfg = loadConfig();
  const effectiveToken = (typeof token === 'string' && token.trim()) || decryptSecret(cfg.encryptedToken);
  const cleanUrl = (typeof publicUrl === 'string' && publicUrl.trim() ? publicUrl.trim() : cfg.publicUrl || '').replace(
    /\/+$/,
    ''
  );

  if (!effectiveToken) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: 'Paste your Cloudflare setup key first',
      message: 'Missing setup key',
    });
  }

  if (cleanUrl) {
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      return emitStatus({
        status: 'error',
        mode: 'named',
        lastError: 'Web address must start with https:// (e.g. https://pos.yourshop.com)',
        message: 'Invalid web address',
      });
    }
  }

  let binPath;
  try {
    binPath = await ensureCloudflaredBinary();
  } catch (err) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: err?.message || 'Could not download remote connection helper',
      message: 'Could not download remote connection helper',
    });
  }

  saveConfig({
    mode: 'named',
    namedAuthMethod: 'token',
    publicUrl: cleanUrl,
    encryptedToken: encryptSecret(effectiveToken),
    ...(typeof autoStart === 'boolean' ? { autoStart } : {}),
  });

  emitStatus({
    status: 'starting',
    mode: 'named',
    publicUrl: cleanUrl,
    message: 'Connecting your permanent web address...',
    lastError: '',
  });

  return new Promise((resolve) => {
    let settled = false;
    let connected = false;
    // Pass secret token exclusively via child process environment (never CLI argv)
    const proc = spawn(binPath, ['tunnel', '--no-autoupdate', '--protocol', 'http2', 'run'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, TUNNEL_TOKEN: effectiveToken },
    });
    tunnelProc = proc;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(
          emitStatus({
            status: 'starting',
            mode: 'named',
            publicUrl: cleanUrl,
            message: 'Still connecting permanent web address... please wait.',
          })
        );
      }
    }, 10000);

    const handleOutput = (chunk) => {
      if (tunnelProc !== proc) return;
      const text = chunk.toString('utf8');
      if (/Registered tunnel connection/i.test(text) && !connected) {
        connected = true;
        clearTimeout(timer);
        const payload = emitStatus({
          status: 'connected',
          mode: 'named',
          publicUrl: cleanUrl,
          message: cleanUrl
            ? `Permanent address live (${cleanUrl})`
            : 'Permanent remote link connected',
          lastError: '',
        });
        if (cleanUrl) void syncTunnelUrlToMongo(cleanUrl, 'named');
        if (!settled) {
          settled = true;
          resolve(payload);
        }
      } else if (/Invalid tunnel secret|Provided Tunnel token is not valid|Unauthorized/i.test(text)) {
        clearTimeout(timer);
        stopTunnel();
        const payload = emitStatus({
          status: 'error',
          mode: 'named',
          lastError: 'Invalid setup key — please copy it again from your Cloudflare dashboard',
          message: 'Cloudflare rejected the setup key',
        });
        if (!settled) {
          settled = true;
          resolve(payload);
        }
      }
    };

    proc.stdout.on('data', handleOutput);
    proc.stderr.on('data', handleOutput);

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (tunnelProc === proc) tunnelProc = null;
      const payload = emitStatus({
        status: 'error',
        mode: 'named',
        lastError: err?.message || 'Could not start permanent remote link',
        message: 'Permanent address failed to start',
      });
      if (!settled) {
        settled = true;
        resolve(payload);
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (tunnelProc === proc) {
        tunnelProc = null;
        if (tunnelState.status !== 'stopped' && tunnelState.status !== 'error') {
          emitStatus({
            status: connected ? 'stopped' : 'error',
            mode: 'named',
            ...(connected
              ? { message: code === 0 ? 'Remote link turned off' : `Remote link stopped unexpectedly (code ${code})` }
              : {
                  lastError: `Could not connect permanent address (code ${code})`,
                  message: 'Permanent address failed to connect',
                }),
          });
        }
      }
      if (!settled) {
        settled = true;
        resolve(getCleanStatus());
      }
    });
  });
}

/**
 * Interactive "Sign in with Cloudflare" browser OAuth flow via `cloudflared tunnel login`.
 * Opens the official Cloudflare domain authorization page in the default browser and saves cert.pem.
 */
async function signInWithCloudflareBrowser() {
  let binPath;
  try {
    binPath = await ensureCloudflaredBinary();
  } catch (err) {
    return emitStatus({
      status: 'error',
      lastError: err?.message || 'Failed to prepare cloudflared',
      message: 'Could not download cloudflared',
    });
  }

  if (loginProc) {
    try {
      loginProc.kill();
    } catch {
      // ignore
    }
    loginProc = null;
  }

  emitStatus({
    status: 'authenticating',
    message: 'Opening Cloudflare sign-in in your browser — pick your domain and click Approve...',
    lastError: '',
  });

  return new Promise((resolve) => {
    let browserOpened = false;
    let settled = false;
    const proc = spawn(binPath, ['tunnel', '--no-autoupdate', 'login'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    loginProc = proc;

    const onOutput = (chunk) => {
      const text = chunk.toString('utf8');
      const urlMatch = text.match(LOGIN_URL_REGEX);
      if (urlMatch && !browserOpened) {
        browserOpened = true;
        shell.openExternal(urlMatch[0]).catch(() => {});
      }
    };

    proc.stdout.on('data', onOutput);
    proc.stderr.on('data', onOutput);

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(
          emitStatus({
            status: 'authenticating',
            message: 'Waiting for you to click Approve in your browser...',
          })
        );
      }
    }, 6000);

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (loginProc === proc) loginProc = null;
      const payload = emitStatus({
        status: 'error',
        lastError: err?.message || 'Could not launch Cloudflare sign-in',
        message: 'Sign-in failed to start',
      });
      if (!settled) {
        settled = true;
        resolve(payload);
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (loginProc === proc) loginProc = null;
      const payload =
        code === 0 && fs.existsSync(getCertPath())
          ? emitStatus({
              status: tunnelProc ? 'connected' : 'stopped',
              hasCloudflareCert: true,
              message: 'Signed in! Now enter your permanent web address below.',
              lastError: '',
            })
          : emitStatus({
              status: 'error',
              lastError: 'Cloudflare sign-in was cancelled or timed out',
              message: 'Sign-in did not finish',
            });
      if (!settled) {
        settled = true;
        resolve(payload);
      }
    });
  });
}

function execCloudflared(binPath, args) {
  return new Promise((resolve, reject) => {
    execFile(binPath, args, { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || stdout || err.message || '').trim()));
      } else {
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    });
  });
}

/**
 * After "Sign in with Cloudflare" succeeds (cert.pem exists), creates & routes a permanent
 * custom domain tunnel (e.g. pos.yourdomain.com -> http://127.0.0.1:3000) in one click.
 */
async function provisionAndStartOAuthNamedTunnel({ hostname, autoStart }, port = activeLocalPort) {
  stopTunnel();
  activeLocalPort = port || activeLocalPort || 3000;

  const cleanHost = String(hostname || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();

  if (!cleanHost || !HOSTNAME_REGEX.test(cleanHost)) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: 'Enter a valid web address like pos.yourshop.com',
      message: 'Invalid web address',
    });
  }

  if (!fs.existsSync(getCertPath())) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: 'Please click "Sign in with Cloudflare" first',
      message: 'Not signed in yet',
    });
  }

  let binPath;
  try {
    binPath = await ensureCloudflaredBinary();
  } catch (err) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: err?.message || 'Could not download remote connection helper',
    });
  }

  emitStatus({
    status: 'starting',
    mode: 'named',
    message: `Setting up ${cleanHost}...`,
    lastError: '',
  });

  try {
    const cfg = loadConfig();
    let tunnelId = cfg.tunnelId || '';
    let tunnelName = cfg.tunnelName || '';
    let credsPath = tunnelId ? getNamedCredsPath(tunnelId) : '';

    if (!tunnelId || !credsPath || !fs.existsSync(credsPath)) {
      tunnelName = `gpower-pos-${crypto.randomBytes(3).toString('hex')}`;
      const tempCreds = path.join(app.getPath('userData'), `cf-creds-${tunnelName}.json`);
      const { stdout, stderr } = await execCloudflared(binPath, [
        'tunnel',
        '--no-autoupdate',
        'create',
        '--credentials-file',
        tempCreds,
        tunnelName,
      ]);
      const combined = `${stdout}\n${stderr}`;
      const uuidMatch = combined.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if (!uuidMatch) {
        throw new Error('Could not parse created tunnel ID from Cloudflare');
      }
      tunnelId = uuidMatch[0];
      credsPath = getNamedCredsPath(tunnelId);
      fs.renameSync(tempCreds, credsPath);
    }

    // Route DNS CNAME cleanly (--overwrite-dns allows seamlessly updating hostname!)
    await execCloudflared(binPath, [
      'tunnel',
      '--no-autoupdate',
      'route',
      'dns',
      '--overwrite-dns',
      tunnelId,
      cleanHost,
    ]);

    const yamlConfig = [
      `tunnel: ${tunnelId}`,
      `credentials-file: ${credsPath.replace(/\\/g, '/')}`,
      'ingress:',
      `  - hostname: ${cleanHost}`,
      `    service: http://127.0.0.1:${activeLocalPort}`,
      '  - service: http_status:404',
      '',
    ].join('\n');
    fs.writeFileSync(getNamedConfigPath(), yamlConfig, 'utf8');

    const publicUrl = `https://${cleanHost}`;
    saveConfig({
      mode: 'named',
      namedAuthMethod: 'oauth',
      customHostname: cleanHost,
      publicUrl,
      tunnelId,
      tunnelName,
      ...(typeof autoStart === 'boolean' ? { autoStart } : {}),
    });

    return await startSavedOAuthNamedTunnel(activeLocalPort);
  } catch (err) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: err?.message || 'Could not set up your permanent web address',
      message: 'Could not connect web address',
    });
  }
}

async function startSavedOAuthNamedTunnel(port = activeLocalPort) {
  stopTunnel();
  activeLocalPort = port || activeLocalPort || 3000;
  const cfg = loadConfig();
  if (!cfg.tunnelId || !fs.existsSync(getNamedConfigPath())) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: 'Permanent web address is not set up yet',
    });
  }
  let binPath;
  try {
    binPath = await ensureCloudflaredBinary();
  } catch (err) {
    return emitStatus({
      status: 'error',
      mode: 'named',
      lastError: err?.message || 'Could not download remote connection helper',
      message: 'Could not download remote connection helper',
    });
  }
  const publicUrl = cfg.publicUrl || (cfg.customHostname ? `https://${cfg.customHostname}` : '');

  // Keep ingress port aligned with current internal server port
  const credsPath = getNamedCredsPath(cfg.tunnelId);
  if (cfg.customHostname && fs.existsSync(credsPath)) {
    const yamlConfig = [
      `tunnel: ${cfg.tunnelId}`,
      `credentials-file: ${credsPath.replace(/\\/g, '/')}`,
      'ingress:',
      `  - hostname: ${cfg.customHostname}`,
      `    service: http://127.0.0.1:${activeLocalPort}`,
      '  - service: http_status:404',
      '',
    ].join('\n');
    fs.writeFileSync(getNamedConfigPath(), yamlConfig, 'utf8');
  }

  emitStatus({
    status: 'starting',
    mode: 'named',
    publicUrl,
    message: `Connecting ${publicUrl}...`,
    lastError: '',
  });

  return new Promise((resolve) => {
    let settled = false;
    let connected = false;
    const proc = spawn(
      binPath,
      ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--config', getNamedConfigPath(), 'run', cfg.tunnelId],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );
    tunnelProc = proc;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(
          emitStatus({
            status: 'starting',
            mode: 'named',
            publicUrl,
            message: `Still connecting ${publicUrl}... please wait.`,
          })
        );
      }
    }, 10000);

    const handleOutput = (chunk) => {
      if (tunnelProc !== proc) return;
      const text = chunk.toString('utf8');
      if (/Registered tunnel connection/i.test(text) && !connected) {
        connected = true;
        clearTimeout(timer);
        const payload = emitStatus({
          status: 'connected',
          mode: 'named',
          publicUrl,
          message: `Connected at ${publicUrl}`,
          lastError: '',
        });
        if (publicUrl) void syncTunnelUrlToMongo(publicUrl, 'named');
        if (!settled) {
          settled = true;
          resolve(payload);
        }
      }
    };

    proc.stdout.on('data', handleOutput);
    proc.stderr.on('data', handleOutput);

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (tunnelProc === proc) tunnelProc = null;
      const payload = emitStatus({
        status: 'error',
        mode: 'named',
        lastError: err?.message || 'Could not start permanent remote link',
        message: 'Permanent address failed to start',
      });
      if (!settled) {
        settled = true;
        resolve(payload);
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (tunnelProc === proc) {
        tunnelProc = null;
        if (tunnelState.status !== 'stopped' && tunnelState.status !== 'error') {
          emitStatus({
            status: connected ? 'stopped' : 'error',
            mode: 'named',
            ...(connected
              ? { message: code === 0 ? 'Tunnel stopped' : `Tunnel exited (code ${code})` }
              : {
                  lastError: `Tunnel exited (code ${code})`,
                  message: 'Permanent address failed to connect',
                }),
          });
        }
      }
      if (!settled) {
        settled = true;
        resolve(getCleanStatus());
      }
    });
  });
}

function initTunnelManager(mainWindow, port = 3000) {
  mainWindowRef = mainWindow;
  if (port) activeLocalPort = port;
}

async function autoStartTunnelIfEnabled(port = 3000) {
  activeLocalPort = port || 3000;
  const cfg = loadConfig();
  if (!cfg.autoStart) return;

  console.log(`[CloudflareTunnel] Auto-starting saved ${cfg.mode || 'quick'} tunnel...`);
  if (cfg.mode === 'named') {
    if (cfg.namedAuthMethod === 'oauth' && cfg.tunnelId) {
      await startSavedOAuthNamedTunnel(activeLocalPort);
    } else if (cfg.encryptedToken) {
      await startNamedTunnelWithToken({}, activeLocalPort);
    }
  } else {
    await startQuickTunnel(activeLocalPort);
  }
}

function setupTunnelIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle('tunnel:get-status', () => getCleanStatus());

  ipcMain.handle('tunnel:start-quick', async (_event, opts = {}) => {
    if (typeof opts?.autoStart === 'boolean') {
      saveConfig({ autoStart: opts.autoStart, mode: 'quick' });
    }
    return await startQuickTunnel(activeLocalPort);
  });

  ipcMain.handle('tunnel:start-named-token', async (_event, opts = {}) => {
    return await startNamedTunnelWithToken(opts || {}, activeLocalPort);
  });

  ipcMain.handle('tunnel:sign-in-cloudflare', async () => {
    return await signInWithCloudflareBrowser();
  });

  ipcMain.handle('tunnel:provision-oauth-domain', async (_event, opts = {}) => {
    return await provisionAndStartOAuthNamedTunnel(opts || {}, activeLocalPort);
  });

  ipcMain.handle('tunnel:start-saved', async () => {
    const cfg = loadConfig();
    if (cfg.mode === 'named') {
      if (cfg.namedAuthMethod === 'oauth' && cfg.tunnelId) {
        return await startSavedOAuthNamedTunnel(activeLocalPort);
      }
      return await startNamedTunnelWithToken({}, activeLocalPort);
    }
    return await startQuickTunnel(activeLocalPort);
  });

  ipcMain.handle('tunnel:stop', () => stopTunnel());

  ipcMain.handle('tunnel:set-autostart', (_event, enabled) => {
    saveConfig({ autoStart: Boolean(enabled) });
    return getCleanStatus();
  });

  ipcMain.handle('tunnel:open-dashboard', async () => {
    await shell.openExternal('https://one.dash.cloudflare.com/?to=/:account/networks/tunnels');
    return { success: true };
  });
}

module.exports = {
  initTunnelManager,
  setupTunnelIpc,
  autoStartTunnelIfEnabled,
  stopTunnel,
};
