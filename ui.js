'use strict';

const ColonistUI = (() => {
  const RESOURCES = [
    { key: 'tree', label: 'Wood', icon: 'W', class: 'crt-icon-tree' },
    { key: 'brick', label: 'Brick', icon: 'B', class: 'crt-icon-brick' },
    { key: 'sheep', label: 'Sheep', icon: 'S', class: 'crt-icon-sheep' },
    { key: 'wheat', label: 'Grain', icon: 'G', class: 'crt-icon-wheat' },
    { key: 'ore', label: 'Ore', icon: 'O', class: 'crt-icon-ore' },
    { key: 'unknownIn', label: 'Unk In', icon: '+', class: 'crt-icon-unknown-in' },
    { key: 'unknownOut', label: 'Unk Out', icon: '−', class: 'crt-icon-unknown-out' },
  ];

  const KNOWN_RESOURCE_KEYS = ['tree', 'brick', 'sheep', 'wheat', 'ore'];
  const PROB_KEYS = ['tree', 'brick', 'sheep', 'wheat', 'ore'];
  const PROB_LABELS = ColonistResolver.RESOURCE_LABELS;
  const PROB_ICONS = {
    tree: 'W',
    brick: 'B',
    sheep: 'S',
    wheat: 'G',
    ore: 'O',
  };
  const PROB_CLASSES = {
    tree: 'crt-icon-tree',
    brick: 'crt-icon-brick',
    sheep: 'crt-icon-sheep',
    wheat: 'crt-icon-wheat',
    ore: 'crt-icon-ore',
  };

  function countKnown(resources) {
    return KNOWN_RESOURCE_KEYS.reduce((sum, key) => sum + (resources[key] || 0), 0);
  }

  function countClass(value) {
    if (value > 0) return 'crt-positive';
    return '';
  }

  function renderProbBar(probs) {
    const segments = PROB_KEYS.map((key) => {
      const pct = Math.round((probs[key] || 0) * 100);
      if (pct <= 0) return '';
      return `<span class="crt-prob-seg ${PROB_CLASSES[key]}" style="width:${pct}%" title="${PROB_LABELS[key]} ${pct}%"></span>`;
    }).join('');

    const labels = PROB_KEYS.map((key) => {
      const pct = Math.round((probs[key] || 0) * 100);
      if (pct <= 0) return '';
      return `<span class="crt-prob-tag ${PROB_CLASSES[key]}">${PROB_ICONS[key]} ${pct}%</span>`;
    }).join('');

    return `
      <div class="crt-prob-bar">${segments}</div>
      <div class="crt-prob-tags">${labels}</div>
    `;
  }

  function renderUnkInProbabilities(playerName, pendingSteals) {
    const steals = (pendingSteals || []).filter((s) => s.thief === playerName);
    if (steals.length === 0) return '';

    const rows = steals
      .map((steal, i) => {
        const maxPct = Math.max(...PROB_KEYS.map((k) => (steal.probs[k] || 0) * 100));
        const certain = maxPct >= 99.9 || steal.identifiedType;
        return `
          <div class="crt-steal-prob${certain ? ' crt-steal-certain' : ''}">
            <div class="crt-steal-prob-header">
              <span class="crt-steal-label">Card ${i + 1} · from ${steal.victim}</span>
              ${certain ? '<span class="crt-certain-badge">✓</span>' : ''}
            </div>
            ${renderProbBar(steal.probs)}
          </div>
        `;
      })
      .join('');

    return `<div class="crt-unk-probs">${rows}</div>`;
  }

  function renderPlayerCard(name, resources, youPlayerName, pendingSteals) {
    const isYou = name === youPlayerName;
    const knownTotal = countKnown(resources);
    const devCards = resources.devCards || 0;
    const unkInProbs = renderUnkInProbabilities(name, pendingSteals);

    const cells = RESOURCES.map((r) => {
      const count = resources[r.key] || 0;
      const extra =
        r.key === 'unknownIn' && unkInProbs ? `<div class="crt-cell-extra">${unkInProbs}</div>` : '';
      return `
        <div class="crt-resource-cell${r.key === 'unknownIn' && unkInProbs ? ' crt-resource-cell-wide' : ''}">
          <div class="crt-resource-icon ${r.class}">${r.icon}</div>
          <div class="crt-resource-cell-body">
            <div class="crt-resource-label">${r.label}</div>
            <div class="crt-resource-count ${countClass(count)}">${count}</div>
            ${extra}
          </div>
        </div>
      `;
    }).join('');

    const devSection =
      devCards !== 0
        ? `
          <div class="crt-dev-section">
            <span class="crt-dev-label">Dev cards in hand</span>
            <span class="crt-dev-count">${devCards}</span>
          </div>
        `
        : '';

    return `
      <div class="crt-player-card${isYou ? ' crt-you' : ''}">
        <div class="crt-player-header">
          <span class="crt-player-name">${name}</span>
          ${isYou ? '<span class="crt-you-badge">YOU</span>' : ''}
          <span class="crt-total-cards">${knownTotal} res · ${devCards} dev</span>
        </div>
        <div class="crt-resource-grid">${cells}</div>
        ${devSection}
      </div>
    `;
  }

  function renderPlayersHtml(state) {
    const players = state?.players || {};
    const youPlayerName = state?.youPlayerName;
    const pendingSteals = state?.pendingUnknownSteals || [];
    const names = Object.keys(players);

    if (names.length === 0) {
      return `
        <div class="crt-empty">
          Play a few turns — resource counts appear as chat messages are parsed.
        </div>
      `;
    }

    return names
      .map((name) => renderPlayerCard(name, players[name], youPlayerName, pendingSteals))
      .join('');
  }

  function formatTime(timestamp) {
    if (!timestamp) return '';
    return new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  return { RESOURCES, renderPlayersHtml, formatTime, countKnown };
})();
