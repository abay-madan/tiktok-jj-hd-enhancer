/**
 * app.js  — JJ HD Enhancer v3.0 Mobile-Safe
 * Engine: WebCodecs ONLY (no MediaRecorder fallback = no OOM crash on Android)
 * - Backpressure-controlled frame-by-frame encoding
 * - Self-hosted mp4-muxer (no CDN dependency)
 * - Auto mobile-safe resolution cap
 * - Full audio preservation via AudioContext
 */

'use strict';

// ============================================================
// PRESETS
// ============================================================
const PRESETS = {
  'soft-hd': {
    sharpness: 38,
    contrast: 12,
    saturation: 10,
    brightness: 3,
    denoise: 30
  },
  'crispy-jj': {
    sharpness: 65,
    contrast: 25,
    saturation: 22,
    brightness: 4,
    denoise: 20
  },
  '4k-ultra': {
    sharpness: 88,
    contrast: 32,
    saturation: 18,
    brightness: 6,
    denoise: 35
  }
};

// Mobile-safe bitrate map (lower = won't OOM Android browser)
const BITRATE_MAP = {
  standard: { desktop: 12_000_000, mobile:  8_000_000 },
  high:     { desktop: 25_000_000, mobile: 14_000_000 },
  ultra:    { desktop: 45_000_000, mobile: 20_000_000 }
};

function isMobile() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 900;
}

// ============================================================
// MOBILE CAPABILITY CHECK — called once on page load
// ============================================================
function checkMobileCapabilities() {
  const mobile = isMobile();
  if (!mobile) return;

  // Warn if WebCodecs not supported
  if (!window.VideoEncoder || !window.VideoFrame) {
    const warn = document.createElement('div');
    warn.style.cssText = 'background:#b91c1c;color:#fff;padding:12px 16px;border-radius:10px;margin-bottom:12px;font-size:13px;text-align:center;';
    warn.textContent = '⚠️ Browser ini tidak mendukung WebCodecs. Coba buka di Chrome/Lemur Browser terbaru.';
    document.querySelector('.workspace')?.prepend(warn);
  }

  // Auto-cap mobile selections
  const exportRes = document.getElementById('exportRes');
  const exportFps = document.getElementById('exportFps');

  // Lock mobile default to 1080p / 30fps for safety
  if (exportRes) {
    // Remove 2160 (4K) option on mobile — too heavy
    Array.from(exportRes.options).forEach(opt => {
      if (opt.value === '2160') opt.disabled = true;
    });
    if (exportRes.value === '2160') exportRes.value = '1440';
  }
  if (exportFps) {
    // Remove 120fps on mobile (encoder won't handle it)
    Array.from(exportFps.options).forEach(opt => {
      if (opt.value === '120') opt.disabled = true;
    });
    if (exportFps.value === '120') exportFps.value = '60';
  }
}

// ============================================================
// STATE
// ============================================================
const state = {
  file: null,
  videoURL: null,
  isPlaying: false,
  isMuted: false,
  isRendering: false,
  cancelRequested: false,
  splitPercent: 50,
  params: { ...PRESETS['crispy-jj'] },
  rafId: null,
  enhancer: null,
  downloadURL: null
};

// ============================================================
// DOM ELEMENTS
// ============================================================
const dropzone           = document.getElementById('dropzone');
const fileInput          = document.getElementById('fileInput');
const pickFileBtn        = document.getElementById('pickFileBtn');
const changeVideoBtn     = document.getElementById('changeVideoBtn');
const playerWrapper      = document.getElementById('playerWrapper');
const sourceVideo        = document.getElementById('sourceVideo');
const beforeCanvas       = document.getElementById('beforeCanvas');
const afterCanvas        = document.getElementById('afterCanvas');
const afterLayer         = document.getElementById('afterLayer');
const splitDivider       = document.getElementById('splitDivider');
const comparisonViewport = document.getElementById('comparisonViewport');

const metaFilename       = document.getElementById('metaFilename');
const metaResolution     = document.getElementById('metaResolution');
const metaDuration       = document.getElementById('metaDuration');

const playPauseBtn       = document.getElementById('playPauseBtn');
const muteBtn            = document.getElementById('muteBtn');
const timeReadout        = document.getElementById('timeReadout');
const seekBar            = document.getElementById('seekBar');

const presetBtns         = document.querySelectorAll('.preset-btn');
const resetBtn           = document.getElementById('resetBtn');

const sliders = {
  sharpness:  document.getElementById('sharpnessSlider'),
  contrast:   document.getElementById('contrastSlider'),
  saturation: document.getElementById('saturationSlider'),
  brightness: document.getElementById('brightnessSlider'),
  denoise:    document.getElementById('denoiseSlider')
};

const sliderVals = {
  sharpness:  document.getElementById('sharpnessVal'),
  contrast:   document.getElementById('contrastVal'),
  saturation: document.getElementById('saturationVal'),
  brightness: document.getElementById('brightnessVal'),
  denoise:    document.getElementById('denoiseVal')
};

const exportRes          = document.getElementById('exportRes');
const exportFps          = document.getElementById('exportFps');
const exportBitrate      = document.getElementById('exportBitrate');
const renderBtn          = document.getElementById('renderBtn');
const renderProgress     = document.getElementById('renderProgress');
const renderStageText    = document.getElementById('renderStageText');
const renderPercentText  = document.getElementById('renderPercentText');
const renderBar          = document.getElementById('renderBar');
const renderEta          = document.getElementById('renderEta');
const cancelRenderBtn    = document.getElementById('cancelRenderBtn');
const downloadBox        = document.getElementById('downloadBox');
const downloadMeta       = document.getElementById('downloadMeta');
const downloadLink       = document.getElementById('downloadLink');

const beforeCtx = beforeCanvas.getContext('2d');

// ============================================================
// HELPERS
// ============================================================
function formatTime(sec) {
  if (!isFinite(sec) || isNaN(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function computeExportDimensions(origW, origH, targetShortEdge) {
  const isPortrait = origH >= origW;
  let w, h;
  if (isPortrait) {
    w = targetShortEdge;
    h = Math.round((origH / origW) * w);
  } else {
    h = targetShortEdge;
    w = Math.round((origW / origH) * h);
  }
  return {
    width:  w % 2 === 0 ? w : w - 1,
    height: h % 2 === 0 ? h : h - 1
  };
}

// ============================================================
// FILE UPLOAD & VIDEO LOADING
// ============================================================
pickFileBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  fileInput.click();
});

dropzone.addEventListener('click', () => fileInput.click());
changeVideoBtn?.addEventListener('click', () => fileInput.click());

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('drag-over');
});

dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));

dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('video/')) loadVideoFile(file);
});

fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) loadVideoFile(file);
  fileInput.value = '';
});

function loadVideoFile(file) {
  if (state.videoURL) URL.revokeObjectURL(state.videoURL);
  if (state.downloadURL) {
    URL.revokeObjectURL(state.downloadURL);
    state.downloadURL = null;
  }

  state.file = file;
  state.videoURL = URL.createObjectURL(file);
  downloadBox.classList.add('hidden');
  renderProgress.classList.add('hidden');

  sourceVideo.src = state.videoURL;
  sourceVideo.load();

  sourceVideo.onloadedmetadata = () => {
    const vw = sourceVideo.videoWidth  || 1080;
    const vh = sourceVideo.videoHeight || 1920;

    // Cap preview resolution on mobile to save RAM during preview
    const maxPreview = isMobile() ? 540 : 1080;
    const scale = Math.min(1, maxPreview / Math.max(vw, vh));
    const pw = Math.round(vw * scale);
    const ph = Math.round(vh * scale);

    beforeCanvas.width  = pw;
    beforeCanvas.height = ph;
    afterCanvas.width   = pw;
    afterCanvas.height  = ph;

    comparisonViewport.style.aspectRatio = `${vw} / ${vh}`;

    if (!state.enhancer) {
      state.enhancer = new WebGLVideoEnhancer(afterCanvas);
    }

    metaFilename.textContent   = file.name;
    metaResolution.textContent = `${vw}×${vh}`;
    metaDuration.textContent   = formatTime(sourceVideo.duration);

    dropzone.classList.add('hidden');
    playerWrapper.classList.remove('hidden');
    renderBtn.disabled = false;

    sourceVideo.currentTime = 0;
    sourceVideo.play().then(() => {
      state.isPlaying = true;
      playPauseBtn.textContent = '⏸️';
    }).catch(() => {
      state.isPlaying = false;
      playPauseBtn.textContent = '▶️';
    });

    startPreviewLoop();
  };
}

// ============================================================
// PREVIEW RENDER LOOP
// ============================================================
function renderPreviewFrame() {
  if (sourceVideo.readyState >= 2) {
    beforeCtx.drawImage(sourceVideo, 0, 0, beforeCanvas.width, beforeCanvas.height);
    if (state.enhancer) {
      state.enhancer.render(sourceVideo, state.params);
    }
  }
}

function startPreviewLoop() {
  if (state.rafId) cancelAnimationFrame(state.rafId);

  const tick = () => {
    if (!state.isRendering) {
      renderPreviewFrame();
      if (sourceVideo.duration) {
        const pct = (sourceVideo.currentTime / sourceVideo.duration) * 100;
        seekBar.value = pct;
        timeReadout.textContent = `${formatTime(sourceVideo.currentTime)} / ${formatTime(sourceVideo.duration)}`;
      }
    }
    state.rafId = requestAnimationFrame(tick);
  };
  state.rafId = requestAnimationFrame(tick);
}

// ============================================================
// TRANSPORT CONTROLS
// ============================================================
playPauseBtn.addEventListener('click', () => {
  if (sourceVideo.paused) {
    sourceVideo.play();
    state.isPlaying = true;
    playPauseBtn.textContent = '⏸️';
  } else {
    sourceVideo.pause();
    state.isPlaying = false;
    playPauseBtn.textContent = '▶️';
  }
});

muteBtn.addEventListener('click', () => {
  sourceVideo.muted = !sourceVideo.muted;
  state.isMuted = sourceVideo.muted;
  muteBtn.textContent = state.isMuted ? '🔇' : '🔊';
});

seekBar.addEventListener('input', () => {
  if (!sourceVideo.duration) return;
  sourceVideo.currentTime = (seekBar.value / 100) * sourceVideo.duration;
  renderPreviewFrame();
});

// ============================================================
// SPLIT-SCREEN SLIDER
// ============================================================
function updateSplit(clientX) {
  const rect = comparisonViewport.getBoundingClientRect();
  let pct = ((clientX - rect.left) / rect.width) * 100;
  pct = Math.max(0, Math.min(100, pct));
  state.splitPercent = pct;
  afterLayer.style.clipPath = `inset(0 0 0 ${pct}%)`;
  splitDivider.style.left = `${pct}%`;
  splitDivider.setAttribute('aria-valuenow', Math.round(pct));
}

let isDraggingSplit = false;
splitDivider.addEventListener('pointerdown', (e) => {
  isDraggingSplit = true;
  splitDivider.setPointerCapture(e.pointerId);
});
comparisonViewport.addEventListener('pointerdown', (e) => {
  isDraggingSplit = true;
  updateSplit(e.clientX);
});
window.addEventListener('pointermove', (e) => {
  if (!isDraggingSplit) return;
  updateSplit(e.clientX);
});
window.addEventListener('pointerup', () => {
  isDraggingSplit = false;
});

// ============================================================
// PRESETS & MANUAL SLIDERS
// ============================================================
function syncSlidersToUI() {
  for (const key of Object.keys(sliders)) {
    sliders[key].value = state.params[key];
    sliderVals[key].textContent = `${state.params[key]}%`;
  }
}

presetBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    presetBtns.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const presetKey = btn.dataset.preset;
    state.params = { ...PRESETS[presetKey] };
    syncSlidersToUI();
    renderPreviewFrame();
  });
});

Object.keys(sliders).forEach((key) => {
  sliders[key].addEventListener('input', () => {
    state.params[key] = parseInt(sliders[key].value, 10);
    sliderVals[key].textContent = `${state.params[key]}%`;
    presetBtns.forEach((b) => b.classList.remove('active'));
    renderPreviewFrame();
  });
});

resetBtn.addEventListener('click', () => {
  state.params = { ...PRESETS['crispy-jj'] };
  presetBtns.forEach((b) => {
    b.classList.toggle('active', b.dataset.preset === 'crispy-jj');
  });
  syncSlidersToUI();
  renderPreviewFrame();
});

// ============================================================
// CLIENT-SIDE EXPORT — WebCodecs ONLY (no MediaRecorder)
// ============================================================
renderBtn.addEventListener('click', async () => {
  if (!state.file || state.isRendering) return;
  await startClientRender();
});

cancelRenderBtn.addEventListener('click', () => {
  state.cancelRequested = true;
});

async function startClientRender() {
  // Verify WebCodecs support BEFORE starting
  if (!window.VideoEncoder || !window.VideoFrame) {
    alert('❌ Browser ini tidak mendukung WebCodecs API.\n\nGunakan Chrome atau Lemur Browser versi terbaru untuk export video.');
    return;
  }
  if (!window.Mp4Muxer || !window.Mp4Muxer.Muxer) {
    alert('❌ Library mp4-muxer gagal dimuat. Coba refresh halaman (tekan F5 atau Muat Ulang).');
    return;
  }

  state.isRendering     = true;
  state.cancelRequested = false;
  renderBtn.disabled    = true;
  downloadBox.classList.add('hidden');
  renderProgress.classList.remove('hidden');
  cancelRenderBtn.classList.remove('hidden');

  // Stop preview RAF to free GPU for encode
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }

  const mobile          = isMobile();
  const targetShortEdge = parseInt(exportRes.value, 10);
  const targetFps       = parseInt(exportFps.value, 10);
  const bitrateKey      = exportBitrate.value || 'high';
  const targetBitrate   = BITRATE_MAP[bitrateKey][mobile ? 'mobile' : 'desktop'];

  // Mobile safety: cap 4K → 1440p, 120fps → 60fps silently
  let safeFps  = targetFps;
  let safeEdge = targetShortEdge;
  if (mobile) {
    if (safeFps  > 60)   safeFps  = 60;
    if (safeEdge > 1440) safeEdge = 1440;
  }

  // Free preview GPU context BEFORE encoding to save VRAM
  sourceVideo.pause();
  playPauseBtn.textContent = '▶️';
  state.isPlaying = false;
  sourceVideo.removeAttribute('src');
  sourceVideo.load();
  if (state.enhancer?.gl) {
    const losePreview = state.enhancer.gl.getExtension('WEBGL_lose_context');
    if (losePreview) losePreview.loseContext();
    state.enhancer = null;
  }
  // Let browser GC run before heavy encode
  await new Promise((r) => setTimeout(r, 100));

  // Get original video dimensions
  const metaVideo = document.createElement('video');
  metaVideo.muted = true;
  metaVideo.playsInline = true;
  metaVideo.src = state.videoURL;
  await new Promise((resolve, reject) => {
    metaVideo.onloadedmetadata = resolve;
    metaVideo.onerror = () => reject(new Error('Gagal membaca metadata video'));
  });
  const dims = computeExportDimensions(
    metaVideo.videoWidth  || 1080,
    metaVideo.videoHeight || 1920,
    safeEdge
  );
  metaVideo.removeAttribute('src');
  metaVideo.load();

  renderStageText.textContent   = `WebCodecs ${dims.width}×${dims.height} @ ${safeFps}fps...`;
  renderPercentText.textContent = '0%';
  renderBar.style.width         = '0%';
  renderEta.textContent         = 'Memulai encoder...';

  const startWall = performance.now();

  try {
    const wcBlob = await window.exportWithWebCodecs({
      file:        state.file,
      videoURL:    state.videoURL,
      dims,
      fps:         safeFps,
      bitrate:     targetBitrate,
      params:      state.params,
      isCancelled: () => state.cancelRequested,
      onProgress:  (pct, msg) => {
        renderBar.style.width         = `${pct}%`;
        renderPercentText.textContent = `${pct}%`;
        renderStageText.textContent   = msg;
        const elapsedSec = (performance.now() - startWall) / 1000;
        if (pct > 3) {
          const totalEst  = elapsedSec / (pct / 100);
          const remaining = Math.max(0, Math.ceil(totalEst - elapsedSec));
          renderEta.textContent = `Sisa waktu: ~${remaining} detik`;
        }
      }
    });

    if (state.cancelRequested || !wcBlob) {
      renderStageText.textContent = 'Render dibatalkan.';
      finishRenderCleanup();
      return;
    }

    const baseName = state.file.name.replace(/\.[^.]+$/, '');
    const outName  = `${baseName}_JJ_HD_${safeEdge}p_${safeFps}fps.mp4`;

    if (state.downloadURL) URL.revokeObjectURL(state.downloadURL);
    state.downloadURL = URL.createObjectURL(wcBlob);

    const elapsed = ((performance.now() - startWall) / 1000).toFixed(1);
    renderBar.style.width         = '100%';
    renderPercentText.textContent = '100%';
    renderStageText.textContent   = '✅ Selesai!';
    renderEta.textContent         = `Selesai dalam ${elapsed} detik`;

    downloadLink.href      = state.downloadURL;
    downloadLink.download  = outName;
    downloadMeta.textContent = `${dims.width}×${dims.height} • ${safeFps}fps • ${formatSize(wcBlob.size)}`;
    downloadBox.classList.remove('hidden');

  } catch (err) {
    console.error('[JJ HD Enhancer] Export error:', err);
    renderStageText.textContent = `❌ Gagal: ${err.message || err}`;
    renderEta.textContent = 'Coba resolusi lebih rendah atau FPS lebih kecil.';
  }

  finishRenderCleanup();
}

function finishRenderCleanup() {
  state.isRendering = false;
  renderBtn.disabled = false;
  cancelRenderBtn.classList.add('hidden');

  // Restore preview video
  if (state.videoURL && !sourceVideo.src) {
    sourceVideo.src = state.videoURL;
    sourceVideo.load();
  }
  if (!state.enhancer && afterCanvas) {
    state.enhancer = new WebGLVideoEnhancer(afterCanvas);
  }
  startPreviewLoop();
}

// ============================================================
// INIT
// ============================================================
checkMobileCapabilities();
