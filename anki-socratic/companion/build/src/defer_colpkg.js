// Only the hosted HTML defers the SQLite client and its engines.
// Use a single versioned offline-cache entry, including concurrent opens.
let loading;
function load() {
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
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
