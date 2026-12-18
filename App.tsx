/**
 * AOTG - AI On The Go
 * @format
 */

import React, {useState, useCallback, useEffect} from 'react';
import {Platform, StatusBar, View, useColorScheme} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {Provider} from 'react-redux';
import {store} from './src/store/store';
import {
  hydrateAssistantProfiles,
  loadPersistedAssistantProfilesState,
} from './src/store/slices/assistantProfilesSlice';
import {ThemeProvider} from './src/theme/ThemeProvider';
import HomePage from './src/screens/HomePage/HomePage';
import SettingsPage, { type SettingsCategoryId } from './src/screens/SettingsPage/SettingsPage';
import FrostedNotificationHost from './src/components/FrostedNotificationHost';
import liveAudioService from './src/services/liveAudioService';

type Screen = 'home' | 'settings';

function App() {
  const isDarkMode = useColorScheme() === 'dark';
  const [currentScreen, setCurrentScreen] = useState<Screen>('home');
  const [settingsInitialCategory, setSettingsInitialCategory] = useState<SettingsCategoryId | undefined>(undefined);
  const [onboardingReplaySeq, setOnboardingReplaySeq] = useState(0);

  useEffect(() => {
    loadPersistedAssistantProfilesState()
      .then((persisted) => {
        store.dispatch(hydrateAssistantProfiles(persisted));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    return liveAudioService.onOpenLiveTalkRequested(() => {
      setCurrentScreen('home');
    });
  }, []);

  const navigateToSettings = useCallback(() => {
    setSettingsInitialCategory(undefined);
    setCurrentScreen('settings');
  }, []);

  const navigateToPersonalization = useCallback(() => {
    setSettingsInitialCategory('personalization');
    setCurrentScreen('settings');
  }, []);

  const navigateToHome = useCallback(() => {
    setCurrentScreen('home');
  }, []);

  return (
    <Provider store={store}>
      <ThemeProvider>
        <SafeAreaProvider>
          <StatusBar
            barStyle={isDarkMode ? 'light-content' : 'dark-content'}
          />
          <View
            style={{flex: 1, display: currentScreen === 'home' ? 'flex' : 'none'}}
            pointerEvents={currentScreen === 'home' ? 'auto' : 'none'}
            accessibilityElementsHidden={currentScreen !== 'home'}
            importantForAccessibility={
              currentScreen === 'home' ? 'yes' : 'no-hide-descendants'
            }>
            <HomePage
              onOpenSettings={navigateToSettings}
              onOpenPersonalization={navigateToPersonalization}
              onboardingReplaySeq={onboardingReplaySeq}
            />
          </View>
          {currentScreen === 'settings' ? (
            <SettingsPage
              onBack={navigateToHome}
              initialCategory={settingsInitialCategory}
              onReplayOnboarding={() => {
                setOnboardingReplaySeq(s => s + 1);
                navigateToHome();
              }}
            />
          ) : null}
          <FrostedNotificationHost />
        </SafeAreaProvider>
      </ThemeProvider>
    </Provider>
  );
}

export default App;
