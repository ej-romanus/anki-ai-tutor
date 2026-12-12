import "./colpkg.js";
import { installSyncAdapters } from "./sync_adapters.js";
import { installAIProviders } from "./ai_providers.js";
import { pairFromLocationHash } from "./bridge_auth.js";
import { installNativeApp } from "./native_app.js";

if (typeof window !== "undefined") {
  installNativeApp();
  if (window.OSRSync) installSyncAdapters();
  if (window.OSR) installAIProviders();
  pairFromLocationHash();
}
