'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nyx', {
  getState: () => ipcRenderer.invoke('nyx:get-state'),
  getLogs: () => ipcRenderer.invoke('nyx:get-logs'),
  getSource: () => ipcRenderer.invoke('nyx:get-source'),
  setSource: (s) => ipcRenderer.invoke('nyx:set-source', s),
  rescan: () => ipcRenderer.invoke('nyx:rescan'),
  processesFocus: (on) => ipcRenderer.invoke('nyx:processes-focus', on),
  relaunchAdmin: () => ipcRenderer.invoke('nyx:relaunch-admin'),
  openTool: (id) => ipcRenderer.invoke('nyx:open-tool', id),
  openLink: (url) => ipcRenderer.invoke('nyx:open-link', url),
  saveReport: (payload) => ipcRenderer.invoke('nyx:save-report', payload),
  perfStart: (opts) => ipcRenderer.invoke('nyx:perf-start', opts),
  perfStop: (cancel) => ipcRenderer.invoke('nyx:perf-stop', cancel),
  perfState: () => ipcRenderer.invoke('nyx:perf-state'),
  perfHistory: () => ipcRenderer.invoke('nyx:perf-history'),
  perfSession: (id) => ipcRenderer.invoke('nyx:perf-session', id),
  perfDelete: (id) => ipcRenderer.invoke('nyx:perf-delete', id),
  testResults: () => ipcRenderer.invoke('nyx:test-results'),
  testStressStart: () => ipcRenderer.invoke('nyx:test-stress-start'),
  testStop: (cancel) => ipcRenderer.invoke('nyx:test-stop', cancel),
  testDiskStart: (id) => ipcRenderer.invoke('nyx:test-disk-start', id),
  testTool: () => ipcRenderer.invoke('nyx:test-tool'),
  testToolDownload: () => ipcRenderer.invoke('nyx:test-tool-download'),
  repairInfo: () => ipcRenderer.invoke('nyx:repair-info'),
  repairPrepare: (id, params) => ipcRenderer.invoke('nyx:repair-prepare', id, params),
  repairRun: (id, params, opts) => ipcRenderer.invoke('nyx:repair-run', id, params, opts),
  repairReboot: () => ipcRenderer.invoke('nyx:repair-reboot'),
  onRepair: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('nyx:repair', h);
    return () => ipcRenderer.removeListener('nyx:repair', h);
  },
  onTest: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('nyx:test', h);
    return () => ipcRenderer.removeListener('nyx:test', h);
  },
  onPerf: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('nyx:perf', h);
    return () => ipcRenderer.removeListener('nyx:perf', h);
  },
  onState: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('nyx:state', h);
    return () => ipcRenderer.removeListener('nyx:state', h);
  },
  onDeep: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('nyx:deep', h);
    return () => ipcRenderer.removeListener('nyx:deep', h);
  },
});
