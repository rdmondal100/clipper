import type { InvokeChannel, PushChannel } from "./types";

// SPEC-130 R4: the preload forwards only these names. `satisfies` makes a missing or unknown
// channel a type error, so the lists can't drift from EventPayloadMapping / EventPushMapping
const INVOKE_CHANNELS = {
  "app:get-info": true,
  "dialog:pick-video": true,
  "dialog:pick-folder": true,
  "media:frame": true,
  "project:list": true,
  "project:get": true,
  "project:create": true,
  "project:delete": true,
  "project:move-all": true,
  "project:open-folder": true,
  "clip:reveal": true,
  "clip:open": true,
  "clip:get": true,
  "clip:update": true,
  "clip:reset": true,
  "clip:undo": true,
  "clip:redo": true,
  "clip:rerender": true,
  "clip:export": true,
  "job:list": true,
  "job:start": true,
  "job:cancel": true,
  "job:preflight": true,
  "settings:get": true,
  "settings:update": true,
  "provider:set-key": true,
  "provider:clear-key": true,
  "provider:test": true,
  "hardware:get-profile": true,
  "model:download": true,
  "model:cancel-download": true,
  "model:downloads": true,
  "ollama:detect": true,
  "import:start": true,
  "import:cancel": true,
  "import:current": true,
  "import:update-downloader": true,
} as const satisfies Record<InvokeChannel, true>;

const PUSH_CHANNELS = {
  "job:changed": true,
  "job:progress": true,
  "model:download-changed": true,
  "import:changed": true,
} as const satisfies Record<PushChannel, true>;

function isInvokeChannel(name: string): name is InvokeChannel {
  return Object.hasOwn(INVOKE_CHANNELS, name);
}

function isPushChannel(name: string): name is PushChannel {
  return Object.hasOwn(PUSH_CHANNELS, name);
}

export { INVOKE_CHANNELS, isInvokeChannel, isPushChannel, PUSH_CHANNELS };
