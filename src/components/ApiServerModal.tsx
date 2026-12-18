import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAppTheme } from '../theme/useAppTheme';
import { useCopiedState } from '../hooks/useCopiedState';
import { notifyAlert } from '../services/appNotificationService';
import FrostedModalSheet from './common/FrostedModalSheet';
import SelectableChip from './common/SelectableChip';
import MonochromeSegmentedPills, { type PillOption } from './MonochromeSegmentedPills';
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
  getOrCreateLocalApiTokenWithStatus,
  isLocalServerSupported,
  loadLocalApiServerConfig,
  rotateLocalApiTokenWithStatus,
  saveLocalApiServerConfig,
  startLocalApiServer,
  stopLocalApiServer,
} from '../services/localApiServerService';
import type { LocalServerStatusResult } from '../native/turbo_modules/LLM/NativeLLM';

function sanitizeDisplayUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/:\/\/[^/@]+@/, '://').replace(/\/+$/, '');
}

function extractSanitizedHost(baseUrl: string): string {
  const stripped = sanitizeDisplayUrl(baseUrl);
  const withoutScheme = stripped.replace(/^[a-zA-Z]+:\/\//, '');
  return withoutScheme.split('/')[0] || stripped;
}

const API_TAB_OPTIONS: Array<PillOption<'remote' | 'local'>> = [
  { key: 'remote', label: 'Connect to a server', testID: 'api-tab-remote' },
  { key: 'local', label: 'Host a model', testID: 'api-tab-local' },
];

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
  const theme = useAppTheme();
  const { copiedKey, copy: copyText } = useCopiedState(1800);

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
  const [localTokenInKeystore, setLocalTokenInKeystore] = useState(false);
  const [localStatus, setLocalStatus] = useState<LocalServerStatusResult | null>(null);
  const [localBusy, setLocalBusy] = useState(false);

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
    }
  }, [initialTab, visible]);

  const refreshAll = useCallback(async () => {
    const [remoteServers, localConfig, localTokenResult, serverStatus] = await Promise.all([
      loadRemoteServersState().catch(() => DEFAULT_REMOTE_SERVERS_STATE),
      loadLocalApiServerConfig().catch(() => ({ port: 11435, allowLan: false })),
      getOrCreateLocalApiTokenWithStatus().catch(() => ({ token: '', persistedInKeystore: false })),
      getLocalApiServerStatus().catch(() => null),
    ]);
    setRemoteState(remoteServers);
    setLocalPort(String(localConfig.port));
    setAllowLan(localConfig.allowLan);
    setLocalToken(localTokenResult.token);
    setLocalTokenInKeystore(localTokenResult.persistedInKeystore);
    setLocalStatus(serverStatus);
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
        const keySaved = await saveRemoteServerApiKey(id, draftApiKey);
        if (!keySaved) {
          setRemoteError('Couldn’t save API key because secure storage is unavailable.');
          return;
        }
      }
      const profile: RemoteServerProfile = {
        id,
        name: draftName.trim() || presetKind.toUpperCase(),
        preset: presetKind,
        baseUrl: sanitizeDisplayUrl(normalized),
        defaultModelId: models[0] || '',
        hasApiKey: hasKey,
      };
      const nextState: RemoteServerConfigState = {
        enabled: remoteState.enabled,
        activeProfileId: remoteState.enabled ? remoteState.activeProfileId : id,
        activeModelId: remoteState.enabled
          ? remoteState.activeModelId
          : models[0] || remoteState.activeModelId,
        profiles: [profile, ...remoteState.profiles],
      };
      await saveRemoteServersState(nextState);
      setRemoteState(nextState);
      setDraftApiKey('');
    } catch (err: any) {
      setRemoteError(err?.message || 'Could not reach server.');
    } finally {
      setIsTestingRemote(false);
    }
  }, [
    draftApiKey,
    draftName,
    draftUrl,
    presetKind,
    remoteState.activeModelId,
    remoteState.activeProfileId,
    remoteState.enabled,
    remoteState.profiles,
  ]);

  const activateServerProfile = useCallback(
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

  const confirmUseServer = useCallback(
    (profile: RemoteServerProfile) => {
      const host = extractSanitizedHost(profile.baseUrl);
      notifyAlert(
        `Use ${profile.name} for chat?`,
        `Your messages will go to ${host}. Requests may include recent chat history, assistant instructions and saved memories if personalization is on.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Use server',
            onPress: () => {
              activateServerProfile(profile).catch(() => {});
            },
          },
        ],
      );
    },
    [activateServerProfile],
  );

  const handleToggleRemoteEnabled = useCallback(
    async (enabled: boolean) => {
      if (enabled) {
        const targetProfile = remoteState.profiles.find(
          (p) => p.id === remoteState.activeProfileId,
        );
        if (!targetProfile) {
          notifyAlert('Add a server first', 'Test and save a compatible server below.');
          return;
        }
        confirmUseServer(targetProfile);
        return;
      }
      const next = { ...remoteState, enabled: false };
      await saveRemoteServersState(next);
      setRemoteState(next);
    },
    [confirmUseServer, remoteState],
  );

  const handleSelectProfile = useCallback(
    (profile: RemoteServerProfile) => {
      confirmUseServer(profile);
    },
    [confirmUseServer],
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
        const localServerConfig = {
          port: Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 ? parsedPort : 11435,
          allowLan,
        };
        let activeToken = localToken;
        if (!activeToken || !localTokenInKeystore) {
          const tokenResult = await getOrCreateLocalApiTokenWithStatus();
          activeToken = tokenResult.token;
          setLocalToken(tokenResult.token);
          setLocalTokenInKeystore(tokenResult.persistedInKeystore);
        }
        if (!activeToken) {
          notifyAlert('Couldn’t start server', 'Secure token storage is unavailable on this device.');
          return;
        }
        await saveLocalApiServerConfig(localServerConfig);
        const status = await startLocalApiServer(localServerConfig, activeToken);
        setLocalStatus(status);
      }
    } catch (err: any) {
      notifyAlert('Server error', err?.message || 'Could not start local server.');
    } finally {
      setLocalBusy(false);
    }
  }, [allowLan, localBusy, localPort, localStatus?.running, localToken, localTokenInKeystore]);

  const handleRotateLocalToken = useCallback(async () => {
    const rotatedTokenResult = await rotateLocalApiTokenWithStatus();
    if (!rotatedTokenResult.token || !rotatedTokenResult.persistedInKeystore) {
      notifyAlert('Couldn’t replace token', 'Secure storage is unavailable.');
      return;
    }
    setLocalToken(rotatedTokenResult.token);
    setLocalTokenInKeystore(true);
    if (localStatus?.running) {
      const parsedPort = Number(localPort.trim());
      const restartedStatus = await startLocalApiServer(
        {
          port: Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 ? parsedPort : 11435,
          allowLan,
        },
        rotatedTokenResult.token,
      ).catch(() => null);
      if (restartedStatus) setLocalStatus(restartedStatus);
    }
  }, [allowLan, localPort, localStatus?.running]);

  const isRunning = Boolean(localStatus?.running);
  const exampleUrl = localStatus?.url || `http://127.0.0.1:${localPort || '11435'}/v1`;
  const cardBg = theme.colors.card;
  const subBg = theme.colors.surfaceSubtle;
  const borderColor = theme.colors.border;
  const destructiveBorder = theme.colors.destructiveBorder;
  const primaryInk = theme.colors.text;
  const secondaryInk = theme.colors.secondaryText;
  const solidBg = theme.colors.solidBg;
  const solidInk = theme.colors.solidInk;
  const switchThumbOff = theme.colors.switchThumbOff;
  const switchTrackColor = useMemo(
    () => ({
      false: theme.colors.switchTrackOff,
      true: theme.colors.switchTrackOn,
    }),
    [theme.colors.switchTrackOff, theme.colors.switchTrackOn],
  );

  return (
    <FrostedModalSheet
      visible={visible}
      onDismiss={onClose}
      title="Model servers"
      subtitle="Connect to a server or let other apps use a model running on this device."
      closeAccessibilityLabel="Close model servers"
      unmountWhenHidden
      fillHeight
      maxHeightRatio={0.86}
      contentStyle={styles.sheetContent}
      subHeaderSlot={
        <View style={styles.tabWrap}>
          <MonochromeSegmentedPills
            options={API_TAB_OPTIONS}
            selectedKey={activeTab}
            onSelect={setActiveTab}
            accessibilityLabel="Model server mode"
          />
        </View>
      }>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {activeTab === 'remote' ? (
              <>
                <View style={[styles.card, { borderColor, backgroundColor: cardBg }]}>
                  <View style={styles.switchRow}>
                    <View style={styles.switchCol}>
                      <Text style={[styles.cardTitle, { color: primaryInk }]}>Use a server for chat</Text>
                      <Text style={[styles.cardSub, { color: secondaryInk }]}>
                        Messages and relevant chat context go to the selected server.
                      </Text>
                    </View>
                    <Switch
                      testID="remote-route-switch"
                      value={remoteState.enabled}
                      onValueChange={handleToggleRemoteEnabled}
                      thumbColor={remoteState.enabled ? primaryInk : switchThumbOff}
                      trackColor={switchTrackColor}
                    />
                  </View>
                </View>

                <View style={[styles.card, { borderColor, backgroundColor: cardBg }]}>
                  <Text style={[styles.cardTitle, { color: primaryInk }]}>Add server</Text>
                  <Text style={[styles.cardSub, { color: secondaryInk }]}>
                    Enter the address of an OpenAI-compatible API. Testing contacts the endpoint to load available models.
                  </Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.presetsScroll}
                    contentContainerStyle={styles.presetsScrollContent}
                  >
                    {REMOTE_SERVER_PRESETS.map((p) => (
                      <SelectableChip
                        key={p.kind}
                        label={p.label}
                        selected={presetKind === p.kind}
                        compact
                        onPress={() => handleSelectPreset(p)}
                      />
                    ))}
                  </ScrollView>

                  <TextInput
                    value={draftName}
                    onChangeText={setDraftName}
                    placeholder="Server name"
                    placeholderTextColor={secondaryInk}
                    style={[styles.input, { color: primaryInk, borderColor, backgroundColor: subBg }]}
                  />
                  <TextInput
                    testID="remote-url-input"
                    value={draftUrl}
                    onChangeText={setDraftUrl}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="http://192.168.1.50:11434/v1"
                    placeholderTextColor={secondaryInk}
                    style={[styles.input, { color: primaryInk, borderColor, backgroundColor: subBg }]}
                  />
                  <TextInput
                    value={draftApiKey}
                    onChangeText={setDraftApiKey}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={
                      presetKind === 'openai'
                        ? 'API key (required by OpenAI; Keystore)'
                        : 'API key (if required by server; Keystore)'
                    }
                    placeholderTextColor={secondaryInk}
                    style={[styles.input, { color: primaryInk, borderColor, backgroundColor: subBg }]}
                  />
                  {remoteError ? <Text style={[styles.errorText, { color: primaryInk }]}>{remoteError}</Text> : null}

                  <Pressable
                    testID="remote-test-save-btn"
                    disabled={isTestingRemote}
                    onPress={handleTestAndSaveRemote}
                    style={[styles.primaryBtn, { backgroundColor: solidBg }]}
                  >
                    {isTestingRemote ? <ActivityIndicator size="small" color={solidInk} /> : null}
                    <Text style={[styles.primaryBtnText, { color: solidInk }]}>
                      {isTestingRemote ? 'Testing…' : 'Test and save'}
                    </Text>
                  </Pressable>

                  {fetchedModels.length > 0 ? (
                    <View style={styles.modelsWrap}>
                      <Text style={[styles.cardSub, { color: secondaryInk }]}>Selected server model:</Text>
                      <View style={styles.modelsWrapRow}>
                        {fetchedModels.slice(0, 12).map((mId) => (
                          <SelectableChip
                            key={mId}
                            label={mId}
                            selected={remoteState.activeModelId === mId}
                            compact
                            onPress={() => handlePickRemoteModel(mId)}
                          />
                        ))}
                      </View>
                    </View>
                  ) : null}
                </View>

                {remoteState.profiles.length > 0 ? (
                  <View style={[styles.card, { borderColor, backgroundColor: cardBg }]}>
                    <Text style={[styles.cardTitle, { color: primaryInk }]}>Saved servers</Text>
                    {remoteState.profiles.map((prof) => {
                      const isRoutingActive =
                        remoteState.enabled && remoteState.activeProfileId === prof.id;
                      return (
                        <View
                          key={prof.id}
                          style={[
                            styles.profileRow,
                            {
                              borderColor: isRoutingActive ? destructiveBorder : borderColor,
                              backgroundColor: subBg,
                            },
                          ]}
                        >
                          <View style={styles.profileInfoCol}>
                            <Text numberOfLines={1} style={[styles.profileName, { color: primaryInk }]}>
                              {prof.name}{isRoutingActive ? ' · In use' : ''}
                            </Text>
                            <Text style={[styles.cardSub, { color: secondaryInk }]} numberOfLines={1} ellipsizeMode="middle">
                              {sanitizeDisplayUrl(prof.baseUrl)}
                            </Text>
                          </View>
                          {!isRoutingActive ? (
                            <Pressable
                              testID={`remote-use-server-${prof.id}`}
                              disabled={isTestingRemote}
                              onPress={() => handleSelectProfile(prof)}
                              hitSlop={6}
                              style={[styles.outlineSmallBtn, { borderColor: primaryInk, backgroundColor: solidBg }]}
                            >
                              <Text style={[styles.outlineSmallBtnText, { color: solidInk }]}>Use server</Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            onPress={() => handleDeleteProfile(prof.id)}
                            hitSlop={8}
                            style={[styles.outlineSmallBtn, { borderColor: destructiveBorder, backgroundColor: subBg }]}
                          >
                            <Text style={[styles.outlineSmallBtnText, { color: primaryInk }]}>Delete</Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </>
            ) : (
              <View style={[styles.card, { borderColor, backgroundColor: cardBg }]}>
                <Text style={[styles.cardTitle, { color: primaryInk }]}>
                  Host a model
                </Text>
                <Text style={[styles.cardSub, { color: secondaryInk }]}>
                  Serve `/v1/models` and streaming `/v1/chat/completions` over HTTP from the loaded on-device model. Traffic uses plain HTTP.
                </Text>

                <View style={styles.portRow}>
                  <View style={styles.portCol}>
                    <Text style={[styles.cardSub, { color: secondaryInk }]}>Port (1024–65535)</Text>
                    <TextInput
                      testID="local-server-port-input"
                      value={localPort}
                      onChangeText={setLocalPort}
                      editable={!isRunning}
                      keyboardType="number-pad"
                      style={[styles.input, { color: primaryInk, borderColor, backgroundColor: subBg }]}
                    />
                  </View>
                  <View style={styles.lanCol}>
                    <Text style={[styles.cardSub, { color: secondaryInk }]}>Allow local network access</Text>
                    <Text style={[styles.cardHint, { color: secondaryInk }]}>
                      Other devices on your network can connect to this server. Use a trusted network.
                    </Text>
                    <Switch
                      testID="local-server-lan-switch"
                      value={allowLan}
                      disabled={isRunning}
                      onValueChange={setAllowLan}
                      thumbColor={allowLan ? primaryInk : switchThumbOff}
                      trackColor={switchTrackColor}
                    />
                  </View>
                </View>

                <View style={[styles.tokenBox, { borderColor, backgroundColor: subBg }]}>
                  <Text style={[styles.cardSub, { color: secondaryInk }]}>
                    {localTokenInKeystore
                      ? 'Access token (stored in Keystore) · Keep this token private.'
                      : 'Access token · Secure storage unavailable.'}
                  </Text>
                  <Text style={[styles.monoText, { color: primaryInk }]} selectable numberOfLines={1} ellipsizeMode="middle">
                    {localToken || 'Token unavailable'}
                  </Text>
                  <View style={styles.tokenActions}>
                    <Pressable disabled={!localToken} onPress={() => copyText(localToken, 'token')}>
                      <Text style={[styles.tokenActionText, { color: primaryInk }]}>
                        {copiedKey === 'token' ? 'Copied ✓' : 'Copy token'}
                      </Text>
                    </Pressable>
                    <Pressable onPress={handleRotateLocalToken}>
                      <Text style={[styles.tokenActionText, { color: secondaryInk }]}>Replace token</Text>
                    </Pressable>
                  </View>
                  <Text style={[styles.cardHint, { color: secondaryInk }]}>
                    Apps using the current token will need the new one. Stop the server above anytime to end access.
                  </Text>
                </View>

                <View style={styles.statusBox}>
                  <Text numberOfLines={2} style={[styles.cardSub, { color: primaryInk }]}>
                    Status: {isRunning ? `Listening at ${localStatus?.url}` : 'Stopped'}
                  </Text>
                  <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.cardSub, { color: secondaryInk }]}>
                    Loaded model: {localStatus?.modelLoaded ? localStatus.modelName : 'Load an on-device model in Models first'}
                  </Text>
                </View>

                {isLocalServerSupported() ? (
                  <Pressable
                    testID="local-server-toggle-btn"
                    disabled={localBusy}
                    onPress={handleToggleLocalServer}
                    style={[
                      isRunning ? styles.outlineActionBtn : styles.primaryBtn,
                      isRunning
                        ? { borderColor: destructiveBorder, backgroundColor: subBg }
                        : { backgroundColor: solidBg },
                    ]}
                  >
                    <Text style={[styles.primaryBtnText, { color: isRunning ? primaryInk : solidInk }]}>
                      {localBusy ? 'Updating…' : isRunning ? 'Stop server' : 'Start server'}
                    </Text>
                  </Pressable>
                ) : (
                  <Text style={[styles.cardSub, { color: secondaryInk }]}>
                    Hosting an HTTP server on this device is supported on Android builds.
                  </Text>
                )}

                <SelectableChip
                  label={copiedKey === 'curl' ? 'Copied cURL ✓' : 'Copy cURL example'}
                  variant="outline"
                  compact
                  onPress={() =>
                    copyText(
                      `curl ${exampleUrl}/chat/completions -H "Authorization: Bearer ${localToken}" -H "Content-Type: application/json" -d '{"model":"litert","stream":true,"messages":[{"role":"user","content":"Hello"}]}'`,
                      'curl',
                    )
                  }
                  style={styles.curlBtn}
                />
              </View>
            )}
      </ScrollView>
    </FrostedModalSheet>
  );
};

const styles = StyleSheet.create({
  sheetContent: { paddingHorizontal: 16 },
  tabWrap: { paddingHorizontal: 16, marginBottom: 10 },
  scroll: { flex: 1 },
  scrollContent: { gap: 12, paddingBottom: 24 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  switchCol: { flex: 1, minWidth: 0, gap: 3 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { fontSize: 12, lineHeight: 17 },
  cardHint: { fontSize: 11, lineHeight: 15 },
  presetsScroll: { flexGrow: 0 },
  presetsScrollContent: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  modelsWrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { borderRadius: 11, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 8, fontSize: 13 },
  errorText: { fontSize: 12, fontWeight: '600' },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  outlineActionBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: { fontSize: 14, fontWeight: '700' },
  modelsWrap: { gap: 6 },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
  },
  profileInfoCol: { flex: 1, minWidth: 0 },
  profileName: { fontSize: 14, fontWeight: '700' },
  outlineSmallBtn: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4, flexShrink: 0 },
  outlineSmallBtnText: { fontSize: 12, fontWeight: '700' },
  portRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' },
  portCol: { flex: 1, minWidth: 130, gap: 4 },
  lanCol: { flex: 1, minWidth: 130, alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 },
  tokenBox: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 4 },
  monoText: { fontSize: 12, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  tokenActions: { flexDirection: 'row', gap: 16, marginTop: 4 },
  tokenActionText: { fontSize: 12, fontWeight: '700' },
  curlBtn: { alignSelf: 'flex-start' },
  statusBox: { gap: 2 },
});

export default memo(ApiServerModal);
