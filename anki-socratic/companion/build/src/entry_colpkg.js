import "./colpkg.js";
import { unzipSync, strFromU8, gunzipSync } from "fflate";
let pdfReader;
// The single file carries PDF.js gzip-packed in inert blocks; the hosted
// build lists its own content-hashed files in window.OSR_ASSETS instead.
async function pdfModule(name) {
  const file = window.OSR_ASSETS && window.OSR_ASSETS[name];
  let js;
  if (file) {
    const res = await fetch(new URL(file, location.href));
    if (!res.ok) throw Error("Could not load the PDF reader. Open Neurogenesis online once, then try again.");
    js = await res.arrayBuffer();
  } else {
    const data = atob(document.getElementById("osr-" + name).textContent.trim());
    js = gunzipSync(Uint8Array.from(data, ch => ch.charCodeAt(0)));
  }
  return URL.createObjectURL(new Blob([js], { type:"text/javascript" }));
}
window.OSRPdfText = async file => {
  if (!pdfReader) {
    const url = await pdfModule("pdf");
    try {
      pdfReader = await import(url);
      pdfReader.GlobalWorkerOptions.workerSrc = await pdfModule("pdf.worker");
    } finally { URL.revokeObjectURL(url); }
  }
  const task = pdfReader.getDocument({data:new Uint8Array(await file.arrayBuffer()), isEvalSupported:false, useWorkerFetch:false});
  task.onPassword = () => task.destroy();
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let i=1; i<=pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map(x=>x.str).join(" ").trim();
      if (text) pages.push("Page " + i + " · " + text);
      page.cleanup();
    }
    if (!pages.length) throw Error("This PDF needs OCR. Import an image or paste the text.");
    return pages.join("\n");
  } finally { await task.destroy(); }
};
window.OSRDocText = bytes => {
  const files = unzipSync(bytes, { filter: f => f.name === "word/document.xml" && f.originalSize < 12000000 });
  if (!files["word/document.xml"]) throw Error("Choose a text-based DOCX under 12 MB.");
  const doc = new DOMParser().parseFromString(strFromU8(files["word/document.xml"]), "application/xml");
  return Array.from(doc.getElementsByTagNameNS("*", "p"), p => p.textContent).join("\n");
};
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
