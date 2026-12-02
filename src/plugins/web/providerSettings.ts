import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@aotg/web/search-origin';

function origin(value: string): string {
  const clean = value.trim().replace(/\/$/, '').toLowerCase();
  if (clean && !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::443)?$/.test(clean)) throw new Error('Invalid public HTTPS origin');
  return clean;
}

export async function getSearchOrigin(): Promise<string> {
  return origin((await AsyncStorage.getItem(KEY)) ?? '');
}

export async function setSearchOrigin(value: string): Promise<string> {
  const clean = origin(value);
  if (clean) await AsyncStorage.setItem(KEY, clean);
  else await AsyncStorage.removeItem(KEY);
  return clean;
}
