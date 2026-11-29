import { publicHttpsUrl } from '../index';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('../../../native/turbo_modules/AgentTools/NativeAgentTools', () => null);

// Jest otherwise uses Node's URL implementation, which differs from the phone runtime.
// eslint-disable-next-line @react-native/no-deep-imports
const ReactNativeURL = require('react-native/Libraries/Blob/URL').URL;
const originalURL = globalThis.URL;
beforeAll(() => { globalThis.URL = ReactNativeURL; });
afterAll(() => { globalThis.URL = originalURL; });

it('validates and encodes requests using React Native URL semantics', () => {
  expect(publicHttpsUrl('https://example.com/news#section')).toBe('https://example.com/news');
  expect(publicHttpsUrl('https://example.com')).toBe('https://example.com/');
  expect(publicHttpsUrl('https://medium.com/@author/story')).toBe('https://medium.com/@author/story');
  expect(publicHttpsUrl('https://en.wikipedia.org/wiki/UTC+05:30')).toBe('https://en.wikipedia.org/wiki/UTC+05:30');
  expect(() => publicHttpsUrl('https://')).toThrow();
  expect(() => publicHttpsUrl('https:///path')).toThrow();
  expect(() => publicHttpsUrl('https://user@example.com/news')).toThrow();
  expect(() => publicHttpsUrl('https://user:password@example.com/news')).toThrow();
  expect(() => publicHttpsUrl('https://example.com:8443/news')).toThrow();
  const endpoint = new URL('https://html.duckduckgo.com/html/');
  endpoint.searchParams.set('q', 'दिल्ली news & weather');
  expect(new originalURL(endpoint.toString()).searchParams.get('q')).toBe('दिल्ली news & weather');
});
