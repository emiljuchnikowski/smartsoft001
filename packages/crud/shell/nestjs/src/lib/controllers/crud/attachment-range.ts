/** A part of a file: `end` is the byte after the last one, as the storage takes it. */
export type AttachmentRange = { start: number; end: number };

/**
 * Reads the `Range` header of a download of a file that is `length` bytes long.
 * `'unsatisfiable'` means the range lies outside the file; `null` means there
 * is no single byte range to honour, so the whole file is sent.
 */
export function readAttachmentRange(
  header: string | undefined,
  length: number,
): AttachmentRange | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? '');
  if (!match) return null;

  const [, first, last] = match;
  if (first === '' && last === '') return null;

  if (first === '') {
    const suffix = Number(last);
    if (suffix === 0) return 'unsatisfiable';
    // The last bytes of a file without content are the whole of it.
    if (length === 0) return null;

    return { start: Math.max(length - suffix, 0), end: length };
  }

  const start = Number(first);
  if (last !== '' && Number(last) < start) return null;
  if (start >= length) return 'unsatisfiable';

  return {
    start,
    end: last === '' ? length : Math.min(Number(last) + 1, length),
  };
}
