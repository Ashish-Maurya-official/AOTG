import { brand } from '../branding/brandConfig';
import { notifyAlert } from './appNotificationService';

export const onlineDisclosure = `${brand.name} sends search terms derived from your conversation to external search engines and requests pages and icons from websites. These services receive your IP address. Avoid sensitive details. You can turn online tools off at any time.`;

export function confirmOnlineTools(): Promise<boolean> {
  return new Promise(resolve => {
    notifyAlert('Enable online tools?', onlineDisclosure, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Enable', onPress: () => resolve(true) },
    ], { cancelable: false });
  });
}
