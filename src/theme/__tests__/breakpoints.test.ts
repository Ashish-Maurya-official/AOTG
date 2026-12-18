import { TABLET_MIN_WIDTH, isTabletWidth } from '../breakpoints';

describe('theme breakpoints', () => {
  it('uses an inclusive 768px minimum tablet width threshold', () => {
    expect(TABLET_MIN_WIDTH).toBe(768);
    expect(isTabletWidth(767)).toBe(false);
    expect(isTabletWidth(768)).toBe(true);
    expect(isTabletWidth(769)).toBe(true);
    expect(isTabletWidth(Number.NaN)).toBe(false);
  });
});
