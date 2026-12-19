import LLMService from './llmService';
import {
  AVAILABLE_MODELS,
  clearExternalPath,
  addCustomModel,
  hydrateDownloadState,
  removeCustomModel,
  setDownloaded,
  setExternalPath,
  syncModelStatus,
  type ModelState,
} from '../store/slices/llmSlice';
import {
  loadCustomModels,
  loadExternalModelPaths,
  removeCustomModelStorage,
  removeExternalModelPath,
  saveCustomModel,
  saveExternalModelPath,
} from './modelStorageService';
import {
  applyReportToModelInfo,
  scanLocalModelFile,
} from './compatibilityScanner';
import { findMatchingCatalogModel } from '../utils/modelMatching';

export interface ModelStatusSnapshot {
  [modelId: string]: ModelState | undefined;
}

export interface ReconcileDownloadsOptions {
  dispatch: (action: any) => unknown;
  isCancelled: () => boolean;
  onCompletedDownloaded?: (modelId: string, localPath: string) => void;
}

/**
 * Hydrates active or recently completed native background downloads into Redux state.
 */
export async function reconcileNativeDownloadStates({
  dispatch,
  isCancelled,
  onCompletedDownloaded,
}: ReconcileDownloadsOptions): Promise<void> {
  if (typeof LLMService.getDownloadStates !== 'function') return;
  const states = await LLMService.getDownloadStates();
  if (isCancelled()) return;

  for (const record of states) {
    if (isCancelled()) return;
    if (record.status === 'completed') {
      const check = await LLMService.checkModelStatus(record.fileName);
      if (!isCancelled() && check.isDownloaded) {
        if (onCompletedDownloaded) {
          onCompletedDownloaded(record.modelId, check.localPath);
        } else {
          dispatch(
            setDownloaded({
              modelId: record.modelId,
              localPath: check.localPath,
            }),
          );
        }
      }
    } else {
      dispatch(
        hydrateDownloadState({
          modelId: record.modelId,
          status: record.status,
          progress: record.progress,
          bytesDownloaded: record.bytesDownloaded,
          totalBytes: record.totalBytes,
          speedBytesPerSec: record.speedBytesPerSec,
          etaSeconds: record.etaSeconds,
          errorMessage: record.errorMessage,
        }),
      );
    }
  }
}

export interface ReconcileOnDiskModelsOptions {
  dispatch: (action: any) => unknown;
  isCancelled: () => boolean;
  modelStatusesRef?: { current: ModelStatusSnapshot };
  preserveActiveStates?: boolean;
  checkConcurrentExternalPath?: boolean;
}

export interface ReconcileOnDiskModelsResult {
  anyDownloadedInScan: boolean;
  resolvedEmbedPath: string;
}

async function resolveCatalogModelCheck(fileName: string, url: string) {
  let check = await LLMService.checkModelStatus(fileName);
  if (!check.isDownloaded) {
    const urlBasename = url.split('/').pop()?.split('?')[0];
    if (urlBasename && urlBasename !== fileName) {
      const urlCheck = await LLMService.checkModelStatus(urlBasename);
      if (urlCheck.isDownloaded) {
        check = urlCheck;
      }
    }
  }
  return check;
}

/**
 * Reconciles custom models, external SAF paths, and catalog files on disk with Redux state.
 * Shared between `HomePage` startup scan and `ModelSelectorModal` sheet sync.
 */
export async function reconcileOnDiskModels({
  dispatch,
  isCancelled,
  modelStatusesRef,
  preserveActiveStates = false,
  checkConcurrentExternalPath = false,
}: ReconcileOnDiskModelsOptions): Promise<ReconcileOnDiskModelsResult> {
  const syncDownloaded = (modelId: string, localPath: string, isExternal?: boolean) => {
    if (preserveActiveStates && modelStatusesRef) {
      const cur = modelStatusesRef.current[modelId];
      if (cur?.status === 'loading' || cur?.status === 'downloading') {
        if (isExternal && localPath && cur.externalPath !== localPath) {
          dispatch(setExternalPath({ modelId, externalPath: localPath }));
        }
        return;
      }
      if (
        !cur ||
        (cur.status !== 'downloaded' && cur.status !== 'loaded') ||
        cur.localPath !== localPath
      ) {
        dispatch(syncModelStatus({ modelId, isDownloaded: true, localPath }));
      }
      if (isExternal && cur?.externalPath !== localPath) {
        dispatch(setExternalPath({ modelId, externalPath: localPath }));
      }
      return;
    }

    dispatch(syncModelStatus({ modelId, isDownloaded: true, localPath }));
    if (isExternal) {
      dispatch(setExternalPath({ modelId, externalPath: localPath }));
    }
  };

  const syncNotDownloaded = (modelId: string, localPath: string) => {
    if (preserveActiveStates && modelStatusesRef) {
      const cur = modelStatusesRef.current[modelId];
      if (
        cur &&
        (cur.status === 'downloading' ||
          cur.status === 'paused' ||
          cur.status === 'loading' ||
          (cur.status === 'not_downloaded' && cur.localPath === localPath))
      ) {
        return;
      }
    }
    dispatch(syncModelStatus({ modelId, isDownloaded: false, localPath }));
  };

  const persistedCustomModels = await loadCustomModels();
  if (isCancelled()) return { anyDownloadedInScan: false, resolvedEmbedPath: '' };
  const externalPaths = await loadExternalModelPaths();
  if (isCancelled()) return { anyDownloadedInScan: false, resolvedEmbedPath: '' };

  for (const cm of persistedCustomModels) {
    if (isCancelled()) return { anyDownloadedInScan: false, resolvedEmbedPath: '' };
    const matchedCatalog = findMatchingCatalogModel(cm.fileName) || findMatchingCatalogModel(cm.name);
    if (matchedCatalog) {
      const extPath = externalPaths[cm.id];
      let resolvedPath = extPath;
      if (!resolvedPath) {
        const checkInternal = await LLMService.checkModelStatus(cm.fileName);
        if (checkInternal.isDownloaded) {
          resolvedPath = checkInternal.localPath;
        }
      }

      if (resolvedPath) {
        const exists = await LLMService.checkFileExists(resolvedPath);
        if (exists && !isCancelled()) {
          syncDownloaded(matchedCatalog.id, resolvedPath, true);
          await saveExternalModelPath(matchedCatalog.id, resolvedPath);
          externalPaths[matchedCatalog.id] = resolvedPath;
        }
      }
      if (!isCancelled()) {
        await removeCustomModelStorage(cm.id);
        await removeExternalModelPath(cm.id);
        dispatch(removeCustomModel(cm.id));
      }
    } else if (!isCancelled()) {
      dispatch(addCustomModel(cm));
    }
  }

  let resolvedEmbedPath = '';
  let anyDownloadedInScan = false;

  for (const model of AVAILABLE_MODELS) {
    if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
    const externalPath = externalPaths[model.id];
    if (externalPath) {
      const exists = await LLMService.checkFileExists(externalPath);
      if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
      if (exists) {
        anyDownloadedInScan = true;
        if (model.isEmbedding && !resolvedEmbedPath) resolvedEmbedPath = externalPath;
        syncDownloaded(model.id, externalPath, true);
      } else {
        await removeExternalModelPath(model.id);
        if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
        dispatch(clearExternalPath(model.id));
        const check = await resolveCatalogModelCheck(model.fileName, model.url);
        if (!isCancelled()) {
          if (check.isDownloaded) {
            anyDownloadedInScan = true;
            if (model.isEmbedding && check.localPath && !resolvedEmbedPath) {
              resolvedEmbedPath = check.localPath;
            }
            syncDownloaded(model.id, check.localPath);
          } else {
            syncNotDownloaded(model.id, check.localPath);
          }
        }
      }
    } else {
      const check = await resolveCatalogModelCheck(model.fileName, model.url);
      if (!isCancelled()) {
        if (check.isDownloaded) {
          anyDownloadedInScan = true;
          if (model.isEmbedding && check.localPath && !resolvedEmbedPath) {
            resolvedEmbedPath = check.localPath;
          }
          syncDownloaded(model.id, check.localPath);
        } else {
          if (checkConcurrentExternalPath && modelStatusesRef) {
            const cur = modelStatusesRef.current[model.id];
            const concurrentExternalPath =
              cur?.externalPath ||
              (cur?.status === 'downloaded' && cur.localPath && cur.localPath !== check.localPath
                ? cur.localPath
                : '');
            if (concurrentExternalPath) {
              const concurrentExists = await LLMService.checkFileExists(concurrentExternalPath);
              if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
              if (concurrentExists) {
                anyDownloadedInScan = true;
                continue;
              }
            }
          }
          syncNotDownloaded(model.id, check.localPath);
        }
      }
    }
  }

  if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
  const remainingCustomModels = await loadCustomModels();
  for (const cm of remainingCustomModels) {
    if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
    const externalPath = externalPaths[cm.id];
    let resolvedCheck: { isDownloaded: boolean; localPath: string } | null = null;
    let foundExternal = false;

    if (externalPath) {
      const exists = await LLMService.checkFileExists(externalPath);
      if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
      if (exists) {
        foundExternal = true;
        anyDownloadedInScan = true;
        if (cm.isEmbedding && !resolvedEmbedPath) resolvedEmbedPath = externalPath;
        syncDownloaded(cm.id, externalPath, true);
      } else {
        await removeExternalModelPath(cm.id);
        if (isCancelled()) return { anyDownloadedInScan, resolvedEmbedPath };
        resolvedCheck = await LLMService.checkModelStatus(cm.fileName);
      }
    } else {
      resolvedCheck = await LLMService.checkModelStatus(cm.fileName);
    }

    if (!foundExternal && resolvedCheck && !isCancelled()) {
      if (resolvedCheck.isDownloaded) {
        anyDownloadedInScan = true;
        if (cm.isEmbedding && resolvedCheck.localPath && !resolvedEmbedPath) {
          resolvedEmbedPath = resolvedCheck.localPath;
        }
        syncDownloaded(cm.id, resolvedCheck.localPath);
        if (resolvedCheck.localPath && !isCancelled()) {
          scanLocalModelFile(resolvedCheck.localPath, { fileName: cm.fileName })
            .then((report) => {
              if (!report || isCancelled()) return;
              const enriched = applyReportToModelInfo(cm, report);
              if (
                enriched.supportsVision !== cm.supportsVision ||
                enriched.supportsAudio !== cm.supportsAudio ||
                enriched.supportsThinking !== cm.supportsThinking ||
                enriched.supportsFunctionCalling !== cm.supportsFunctionCalling ||
                enriched.maxContextLength !== cm.maxContextLength ||
                enriched.quantization !== cm.quantization ||
                enriched.supportedBackends.join(',') !== cm.supportedBackends.join(',')
              ) {
                dispatch(addCustomModel(enriched));
                saveCustomModel(enriched).catch(() => {});
              }
            })
            .catch(() => {});
        }
      } else {
        const cur = modelStatusesRef?.current[cm.id];
        const isBusy =
          preserveActiveStates &&
          (cur?.status === 'loading' || cur?.status === 'downloading' || cur?.status === 'paused');
        if (!isBusy) {
          await removeCustomModelStorage(cm.id);
          dispatch(removeCustomModel(cm.id));
        }
      }
    }
  }

  return { anyDownloadedInScan, resolvedEmbedPath };
}
