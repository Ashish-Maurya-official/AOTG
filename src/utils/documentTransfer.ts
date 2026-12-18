import { Share } from 'react-native';

export interface PickedTextFileResult {
  canceled: boolean;
  name?: string;
  uri?: string;
  text: string;
}

/**
 * Opens the system document picker for a single file (e.g. backup JSON) and reads its UTF-8 text.
 * Returns `{ canceled: true, text: '' }` when the user dismisses the picker.
 */
export async function pickJsonTextFile(): Promise<PickedTextFileResult> {
  try {
    const picker = require('@react-native-documents/picker') as typeof import('@react-native-documents/picker');
    const pickedList = await picker.pick({
      type: [picker.types.allFiles],
      allowMultiSelection: false,
    });
    const file = pickedList?.[0];
    if (!file?.uri) {
      return { canceled: true, text: '' };
    }
    const response = await fetch(file.uri);
    const text = await response.text();
    return {
      canceled: false,
      name: file.name ?? undefined,
      uri: file.uri,
      text,
    };
  } catch (err: any) {
    if (err?.code === 'OPERATION_CANCELED') {
      return { canceled: true, text: '' };
    }
    throw err;
  }
}

/**
 * Invokes the native share sheet for exported JSON or Markdown payloads.
 */
export async function shareTextPayload(title: string, message: string): Promise<void> {
  await Share.share({
    title,
    message,
  });
}
