import { useSelector } from 'react-redux';
import type { RootState } from '../store/store';

export type AppLocale = 'en' | 'hi' | 'es' | 'ar';

export interface LocaleOption {
  code: AppLocale;
  label: string;
  nativeLabel: string;
  rtl: boolean;
}

export const APP_LOCALES: LocaleOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', rtl: false },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', rtl: false },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español', rtl: false },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', rtl: true },
];

export interface TranslationDictionary {
  settingsTitle: string;
  settingsSubtitle: string;
  catAppearance: string;
  catPersonalization: string;
  catGeneration: string;
  catEngine: string;
  catVoice: string;
  catOnlineTools: string;
  catStorage: string;
  colorThemeTitle: string;
  appLanguageTitle: string;
  appLanguageHint: string;
  messagePlaceholder: string;
  modelsButton: string;
  benchmarkSuiteBtn: string;
  apiServersBtn: string;
  diagnosticsBtn: string;
  privacyPolicyLink: string;
  aboutAppBtn: string;
  newChatLabel: string;
  liveVisionLabel: string;
}

const EN_DICT: TranslationDictionary = {
  settingsTitle: 'Settings',
  settingsSubtitle: 'System & Engine Configuration',
  catAppearance: 'Appearance',
  catPersonalization: 'Personalization and memory',
  catGeneration: 'Reasoning and context',
  catEngine: 'AI Engine & Inference',
  catVoice: 'Voice & Hands-Free Assistant',
  catOnlineTools: 'Online Tools',
  catStorage: 'Data and privacy',
  colorThemeTitle: 'Color Theme',
  appLanguageTitle: 'Interface Language',
  appLanguageHint: 'Applies localized labels across menus and chat controls',
  messagePlaceholder: 'Ask a question or describe a task',
  modelsButton: 'Models',
  benchmarkSuiteBtn: 'Benchmark Suite & History',
  apiServersBtn: 'Local & Remote OpenAI API',
  diagnosticsBtn: 'Hardware Diagnostics & Purge RAM',
  privacyPolicyLink: 'Privacy policy',
  aboutAppBtn: 'About this app',
  newChatLabel: 'New Chat',
  liveVisionLabel: 'Live Vision',
};

const DICTIONARIES: Record<AppLocale, TranslationDictionary> = {
  en: EN_DICT,
  hi: {
    settingsTitle: 'सेटिंग्स',
    settingsSubtitle: 'सिस्टम और इंजन कॉन्फ़िगरेशन',
    catAppearance: 'रूप और भाषा',
    catPersonalization: 'निजीकरण और मेमोरी',
    catGeneration: 'रीज़निंग और संदर्भ',
    catEngine: 'एआई इंजन और इन्फरेंस',
    catVoice: 'वॉइस और हैंड्स-फ़्री असिस्टेंट',
    catOnlineTools: 'ऑनलाइन टूल्स',
    catStorage: 'डेटा और गोपनीयता',
    colorThemeTitle: 'कलर थीम',
    appLanguageTitle: 'इंटरफ़ेस भाषा',
    appLanguageHint: 'मेनू और चैट नियंत्रणों पर चयनित भाषा लागू करता है',
    messagePlaceholder: 'AI को संदेश लिखें...',
    modelsButton: 'मॉडल्स',
    benchmarkSuiteBtn: 'बेंचमार्क सूट और इतिहास',
    apiServersBtn: 'लोकल और रिमोट OpenAI API',
    diagnosticsBtn: 'हार्डवेयर डायग्नोस्टिक्स और RAM साफ़ करें',
    privacyPolicyLink: 'गोपनीयता नीति',
    aboutAppBtn: 'इस ऐप के बारे में',
    newChatLabel: 'नई चैट',
    liveVisionLabel: 'लाइव विज़न',
  },
  es: {
    settingsTitle: 'Ajustes',
    settingsSubtitle: 'Configuración del sistema y motor',
    catAppearance: 'Apariencia',
    catPersonalization: 'Personalización y memoria',
    catGeneration: 'Razonamiento y contexto',
    catEngine: 'Motor de IA e inferencia',
    catVoice: 'Voz y asistente manos libres',
    catOnlineTools: 'Herramientas en línea',
    catStorage: 'Datos y privacidad',
    colorThemeTitle: 'Tema de color',
    appLanguageTitle: 'Idioma de la interfaz',
    appLanguageHint: 'Aplica etiquetas traducidas en los menús y el chat',
    messagePlaceholder: 'Escribe un mensaje...',
    modelsButton: 'Modelos',
    benchmarkSuiteBtn: 'Suite de benchmarks e historial',
    apiServersBtn: 'API OpenAI local y remota',
    diagnosticsBtn: 'Diagnóstico de hardware y liberar RAM',
    privacyPolicyLink: 'Política de privacidad',
    aboutAppBtn: 'Acerca de esta app',
    newChatLabel: 'Nuevo chat',
    liveVisionLabel: 'Visión en vivo',
  },
  ar: {
    settingsTitle: 'الإعدادات',
    settingsSubtitle: 'تكوين النظام والمحرك',
    catAppearance: 'المظهر واللغة',
    catPersonalization: 'التخصيص والذاكرة',
    catGeneration: 'الاستدلال والسياق',
    catEngine: 'محرك الذكاء الاصطناعي والاستدلال',
    catVoice: 'الصوت والمساعد الحر',
    catOnlineTools: 'الأدوات المتصلة',
    catStorage: 'البيانات والخصوصية',
    colorThemeTitle: 'مظهر الألوان',
    appLanguageTitle: 'لغة الواجهة',
    appLanguageHint: 'تطبيق اللغة المختارة على القوائم وعناصر التحكم',
    messagePlaceholder: 'راسل الذكاء الاصطناعي...',
    modelsButton: 'النماذج',
    benchmarkSuiteBtn: 'مقياس الأداء والسجل',
    apiServersBtn: 'خادم OpenAI المحلي والبعيد',
    diagnosticsBtn: 'تشخيص العتاد وتحرير الذاكرة',
    privacyPolicyLink: 'سياسة الخصوصية',
    aboutAppBtn: 'حول هذا التطبيق',
    newChatLabel: 'محادثة جديدة',
    liveVisionLabel: 'الرؤية المباشرة',
  },
};

export function isValidAppLocale(raw: unknown): raw is AppLocale {
  return raw === 'en' || raw === 'hi' || raw === 'es' || raw === 'ar';
}

export function isRtlLocale(locale: AppLocale | undefined | null): boolean {
  return locale === 'ar';
}

export function translate(
  locale: AppLocale | undefined | null,
  key: keyof TranslationDictionary,
): string {
  const dict = locale && DICTIONARIES[locale] ? DICTIONARIES[locale] : EN_DICT;
  return dict[key] ?? EN_DICT[key];
}

export function useAppTranslation() {
  const locale = useSelector(
    (state: RootState) => (isValidAppLocale(state.theme?.locale) ? state.theme.locale : 'en'),
  );
  return {
    locale,
    isRtl: isRtlLocale(locale),
    t: (key: keyof TranslationDictionary) => translate(locale, key),
  };
}
