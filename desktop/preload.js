const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('escritorio', {
  impresoras: () => ipcRenderer.invoke('impresoras'),
  imprimirUsb: (impresora, datos) => ipcRenderer.invoke('imprimirUsb', { impresora, datos }),
  imprimirRed: (ip, puerto, datos, consulta) => ipcRenderer.invoke('imprimirRed', { ip, puerto, datos, consulta }),
  imprimirDriver: (impresora, paginas, anchoMm, altoMm) => ipcRenderer.invoke('imprimirDriver', { impresora, paginas, anchoMm, altoMm }),
  guardarPdf: (paginas, anchoMm, altoMm, nombre) => ipcRenderer.invoke('guardarPdf', { paginas, anchoMm, altoMm, nombre }),
  leer: n => ipcRenderer.invoke('leer', n),
  guardar: (n, v) => ipcRenderer.invoke('guardar', n, v),
  exportar: (nombre, texto) => ipcRenderer.invoke('exportar', { nombre, texto }),
  version: () => ipcRenderer.invoke('version'),
  equipo: () => ipcRenderer.invoke('equipo'),
  actualizacion: () => ipcRenderer.invoke('actualizacion'),
  buscarActualizacion: () => ipcRenderer.invoke('buscarActualizacion'),
  instalarActualizacion: () => ipcRenderer.invoke('instalarActualizacion'),
  onActualizacion: f => ipcRenderer.on('actualizacion', (e, a) => f(a)),
  abrir: url => ipcRenderer.invoke('abrir', url)
});
