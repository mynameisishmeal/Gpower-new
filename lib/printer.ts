import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import { formatReceiptWithSettings, ReceiptSettings } from './receiptFormatter';

const execFileAsync = promisify(execFile);

// Static PowerShell script accepting PrinterName & FilePath strictly via argv parameters
// (no string interpolation of user input -> immune to PowerShell/command injection).
const STATIC_RAW_PRINT_SCRIPT = `
param(
    [Parameter(Mandatory=$true)]
    [string]$PrinterName,
    [Parameter(Mandatory=$true)]
    [string]$FilePath
)

$bytes = [System.IO.File]::ReadAllBytes($FilePath)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RawPrinter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint="OpenPrinterW", SetLastError=true, CharSet=CharSet.Unicode, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool OpenPrinter([MarshalAs(UnmanagedType.LPWStr)] string szPrinter, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="StartDocPrinterW", SetLastError=true, CharSet=CharSet.Unicode, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);

    [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

    public static bool SendBytesToPrinter(string szPrinterName, byte[] pBytes) {
        IntPtr hPrinter = IntPtr.Zero;
        DOCINFOW di = new DOCINFOW();
        di.pDocName = "Receipt";
        di.pDataType = "RAW";

        bool bSuccess = false;

        if (OpenPrinter(szPrinterName, out hPrinter, IntPtr.Zero)) {
            if (StartDocPrinter(hPrinter, 1, di)) {
                if (StartPagePrinter(hPrinter)) {
                    IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(pBytes.Length);
                    Marshal.Copy(pBytes, 0, pUnmanagedBytes, pBytes.Length);
                    int dwWritten;
                    bSuccess = WritePrinter(hPrinter, pUnmanagedBytes, pBytes.Length, out dwWritten) && dwWritten == pBytes.Length;
                    Marshal.FreeCoTaskMem(pUnmanagedBytes);
                    EndPagePrinter(hPrinter);
                }
                EndDocPrinter(hPrinter);
            }
            ClosePrinter(hPrinter);
        }
        return bSuccess;
    }
}
"@

$result = [RawPrinter]::SendBytesToPrinter($PrinterName, $bytes)

if (-not $result) {
    throw "Failed to send data to printer"
}
`;

export function sanitizePrinterName(name: unknown): string {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  // Reject control characters, newlines, or leading dashes (prevents CLI flag injection)
  if (!trimmed || trimmed.length > 200 || /[\x00-\x1F\x7F]/.test(trimmed) || trimmed.startsWith('-')) {
    return '';
  }
  return trimmed;
}

export async function getInstalledWindowsPrinters(): Promise<Array<{ name: string; isDefault: boolean }>> {
  if (os.platform() !== 'win32') {
    return [];
  }

  const { stdout } = await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Printer | Select-Object Name, Default | ConvertTo-Json -Compress',
    ],
    { timeout: 10000 }
  );

  const trimmed = (stdout || '').trim();
  if (!trimmed) {
    return [];
  }

  const parsed = JSON.parse(trimmed) as
    | { Name?: string; Default?: boolean }
    | Array<{ Name?: string; Default?: boolean }>;
  const list = Array.isArray(parsed) ? parsed : [parsed];

  return list
    .filter((p) => typeof p?.Name === 'string' && p.Name.trim().length > 0)
    .map((p) => ({
      name: p.Name as string,
      isDefault: p.Default === true,
    }));
}

function getSumatraPath(): string {
  const standardPath = path.join(
    process.cwd(),
    'node_modules',
    'pdf-to-printer',
    'dist',
    'SumatraPDF-3.4.6-32.exe'
  );
  if (fs.existsSync(standardPath)) return standardPath;

  const processWithResources = process as NodeJS.Process & { resourcesPath?: string };
  if (processWithResources.resourcesPath) {
    const unpackedPath = path.join(
      processWithResources.resourcesPath,
      'app.asar.unpacked',
      'node_modules',
      'pdf-to-printer',
      'dist',
      'SumatraPDF-3.4.6-32.exe'
    );
    if (fs.existsSync(unpackedPath)) return unpackedPath;
  }
  return standardPath;
}

export async function printFile(
  filePath: string,
  printerName?: string,
  receiptSettings?: ReceiptSettings
) {
  const ext = path.extname(filePath).toLowerCase();
  const safePrinter = printerName ? sanitizePrinterName(printerName) : '';

  if (printerName && !safePrinter) {
    throw new Error('Invalid printer name');
  }

  if (ext === '.txt') {
    if (!safePrinter) {
      throw new Error('Printer name required');
    }

    // Fail-closed: verify requested printer is actually installed on this Windows host
    if (os.platform() === 'win32') {
      const installed = await getInstalledWindowsPrinters();
      if (installed.length === 0 || !installed.some((p) => p.name === safePrinter)) {
        const err = new Error(`Printer "${safePrinter}" is not installed on this machine`) as Error & {
          statusCode?: number;
        };
        err.statusCode = 400;
        throw err;
      }
    }

    const jobId = crypto.randomUUID();
    const formattedPath = path.join(os.tmpdir(), `gpower_receipt_${jobId}.bin`);
    const tempScript = path.join(os.tmpdir(), `gpower_print_${jobId}.ps1`);

    try {
      const content = fs.readFileSync(filePath, 'utf8');
      // Replace Naira symbol (U+20A6) with ASCII 'N' so ESC/POS raw single-byte output doesn't garble it
      const asciiSafeContent = content.replace(/\u20A6/g, 'N');
      const formattedContent = formatReceiptWithSettings(asciiSafeContent, receiptSettings || {});

      fs.writeFileSync(formattedPath, Buffer.from(formattedContent, 'latin1'));
      fs.writeFileSync(tempScript, STATIC_RAW_PRINT_SCRIPT, 'utf8');

      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          tempScript,
          '-PrinterName',
          safePrinter,
          '-FilePath',
          formattedPath,
        ],
        { timeout: 15000 }
      );

      return { success: true };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('❌ Print failed:', message);
      throw new Error(`Print failed: ${message}`);
    } finally {
      try {
        if (fs.existsSync(tempScript)) fs.unlinkSync(tempScript);
      } catch {
        // ignore cleanup error
      }
      try {
        if (fs.existsSync(formattedPath)) fs.unlinkSync(formattedPath);
      } catch {
        // ignore cleanup error
      }
    }
  }

  // PDF printing via SumatraPDF
  const sumatraPath = getSumatraPath();
  const args = ['-print-to-default', '-silent', filePath];

  if (safePrinter) {
    args[0] = '-print-to';
    args.splice(1, 0, safePrinter);
  }

  try {
    await execFileAsync(sumatraPath, args, { timeout: 20000 });
    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Print failed: ${message}`);
  }
}
