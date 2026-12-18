# Third-party components and notices

The root license applies to original project code only. It does not relicense third-party code, native libraries, model weights, voices, logos or external services. Preserve copyright notices, upstream license text and any attribution or source-distribution obligations when redistributing the application.

## Main runtime dependencies

This inventory documents major direct dependencies of the Android and React Native application. Exact JavaScript versions are in `package-lock.json`; Android dependencies are declared in `android/app/build.gradle`. The links are upstream references, not certification that the entire binary dependency graph has been legally cleared.

The locked npm production-dependency graph declares only permissive SPDX licenses and attribution licenses (MIT, BSD, ISC, Apache-2.0, CC0, CC-BY-4.0 and Python-2.0). All 17 direct JavaScript dependencies declare MIT except `react-native-keyevent@0.3.2` (ISC). In the transitive graph, `caniuse-lite@1.0.30001809` declares CC-BY-4.0 and the nested `argparse@2.0.1` declares Python-2.0. These lockfile declarations are metadata, not a substitute for the original license and attribution files or an assessment of which dependencies are actually shipped.

| Component | Version / location | Upstream license or terms |
| --- | --- | --- |
| React, React Native, Hermes | 19.2.3 / 0.87.0 / RN-selected Hermes | [React MIT](https://github.com/facebook/react/blob/main/LICENSE), [React Native MIT](https://github.com/facebook/react-native/blob/main/LICENSE), [Hermes MIT](https://github.com/facebook/hermes/blob/main/LICENSE) |
| LiteRT-LM | 0.20.0 | [Apache-2.0](https://github.com/google-ai-edge/LiteRT-LM/blob/main/LICENSE); inspect the resolved AAR's embedded notices |
| Sherpa-ONNX | vendored 2.0.3 AAR | [Apache-2.0 upstream](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE), [release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.3); static dependencies require separate review |
| ONNX Runtime | 1.24.3 plus Sherpa static dependencies | [MIT](https://github.com/microsoft/onnxruntime/blob/main/LICENSE), [third-party notices](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt) |
| Google ML Kit Text Recognition | 16.0.1 | [ML Kit terms](https://developers.google.com/ml-kit/terms), [data disclosure](https://developers.google.com/ml-kit/android-data-disclosure) |
| Apache POI / Commons Compress | 5.2.5 / 1.26.1 | [POI](https://poi.apache.org/), [Commons Compress](https://commons.apache.org/proper/commons-compress/), [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) |
| PDFBox Android | 2.0.27.0 | [Upstream repository and license](https://github.com/TomRoush/PdfBox-Android) |
| OkHttp / jsoup / Oboe | 4.12.0 / 1.24.1 / 1.10.0 | [OkHttp Apache-2.0](https://github.com/square/okhttp), [jsoup MIT](https://jsoup.org/license), [Oboe Apache-2.0](https://github.com/google/oboe) |
| AndroidX / Kotlin coroutines / desugaring | Gradle-resolved versions | [AndroidX](https://github.com/androidx/androidx), [Kotlin coroutines](https://github.com/Kotlin/kotlinx.coroutines), [desugar library](https://github.com/google/desugar_jdk_libs) |
| Optional companion backend | `backend/requirements.txt` | [FastAPI](https://github.com/fastapi/fastapi), [Uvicorn](https://github.com/encode/uvicorn), [Motor](https://github.com/mongodb/motor), [PyMongo](https://github.com/mongodb/mongo-python-driver), [Pydantic](https://github.com/pydantic/pydantic), [python-dotenv](https://github.com/theskumar/python-dotenv). MongoDB server is a separate deployment dependency. |

Vendored Sherpa-ONNX AAR SHA-256:

```text
7744a3a8f08f017d59c2d8ed8d9b700345561f5abe9f4e06dc6eaef3a0b977b4
```

The AAR has no standalone LICENSE/NOTICE entry in its archive listing. Before distributing the APK, verify its provenance against the upstream release and include the required static-library notices. Don't substitute the upstream project license for bundled third-party terms.

The [previously extracted LiteRT-LM notices](docs/litertlm-upstream-notices.txt) are preserved from the repository's build-inspection archive. Verify them against the exact resolved AAR for each release; the archived text alone does not establish the current dependency's license inventory.

## Models, voices and services

The app downloads or imports models separately; the catalog is not permission to redistribute them. Each model, tokenizer, embedding model and speech pack has its own terms. Check the precise repository revision and original model license, including restrictions on derivative or quantized versions, before adding, mirroring or bundling it. The runtime license does not license weights.

Remote search and model APIs are governed by provider terms and privacy policies. Product names identify compatibility, not endorsement.

## Release checklist

- Review resolved npm, Maven and Python graphs, including native static libraries.
- Collect the exact version's LICENSE, NOTICE and required copyright or source-distribution materials; retain them with binary releases.
- Review bundled artwork/fonts and separately downloaded model licenses. Do not distribute assets with unresolved rights.
- Recheck the vendored AAR checksum and dependency inventory when updating it.

This inventory starts the attribution review; it does not certify every transitive artifact or model license as compatible.
