const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("suwasiriDesktop", Object.freeze({
  saveInvoicePdf: (fileName, bytes) => ipcRenderer.invoke("save-invoice-pdf", { fileName, bytes }),
  revealInvoicePdf: (filePath) => ipcRenderer.invoke("reveal-invoice-pdf", filePath)
}));
