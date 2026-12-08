import './polyfill.js';
import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater } from 'electron-updater';
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import path, { dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

import type * as sqlite3Types from 'sqlite3';

const require = createRequire(import.meta.url);
const sqlite3 = require('sqlite3').verbose();

const currentDir = dirname(fileURLToPath(import.meta.url));

const isDev = process.env.NODE_ENV === 'development' || !!process.env.VITE_DEV_SERVER_URL;

let mainWindow: BrowserWindow | null = null;
let db: sqlite3Types.Database | null = null;

function initDb() {
  const dbPath = path.join(app.getPath('userData'), 'pos-offline.sqlite');
  db = new sqlite3.Database(dbPath, (err: Error | null) => {
    if (err) console.error('Database open error:', err);
    else console.log('SQLite database opened at', dbPath);
  });

  // Create tables for offline data
  db!.serialize(() => {
    db!.run(`
      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        price REAL NOT NULL,
        vatRate REAL NOT NULL,
        sku TEXT,
        barcode TEXT,
        categoryId TEXT,
        stockQuantity REAL DEFAULT 0,
        status TEXT DEFAULT 'ACTIVE'
      );
    `);
    db!.run(`ALTER TABLE products ADD COLUMN stockQuantity REAL DEFAULT 0`, () => {});
    db!.run(`ALTER TABLE products ADD COLUMN status TEXT DEFAULT 'ACTIVE'`, () => {});
    db!.run(`
      CREATE TABLE IF NOT EXISTS inventory (
        productId TEXT PRIMARY KEY,
        quantity INTEGER NOT NULL
      );
    `);
    db!.run(`
      CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT DEFAULT 'PENDING',
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    db!.run(`
      CREATE TABLE IF NOT EXISTS cashiers (
        id TEXT PRIMARY KEY,
        firstName TEXT NOT NULL,
        lastName TEXT,
        pinCodeHash TEXT
      );
    `);
    
    // Migration: Add barcode column if it doesn't exist
    db!.all("PRAGMA table_info(products)", (err: Error | null, columns: any[]) => {
      if (!err && columns) {
        if (!columns.some((c: any) => c.name === 'barcode')) {
          db!.run("ALTER TABLE products ADD COLUMN barcode TEXT", (err: Error | null) => {
            if (!err) console.log("Added barcode column to products table");
          });
        }
        if (!columns.some((c: any) => c.name === 'status')) {
          db!.run("ALTER TABLE products ADD COLUMN status TEXT DEFAULT 'ACTIVE'", (err: Error | null) => {
            if (!err) console.log("Added status column to products table");
          });
        }
      }
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(currentDir, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL || 'http://localhost:5174');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(currentDir, '../dist/index.html'));
    // Security: Block DevTools keyboard shortcuts and disable menu in production
    mainWindow.setMenu(null);
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (
        (input.control && input.shift && input.key.toLowerCase() === 'i') ||
        (input.meta && input.alt && input.key.toLowerCase() === 'i') ||
        input.key === 'F12'
      ) {
        event.preventDefault();
      }
    });
  }
}

app.whenReady().then(() => {
  initDb();
  createWindow();

  // Background update check on startup in production
  if (!isDev) {
    autoUpdater.checkForUpdatesAndNotify().catch((err: any) => {
      console.log('Initial update check error:', err?.message || err);
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Auto Updater Setup & IPC Handlers
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

autoUpdater.on('update-available', (info) => {
  console.log('Update available:', info?.version);
  mainWindow?.webContents.send('updater:update-available', info);
});

autoUpdater.on('update-downloaded', (info) => {
  console.log('Update downloaded:', info?.version);
  mainWindow?.webContents.send('updater:update-downloaded', info);
});

autoUpdater.on('error', (err) => {
  console.log('autoUpdater error:', err?.message || err);
});

ipcMain.handle('updater:get-version', () => {
  return app.getVersion();
});

ipcMain.handle('updater:check', async () => {
  if (isDev) {
    return { status: 'dev_mode', message: 'Updates disabled in development mode' };
  }
  try {
    const res = await autoUpdater.checkForUpdates();
    return { status: 'checked', updateInfo: res?.updateInfo };
  } catch (err: any) {
    return { status: 'error', message: err?.message || 'Check failed' };
  }
});

ipcMain.handle('updater:install', () => {
  autoUpdater.quitAndInstall(false, true);
});

// Statement Cache for Optimization
const statementCache = new Map<string, sqlite3Types.Statement>();

ipcMain.handle('db:query', (_event, sql, ...params) => {
  return new Promise((resolve, reject) => {
    if (!db) return reject(new Error('DB not initialized'));
    
    // Attempt to retrieve pre-compiled statement from cache
    let stmt = statementCache.get(sql);
    
    if (!stmt) {
      try {
        stmt = db.prepare(sql, (err: Error | null) => {
          if (err) {
            // Remove from cache if prepare failed
            statementCache.delete(sql);
            return reject(err);
          }
        });
        // Cache the compiled binary statement
        statementCache.set(sql, stmt);
      } catch (err) {
        return reject(err);
      }
    }
    
    // Wait for the next tick to ensure prepare callback is executed if it was just created
    process.nextTick(() => {
      // If stmt was deleted from cache, it means prepare failed
      if (!statementCache.has(sql)) return;
      
      if (sql.trim().toLowerCase().startsWith('select') || sql.trim().toLowerCase().startsWith('pragma')) {
        stmt!.all(params, (err: Error | null, rows: any[]) => {
          if (err) reject(err);
          else resolve(rows);
        });
      } else {
        stmt!.run(params, function (this: sqlite3Types.RunResult, err: Error | null) {
          if (err) reject(err);
          else resolve({ changes: this.changes, lastInsertRowid: this.lastID });
        });
      }
    });
  });
});

// Thermal Receipt & Silent Printing IPC Handlers
ipcMain.handle('printer:get-printers', async () => {
  if (!mainWindow) return [];
  try {
    return await mainWindow.webContents.getPrintersAsync();
  } catch (err: any) {
    console.error('Error fetching printers:', err);
    return [];
  }
});

ipcMain.handle('printer:print-html', async (_event, html: string, options: { printerName?: string; silent?: boolean } = {}) => {
  const silent = options.silent !== false; // Default to true in POS mode for no popups
  
  const printWin = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  return new Promise((resolve, reject) => {
    printWin.webContents.print(
      {
        silent,
        printBackground: true,
        deviceName: options.printerName || '',
        margins: { marginType: 'none' },
      },
      (success, failureReason) => {
        printWin.close();
        if (!success && failureReason !== 'cancelled') {
          console.error('Silent print failed:', failureReason);
          reject(new Error(failureReason));
        } else {
          resolve({ success });
        }
      }
    );
  });
});

// Cash Drawer Kick (ESC/POS Raw Pulse via Thermal Printer RJ11 or Serial COM Port)
ipcMain.handle('drawer:list-ports', async () => {
  try {
    if (process.platform === 'win32') {
      const output = await new Promise<string>((resolve) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', '[System.IO.Ports.SerialPort]::GetPortNames() -join ","'],
          (err, stdout) => {
            if (err) resolve('');
            else resolve((stdout || '').trim());
          },
        );
      });
      return output ? output.split(',').map((p) => p.trim()).filter(Boolean) : [];
    }
    return [];
  } catch {
    return [];
  }
});

ipcMain.handle(
  'drawer:open',
  async (
    _event,
    options: {
      mode?: 'printer' | 'serial';
      printerName?: string;
      comPort?: string;
      pin?: 0 | 1;
    } = {},
  ) => {
    const pinByte = options.pin === 1 ? 1 : 0;
    // Standard ESC/POS drawer kick: ESC p m t1 t2 (0x1B 0x70 0x00/0x01 0x19 0xFA)
    const kickBytes = [0x1b, 0x70, pinByte, 0x19, 0xfa];

    try {
      if (options.mode === 'serial') {
        const comPort = (options.comPort || 'COM3').trim();
        if (process.platform === 'win32') {
          const safePort = comPort.replace(/"/g, '').replace(/'/g, '');
          const psScript = `
$available = [System.IO.Ports.SerialPort]::GetPortNames()
if ($available -notcontains "${safePort}") {
  Write-Error "PORT_NOT_FOUND:${safePort}"
  exit 2
}
$port = New-Object System.IO.Ports.SerialPort "${safePort}", 9600, None, 8, One
$port.Open()
try {
  $bytes = [byte[]]@(${kickBytes.join(',')})
  $port.Write($bytes, 0, $bytes.Length)
} finally {
  if ($port.IsOpen) { $port.Close() }
}`;
          await new Promise<void>((resolve, reject) => {
            execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], (err, _stdout, stderr) => {
              if (err) {
                if ((stderr || '').includes('PORT_NOT_FOUND:')) {
                  reject(new Error(`Serial port "${safePort}" not found. Connect your USB/Serial cash drawer or switch to Thermal Printer (RJ11) mode.`));
                } else {
                  reject(new Error(`Could not open serial port "${safePort}". Check cable or driver.`));
                }
              } else {
                resolve();
              }
            });
          });
        } else {
          await fs.writeFile(comPort, Buffer.from(kickBytes));
        }
        return { success: true, mode: 'serial', target: comPort };
      }

      // Default: RJ11 cash drawer connected to thermal receipt printer
      let targetPrinter = (options.printerName || '').trim();
      if (!targetPrinter && mainWindow) {
        const printers = await mainWindow.webContents.getPrintersAsync();
        const def = printers.find((p: any) => p.isDefault) || printers[0];
        targetPrinter = def?.name || '';
      }

      if (!targetPrinter) {
        return { success: false, mode: 'printer', target: '', error: 'No printer configured or detected' };
      }

      if (process.platform === 'win32') {
        const safePrinter = targetPrinter.replace(/'/g, "''");
        const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint="OpenPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true, ExactSpelling=true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);
  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true, ExactSpelling=true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true, ExactSpelling=true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true, ExactSpelling=true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true, ExactSpelling=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static bool SendBytes(string printerName, byte[] bytes) {
    IntPtr hPrinter = IntPtr.Zero;
    DOCINFOA di = new DOCINFOA();
    di.pDocName = "INFEPOS Cash Drawer Kick";
    di.pDataType = "RAW";
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) return false;
    try {
      if (!StartDocPrinter(hPrinter, 1, di)) return false;
      try {
        if (!StartPagePrinter(hPrinter)) return false;
        IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
        try {
          Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
          int written = 0;
          return WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out written);
        } finally {
          Marshal.FreeCoTaskMem(pUnmanagedBytes);
          EndPagePrinter(hPrinter);
        }
      } finally {
        EndDocPrinter(hPrinter);
      }
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
"@
$ok = [RawPrinterHelper]::SendBytes('${safePrinter}', [byte[]]@(${kickBytes.join(',')}))
if (-not $ok) { throw "WritePrinter failed for ${safePrinter}" }`;

        await new Promise<void>((resolve, reject) => {
          execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
        return { success: true, mode: 'printer', target: targetPrinter };
      }

      return { success: false, mode: 'printer', target: targetPrinter, error: 'Raw spooler kick only supported on Windows or Serial COM/tty' };
    } catch (err: any) {
      console.warn('[CashDrawer] Open failed:', err?.message || err);
      return { success: false, mode: options.mode || 'printer', target: options.printerName || options.comPort || '', error: err?.message || 'Failed to open cash drawer' };
    }
  },
);
