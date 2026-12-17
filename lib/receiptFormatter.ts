// ESC/POS commands for thermal printers
const ESC = '\x1B';
const GS = '\x1D';

/**
 * Text size codes (aligned across models/Settings.ts, settings/receipt/page.tsx, and ESC/POS):
 * 0 = Normal
 * 1 = Double Height
 * 2 = Double Width
 * 3 = Double Width + Height
 */
function getSizeCommand(size: number): string {
  switch (size) {
    case 0:
      return ESC + '!' + '\x00'; // Normal
    case 1:
      return ESC + '!' + '\x10'; // Double height
    case 2:
      return ESC + '!' + '\x20'; // Double width
    case 3:
      return ESC + '!' + '\x30'; // Double width + height
    default:
      return ESC + '!' + '\x00';
  }
}

export interface ReceiptSettings {
  storeNameSize?: number;
  addressSize?: number;
  itemsSize?: number;
  priceSize?: number;
  totalSize?: number;
  footerSize?: number;
  autoCut?: boolean;
}

export function formatReceiptWithSettings(
  content: string,
  settings: ReceiptSettings = {}
): string {
  let formatted = '';

  // Initialize printer
  formatted += ESC + '@'; // Initialize
  formatted += ESC + 'a' + '\x01'; // Center align

  // Normalize CRLF and sanitize Naira symbol for raw ESC/POS printers
  const lines = content.replace(/\u20A6/g, 'N').split(/\r?\n/);

  let dividerCount = 0;
  let seenStoreName = false;
  let inFooterSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.includes('===')) {
      dividerCount += 1;
      formatted += ESC + '!' + '\x00'; // Normal size
      formatted += line + '\n';
      continue;
    }

    // Header block: between 1st and 2nd '===' divider
    if (dividerCount === 1 && trimmed.length > 0) {
      if (!seenStoreName) {
        seenStoreName = true;
        formatted += getSizeCommand(settings.storeNameSize ?? 3);
        formatted += ESC + 'E' + '\x01'; // Bold
        formatted += line + '\n';
        formatted += ESC + 'E' + '\x00'; // Bold off
        formatted += ESC + '!' + '\x00'; // Reset
      } else {
        // Store address lines inside header use addressSize
        formatted += getSizeCommand(settings.addressSize ?? 0);
        formatted += line + '\n';
        formatted += ESC + '!' + '\x00'; // Reset
      }
      continue;
    }

    if (
      trimmed.startsWith('Date:') ||
      trimmed.startsWith('Time:') ||
      trimmed.startsWith('Seller:') ||
      trimmed.startsWith('Customer:')
    ) {
      formatted += ESC + '!' + '\x00'; // Normal
      formatted += ESC + 'a' + '\x00'; // Left align
      formatted += line + '\n';
      formatted += ESC + 'a' + '\x01'; // Back to center
      continue;
    }

    if (trimmed.startsWith('TOTAL:')) {
      formatted += getSizeCommand(settings.totalSize ?? 2);
      formatted += ESC + 'E' + '\x01'; // Bold
      formatted += line + '\n';
      formatted += ESC + 'E' + '\x00'; // Bold off
      formatted += ESC + '!' + '\x00'; // Reset
      continue;
    }

    if (trimmed.startsWith('Subtotal:') || trimmed.startsWith('Discount:')) {
      formatted += getSizeCommand(settings.priceSize ?? 0);
      formatted += line + '\n';
      formatted += ESC + '!' + '\x00'; // Reset
      continue;
    }

    if (trimmed === 'ITEMS:' || trimmed === 'PAYMENT:') {
      formatted += getSizeCommand(settings.itemsSize ?? 0);
      formatted += ESC + 'E' + '\x01'; // Bold
      formatted += line + '\n';
      formatted += ESC + 'E' + '\x00'; // Bold off
      formatted += ESC + '!' + '\x00'; // Reset
      if (trimmed === 'PAYMENT:') {
        inFooterSection = false;
      }
      continue;
    }

    // Price / quantity-price lines (avoids matching product names starting with 'N' like "Noodles")
    if (
      /^(Total:\s*)?(N)\d/i.test(trimmed) ||
      /\bx\s+N\d/i.test(trimmed) ||
      /^(CASH|TRANSFER|CARD|CREDIT):\s*N\d/i.test(trimmed)
    ) {
      formatted += getSizeCommand(settings.priceSize ?? 0);
      formatted += ESC + 'E' + '\x01'; // Bold
      formatted += line + '\n';
      formatted += ESC + 'E' + '\x00'; // Bold off
      formatted += ESC + '!' + '\x00'; // Reset
      if (/^(CASH|TRANSFER|CARD|CREDIT):/i.test(trimmed)) {
        inFooterSection = true;
      }
      continue;
    }

    if (
      trimmed.toLowerCase().includes('thank you') ||
      (inFooterSection && dividerCount >= 4 && trimmed.length > 0 && !trimmed.includes('---'))
    ) {
      formatted += getSizeCommand(settings.footerSize ?? 0);
      formatted += line + '\n';
      formatted += ESC + '!' + '\x00'; // Reset
      continue;
    }

    if (trimmed.length > 0 && !trimmed.includes('---')) {
      formatted += getSizeCommand(settings.itemsSize ?? 0);
      formatted += line + '\n';
      formatted += ESC + '!' + '\x00'; // Reset
    } else {
      formatted += ESC + '!' + '\x00'; // Normal
      formatted += line + '\n';
    }
  }

  // Cut paper if enabled
  if (settings.autoCut !== false) {
    formatted += '\n\n\n';
    formatted += GS + 'V' + '\x41' + '\x03'; // Partial cut
  }

  return formatted;
}
