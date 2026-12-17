/**
 * Shared date, currency, regex, and input sanitization utilities.
 */

export function formatDateDMY(date: Date = new Date()): string {
  return `${date.getDate()}-${date.getMonth() + 1}-${date.getFullYear()}`;
}

export function formatDateISO(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatTime12h(date: Date = new Date()): string {
  const hours = date.getHours();
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 || 12;
  return `${displayHours}:${minutes} ${ampm}`;
}

/**
 * Strictly parses either YYYY-MM-DD or D-M-YYYY into a local midnight Date.
 * Rejects impossible calendar dates (e.g. 2026-02-31).
 */
export function parseDateToLocal(input: string): Date | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    year = parseInt(isoMatch[1], 10);
    month = parseInt(isoMatch[2], 10);
    day = parseInt(isoMatch[3], 10);
  } else {
    const dmyMatch = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(trimmed);
    if (!dmyMatch) return null;
    day = parseInt(dmyMatch[1], 10);
    month = parseInt(dmyMatch[2], 10);
    year = parseInt(dmyMatch[3], 10);
  }

  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }

  return parsed;
}

/**
 * Converts either ISO YYYY-MM-DD or existing D-M-YYYY into canonical D-M-YYYY.
 * Returns null if the date string is malformed or an impossible calendar date.
 */
export function normalizeDateToDMY(input: string): string | null {
  const parsed = parseDateToLocal(input);
  if (!parsed) return null;
  return formatDateDMY(parsed);
}

/**
 * Enumerates canonical D-M-YYYY date keys from start to end inclusive.
 * Returns null if start > end or span exceeds maxDays.
 */
export function enumerateDateKeysDMY(start: Date, end: Date, maxDays = 1096): string[] | null {
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  if (startDay.getTime() > endDay.getTime()) return null;

  const keys: string[] = [];
  const cursor = new Date(startDay.getTime());
  while (cursor.getTime() <= endDay.getTime()) {
    keys.push(formatDateDMY(cursor));
    if (keys.length > maxDays) return null;
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
}

export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Strips leading/trailing whitespace and collapses internal runs of whitespace to a single space.
 */
export function normalizeName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Prevents leading spaces, tabs/newlines, and multiple consecutive spaces while typing in form inputs
 * (still permits a single space between words before blur/submit).
 */
export function sanitizeNameWhileTyping(value: string): string {
  return value
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/^\s+/, '')
    .replace(/\s{2,}/g, ' ');
}

/**
 * Returns true if the input has leading/trailing whitespace, tabs/newlines, or repeated internal spaces.
 */
export function hasInvalidWhitespace(value: string): boolean {
  return value !== value.trim() || /\s{2,}|[\t\r\n]/.test(value);
}

/**
 * Case-insensitive regex matching an item name even if legacy DB records contain leading/trailing/extra spaces.
 */
export function buildWhitespaceTolerantExactRegex(cleanName: string): RegExp {
  const normalized = normalizeName(cleanName);
  const pattern = normalized.split(' ').map(escapeRegex).join('\\s+');
  return new RegExp(`^\\s*${pattern}\\s*$`, 'i');
}
