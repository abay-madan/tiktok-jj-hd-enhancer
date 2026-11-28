/**
 * webcodecs-exporter.js
 * Non-real-time, backpressure-controlled WebCodecs (VideoEncoder + AudioEncoder) + mp4-muxer exporter.
 * Prevents mobile OOM crashes at 60fps / 120fps / 2K / 4K by stepping frame-by-frame
 * and waiting for the hardware encoder queue instead of overflowing RAM.
 */

'use strict';

async function findSupportedVideoConfig(width, height, fps, bitrate) {
  if (!window.VideoEncoder || !window.VideoFrame) return null;

  // Try High -> Main -> Baseline profiles; also try no-preference if hardware rejects 4K
  const codecs = [
    'avc1.640033', // High L5.1 (supports up to 4K)
    'avc1.64002A', // High L4.2 (1080p60 / 1440p)
    'avc1.4d002a', // Main L4.2
    'avc1.42E01E'  // Baseline L3.0
  ];

  const hwModes = ['prefer-hardware', 'no-preference'];

  for (const hardwareAcceleration of hwModes) {
    for (const codec of codecs) {
      const cfg = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration,
        avc: { format: 'avc' }
      };
      try {
        const res = await VideoEncoder.isConfigSupported(cfg);
        if (res && res.supported) {
          return res.config;
        }
      } catch {
        // try next
      }
    }
  }
  return null;
}

async function findSupportedAudioConfig(sampleRate, numberOfChannels) {
  if (!window.AudioEncoder || !window.AudioData) return null;
  const cfg = {
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels,
    bitrate: 128000
  };
  try {
    const res = await AudioEncoder.isConfigSupported(cfg);
    return res && res.supported ? res.config : null;
  } catch {
    return null;
  }
}

async function exportWithWebCodecs({
  file,
  videoURL,
  dims,
  fps,
  bitrate,
  params,
  onProgress,
  isCancelled
}) {
  if (!window.Mp4Muxer || !window.Mp4Muxer.Muxer) {
    throw new Error('Mp4Muxer library not loaded');
  }

  const videoConfig = await findSupportedVideoConfig(dims.width, dims.height, fps, bitrate);
  if (!videoConfig) {
    throw new Error('WebCodecs H.264 not supported for this resolution');
  }

  // Decode original audio if available
  let audioBuffer = null;
  let audioConfig = null;
  try {
    onProgress(1, 'Membaca audio asli...');
    const arrayBuf = await file.arrayBuffer();
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    audioBuffer = await audioCtx.decodeAudioData(arrayBuf);
    await audioCtx.close();
    audioConfig = await findSupportedAudioConfig(
      audioBuffer.sampleRate,
      Math.min(2, audioBuffer.numberOfChannels)
    );
  } catch (e) {
    console.warn('[WebCodecs] Audio decode skipped:', e.message);
    audioBuffer = null;
    audioConfig = null;
  }

  const muxerOptions = {
    target: new window.Mp4Muxer.ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width: dims.width,
      height: dims.height
    },
    fastStart: 'in-memory'
  };

  if (audioConfig) {
    muxerOptions.audio = {
      codec: 'aac',
      numberOfChannels: audioConfig.numberOfChannels,
      sampleRate: audioConfig.sampleRate
    };
  }

  const muxer = new window.Mp4Muxer.Muxer(muxerOptions);

  let encoderError = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => { encoderError = err; }
  });
  videoEncoder.configure(videoConfig);

  let audioEncoder = null;
  if (audioConfig && audioBuffer) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (err) => { console.warn('[WebCodecs AudioEncoder]', err); }
    });
    audioEncoder.configure(audioConfig);

    // Encode full audio buffer in 1024-sample chunks
    const chCount = audioConfig.numberOfChannels;
    const sr = audioConfig.sampleRate;
    const totalSamples = audioBuffer.length;
    const chunkSamples = 4096;

    for (let offset = 0; offset < totalSamples; offset += chunkSamples) {
      if (isCancelled()) break;
      const len = Math.min(chunkSamples, totalSamples - offset);
      const planar = new Float32Array(len * chCount);
      for (let c = 0; c < chCount; c++) {
        const srcCh = audioBuffer.getChannelData(Math.min(c, audioBuffer.numberOfChannels - 1));
        planar.set(srcCh.subarray(offset, offset + len), c * len);
      }
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: sr,
        numberOfFrames: len,
        numberOfChannels: chCount,
        timestamp: Math.round((offset / sr) * 1_000_000),
        data: planar
      });
      audioEncoder.encode(audioData);
      audioData.close();
    }
    audioBuffer = null; // Free decoded PCM immediately
  }

  // Dedicated video element for deterministic frame-by-frame seeking
  const renderVideo = document.createElement('video');
  renderVideo.src = videoURL;
  renderVideo.muted = true;
  renderVideo.playsInline = true;
  renderVideo.preload = 'auto';

  await new Promise((resolve, reject) => {
    renderVideo.onloadeddata = resolve;
    renderVideo.onerror = () => reject(new Error('Gagal memuat video untuk WebCodecs'));
  });

  const duration = renderVideo.duration || 10;
  const totalFrames = Math.max(1, Math.floor(duration * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);

  let glCanvas = document.createElement('canvas');
  glCanvas.width = dims.width;
  glCanvas.height = dims.height;
  let glEnhancer = new WebGLVideoEnhancer(glCanvas);

  const keyFrameInterval = fps * 2; // Keyframe every 2 seconds

  for (let i = 0; i < totalFrames; i++) {
    if (isCancelled() || encoderError) break;

    // Backpressure: wait if encoder queue has > 3 frames pending (prevents OOM!)
    while (videoEncoder.encodeQueueSize > 3 && !isCancelled() && !encoderError) {
      await new Promise((r) => setTimeout(r, 8));
    }
    if (isCancelled() || encoderError) break;

    const targetTime = Math.min(duration - 0.001, i / fps);

    // Seek only if time changed meaningfully (for 120fps from 30/60fps source, reuses decoded frame cleanly)
    if (Math.abs(renderVideo.currentTime - targetTime) > 0.008) {
      renderVideo.currentTime = targetTime;
      await new Promise((resolve) => {
        const onSeeked = () => {
          renderVideo.removeEventListener('seeked', onSeeked);
          resolve();
        };
        renderVideo.addEventListener('seeked', onSeeked, { once: true });
      });
    }

    glEnhancer.render(renderVideo, params);

    const timestampUs = i * frameDurationUs;
    const frame = new VideoFrame(glCanvas, {
      timestamp: timestampUs,
      duration: frameDurationUs
    });

    videoEncoder.encode(frame, { keyFrame: i % keyFrameInterval === 0 });
    frame.close(); // Release GPU texture immediately

    if (i % 4 === 0 || i === totalFrames - 1) {
      const pct = Math.min(99, Math.round(((i + 1) / totalFrames) * 100));
      onProgress(pct, `Encoding frame ${i + 1}/${totalFrames} (${dims.width}×${dims.height} @ ${fps}fps)`);
      // Yield to UI thread so progress bar updates smoothly
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Cleanup video & WebGL immediately before flushing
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

  if (isCancelled()) {
    try { videoEncoder.close(); } catch {}
    if (audioEncoder) try { audioEncoder.close(); } catch {}
    return null;
  }

  if (encoderError) {
    throw encoderError;
  }

  onProgress(99, 'Finalisasi file MP4...');
  await videoEncoder.flush();
  videoEncoder.close();

  if (audioEncoder) {
    await audioEncoder.flush();
    audioEncoder.close();
  }

  muxer.finalize();
  const { buffer } = muxer.target;
  return new Blob([buffer], { type: 'video/mp4' });
}

window.exportWithWebCodecs = exportWithWebCodecs;
