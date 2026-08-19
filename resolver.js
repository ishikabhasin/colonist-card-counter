'use strict';

/**
 * Unknown-card tracking:
 *   unknownIn  — hidden cards gained from robber steals (thief)
 *   unknownOut — hidden cards lost to robber steals (victim)
 *
 * Robbery: thief unknownIn +1, victim unknownOut +1.
 * Build spend (thief): each missing requisite resource consumes one unkIn.
 * Build spend (victim): deduces stolen card type → resolves victim unkOut.
 * Identification links thief↔victim on the same steal record (one thief / one victim).
 */
const ColonistResolver = (() => {
  const RESOURCES = ['tree', 'brick', 'sheep', 'wheat', 'ore'];
  let stealIdCounter = 0;

  function uniformProbs() {
    const p = 1 / RESOURCES.length;
    return Object.fromEntries(RESOURCES.map((r) => [r, p]));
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

  function snapshotHand(player) {
    return Object.fromEntries(RESOURCES.map((r) => [r, Math.max(0, player[r] || 0)]));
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

  function ensureVictimLossTracker(gameState, victim) {
    if (!gameState.victimLossesSinceSteal[victim]) {
      gameState.victimLossesSinceSteal[victim] = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
    }
    return gameState.victimLossesSinceSteal[victim];
  }

  function activeSteals(gameState, filter) {
    return gameState.pendingUnknownSteals.filter((s) => !s.consumed && filter(s));
  }

  function registerUnknownSteal(gameState, thief, victim) {
    const victimPlayer = gameState.players[victim];
    gameState.pendingUnknownSteals.push({
      id: `steal_${++stealIdCounter}_${Date.now()}`,
      thief,
      victim,
      probs: probsFromVictimHand(victimPlayer),
      victimSnapshot: snapshotHand(victimPlayer),
      consumed: false,
      identifiedType: null,
    });
  }

  function clearResolvedSteals(gameState, thief, victim, count) {
    let remaining = count;
    gameState.pendingUnknownSteals = gameState.pendingUnknownSteals.filter((steal) => {
      if (remaining > 0 && steal.thief === thief && steal.victim === victim) {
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

  function setStealProbs(steal, type) {
    steal.identifiedType = type;
    for (const r of RESOURCES) {
      steal.probs[r] = r === type ? 1 : 0;
    }
  }

  /**
   * Identify what type was stolen on this steal record.
   * Reduces victim unknownOut once; thief unkIn stays until consumed in a build.
   */
  function identifyStealByType(gameState, steal, type) {
    if (steal.identifiedType) return false;

    setStealProbs(steal, type);
    const victim = gameState.players[steal.victim];
    if (victim && victim.unknownOut > 0) {
      victim.unknownOut -= 1;
    }
    clampResourceCounts(victim);
    return true;
  }

  function stealTypeFeasibleForSpend(knownBefore, cost, stolenType) {
    for (const r of RESOURCES) {
      const effective = (knownBefore[r] || 0) - (stolenType === r ? 1 : 0);
      if (effective < (cost[r] || 0)) return false;
    }
    return true;
  }

  /**
   * Victim builds/buys while unkOut > 0: eliminate stolen types that would make
   * the build impossible, then identify if only one type remains.
   *
   * Example: unkOut=1, known W1 G2 O3, builds city (2G+3O) → stolen must be Wood.
   */
  function constrainStealsByVictimSpend(gameState, victimName, knownBefore, cost) {
    const player = gameState.players[victimName];
    if (!player || player.unknownOut <= 0) return;

    const steals = activeSteals(
      gameState,
      (s) => s.victim === victimName && !s.identifiedType
    );

    for (const steal of steals) {
      for (const T of RESOURCES) {
        if (!stealTypeFeasibleForSpend(knownBefore, cost, T)) {
          steal.probs[T] = 0;
        }
      }
      renormalize(steal.probs);

      const possible = RESOURCES.filter((r) => (steal.probs[r] || 0) > 0.0001);
      if (possible.length === 1) {
        identifyStealByType(gameState, steal, possible[0]);
      }
    }
  }

  /** Victim revealed losing a hidden stolen card of type T (discard/trade). */
  function identifyVictimSteals(gameState, victim, type, count) {
    const victimPlayer = gameState.players[victim];
    if (!victimPlayer) return;

    let remaining = count;
    const steals = activeSteals(gameState, (s) => s.victim === victim).sort(
      (a, b) => (b.probs[type] || 0) - (a.probs[type] || 0)
    );

    for (const steal of steals) {
      if (remaining <= 0 || victimPlayer.unknownOut <= 0) break;
      if (identifyStealByType(gameState, steal, type)) {
        remaining -= 1;
      }
    }
  }

  /** Thief built/bought using hidden robbed cards of type T. */
  function consumeThiefUnkIn(gameState, thief, type, count) {
    const player = gameState.players[thief];
    if (!player) return;

    let remaining = count;
    const steals = activeSteals(gameState, (s) => s.thief === thief).sort(
      (a, b) => (b.probs[type] || 0) - (a.probs[type] || 0)
    );

    for (const steal of steals) {
      if (remaining <= 0 || player.unknownIn <= 0) break;

      if (!steal.identifiedType) {
        identifyStealByType(gameState, steal, type);
      }

      steal.consumed = true;
      player.unknownIn -= 1;
      remaining -= 1;
    }

    clampResourceCounts(player);
  }

  function updateStealProbsOnVictimLoss(gameState, victim, losses) {
    const victimLosses = ensureVictimLossTracker(gameState, victim);

    for (const type of RESOURCES) {
      const amount = losses[type] || 0;
      if (amount <= 0) continue;
      victimLosses[type] = (victimLosses[type] || 0) + amount;
    }

    for (const steal of activeSteals(gameState, (s) => s.victim === victim)) {
      for (const r of RESOURCES) {
        const had = steal.victimSnapshot[r] || 0;
        const lost = victimLosses[r] || 0;
        if (had > 0 && lost >= had) {
          steal.probs[r] = 0;
        }
      }
      renormalize(steal.probs);

      const possible = RESOURCES.filter((r) => (steal.probs[r] || 0) > 0.0001);
      if (possible.length === 1) {
        identifyStealByType(gameState, steal, possible[0]);
      }
    }
  }

  function applySpendWithResolution(gameState, playerName, cost) {
    const player = gameState.players[playerName];
    if (!player) return;

    const knownBefore = snapshotHand(player);

    for (const type of RESOURCES) {
      const need = cost[type] || 0;
      if (need <= 0) continue;

      const fromKnown = Math.min(Math.max(player[type], 0), need);
      player[type] -= fromKnown;

      const deficit = need - fromKnown;
      if (deficit > 0) {
        consumeThiefUnkIn(gameState, playerName, type, deficit);
      }
    }

    if (player.unknownOut > 0) {
      constrainStealsByVictimSpend(gameState, playerName, knownBefore, cost);
    }

    clampResourceCounts(player);
  }

  function applyRevealedLoss(gameState, playerName, losses) {
    const player = gameState.players[playerName];
    if (!player) return;

    for (const type of RESOURCES) {
      let amount = losses[type] || 0;
      if (amount <= 0) continue;

      const fromKnown = Math.min(Math.max(0, player[type]), amount);
      player[type] -= fromKnown;
      amount -= fromKnown;

      if (amount > 0 && player.unknownOut > 0) {
        const fromHidden = Math.min(amount, player.unknownOut);
        identifyVictimSteals(gameState, playerName, type, fromHidden);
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
      const amount = gains[type] || 0;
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

  function normalizeStealRecords(gameState) {
    if (!gameState.victimLossesSinceSteal) {
      gameState.victimLossesSinceSteal = {};
    }
    for (const steal of gameState.pendingUnknownSteals) {
      if (!steal.id) steal.id = `steal_legacy_${++stealIdCounter}`;
      if (steal.consumed === undefined) {
        steal.consumed = steal.resolved === true;
      }
      if (!steal.probs) {
        steal.probs = steal.identifiedType || steal.resolvedType
          ? Object.fromEntries(
              RESOURCES.map((r) => [
                r,
                r === (steal.identifiedType || steal.resolvedType) ? 1 : 0,
              ])
            )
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
    normalizeStealRecords,
  };
})();
