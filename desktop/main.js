// Validador Etiquetas — programa de escritorio para diseñar e imprimir etiquetas en la Honeywell (ZPL).
// Imprime por USB (cola de impresión de Windows, en modo RAW) o por red (puerto 9100).
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const { execFile } = require('child_process');

const DATOS = () => app.getPath('userData');
const archivo = n => path.join(DATOS(), n);

function ventana() {
  const w = new BrowserWindow({
    width: 1360, height: 860, minWidth: 820, minHeight: 560, title: 'Validador Etiquetas', icon: path.join(__dirname, 'renderer', 'icon.png'), backgroundColor: '#f3f5f9',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  Menu.setApplicationMenu(null);
  w.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  w.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
// Antes el programa se llamaba “Etiquetas TRADER”: se pasan sus ajustes, diseños e historial a la carpeta nueva
function migrar() { try { const nuevo = app.getPath('userData'), viejo = path.join(app.getPath('appData'), 'Etiquetas TRADER');
  if (!fs.existsSync(viejo)) return; fs.mkdirSync(nuevo, { recursive: true });
  for (const f of fs.readdirSync(viejo)) if (/\.json$/i.test(f) && !fs.existsSync(path.join(nuevo, f))) fs.copyFileSync(path.join(viejo, f), path.join(nuevo, f)); } catch (e) { } }
app.whenReady().then(() => { migrar(); ventana(); });
app.on('window-all-closed', () => app.quit());

// ---------- PowerShell (sin módulos nativos) ----------
function ps(script, timeout = 30000) {
  return new Promise((ok, mal) => {
    const tmp = path.join(os.tmpdir(), `etq_${Date.now()}_${Math.random().toString(36).slice(2)}.ps1`);
    fs.writeFileSync(tmp, '\ufeff' + script, 'utf8');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmp], { timeout, windowsHide: true, maxBuffer: 8 << 20 }, (err, out, errOut) => {
      try { fs.unlinkSync(tmp); } catch (e) { }
      if (err) return mal(new Error((errOut || err.message || '').trim().split('\n').slice(-3).join(' ')));
      ok(String(out || '').trim());
    });
  });
}

// Lista de impresoras instaladas en Windows
ipcMain.handle('impresoras', async () => {
  if (process.platform !== 'win32') return [];
  try {
    const out = await ps('Get-Printer | Select-Object Name,PortName,DriverName,PrinterStatus | ConvertTo-Json -Compress');
    const v = out ? JSON.parse(out) : []; return (Array.isArray(v) ? v : [v]).map(p => ({ nombre: p.Name, puerto: p.PortName, driver: p.DriverName, estado: p.PrinterStatus }));
  } catch (e) {
    const out = await ps('Get-CimInstance Win32_Printer | Select-Object Name,PortName,DriverName | ConvertTo-Json -Compress');
    const v = out ? JSON.parse(out) : []; return (Array.isArray(v) ? v : [v]).map(p => ({ nombre: p.Name, puerto: p.PortName, driver: p.DriverName }));
  }
});

// Envío RAW a una impresora de Windows (USB): los comandos ZPL llegan tal cual, sin pasar por el driver
const RAW_CS = `
using System; using System.Runtime.InteropServices;
public class RawPrn {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] public static extern int StartDocPrinter(IntPtr h, int lvl, [In] DOCINFO di);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
  public static string Send(string printer, byte[] data) {
    IntPtr h; if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "No se pudo abrir la impresora (" + Marshal.GetLastWin32Error() + ")";
    try {
      var di = new DOCINFO(); di.pDocName = "Validador Etiquetas"; di.pDataType = "RAW";
      if (StartDocPrinter(h, 1, di) == 0) return "No se pudo iniciar el trabajo (" + Marshal.GetLastWin32Error() + ")";
      StartPagePrinter(h); int w; bool ok = WritePrinter(h, data, data.Length, out w); EndPagePrinter(h); EndDocPrinter(h);
      return ok && w == data.Length ? "OK" : "Se enviaron " + w + " de " + data.Length + " bytes";
    } finally { ClosePrinter(h); }
  }
}`;
ipcMain.handle('imprimirUsb', async (e, { impresora, datos }) => {
  if (process.platform !== 'win32') throw new Error('La impresión por USB solo funciona en Windows');
  const tmp = path.join(os.tmpdir(), `etq_${Date.now()}.zpl`);
  fs.writeFileSync(tmp, Buffer.from(datos, 'latin1'));
  const nom = String(impresora).replace(/'/g, "''");
  try {
    const r = await ps(`Add-Type -TypeDefinition @'\n${RAW_CS}\n'@\n$b=[System.IO.File]::ReadAllBytes('${tmp.replace(/'/g, "''")}')\n[RawPrn]::Send('${nom}', $b)`, 120000);
    if (!/OK\s*$/.test(r)) throw new Error(r || 'sin respuesta');
    return 'OK';
  } finally { try { fs.unlinkSync(tmp); } catch (e) { } }
});

// Envío por red (puerto 9100); con consulta=true espera la respuesta (estado ~HS)
ipcMain.handle('imprimirRed', (e, { ip, puerto, datos, consulta }) => new Promise((ok, mal) => {
  const s = net.createConnection({ host: ip, port: +puerto || 9100 });
  let resp = Buffer.alloc(0), fin = false;
  const terminar = (err, v) => { if (fin) return; fin = true; try { s.destroy(); } catch (x) { } err ? mal(err) : ok(v); };
  s.setTimeout(consulta ? 4000 : 8000, () => terminar(consulta ? null : new Error('La impresora no responde'), resp.toString('latin1')));
  s.on('connect', () => s.write(Buffer.from(datos, 'latin1'), () => { if (!consulta) { s.end(); terminar(null, 'OK'); } }));
  s.on('data', d => { resp = Buffer.concat([resp, d]); if ((resp.toString('latin1').match(/\x03/g) || []).length >= 3) terminar(null, resp.toString('latin1')); });
  s.on('error', err => terminar(new Error('No conecta con ' + ip + ': ' + err.message)));
}));

// Imprimir con el driver de Windows (como imagen) — respaldo si el modo RAW no sirve
ipcMain.handle('imprimirDriver', async (e, { impresora, paginas, anchoMm, altoMm }) => {
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  const html = `<!doctype html><html><head><style>@page{size:${anchoMm}mm ${altoMm}mm;margin:0}html,body{margin:0}img{display:block;width:${anchoMm}mm;height:${altoMm}mm;page-break-after:always;image-rendering:pixelated}</style></head><body>${paginas.map(p => `<img src="${p}">`).join('')}</body></html>`;
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  return new Promise((ok, mal) => w.webContents.print({ silent: true, deviceName: impresora, printBackground: true, margins: { marginType: 'none' }, pageSize: { width: Math.round(anchoMm * 1000), height: Math.round(altoMm * 1000) } }, (bien, err) => { w.destroy(); bien ? ok('OK') : mal(new Error(err || 'falló')); }));
});

// Guardar las etiquetas como PDF (cada fila es una página del tamaño de la tira)
ipcMain.handle('guardarPdf', async (e, { paginas, anchoMm, altoMm, nombre }) => {
  const r = await dialog.showSaveDialog({ defaultPath: nombre, filters: [{ name: 'PDF', extensions: ['pdf'] }] }); if (r.canceled) return false;
  const w = new BrowserWindow({ show: false });
  const html = `<!doctype html><html><head><style>@page{size:${anchoMm}mm ${altoMm}mm;margin:0}html,body{margin:0}img{display:block;width:${anchoMm}mm;height:${altoMm}mm;page-break-after:always;image-rendering:pixelated}</style></head><body>${paginas.map(p => `<img src="${p}">`).join('')}</body></html>`;
  const tmp = path.join(os.tmpdir(), `etq_${Date.now()}.html`); fs.writeFileSync(tmp, html); await w.loadFile(tmp);
  const pdf = await w.webContents.printToPDF({ pageSize: { width: anchoMm / 25.4, height: altoMm / 25.4 }, margins: { marginType: 'none' }, printBackground: true });
  w.destroy(); try { fs.unlinkSync(tmp); } catch (x) { } fs.writeFileSync(r.filePath, pdf); shell.openPath(r.filePath); return true;
});
// Guardar y leer datos del programa (diseños, ajustes) en la carpeta del usuario
ipcMain.handle('leer', (e, nombre) => { try { return JSON.parse(fs.readFileSync(archivo(nombre + '.json'), 'utf8')); } catch (x) { return null; } });
ipcMain.handle('guardar', (e, nombre, valor) => { fs.mkdirSync(DATOS(), { recursive: true }); fs.writeFileSync(archivo(nombre + '.json'), JSON.stringify(valor, null, 1)); return true; });
ipcMain.handle('exportar', async (e, { nombre, texto }) => {
  const r = await dialog.showSaveDialog({ defaultPath: nombre, filters: [{ name: 'Diseño de etiqueta', extensions: ['json'] }] });
  if (r.canceled) return false; fs.writeFileSync(r.filePath, texto); return true;
});
ipcMain.handle('version', () => app.getVersion());
ipcMain.handle('equipo', () => os.hostname());
ipcMain.handle('abrir', (e, url) => shell.openExternal(url));
