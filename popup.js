'use strict';

const STORAGE_KEY = 'colonistResourceState';

const playersEl = document.getElementById('players');
const statusEl = document.getElementById('status');
const resetBtn = document.getElementById('reset-btn');

function render(state) {
  const names = Object.keys(state?.players || {});

  if (names.length === 0) {
    playersEl.innerHTML = ColonistUI.renderPlayersHtml(state);
    statusEl.textContent = 'No game detected';
    statusEl.classList.remove('live');
    return;
  }

  statusEl.textContent = state.lastUpdated
    ? `Updated ${ColonistUI.formatTime(state.lastUpdated)}`
    : 'Tracking';
  statusEl.classList.add('live');

  playersEl.innerHTML = ColonistUI.renderPlayersHtml(state);
}

function loadAndRender() {
  if (!chrome.storage?.local) {
    statusEl.textContent = 'Storage unavailable — reload extension';
    return;
  }

  chrome.storage.local.get(STORAGE_KEY, (result) => {
    render(result[STORAGE_KEY]);
  });
}

function saveEmptyState() {
  const empty = {
    players: {},
    youPlayerName: null,
    lastUpdated: Date.now(),
    url: '',
  };

  if (chrome.storage?.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: empty });
    return;
  }

  chrome.runtime.sendMessage({ type: 'resetState' }, () => {
    void chrome.runtime.lastError;
  });
}

resetBtn.addEventListener('click', () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (tab?.url?.includes('colonist.io')) {
      chrome.tabs.sendMessage(tab.id, { type: 'reset' }, () => {
        void chrome.runtime.lastError;
      });
    }
  });
  saveEmptyState();
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes[STORAGE_KEY]) {
    render(changes[STORAGE_KEY].newValue);
  }
});

loadAndRender();
