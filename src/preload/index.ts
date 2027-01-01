import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/api'
import type { Progress } from '../shared/types'

const api: Api = {
  read: () => ipcRenderer.invoke('read'),
  update: (op) => ipcRenderer.invoke('update', op),
  search: (q) => ipcRenderer.invoke('search', q),
  trending: () => ipcRenderer.invoke('trending'),
  episodes: (url) => ipcRenderer.invoke('episodes', url),
  cancelSearch: () => ipcRenderer.invoke('cancelSearch'),
  prepare: (url) => ipcRenderer.invoke('prepare', url),
  start: (run, url) => ipcRenderer.invoke('start', run, url),
  cancel: () => ipcRenderer.invoke('cancel'),
  videoMetrics: () => ipcRenderer.invoke('videoMetrics'),
  playerSnapshot: () => ipcRenderer.invoke('playerSnapshot'),
  playerAction: (action) => ipcRenderer.invoke('playerAction', action),
  setFullscreen: (fullscreen) => ipcRenderer.invoke('setFullscreen', fullscreen),
  onProgress(handler) {
    const listener = (_: Electron.IpcRendererEvent, update: Progress) => handler(update)
    ipcRenderer.on('progress', listener)
    return () => ipcRenderer.removeListener('progress', listener)
  },
  onFullscreen(handler) {
    const listener = (_: Electron.IpcRendererEvent, fullscreen: boolean) => handler(fullscreen)
    ipcRenderer.on('fullscreen', listener)
    return () => ipcRenderer.removeListener('fullscreen', listener)
  }
}
contextBridge.exposeInMainWorld('videoFlex', api)
