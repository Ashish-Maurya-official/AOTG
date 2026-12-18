import { GENERATED_BRAND, type GeneratedBrandConfig } from './generated/brand';

export const BRAND_LOGO_128 = require('./generated/brand-logo-128.png');
export const BRAND_LOGO_256 = require('./generated/brand-logo-256.png');
export const BRAND_LOGO_512 = require('./generated/brand-logo.png');

export const brand: GeneratedBrandConfig = GENERATED_BRAND;

export const TEST_BRAND_FIXTURE: GeneratedBrandConfig = {
  name: 'AOTG',
  publicApiOrigin: '',
  privacyContactEmail: '',
  logoFingerprint: 'test-fixture',
  adaptiveBackgroundColor: '#0B1A1D',
  hasAdaptiveMask: true,
};
