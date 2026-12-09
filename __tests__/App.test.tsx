/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Platform} from 'react-native';
import App from '../App';
import liveAudioService from '../src/services/liveAudioService';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null), setItem: jest.fn().mockResolvedValue(undefined),
}));
// Screen-specific native modules are covered in their service tests.
jest.mock('../src/screens/HomePage/HomePage', () => 'HomePage');
jest.mock('../src/screens/SettingsPage/SettingsPage', () => 'SettingsPage');
jest.mock('../src/components/FrostedNotificationHost', () => 'FrostedNotificationHost');
jest.mock('../src/services/liveAudioService', () => ({
  __esModule: true,
  default: {
    onOpenLiveTalkRequested: jest.fn(() => jest.fn()),
  },
}));

test.each(['android', 'ios'] as const)('renders and subscribes to live talk launch only on Android (%s)', async platform => {
  const originalPlatform = Platform.OS;
  Platform.OS = platform;
  jest.mocked(liveAudioService.onOpenLiveTalkRequested).mockClear();
  let app: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(async () => {
    app = ReactTestRenderer.create(<App />);
  });
  expect(liveAudioService.onOpenLiveTalkRequested).toHaveBeenCalledTimes(platform === 'android' ? 1 : 0);
  await ReactTestRenderer.act(async () => { app?.unmount(); });
  Platform.OS = originalPlatform;
});
