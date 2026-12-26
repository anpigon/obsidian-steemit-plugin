// To read and write binary files. Whatever does not fit fails, and stops the copy of the file.

export function check(valid: boolean): asserts valid {
  if (!valid) throw new Error('damaged');
}

/** Part of a file. Every read goes through here, so none can leave the file. */
export function slice(bytes: Uint8Array, start: number, length: number) {
  check(start >= 0 && length >= 0 && start + length <= bytes.length);
  return bytes.subarray(start, start + length);
}

export const uint = (bytes: Uint8Array, start: number, size: number, littleEndian = false) => {
  const digits = Array.from(slice(bytes, start, size));
  if (littleEndian) digits.reverse();
  return digits.reduce((value, digit) => value * 256 + digit, 0);
};

export function uintBytes(value: number, size: number, littleEndian = false) {
  const digits = Array.from({ length: size }, (_, i) => (value / 256 ** (size - 1 - i)) & 0xff);
  return Uint8Array.from(littleEndian ? digits.reverse() : digits);
}

export function hasText(bytes: Uint8Array, start: number, text: string) {
  return [...text].every((char, i) => bytes[start + i] === char.charCodeAt(0));
}

// There can be too many parts for the arguments of a function.
export function join(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let position = 0;
  for (const part of parts) {
    result.set(part, position);
    position += part.length;
  }
  return result;
}
