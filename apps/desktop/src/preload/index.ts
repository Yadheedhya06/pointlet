import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('pointlet', {
  send: (name: string, text?: string, key?: string) =>
    ipcRenderer.invoke('pointlet', { name, text, key }),
  ...(location.hash === '#conversation'
    ? { settings: (op: string, input?: unknown) => ipcRenderer.invoke('settings', op, input) }
    : {}),
  listen: (callback: () => void) => ipcRenderer.on('updated', () => callback()),
})
