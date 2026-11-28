import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';

const execFileAsync = promisify(execFile);

export type HardwareInterfaceMode = 'DISABLED' | 'PRINTER_SHARE' | 'NETWORK_TCP' | 'SERIAL_PORT';

export interface HardwareConnectionConfig {
  mode: HardwareInterfaceMode;
  target: string;
  channel: string;
}

export interface TransportSendResult {
  sent: boolean;
  mode: HardwareInterfaceMode;
  target: string;
  message: string;
}

/**
 * Reads SAT 22T UE / SAT 119X hardware transport settings from SQLite.
 */
export function getHardwareConnectionConfig(db: Database.Database): HardwareConnectionConfig {
  const rows = db
    .prepare(
      "SELECT key, value FROM settings WHERE key IN ('drawer_mode', 'drawer_target', 'drawer_pin_channel')"
    )
    .all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const rawMode = map.get('drawer_mode') || 'DISABLED';
  const mode: HardwareInterfaceMode =
    rawMode === 'PRINTER_SHARE' || rawMode === 'NETWORK_TCP' || rawMode === 'SERIAL_PORT'
      ? rawMode
      : 'DISABLED';

  return {
    mode,
    target: (map.get('drawer_target') || '').trim(),
    channel: map.get('drawer_pin_channel') || '2',
  };
}

function sendTcpBytes(host: string, port: number, payload: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(3000);
    socket.on('timeout', () => finish(new Error(`Tiempo de espera agotado conectando a ${host}:${port}`)));
    socket.on('error', (err) => finish(err));
    socket.connect(port, host, () => {
      socket.write(payload, (writeErr) => {
        if (writeErr) {
          finish(writeErr);
        } else {
          socket.end(() => finish());
        }
      });
    });
  });
}

/**
 * Sends raw ESC/POS bytes to the configured SAT 22T UE interface (Ethernet TCP 9100,
 * Windows USB shared printer queue, or COM serial port).
 */
export async function sendEscPosBytes(
  config: HardwareConnectionConfig,
  bytes: Buffer,
  jobPrefix: string = 'sat22t'
): Promise<TransportSendResult> {
  if (config.mode === 'DISABLED' || !config.target) {
    return {
      sent: false,
      mode: config.mode,
      target: config.target,
      message: 'Impresora SAT 22T UE no configurada aún.',
    };
  }

  if (config.mode === 'NETWORK_TCP') {
    const match = config.target.match(/^([a-zA-Z0-9.-]+)(?::(\d{1,5}))?$/);
    if (!match) {
      throw new Error('Formato de IP inválido. Usa 192.168.1.100 o 192.168.1.100:9100.');
    }
    const host = match[1];
    const port = match[2] ? Number(match[2]) : 9100;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Puerto TCP inválido (usa 9100).');
    }

    await sendTcpBytes(host, port, bytes);
    return {
      sent: true,
      mode: config.mode,
      target: `${host}:${port}`,
      message: `Ethernet ${host}:${port}`,
    };
  }

  if (config.mode === 'PRINTER_SHARE') {
    if (process.platform !== 'win32') {
      return {
        sent: false,
        mode: config.mode,
        target: config.target,
        message: 'La cola compartida de Windows requiere ejecutarse en Windows.',
      };
    }

    if (!/^\\\\[a-zA-Z0-9._-]+\\[a-zA-Z0-9._$ -]+$/.test(config.target)) {
      throw new Error(
        'Formato de impresora compartida inválido. Usa el formato \\\\localhost\\SAT22T sin caracteres especiales.'
      );
    }

    const tmpFile = path.join(os.tmpdir(), `${jobPrefix}-${crypto.randomUUID()}.bin`);
    fs.writeFileSync(tmpFile, bytes);
    try {
      await execFileAsync('cmd.exe', ['/c', 'copy', '/b', tmpFile, config.target]);
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    }

    return {
      sent: true,
      mode: config.mode,
      target: config.target,
      message: `USB compartida (${config.target})`,
    };
  }

  // SERIAL_PORT (e.g., COM3)
  if (!/^COM\d{1,2}$/i.test(config.target)) {
    throw new Error('Puerto serial inválido. Usa el formato COM3.');
  }

  const normalizedPort = config.target.toUpperCase();
  const portPath = `\\\\.\\${normalizedPort}`;
  const fd = fs.openSync(portPath, 'w');
  try {
    fs.writeSync(fd, bytes);
  } finally {
    fs.closeSync(fd);
  }

  return {
    sent: true,
    mode: config.mode,
    target: normalizedPort,
    message: `Puerto ${normalizedPort}`,
  };
}
