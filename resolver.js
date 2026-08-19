'use strict';

/**
 * Unknown-card tracking with per-steal probability distributions.
 *
 * unknownIn  — count of hidden cards gained (robber steals received)
 * unknownOut — count of hidden cards lost (robber steals taken)
 *
 * Each pending steal stores P(resource) based on the victim's known hand
 * at steal time. Probabilities update as victim/thief reveal actions until
 * a steal hits 100% and resolves into a known resource type.
 */
const ColonistResolver = (() => {
  const RESOURCES = ['tree', 'brick', 'sheep', 'wheat', 'ore'];
  let stealIdCounter = 0;

  function uniformProbs() {
    const p = 1 / RESOURCES.length;
    return Object.fromEntries(RESOURCES.map((r) => [r, p]));
  }

  function copyProbs(probs) {
    return Object.fromEntries(RESOURCES.map((r) => [r, probs[r] || 0]));
  }

  function renormalize(probs) {
    const sum = RESOURCES.reduce((s, r) => s + (probs[r] || 0), 0);
    if (sum <= 0) {
      Object.assign(probs, uniformProbs());
      return;
    }
    for (const r of RESOURCES) {
      probs[r] = (probs[r] || 0) / sum;
    }
  }

  function probsFromVictimHand(victimPlayer) {
    const probs = {};
    let total = 0;
    for (const r of RESOURCES) {
      const n = Math.max(0, victimPlayer[r] || 0);
      probs[r] = n;
      total += n;
    }
    if (total <= 0) return uniformProbs();
    for (const r of RESOURCES) probs[r] /= total;
    return probs;
  }

  function snapshotVictimHand(victimPlayer) {
    return Object.fromEntries(RESOURCES.map((r) => [r, Math.max(0, victimPlayer[r] || 0)]));
  }

  function ensureVictimLossTracker(gameState, victim) {
    if (!gameState.victimLossesSinceSteal[victim]) {
      gameState.victimLossesSinceSteal[victim] = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
    }
    return gameState.victimLossesSinceSteal[victim];
  }

  function getUnresolvedSteals(gameState, filter) {
    return gameState.pendingUnknownSteals.filter((s) => !s.resolved && filter(s));
  }

  function registerUnknownSteal(gameState, thief, victim) {
    const victimPlayer = gameState.players[victim];
    const snapshot = snapshotVictimHand(victimPlayer);
    const probs = probsFromVictimHand(victimPlayer);

    gameState.pendingUnknownSteals.push({
      id: `steal_${++stealIdCounter}_${Date.now()}`,
      thief,
      victim,
      probs,
      victimSnapshot: snapshot,
      resolved: false,
      resolvedType: null,
    });
  }

  function clearResolvedSteals(gameState, thief, victim, count) {
    let remaining = count;
    gameState.pendingUnknownSteals = gameState.pendingUnknownSteals.filter((steal) => {
      if (remaining > 0 && !steal.resolved && steal.thief === thief && steal.victim === victim) {
        remaining--;
        return false;
      }
      return true;
    });
  }

  function clampResourceCounts(player) {
    for (const type of RESOURCES) {
      if (player[type] < 0) player[type] = 0;
    }
    if (player.unknownIn < 0) player.unknownIn = 0;
    if (player.unknownOut < 0) player.unknownOut = 0;
  }

  function autoResolveIfCertain(gameState, steal) {
    if (steal.resolved) return;
    const maxP = Math.max(...RESOURCES.map((r) => steal.probs[r] || 0));
    if (maxP >= 0.9999) {
      const type = RESOURCES.find((r) => (steal.probs[r] || 0) >= maxP - 0.0001);
      if (type) resolveStealFully(gameState, steal, type);
    }
  }

  function resolveStealFully(gameState, steal, type) {
    if (steal.resolved) return;

    const thief = gameState.players[steal.thief];
    const victim = gameState.players[steal.victim];
    if (!thief || !victim) return;

    steal.resolved = true;
    steal.resolvedType = type;
    for (const r of RESOURCES) steal.probs[r] = r === type ? 1 : 0;

    if (thief.unknownIn > 0) thief.unknownIn -= 1;
    if (victim.unknownOut > 0) victim.unknownOut -= 1;
    thief[type] = (thief[type] || 0) + 1;

    clampResourceCounts(thief);
    clampResourceCounts(victim);
  }

  function resolveStealsByType(gameState, thief, type, count) {
    let remaining = count;
    const steals = getUnresolvedSteals(gameState, (s) => s.thief === thief).sort(
      (a, b) => (b.probs[type] || 0) - (a.probs[type] || 0)
    );

    for (const steal of steals) {
      if (remaining <= 0) break;
      resolveStealFully(gameState, steal, type);
      remaining -= 1;
    }
  }

  function resolvePairedSteals(gameState, victim, type, count) {
    let remaining = count;
    const steals = getUnresolvedSteals(gameState, (s) => s.victim === victim).sort(
      (a, b) => (b.probs[type] || 0) - (a.probs[type] || 0)
    );

    for (const steal of steals) {
      if (remaining <= 0) break;
      const thief = gameState.players[steal.thief];
      const victimPlayer = gameState.players[victim];
      if (!thief || !victimPlayer || thief.unknownIn <= 0 || victimPlayer.unknownOut <= 0) {
        continue;
      }
      resolveStealFully(gameState, steal, type);
      remaining -= 1;
    }
  }

  function updateStealProbsOnVictimLoss(gameState, victim, losses) {
    const victimLosses = ensureVictimLossTracker(gameState, victim);

    for (const type of RESOURCES) {
      const amount = losses[type] || 0;
      if (amount <= 0) continue;
      victimLosses[type] = (victimLosses[type] || 0) + amount;
    }

    for (const steal of getUnresolvedSteals(gameState, (s) => s.victim === victim)) {
      for (const r of RESOURCES) {
        const had = steal.victimSnapshot[r] || 0;
        const lost = victimLosses[r] || 0;
        if (had > 0 && lost >= had) {
          steal.probs[r] = 0;
        }
      }
      renormalize(steal.probs);
      autoResolveIfCertain(gameState, steal);
    }
  }

  function applySpendWithResolution(gameState, playerName, cost) {
    const player = gameState.players[playerName];
    if (!player) return;

    for (const type of RESOURCES) {
      let need = cost[type] || 0;
      if (need <= 0) continue;

      const fromKnown = Math.min(Math.max(player[type], 0), need);
      player[type] -= fromKnown;
      need -= fromKnown;

      if (need > 0 && player.unknownIn > 0) {
        const fromUnknown = Math.min(player.unknownIn, need);
        resolveStealsByType(gameState, playerName, type, fromUnknown);
        need -= fromUnknown;
      }

      if (need > 0) {
        const extra = Math.min(need, Math.max(0, player[type]));
        player[type] -= extra;
      }
    }
    clampResourceCounts(player);
  }

  function applyRevealedLoss(gameState, playerName, losses) {
    const player = gameState.players[playerName];
    if (!player) return;

    for (const type of RESOURCES) {
      let amount = losses[type] || 0;
      if (amount <= 0) continue;

      if (player.unknownOut > 0) {
        const fromUnknown = Math.min(amount, player.unknownOut);
        amount -= fromUnknown;

        if (fromUnknown > 0) {
          resolvePairedSteals(gameState, playerName, type, fromUnknown);
        }
      }

      const fromKnown = Math.min(amount, Math.max(0, player[type]));
      player[type] -= fromKnown;
      amount -= fromKnown;

      if (amount > 0 && player.unknownIn > 0) {
        const fromHidden = Math.min(amount, player.unknownIn);
        resolveStealsByType(gameState, playerName, type, fromHidden);
        amount -= fromHidden;
      }
    }

    updateStealProbsOnVictimLoss(gameState, playerName, losses);
    clampResourceCounts(player);
  }

  function applyRevealedGain(gameState, playerName, gains) {
    const player = gameState.players[playerName];
    if (!player) return;

    for (const type of RESOURCES) {
      let amount = gains[type] || 0;
      if (amount <= 0) continue;

      if (player.unknownIn > 0) {
        const fromUnknown = Math.min(player.unknownIn, amount);
        resolveStealsByType(gameState, playerName, type, fromUnknown);
        amount -= fromUnknown;
      }

      if (amount > 0) {
        player[type] += amount;
      }
    }
    clampResourceCounts(player);
  }

  function applyKnownSteal(gameState, thief, victim, type, count = 1) {
    const t = gameState.players[thief];
    const v = gameState.players[victim];
    if (!t || !v) return;

    const loss = Math.min(count, Math.max(0, v[type]));
    t[type] += count;
    v[type] -= loss;
    clampResourceCounts(t);
    clampResourceCounts(v);

    clearResolvedSteals(gameState, thief, victim, count);
  }

  function pruneByHandCounts(gameState, handCounts) {
    for (const [name, liveTotal] of Object.entries(handCounts)) {
      const player = gameState.players[name];
      if (!player || liveTotal < 0) continue;

      const knownSum = RESOURCES.reduce((s, r) => s + player[r], 0);
      const trackedTotal = knownSum + (player.unknownIn || 0);

      if (trackedTotal > liveTotal && player.unknownIn > 0) {
        player.unknownIn = Math.max(0, player.unknownIn - (trackedTotal - liveTotal));
      }

      if (trackedTotal < liveTotal) {
        player.unknownIn = (player.unknownIn || 0) + (liveTotal - trackedTotal);
      }
    }
  }

  function getPlayerCardCounts(playerNames) {
    const counts = {};
    const container = document.querySelector('[data-player-information-container]');
    if (!container) return counts;

    container.querySelectorAll('[data-player-color]').forEach((block) => {
      const text = block.textContent || '';
      const name = playerNames
        .filter((n) => text.includes(n))
        .sort((a, b) => b.length - a.length)[0];
      if (!name) return;

      const cardEl = block.querySelector('[data-resource-card]');
      const count = parseInt((cardEl?.textContent || '').trim(), 10);
      if (!Number.isNaN(count)) {
        counts[name] = count;
      }
    });

    return counts;
  }

  function getStealsForPlayer(gameState, playerName) {
    return gameState.pendingUnknownSteals.filter(
      (s) => !s.resolved && (s.thief === playerName || s.victim === playerName)
    );
  }

  function getThiefUnkInSteals(gameState, thief) {
    return getUnresolvedSteals(gameState, (s) => s.thief === thief);
  }

  function normalizeStealRecords(gameState) {
    if (!gameState.victimLossesSinceSteal) {
      gameState.victimLossesSinceSteal = {};
    }
    for (const steal of gameState.pendingUnknownSteals) {
      if (!steal.id) steal.id = `steal_legacy_${++stealIdCounter}`;
      if (!steal.probs) {
        steal.probs = steal.resolvedType
          ? Object.fromEntries(RESOURCES.map((r) => [r, r === steal.resolvedType ? 1 : 0]))
          : uniformProbs();
      }
      if (!steal.victimSnapshot) {
        steal.victimSnapshot = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
      }
      renormalize(steal.probs);
    }
  }

  return {
    RESOURCES,
    RESOURCE_LABELS: {
      tree: 'Wood',
      brick: 'Brick',
      sheep: 'Sheep',
      wheat: 'Grain',
      ore: 'Ore',
    },
    registerUnknownSteal,
    applySpendWithResolution,
    applyRevealedLoss,
    applyRevealedGain,
    applyKnownSteal,
    pruneByHandCounts,
    getPlayerCardCounts,
    clampResourceCounts,
    getStealsForPlayer,
    getThiefUnkInSteals,
    normalizeStealRecords,
  };
})();
