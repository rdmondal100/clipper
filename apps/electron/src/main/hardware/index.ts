// SPEC-155 R8, R9: detect GPU (app.getGPUInfo + nvidia-smi), RAM, CPU threads and the working H.264
// encoder, then recommend the Lite / Balanced / Power profile. profile.ts is pure and tested.

export { hardwareProfile } from "./detect";
export { recommendProfile } from "./profile";
