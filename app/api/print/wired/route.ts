import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { printFile, sanitizePrinterName } from '@/lib/printer';
import dbConnect from '@/lib/mongodb';
import Settings from '@/models/Settings';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function POST(request: NextRequest) {
  let txtPath: string | null = null;

  try {
    const auth = await checkAnyServerPermission(request, [
      'canSell',
      'canReprint',
      'canManagePrinters',
      'canViewSettings',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const text = body?.text;
    const requestPrinterName = body?.printerName;

    if (typeof text !== 'string' || text.trim().length === 0) {
      return NextResponse.json(
        { success: false, error: 'Valid receipt text is required' },
        { status: 400 }
      );
    }

    if (text.length > 50000) {
      return NextResponse.json(
        { success: false, error: 'Receipt text exceeds maximum allowed length' },
        { status: 400 }
      );
    }

    await dbConnect();
    const settingsDoc = await Settings.findOne({ singletonKey: 'global' }).lean();
    const receiptSettings = {
      storeNameSize: settingsDoc?.storeNameSize ?? 3,
      addressSize: settingsDoc?.addressSize ?? 0,
      itemsSize: settingsDoc?.itemsSize ?? 0,
      priceSize: settingsDoc?.priceSize ?? 0,
      totalSize: settingsDoc?.totalSize ?? 2,
      footerSize: settingsDoc?.footerSize ?? 0,
      autoCut: settingsDoc?.autoCut ?? true,
    };

    const platform = os.platform();

    if (platform === 'win32') {
      const printerName = sanitizePrinterName(requestPrinterName);
      if (!printerName) {
        return NextResponse.json(
          { success: false, error: 'Valid printer name is required' },
          { status: 400 }
        );
      }

      // Use unique per-job file inside OS temp dir (never web-accessible public/uploads/)
      txtPath = path.join(os.tmpdir(), `gpower_raw_${crypto.randomUUID()}.txt`);
      fs.writeFileSync(txtPath, text, 'utf8');

      await printFile(txtPath, printerName, receiptSettings);

      return NextResponse.json({
        success: true,
        printed: true,
        message: 'Printed successfully',
      });
    }

    // For Linux/Mac, return formatted text for Web Serial API
    const maxCols = settingsDoc?.paperWidth === 80 ? 48 : 32;
    const lines = text.split(/\r?\n/);
    const formattedLines = lines.map((line) =>
      line.length > maxCols ? line.substring(0, maxCols) : line
    );

    return NextResponse.json({
      success: true,
      webSerial: true,
      formattedText: formattedLines.join('\n'),
      message: 'Ready for direct thermal printing via Web Serial API',
      printed: false,
    });
  } catch (error: unknown) {
    const statusCode = (error as { statusCode?: number })?.statusCode;
    if (statusCode === 400) {
      return NextResponse.json(
        { success: false, error: error instanceof Error ? error.message : 'Invalid printer' },
        { status: 400 }
      );
    }
    console.error('[Wired Print] Failed:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to print receipt. Check printer connection and try again.' },
      { status: 500 }
    );
  } finally {
    if (txtPath) {
      try {
        if (fs.existsSync(txtPath)) fs.unlinkSync(txtPath);
      } catch {
        // ignore cleanup errors
      }
    }
  }
}
