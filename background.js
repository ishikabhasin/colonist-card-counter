'use strict';

const STORAGE_KEY = 'colonistResourceState';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'persistState') {
    chrome.storage.local.set({ [STORAGE_KEY]: message.state }, () => {
      sendResponse({ ok: !chrome.runtime.lastError });
    });
    return true;
  }

  if (message?.type === 'resetState') {
    const empty = {
      players: {},
      youPlayerName: null,
      lastUpdated: Date.now(),
      url: '',
    };
    chrome.storage.local.set({ [STORAGE_KEY]: empty }, () => {
      sendResponse({ ok: !chrome.runtime.lastError });
    });
    return true;
  }

  return false;
});
