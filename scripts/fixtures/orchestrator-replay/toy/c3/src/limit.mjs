// limit(value) returns the value when it is an acceptable limit.
export function limit(value) {
  if (value < 0) throw new RangeError('limit must not be negative');
  return value;
}
