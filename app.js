/**
 * app.js
 * Main controller for JJ HD Enhancer:
 * - File upload (drag & drop + mobile-friendly file picker)
 * - Real-time Before/After Split-Screen comparison
 * - 3 TikTok presets + 5 manual WebGL sliders
 * - Client-side high-bitrate export via WebGL + MediaRecorder API with audio preservation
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

const BITRATE_MAP = {
  standard: 12_000_000,
  high: 25_000_000,
  ultra: 45_000_000
};

const MOBILE_BITRATE_MAP = {
  standard: 8_000_000,
  high: 14_000_000,
  ultra: 20_000_000
};

function isMobileDevice() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;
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
const dropzone          = document.getElementById('dropzone');
const fileInput         = document.getElementById('fileInput');
const pickFileBtn       = document.getElementById('pickFileBtn');
const changeVideoBtn    = document.getElementById('changeVideoBtn');
const playerWrapper     = document.getElementById('playerWrapper');
const sourceVideo       = document.getElementById('sourceVideo');
const beforeCanvas      = document.getElementById('beforeCanvas');
const afterCanvas       = document.getElementById('afterCanvas');
const afterLayer        = document.getElementById('afterLayer');
const splitDivider      = document.getElementById('splitDivider');
const comparisonViewport= document.getElementById('comparisonViewport');

const metaFilename      = document.getElementById('metaFilename');
const metaResolution    = document.getElementById('metaResolution');
const metaDuration      = document.getElementById('metaDuration');

const playPauseBtn      = document.getElementById('playPauseBtn');
const muteBtn           = document.getElementById('muteBtn');
const timeReadout       = document.getElementById('timeReadout');
const seekBar           = document.getElementById('seekBar');

const presetBtns        = document.querySelectorAll('.preset-btn');
const resetBtn          = document.getElementById('resetBtn');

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

const exportRes         = document.getElementById('exportRes');
const exportFps         = document.getElementById('exportFps');
const exportBitrate     = document.getElementById('exportBitrate');
const renderBtn         = document.getElementById('renderBtn');
const renderProgress    = document.getElementById('renderProgress');
const renderStageText   = document.getElementById('renderStageText');
const renderPercentText = document.getElementById('renderPercentText');
const renderBar         = document.getElementById('renderBar');
const renderEta         = document.getElementById('renderEta');
const cancelRenderBtn   = document.getElementById('cancelRenderBtn');
const downloadBox       = document.getElementById('downloadBox');
const downloadMeta      = document.getElementById('downloadMeta');
const downloadLink      = document.getElementById('downloadLink');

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

// ============================================================
// FILE UPLOAD & VIDEO LOADING
// ============================================================
pickFileBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  fileInput.click();
});

dropzone.addEventListener('click', () => fileInput.click());

changeVideoBtn.addEventListener('click', () => fileInput.click());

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
    const vw = sourceVideo.videoWidth || 1080;
    const vh = sourceVideo.videoHeight || 1920;

    // Set preview canvas dimensions (keep aspect ratio, cap preview to 1080px for smooth 60fps UI)
    const maxPreview = 1080;
    const scale = Math.min(1, maxPreview / Math.max(vw, vh));
    const pw = Math.round(vw * scale);
    const ph = Math.round(vh * scale);

    beforeCanvas.width = pw;
    beforeCanvas.height = ph;
    afterCanvas.width = pw;
    afterCanvas.height = ph;

    // Adjust viewport aspect ratio to match video
    comparisonViewport.style.aspectRatio = `${vw} / ${vh}`;

    if (!state.enhancer) {
      state.enhancer = new WebGLVideoEnhancer(afterCanvas);
    }

    metaFilename.textContent = file.name;
    metaResolution.textContent = `${vw}×${vh}`;
    metaDuration.textContent = formatTime(sourceVideo.duration);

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
// CLIENT-SIDE EXPORT & RENDER ENGINE
// ============================================================
renderBtn.addEventListener('click', async () => {
  if (!state.file || state.isRendering) return;
  await startClientRender();
});

cancelRenderBtn.addEventListener('click', () => {
  state.cancelRequested = true;
});

function pickSupportedMimeType() {
  // Prioritize hardware-accelerated / low-memory codecs (H.264 / VP8) over heavy software VP9 on mobile
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/webm;codecs=vp9,opus'
  ];
  for (const mime of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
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
  // Ensure even dimensions for hardware video encoders
  return {
    width: w % 2 === 0 ? w : w - 1,
    height: h % 2 === 0 ? h : h - 1
  };
}

async function startClientRender() {
  state.isRendering = true;
  state.cancelRequested = false;
  renderBtn.disabled = true;
  downloadBox.classList.add('hidden');
  renderProgress.classList.remove('hidden');
  cancelRenderBtn.classList.remove('hidden');

  // Stop preview RAF loop during export to free GPU/CPU for mobile stability
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }

  const mobile = isMobileDevice();
  const targetShortEdge = parseInt(exportRes.value, 10);
  const targetFps       = parseInt(exportFps.value, 10);
  const bitrateTable    = mobile ? MOBILE_BITRATE_MAP : BITRATE_MAP;
  const targetBitrate   = bitrateTable[exportBitrate.value] || (mobile ? 14_000_000 : 25_000_000);

  const mimeType = pickSupportedMimeType();
  if (!mimeType) {
    alert('Browser kamu tidak mendukung MediaRecorder API untuk export video.');
    finishRenderCleanup();
    return;
  }

  // Unload preview video & WebGL preview context during export to save ~50% mobile RAM/VRAM
  sourceVideo.pause();
  playPauseBtn.textContent = '▶️';
  state.isPlaying = false;
  sourceVideo.removeAttribute('src');
  sourceVideo.load();
  if (state.enhancer && state.enhancer.gl) {
    const losePreview = state.enhancer.gl.getExtension('WEBGL_lose_context');
    if (losePreview) losePreview.loseContext();
    state.enhancer = null;
  }

  // Dedicated hidden video element for deterministic render
  const renderVideo = document.createElement('video');
  renderVideo.src = state.videoURL;
  renderVideo.playsInline = true;
  renderVideo.crossOrigin = 'anonymous';
  renderVideo.muted = false;

  await new Promise((resolve, reject) => {
    renderVideo.onloadedmetadata = resolve;
    renderVideo.onerror = () => reject(new Error('Gagal memuat video untuk render'));
  });

  const dims = computeExportDimensions(
    renderVideo.videoWidth || 1080,
    renderVideo.videoHeight || 1920,
    targetShortEdge
  );

  // ============================================================
  // ENGINE 1: WebCodecs (Non-real-time, backpressure-controlled)
  // Supports 1080p, 2K, 4K, 60fps, 120fps on HP without OOM crash!
  // ============================================================
  if (typeof window.exportWithWebCodecs === 'function' && window.VideoEncoder && window.Mp4Muxer) {
    try {
      const startWall = performance.now();
      renderStageText.textContent = `WebCodecs Render ${dims.width}×${dims.height} @ ${targetFps}fps...`;
      renderPercentText.textContent = '0%';
      renderBar.style.width = '0%';
      renderEta.textContent = 'Memulai WebCodecs hardware encoder...';

      // Release temp metadata video before WebCodecs opens its own
      renderVideo.removeAttribute('src');
      renderVideo.load();

      const wcBlob = await window.exportWithWebCodecs({
        file: state.file,
        videoURL: state.videoURL,
        dims,
        fps: targetFps,
        bitrate: targetBitrate,
        params: state.params,
        isCancelled: () => state.cancelRequested,
        onProgress: (pct, msg) => {
          renderBar.style.width = `${pct}%`;
          renderPercentText.textContent = `${pct}%`;
          renderStageText.textContent = msg;
          const elapsedSec = (performance.now() - startWall) / 1000;
          if (pct > 3) {
            const totalEst = elapsedSec / (pct / 100);
            const remaining = Math.max(0, Math.ceil(totalEst - elapsedSec));
            renderEta.textContent = `Estimasi sisa waktu: ~${remaining} detik`;
          }
        }
      });

      if (state.cancelRequested || !wcBlob) {
        renderStageText.textContent = 'Render dibatalkan.';
        finishRenderCleanup();
        return;
      }

      const baseName = state.file.name.replace(/\.[^.]+$/, '');
      const outName = `${baseName}_JJ_HD_${exportRes.value}p_${targetFps}fps.mp4`;
      if (state.downloadURL) URL.revokeObjectURL(state.downloadURL);
      state.downloadURL = URL.createObjectURL(wcBlob);

      renderBar.style.width = '100%';
      renderPercentText.textContent = '100%';
      renderStageText.textContent = 'Selesai (MP4 WebCodecs)!';
      renderEta.textContent = `Selesai dalam ${((performance.now() - startWall) / 1000).toFixed(1)} detik`;

      downloadLink.href = state.downloadURL;
      downloadLink.download = outName;
      downloadMeta.textContent = `${dims.width}×${dims.height} • ${targetFps}fps • ${formatSize(wcBlob.size)}`;
      downloadBox.classList.remove('hidden');

      finishRenderCleanup();
      return;
    } catch (wcErr) {
      console.warn('[JJ HD Enhancer] WebCodecs fallback to MediaRecorder:', wcErr);
      renderVideo.src = state.videoURL;
      await new Promise((resolve) => { renderVideo.onloadedmetadata = resolve; });
    }
  }

  // ============================================================
  // ENGINE 2: MediaRecorder Fallback
  // ============================================================

  // Single offscreen WebGL export canvas (avoids 2D canvas duplication & mobile OOM)
  let glCanvas = document.createElement('canvas');
  glCanvas.width = dims.width;
  glCanvas.height = dims.height;
  let glEnhancer = new WebGLVideoEnhancer(glCanvas);

  // Use manual frame capture (0) when requestFrame() is supported so encoder queue never overflows RAM
  const stream = glCanvas.captureStream(0);
  const videoTrack = stream.getVideoTracks()[0];
  const canRequestFrame = videoTrack && typeof videoTrack.requestFrame === 'function';
  const fallbackStream = canRequestFrame ? null : glCanvas.captureStream(targetFps);
  const activeStream = canRequestFrame ? stream : fallbackStream;

  // Preserve original audio using AudioContext ONLY (avoids renderVideo.captureStream duplicating video frames)
  let audioCtx = null;
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const srcNode = audioCtx.createMediaElementSource(renderVideo);
    const destNode = audioCtx.createMediaStreamDestination();
    srcNode.connect(destNode);
    const track = destNode.stream.getAudioTracks()[0];
    if (track) activeStream.addTrack(track);
  } catch (audioErr) {
    console.warn('[JJ HD Enhancer] Audio capture fallback:', audioErr);
  }

  let recorder;
  try {
    recorder = new MediaRecorder(activeStream, {
      mimeType,
      videoBitsPerSecond: targetBitrate,
      audioBitsPerSecond: 128000
    });
  } catch {
    recorder = new MediaRecorder(activeStream, { mimeType });
  }

  let chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const duration = renderVideo.duration || 10;
  const startWall = performance.now();
  const frameIntervalMs = 1000 / targetFps;
  let lastFrameTime = 0;

  renderStageText.textContent = `Rendering ${dims.width}×${dims.height} @ ${targetFps}fps...`;
  renderPercentText.textContent = '0%';
  renderBar.style.width = '0%';

  // Use 1000ms timeslice to reduce chunk array overhead in RAM
  recorder.start(1000);
  renderVideo.currentTime = 0;
  await renderVideo.play();

  await new Promise((resolve) => {
    const step = (now) => {
      if (state.cancelRequested || renderVideo.ended) {
        resolve();
        return;
      }

      if (!renderVideo.paused && (now - lastFrameTime >= frameIntervalMs * 0.9)) {
        lastFrameTime = now;
        glEnhancer.render(renderVideo, state.params);
        if (canRequestFrame) {
          videoTrack.requestFrame();
        }

        const pct = Math.min(99, Math.round((renderVideo.currentTime / duration) * 100));
        renderBar.style.width = `${pct}%`;
        renderPercentText.textContent = `${pct}%`;

        const elapsedSec = (performance.now() - startWall) / 1000;
        if (pct > 3) {
          const totalEst = elapsedSec / (pct / 100);
          const remaining = Math.max(0, Math.ceil(totalEst - elapsedSec));
          renderEta.textContent = `Estimasi sisa waktu: ~${remaining} detik`;
        }
      }

      requestAnimationFrame(step);
    };

    renderVideo.onended = resolve;
    requestAnimationFrame(step);
  });

  if (recorder.state !== 'inactive') {
    await new Promise((resolve) => {
      recorder.onstop = resolve;
      recorder.stop();
    });
  }

  // Free all GPU/media memory BEFORE assembling final Blob to prevent mobile OOM ("Aw, Snap!")
  activeStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) audioCtx.close().catch(() => {});
  renderVideo.pause();
  renderVideo.removeAttribute('src');
  renderVideo.load();

  if (glEnhancer && glEnhancer.gl) {
    const loseCtx = glEnhancer.gl.getExtension('WEBGL_lose_context');
    if (loseCtx) loseCtx.loseContext();
  }
  glCanvas.width = 0;
  glCanvas.height = 0;
  glCanvas = null;
  glEnhancer = null;

  if (state.cancelRequested) {
    chunks.length = 0;
    renderStageText.textContent = 'Render dibatalkan.';
    finishRenderCleanup();
    return;
  }

  renderStageText.textContent = 'Menyimpan file video...';
  await new Promise((r) => setTimeout(r, 50));

  const blob = new Blob(chunks, { type: mimeType });
  chunks.length = 0; // Release chunk references immediately
  chunks = null;

  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
  const baseName = state.file.name.replace(/\.[^.]+$/, '');
  const outName = `${baseName}_JJ_HD_${exportRes.value}p_${targetFps}fps.${ext}`;

  if (state.downloadURL) URL.revokeObjectURL(state.downloadURL);
  state.downloadURL = URL.createObjectURL(blob);

  renderBar.style.width = '100%';
  renderPercentText.textContent = '100%';
  renderStageText.textContent = 'Selesai!';
  renderEta.textContent = `Selesai dalam ${((performance.now() - startWall) / 1000).toFixed(1)} detik`;

  downloadLink.href = state.downloadURL;
  downloadLink.download = outName;
  downloadMeta.textContent = `${dims.width}×${dims.height} • ${targetFps}fps • ${formatSize(blob.size)}`;
  downloadBox.classList.remove('hidden');

  finishRenderCleanup();
}

function finishRenderCleanup() {
  state.isRendering = false;
  renderBtn.disabled = false;
  cancelRenderBtn.classList.add('hidden');
  if (state.videoURL && !sourceVideo.src) {
    sourceVideo.src = state.videoURL;
    sourceVideo.load();
  }
  if (!state.enhancer && afterCanvas) {
    state.enhancer = new WebGLVideoEnhancer(afterCanvas);
  }
  startPreviewLoop();
}
