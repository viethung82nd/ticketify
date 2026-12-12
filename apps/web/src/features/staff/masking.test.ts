import { maskName, maskPhone } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';

// The door's search sends these back from the API: enough to check, not to copy.
describe('masking at the door', () => {
  it('keeps the family and given name, middle names as initials', () => {
    expect(maskName('Nguyễn Minh An')).toBe('Nguyễn M. An');
    expect(maskName('Trần Thị Thu Hà')).toBe('Trần T. T. Hà');
    expect(maskName('  Lan  ')).toBe('Lan');
  });

  it('keeps the first two and last three digits of a phone', () => {
    expect(maskPhone('0901234567')).toBe('09•••••567');
    expect(maskPhone('12345')).toBe('12345');
  });
});
