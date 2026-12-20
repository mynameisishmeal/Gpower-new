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

/**
 * Sanitizes plain receipt text to safe printable ASCII before ESC/POS commands are added.
 * Prevents curly quotes (U+201C/U+201D -> 0x1C/0x1D) or control chars from becoming ESC/POS commands.
 */
export function sanitizeReceiptText(content: string): string {
  return content
    .replace(/\u20A6/g, 'N')
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    // Strip ASCII control characters except CR, LF, and TAB
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    // Replace any remaining non-ASCII characters with safe placeholder
    .replace(/[^\x20-\x7E\r\n\t]/g, '?');
}

export function formatReceiptWithSettings(
  content: string,
  settings: ReceiptSettings = {}
): string {
  let formatted = '';

  // Initialize printer
  formatted += ESC + '@'; // Initialize
  formatted += ESC + 'a' + '\x01'; // Center align

  // Normalize CRLF and sanitize non-ASCII / control chars before inserting ESC/POS commands
  const lines = sanitizeReceiptText(content).split(/\r?\n/);

  let dividerCount = 0;
  let seenStoreName = false;
  let seenTotal = false;
  let inFooterSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.includes('===')) {
      dividerCount += 1;
      if (seenTotal) {
        inFooterSection = true;
      }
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
      trimmed.startsWith('Device:') ||
      trimmed.startsWith('Customer:') ||
      trimmed.startsWith('Sale #:') ||
      trimmed.startsWith('Receipt #:')
    ) {
      formatted += ESC + '!' + '\x00'; // Normal
      formatted += ESC + 'a' + '\x00'; // Left align
      formatted += line + '\n';
      formatted += ESC + 'a' + '\x01'; // Back to center
      continue;
    }

    if (trimmed.startsWith('TOTAL:')) {
      seenTotal = true;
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
      (inFooterSection && trimmed.length > 0 && !trimmed.includes('---'))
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
