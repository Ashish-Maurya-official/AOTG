import { useContext, useEffect, useState } from 'react';
import { ReactReduxContext } from 'react-redux';
import type { RootState } from '../store/store';
import type { ResponseTone, StreamingMode } from '../store/slices/llmSlice';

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

export interface PluralForms {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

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
  themePresetTitle: string;
  themePresetHint: string;
  glassEffectTitle: string;
  glassEffectHint: string;
  glassTransparencyTitle: string;
  glassTransparencyHint: string;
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
  chatHeaderTitle: string;
  temporaryChatLabel: string;
  notInHistoryLabel: string;
  searchChatsPlaceholder: string;
  noSearchMatches: string;
  noArchivedChats: string;
  noPinnedChats: string;
  emptyHistoryLabel: string;
  liveVisionLabel: string;
  liveTalkLabel: string;
  preparingVoiceLabel: string;
  mutedLabel: string;
  endLabel: string;
  onDeviceModelLabel: string;
  chooseModelLabel: string;
  serverStatusFormat: string;
  processorInUseFormat: string;
  modelLoadedLabel: string;
  webToolsOnLabel: string;
  webToolsOffLabel: string;
  thinkingForLabel: string;
  workingLabel: string;
  sourcesReadyLabel: string;
  partialSourcesLabel: string;
  noMatchingSourcesLabel: string;
  searchTimedOutLabel: string;
  searchCancelledLabel: string;
  couldNotRetrieveSourcesLabel: string;
  stageLoadingModel: string;
  stageRouting: string;
  stagePlanningSearch: string;
  stageWebSearch: string;
  stageVisitWebsite: string;
  stageExtracting: string;
  stageVerifying: string;
  stageRefiningSearch: string;
  stageRecallSources: string;
  stageReadDocument: string;
  stageAnalyzeMedia: string;
  stageAnalyzeAudio: string;
  stageThinking: string;
  stageSummarizing: string;
  stageAnswering: string;
  searchingOnHostFormat: string;
  bucketPinned: string;
  bucketToday: string;
  bucketYesterday: string;
  bucketPrev7Days: string;
  bucketPrev30Days: string;
  bucketOlder: string;
  bucketArchived: string;
  actionPinChat: string;
  actionUnpinChat: string;
  actionRenameChat: string;
  actionShareMarkdown: string;
  actionDuplicateChat: string;
  actionArchiveChat: string;
  actionRestoreChat: string;
  actionDeleteChat: string;
  streamingSmoothLabel: string;
  streamingInstantLabel: string;
  toneConciseLabel: string;
  toneBalancedLabel: string;
  toneDetailedLabel: string;
}

const EN_DICT: TranslationDictionary = {
  settingsTitle: 'Settings',
  settingsSubtitle: 'Customize your assistant, models and privacy preferences.',
  catAppearance: 'Appearance',
  catPersonalization: 'Personalization and memory',
  catGeneration: 'Reasoning and context',
  catEngine: 'Model settings',
  catVoice: 'Voice and hands-free controls',
  catOnlineTools: 'Online tools',
  catStorage: 'Data and privacy',
  colorThemeTitle: 'Theme',
  themePresetTitle: 'Theme style',
  themePresetHint: 'Choose a visual style. More themes can be selected here as added.',
  glassEffectTitle: 'Frosted effect',
  glassEffectHint: 'Adjust surface frost sheen, mist depth and glass edge highlights.',
  glassTransparencyTitle: 'Transparency',
  glassTransparencyHint: 'Adjust how transparent cards, headers, sheets and dialogs appear.',
  appLanguageTitle: 'App language',
  appLanguageHint: 'Choose the language for menus and controls.',
  messagePlaceholder: 'Ask a question or describe a task',
  modelsButton: 'Models',
  benchmarkSuiteBtn: 'Model benchmarks',
  apiServersBtn: 'Model servers',
  diagnosticsBtn: 'Device diagnostics',
  privacyPolicyLink: 'Privacy policy',
  aboutAppBtn: 'About',
  newChatLabel: 'New chat',
  chatHeaderTitle: 'Chat',
  temporaryChatLabel: 'Temporary chat',
  notInHistoryLabel: 'Not in history',
  searchChatsPlaceholder: 'Search chats',
  noSearchMatches: 'No chats match your search. Try a different word.',
  noArchivedChats: 'No archived chats.',
  noPinnedChats: 'No pinned chats yet.',
  emptyHistoryLabel: 'Your saved chats will appear here.',
  liveVisionLabel: 'Live Vision',
  liveTalkLabel: 'Live Talk',
  preparingVoiceLabel: 'Preparing voice',
  mutedLabel: 'Muted',
  endLabel: 'End',
  onDeviceModelLabel: 'On-device model',
  chooseModelLabel: 'Choose a model',
  serverStatusFormat: 'Server · {name}',
  processorInUseFormat: '{processor} in use',
  modelLoadedLabel: 'Model loaded',
  webToolsOnLabel: 'Web tools on',
  webToolsOffLabel: 'Web tools off',
  thinkingForLabel: 'Thinking for {duration}',
  workingLabel: 'Working on your request',
  sourcesReadyLabel: 'Sources ready',
  partialSourcesLabel: 'Some sources were unavailable',
  noMatchingSourcesLabel: 'No matching sources found',
  searchTimedOutLabel: 'Search timed out. Try again.',
  searchCancelledLabel: 'Search cancelled',
  couldNotRetrieveSourcesLabel: 'Could not retrieve sources',
  stageLoadingModel: 'Preparing AI model',
  stageRouting: 'Preparing your request',
  stagePlanningSearch: 'Finding relevant sources',
  stageWebSearch: 'Searching the web',
  stageVisitWebsite: 'Exploring multiple sources',
  stageExtracting: 'Picking out key details',
  stageVerifying: 'Cross-checking findings',
  stageRefiningSearch: 'Refining search query',
  stageRecallSources: 'Searching saved pages',
  stageReadDocument: 'Reviewing your document',
  stageAnalyzeMedia: 'Understanding your image',
  stageAnalyzeAudio: 'Listening to audio',
  stageThinking: 'Thinking it through',
  stageSummarizing: 'Bringing findings together',
  stageAnswering: 'Preparing your answer',
  searchingOnHostFormat: 'Searching on {host}',
  bucketPinned: 'PINNED',
  bucketToday: 'TODAY',
  bucketYesterday: 'YESTERDAY',
  bucketPrev7Days: 'PREVIOUS 7 DAYS',
  bucketPrev30Days: 'PREVIOUS 30 DAYS',
  bucketOlder: 'OLDER',
  bucketArchived: 'ARCHIVED',
  actionPinChat: 'Pin to top',
  actionUnpinChat: 'Unpin chat',
  actionRenameChat: 'Rename chat',
  actionShareMarkdown: 'Share as Markdown',
  actionDuplicateChat: 'Duplicate chat',
  actionArchiveChat: 'Archive chat',
  actionRestoreChat: 'Restore chat',
  actionDeleteChat: 'Delete chat',
  streamingSmoothLabel: 'Smooth streaming',
  streamingInstantLabel: 'Instant block',
  toneConciseLabel: 'Concise',
  toneBalancedLabel: 'Balanced',
  toneDetailedLabel: 'Detailed',
};

const HI_DICT: TranslationDictionary = {
  settingsTitle: 'सेटिंग्स',
  settingsSubtitle: 'अपने असिस्टेंट, मॉडल्स और गोपनीयता विकल्प बदलें।',
  catAppearance: 'रूप और भाषा',
  catPersonalization: 'निजीकरण और मेमोरी',
  catGeneration: 'रीज़निंग और संदर्भ',
  catEngine: 'मॉडल सेटिंग्स',
  catVoice: 'वॉइस और हैंड्स-फ़्री नियंत्रण',
  catOnlineTools: 'ऑनलाइन टूल्स',
  catStorage: 'डेटा और गोपनीयता',
  colorThemeTitle: 'थीम',
  themePresetTitle: 'थीम शैली',
  themePresetHint: 'इंटरफ़ेस शैली चुनें। भविष्य की अतिरिक्त थीम यहाँ दिखाई देंगी।',
  glassEffectTitle: 'फ़्रॉस्टेड प्रभाव',
  glassEffectHint: 'सतह की फ़्रॉस्ट चमक, धुंधली गहराई और किनारों की रोशनी समायोजित करें।',
  glassTransparencyTitle: 'पारदर्शिता',
  glassTransparencyHint: 'कार्ड, हेडर, शीट और संवादों की पारदर्शिता समायोजित करें।',
  appLanguageTitle: 'ऐप भाषा',
  appLanguageHint: 'मेनू और नियंत्रणों के लिए भाषा चुनें।',
  messagePlaceholder: 'कोई प्रश्न पूछें या कार्य बताएं',
  modelsButton: 'मॉडल्स',
  benchmarkSuiteBtn: 'मॉडल बेंचमार्क',
  apiServersBtn: 'मॉडल सर्वर',
  diagnosticsBtn: 'डिवाइस डायग्नोस्टिक्स',
  privacyPolicyLink: 'गोपनीयता नीति',
  aboutAppBtn: 'ऐप के बारे में',
  newChatLabel: 'नई चैट',
  chatHeaderTitle: 'चैट',
  temporaryChatLabel: 'अस्थायी चैट',
  notInHistoryLabel: 'इतिहास में नहीं',
  searchChatsPlaceholder: 'चैट खोजें',
  noSearchMatches: 'आपकी खोज से कोई चैट मेल नहीं खाती। दूसरा शब्द आज़माएं।',
  noArchivedChats: 'कोई संग्रहित चैट नहीं है।',
  noPinnedChats: 'अभी तक कोई पिन की गई चैट नहीं है।',
  emptyHistoryLabel: 'आपकी सहेजी गई चैट यहाँ दिखाई देंगी।',
  liveVisionLabel: 'लाइव विज़न',
  liveTalkLabel: 'लाइव टॉक',
  preparingVoiceLabel: 'वॉइस तैयार हो रहा है',
  mutedLabel: 'म्यूट',
  endLabel: 'समाप्त',
  onDeviceModelLabel: 'ऑन-डिवाइस मॉडल',
  chooseModelLabel: 'मॉडल चुनें',
  serverStatusFormat: 'सर्वर · {name}',
  processorInUseFormat: '{processor} सक्रिय',
  modelLoadedLabel: 'मॉडल लोड है',
  webToolsOnLabel: 'वेब टूल्स चालू',
  webToolsOffLabel: 'वेब टूल्स बंद',
  thinkingForLabel: '{duration} से विचार कर रहा है',
  workingLabel: 'आपके अनुरोध पर काम हो रहा है',
  sourcesReadyLabel: 'स्रोत तैयार हैं',
  partialSourcesLabel: 'कुछ स्रोत उपलब्ध नहीं थे',
  noMatchingSourcesLabel: 'कोई मेल खाने वाला स्रोत नहीं मिला',
  searchTimedOutLabel: 'खोज का समय समाप्त हुआ। फिर से प्रयास करें।',
  searchCancelledLabel: 'खोज रद्द की गई',
  couldNotRetrieveSourcesLabel: 'स्रोत प्राप्त नहीं किए जा सके',
  stageLoadingModel: 'AI मॉडल तैयार हो रहा है',
  stageRouting: 'आपका अनुरोध तैयार किया जा रहा है',
  stagePlanningSearch: 'संबंधित स्रोत खोजे जा रहे हैं',
  stageWebSearch: 'वेब पर खोजा जा रहा है',
  stageVisitWebsite: 'विभिन्न स्रोत देखे जा रहे हैं',
  stageExtracting: 'मुख्य विवरण निकाले जा रहे हैं',
  stageVerifying: 'निष्कर्षों की जांच की जा रही है',
  stageRefiningSearch: 'खोज प्रश्न सुधारा जा रहा है',
  stageRecallSources: 'सहेजे गए पृष्ठ खोजे जा रहे हैं',
  stageReadDocument: 'दस्तावेज़ की समीक्षा हो रही है',
  stageAnalyzeMedia: 'छवि को समझा जा रहा है',
  stageAnalyzeAudio: 'ऑडियो सुना जा रहा है',
  stageThinking: 'गंभीरता से विचार कर रहा है',
  stageSummarizing: 'निष्कर्ष एकत्र किए जा रहे हैं',
  stageAnswering: 'उत्तर तैयार किया जा रहा है',
  searchingOnHostFormat: '{host} पर खोजा जा रहा है',
  bucketPinned: 'पिन की गई',
  bucketToday: 'आज',
  bucketYesterday: 'कल',
  bucketPrev7Days: 'पिछले 7 दिन',
  bucketPrev30Days: 'पिछले 30 दिन',
  bucketOlder: 'पुराने',
  bucketArchived: 'संग्रहित',
  actionPinChat: 'शीर्ष पर पिन करें',
  actionUnpinChat: 'चैट अनपिन करें',
  actionRenameChat: 'चैट का नाम बदलें',
  actionShareMarkdown: 'Markdown के रूप में साझा करें',
  actionDuplicateChat: 'चैट की प्रतिलिपि बनाएं',
  actionArchiveChat: 'चैट संग्रह करें',
  actionRestoreChat: 'चैट पुनर्स्थापित करें',
  actionDeleteChat: 'चैट हटाएं',
  streamingSmoothLabel: 'स्मूथ स्ट्रीमिंग',
  streamingInstantLabel: 'तत्काल ब्लॉक',
  toneConciseLabel: 'संक्षिप्त',
  toneBalancedLabel: 'संतुलित',
  toneDetailedLabel: 'विस्तृत',
};

const ES_DICT: TranslationDictionary = {
  settingsTitle: 'Ajustes',
  settingsSubtitle: 'Personaliza tu asistente, los modelos y la privacidad.',
  catAppearance: 'Apariencia',
  catPersonalization: 'Personalización y memoria',
  catGeneration: 'Razonamiento y contexto',
  catEngine: 'Ajustes del modelo',
  catVoice: 'Voz y controles manos libres',
  catOnlineTools: 'Herramientas en línea',
  catStorage: 'Datos y privacidad',
  colorThemeTitle: 'Tema',
  themePresetTitle: 'Estilo de tema',
  themePresetHint: 'Elige un estilo visual. Los nuevos temas aparecerán aquí.',
  glassEffectTitle: 'Efecto esmerilado',
  glassEffectHint: 'Ajusta el brillo esmerilado, profundidad y bordes luminosos.',
  glassTransparencyTitle: 'Transparencia',
  glassTransparencyHint: 'Ajusta qué tan transparentes se ven tarjetas, barras, hojas y diálogos.',
  appLanguageTitle: 'Idioma de la app',
  appLanguageHint: 'Elige el idioma de los menús y controles.',
  messagePlaceholder: 'Haz una pregunta o describe una tarea',
  modelsButton: 'Modelos',
  benchmarkSuiteBtn: 'Pruebas de rendimiento',
  apiServersBtn: 'Servidores de modelos',
  diagnosticsBtn: 'Diagnóstico del dispositivo',
  privacyPolicyLink: 'Política de privacidad',
  aboutAppBtn: 'Acerca de',
  newChatLabel: 'Nuevo chat',
  chatHeaderTitle: 'Chat',
  temporaryChatLabel: 'Chat temporal',
  notInHistoryLabel: 'Fuera del historial',
  searchChatsPlaceholder: 'Buscar chats',
  noSearchMatches: 'Ningún chat coincide con tu búsqueda. Prueba otra palabra.',
  noArchivedChats: 'No hay chats archivados.',
  noPinnedChats: 'Aún no hay chats fijados.',
  emptyHistoryLabel: 'Tus chats guardados aparecerán aquí.',
  liveVisionLabel: 'Visión en vivo',
  liveTalkLabel: 'Charla en vivo',
  preparingVoiceLabel: 'Preparando voz',
  mutedLabel: 'Silenciado',
  endLabel: 'Finalizar',
  onDeviceModelLabel: 'Modelo en dispositivo',
  chooseModelLabel: 'Elige un modelo',
  serverStatusFormat: 'Servidor · {name}',
  processorInUseFormat: '{processor} en uso',
  modelLoadedLabel: 'Modelo cargado',
  webToolsOnLabel: 'Herramientas web activas',
  webToolsOffLabel: 'Herramientas web apagadas',
  thinkingForLabel: 'Pensando durante {duration}',
  workingLabel: 'Trabajando en tu solicitud',
  sourcesReadyLabel: 'Fuentes listas',
  partialSourcesLabel: 'Algunas fuentes no estuvieron disponibles',
  noMatchingSourcesLabel: 'No se encontraron fuentes coincidentes',
  searchTimedOutLabel: 'La búsqueda expiró. Inténtalo de nuevo.',
  searchCancelledLabel: 'Búsqueda cancelada',
  couldNotRetrieveSourcesLabel: 'No se pudieron obtener las fuentes',
  stageLoadingModel: 'Preparando el modelo de IA',
  stageRouting: 'Preparando tu solicitud',
  stagePlanningSearch: 'Buscando fuentes relevantes',
  stageWebSearch: 'Buscando en la web',
  stageVisitWebsite: 'Explorando múltiples fuentes',
  stageExtracting: 'Extrayendo detalles clave',
  stageVerifying: 'Contrastando resultados',
  stageRefiningSearch: 'Refinando consulta',
  stageRecallSources: 'Buscando páginas guardadas',
  stageReadDocument: 'Revisando tu documento',
  stageAnalyzeMedia: 'Analizando tu imagen',
  stageAnalyzeAudio: 'Escuchando el audio',
  stageThinking: 'Pensando la respuesta',
  stageSummarizing: 'Reuniendo los resultados',
  stageAnswering: 'Preparando tu respuesta',
  searchingOnHostFormat: 'Buscando en {host}',
  bucketPinned: 'FIJADOS',
  bucketToday: 'HOY',
  bucketYesterday: 'AYER',
  bucketPrev7Days: 'ÚLTIMOS 7 DÍAS',
  bucketPrev30Days: 'ÚLTIMOS 30 DÍAS',
  bucketOlder: 'ANTERIORES',
  bucketArchived: 'ARCHIVADOS',
  actionPinChat: 'Fijar arriba',
  actionUnpinChat: 'Desfijar chat',
  actionRenameChat: 'Renombrar chat',
  actionShareMarkdown: 'Compartir como Markdown',
  actionDuplicateChat: 'Duplicar chat',
  actionArchiveChat: 'Archivar chat',
  actionRestoreChat: 'Restaurar chat',
  actionDeleteChat: 'Eliminar chat',
  streamingSmoothLabel: 'Flujo continuo',
  streamingInstantLabel: 'Bloque instantáneo',
  toneConciseLabel: 'Conciso',
  toneBalancedLabel: 'Equilibrado',
  toneDetailedLabel: 'Detallado',
};

const AR_DICT: TranslationDictionary = {
  settingsTitle: 'الإعدادات',
  settingsSubtitle: 'خصص المساعد والنماذج وتفضيلات الخصوصية.',
  catAppearance: 'المظهر',
  catPersonalization: 'التخصيص والذاكرة',
  catGeneration: 'الاستدلال والسياق',
  catEngine: 'إعدادات النموذج',
  catVoice: 'الصوت والتحكم الحر',
  catOnlineTools: 'الأدوات المتصلة',
  catStorage: 'البيانات والخصوصية',
  colorThemeTitle: 'المظهر',
  themePresetTitle: 'نمط السمة',
  themePresetHint: 'اختر النمط البصري للواجهة. ستظهر السمات الجديدة هنا عند إضافتها.',
  glassEffectTitle: 'تأثير التجميد الزجاجي',
  glassEffectHint: 'اضبط لمعان الزجاج المصنفر والعمق وإضاءة الحواف.',
  glassTransparencyTitle: 'الشفافية',
  glassTransparencyHint: 'اضبط مدى شفافية البطاقات والشريط العلوي والنوافذ.',
  appLanguageTitle: 'لغة التطبيق',
  appLanguageHint: 'اختر لغة القوائم وعناصر التحكم.',
  messagePlaceholder: 'اطرح سؤالاً أو صف مهمة',
  modelsButton: 'النماذج',
  benchmarkSuiteBtn: 'اختبارات الأداء',
  apiServersBtn: 'خوادم النماذج',
  diagnosticsBtn: 'تشخيص الجهاز',
  privacyPolicyLink: 'سياسة الخصوصية',
  aboutAppBtn: 'حول التطبيق',
  newChatLabel: 'محادثة جديدة',
  chatHeaderTitle: 'المحادثة',
  temporaryChatLabel: 'محادثة مؤقتة',
  notInHistoryLabel: 'خارج السجل',
  searchChatsPlaceholder: 'ابحث في المحادثات',
  noSearchMatches: 'لا توجد محادثات مطابقة لبحثك. جرّب كلمة أخرى.',
  noArchivedChats: 'لا توجد محادثات مؤرشفة.',
  noPinnedChats: 'لا توجد محادثات مثبتة بعد.',
  emptyHistoryLabel: 'ستظهر محادثاتك المحفوظة هنا.',
  liveVisionLabel: 'الرؤية المباشرة',
  liveTalkLabel: 'الحديث المباشر',
  preparingVoiceLabel: 'جارٍ تجهيز الصوت',
  mutedLabel: 'مكتوم',
  endLabel: 'إنهاء',
  onDeviceModelLabel: 'نموذج على الجهاز',
  chooseModelLabel: 'اختر نموذجاً',
  serverStatusFormat: 'خادم · {name}',
  processorInUseFormat: '{processor} قيد الاستخدام',
  modelLoadedLabel: 'تم تحميل النموذج',
  webToolsOnLabel: 'أدوات الويب مفعلة',
  webToolsOffLabel: 'أدوات الويب معطلة',
  thinkingForLabel: 'يفكر منذ {duration}',
  workingLabel: 'جارٍ العمل على طلبك',
  sourcesReadyLabel: 'المصادر جاهزة',
  partialSourcesLabel: 'بعض المصادر لم تكن متاحة',
  noMatchingSourcesLabel: 'لم يتم العثور على مصادر مطابقة',
  searchTimedOutLabel: 'انتهت مهلة البحث. حاول مرة أخرى.',
  searchCancelledLabel: 'تم إلغاء البحث',
  couldNotRetrieveSourcesLabel: 'تعذر جلب المصادر',
  stageLoadingModel: 'جارٍ تجهيز نموذج الذكاء الاصطناعي',
  stageRouting: 'جارٍ تجهيز طلبك',
  stagePlanningSearch: 'البحث عن مصادر ذات صلة',
  stageWebSearch: 'البحث على الويب',
  stageVisitWebsite: 'استكشاف مصادر متعددة',
  stageExtracting: 'استخلاص التفاصيل الرئيسية',
  stageVerifying: 'التحقق من النتائج',
  stageRefiningSearch: 'تحسين استعلام البحث',
  stageRecallSources: 'البحث في الصفحات المحفوظة',
  stageReadDocument: 'مراجعة مستندك',
  stageAnalyzeMedia: 'تحليل صورتك',
  stageAnalyzeAudio: 'الاستماع إلى الصوت',
  stageThinking: 'يفكر في الإجابة',
  stageSummarizing: 'تجميع النتائج',
  stageAnswering: 'تجهيز إجابتك',
  searchingOnHostFormat: 'البحث في {host}',
  bucketPinned: 'المثبتة',
  bucketToday: 'اليوم',
  bucketYesterday: 'أمس',
  bucketPrev7Days: 'آخر 7 أيام',
  bucketPrev30Days: 'آخر 30 يوماً',
  bucketOlder: 'الأقدم',
  bucketArchived: 'المؤرشفة',
  actionPinChat: 'تثبيت في الأعلى',
  actionUnpinChat: 'إلغاء التثبيت',
  actionRenameChat: 'إعادة تسمية المحادثة',
  actionShareMarkdown: 'مشاركة بصيغة Markdown',
  actionDuplicateChat: 'تكرار المحادثة',
  actionArchiveChat: 'أرشفة المحادثة',
  actionRestoreChat: 'استعادة المحادثة',
  actionDeleteChat: 'حذف المحادثة',
  streamingSmoothLabel: 'بث سلس',
  streamingInstantLabel: 'كتلة فورية',
  toneConciseLabel: 'موجز',
  toneBalancedLabel: 'متوازن',
  toneDetailedLabel: 'مفصل',
};

const DICTIONARIES: Record<AppLocale, TranslationDictionary> = {
  en: EN_DICT,
  hi: HI_DICT,
  es: ES_DICT,
  ar: AR_DICT,
};

export function isValidAppLocale(raw: unknown): raw is AppLocale {
  return raw === 'en' || raw === 'hi' || raw === 'es' || raw === 'ar';
}

export function isRtlLocale(locale: AppLocale | undefined | null): boolean {
  return locale === 'ar';
}

export function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}

export function resolvePluralCategory(
  locale: AppLocale | undefined | null,
  count: number,
): keyof PluralForms {
  const safeLocale = isValidAppLocale(locale) ? locale : 'en';
  const absCount = Math.abs(count);
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function') {
      const cat = new Intl.PluralRules(safeLocale).select(absCount);
      if (cat === 'zero' || cat === 'one' || cat === 'two' || cat === 'few' || cat === 'many' || cat === 'other') {
        return cat;
      }
    }
  } catch {
    // Fallback below if ICU plural rules unavailable
  }

  if (safeLocale === 'ar') {
    if (absCount === 0) return 'zero';
    if (absCount === 1) return 'one';
    if (absCount === 2) return 'two';
    const mod100 = absCount % 100;
    if (mod100 >= 3 && mod100 <= 10) return 'few';
    if (mod100 >= 11 && mod100 <= 99) return 'many';
    return 'other';
  }
  return absCount === 1 ? 'one' : 'other';
}

export function formatPlural(
  locale: AppLocale | undefined | null,
  count: number,
  forms: PluralForms,
  extraParams?: Record<string, string | number>,
): string {
  const category = resolvePluralCategory(locale, count);
  const selected = forms[category] ?? forms.other;
  return interpolate(selected, { ...extraParams, count });
}

export function translate(
  locale: AppLocale | undefined | null,
  key: keyof TranslationDictionary,
  params?: Record<string, string | number>,
): string {
  const dict = locale && isValidAppLocale(locale) ? DICTIONARIES[locale] : EN_DICT;
  const template = dict[key] ?? EN_DICT[key];
  return interpolate(template, params);
}

export function getStreamingModeLabel(
  mode: StreamingMode,
  locale: AppLocale | undefined | null,
): string {
  return mode === 'Instant Block'
    ? translate(locale, 'streamingInstantLabel')
    : translate(locale, 'streamingSmoothLabel');
}

export function getResponseToneLabel(
  tone: ResponseTone,
  locale: AppLocale | undefined | null,
): string {
  if (tone === 'detailed') return translate(locale, 'toneDetailedLabel');
  if (tone === 'balanced') return translate(locale, 'toneBalancedLabel');
  return translate(locale, 'toneConciseLabel');
}

export function useAppTranslation() {
  const reduxCtx = useContext(ReactReduxContext);
  const store = reduxCtx?.store;
  const readStoreLocale = (): AppLocale => {
    try {
      const raw = (store?.getState() as RootState | undefined)?.theme?.locale;
      return isValidAppLocale(raw) ? raw : 'en';
    } catch {
      return 'en';
    }
  };

  const [locale, setLocale] = useState<AppLocale>(readStoreLocale);

  useEffect(() => {
    setLocale(readStoreLocale());
    if (!store?.subscribe) return undefined;
    return store.subscribe(() => {
      const next = readStoreLocale();
      setLocale((prev) => (prev === next ? prev : next));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  return {
    locale,
    isRtl: isRtlLocale(locale),
    t: (key: keyof TranslationDictionary, params?: Record<string, string | number>) =>
      translate(locale, key, params),
    plural: (count: number, forms: PluralForms, extraParams?: Record<string, string | number>) =>
      formatPlural(locale, count, forms, extraParams),
  };
}

export { EN_DICT, DICTIONARIES };
