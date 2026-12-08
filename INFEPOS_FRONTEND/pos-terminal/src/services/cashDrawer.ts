export type DrawerTrigger =
  | 'CASH_SALE'
  | 'CASH_RETURN'
  | 'SHIFT_OPEN'
  | 'SHIFT_CLOSE'
  | 'MANUAL'
  | 'TEST';

export interface CashDrawerConfig {
  enabled: boolean;
  mode: 'printer' | 'serial';
  printerName: string;
  comPort: string;
  pin: 0 | 1;
  openOnCashSale: boolean;
  openOnCashReturn: boolean;
  openOnShiftOpen: boolean;
  openOnShiftClose: boolean;
}

const STORAGE_KEY = 'pos_cash_drawer_config';

export const DEFAULT_DRAWER_CONFIG: CashDrawerConfig = {
  enabled: true,
  mode: 'printer',
  printerName: '',
  comPort: 'COM3',
  pin: 0,
  openOnCashSale: true,
  openOnCashReturn: true,
  openOnShiftOpen: true,
  openOnShiftClose: true,
};

export function getCashDrawerConfig(): CashDrawerConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DRAWER_CONFIG };
    return { ...DEFAULT_DRAWER_CONFIG, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_DRAWER_CONFIG };
  }
}

export function saveCashDrawerConfig(config: CashDrawerConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch (err) {
    console.warn('[CashDrawer] Failed to save config:', err);
  }
}

function shouldTrigger(config: CashDrawerConfig, trigger: DrawerTrigger): boolean {
  if (trigger === 'TEST' || trigger === 'MANUAL') return true;
  if (!config.enabled) return false;
  switch (trigger) {
    case 'CASH_SALE':
      return config.openOnCashSale;
    case 'CASH_RETURN':
      return config.openOnCashReturn;
    case 'SHIFT_OPEN':
      return config.openOnShiftOpen;
    case 'SHIFT_CLOSE':
      return config.openOnShiftClose;
    default:
      return false;
  }
}

/**
 * Triggers the physical POS cash drawer via Electron ESC/POS IPC.
 * Never throws so checkout/shift flows are never blocked if hardware is unplugged.
 */
export async function openCashDrawer(
  trigger: DrawerTrigger = 'MANUAL',
): Promise<{ success: boolean; error?: string; mode?: string; target?: string }> {
  const config = getCashDrawerConfig();
  if (!shouldTrigger(config, trigger)) {
    return { success: false, error: 'disabled_for_trigger' };
  }

  const electron = (window as any)?.electron;
  if (!electron?.drawer?.open) {
    return { success: false, error: 'Cash drawer hardware control requires the Desktop POS app.' };
  }

  try {
    const res = await electron.drawer.open({
      mode: config.mode,
      printerName: config.printerName || undefined,
      comPort: config.comPort || undefined,
      pin: config.pin,
    });
    return res || { success: false, error: 'No response from drawer IPC' };
  } catch (err: any) {
    console.warn(`[CashDrawer] Trigger "${trigger}" failed:`, err?.message || err);
    return { success: false, error: err?.message || 'Failed to open cash drawer' };
  }
}

