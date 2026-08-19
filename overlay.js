'use strict';

const ColonistOverlay = (() => {
  let overlayEl = null;
  let bodyEl = null;
  let statusEl = null;
  let isDragging = false;
  let isMinimized = false;
  let isLoading = false;
  let dragOffset = { x: 0, y: 0 };
  let currentScale = 1;

  function create() {
    if (overlayEl) return overlayEl;

    overlayEl = document.createElement('div');
    overlayEl.id = 'colonist-resource-overlay';
    overlayEl.innerHTML = `
      <div class="crt-overlay-header" id="crt-overlay-header">
        <span class="crt-overlay-title">Resource Tracker</span>
        <div class="crt-overlay-controls">
          <span class="crt-overlay-status" id="crt-overlay-status">Starting…</span>
          <button type="button" class="crt-overlay-btn" id="crt-minimize-btn">−</button>
          <button type="button" class="crt-overlay-btn" id="crt-reset-btn">Reset</button>
        </div>
      </div>
      <div class="crt-overlay-body" id="crt-overlay-body"></div>
      <div class="crt-resize-handle" id="crt-resize-handle">◢</div>
    `;

    bodyEl = overlayEl.querySelector('#crt-overlay-body');
    statusEl = overlayEl.querySelector('#crt-overlay-status');

    overlayEl.querySelector('#crt-minimize-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMinimize();
    });

    overlayEl.querySelector('#crt-reset-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof window.__colonistTrackerReset === 'function') {
        window.__colonistTrackerReset();
      }
    });

    const header = overlayEl.querySelector('#crt-overlay-header');
    header.addEventListener('mousedown', startDrag);

    const resizeHandle = overlayEl.querySelector('#crt-resize-handle');
    resizeHandle.addEventListener('mousedown', startResize);

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', stopInteractions);

    overlayEl.style.transform = `scale(${currentScale})`;
    document.body.appendChild(overlayEl);
    return overlayEl;
  }

  function show() {
    create();
    overlayEl.style.display = 'block';
  }

  function setLoading(loading) {
    isLoading = loading;
    if (!bodyEl) return;
    if (loading) {
      bodyEl.innerHTML = `
        <div class="crt-loading">
          <div class="crt-spinner"></div>
          Rebuilding chat history…
        </div>
      `;
      if (statusEl) {
        statusEl.textContent = 'Loading';
        statusEl.classList.remove('crt-live');
      }
    }
  }

  function update(state) {
    if (!overlayEl) create();
    if (isLoading) return;

    if (statusEl) {
      if (state?.lastUpdated) {
        statusEl.textContent = `Updated ${ColonistUI.formatTime(state.lastUpdated)}`;
        statusEl.classList.add('crt-live');
      } else {
        statusEl.textContent = 'Tracking';
        statusEl.classList.add('crt-live');
      }
    }

    if (bodyEl) {
      bodyEl.innerHTML = ColonistUI.renderPlayersHtml(state);
    }
  }

  function toggleMinimize() {
    isMinimized = !isMinimized;
    overlayEl.classList.toggle('crt-minimized', isMinimized);
    overlayEl.querySelector('#crt-minimize-btn').textContent = isMinimized ? '+' : '−';
  }

  let isResizing = false;
  let resizeStart = { x: 0, y: 0, scale: 1 };

  function startDrag(e) {
    if (e.target.closest('button')) return;
    isDragging = true;
    const rect = overlayEl.getBoundingClientRect();
    dragOffset.x = e.clientX - rect.left;
    dragOffset.y = e.clientY - rect.top;
    e.preventDefault();
  }

  function startResize(e) {
    isResizing = true;
    resizeStart = { x: e.clientX, y: e.clientY, scale: currentScale };
    e.preventDefault();
    e.stopPropagation();
  }

  function onMouseMove(e) {
    if (isResizing && overlayEl) {
      const deltaX = e.clientX - resizeStart.x;
      const deltaY = e.clientY - resizeStart.y;
      const avgDelta = (deltaX + deltaY) / 2;
      currentScale = Math.max(0.6, Math.min(1.5, resizeStart.scale + avgDelta / 300));
      overlayEl.style.transform = `scale(${currentScale})`;
      return;
    }

    if (!isDragging || !overlayEl) return;
    const x = e.clientX - dragOffset.x;
    const y = e.clientY - dragOffset.y;
    const scaledW = overlayEl.offsetWidth * currentScale;
    const scaledH = overlayEl.offsetHeight * currentScale;
    overlayEl.style.left = Math.max(0, Math.min(x, window.innerWidth - scaledW)) + 'px';
    overlayEl.style.top = Math.max(0, Math.min(y, window.innerHeight - scaledH)) + 'px';
    overlayEl.style.right = 'auto';
  }

  function stopInteractions() {
    isDragging = false;
    isResizing = false;
  }

  function destroy() {
    if (overlayEl) {
      overlayEl.remove();
      overlayEl = null;
      bodyEl = null;
      statusEl = null;
    }
  }

  return { show, update, setLoading, destroy };
})();
