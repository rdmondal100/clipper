# ADR-0009: Face detection with YuNet on onnxruntime-node, inside the pipeline

Status: Accepted
Date: 2026-11-29

## Context

SPEC-080's draft put face detection in a hidden Electron window running MediaPipe (WASM + WebGL).
That window exists only in the app, so the CLI (SPEC-160), the job worker (SPEC-120, a
`utilityProcess` without WebGL) and the evaluation scripts (SPEC-180) could never reframe for
real. They would test and measure a different product. It also needs `'wasm-unsafe-eval'` in a CSP
and an IPC round trip per batch of frames.

OpenCV's YuNet (`face_detection_yunet_2023mar.onnx`, MIT, 232 KB) runs on `onnxruntime-node`
(MIT). Checked on the build PC on 2026-11-29 (i5-13600K, CPU only): the model loads, its input
is fixed at 1×3×640×640 (BGR, 0–255, NCHW), the twelve outputs (`cls/obj/bbox/kps` × strides
8/16/32) decode to boxes, and both public-domain test portraits are found with score ≈ 0.94 in
about 5 ms per frame.

## Decision

- Detect faces in Node with YuNet on `onnxruntime-node`, CPU execution provider.
- The detector lives in `src/main/media/faces.ts` (no Electron import). The pipeline gets it
  injected as `detectFaces`, like `transcriber` and `ai`. The CLI, the worker and tests build or
  fake it the same way.
- ffmpeg decodes the 480p proxy at the sample rate, letterboxed to 640×640 (scale to fit, pad at
  the right and bottom), as raw `bgr24` on a pipe. No temporary image files.
- The model ships in `resources/face/` (committed, with its licence). It is not a download.

## Consequences

- One native dependency: `onnxruntime-node` goes in `dependencies` (the Vite config keeps those
  external). It ships its own prebuilt Windows binaries, so no rebuild for Electron. Its npm
  install script is not needed on Windows.
- SPEC-170 (M5) has to ship `node_modules/onnxruntime-node` (only `bin/napi-v6/win32/x64`) unpacked
  from the asar. The installer's `files` list currently ships only `out/**`.
- The package is large (about 300 MB unpacked, mostly other platforms' binaries). Only the
  win-x64 part goes into the installer: `onnxruntime.dll` plus the binding is about 32 MB, or 68 MB
  with the DirectML files. SPEC-170 checks whether CPU-only use can leave DirectML out.
- MediaPipe, the face window and its CSP exception are dropped. SPEC-080 changes accordingly.
- A better detector later is a model file plus a decoder change behind the same `detectFaces`.
