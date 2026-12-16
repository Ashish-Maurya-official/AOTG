import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { notifyAlert } from '../services/appNotificationService';
import {
  DEFAULT_REMOTE_SERVERS_STATE,
  fetchRemoteServerModels,
  loadRemoteServerApiKey,
  loadRemoteServersState,
  normalizeOpenAiBaseUrl,
  REMOTE_SERVER_PRESETS,
  type RemotePresetKind,
  type RemoteServerConfigState,
  type RemoteServerProfile,
  saveRemoteServerApiKey,
  saveRemoteServersState,
} from '../services/remoteServerService';
import {
  getLocalApiServerStatus,
  getOrCreateLocalApiToken,
  isLocalServerSupported,
  loadLocalApiServerConfig,
  rotateLocalApiToken,
  saveLocalApiServerConfig,
  startLocalApiServer,
  stopLocalApiServer,
} from '../services/localApiServerService';
import type { LocalServerStatusResult } from '../native/turbo_modules/LLM/NativeLLM';
import { CloseIcon } from './SharedIcons';

function copyTextToClipboard(value: string): void {
  try {
    const mod = require('@react-native-clipboard/clipboard');
    const api = mod?.default ?? mod;
    if (typeof api?.setString === 'function') {
      api.setString(value);
    }
  } catch {
    // Headless test env without RNCClipboard TurboModule
  }
}

export interface ApiServerModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: 'remote' | 'local';
}

const ApiServerModal: React.FC<ApiServerModalProps> = ({
  visible,
  onClose,
  initialTab = 'remote',
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const [activeTab, setActiveTab] = useState<'remote' | 'local'>(initialTab);
  const [remoteState, setRemoteState] = useState<RemoteServerConfigState>(
    DEFAULT_REMOTE_SERVERS_STATE,
  );
  const [presetKind, setPresetKind] = useState<RemotePresetKind>('ollama');
  const [draftName, setDraftName] = useState('Ollama Local');
  const [draftUrl, setDraftUrl] = useState(REMOTE_SERVER_PRESETS[0].defaultUrl);
  const [draftApiKey, setDraftApiKey] = useState('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [isTestingRemote, setIsTestingRemote] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);

  const [localPort, setLocalPort] = useState('11435');
  const [allowLan, setAllowLan] = useState(false);
  const [localToken, setLocalToken] = useState('');
  const [localStatus, setLocalStatus] = useState<LocalServerStatusResult | null>(null);
  const [localBusy, setLocalBusy] = useState(false);

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
    }
  }, [initialTab, visible]);

  const refreshAll = useCallback(async () => {
    const [rState, lCfg, lTok, lSt] = await Promise.all([
      loadRemoteServersState().catch(() => DEFAULT_REMOTE_SERVERS_STATE),
      loadLocalApiServerConfig().catch(() => ({ port: 11435, allowLan: false })),
      getOrCreateLocalApiToken().catch(() => ''),
      getLocalApiServerStatus().catch(() => null),
    ]);
    setRemoteState(rState);
    setLocalPort(String(lCfg.port));
    setAllowLan(lCfg.allowLan);
    setLocalToken(lTok);
    setLocalStatus(lSt);
  }, []);

  useEffect(() => {
    if (visible) {
      refreshAll();
    }
  }, [refreshAll, visible]);

  const handleSelectPreset = useCallback((preset: (typeof REMOTE_SERVER_PRESETS)[number]) => {
    setPresetKind(preset.kind);
    setDraftName(preset.label);
    setDraftUrl(preset.defaultUrl);
    setRemoteError(null);
  }, []);

  const handleTestAndSaveRemote = useCallback(async () => {
    const normalized = normalizeOpenAiBaseUrl(draftUrl);
    if (!normalized) {
      setRemoteError('Enter a valid http:// or https:// base URL.');
      return;
    }
    setIsTestingRemote(true);
    setRemoteError(null);
    try {
      const models = await fetchRemoteServerModels(normalized, draftApiKey);
      setFetchedModels(models);
      const id = `srv_${Date.now()}`;
      const hasKey = draftApiKey.trim().length > 0;
      if (hasKey) {
        await saveRemoteServerApiKey(id, draftApiKey);
      }
      const profile: RemoteServerProfile = {
        id,
        name: draftName.trim() || presetKind.toUpperCase(),
        preset: presetKind,
        baseUrl: normalized,
        defaultModelId: models[0] || '',
        hasApiKey: hasKey,
      };
      const nextState: RemoteServerConfigState = {
        enabled: true,
        activeProfileId: id,
        activeModelId: models[0] || remoteState.activeModelId,
        profiles: [profile, ...remoteState.profiles],
      };
      await saveRemoteServersState(nextState);
      setRemoteState(nextState);
      setDraftApiKey('');
    } catch (err: any) {
      setRemoteError(err?.message || 'Could not reach remote server.');
    } finally {
      setIsTestingRemote(false);
    }
  }, [draftApiKey, draftName, draftUrl, presetKind, remoteState.activeModelId, remoteState.profiles]);

  const handleToggleRemoteEnabled = useCallback(
    async (enabled: boolean) => {
      if (enabled && !remoteState.activeProfileId) {
        notifyAlert('Add a Server First', 'Connect and save a remote OpenAI-compatible server below.');
        return;
      }
      const next = { ...remoteState, enabled };
      await saveRemoteServersState(next);
      setRemoteState(next);
    },
    [remoteState],
  );

  const handleSelectProfile = useCallback(
    async (profile: RemoteServerProfile) => {
      setIsTestingRemote(true);
      setRemoteError(null);
      try {
        const key = profile.hasApiKey ? await loadRemoteServerApiKey(profile.id) : '';
        const models = await fetchRemoteServerModels(profile.baseUrl, key).catch(
          () => (profile.defaultModelId ? [profile.defaultModelId] : []),
        );
        setFetchedModels(models);
        const next: RemoteServerConfigState = {
          ...remoteState,
          enabled: true,
          activeProfileId: profile.id,
          activeModelId: models[0] || profile.defaultModelId || null,
        };
        await saveRemoteServersState(next);
        setRemoteState(next);
      } finally {
        setIsTestingRemote(false);
      }
    },
    [remoteState],
  );

  const handleDeleteProfile = useCallback(
    async (profileId: string) => {
      await saveRemoteServerApiKey(profileId, '').catch(() => {});
      const remaining = remoteState.profiles.filter((p) => p.id !== profileId);
      const removedActive = remoteState.activeProfileId === profileId;
      const next: RemoteServerConfigState = {
        enabled: removedActive ? false : remoteState.enabled,
        activeProfileId: removedActive ? remaining[0]?.id || null : remoteState.activeProfileId,
        activeModelId: removedActive ? remaining[0]?.defaultModelId || null : remoteState.activeModelId,
        profiles: remaining,
      };
      await saveRemoteServersState(next);
      setRemoteState(next);
    },
    [remoteState],
  );

  const handlePickRemoteModel = useCallback(
    async (modelId: string) => {
      const next: RemoteServerConfigState = {
        ...remoteState,
        enabled: true,
        activeModelId: modelId,
      };
      await saveRemoteServersState(next);
      setRemoteState(next);
    },
    [remoteState],
  );

  const handleToggleLocalServer = useCallback(async () => {
    if (localBusy) return;
    setLocalBusy(true);
    try {
      if (localStatus?.running) {
        await stopLocalApiServer();
        const refreshed = await getLocalApiServerStatus();
        setLocalStatus(refreshed);
      } else {
        const parsedPort = Number(localPort.trim());
        const cfg = {
          port: Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 ? parsedPort : 11435,
          allowLan,
        };
        const tok = localToken || (await getOrCreateLocalApiToken());
        setLocalToken(tok);
        await saveLocalApiServerConfig(cfg);
        const status = await startLocalApiServer(cfg, tok);
        setLocalStatus(status);
      }
    } catch (err: any) {
      notifyAlert('Local Server Error', err?.message || 'Could not start local OpenAI server.');
    } finally {
      setLocalBusy(false);
    }
  }, [allowLan, localBusy, localPort, localStatus?.running, localToken]);

  const handleRotateLocalToken = useCallback(async () => {
    const fresh = await rotateLocalApiToken();
    setLocalToken(fresh);
    if (localStatus?.running) {
      const parsedPort = Number(localPort.trim());
      const st = await startLocalApiServer(
        {
          port: Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 ? parsedPort : 11435,
          allowLan,
        },
        fresh,
      ).catch(() => null);
      if (st) setLocalStatus(st);
    }
  }, [allowLan, localPort, localStatus?.running]);

  if (!visible) return null;

  const isRunning = Boolean(localStatus?.running);
  const exampleUrl = localStatus?.url || `http://127.0.0.1:${localPort || '11435'}/v1`;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.container,
          {
            backgroundColor: colors.background,
            paddingTop: Math.max(insets.top + 8, 16),
            paddingBottom: Math.max(insets.bottom + 12, 16),
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View style={styles.headerCol}>
            <Text style={[styles.title, { color: colors.text }]}>OpenAI Servers &amp; API</Text>
            <Text style={[styles.subTitle, { color: colors.secondaryText }]}>
              Connect remote OpenAI endpoints or serve your loaded LiteRT-LM model locally
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            style={[styles.closeBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            <CloseIcon color={colors.text} size={15} />
          </Pressable>
        </View>

        <View style={[styles.tabBar, { borderColor: colors.border, backgroundColor: colors.card }]}>
          <Pressable
            testID="api-tab-remote"
            onPress={() => setActiveTab('remote')}
            style={[styles.tabItem, activeTab === 'remote' ? { backgroundColor: colors.primary } : null]}
          >
            <Text style={[styles.tabLabel, { color: activeTab === 'remote' ? '#FFFFFF' : colors.secondaryText }]}>
              Remote Client
            </Text>
          </Pressable>
          <Pressable
            testID="api-tab-local"
            onPress={() => setActiveTab('local')}
            style={[styles.tabItem, activeTab === 'local' ? { backgroundColor: colors.primary } : null]}
          >
            <Text style={[styles.tabLabel, { color: activeTab === 'local' ? '#FFFFFF' : colors.secondaryText }]}>
              Local HTTP Server
            </Text>
          </Pressable>
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {activeTab === 'remote' ? (
            <>
              <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
                <View style={styles.switchRow}>
                  <View style={styles.switchCol}>
                    <Text style={[styles.cardTitle, { color: colors.text }]}>Route Chat to Remote Server</Text>
                    <Text style={[styles.cardSub, { color: colors.secondaryText }]}>
                      Off by default (on-device LiteRT-LM). Enable to chat via a saved remote OpenAI server.
                    </Text>
                  </View>
                  <Switch
                    testID="remote-route-switch"
                    value={remoteState.enabled}
                    onValueChange={handleToggleRemoteEnabled}
                  />
                </View>
              </View>

              <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>Add OpenAI-Compatible Endpoint</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetsRow}>
                  {REMOTE_SERVER_PRESETS.map((p) => {
                    const active = presetKind === p.kind;
                    return (
                      <Pressable
                        key={p.kind}
                        onPress={() => handleSelectPreset(p)}
                        style={[
                          styles.pillBtn,
                          { borderColor: active ? colors.primary : colors.border },
                        ]}
                      >
                        <Text style={[styles.pillText, { color: active ? colors.primary : colors.text }]}>
                          {p.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <TextInput
                  value={draftName}
                  onChangeText={setDraftName}
                  placeholder="Profile name"
                  placeholderTextColor={colors.secondaryText}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                <TextInput
                  testID="remote-url-input"
                  value={draftUrl}
                  onChangeText={setDraftUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="http://192.168.1.50:11434/v1"
                  placeholderTextColor={colors.secondaryText}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                <TextInput
                  value={draftApiKey}
                  onChangeText={setDraftApiKey}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Optional API Key (stored in Keystore)"
                  placeholderTextColor={colors.secondaryText}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                {remoteError ? <Text style={styles.errorText}>{remoteError}</Text> : null}

                <Pressable
                  testID="remote-test-save-btn"
                  disabled={isTestingRemote}
                  onPress={handleTestAndSaveRemote}
                  style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                >
                  {isTestingRemote ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
                  <Text style={styles.primaryBtnText}>
                    {isTestingRemote ? 'Connecting…' : 'Test & Save Server'}
                  </Text>
                </Pressable>

                {fetchedModels.length > 0 ? (
                  <View style={styles.modelsWrap}>
                    <Text style={[styles.cardSub, { color: colors.secondaryText }]}>Active Remote Model:</Text>
                    <View style={styles.presetsRow}>
                      {fetchedModels.slice(0, 12).map((mId) => {
                        const sel = remoteState.activeModelId === mId;
                        return (
                          <Pressable
                            key={mId}
                            onPress={() => handlePickRemoteModel(mId)}
                            style={[
                              styles.pillBtn,
                              { borderColor: sel ? colors.primary : colors.border },
                            ]}
                          >
                            <Text style={[styles.pillText, { color: sel ? colors.primary : colors.text }]}>
                              {mId}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>

              {remoteState.profiles.length > 0 ? (
                <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
                  <Text style={[styles.cardTitle, { color: colors.text }]}>Saved Profiles</Text>
                  {remoteState.profiles.map((prof) => {
                    const isActive = remoteState.activeProfileId === prof.id;
                    return (
                      <View key={prof.id} style={[styles.profileRow, { borderColor: isActive ? colors.primary : colors.border }]}>
                        <Pressable style={{ flex: 1 }} onPress={() => handleSelectProfile(prof)}>
                          <Text style={[styles.profileName, { color: colors.text }]}>
                            {prof.name}{isActive ? ' (Active)' : ''}
                          </Text>
                          <Text style={[styles.cardSub, { color: colors.secondaryText }]} numberOfLines={1}>
                            {prof.baseUrl}
                          </Text>
                        </Pressable>
                        <Pressable onPress={() => handleDeleteProfile(prof.id)} hitSlop={8}>
                          <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '700' }}>Delete</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              ) : null}
            </>
          ) : (
            <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                On-Device OpenAI HTTP Server
              </Text>
              <Text style={[styles.cardSub, { color: colors.secondaryText }]}>
                Exposes `/v1/models` and SSE `/v1/chat/completions` backed by the loaded LiteRT-LM model.
              </Text>

              <View style={styles.portRow}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={[styles.cardSub, { color: colors.secondaryText }]}>Port (1024–65535)</Text>
                  <TextInput
                    testID="local-server-port-input"
                    value={localPort}
                    onChangeText={setLocalPort}
                    editable={!isRunning}
                    keyboardType="number-pad"
                    style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                  />
                </View>
                <View style={{ flex: 1, justifyContent: 'space-between' }}>
                  <Text style={[styles.cardSub, { color: colors.secondaryText }]}>LAN Access (0.0.0.0)</Text>
                  <Switch
                    testID="local-server-lan-switch"
                    value={allowLan}
                    disabled={isRunning}
                    onValueChange={setAllowLan}
                  />
                </View>
              </View>

              <View style={[styles.tokenBox, { borderColor: colors.border }]}>
                <Text style={[styles.cardSub, { color: colors.secondaryText }]}>
                  Bearer Token (Keystore Protected):
                </Text>
                <Text style={[styles.monoText, { color: colors.text }]} numberOfLines={1}>
                  {localToken || 'Not generated'}
                </Text>
                <View style={styles.tokenActions}>
                  <Pressable onPress={() => copyTextToClipboard(localToken)}>
                    <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>Copy Token</Text>
                  </Pressable>
                  <Pressable onPress={handleRotateLocalToken}>
                    <Text style={{ color: colors.secondaryText, fontSize: 12, fontWeight: '700' }}>Rotate Token</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.statusBox}>
                <Text style={[styles.cardSub, { color: colors.text }]}>
                  Status: {isRunning ? `Listening at ${localStatus?.url}` : 'Stopped'}
                </Text>
                <Text style={[styles.cardSub, { color: colors.secondaryText }]}>
                  Loaded Model: {localStatus?.modelLoaded ? localStatus.modelName : 'Load a chat model in Models first'}
                </Text>
              </View>

              {isLocalServerSupported() ? (
                <Pressable
                  testID="local-server-toggle-btn"
                  disabled={localBusy}
                  onPress={handleToggleLocalServer}
                  style={[
                    styles.primaryBtn,
                    { backgroundColor: isRunning ? '#EF4444' : colors.primary },
                  ]}
                >
                  <Text style={styles.primaryBtnText}>
                    {localBusy ? 'Updating…' : isRunning ? 'Stop Local Server' : 'Start Local Server'}
                  </Text>
                </Pressable>
              ) : (
                <Text style={[styles.cardSub, { color: colors.secondaryText }]}>
                  Local HTTP server binding requires native Android support.
                </Text>
              )}

              <Pressable
                onPress={() =>
                  copyTextToClipboard(
                    `curl ${exampleUrl}/chat/completions -H "Authorization: Bearer ${localToken}" -H "Content-Type: application/json" -d '{"model":"litert","stream":true,"messages":[{"role":"user","content":"Hello"}]}'`,
                  )
                }
                style={[styles.pillBtn, { borderColor: colors.border, alignSelf: 'flex-start' }]}
              >
                <Text style={[styles.pillText, { color: colors.primary }]}>Copy cURL Example</Text>
              </Pressable>
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  headerCol: { flex: 1, paddingRight: 10 },
  title: { fontSize: 19, fontWeight: '800' },
  subTitle: { fontSize: 12, marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: { flexDirection: 'row', borderRadius: 14, borderWidth: 1, padding: 4, gap: 4, marginBottom: 12 },
  tabItem: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center' },
  tabLabel: { fontSize: 13, fontWeight: '700' },
  scroll: { flex: 1 },
  scrollContent: { gap: 12, paddingBottom: 24 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  switchCol: { flex: 1, gap: 3 },
  cardTitle: { fontSize: 14.5, fontWeight: '700' },
  cardSub: { fontSize: 12, lineHeight: 17 },
  presetsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pillBtn: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { fontSize: 12, fontWeight: '600' },
  input: { borderRadius: 11, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 8, fontSize: 13 },
  errorText: { color: '#EF4444', fontSize: 12 },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
  modelsWrap: { gap: 6 },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
  },
  profileName: { fontSize: 13.5, fontWeight: '700' },
  portRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  tokenBox: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 4 },
  monoText: { fontSize: 12, fontFamily: 'Courier' },
  tokenActions: { flexDirection: 'row', gap: 16, marginTop: 4 },
  statusBox: { gap: 2 },
});

export default memo(ApiServerModal);
