import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface TunnelStatus {
  running: boolean;
  url: string | null;
  qrDataUrl: string | null;
  startedAt: string | null;
  cloudflaredAvailable: boolean;
  cloudflaredPath: string | null;
  localUrls: Array<{ label: string; url: string; qrDataUrl: string }>;
  lastError: string | null;
}

let activeChild: ChildProcess | null = null;
let activeUrl: string | null = null;
let activeOrigin: string | null = null;
let activeQrDataUrl: string | null = null;
let startedAt: string | null = null;
let lastError: string | null = null;
let serverPort = Number(process.env.PORT || 3000);
let shutdownHookRegistered = false;

export function setServerPort(port: number): void {
  if (Number.isInteger(port) && port > 0 && port <= 65535) {
    serverPort = port;
  }
}

export function getActiveTunnelOrigin(): string | null {
  return activeOrigin;
}

export function findCloudflaredBinary(): string | null {
  const candidates: string[] = [];

  if (process.env.CLOUDFLARED_PATH?.trim()) {
    candidates.push(process.env.CLOUDFLARED_PATH.trim());
  }

  const isWin = process.platform === 'win32';
  const binName = isWin ? 'cloudflared.exe' : 'cloudflared';
  candidates.push(path.resolve(__dirname, '../../bin', binName));

  if (isWin) {
    candidates.push(
      'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
      'C:\\Program Files\\cloudflared\\cloudflared.exe'
    );
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe')
      );
    }
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const lookupCmd = isWin ? 'where.exe' : 'which';
  const res = spawnSync(lookupCmd, ['cloudflared'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status === 0 && res.stdout) {
    const firstLine = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (firstLine && fs.existsSync(firstLine)) {
      return firstLine;
    }
  }

  return null;
}

export async function getLocalNetworkUrls(
  port: number = serverPort
): Promise<Array<{ label: string; url: string; qrDataUrl: string }>> {
  const nets = os.networkInterfaces();
  const entries: Array<{ label: string; url: string }> = [];
  const seen = new Set<string>();

  for (const [ifaceName, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      const url = `http://${addr.address}:${port}`;
      if (seen.has(url)) continue;
      seen.add(url);
      entries.push({ label: ifaceName, url });
    }
  }

  const results: Array<{ label: string; url: string; qrDataUrl: string }> = [];
  for (const item of entries.slice(0, 3)) {
    const qrDataUrl = await QRCode.toDataURL(item.url, { margin: 1, width: 200 });
    results.push({ ...item, qrDataUrl });
  }
  return results;
}

export async function getTunnelStatus(port: number = serverPort): Promise<TunnelStatus> {
  const binPath = findCloudflaredBinary();
  const localUrls = await getLocalNetworkUrls(port);
  return {
    running: Boolean(activeChild && activeUrl),
    url: activeUrl,
    qrDataUrl: activeQrDataUrl,
    startedAt,
    cloudflaredAvailable: Boolean(binPath),
    cloudflaredPath: binPath,
    localUrls,
    lastError,
  };
}

function clearTunnelState(): void {
  activeChild = null;
  activeUrl = null;
  activeOrigin = null;
  activeQrDataUrl = null;
  startedAt = null;
}

const RESERVED_TUNNEL_SUBDOMAINS = new Set(['api', 'www', 'update', 'argotunnel']);

/**
 * Extracts a real Cloudflare Quick Tunnel URL while ignoring infrastructure hosts like api.trycloudflare.com.
 */
export function extractTunnelUrl(output: string): string | null {
  const matches = output.match(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/gi) || [];
  for (const candidate of matches) {
    const sub = candidate.replace(/^https:\/\//i, '').split('.')[0]?.toLowerCase() || '';
    if (sub && !RESERVED_TUNNEL_SUBDOMAINS.has(sub)) {
      return candidate;
    }
  }
  return null;
}

function registerShutdownHook(): void {
  if (shutdownHookRegistered) return;
  shutdownHookRegistered = true;
  const cleanup = () => {
    if (activeChild && !activeChild.killed) {
      activeChild.kill();
      clearTunnelState();
    }
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  process.once('exit', cleanup);
}

export async function startTunnel(port: number = serverPort): Promise<TunnelStatus> {
  if (activeChild && activeUrl) {
    return getTunnelStatus(port);
  }

  const binPath = findCloudflaredBinary();
  if (!binPath) {
    lastError =
      'No se encontró cloudflared en la PC. Instálalo con "winget install Cloudflare.cloudflared" o coloca cloudflared.exe en backend/bin/.';
    throw Object.assign(new Error(lastError), { statusCode: 400, code: 'CLOUDFLARED_MISSING' });
  }

  registerShutdownHook();
  lastError = null;

  const targetUrl = `http://127.0.0.1:${port}`;
  const child = spawn(binPath, ['tunnel', '--url', targetUrl, '--no-autoupdate'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeChild = child;

  const publicUrl = await new Promise<string>((resolve, reject) => {
    let settled = false;
    let outputBuffer = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        clearTunnelState();
        lastError = 'El túnel tardó demasiado en responder. Verifica tu conexión a internet.';
        reject(Object.assign(new Error(lastError), { statusCode: 504 }));
      }
    }, 20000);

    const handleChunk = (chunk: Buffer) => {
      outputBuffer += chunk.toString('utf8');
      if (outputBuffer.length > 16000) {
        outputBuffer = outputBuffer.slice(-8000);
      }
      if (child.exitCode !== null || child.killed) return;
      const foundUrl = extractTunnelUrl(outputBuffer);
      if (foundUrl && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(foundUrl);
      }
    };

    child.stdout?.on('data', handleChunk);
    child.stderr?.on('data', handleChunk);

    child.once('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        clearTunnelState();
        lastError = `No se pudo iniciar cloudflared: ${err.message}`;
        reject(Object.assign(new Error(lastError), { statusCode: 500 }));
      }
    });

    child.once('exit', (code) => {
      clearTunnelState();
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const offlineHint = /no such host|dial tcp|failed to request quick tunnel|network|timeout|connection refused/i.test(
          outputBuffer
        );
        lastError = offlineHint
          ? 'No hay conexión a internet para crear el túnel HTTPS. Usa el QR de Wi-Fi local si estás en la misma red.'
          : `cloudflared finalizó inesperadamente (código ${code ?? 'desconocido'}).`;
        reject(Object.assign(new Error(lastError), { statusCode: offlineHint ? 503 : 500 }));
      }
    });
  });

  if (child.exitCode !== null || child.killed) {
    clearTunnelState();
    lastError = 'No hay conexión a internet para crear el túnel HTTPS. Usa el QR de Wi-Fi local si estás en la misma red.';
    throw Object.assign(new Error(lastError), { statusCode: 503 });
  }

  activeUrl = publicUrl;
  activeOrigin = new URL(publicUrl).origin;
  activeQrDataUrl = await QRCode.toDataURL(publicUrl, { margin: 1, width: 220 });
  startedAt = new Date().toISOString();

  if (child.exitCode !== null || child.killed) {
    clearTunnelState();
    lastError = 'El túnel se cerró inmediatamente después de iniciar. Verifica tu conexión a internet.';
    throw Object.assign(new Error(lastError), { statusCode: 503 });
  }

  child.once('exit', () => {
    if (activeChild === child) {
      clearTunnelState();
    }
  });

  return getTunnelStatus(port);
}

export async function stopTunnel(): Promise<TunnelStatus> {
  if (activeChild && !activeChild.killed) {
    activeChild.kill();
  }
  clearTunnelState();
  lastError = null;
  return getTunnelStatus();
}
