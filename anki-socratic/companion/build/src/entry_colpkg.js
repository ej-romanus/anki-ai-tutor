import "./colpkg.js";
import { installSyncAdapters } from "./sync_adapters.js";
import { installAIProviders } from "./ai_providers.js";

if (typeof window !== "undefined") {
  if (window.OSRSync) installSyncAdapters();
  if (window.OSR) installAIProviders();
}
