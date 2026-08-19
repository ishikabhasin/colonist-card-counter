'use strict';

const STORAGE_KEY = 'colonistResourceState';
const RESOURCES = ColonistResolver.RESOURCES;

const RESOURCE_ALIASES = {
  grain: 'wheat',
  wool: 'sheep',
  lumber: 'tree',
  wood: 'tree',
  brick: 'brick',
  ore: 'ore',
  sheep: 'sheep',
  wheat: 'wheat',
  tree: 'tree',
};

const BUILD_COSTS = {
  road: { tree: 1, brick: 1 },
  settlement: { tree: 1, brick: 1, sheep: 1, wheat: 1 },
  city: { wheat: 2, ore: 3 },
  devCard: { sheep: 1, wheat: 1, ore: 1 },
};

const RESOURCE_IMG_SELECTOR =
  'img[alt="grain"], img[alt="wool"], img[alt="lumber"], img[alt="brick"], img[alt="ore"],' +
  'img[alt="Grain"], img[alt="Wool"], img[alt="Lumber"], img[alt="Brick"], img[alt="Ore"]';

const gameState = {
  players: {},
  chatsProcessed: -1,
  youPlayerName: null,
  pendingUnknownSteals: [],
  victimLossesSinceSteal: {},
};

function emptyResources() {
  return {
    tree: 0,
    brick: 0,
    sheep: 0,
    wheat: 0,
    ore: 0,
    unknownIn: 0,
    unknownOut: 0,
    devCards: 0,
  };
}

function normalizePlayerResources(player) {
  if (!player) return emptyResources();
  if (player.unknownIn === undefined && player.unknown !== undefined) {
    if (player.unknown > 0) player.unknownIn = player.unknown;
    if (player.unknown < 0) player.unknownOut = -player.unknown;
    delete player.unknown;
  }
  player.unknownIn = Math.max(0, player.unknownIn || 0);
  player.unknownOut = Math.max(0, player.unknownOut || 0);
  player.devCards = player.devCards || 0;
  return player;
}

function ensurePlayer(name) {
  if (!name) return null;
  if (!gameState.players[name]) {
    gameState.players[name] = emptyResources();
  }
  return normalizePlayerResources(gameState.players[name]);
}

function applyGain(playerName, gains) {
  ensurePlayer(playerName);
  ColonistResolver.applyRevealedGain(gameState, playerName, gains);
}

function applyLoss(playerName, losses) {
  if (!playerName) return;
  ensurePlayer(playerName);
  ColonistResolver.applyRevealedLoss(gameState, playerName, losses);
}

function applySpend(playerName, cost) {
  ensurePlayer(playerName);
  ColonistResolver.applySpendWithResolution(gameState, playerName, cost);
}

function applyKnownSteal(thief, victim, type, count = 1) {
  ensurePlayer(thief);
  ensurePlayer(victim);
  ColonistResolver.applyKnownSteal(gameState, thief, victim, type, count);
}

function applyUnknownSteal(thief, victim) {
  ensurePlayer(thief);
  ensurePlayer(victim);
  gameState.players[thief].unknownIn += 1;
  gameState.players[victim].unknownOut += 1;
  ColonistResolver.registerUnknownSteal(gameState, thief, victim);
}

function buyDevCard(playerName) {
  const player = ensurePlayer(playerName);
  if (!player) return;
  applySpend(playerName, BUILD_COSTS.devCard);
  player.devCards += 1;
}

function playDevCard(playerName) {
  const player = ensurePlayer(playerName);
  if (!player) return;
  player.devCards = Math.max(0, player.devCards - 1);
}

function afterStateChange() {
  clampAllResourceCounts();
  applyHandCountResolution();
  persistState();
}

function clampAllResourceCounts() {
  for (const name of Object.keys(gameState.players)) {
    ColonistResolver.clampResourceCounts(gameState.players[name]);
  }
}

function getPublicState() {
  for (const name of Object.keys(gameState.players)) {
    normalizePlayerResources(gameState.players[name]);
  }
  ColonistResolver.normalizeStealRecords(gameState);
  return {
    players: gameState.players,
    youPlayerName: gameState.youPlayerName,
    pendingUnknownSteals: gameState.pendingUnknownSteals.filter((s) => !s.consumed),
    lastUpdated: Date.now(),
    url: window.location.href,
  };
}

function saveStateToExtension(state) {
  if (typeof chrome === 'undefined') return;

  if (chrome.storage?.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: state });
    return;
  }

  if (chrome.runtime?.sendMessage) {
    chrome.runtime.sendMessage({ type: 'persistState', state }, () => {
      void chrome.runtime.lastError;
    });
  }
}

function persistState() {
  const state = getPublicState();
  ColonistOverlay.update(state);
  saveStateToExtension(state);
}

function applyHandCountResolution() {
  const names = Object.keys(gameState.players);
  if (names.length === 0) return;
  const counts = ColonistResolver.getPlayerCardCounts(names);
  if (Object.keys(counts).length > 0) {
    ColonistResolver.pruneByHandCounts(gameState, counts);
  }
}

function findChatContainer() {
  const firstRow = document.querySelector('[data-index]');
  return firstRow ? firstRow.parentElement : null;
}

function getMessageText(element) {
  return (element.textContent || '').replace(/\s+/g, ' ').trim();
}

function getAllPlayerNamesForMatching() {
  const names = [...Object.keys(gameState.players)];
  if (gameState.youPlayerName) names.push(gameState.youPlayerName);
  const header = getCurrentPlayerFromHeader();
  if (header) names.push(header);
  return [...new Set(names.filter(Boolean))];
}

function mergePlayerAlias(from, to) {
  if (!from || !to || from === to || !gameState.players[from]) return;

  if (!gameState.players[to]) {
    gameState.players[to] = gameState.players[from];
  } else {
    const src = gameState.players[from];
    const dst = gameState.players[to];
    for (const key of Object.keys(emptyResources())) {
      dst[key] = (dst[key] || 0) + (src[key] || 0);
    }
    normalizePlayerResources(dst);
  }

  delete gameState.players[from];

  gameState.pendingUnknownSteals.forEach((steal) => {
    if (steal.thief === from) steal.thief = to;
    if (steal.victim === from) steal.victim = to;
  });
}

function resolvePlayerName(candidate) {
  const trimmed = (candidate || '').trim();
  if (!trimmed) return null;

  const names = getAllPlayerNamesForMatching();
  if (names.includes(trimmed)) return trimmed;

  const longer = names
    .filter((n) => n.startsWith(trimmed) && n.length > trimmed.length)
    .sort((a, b) => b.length - a.length)[0];
  if (longer) {
    mergePlayerAlias(trimmed, longer);
    return longer;
  }

  const shorter = names
    .filter((n) => trimmed.startsWith(n) && trimmed.length > n.length)
    .sort((a, b) => b.length - a.length)[0];
  if (shorter) {
    mergePlayerAlias(shorter, trimmed);
    return trimmed;
  }

  return trimmed;
}

function getPlayerName(element) {
  const rawText = getMessageText(element);
  const names = getAllPlayerNamesForMatching().sort((a, b) => b.length - a.length);

  for (const name of names) {
    if (rawText.startsWith(name)) return resolvePlayerName(name);
  }

  const actionMatch = rawText.match(
    /^(.+?)\s+(gave|built|bought|rolled|stole|discarded|received|used|want(?:s)?|has|left|won|took)/i
  );
  if (actionMatch) return resolvePlayerName(actionMatch[1]);

  const spans = element.querySelectorAll(
    'span[style*="font-weight:600"], span[style*="font-weight: 600"]'
  );

  let combined = '';
  for (let i = 0; i < spans.length; i++) {
    const part = (spans[i].textContent || '').trim();
    if (!part) continue;

    const trial = combined ? combined + part : part;
    if (!rawText.startsWith(trial)) break;

    combined = trial;
    const rest = rawText.slice(trial.length).trim();
    if (/^(gave|built|bought|rolled|stole|discarded|received|used|want|has)/i.test(rest)) {
      break;
    }
  }

  if (combined) return resolvePlayerName(combined);

  const span = spans[0];
  return span ? resolvePlayerName(span.textContent || '') : null;
}

function getNameAfterFrom(element) {
  const rawText = getMessageText(element);
  const fromMatch = rawText.match(/\bfrom\s+(.+)$/i);
  if (!fromMatch) return null;
  return resolvePlayerName(fromMatch[1].trim());
}

function getCurrentPlayerFromHeader() {
  const header = document.getElementsByClassName('web-header-username')[0];
  return header ? (header.textContent || '').trim() : null;
}

function resourceFromAlt(alt) {
  if (!alt) return null;
  return RESOURCE_ALIASES[alt.toLowerCase()] || null;
}

function getResourceType(element) {
  const img = element.querySelector(RESOURCE_IMG_SELECTOR);
  if (img) return resourceFromAlt(img.getAttribute('alt'));

  const text = (element.textContent || '').replace(/\s+/g, ' ');
  const match = text.match(/stole \d+\s+(\w+)/i);
  if (match) return RESOURCE_ALIASES[match[1].toLowerCase()] || null;

  const words = parseResourceWords(text);
  const found = RESOURCES.find((r) => words[r] > 0);
  return found || null;
}

function getResourcesFromImages(element, stopAt) {
  const resources = { tree: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  const text = element.textContent || '';
  const stopIndex = stopAt ? text.indexOf(stopAt) : -1;
  const images = element.querySelectorAll(RESOURCE_IMG_SELECTOR);

  images.forEach((img) => {
    const alt = img.getAttribute('alt');
    const type = resourceFromAlt(alt);
    if (!type) return;
    if (stopIndex >= 0) {
      const imgText = img.textContent || '';
      const imgIndex = text.indexOf(imgText);
      if (imgIndex > stopIndex) return;
    }
    resources[type] += 1;
  });

  return resources;
}

function parseTextResources(text) {
  const resources = { tree: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  const pattern = /(\d+)\s*(wood|lumber|brick|sheep|wool|grain|wheat|ore)/gi;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const count = parseInt(match[1], 10);
    const type = RESOURCE_ALIASES[match[2].toLowerCase()];
    if (type && count > 0) {
      resources[type] += count;
    }
  }
  return resources;
}

/** Count resource words like "Wool Wool Wool" without numeric prefixes. */
function parseResourceWords(text) {
  const resources = { tree: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  const words = (text || '').match(/\b(wood|lumber|brick|sheep|wool|grain|wheat|ore)\b/gi);
  if (!words) return resources;
  for (const word of words) {
    const type = RESOURCE_ALIASES[word.toLowerCase()];
    if (type) resources[type] += 1;
  }
  return resources;
}

function countResourcesInHtml(html) {
  const counts = { tree: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  const container = document.createElement('div');
  container.innerHTML = html;

  container.querySelectorAll('img').forEach((img) => {
    const type = resourceFromAlt(img.getAttribute('alt'));
    if (type) counts[type] += 1;
  });

  const text = container.textContent || '';
  const fromNumbers = parseTextResources(text);
  const fromWords = parseResourceWords(text);
  for (const r of RESOURCES) {
    counts[r] += fromNumbers[r] + fromWords[r];
  }

  return counts;
}

function getStealVictim(element) {
  const fromName = getNameAfterFrom(element);
  if (fromName) return fromName;

  const spans = element.querySelectorAll(
    'span[style*="font-weight:600"], span[style*="font-weight: 600"]'
  );
  return spans.length > 1 ? resolvePlayerName(spans[spans.length - 1].textContent || '') : null;
}

function parseTradeResources(element) {
  const elementHTML = element.innerHTML;
  const gaveEndIndex = elementHTML.indexOf(' and got ');
  const fromIndex = elementHTML.indexOf(' from ');
  if (gaveEndIndex === -1 || fromIndex === -1) return null;

  const gaveHtml = elementHTML.substring(0, gaveEndIndex);
  const gotHtml = elementHTML.substring(gaveEndIndex + ' and got '.length, fromIndex);
  const gave = countResourcesInHtml(gaveHtml);
  const got = countResourcesInHtml(gotHtml);

  const hasResources =
    RESOURCES.some((r) => gave[r] > 0) || RESOURCES.some((r) => got[r] > 0);
  if (!hasResources) return null;

  return { gave, got };
}

function getTradePartner(element) {
  const fromName = getNameAfterFrom(element);
  if (fromName) return fromName;

  const spans = element.querySelectorAll(
    'span[style*="font-weight:600"], span[style*="font-weight: 600"]'
  );
  return spans.length > 1
    ? resolvePlayerName(spans[spans.length - 1].textContent || '')
    : null;
}

function parseBankTrade(element) {
  const elementHTML = element.innerHTML;
  const tookIndex = elementHTML.indexOf(' and took ');
  if (tookIndex === -1) return null;

  const gaveHtml = elementHTML.substring(0, tookIndex);
  const tookHtml = elementHTML.substring(tookIndex + ' and took '.length);
  const gave = countResourcesInHtml(gaveHtml);
  const took = countResourcesInHtml(tookHtml);

  const changes = {};
  for (const r of RESOURCES) {
    const delta = took[r] - gave[r];
    if (delta !== 0) changes[r] = delta;
  }

  return Object.keys(changes).length > 0 ? changes : null;
}

function applyMonopolySteal(playerName, resourceType, totalStolen) {
  if (!playerName || !resourceType || totalStolen <= 0) return;
  ensurePlayer(playerName);

  for (const name of Object.keys(gameState.players)) {
    if (name === playerName) continue;
    const opponent = gameState.players[name];
    const held = opponent[resourceType] || 0;
    if (held > 0) {
      applyLoss(name, { [resourceType]: held });
    }
  }

  applyGain(playerName, { [resourceType]: totalStolen });
}

function isDuplicate(element) {
  const attr = element.getAttribute('data-index');
  if (!attr) return true;
  const index = parseInt(attr, 10);
  if (index <= gameState.chatsProcessed) return true;
  gameState.chatsProcessed = index;
  return false;
}

function matchesBuild(element, imgAlts) {
  return imgAlts.some((alt) => element.querySelector(`img[alt="${alt}"]`));
}

/** Trade offers and counter-offers — resources shown but no exchange happened. */
function isTradeOffer(rawText) {
  return (
    /want(?:s)? to give/i.test(rawText) ||
    rawText.includes('proposed counter offer')
  );
}

/** Completed player-to-player trade: past tense "gave … got … from". */
function isCompletedPlayerTrade(rawText) {
  if (isTradeOffer(rawText)) return false;
  if (rawText.includes('gave bank')) return false;
  return /\bgave\b/i.test(rawText) && /\bgot\b/i.test(rawText) && /\bfrom\b/i.test(rawText);
}

function processMessage(element) {
  const rawText = (element.textContent || '').replace(/\s+/g, ' ').trim();
  if (!rawText) return;

  let playerName = getPlayerName(element);

  if (rawText.includes('You stole') && rawText.includes('from')) {
    playerName = gameState.youPlayerName || playerName;
  }

  if (isDuplicate(element)) return;

  if (isTradeOffer(rawText)) return;

  if (rawText.includes('received starting resources')) {
    if (playerName) applyGain(playerName, getResourcesFromImages(element));
    afterStateChange();
    return;
  }

  if (rawText.includes('stole') && rawText.includes('from you')) {
    const stolen = getResourceType(element);
    if (stolen && playerName && gameState.youPlayerName) {
      applyKnownSteal(playerName, gameState.youPlayerName, stolen);
    }
    afterStateChange();
    return;
  }

  if (rawText.includes('took from bank')) {
    if (playerName) applyGain(playerName, getResourcesFromImages(element));
    afterStateChange();
    return;
  }

  if (isCompletedPlayerTrade(rawText)) {
    const partner = getTradePartner(element);
    const trade = parseTradeResources(element);
    if (trade && playerName && partner) {
      ensurePlayer(partner);
      for (const r of RESOURCES) {
        if (trade.gave[r] > 0) {
          applyLoss(playerName, { [r]: trade.gave[r] });
          applyGain(partner, { [r]: trade.gave[r] });
        }
        if (trade.got[r] > 0) {
          applyGain(playerName, { [r]: trade.got[r] });
          applyLoss(partner, { [r]: trade.got[r] });
        }
      }
    }
    afterStateChange();
    return;
  }

  if (/received/i.test(rawText) || /\bgot\b/i.test(rawText)) {
    const fromImages = getResourcesFromImages(element);
    const fromText = parseTextResources(rawText);
    const combined = { tree: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
    for (const r of RESOURCES) {
      combined[r] = fromImages[r] + fromText[r];
    }
    if (Object.values(combined).some((n) => n > 0) && playerName) {
      applyGain(playerName, combined);
    }
    afterStateChange();
    return;
  }

  if (rawText.includes('stole') && /stole \d+/.test(rawText)) {
    const resource = getResourceType(element);
    const match = rawText.match(/stole (\d+)/);
    const count = match ? parseInt(match[1], 10) : 0;
    if (resource && count > 0 && playerName) {
      applyMonopolySteal(playerName, resource, count);
    }
    afterStateChange();
    return;
  }

  if (rawText.includes('stole') && rawText.includes('from')) {
    const victim = getStealVictim(element);
    const stolen = getResourceType(element);
    if (playerName && victim) {
      if (stolen) {
        applyKnownSteal(playerName, victim, stolen);
      } else {
        applyUnknownSteal(playerName, victim);
      }
    }
    afterStateChange();
    return;
  }

  if (rawText.includes('gave bank') && rawText.includes('took')) {
    const changes = parseBankTrade(element);
    if (changes && playerName) {
      const gains = {};
      const losses = {};
      for (const r of RESOURCES) {
        const delta = changes[r] || 0;
        if (delta > 0) gains[r] = delta;
        if (delta < 0) losses[r] = -delta;
      }
      if (Object.keys(losses).length) applyLoss(playerName, losses);
      if (Object.keys(gains).length) applyGain(playerName, gains);
    }
    afterStateChange();
    return;
  }

  if (rawText.includes('discarded')) {
    if (playerName) applyLoss(playerName, getResourcesFromImages(element));
    afterStateChange();
    return;
  }

  if (
    (rawText.includes('built a') || rawText.includes('bought a')) &&
    matchesBuild(element, ['road', 'Road'])
  ) {
    if (playerName) applySpend(playerName, BUILD_COSTS.road);
    afterStateChange();
    return;
  }

  if (
    rawText.includes('built a') &&
    matchesBuild(element, ['settlement', 'Settlement'])
  ) {
    if (playerName) applySpend(playerName, BUILD_COSTS.settlement);
    afterStateChange();
    return;
  }

  if (
    rawText.includes('built a') &&
    matchesBuild(element, ['city', 'City'])
  ) {
    if (playerName) applySpend(playerName, BUILD_COSTS.city);
    afterStateChange();
    return;
  }

  if (
    rawText.includes('bought') &&
    matchesBuild(element, [
      'development card',
      'Development card',
      'Development Card',
    ])
  ) {
    if (playerName) buyDevCard(playerName);
    afterStateChange();
    return;
  }

  if (rawText.includes('used') && rawText.includes('Knight')) {
    if (playerName) playDevCard(playerName);
    afterStateChange();
    return;
  }

  if (rawText.includes('used') && rawText.includes('Road Building')) {
    if (playerName) playDevCard(playerName);
    afterStateChange();
    return;
  }

  if (rawText.includes('used') && rawText.includes('Year of Plenty')) {
    if (playerName) playDevCard(playerName);
    afterStateChange();
    return;
  }

  if (rawText.includes('used') && rawText.includes('Monopoly')) {
    if (playerName) playDevCard(playerName);
    afterStateChange();
    return;
  }

  if (rawText.includes('used') && rawText.includes('Victory Point')) {
    if (playerName) playDevCard(playerName);
    afterStateChange();
    return;
  }
}

class MessageOrderBuffer {
  constructor(processRow) {
    this.processRow = processRow;
    this.pending = new Map();
    this.lastProcessed = -1;
  }

  capture(element) {
    const attr = element.getAttribute('data-index');
    if (!attr) return;
    const index = parseInt(attr, 10);
    if (isNaN(index) || index <= this.lastProcessed || this.pending.has(index)) {
      return;
    }
    this.pending.set(index, element.cloneNode(true));
  }

  drain() {
    while (this.pending.has(this.lastProcessed + 1)) {
      const el = this.pending.get(this.lastProcessed + 1);
      this.pending.delete(this.lastProcessed + 1);
      this.lastProcessed++;
      this.processRow(el);
    }
  }

  flush() {
    const indices = Array.from(this.pending.keys()).sort((a, b) => a - b);
    for (const index of indices) {
      const el = this.pending.get(index);
      this.pending.delete(index);
      this.lastProcessed = Math.max(this.lastProcessed, index);
      this.processRow(el);
    }
  }

  hasPending() {
    return this.pending.size > 0;
  }
}

const messageBuffer = new MessageOrderBuffer(processMessage);

function captureRow(element) {
  messageBuffer.capture(element);
}

function captureRenderedMessages(container) {
  container.querySelectorAll('[data-index]').forEach((row) => captureRow(row));
  messageBuffer.drain();
}

async function loadChatHistory(chatContainer) {
  const scrollEl = chatContainer.parentElement;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  if (!scrollEl || scrollEl.scrollHeight <= scrollEl.clientHeight + 5) {
    captureRenderedMessages(chatContainer);
    messageBuffer.flush();
    return;
  }

  for (let sweep = 1; sweep <= 3; sweep++) {
    scrollEl.scrollTop = 0;
    await sleep(120);

    let guard = 0;
    while (guard++ < 1000) {
      captureRenderedMessages(chatContainer);
      const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
      if (scrollEl.scrollTop >= maxScroll - 2) break;
      const step = Math.max(50, Math.floor(scrollEl.clientHeight * 0.5));
      scrollEl.scrollTop = Math.min(scrollEl.scrollTop + step, maxScroll);
      await sleep(90);
    }

    captureRenderedMessages(chatContainer);
    if (!messageBuffer.hasPending()) return;
  }

  messageBuffer.flush();
}

let blockedFlushTimer = null;

function scheduleBlockedFlush() {
  if (!messageBuffer.hasPending()) {
    if (blockedFlushTimer !== null) {
      clearTimeout(blockedFlushTimer);
      blockedFlushTimer = null;
    }
    return;
  }
  if (blockedFlushTimer !== null) return;
  blockedFlushTimer = window.setTimeout(() => {
    blockedFlushTimer = null;
    messageBuffer.drain();
    if (messageBuffer.hasPending()) {
      messageBuffer.flush();
    }
    afterStateChange();
  }, 3000);
}

function onChatMutation(mutations) {
  let sawRows = false;
  for (const mutation of mutations) {
    mutation.addedNodes.forEach((node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        captureRow(node);
        sawRows = true;
      }
    });
  }
  if (sawRows) {
    messageBuffer.drain();
    scheduleBlockedFlush();
    requestAnimationFrame(() => afterStateChange());
  }
}

function resetTracker() {
  gameState.players = {};
  gameState.chatsProcessed = -1;
  gameState.pendingUnknownSteals = [];
  gameState.victimLossesSinceSteal = {};
  messageBuffer.pending.clear();
  messageBuffer.lastProcessed = -1;
  afterStateChange();
}

window.__colonistTrackerReset = resetTracker;

function tryFindChat() {
  const container = findChatContainer();
  if (!container) return false;

  clearInterval(pollInterval);
  gameState.youPlayerName = getCurrentPlayerFromHeader();

  ColonistOverlay.show();
  ColonistOverlay.setLoading(true);

  loadChatHistory(container)
    .then(() => {
      applyHandCountResolution();
    })
    .finally(() => {
      ColonistOverlay.setLoading(false);
      afterStateChange();
      const observer = new MutationObserver(onChatMutation);
      observer.observe(container, { childList: true });
      console.log('[Colonist Resource Tracker] Overlay active, watching chat.');
    });

  return true;
}

const pollInterval = setInterval(() => {
  tryFindChat();
}, 2000);

tryFindChat();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'reset') {
    resetTracker();
    sendResponse({ ok: true });
  }
  return true;
});
