import type Database from 'better-sqlite3';
import {
  getHardwareConnectionConfig,
  sendEscPosBytes,
  type HardwareInterfaceMode,
} from './escposTransport.js';

export type DrawerMode = HardwareInterfaceMode;

export interface DrawerTriggerResult {
  triggered: boolean;
  mode: DrawerMode;
  target: string;
  message: string;
}

/**
 * Builds the standard ESC/POS drawer kick command: ESC p m t1 t2.
 * Compatible with SAT 22T UE thermal printer RJ11 port + SAT 119X cash drawer.
 * Channel '2' uses pin 2 (m=0), channel '5' uses pin 5 (m=1).
 */
export function buildDrawerKickBytes(channel: string = '2'): Buffer {
  const m = channel === '5' ? 0x01 : 0x00;
  return Buffer.from([0x1b, 0x70, m, 0x19, 0xfa]);
}

/**
 * Sends raw ESC/POS kick bytes to the SAT 119X cash drawer connected via RJ11 to the SAT 22T UE
 * thermal printer (via Windows USB printer share, Ethernet TCP:9100, or COM port).
 */
export async function openCashDrawer(db: Database.Database): Promise<DrawerTriggerResult> {
  const config = getHardwareConnectionConfig(db);
  if (config.mode === 'DISABLED' || !config.target) {
    return {
      triggered: false,
      mode: config.mode,
      target: config.target,
      message:
        'Cajón SAT 119X aún no vinculado a la impresora SAT 22T UE (configúralo en Reportes > Ajustes).',
    };
  }

  const bytes = buildDrawerKickBytes(config.channel);
  const res = await sendEscPosBytes(config, bytes, 'sat119x-kick');

  if (!res.sent) {
    return {
      triggered: false,
      mode: res.mode,
      target: res.target,
      message: res.message,
    };
  }

  return {
    triggered: true,
    mode: res.mode,
    target: res.target,
    message: `Pulso enviado al cajón vía SAT 22T UE (${res.message}).`,
  };
}
