// Both HTML builds defer the SQLite client. The single file carries it
// gzip-packed in an inert block; the hosted one fetches js/colpkg.wasm.js
// (a single versioned offline-cache entry), including concurrent opens.
import { gunzipSync, strFromU8 } from "fflate";
let loading;
function load() {
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const packed = document.getElementById("osr-colpkg-engine");
    if (packed) {
      try {
        const data = atob(packed.textContent.trim());
        script.textContent = strFromU8(gunzipSync(Uint8Array.from(data, ch => ch.charCodeAt(0))));
      } catch (e) { reject(new Error("Could not unpack the collection engine.")); return; }
      document.head.appendChild(script);
      return window.OSRColpkg !== stub ? resolve(window.OSRColpkg) : reject(new Error("Invalid collection engine"));
    }
    script.src = new URL("js/colpkg.wasm.js", location.href).href;
    script.onload = () => window.OSRColpkg !== stub ? resolve(window.OSRColpkg) : reject(new Error("Invalid collection engine"));
    script.onerror = () => reject(new Error("Open a collection file online once to enable offline imports."));
    document.head.appendChild(script);
  }).catch(error => { loading = null; throw error; });
  return loading;
}
const stub = {};
for (const key of ["open", "syncFile", "save", "importPackage"]) stub[key] = (...args) => load().then(api => api[key](...args));
window.OSRColpkg = stub;
