const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rockStudio', {
  getDeviceInfo: () => ipcRenderer.invoke('get-device-info'),
  saveRecording: (bytes) => ipcRenderer.invoke('save-recording', { bytes, extension: 'webm' }),
  listRecordings: () => ipcRenderer.invoke('list-recordings'),
  openRecording: (filePath) => ipcRenderer.invoke('open-recording', filePath),
  deleteRecording: (filePath) => ipcRenderer.invoke('delete-recording', filePath),
  setRecordingState: (state) => ipcRenderer.send('recording-state', state),
  onShortcut: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('shortcut', listener);
    return () => ipcRenderer.removeListener('shortcut', listener);
  }
});