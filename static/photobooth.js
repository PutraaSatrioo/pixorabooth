(() => {
  const video = document.getElementById('camera');
  const trackingVideo = document.getElementById('tracking-camera');
  const cameraKeepAliveHost = document.getElementById('camera-keepalive-host');
  const welcomeCameraPlaceholder = document.getElementById('welcome-camera-placeholder');
  const cameraFrame = document.getElementById('camera-frame');
  const welcomeCameraFrame = document.getElementById('welcome-camera-frame');
  const preview = document.getElementById('upload-preview');
  const cameraFlash = document.getElementById('camera-flash');
  const placeholder = document.getElementById('camera-placeholder');
  const countdown = document.getElementById('countdown');
  const fileInput = document.getElementById('photo-upload');
  const processing = document.getElementById('processing');
  const toast = document.getElementById('toast');
  const handCursor = document.getElementById('hand-cursor');
  const handPill = document.getElementById('hand-pill');
  const voicePill = document.getElementById('voice-pill');
  const shotCounter = document.getElementById('shot-counter');
  const guestGreeting = document.getElementById('guest-greeting');

  let cameraStream = null;
  const maxPhotos = 5;
  const framePhotoCount = 3;
  let capturedPhotos = [];
  let selectedForFrame = new Set();
  let captureSequenceActive = false;
  let activeStyleId = 'vg_starry_night';
  let activeStyleName = 'Starry Night';
  let activeStyleFrameCategory = 'Eropa';
  let selectedFrameId = '';
  let selectedAiModel = 'qwen_bifrost';
  let selectedSteps = 4;
  let guestName = 'UNESA';
  let guestEmail = '';
  let isGuestMode = false;
  let nesamateSession = null;
  let isDefaultName = true;
  let currentJobId = null;
  let currentZipUrl = null;
  let currentStoryUrl = null;
  let currentDriveUrl = '';
  let currentQrBase64 = null;
  let skipWaitingCurrentJob = false;
  const skippedJobIds = new Set();

  let sibiModel = null;
  let sibiCandidate = '';
  let sibiCandidateSince = 0;
  let committedSibiPose = '';
  const sibiConfirmMs = 3000;
  const sibiConfidenceThreshold = 0.72;
  let thumbsUpSince = 0;
  let thumbsUpCooldown = false;
  const thumbsUpConfirmMs = 2000;
  let pickerThumbsSince = 0;
  let pickerThumbsTarget = null;
  let pickerThumbsCooldown = false;
  const pickerSelectThumbsMs = 750;
  let resultThumbsSince = 0;
  let resultThumbsTriggered = false;
  let toastTimer = null;

  // Hand tracking state
  const isMac = /Mac|Macintosh/i.test(navigator.platform || navigator.userAgent || '');
  let handControlEnabled = true;
  let mediaPipeStarted = false;
  let cameraReconnectTimer = null;
  let cameraKeepAliveInterval = null;
  let cameraMutedSince = 0;
  let cameraReconnecting = false;
  const keepAliveCanvas = document.createElement('canvas');
  keepAliveCanvas.width = 16;
  keepAliveCanvas.height = 9;
  const keepAliveCtx = keepAliveCanvas.getContext('2d');
  let isPinching = false;
  let pinchCooldown = false;
  let cursorX = window.innerWidth / 2;
  let cursorY = window.innerHeight / 2;

  function detectMobileDevice() {
    const byWidth = window.matchMedia('(max-width: 900px)').matches;
    const byTouch = window.matchMedia('(pointer: coarse)').matches && window.innerWidth <= 1024;
    const byUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '');
    return byWidth || byTouch || byUA;
  }

  let isMobile = detectMobileDevice();
  document.body.classList.toggle('is-mobile', isMobile);

  function loadMediaPipeScripts() {
    if (isMobile || document.getElementById('mp-hands-script')) return;
    const s1 = document.createElement('script');
    s1.src = 'https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js';
    s1.crossOrigin = 'anonymous';
    const s2 = document.createElement('script');
    s2.id = 'mp-hands-script';
    s2.src = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands/hands.js';
    s2.crossOrigin = 'anonymous';
    document.head.appendChild(s1);
    document.head.appendChild(s2);
  }

  // ---------------------------------------------------------------------------
  // SIBI Fingerspelling
  // ---------------------------------------------------------------------------

  async function loadSibiModel() {
    try {
      const response = await fetch('/api/sibi/model');
      if (!response.ok) throw new Error('model unavailable');
      sibiModel = await response.json();
      const status = document.getElementById('sibi-status');
      if (status) status.textContent = 'MODEL SIBI SIAP · 24 HURUF STATIS';
    } catch (_) {
      sibiModel = null;
      const status = document.getElementById('sibi-status');
      if (status) status.textContent = 'MODEL SIBI TIDAK TERSEDIA · GUNAKAN KEYBOARD';
    }
  }

  function denseLayer(input, kernel, bias, relu) {
    const output = new Array(bias.length);
    for (let col = 0; col < bias.length; col++) {
      let val = bias[col];
      for (let row = 0; row < input.length; row++) val += input[row] * kernel[row][col];
      output[col] = relu ? Math.max(0, val) : val;
    }
    return output;
  }

  function classifySibi(landmarks) {
    if (!sibiModel || !landmarks || landmarks.length !== 21) return null;
    const xs = landmarks.map(p => p.x);
    const ys = landmarks.map(p => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const features = [];
    landmarks.forEach(p => features.push(p.x - minX, p.y - minY));
    const weights = sibiModel.layers;
    let values = denseLayer(features, weights[0], weights[1], true);
    const gamma = weights[2];
    const beta = weights[3];
    const mean = weights[4];
    const variance = weights[5];
    values = values.map((val, idx) => ((val - mean[idx]) / Math.sqrt(variance[idx] + 0.001)) * gamma[idx] + beta[idx]);
    values = denseLayer(values, weights[6], weights[7], true);
    values = denseLayer(values, weights[8], weights[9], false);
    const maxLogit = Math.max(...values);
    const probabilities = values.map(val => Math.exp(val - maxLogit));
    const total = probabilities.reduce((sum, val) => sum + val, 0);
    const best = probabilities.reduce((bestIdx, val, idx) => val > probabilities[bestIdx] ? idx : bestIdx, 0);
    return { letter: sibiModel.classes[best], confidence: probabilities[best] / total };
  }

  function resetThumbsUpState() {
    thumbsUpSince = 0;
    const btn = document.getElementById('name-done');
    if (btn) {
      btn.classList.remove('is-thumbs-holding');
      btn.style.setProperty('--thumbs-progress', '0');
    }
  }

  function resetPickerThumbsState() {
    pickerThumbsSince = 0;
    if (pickerThumbsTarget) {
      pickerThumbsTarget.classList.remove('is-thumbs-hover');
      pickerThumbsTarget = null;
    }
    const cBtn = document.getElementById('confirm-selection');
    if (cBtn) {
      cBtn.classList.remove('is-thumbs-holding');
      cBtn.style.setProperty('--thumbs-progress', '0');
    }
  }

  function resetResultThumbsState() {
    resultThumbsSince = 0;
    const rBtn = document.getElementById('start-over');
    if (rBtn) {
      rBtn.classList.remove('is-thumbs-holding');
      rBtn.style.setProperty('--thumbs-progress', '0');
    }
  }

  function isThumbsUpGesture(landmarks) {
    if (!landmarks || landmarks.length !== 21) return false;
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const wrist = landmarks[0];
    const thumbMcp = landmarks[2];
    const thumbIp = landmarks[3];
    const thumbTip = landmarks[4];
    const indexMcp = landmarks[5];
    const indexPip = landmarks[6];
    const indexTip = landmarks[8];
    const middleMcp = landmarks[9];

    const palmSize = dist(wrist, middleMcp);
    if (palmSize < 0.04) return false;

    // 1. Ibu jari mengarah lurus ke atas & terpisah jelas dari jari telunjuk (tidak tertukar dengan huruf SIBI 'A')
    const thumbPointingUp =
      thumbTip.y < thumbIp.y &&
      thumbIp.y < thumbMcp.y &&
      (thumbMcp.y - thumbTip.y) > 0.42 * palmSize &&
      thumbTip.y < Math.min(indexMcp.y, indexPip.y) - 0.16 * palmSize &&
      dist(thumbTip, indexPip) > 0.42 * palmSize &&
      dist(thumbTip, indexTip) > 0.42 * palmSize;
    if (!thumbPointingUp) return false;

    // 2. Keempat jari lainnya terlipat/mengepal (rotation-invariant, cocok untuk posisi jempol menyamping maupun tegak)
    const fingers = [
      [5, 6, 8],
      [9, 10, 12],
      [13, 14, 16],
      [17, 18, 20]
    ];
    let curledCount = 0;
    for (const [, pipIdx, tipIdx] of fingers) {
      const dTip = dist(landmarks[tipIdx], wrist);
      const dPip = dist(landmarks[pipIdx], wrist);
      if (dTip < dPip * 1.04) curledCount++;
    }
    return curledCount === 4;
  }

  function resetSibiPrediction(message) {
    sibiCandidate = '';
    sibiCandidateSince = 0;
    resetThumbsUpState();
    const conf = document.getElementById('sibi-confidence');
    const bar = document.getElementById('sibi-progress-bar');
    const hint = document.getElementById('sibi-confirm-hint');
    const status = document.getElementById('sibi-status');
    const cand = document.getElementById('sibi-candidate');
    if (cand) {
      cand.textContent = '—';
      cand.classList.remove('is-done-word');
    }
    if (conf) conf.textContent = 'Menunggu tangan';
    if (bar) bar.style.width = '0%';
    if (hint) hint.textContent = message || 'Tahan huruf SIBI 3 detik untuk konfirmasi';
    if (status) status.textContent = message || (sibiModel ? 'MODEL SIBI SIAP · MENUNGGU TANGAN' : 'MENUNGGU TANGAN');
  }

  function updateSibiPrediction(landmarks) {
    if (isMobile) return;
    const welcomeEl = document.getElementById('welcome-screen');
    const sibiGuideModalEl = document.getElementById('sibi-guide-modal');
    if (!welcomeEl || welcomeEl.hidden || (sibiGuideModalEl && !sibiGuideModalEl.hidden)) return;

    // Prioritaskan gestur Jempol untuk langsung menekan tombol DONE (tampilkan tulisan DONE tanpa emot)
    if (!thumbsUpCooldown && isThumbsUpGesture(landmarks)) {
      sibiCandidate = '';
      sibiCandidateSince = 0;
      const now = performance.now();
      if (!thumbsUpSince) thumbsUpSince = now;
      const progress = Math.min(1, (now - thumbsUpSince) / thumbsUpConfirmMs);
      const remainSec = Math.max(1, Math.ceil((1 - progress) * (thumbsUpConfirmMs / 1000)));

      const cand = document.getElementById('sibi-candidate');
      const conf = document.getElementById('sibi-confidence');
      const bar = document.getElementById('sibi-progress-bar');
      const hint = document.getElementById('sibi-confirm-hint');
      const status = document.getElementById('sibi-status');
      const btn = document.getElementById('name-done');

      if (cand) {
        cand.textContent = 'DONE';
        cand.classList.add('is-done-word');
      }
      if (conf) conf.textContent = 'GESTUR DONE';
      if (bar) bar.style.width = `${progress * 100}%`;
      if (status) status.textContent = 'DONE TERDETEKSI · TAHAN UNTUK LANJUT';
      if (hint) hint.textContent = progress >= 1
        ? 'DONE terkonfirmasi! Melanjutkan...'
        : `Tahan untuk DONE dalam ${remainSec} detik`;
      if (btn) {
        btn.classList.add('is-thumbs-holding');
        btn.style.setProperty('--thumbs-progress', progress.toFixed(3));
      }

      if (progress >= 1) {
        thumbsUpCooldown = true;
        resetThumbsUpState();
        setTimeout(() => { thumbsUpCooldown = false; }, 1500);
        notify('DONE terdeteksi! Lanjut ke kamera...');
        if (btn) btn.click();
      }
      return;
    }

    if (thumbsUpSince) resetThumbsUpState();
    if (!sibiModel) return;

    const prediction = classifySibi(landmarks);
    if (!prediction || prediction.confidence < sibiConfidenceThreshold) {
      resetSibiPrediction('TANGAN TERDETEKSI · POSISIKAN LEBIH JELAS');
      return;
    }

    if (prediction.letter === committedSibiPose) {
      document.getElementById('sibi-status').textContent = `HURUF ${prediction.letter} SUDAH MASUK · UBAH POSE UNTUK BERIKUTNYA`;
      return;
    }
    if (committedSibiPose) committedSibiPose = '';

    const now = performance.now();
    if (prediction.letter !== sibiCandidate) {
      sibiCandidate = prediction.letter;
      sibiCandidateSince = now;
    }
    const progress = Math.min(1, (now - sibiCandidateSince) / sibiConfirmMs);
    const candEl = document.getElementById('sibi-candidate');
    if (candEl) {
      candEl.textContent = prediction.letter;
      candEl.classList.remove('is-done-word');
    }
    document.getElementById('sibi-confidence').textContent = `${Math.round(prediction.confidence * 100)}% YAKIN`;
    document.getElementById('sibi-progress-bar').style.width = `${progress * 100}%`;
    document.getElementById('sibi-confirm-hint').textContent = progress >= 1
      ? 'Huruf masuk! Lepas sejenak sebelum huruf yang sama.'
      : `Tahan: masuk otomatis dalam ${Math.ceil((1 - progress) * 3)} detik`;
    document.getElementById('sibi-status').textContent = `TERDETEKSI HURUF ${prediction.letter}`;

    if (progress >= 1) {
      insertNameText(prediction.letter);
      committedSibiPose = prediction.letter;
      sibiCandidate = '';
      sibiCandidateSince = 0;
    }
  }

  // ---------------------------------------------------------------------------
  // Virtual Keyboard & Text Input
  // ---------------------------------------------------------------------------

  function insertNameText(text) {
    const input = document.getElementById('guest-name');
    if (isDefaultName) {
      input.value = '';
      isDefaultName = false;
    }
    const start = input.selectionStart || 0;
    const end = input.selectionEnd || 0;
    input.setRangeText(text, start, end, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }

  function setupPhysicalInputHandlers() {
    const input = document.getElementById('guest-name');
    if (!input) return;
    input.addEventListener('keydown', (e) => {
      // Clear default UNESA placeholder on first letter typed
      if (isDefaultName && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        input.value = '';
        isDefaultName = false;
      }
    });
    input.addEventListener('input', () => {
      if (input.value !== 'UNESA') {
        isDefaultName = false;
      }
    });
  }

  function buildVirtualKeyboard() {
    const keyboard = document.getElementById('virtual-keyboard');
    if (!keyboard) return;
    keyboard.replaceChildren();

    const rows = [
      ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
      ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
      ['Z', 'X', 'C', 'V', 'B', 'N', 'M']
    ];

    rows.forEach((letters, rowIdx) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'key-row' + (rowIdx === 1 ? ' key-row-mid' : rowIdx === 2 ? ' key-row-bot' : '');
      letters.forEach(letter => {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'letter-key';
        key.textContent = letter;
        key.addEventListener('click', (e) => {
          e.preventDefault();
          insertNameText(letter);
        });
        rowEl.appendChild(key);
      });
      keyboard.appendChild(rowEl);
    });

    // Control keys row: HAPUS, SPASI, BERSIHKAN
    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'key-row key-controls';

    const hapusBtn = document.createElement('button');
    hapusBtn.type = 'button';
    hapusBtn.className = 'function-key key-hapus';
    hapusBtn.textContent = 'HAPUS';
    hapusBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const input = document.getElementById('guest-name');
      if (isDefaultName) {
        input.value = '';
        isDefaultName = false;
        input.focus();
        return;
      }
      const start = input.selectionStart || 0;
      const end = input.selectionEnd || 0;
      if (start === end && start > 0) input.setSelectionRange(start - 1, end);
      input.setRangeText('', input.selectionStart, input.selectionEnd, 'end');
      input.focus();
    });

    const spasiBtn = document.createElement('button');
    spasiBtn.type = 'button';
    spasiBtn.className = 'function-key key-spasi';
    spasiBtn.textContent = 'SPASI';
    spasiBtn.addEventListener('click', (e) => {
      e.preventDefault();
      insertNameText(' ');
    });

    const bersihkanBtn = document.createElement('button');
    bersihkanBtn.type = 'button';
    bersihkanBtn.className = 'function-key key-bersihkan';
    bersihkanBtn.textContent = 'BERSIHKAN';
    bersihkanBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const input = document.getElementById('guest-name');
      input.value = '';
      isDefaultName = false;
      input.focus();
    });

    ctrlRow.appendChild(hapusBtn);
    ctrlRow.appendChild(spasiBtn);
    ctrlRow.appendChild(bersihkanBtn);
    keyboard.appendChild(ctrlRow);
  }

  function notify(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  // ---------------------------------------------------------------------------
  // ElevenLabs Voice Guide (Perintah Suara Tiap Section)
  // ---------------------------------------------------------------------------

  let voiceGuideReady = !!window.PIXORA_ELEVENLABS_READY;
  let voiceUserMuted = false;
  let activeTtsAudio = null;
  let pendingAutoplaySection = null;
  const ttsBlobCache = new Map();

  function stopActiveVoice() {
    if (activeTtsAudio) {
      try {
        activeTtsAudio.pause();
        activeTtsAudio.currentTime = 0;
      } catch (_) {}
      activeTtsAudio = null;
    }
  }

  function updateVoicePillUI() {
    if (!voicePill) return;
    const isOn = voiceGuideReady && !voiceUserMuted;
    voicePill.innerHTML = isOn ? '<i></i> SUARA: ON' : '<i></i> SUARA: OFF';
    voicePill.classList.toggle('is-muted', !isOn);
    voicePill.classList.toggle('active', isOn);
  }

  if (voicePill) {
    updateVoicePillUI();
    voicePill.addEventListener('click', () => {
      voiceUserMuted = !voiceUserMuted;
      if (voiceUserMuted) {
        stopActiveVoice();
        notify('Perintah suara dimatikan.');
      } else if (!voiceGuideReady) {
        notify('Isi ElevenLabs API Key di Panel ADMIN untuk mengaktifkan suara.');
      } else {
        notify('Perintah suara diaktifkan.');
      }
      updateVoicePillUI();
    });
  }

  const STATIC_VOICE_SECTIONS = new Set(['welcome', 'style', 'picker', 'processing', 'result']);
  const VOICE_PLAYBACK_RATE = 0.85;

  function applyVoicePlaybackRate(audio) {
    if (!audio) return;
    if ('preservesPitch' in audio) audio.preservesPitch = true;
    if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
    if ('mozPreservesPitch' in audio) audio.mozPreservesPitch = true;
    audio.defaultPlaybackRate = VOICE_PLAYBACK_RATE;
    audio.playbackRate = VOICE_PLAYBACK_RATE;
  }

  function playSectionVoice(section) {
    if (!section || !voiceGuideReady || voiceUserMuted || !STATIC_VOICE_SECTIONS.has(section)) return;
    stopActiveVoice();
    try {
      const fileName = isMobile ? `mobile_${section}.mp3` : `${section}.mp3`;
      const audio = new Audio(`/static/audio/${fileName}?v=2`);
      applyVoicePlaybackRate(audio);
      audio.addEventListener('loadedmetadata', () => applyVoicePlaybackRate(audio));
      audio.addEventListener('play', () => applyVoicePlaybackRate(audio));
      activeTtsAudio = audio;
      audio.play().catch((err) => {
        if (err && err.name === 'NotAllowedError') {
          pendingAutoplaySection = section;
        }
      });
    } catch (_) {}
  }

  // Jika browser memblokir autoplay suara sebelum klik pertama, putar otomatis saat interaksi pertama
  ['pointerdown', 'keydown'].forEach(evtName => {
    document.addEventListener(evtName, () => {
      if (pendingAutoplaySection && voiceGuideReady && !voiceUserMuted) {
        const sec = pendingAutoplaySection;
        pendingAutoplaySection = null;
        playSectionVoice(sec);
      }
    }, { passive: true });
  });

  // ---------------------------------------------------------------------------
  // Camera & Video Setup
  // ---------------------------------------------------------------------------

  function parkCameraInKeepAlive() {
    if (isMobile || !video || !cameraKeepAliveHost) return;
    if (video.parentElement !== cameraKeepAliveHost) {
      cameraKeepAliveHost.appendChild(video);
    }
    video.hidden = false;
    if (cameraStream) video.play().catch(() => {});
  }

  function startCameraKeepAliveWatchdog() {
    if (isMobile || cameraKeepAliveInterval) return;
    cameraKeepAliveInterval = setInterval(() => {
      if (document.hidden) return;
      const tracks = cameraStream ? cameraStream.getVideoTracks() : [];
      const vTrack = tracks[0] || null;
      if (!vTrack || vTrack.readyState === 'ended') {
        if (!cameraReconnecting) {
          cameraReconnecting = true;
          startCamera().finally(() => { cameraReconnecting = false; });
        }
        return;
      }
      if (vTrack.muted) {
        if (!cameraMutedSince) cameraMutedSince = Date.now();
        if ((Date.now() - cameraMutedSince) > 4000 && !cameraReconnecting) {
          cameraMutedSince = 0;
          cameraReconnecting = true;
          startCamera().finally(() => { cameraReconnecting = false; });
        }
      } else {
        cameraMutedSince = 0;
      }
      if (video && video.paused && cameraStream) {
        video.play().catch(() => {});
      }
      // Paksa konsumsi 1 frame kecil setiap 1 detik agar AVFoundation/UVC macOS selalu menarik gambar dari kamera & tidak pernah diskonek
      if (video && video.readyState >= 2 && keepAliveCtx) {
        try { keepAliveCtx.drawImage(video, 0, 0, 16, 9); } catch (_) {}
      }
    }, 1000);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && video && cameraStream) {
        video.play().catch(() => {});
      }
    });
  }

  async function startCamera() {
    const statusTitle = document.getElementById('camera-status-title');
    const statusMessage = document.getElementById('camera-status-message');
    const retryButton = document.getElementById('camera-retry');
    if (retryButton) retryButton.hidden = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (statusTitle) statusTitle.textContent = 'Akses kamera tidak tersedia';
      if (statusMessage) statusMessage.textContent = 'Buka aplikasi lewat localhost atau 127.0.0.1, lalu coba browser terbaru.';
      if (welcomeCameraPlaceholder) welcomeCameraPlaceholder.hidden = false;
      return;
    }
    try {
      // Stop previous tracks cleanly before re-opening (prevents macOS USB camera lockups)
      if (cameraStream) {
        cameraStream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
        cameraStream = null;
      }
      const videoConstraints = isMobile
        ? { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } }
        : isMac
          ? { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 30 } }
          : { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false
      });

      // Auto-reconnect jika kamera eksternal/USB di MacBook sempat putus sesaat
      const vTrack = cameraStream.getVideoTracks()[0];
      if (vTrack) {
        vTrack.onmute = () => {
          cameraMutedSince = Date.now();
        };
        vTrack.onunmute = () => {
          cameraMutedSince = 0;
          if (video) video.play().catch(() => {});
        };
        vTrack.onended = () => {
          console.warn('Camera track ended — scheduling auto-reconnect...');
          cameraStream = null;
          clearTimeout(cameraReconnectTimer);
          cameraReconnectTimer = setTimeout(() => {
            notify('Kamera terputus, menyambungkan ulang...');
            startCamera();
          }, 1200);
        };
      }

      // Pakai 1 elemen <video> saja (tidak menduplikasi stream ke #tracking-camera agar AVFoundation macOS stabil)
      video.srcObject = cameraStream;
      video.play().catch(err => console.warn('Camera preview notice:', err));
      video.hidden = false;
      startCameraKeepAliveWatchdog();
      if (welcomeCameraPlaceholder) welcomeCameraPlaceholder.hidden = true;
      if (placeholder) placeholder.hidden = true;
      if (!isMobile && !mediaPipeStarted) {
        mediaPipeStarted = true;
        initMediaPipeHands();
      }
    } catch (err) {
      video.hidden = true;
      const messages = {
        NotAllowedError: 'Izin kamera ditolak. Klik ikon kamera di bilah alamat, ubah izinnya menjadi Izinkan, lalu coba lagi.',
        PermissionDeniedError: 'Izin kamera ditolak. Izinkan kamera untuk situs ini dari ikon di bilah alamat.',
        NotFoundError: 'Kamera tidak ditemukan. Sambungkan atau aktifkan kamera, lalu coba lagi.',
        NotReadableError: 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut, lalu coba lagi.',
        AbortError: 'Kamera gagal dimulai. Periksa koneksi kamera lalu coba lagi.',
        SecurityError: 'Browser memblokir akses kamera. Buka halaman melalui localhost atau 127.0.0.1.'
      };
      const errMsg = messages[err.name] || `Kesalahan kamera (${err.name || 'tidak diketahui'}). Periksa izin dan sambungan kamera.`;
      if (statusTitle) statusTitle.textContent = 'Kamera belum bisa dibuka';
      if (statusMessage) statusMessage.textContent = errMsg;
      if (retryButton) retryButton.hidden = false;
      if (welcomeCameraPlaceholder) welcomeCameraPlaceholder.hidden = false;
      if (placeholder) {
        placeholder.hidden = false;
        const pStrong = placeholder.querySelector('strong');
        const pSpan = placeholder.querySelector('span:not(.camera-icon)');
        if (pStrong) pStrong.textContent = 'Kamera belum bisa dibuka (ketuk untuk coba lagi)';
        if (pSpan) pSpan.textContent = errMsg;
      }
    }
  }

  document.getElementById('camera-retry')?.addEventListener('click', startCamera);
  placeholder?.addEventListener('click', () => { if (!cameraStream) startCamera(); });

  // Modal Panduan SIBI (A-Z) di layar awal
  const sibiGuideModal = document.getElementById('sibi-guide-modal');
  const openSibiGuide = () => {
    if (!sibiGuideModal) return;
    resetSibiPrediction();
    sibiGuideModal.hidden = false;
  };
  const closeSibiGuide = () => {
    if (!sibiGuideModal) return;
    sibiGuideModal.hidden = true;
  };
  document.getElementById('btn-sibi-guide')?.addEventListener('click', openSibiGuide);
  document.getElementById('sibi-guide-close')?.addEventListener('click', closeSibiGuide);
  document.getElementById('sibi-guide-close-btn')?.addEventListener('click', closeSibiGuide);
  sibiGuideModal?.addEventListener('click', (e) => {
    if (e.target === sibiGuideModal) closeSibiGuide();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sibiGuideModal && !sibiGuideModal.hidden) {
      closeSibiGuide();
    }
  });

  // ---------------------------------------------------------------------------
  // Screen 1: "DONE" -> Move to Screen 2
  // ---------------------------------------------------------------------------

  const doneButton = document.getElementById('name-done');
  doneButton.addEventListener('click', () => {
    const nameInput = document.getElementById('guest-name');
    const desktopEmailInput = document.getElementById('desktop-guest-email');
    let val = nameInput.value.trim().replace(/\s+/g, ' ').slice(0, 32);
    const emailVal = desktopEmailInput ? desktopEmailInput.value.trim().slice(0, 96) : '';
    if (emailVal && (!emailVal.includes('@') || !emailVal.includes('.'))) {
      notify('Format email belum valid (contoh: nama@gmail.com), atau kosongkan jika tidak pakai email.');
      desktopEmailInput.focus();
      return;
    }
    if (!val) {
      val = emailVal ? emailVal.split('@')[0].slice(0, 32) : 'UNESA';
      nameInput.value = val;
    }
    isGuestMode = false;
    guestEmail = emailVal;
    guestName = val;
    guestGreeting.textContent = `Halo, ${guestName}`;
    updateAdminButtonVisibility();

    // Seamlessly move camera preview video into Screen 2 & resume play (penting di macOS)
    cameraFrame.prepend(video);
    video.hidden = !cameraStream;
    if (cameraStream) video.play().catch(() => {});
    placeholder.hidden = !!cameraStream;

    document.getElementById('welcome-screen').hidden = true;
    document.getElementById('photobooth-app').hidden = false;
    notify(`Selamat datang, ${guestName}! Silakan pilih gaya seni untuk mulai jepret.`);
    playSectionVoice('style');
  });

  document.getElementById('desktop-guest-btn')?.addEventListener('click', () => {
    isGuestMode = true;
    guestEmail = '';
    guestName = 'Guest';
    guestGreeting.textContent = 'Halo, Guest';

    cameraFrame.prepend(video);
    video.hidden = !cameraStream;
    placeholder.hidden = !!cameraStream;

    document.getElementById('welcome-screen').hidden = true;
    document.getElementById('photobooth-app').hidden = false;
    notify('Masuk sebagai Guest! Pilih gaya seni untuk mulai jepret.');
  });

  // ---------------------------------------------------------------------------
  // Screen 2: Style Selection & Immediate 5-Photo Burst Capture
  // ---------------------------------------------------------------------------

  function applyAiConfig(defaultModel, enabledModels) {
    const valid = ['qwen_bifrost', 'bonsai', 'qwen_colab'];
    let enabled = Array.isArray(enabledModels)
      ? enabledModels.map(m => String(m || '').trim().toLowerCase()).filter(m => valid.includes(m))
      : valid.slice();
    if (!enabled.length) enabled = valid.slice();

    let def = String(defaultModel || 'qwen_bifrost').trim().toLowerCase();
    if (!valid.includes(def)) def = enabled[0];

    // Desktop selalu pakai default AI dari admin; mobile pakai default AI (atau AI aktif pertama jika default disembunyikan)
    selectedAiModel = (!isMobile || enabled.includes(def)) ? def : enabled[0];

    const pills = document.querySelectorAll('.ai-pill');
    pills.forEach(p => {
      const ai = (p.dataset.ai || '').trim().toLowerCase();
      const isVisible = enabled.includes(ai);
      p.hidden = !isVisible;
      const isActive = ai === selectedAiModel;
      p.classList.toggle('active', isActive);
      p.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  function setupAiSelector() {
    const pills = document.querySelectorAll('.ai-pill');
    const cfg = window.PIXORA_AI_CONFIG || {};
    applyAiConfig(cfg.defaultModel || selectedAiModel, cfg.enabledModels);

    pills.forEach(pill => {
      pill.addEventListener('click', () => {
        if (captureSequenceActive) return;
        const ai = (pill.dataset.ai || '').trim();
        if (!ai) return;
        selectedAiModel = ai;
        pills.forEach(p => {
          const isActive = p === pill;
          p.classList.toggle('active', isActive);
          p.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
        notify(`AI render dipilih: ${pill.textContent.trim()}.`);
      });
    });
  }

  function setupStepSelector() {
    const pills = document.querySelectorAll('.step-pill');
    pills.forEach(pill => {
      pill.addEventListener('click', () => {
        if (captureSequenceActive) return;
        const val = parseInt(pill.dataset.steps, 10);
        if (!Number.isFinite(val) || val < 2 || val > 4) return;
        selectedSteps = val;
        pills.forEach(p => {
          const isActive = p === pill;
          p.classList.toggle('active', isActive);
          p.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
        notify(`Step dipilih: ${pill.textContent} (${selectedSteps} step render).`);
      });
    });
  }

  function setupStyleCards() {
    const styleCards = document.querySelectorAll('.style-card');
    const styleGrid = document.getElementById('style-grid');
    styleCards.forEach((card, idx) => {
      card.style.setProperty('--card-idx', idx);
      card.addEventListener('click', () => {
        if (captureSequenceActive) return;
        const styleId = card.dataset.style;
        const styleName = card.dataset.name || card.querySelector('.style-name')?.textContent || styleId;
        activeStyleId = styleId;
        activeStyleName = styleName;
        activeStyleFrameCategory = card.dataset.frameCategory || 'Eropa';
        selectedFrameId = '';

        styleCards.forEach(c => {
          c.classList.remove('selected', 'style-popping');
          c.setAttribute('aria-pressed', 'false');
        });
        card.classList.add('selected', 'style-popping');
        card.setAttribute('aria-pressed', 'true');

        if (isMobile) {
          if (styleGrid) styleGrid.classList.add('style-choosing');
          setTimeout(() => {
            card.classList.remove('style-popping');
            if (styleGrid) styleGrid.classList.remove('style-choosing');
            openMobileCameraStep();
          }, 260);
          return;
        }

        // Desktop/laptop: Immediately trigger 5-photo burst capture!
        startAutoBurstCapture();
      });
    });
  }

  function triggerMobileWebFullCapture() {
    if (captureSequenceActive) return;
    const camColumn = document.getElementById('camera-column');
    if (camColumn) {
      camColumn.classList.add('mobile-capture-fullscreen');
    }
    if (video && video.paused && cameraStream) {
      video.play().catch(() => {});
    }
    startAutoBurstCapture();
  }

  function setMobileStep(step) {
    document.body.dataset.mobileStep = step;
    const mobileWelcome = document.getElementById('mobile-welcome-screen');
    const appEl = document.getElementById('photobooth-app');
    const camTopbar = document.getElementById('mobile-camera-topbar');
    const camControls = document.getElementById('mobile-camera-controls');
    const camColumn = document.getElementById('camera-column');

    if (camColumn) camColumn.classList.remove('mobile-capture-fullscreen', 'mobile-manual-fullscreen');

    if (step === 'welcome') {
      if (mobileWelcome) mobileWelcome.hidden = false;
      if (appEl) appEl.hidden = true;
    } else if (step === 'style') {
      if (mobileWelcome) mobileWelcome.hidden = true;
      if (appEl) appEl.hidden = false;
      if (camTopbar) camTopbar.hidden = true;
      if (camControls) camControls.hidden = true;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      playSectionVoice('style');
    } else if (step === 'camera') {
      if (mobileWelcome) mobileWelcome.hidden = true;
      if (appEl) appEl.hidden = false;
      if (camTopbar) camTopbar.hidden = false;
      if (camControls) camControls.hidden = false;
      const pill = document.getElementById('mobile-active-style-pill');
      if (pill) pill.textContent = `Style: ${activeStyleName}`;
      if (video.parentElement !== cameraFrame) {
        cameraFrame.prepend(video);
      }
      video.hidden = !cameraStream;
      placeholder.hidden = !!cameraStream;
      if (!cameraStream) {
        startCamera();
      } else if (video.paused) {
        video.play().catch(() => {});
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function openMobileCameraStep() {
    setMobileStep('camera');
  }

  async function startAutoBurstCapture() {
    if (captureSequenceActive) return;
    captureSequenceActive = true;
    capturedPhotos = [];
    selectedForFrame.clear();
    shotCounter.textContent = `0 / ${maxPhotos}`;
    preview.hidden = true;
    video.hidden = !cameraStream;

    if (!isMobile) {
      isPinching = false;
      if (handCursor) {
        handCursor.style.display = 'none';
        handCursor.classList.remove('pinching');
      }
      document.body.classList.remove('hand-control-active');
      if (handPill) handPill.classList.remove('pinching');
      notify(`Gaya ${activeStyleName} dipilih! Bersiap di depan kamera...`);
      await new Promise(r => setTimeout(r, 150));
      document.body.classList.add('desktop-capture-fullscreen');
      await new Promise(r => setTimeout(r, 580));
    }

    try {
      const canvas = document.getElementById('capture-canvas');
      for (let shot = 1; shot <= maxPhotos; shot++) {
        // Countdown 3-2-1 (3 detik) untuk desktop dan mobile
        for (const num of ['3', '2', '1']) {
          countdown.textContent = num;
          countdown.hidden = false;
          countdown.style.animation = 'none';
          void countdown.offsetWidth;
          countdown.style.animation = '';
          await new Promise(r => setTimeout(r, 1000));
        }
        countdown.hidden = true;

        // Snap photo from video feed (keep higher detail on desktop; cap resolution on mobile/serverless to stay under 4.5MB)
        const srcW = video.videoWidth || (isMobile ? 960 : 1280);
        const srcH = video.videoHeight || 720;
        const maxCaptureW = isMobile ? 960 : 1600;
        const scale = srcW > maxCaptureW ? maxCaptureW / srcW : 1;
        canvas.width = Math.round(srcW * scale);
        canvas.height = Math.round(srcH * scale);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(-1, 0, 0, 1, canvas.width, 0); // mirror horizontally
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const jpegQuality = isMobile ? 0.88 : 0.94;
        const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', jpegQuality));
        if (!blob) throw new Error('Gagal mengambil frame foto.');

        capturedPhotos.push({
          blob,
          url: URL.createObjectURL(blob),
          name: `capture_${shot}.jpg`
        });

        shotCounter.textContent = `${shot} / ${maxPhotos}`;

        // Flash animation
        cameraFlash.classList.remove('active');
        void cameraFlash.offsetWidth;
        cameraFlash.classList.add('active');

        await new Promise(r => setTimeout(r, 600));
        cameraFlash.classList.remove('active');
      }

      // Finish burst capture: navigate directly to photo picker
      finishBurstToPicker();
    } catch (err) {
      notify(err.message || 'Gagal mengambil 5 foto.');
    } finally {
      captureSequenceActive = false;
      countdown.hidden = true;
      document.body.classList.remove('desktop-capture-fullscreen');
      document.querySelectorAll('.style-card.style-popping').forEach(c => c.classList.remove('style-popping'));
      const camColumn = document.getElementById('camera-column');
      if (camColumn) camColumn.classList.remove('mobile-capture-fullscreen', 'mobile-manual-fullscreen');
    }
  }

  function finishBurstToPicker() {
    if (isMobile) {
      document.body.dataset.mobileStep = 'picker';
    } else {
      // Pindahkan <video> ke keep-alive host (tidak display:none) agar kamera MacBook tetap aktif merekam di picker & result
      parkCameraInKeepAlive();
    }
    document.querySelector('.booth-grid').hidden = true;
    document.body.classList.remove('desktop-capture-fullscreen');
    const picker = document.getElementById('capture-picker');
    picker.hidden = false;
    renderCapturePicker();
    picker.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (!isMobile) {
      notify('Foto berhasil diambil! Pilih 3 foto terbaikmu untuk frame.');
    }
    playSectionVoice('picker');
  }

  // ---------------------------------------------------------------------------
  // Photo Picker (PILIH 3 FOTO) & Auto-Generate
  // ---------------------------------------------------------------------------

  function renderCapturePicker() {
    const grid = document.getElementById('capture-grid');
    grid.replaceChildren();

    capturedPhotos.forEach((photo, idx) => {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'capture-choice';
      if (selectedForFrame.has(idx)) choice.classList.add('selected');
      choice.innerHTML = `
        <img alt="Foto ${idx + 1}" src="${photo.url}">
        <span class="capture-number">0${idx + 1}</span>
        <span class="capture-check">✓</span>
      `;

      choice.addEventListener('click', () => {
        if (selectedForFrame.has(idx)) {
          selectedForFrame.delete(idx);
        } else if (selectedForFrame.size < framePhotoCount) {
          selectedForFrame.add(idx);
        } else {
          notify('Kamu sudah memilih 3 foto. Klik foto lain untuk mengganti.');
          return;
        }

        choice.classList.toggle('selected', selectedForFrame.has(idx));
        updatePickerStatus();
      });

      grid.appendChild(choice);
    });

    updatePickerStatus();
    renderFramePicker();
  }

  function renderFramePicker() {
    const section = document.getElementById('frame-picker-section');
    const grid = document.getElementById('frame-picker-grid');
    const badge = document.getElementById('frame-category-badge');
    if (!section || !grid) return;

    // Desktop: tidak ada pemilihan frame, backend memilih acak dari folder sesuai style
    if (!isMobile) {
      section.hidden = true;
      selectedFrameId = '';
      return;
    }

    const allFrames = window.PIXORA_FRAMES || {};
    let category = activeStyleFrameCategory || 'Eropa';
    let items = allFrames[category];
    if (!items || !items.length) {
      const firstKey = Object.keys(allFrames)[0];
      category = firstKey || category;
      items = firstKey ? allFrames[firstKey] : [];
    }
    if (!items || !items.length) {
      section.hidden = true;
      selectedFrameId = '';
      return;
    }

    section.hidden = false;
    if (badge) badge.textContent = category.toUpperCase();
    if (!items.some(f => f.id === selectedFrameId)) {
      selectedFrameId = items[0].id;
    }

    grid.replaceChildren();
    items.forEach(frame => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'frame-choice' + (frame.id === selectedFrameId ? ' selected' : '');
      btn.innerHTML = `
        <img src="${frame.url}" alt="${frame.label}" loading="lazy">
        <span class="frame-choice-label">${frame.label}</span>
        <span class="frame-choice-check">✓</span>
      `;
      btn.addEventListener('click', () => {
        selectedFrameId = frame.id;
        grid.querySelectorAll('.frame-choice').forEach(el => el.classList.remove('selected'));
        btn.classList.add('selected');
      });
      grid.appendChild(btn);
    });
  }

  function updatePickerStatus() {
    const count = selectedForFrame.size;
    const badge = document.getElementById('selection-count');
    const confirmBtn = document.getElementById('confirm-selection');
    badge.textContent = `${count} / ${framePhotoCount} DIPILIH`;

    if (count === framePhotoCount) {
      confirmBtn.disabled = false;
      confirmBtn.innerHTML = `<span>LANJUTKAN & PROSES SENI (${activeStyleName.toUpperCase()})</span> <span class="btn-arrow">&rarr;</span>`;
    } else {
      confirmBtn.disabled = true;
      confirmBtn.innerHTML = `<span>PILIH TEPAT 3 FOTO (${count}/3)</span> <span class="btn-arrow">&rarr;</span>`;
    }
  }

  const confirmBtn = document.getElementById('confirm-selection');

  confirmBtn.addEventListener('click', () => {
    if (selectedForFrame.size !== framePhotoCount) {
      notify('Silakan pilih tepat 3 foto.');
      return;
    }
    // Directly submit to generate artwork with style selected upfront
    submitCaptureJob();
  });

  // ---------------------------------------------------------------------------
  // Generate & Poll Artwork
  // ---------------------------------------------------------------------------

  async function submitCaptureJob() {
    skipWaitingCurrentJob = false;
    document.getElementById('capture-picker').hidden = true;
    playSectionVoice('processing');
    document.getElementById('result-section').hidden = true;
    const bar = document.getElementById('progress-bar');
    const pctLabel = document.getElementById('processing-pct');
    if (bar) bar.style.width = '0%';
    if (pctLabel) pctLabel.textContent = '0%';
    document.getElementById('processing-phase').textContent = `Memproses 5 foto dengan gaya ${activeStyleName}...`;
    const emailNote = document.getElementById('processing-email-note');
    const skipSub = document.getElementById('skip-loading-sub');
    if (emailNote) {
      if (isGuestMode) {
        emailNote.textContent = 'TUNGGU HASIL DI SINI — TOMBOL QR DRIVE & UPLOAD INSTAGRAM TERSEDIA SETELAH SELESAI';
      } else if (guestEmail) {
        emailNote.textContent = `LINK GOOGLE DRIVE AKAN DIKIRIM OTOMATIS KE ${guestEmail.toUpperCase()}`;
      } else {
        emailNote.textContent = 'TUNGGU HASIL DI SINI ATAU LEWATI KE PEMILIHAN STYLE';
      }
    }
    if (skipSub) {
      skipSub.textContent = isGuestMode
        ? 'Mode Guest: tunggu di sini agar bisa langsung scan QR Drive & Upload Instagram'
        : 'Hasil render server otomatis dikirim ke email Google-mu';
    }
    processing.hidden = false;

    try {
      const form = new FormData();
      capturedPhotos.forEach((photo, idx) => {
        form.append('photos', photo.blob, photo.name || `capture_${idx + 1}.jpg`);
      });
      form.append('style', activeStyleId);
      if (selectedFrameId) form.append('frame', selectedFrameId);
      form.append('ai_model', selectedAiModel);
      form.append('steps', String(selectedSteps));
      form.append('selected', Array.from(selectedForFrame).sort((a, b) => a - b).join(','));
      form.append('guest_name', guestName);
      form.append('guest_email', guestEmail);
      if (nesamateSession) {
        form.append('nesamate_token', nesamateSession.token || '');
        if (nesamateSession.visitor_id != null) form.append('nesamate_visitor_id', String(nesamateSession.visitor_id));
        if (nesamateSession.post_id != null) form.append('nesamate_post_id', String(nesamateSession.post_id));
      }

      const res = await fetch('/api/captures', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memulai pemrosesan foto.');

      currentJobId = data.job_id;
      if (skipWaitingCurrentJob) {
        skippedJobIds.add(data.job_id);
        return;
      }
      if (data.status === 'done') {
        renderCompletedJob(data.job_id, data);
      } else {
        pollJob(data.job_id);
      }
    } catch (err) {
      if (skipWaitingCurrentJob) return;
      processing.hidden = true;
      document.getElementById('capture-picker').hidden = false;
      notify(err.message || 'Terjadi kesalahan saat memproses foto.');
    }
  }

  document.getElementById('skip-loading-btn')?.addEventListener('click', () => {
    skipWaitingCurrentJob = true;
    if (currentJobId) skippedJobIds.add(currentJobId);
    processing.hidden = true;
    const targetEmail = guestEmail || 'email Google kamu';
    notify(`Render berjalan di server! Link Google Drive akan dikirim ke ${targetEmail}.`);
    resetForAnotherPhotoSession();
  });

  function withCacheBust(url) {
    return url && !url.startsWith('data:') ? `${url}?t=${Date.now()}` : url;
  }

  function renderCompletedJob(jobId, job) {
    if (skippedJobIds.has(jobId) || skipWaitingCurrentJob) return;
    currentJobId = jobId;
    currentZipUrl = job.zip_url || `/results/${jobId}/studio-sela-semua-karya.zip`;
    currentStoryUrl = job.story_url || null;
    currentDriveUrl = job.drive_url || '';
    currentQrBase64 = job.qr_base64 || null;

    const gifSrc = withCacheBust(job.gif_url);
    document.getElementById('gif-image').src = gifSrc;
    const gifDl = document.getElementById('gif-download-btn');
    if (gifDl) {
      gifDl.href = gifSrc || '#';
      gifDl.hidden = !gifSrc;
    }

    const mp4El = document.getElementById('mp4-video');
    const mp4Dl = document.getElementById('mp4-download-btn');
    if (mp4El) {
      if (job.mp4_url) {
        const mp4Src = withCacheBust(job.mp4_url);
        mp4El.src = mp4Src;
        mp4El.load();
        mp4El.closest('.deliverable-card')?.removeAttribute('hidden');
        if (mp4Dl) {
          mp4Dl.href = mp4Src;
          mp4Dl.hidden = false;
        }
      } else {
        mp4El.removeAttribute('src');
        mp4El.closest('.deliverable-card')?.setAttribute('hidden', '');
        if (mp4Dl) mp4Dl.hidden = true;
      }
    }

    const frameSrc = withCacheBust(job.frame_url);
    document.getElementById('frame-image').src = frameSrc;
    const frameDl = document.getElementById('frame-download-btn');
    if (frameDl) {
      frameDl.href = frameSrc || '#';
      frameDl.hidden = !frameSrc;
    }

    const nobgEl = document.getElementById('frame-nobg-image');
    const nobgDl = document.getElementById('frame-nobg-download-btn');
    if (nobgEl) {
      if (job.frame_nobg_url) {
        const nobgSrc = withCacheBust(job.frame_nobg_url);
        nobgEl.src = nobgSrc;
        nobgEl.closest('.deliverable-card')?.removeAttribute('hidden');
        if (nobgDl) {
          nobgDl.href = nobgSrc;
          nobgDl.hidden = false;
        }
      } else {
        nobgEl.closest('.deliverable-card')?.setAttribute('hidden', '');
        if (nobgDl) nobgDl.hidden = true;
      }
    }
    document.getElementById('result-style-name').textContent = job.style;

    const emailBanner = document.getElementById('result-email-banner');
    const lateEmailBox = document.getElementById('desktop-late-email-box');
    const lateEmailInput = document.getElementById('result-guest-email');
    const sentTo = job.email_sent_to || guestEmail;
    if (emailBanner) {
      if (sentTo) {
        emailBanner.textContent = `✓ Link Google Drive otomatis dikirim ke ${sentTo}`;
        emailBanner.hidden = false;
      } else {
        emailBanner.hidden = true;
      }
    }
    if (lateEmailBox) {
      const showLateBox = !isMobile && !sentTo;
      lateEmailBox.hidden = !showLateBox;
      if (showLateBox && lateEmailInput) lateEmailInput.value = '';
    }

    // Tampilkan kartu QR Google Drive langsung di samping strip pada desktop
    const inlineQrCard = document.getElementById('desktop-inline-qr-card');
    if (inlineQrCard) {
      if (!isMobile) {
        inlineQrCard.hidden = false;
        loadDesktopInlineQr();
      } else {
        inlineQrCard.hidden = true;
      }
    }

    processing.hidden = true;
    const btnIg = document.getElementById('btn-upload-ig');
    const btnDrive = document.getElementById('btn-upload-drive');
    const btnIgLabel = btnIg ? btnIg.querySelector('span') : null;
    const btnDriveLabel = btnDrive ? btnDrive.querySelector('span') : null;
    if (isMobile) {
      document.body.dataset.mobileStep = 'result';
    }
    if (isGuestMode && isMobile) {
      if (btnDrive) btnDrive.hidden = false;
      if (btnIg) btnIg.hidden = false;
      if (btnDriveLabel) btnDriveLabel.textContent = 'QR GOOGLE DRIVE';
      if (btnIgLabel) btnIgLabel.textContent = 'UPLOAD INSTAGRAM';
    } else if (isMobile) {
      if (btnIg) btnIg.hidden = false;
      if (btnDrive) btnDrive.hidden = true;
      if (btnIgLabel) btnIgLabel.textContent = 'BAGIKAN KE INSTAGRAM STORY';
    } else {
      if (btnIg) btnIg.hidden = true;
      if (btnDrive) btnDrive.hidden = true;
    }
    document.getElementById('result-section').hidden = false;
    playSectionVoice('result');
    // Pastikan event "completed" terkirim ke NesaMate sebelum user klik tombol kembali
    reportNesaMateCompleted(jobId);
    // Getarkan HP fisik saat render selesai di mobile
    if (isMobile && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate([180, 90, 260]); } catch (_) {}
    }
    if (!isMobile) {
      notify(isGuestMode
        ? 'Karyamu sudah siap! Gunakan QR Google Drive atau Upload Instagram.'
        : 'Karyamu sudah siap! Link Google Drive juga dikirim ke emailmu.');
    }
  }

  async function pollJob(jobId) {
    if (skippedJobIds.has(jobId) || skipWaitingCurrentJob) return;
    try {
      const res = await fetch(`/api/jobs/${jobId}`);
      if (skippedJobIds.has(jobId) || skipWaitingCurrentJob) return;
      const job = await res.json();
      if (!res.ok) throw new Error(job.error || 'Sesi tidak ditemukan.');

      if (job.status === 'error') throw new Error(job.error || 'Proses foto gagal.');

      if (job.status === 'done') {
        renderCompletedJob(jobId, job);
        return;
      }

      const pct = job.progress || 0;
      const bar = document.getElementById('progress-bar');
      const pctLabel = document.getElementById('processing-pct');
      const phaseLabel = document.getElementById('processing-phase');
      if (bar) bar.style.width = `${pct}%`;
      if (pctLabel) pctLabel.textContent = `${pct}%`;
      if (phaseLabel) phaseLabel.textContent = job.phase || 'Sedang melukis karya seni...';

      setTimeout(() => pollJob(jobId), 1500);
    } catch (err) {
      processing.hidden = true;
      document.getElementById('capture-picker').hidden = false;
      notify(err.message || 'Gagal memproses hasil foto.');
    }
  }

  // ---------------------------------------------------------------------------
  // Instagram Story + Google Drive Upload — Dual QR Code Modal
  // ---------------------------------------------------------------------------

  const qrModal = document.getElementById('qr-modal');
  const qrCloseBtn = document.getElementById('qr-close');
  const qrTakeAgainBtn = document.getElementById('qr-take-again');

  // Helpers: show/hide individual panel states
  function showIgLoading()  { document.getElementById('qr-ig-loading')?.removeAttribute('hidden'); document.getElementById('qr-ig-image-wrap')?.setAttribute('hidden',''); document.getElementById('qr-ig-error')?.setAttribute('hidden',''); }
  function showIgQr(src)    { document.getElementById('qr-ig-loading')?.setAttribute('hidden',''); const w=document.getElementById('qr-ig-image-wrap'); if(w){w.removeAttribute('hidden'); document.getElementById('qr-ig-img').src=src;} }
  function showIgError(msg) { document.getElementById('qr-ig-loading')?.setAttribute('hidden',''); document.getElementById('qr-ig-image-wrap')?.setAttribute('hidden',''); const e=document.getElementById('qr-ig-error'); if(e){e.textContent=msg; e.removeAttribute('hidden');} }

  function showDriveLoading()  { document.getElementById('qr-drive-loading')?.removeAttribute('hidden'); document.getElementById('qr-drive-image-wrap')?.setAttribute('hidden',''); document.getElementById('qr-drive-error')?.setAttribute('hidden',''); document.getElementById('qr-setup-notice')?.setAttribute('hidden',''); }
  function showDriveQr(src)    { document.getElementById('qr-drive-loading')?.setAttribute('hidden',''); const w=document.getElementById('qr-drive-image-wrap'); if(w){w.removeAttribute('hidden'); document.getElementById('qr-drive-img').src=src;} }
  function showDriveError(msg, isSetup) { document.getElementById('qr-drive-loading')?.setAttribute('hidden',''); document.getElementById('qr-drive-image-wrap')?.setAttribute('hidden',''); if(isSetup){ document.getElementById('qr-setup-notice')?.removeAttribute('hidden'); } else { const e=document.getElementById('qr-drive-error'); if(e){e.textContent=msg; e.removeAttribute('hidden');} } }

  async function doIgUpload() {
    showIgLoading();
    try {
      const res = await fetch(`/api/jobs/${currentJobId}/upload-ig`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success && data.qr_base64) {
        showIgQr(data.qr_base64);
      } else {
        showIgError(data.error || 'Gagal upload ke Instagram.');
        notify(data.error || 'Gagal upload ke Instagram Story.');
      }
    } catch (err) {
      showIgError('Gagal upload ke Instagram: ' + err.message);
      notify('Gagal upload ke Instagram: ' + err.message);
    }
  }

  async function loadDesktopInlineQr() {
    const loadingEl = document.getElementById('desktop-inline-qr-loading');
    const imgEl = document.getElementById('desktop-inline-qr-img');
    const errEl = document.getElementById('desktop-inline-qr-error');
    if (!imgEl) return;

    if (currentQrBase64) {
      imgEl.src = currentQrBase64;
      imgEl.hidden = false;
      if (loadingEl) loadingEl.hidden = true;
      if (errEl) errEl.hidden = true;
      return;
    }

    imgEl.hidden = true;
    if (errEl) errEl.hidden = true;
    if (loadingEl) loadingEl.hidden = false;

    if (!currentJobId) return;
    try {
      const res = await fetch(`/api/jobs/${currentJobId}/upload-drive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_url: currentDriveUrl || '' }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.qr_base64) {
        currentQrBase64 = data.qr_base64;
        if (data.drive_url) currentDriveUrl = data.drive_url;
        imgEl.src = data.qr_base64;
        imgEl.hidden = false;
        if (loadingEl) loadingEl.hidden = true;
      } else {
        if (loadingEl) loadingEl.hidden = true;
        if (errEl) {
          errEl.textContent = data.message || data.error || 'QR Drive belum tersedia.';
          errEl.hidden = false;
        }
      }
    } catch (err) {
      if (loadingEl) loadingEl.hidden = true;
      if (errEl) {
        errEl.textContent = 'Gagal memuat QR Drive.';
        errEl.hidden = false;
      }
    }
  }

  document.getElementById('desktop-inline-qr-card')?.addEventListener('click', openQrModal);

  async function doDriveUpload() {
    if (currentQrBase64) {
      showDriveQr(currentQrBase64);
      return;
    }
    showDriveLoading();
    try {
      const res = await fetch(`/api/jobs/${currentJobId}/upload-drive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_url: currentDriveUrl || '' }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.qr_base64) {
        currentQrBase64 = data.qr_base64;
        if (data.drive_url) currentDriveUrl = data.drive_url;
        showDriveQr(data.qr_base64);
      } else {
        showDriveError(data.message || data.error || 'Gagal upload ke Drive.', !!data.needs_setup);
        notify(data.message || data.error || 'Gagal upload ke Google Drive.');
      }
    } catch (err) {
      showDriveError('Gagal upload ke Google Drive: ' + err.message, false);
      notify('Gagal upload ke Google Drive: ' + err.message);
    }
  }

  async function buildStory1080x1920Blob(frameSrc) {
    if (currentStoryUrl) {
      try {
        const res = await fetch(withCacheBust(currentStoryUrl));
        if (res.ok) return await res.blob();
      } catch (_) {}
    }
    // Client-side fallback: compose 1080x1920 with blurred version of the frame as background
    const res = await fetch(frameSrc);
    const srcBlob = await res.blob();
    const imgUrl = URL.createObjectURL(srcBlob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      const W = 1080;
      const H = 1920;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');

      // Blurred cover background
      const bgScale = Math.max(W / img.width, H / img.height);
      const bgW = img.width * bgScale;
      const bgH = img.height * bgScale;
      ctx.save();
      ctx.filter = 'blur(34px)';
      ctx.drawImage(img, (W - bgW) / 2, (H - bgH) / 2, bgW, bgH);
      ctx.restore();

      // Subtle dark scrim so sharp foreground pops
      ctx.fillStyle = 'rgba(18, 18, 18, 0.22)';
      ctx.fillRect(0, 0, W, H);

      // Centered sharp frame
      const fgScale = Math.min((W - 96) / img.width, (H - 160) / img.height);
      const fgW = img.width * fgScale;
      const fgH = img.height * fgScale;
      ctx.drawImage(img, (W - fgW) / 2, (H - fgH) / 2, fgW, fgH);

      const outBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
      return outBlob || srcBlob;
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  async function shareFrameToInstagramStory() {
    const frameImg = document.getElementById('frame-image');
    const src = frameImg ? frameImg.src : '';
    if (!src) {
      notify('Gambar frame belum siap.');
      return;
    }
    try {
      const blob = await buildStory1080x1920Blob(src);
      const file = new File([blob], 'pixora-story-1080x1920.jpg', { type: 'image/jpeg' });

      // Web Share API Level 2 (Android Chrome & iOS Safari):
      // Pilih "Instagram -> Stories" untuk langsung membuka aplikasi Instagram di mode edit Story!
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'Pixora Story',
        });
        return;
      }

      // Fallback jika browser tidak mendukung file share: simpan foto 1080x1920 & buka kamera Story Instagram
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'pixora-story-1080x1920.jpg';
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (isMobile) {
        setTimeout(() => {
          window.location.href = 'instagram://story-camera';
        }, 450);
      } else {
        notify('Frame Story 1080×1920 siap diunggah ke Instagram!');
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (isMobile) window.location.href = 'instagram://story-camera';
    }
  }

  function openQrModal() {
    if (!currentJobId && !currentQrBase64) return;
    if (qrModal) qrModal.hidden = false;
    if (currentQrBase64) {
      showDriveQr(currentQrBase64);
    } else {
      doDriveUpload();
    }
  }

  document.getElementById('btn-upload-ig')?.addEventListener('click', () => {
    if (isMobile || isGuestMode) {
      shareFrameToInstagramStory();
    } else {
      openQrModal();
    }
  });
  document.getElementById('btn-upload-drive')?.addEventListener('click', openQrModal);

  document.getElementById('btn-send-result-email')?.addEventListener('click', async () => {
    const input = document.getElementById('result-guest-email');
    const btn = document.getElementById('btn-send-result-email');
    const box = document.getElementById('desktop-late-email-box');
    const banner = document.getElementById('result-email-banner');
    const emailVal = input ? input.value.trim() : '';
    if (!emailVal || !emailVal.includes('@') || !emailVal.includes('.')) {
      notify('Masukkan alamat email yang valid (contoh: nama@gmail.com).');
      input?.focus();
      return;
    }
    if (!currentJobId) return;
    if (btn) { btn.disabled = true; btn.textContent = 'MENGIRIM...'; }
    try {
      const res = await fetch(`/api/jobs/${currentJobId}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailVal,
          drive_url: currentDriveUrl,
          guest_name: guestName,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal mengirim email.');
      guestEmail = emailVal;
      if (data.drive_url) currentDriveUrl = data.drive_url;
      if (box) box.hidden = true;
      hideResultEmailKeyboard();
      if (banner) {
        banner.textContent = `✓ Link Google Drive berhasil dikirim ke ${emailVal}`;
        banner.hidden = false;
      }
      notify(`Link Google Drive berhasil dikirim ke ${emailVal}!`);
    } catch (err) {
      notify('Gagal mengirim email: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'KIRIM EMAIL'; }
    }
  });

  // ---------------------------------------------------------------------------
  // Floating Virtual Email Keyboard (Desktop Result Screen)
  // ---------------------------------------------------------------------------

  function hideResultEmailKeyboard() {
    const dock = document.getElementById('result-email-vk-dock');
    if (dock) dock.hidden = true;
  }

  function setupResultEmailKeyboard() {
    const input = document.getElementById('result-guest-email');
    const dock = document.getElementById('result-email-vk-dock');
    const keysHost = document.getElementById('result-email-vk-keys');
    const closeBtn = document.getElementById('result-email-vk-close');
    const sendBtn = document.getElementById('btn-send-result-email');
    if (!input || !dock || !keysHost) return;

    function insertEmailChar(text) {
      const val = input.value || '';
      // Avoid duplicate @gmail.com if already ends with it
      if (text === '@gmail.com' && val.toLowerCase().endsWith('@gmail.com')) {
        input.focus();
        return;
      }
      input.value = (val + text).slice(0, 96);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    }

    const rows = [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '_'],
      ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
      ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '@'],
      ['z', 'x', 'c', 'v', 'b', 'n', 'm', '.', 'HAPUS'],
      ['@gmail.com', 'BERSIHKAN', 'KIRIM EMAIL'],
    ];

    keysHost.replaceChildren();
    rows.forEach(rowKeys => {
      const rowEl = document.createElement('div');
      rowEl.className = 'email-vk-row';
      rowKeys.forEach(label => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'email-vk-key';
        if (label === 'HAPUS' || label === 'BERSIHKAN') btn.classList.add('email-vk-key--wide');
        else if (label === '@gmail.com') btn.classList.add('email-vk-key--accent');
        else if (label === 'KIRIM EMAIL') btn.classList.add('email-vk-key--send');
        btn.textContent = label;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          if (label === 'HAPUS') {
            input.value = (input.value || '').slice(0, -1);
            input.focus();
          } else if (label === 'BERSIHKAN') {
            input.value = '';
            input.focus();
          } else if (label === 'KIRIM EMAIL') {
            hideResultEmailKeyboard();
            sendBtn?.click();
          } else {
            insertEmailChar(label);
          }
        });
        rowEl.appendChild(btn);
      });
      keysHost.appendChild(rowEl);
    });

    const openDock = () => {
      if (isMobile) return;
      dock.hidden = false;
    };

    input.addEventListener('focus', openDock);
    input.addEventListener('click', openDock);
    closeBtn?.addEventListener('click', hideResultEmailKeyboard);

    document.addEventListener('pointerdown', (e) => {
      if (dock.hidden) return;
      if (dock.contains(e.target) || e.target === input || e.target === sendBtn) return;
      hideResultEmailKeyboard();
    });
  }

  if (qrCloseBtn && qrModal) {
    qrCloseBtn.addEventListener('click', () => {
      qrModal.hidden = true;
    });
  }

  // ---------------------------------------------------------------------------
  // Restart / Reset
  // ---------------------------------------------------------------------------

  function enterMobileDirectMode() {
    guestName = 'UNESA';
    if (guestGreeting) guestGreeting.textContent = 'Halo, Sobat Seni';
    if (handPill) handPill.hidden = true;
    if (handCursor) handCursor.style.display = 'none';
    document.getElementById('welcome-screen').hidden = true;
    setMobileStep('welcome');
  }

  // Supabase Google OAuth Login (Mobile)
  let supabaseClient = null;
  function getSupabaseClient() {
    if (supabaseClient) return supabaseClient;
    const cfg = window.PIXORA_SUPABASE || {};
    if (window.supabase && cfg.url && cfg.anonKey) {
      supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey);
    }
    return supabaseClient;
  }

  function applySupabaseUserSession(user) {
    if (!user || nesamateSession) return;
    const email = (user.email || '').trim();
    const meta = user.user_metadata || {};
    const displayName = (meta.full_name || meta.name || (email ? email.split('@')[0] : '') || 'Sobat Pixora').trim().slice(0, 32);
    isGuestMode = false;
    guestEmail = email;
    guestName = displayName;
    if (guestGreeting) guestGreeting.textContent = `Halo, ${guestName}`;
    updateAdminButtonVisibility();
    if (isMobile && document.body.dataset.mobileStep === 'welcome') {
      setMobileStep('style');
      notify(`Halo, ${guestName}! Login Google berhasil.`);
    }
  }

  async function initSupabaseGoogleAuth() {
    const client = getSupabaseClient();
    const googleBtn = document.getElementById('mobile-google-login-btn');
    if (googleBtn) {
      googleBtn.addEventListener('click', async () => {
        const sb = getSupabaseClient();
        if (!sb) {
          notify('SUPABASE_URL & SUPABASE_ANON_KEY belum diisi di .env / Vercel. Gunakan Login as Guest dulu.');
          return;
        }
        googleBtn.disabled = true;
        try {
          const { error } = await sb.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo: window.location.origin + window.location.pathname },
          });
          if (error) throw error;
        } catch (err) {
          googleBtn.disabled = false;
          notify('Gagal login Google: ' + (err.message || err));
        }
      });
    }
    if (!client) return;
    try {
      const { data } = await client.auth.getSession();
      if (data && data.session && data.session.user) {
        applySupabaseUserSession(data.session.user);
      }
      client.auth.onAuthStateChange((_event, session) => {
        if (session && session.user) {
          applySupabaseUserSession(session.user);
        }
      });
    } catch (err) {
      console.warn('Supabase session check notice:', err);
    }
  }

  document.getElementById('mobile-guest-btn')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const content = document.getElementById('mobile-welcome-content');
    isGuestMode = true;
    guestEmail = '';
    guestName = 'Guest';
    if (guestGreeting) guestGreeting.textContent = 'Halo, Guest';

    if (btn.classList.contains('is-starting')) return;
    btn.classList.add('is-starting');
    if (content) content.classList.add('is-leaving');
    setTimeout(() => {
      btn.classList.remove('is-starting');
      if (content) content.classList.remove('is-leaving');
      setMobileStep('style');
    }, 260);
  });

  document.getElementById('mobile-back-style-btn')?.addEventListener('click', () => {
    if (captureSequenceActive) return;
    setMobileStep('style');
  });

  document.getElementById('mobile-shutter-btn')?.addEventListener('click', () => {
    triggerMobileWebFullCapture();
  });

  function resetForAnotherPhotoSession() {
    capturedPhotos.forEach(p => URL.revokeObjectURL(p.url));
    capturedPhotos = [];
    selectedForFrame.clear();
    shotCounter.textContent = `0 / ${maxPhotos}`;

    document.getElementById('result-section').hidden = true;
    document.getElementById('capture-picker').hidden = true;
    if (qrModal) qrModal.hidden = true;
    hideResultEmailKeyboard();
    document.body.classList.remove('desktop-capture-fullscreen');
    document.querySelector('.booth-grid').hidden = false;

    // Reset styles selection
    document.querySelectorAll('.style-card').forEach(c => {
      c.classList.remove('selected', 'style-popping');
      c.setAttribute('aria-pressed', 'false');
    });

    if (isMobile) {
      setMobileStep('style');
      return;
    }

    // Keep user on Screen 2 (Style Selection & Camera) on desktop/laptop
    if (video && cameraFrame && video.parentElement !== cameraFrame) {
      cameraFrame.prepend(video);
    }
    if (video) {
      video.hidden = !cameraStream;
      if (cameraStream) video.play().catch(() => {});
    }
    if (placeholder) placeholder.hidden = !!cameraStream;
    document.getElementById('welcome-screen').hidden = true;
    document.getElementById('photobooth-app').hidden = false;
    playSectionVoice('style');
  }

  document.getElementById('start-over').addEventListener('click', resetForAnotherPhotoSession);
  if (qrTakeAgainBtn) {
    qrTakeAgainBtn.addEventListener('click', resetForAnotherPhotoSession);
  }

  // ---------------------------------------------------------------------------
  // MediaPipe Hands & Full-Page Virtual Mouse Cursor
  // ---------------------------------------------------------------------------

  if (handPill) {
    handPill.style.cursor = 'pointer';
    handPill.title = 'Klik untuk mengaktifkan / menonaktifkan Kontrol Tangan';
    handPill.addEventListener('click', () => {
      handControlEnabled = !handControlEnabled;
      handPill.innerHTML = handControlEnabled ? '<i></i> KONTROL TANGAN' : '<i></i> KONTROL TANGAN: OFF';
      if (!handControlEnabled) {
        isPinching = false;
        if (handCursor) handCursor.style.display = 'none';
        document.body.classList.remove('hand-control-active');
        handPill.classList.remove('active', 'pinching');
        notify('Kontrol tangan dimatikan (lebih ringan untuk MacBook).');
      } else {
        notify('Kontrol tangan diaktifkan.');
      }
    });
  }

  function initMediaPipeHands() {
    if (typeof Hands === 'undefined') {
      console.warn('MediaPipe Hands not yet loaded, retrying in 400ms...');
      setTimeout(initMediaPipeHands, 400);
      return;
    }

    try {
      const hands = new Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
      });

      hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 0,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5
      });

      hands.onResults(onHandResults);

      // Throttle ~12.5 FPS di macOS (80ms) dan ~15 FPS di Windows (66ms) agar tidak lag / putus kamera USB
      const minIntervalMs = isMac ? 80 : 66;
      let lastSentAt = 0;
      let isBusy = false;

      async function sendFrame(now) {
        const resultEl = document.getElementById('result-section');
        const onResultScreen = !!(resultEl && !resultEl.hidden);
        const shouldPause =
          !handControlEnabled ||
          document.hidden ||
          captureSequenceActive ||
          (processing && !processing.hidden);

        const activeInterval = onResultScreen ? Math.max(minIntervalMs, 110) : minIntervalMs;
        if (!shouldPause && !isBusy && (now - lastSentAt) >= activeInterval) {
          const source = video && video.readyState >= 2 && !video.paused ? video : null;
          if (source) {
            isBusy = true;
            lastSentAt = now;
            try {
              await hands.send({ image: source });
            } catch (err) {
              console.error('Hands send error:', err);
            } finally {
              isBusy = false;
            }
          }
        }
        requestAnimationFrame(sendFrame);
      }

      requestAnimationFrame(sendFrame);
    } catch (e) {
      console.error('Failed to init MediaPipe Hands:', e);
    }
  }

  function updatePickerThumbsGesture(thumbsDetected) {
    if (isMobile) return;
    const pickerEl = document.getElementById('capture-picker');
    if (!pickerEl || pickerEl.hidden) {
      if (pickerThumbsSince || pickerThumbsTarget) resetPickerThumbsState();
      return;
    }

    if (!thumbsDetected || pickerThumbsCooldown) {
      if (pickerThumbsSince || pickerThumbsTarget) resetPickerThumbsState();
      return;
    }

    const now = performance.now();

    // Jika 3 foto sudah terpilih: tahan jempol 2 detik untuk langsung konfirmasi & proses seni
    if (selectedForFrame.size === framePhotoCount) {
      if (pickerThumbsTarget) {
        pickerThumbsTarget.classList.remove('is-thumbs-hover');
        pickerThumbsTarget = null;
      }
      if (!pickerThumbsSince) pickerThumbsSince = now;
      const progress = Math.min(1, (now - pickerThumbsSince) / thumbsUpConfirmMs);
      const cBtn = document.getElementById('confirm-selection');
      if (cBtn && !cBtn.disabled) {
        cBtn.classList.add('is-thumbs-holding');
        cBtn.style.setProperty('--thumbs-progress', progress.toFixed(3));
        if (progress >= 1) {
          pickerThumbsCooldown = true;
          resetPickerThumbsState();
          setTimeout(() => { pickerThumbsCooldown = false; }, 1500);
          notify('3 foto dikonfirmasi! Memproses hasil seni...');
          cBtn.click();
        }
      }
      return;
    }

    // Jika masih memilih foto (< 3): arahkan kursor ke foto + acungkan jempol 0.75 detik untuk memilih foto tersebut
    const hoveredEl = document.elementFromPoint(cursorX, cursorY);
    const choiceEl = hoveredEl ? hoveredEl.closest('.capture-choice') : null;
    if (!choiceEl) {
      resetPickerThumbsState();
      return;
    }

    if (pickerThumbsTarget !== choiceEl) {
      if (pickerThumbsTarget) pickerThumbsTarget.classList.remove('is-thumbs-hover');
      pickerThumbsTarget = choiceEl;
      pickerThumbsTarget.classList.add('is-thumbs-hover');
      pickerThumbsSince = now;
    }

    const selectProgress = Math.min(1, (now - pickerThumbsSince) / pickerSelectThumbsMs);
    if (selectProgress >= 1) {
      const targetToClick = pickerThumbsTarget;
      pickerThumbsCooldown = true;
      resetPickerThumbsState();
      setTimeout(() => { pickerThumbsCooldown = false; }, 900);
      if (targetToClick) targetToClick.click();
    }
  }

  function resetToWelcomeScreenWithoutReload() {
    capturedPhotos.forEach(p => URL.revokeObjectURL(p.url));
    capturedPhotos = [];
    selectedForFrame.clear();
    shotCounter.textContent = `0 / ${maxPhotos}`;

    currentJobId = null;
    currentZipUrl = null;
    currentStoryUrl = null;
    currentDriveUrl = '';
    currentQrBase64 = null;
    skipWaitingCurrentJob = false;

    guestName = 'UNESA';
    guestEmail = '';
    isDefaultName = true;
    const nameInput = document.getElementById('guest-name');
    const desktopEmailInput = document.getElementById('desktop-guest-email');
    const lateEmailInput = document.getElementById('result-guest-email');
    if (nameInput) nameInput.value = 'UNESA';
    if (desktopEmailInput) desktopEmailInput.value = '';
    if (lateEmailInput) lateEmailInput.value = '';
    if (guestGreeting) guestGreeting.textContent = 'Halo, Sobat Seni';

    document.getElementById('result-section').hidden = true;
    document.getElementById('capture-picker').hidden = true;
    if (qrModal) qrModal.hidden = true;
    hideResultEmailKeyboard();
    document.body.classList.remove('desktop-capture-fullscreen');
    document.querySelector('.booth-grid').hidden = false;

    document.querySelectorAll('.style-card').forEach(c => {
      c.classList.remove('selected', 'style-popping');
      c.setAttribute('aria-pressed', 'false');
    });

    // Pindahkan <video> kembali ke layar awal TANPA mematikan/restart cameraStream agar kamera MacBook tidak pernah diskonek
    if (video && welcomeCameraFrame && video.parentElement !== welcomeCameraFrame) {
      welcomeCameraFrame.prepend(video);
    }
    if (video) {
      video.hidden = !cameraStream;
      if (cameraStream) video.play().catch(() => {});
    }
    if (welcomeCameraPlaceholder) welcomeCameraPlaceholder.hidden = !!cameraStream;

    document.getElementById('photobooth-app').hidden = true;
    document.getElementById('welcome-screen').hidden = false;
    resetSibiPrediction();
    resetPickerThumbsState();
    resetResultThumbsState();
    playSectionVoice('welcome');

    // Beri jeda cooldown 1.5 detik sebelum gestur jempol di layar awal aktif lagi
    thumbsUpCooldown = true;
    setTimeout(() => {
      thumbsUpCooldown = false;
      resultThumbsTriggered = false;
    }, 1500);
  }

  function updateResultThumbsGesture(thumbsDetected) {
    if (isMobile) return;
    const resultEl = document.getElementById('result-section');
    if (!resultEl || resultEl.hidden) {
      if (resultThumbsSince) resetResultThumbsState();
      return;
    }

    if (!thumbsDetected || resultThumbsTriggered) {
      if (resultThumbsSince) resetResultThumbsState();
      return;
    }

    const now = performance.now();
    if (!resultThumbsSince) resultThumbsSince = now;
    const progress = Math.min(1, (now - resultThumbsSince) / thumbsUpConfirmMs);
    const rBtn = document.getElementById('start-over');
    if (rBtn) {
      rBtn.classList.add('is-thumbs-holding');
      rBtn.style.setProperty('--thumbs-progress', progress.toFixed(3));
    }

    if (progress >= 1) {
      resultThumbsTriggered = true;
      resetResultThumbsState();
      notify('Sesi selesai! Kembali ke halaman awal...');
      resetToWelcomeScreenWithoutReload();
    }
  }

  function onHandResults(results) {
    if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0) {
      isPinching = false;
      committedSibiPose = '';
      resetSibiPrediction();
      resetPickerThumbsState();
      resetResultThumbsState();
      if (handCursor) handCursor.style.display = 'none';
      if (handCursor) handCursor.classList.remove('pinching');
      document.body.classList.remove('hand-control-active');
      if (handPill) handPill.classList.remove('active', 'pinching');
      return;
    }

    if (handPill) handPill.classList.add('active');
    document.body.classList.add('hand-control-active');

    const landmarks = results.multiHandLandmarks[0];
    const thumbsDetected = !isMobile && isThumbsUpGesture(landmarks);
    updateSibiPrediction(landmarks);
    updatePickerThumbsGesture(thumbsDetected);
    updateResultThumbsGesture(thumbsDetected);

    const thumbTip = landmarks[4];
    const indexTip = landmarks[8];
    const dx = thumbTip.x - indexTip.x;
    const dy = thumbTip.y - indexTip.y;
    const distance = Math.hypot(dx, dy);
    const pinchDetected = distance < 0.075;

    if (pinchDetected && !isPinching) {
      isPinching = true;
      if (handCursor) handCursor.classList.add('pinching');
      if (handPill) handPill.classList.add('pinching');
      triggerPinchClick(cursorX, cursorY);
    } else if (!pinchDetected && isPinching) {
      isPinching = false;
      if (handCursor) handCursor.classList.remove('pinching');
      if (handPill) handPill.classList.remove('pinching');
    }

    // Map hand position across the entire browser viewport (1920x1080)
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    const handZoneStart = 0.05;
    const handZoneRange = 0.90;

    if (!pinchDetected && !thumbsDetected) {
      const normX = clamp01((thumbTip.x - handZoneStart) / handZoneRange);
      const normY = clamp01((thumbTip.y - handZoneStart) / handZoneRange);

      // Inverted X because webcam is mirrored
      const rawX = (1 - normX) * window.innerWidth;
      const rawY = normY * window.innerHeight;

      // Exponential smoothing for natural jitter-free motion
      cursorX += (rawX - cursorX) * 0.22;
      cursorY += (rawY - cursorY) * 0.22;
    }

    if (handCursor) {
      handCursor.style.display = 'block';
      handCursor.style.left = `${cursorX}px`;
      handCursor.style.top = `${cursorY}px`;
    }
  }

  function triggerPinchClick(x, y) {
    if (pinchCooldown) return;
    pinchCooldown = true;
    setTimeout(() => { pinchCooldown = false; }, 320);

    const el = document.elementFromPoint(x, y);
    if (!el) return;

    const clickable = el.closest('button, .style-card, .capture-choice, a, input, [role="button"]');
    const target = clickable || el;

    const mouseInit = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: x,
      clientY: y
    };

    target.dispatchEvent(new MouseEvent('mousedown', mouseInit));
    target.dispatchEvent(new MouseEvent('mouseup', mouseInit));
    if (clickable) {
      clickable.click();
      clickable.style.transform = 'scale(0.94)';
      setTimeout(() => { clickable.style.transform = ''; }, 160);
    } else {
      target.dispatchEvent(new MouseEvent('click', mouseInit));
    }
  }

  let nesamateCompletePromise = null;
  const reportedNesaJobs = new Set();

  function applyNesaMateUser(user) {
    if (!user || !user.valid) return;
    nesamateSession = user;
    isGuestMode = false;
    guestEmail = user.email || '';
    guestName = (user.display_name || (guestEmail ? guestEmail.split('@')[0] : '') || 'Sobat Pixora').slice(0, 32);
    if (guestGreeting) guestGreeting.textContent = `Halo, ${guestName}`;
    updateAdminButtonVisibility();

    const nameInput = document.getElementById('guest-name');
    if (nameInput) nameInput.value = guestName;

    if (isMobile) {
      setMobileStep('style');
    } else {
      if (video && cameraFrame && video.parentElement !== cameraFrame) {
        cameraFrame.prepend(video);
      }
      if (video) video.hidden = !cameraStream;
      if (placeholder) placeholder.hidden = !!cameraStream;
      document.getElementById('welcome-screen').hidden = true;
      document.getElementById('photobooth-app').hidden = false;
    }
  }

  function reportNesaMateCompleted(jobId) {
    let user = nesamateSession;
    if (!user) {
      try {
        const raw = sessionStorage.getItem('pixora_nesa_user');
        if (raw) user = JSON.parse(raw);
      } catch (_) {}
    }
    if (!user || user.visitor_id == null) return Promise.resolve();
    const key = `${user.visitor_id}-${jobId || 'done'}`;
    if (reportedNesaJobs.has(key)) return nesamateCompletePromise || Promise.resolve();
    reportedNesaJobs.add(key);

    const startTs = Number(sessionStorage.getItem('pixora_start_ts') || Date.now());
    const duration_s = Math.max(1, Math.round((Date.now() - startTs) / 1000));
    nesamateCompletePromise = fetch('/api/nesamate/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        visitor_id: user.visitor_id,
        score: 100,
        duration_s,
        job_id: jobId || String(Date.now()),
      }),
    }).catch(() => {});
    return nesamateCompletePromise;
  }

  // Pastikan event completed selesai terkirim sebelum berpindah ke Mode Berpetualang NesaMate
  document.querySelectorAll('a[href^="https://nesamate.vercel.app"]').forEach(link => {
    link.addEventListener('click', async (e) => {
      if (nesamateCompletePromise) {
        e.preventDefault();
        try { await Promise.race([nesamateCompletePromise, new Promise(r => setTimeout(r, 2500))]); } catch (_) {}
        window.location.href = link.href;
      }
    });
  });

  async function verifyNesaMateTokenFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const token = (params.get('t') || '').trim();
    if (!token) {
      // Pulihkan sesi NesaMate dari sessionStorage jika user refresh halaman di tab yang sama
      try {
        const raw = sessionStorage.getItem('pixora_nesa_user');
        if (raw) {
          const saved = JSON.parse(raw);
          if (saved && saved.valid && saved.visitor_id != null) {
            applyNesaMateUser(saved);
          }
        }
      } catch (_) {}
      return;
    }

    notify('Memverifikasi sesi NesaMate...');
    try {
      const res = await fetch('/api/nesamate/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        notify(data.error || 'Token NesaMate tidak valid. Silakan login manual atau sebagai Guest.');
        return;
      }

      const userObj = {
        valid: true,
        token,
        visitor_id: data.visitor_id,
        post_id: data.post_id,
        display_name: data.display_name || '',
        email: data.email || '',
      };
      try {
        sessionStorage.setItem('pixora_nesa_user', JSON.stringify(userObj));
        sessionStorage.setItem('pixora_start_ts', String(Date.now()));
      } catch (_) {}

      // Bersihkan ?t=... dari URL bar setelah verifikasi & event started terkirim
      if (window.history && window.history.replaceState) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }

      applyNesaMateUser(userObj);
      notify(`Halo, ${guestName}! Login NesaMate berhasil.`);
    } catch (_) {
      notify('Gagal verifikasi NesaMate. Kamu tetap bisa login manual atau sebagai Guest.');
    }
  }

  // ---------------------------------------------------------------------------
  // Admin Dashboard (Ubah API Colab langsung tanpa push GitHub)
  // ---------------------------------------------------------------------------

  function getAdminHeaderEmail() {
    if (guestEmail) return guestEmail;
    if (!isMobile) {
      const allowed = Array.isArray(window.PIXORA_ADMIN_EMAILS) ? window.PIXORA_ADMIN_EMAILS : [];
      return allowed[0] || 'putrasatriositumeang@gmail.com';
    }
    return '';
  }

  function updateAdminButtonVisibility() {
    const adminBtn = document.getElementById('admin-open-btn');
    if (!adminBtn) return;
    if (!isMobile) {
      adminBtn.hidden = false;
      return;
    }
    const allowed = Array.isArray(window.PIXORA_ADMIN_EMAILS) ? window.PIXORA_ADMIN_EMAILS : [];
    const current = (guestEmail || '').trim().toLowerCase();
    adminBtn.hidden = !(current && allowed.includes(current));
  }

  function setupAdminDashboard() {
    const openBtn = document.getElementById('admin-open-btn');
    const modal = document.getElementById('admin-modal');
    const closeBtn = document.getElementById('admin-close-btn');
    const form = document.getElementById('admin-config-form');
    const defaultAiSelect = document.getElementById('admin-default-ai');
    const enableColabCb = document.getElementById('admin-enable-qwen-colab');
    const enableQwenLabCb = document.getElementById('admin-enable-qwen-bifrost');
    const enableBonsaiCb = document.getElementById('admin-enable-bonsai');
    const bifrostInput = document.getElementById('admin-bifrost-url');
    const apiKeyInput = document.getElementById('admin-api-key');
    const qwenModelInput = document.getElementById('admin-qwen-model');
    const bonsaiModelInput = document.getElementById('admin-bonsai-model');
    const apiInput = document.getElementById('admin-api-url');
    const healthInput = document.getElementById('admin-health-url');
    const colabModelInput = document.getElementById('admin-colab-model');
    const gasInput = document.getElementById('admin-gas-url');
    const musicFolderInput = document.getElementById('admin-music-folder');
    const sbConfigUrlInput = document.getElementById('admin-sb-config-url');
    const sbConfigKeyInput = document.getElementById('admin-sb-config-key');
    const sbCopySqlBtn = document.getElementById('admin-copy-sql-btn');
    const sbMigrateBtn = document.getElementById('admin-migrate-sb-btn');
    const sbMigrateStatusEl = document.getElementById('admin-sb-migrate-status');
    const sbAuthUrlInput = document.getElementById('admin-sb-auth-url');
    const sbAuthKeyInput = document.getElementById('admin-sb-auth-key');
    const nesamateUrlInput = document.getElementById('admin-nesamate-url');
    const elEnabledCb = document.getElementById('admin-elevenlabs-enabled');
    const renderModeSelect = document.getElementById('admin-render-mode');
    const stepsInput = document.getElementById('admin-steps');
    const gridWInput = document.getElementById('admin-grid-w');
    const gridHInput = document.getElementById('admin-grid-h');
    const pinWrap = document.getElementById('admin-pin-wrap');
    const pinInput = document.getElementById('admin-pin');
    const statusEl = document.getElementById('admin-health-status');
    const qwenStatusEl = document.getElementById('admin-qwen-health-status');
    const bonsaiStatusEl = document.getElementById('admin-bonsai-health-status');
    const noteEl = document.getElementById('admin-storage-note');
    const checkBtn = document.getElementById('admin-check-health-btn');
    const checkQwenBtn = document.getElementById('admin-check-qwen-btn');
    const checkBonsaiBtn = document.getElementById('admin-check-bonsai-btn');
    const saveBtn = document.getElementById('admin-save-btn');
    if (!openBtn || !modal) return;

    updateAdminButtonVisibility();

    const SECRET_MASK = '*****';
    const qwenHealthLabelEl = document.getElementById('admin-qwen-health-label');
    const bonsaiHealthLabelEl = document.getElementById('admin-bonsai-health-label');
    const colabHealthLabelEl = document.getElementById('admin-colab-health-label');
    const labelQwenLabEl = document.getElementById('admin-label-qwen-bifrost');
    const labelBonsaiEl = document.getElementById('admin-label-bonsai');
    const labelColabEl = document.getElementById('admin-label-qwen-colab');

    function setSecretInput(inp, realVal) {
      if (!inp) return;
      const clean = String(realVal || '').trim();
      inp.dataset.realValue = clean;
      inp.value = clean ? SECRET_MASK : '';
    }

    function getSecretInput(inp) {
      if (!inp) return '';
      const cur = (inp.value || '').trim();
      if (cur === SECRET_MASK) return (inp.dataset.realValue || '').trim();
      return cur;
    }

    function shortModelName(modelId, fallback) {
      const raw = String(modelId || '').trim();
      if (!raw) return fallback;
      const tail = raw.split('/').filter(Boolean).pop() || raw;
      return tail.length > 28 ? tail.slice(0, 28) : tail;
    }

    function syncDynamicAiLabels() {
      const m1 = shortModelName(qwenModelInput?.value, 'Qwen 2.1');
      const m2 = shortModelName(bonsaiModelInput?.value, 'Bonsai 4B');
      const m3 = shortModelName(colabModelInput?.value, 'Qwen 2.1 Turbo');

      if (qwenHealthLabelEl) qwenHealthLabelEl.textContent = `SERVER LAB · ${m1.toUpperCase()}`;
      if (bonsaiHealthLabelEl) bonsaiHealthLabelEl.textContent = `SERVER LAB · ${m2.toUpperCase()}`;
      if (colabHealthLabelEl) colabHealthLabelEl.textContent = `GOOGLE COLAB · ${m3.toUpperCase()}`;

      if (defaultAiSelect) {
        const opt1 = defaultAiSelect.querySelector('option[value="qwen_bifrost"]');
        const opt2 = defaultAiSelect.querySelector('option[value="bonsai"]');
        const opt3 = defaultAiSelect.querySelector('option[value="qwen_colab"]');
        if (opt1) opt1.textContent = `Server Lab / Bifrost (${m1})`;
        if (opt2) opt2.textContent = `Server Lab / Bifrost (${m2})`;
        if (opt3) opt3.textContent = `Google Colab (${m3})`;
      }

      if (labelQwenLabEl) labelQwenLabEl.textContent = `${m1} (Lab)`;
      if (labelBonsaiEl) labelBonsaiEl.textContent = `${m2} (Lab)`;
      if (labelColabEl) labelColabEl.textContent = `${m3} (Colab)`;

      const pill1 = document.querySelector('.ai-pill[data-ai="qwen_bifrost"]');
      const pill2 = document.querySelector('.ai-pill[data-ai="bonsai"]');
      const pill3 = document.querySelector('.ai-pill[data-ai="qwen_colab"]');
      if (pill1) pill1.textContent = m1;
      if (pill2) pill2.textContent = m2;
      if (pill3) pill3.textContent = m3;
    }

    [qwenModelInput, bonsaiModelInput, colabModelInput].forEach(el => {
      el?.addEventListener('input', syncDynamicAiLabels);
    });

    async function loadAdminConfig() {
      try {
        const res = await fetch('/api/admin/config', {
          headers: { 'x-admin-email': getAdminHeaderEmail() },
        });
        const cfg = await res.json();
        if (!res.ok) throw new Error(cfg.error || 'Akses ditolak.');
        if (defaultAiSelect) defaultAiSelect.value = cfg.DEFAULT_AI_MODEL || 'qwen_bifrost';
        const enabledList = String(cfg.ENABLED_AI_MODELS || 'qwen_bifrost,bonsai,qwen_colab')
          .split(',')
          .map(s => s.trim().toLowerCase())
          .filter(Boolean);
        if (enableColabCb) enableColabCb.checked = enabledList.includes('qwen_colab');
        if (enableQwenLabCb) enableQwenLabCb.checked = enabledList.includes('qwen_bifrost');
        if (enableBonsaiCb) enableBonsaiCb.checked = enabledList.includes('bonsai');
        setSecretInput(bifrostInput, cfg.BIFROST_API_URL || '');
        setSecretInput(apiKeyInput, cfg.IMAGE_API_KEY || '');
        if (qwenModelInput) qwenModelInput.value = cfg.QWEN_BIFROST_MODEL || '';
        if (bonsaiModelInput) bonsaiModelInput.value = cfg.BONSAI_IMAGE_MODEL || '';
        setSecretInput(apiInput, cfg.IMAGE_API_URL || '');
        setSecretInput(healthInput, cfg.IMAGE_HEALTH_URL || '');
        if (colabModelInput) colabModelInput.value = cfg.COLAB_IMAGE_MODEL || '';
        setSecretInput(gasInput, cfg.GAS_WEBHOOK_URL || '');
        setSecretInput(musicFolderInput, cfg.MUSIC_GDRIVE_FOLDER_ID || '');
        setSecretInput(sbConfigUrlInput, cfg.SUPABASE_URL || '');
        setSecretInput(sbConfigKeyInput, cfg.SUPABASE_ANON_KEY || '');
        if (sbMigrateStatusEl) {
          if (cfg.supabase_configured && cfg.SUPABASE_URL) {
            sbMigrateStatusEl.className = 'admin-health-status is-ok';
            sbMigrateStatusEl.textContent = 'TERHUBUNG · *****';
          } else {
            sbMigrateStatusEl.className = 'admin-health-status';
            sbMigrateStatusEl.textContent = 'Belum terhubung ke Supabase';
          }
        }
        setSecretInput(sbAuthUrlInput, cfg.SUPABASE_AUTH_URL || '');
        setSecretInput(sbAuthKeyInput, cfg.SUPABASE_AUTH_ANON_KEY || '');
        setSecretInput(nesamateUrlInput, cfg.NESAMATE_API_BASE || '');
        if (elEnabledCb) elEnabledCb.checked = (cfg.ELEVENLABS_ENABLED || 'true') !== 'false';
        if (renderModeSelect) renderModeSelect.value = (cfg.IMAGE_API_MODE || 'grid').toLowerCase() === 'single' ? 'single' : 'grid';
        if (stepsInput) stepsInput.value = cfg.BONSAI_API_STEPS || '4';
        if (gridWInput) gridWInput.value = cfg.IMAGE_API_GRID_WIDTH || '1152';
        if (gridHInput) gridHInput.value = cfg.IMAGE_API_GRID_HEIGHT || '768';
        if (pinWrap) pinWrap.hidden = !cfg.pin_required;
        syncDynamicAiLabels();
        if (noteEl) {
          if (!cfg.is_vercel) {
            noteEl.textContent = 'Mode Lokal: perubahan langsung disimpan permanen ke file .env dan langsung aktif.';
          } else if (cfg.supabase_configured) {
            noteEl.textContent = 'Mode Vercel + Supabase: perubahan disimpan ke tabel pixora_config di Supabase & langsung aktif ke semua pengunjung tanpa push GitHub.';
          } else {
            noteEl.textContent = 'Mode Vercel (tanpa Supabase): perubahan langsung aktif di memori server saat ini. Untuk permanen di semua instance Vercel tanpa push GitHub, isi SUPABASE_URL & SUPABASE_ANON_KEY.';
          }
        }
      } catch (err) {
        notify('Gagal memuat konfigurasi admin: ' + err.message);
      }
    }

    async function checkLabModelHealth(target, targetEl, labelName, modelInputEl) {
      if (!targetEl) return;
      targetEl.className = 'admin-health-status';
      targetEl.textContent = `Mengecek ${labelName}...`;
      try {
        const res = await fetch('/api/admin/check-health', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-email': getAdminHeaderEmail() },
          body: JSON.stringify({
            target,
            api_url: getSecretInput(bifrostInput),
            api_key: getSecretInput(apiKeyInput),
            model: modelInputEl ? modelInputEl.value.trim() : '',
          }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          const shortModel = (data.matched_model || labelName).split('/').pop();
          targetEl.className = 'admin-health-status is-ok';
          targetEl.textContent = `ONLINE · ${shortModel} · ${data.latency_ms}ms`;
        } else {
          targetEl.className = 'admin-health-status is-err';
          targetEl.textContent = `OFFLINE · ${data.error || 'HTTP ' + (data.status_code || res.status)}`;
        }
      } catch (err) {
        targetEl.className = 'admin-health-status is-err';
        targetEl.textContent = 'OFFLINE · Tidak terjangkau';
      }
    }

    const checkQwenLabHealth = () => checkLabModelHealth('qwen_lab', qwenStatusEl, shortModelName(qwenModelInput?.value, 'Qwen 2.1'), qwenModelInput);
    const checkBonsaiLabHealth = () => checkLabModelHealth('bonsai_lab', bonsaiStatusEl, shortModelName(bonsaiModelInput?.value, 'Bonsai 4B'), bonsaiModelInput);

    async function checkHealth() {
      if (!statusEl) return;
      statusEl.className = 'admin-health-status';
      statusEl.textContent = 'Mengecek Google Colab...';
      try {
        const res = await fetch('/api/admin/check-health', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-email': getAdminHeaderEmail() },
          body: JSON.stringify({
            target: 'colab',
            health_url: getSecretInput(healthInput),
            api_url: getSecretInput(apiInput),
          }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          const gpu = (data.health && data.health.gpu) || 'GPU';
          const batch = (data.health && data.health.max_batch) || 1;
          statusEl.className = 'admin-health-status is-ok';
          statusEl.textContent = `ONLINE · ${gpu} (batch=${batch}) · ${data.latency_ms}ms`;
        } else {
          statusEl.className = 'admin-health-status is-err';
          statusEl.textContent = `OFFLINE · ${data.error || 'HTTP ' + (data.status_code || res.status)}`;
        }
      } catch (err) {
        statusEl.className = 'admin-health-status is-err';
        statusEl.textContent = 'OFFLINE · Tidak terjangkau';
      }
    }

    // Mask seluruh field API jadi tepat 5 bintang (*****), tidak bisa disalin/cut/drag, tapi bisa langsung tempel baru
    modal.querySelectorAll('.admin-secret-input').forEach(inp => {
      inp.addEventListener('copy', (e) => e.preventDefault());
      inp.addEventListener('cut', (e) => e.preventDefault());
      inp.addEventListener('dragstart', (e) => e.preventDefault());
      inp.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && ['c', 'x'].includes(e.key.toLowerCase())) {
          e.preventDefault();
          return;
        }
        if (inp.value === SECRET_MASK && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) {
          inp.value = '';
          inp.dataset.realValue = '';
        }
      });
      inp.addEventListener('input', () => {
        if (inp.value !== SECRET_MASK) {
          inp.dataset.realValue = inp.value.trim();
        }
      });
      inp.addEventListener('blur', () => {
        if ((inp.dataset.realValue || '').trim()) {
          inp.value = SECRET_MASK;
        }
      });
      inp.addEventListener('paste', (e) => {
        const text = (e.clipboardData || window.clipboardData)?.getData('text');
        if (typeof text === 'string') {
          e.preventDefault();
          setSecretInput(inp, text);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    });

    // Auto-fill IMAGE_HEALTH_URL saat admin paste IMAGE_API_URL
    apiInput?.addEventListener('input', () => {
      const val = getSecretInput(apiInput).split(',')[0].trim();
      if (healthInput && val.includes('/v1/chat/completions')) {
        setSecretInput(healthInput, val.split('/v1/chat/completions')[0].replace(/\/$/, '') + '/health');
      }
    });

    openBtn.addEventListener('click', async () => {
      modal.hidden = false;
      await loadAdminConfig();
      checkQwenLabHealth();
      checkBonsaiLabHealth();
      checkHealth();
    });
    closeBtn?.addEventListener('click', () => { modal.hidden = true; });
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
    checkBtn?.addEventListener('click', checkHealth);
    checkQwenBtn?.addEventListener('click', checkQwenLabHealth);
    checkBonsaiBtn?.addEventListener('click', checkBonsaiLabHealth);

    function collectAdminPayload() {
      const chosenEnabled = [];
      if (enableQwenLabCb?.checked) chosenEnabled.push('qwen_bifrost');
      if (enableBonsaiCb?.checked) chosenEnabled.push('bonsai');
      if (enableColabCb?.checked) chosenEnabled.push('qwen_colab');
      const chosenDefault = defaultAiSelect?.value || chosenEnabled[0] || 'qwen_bifrost';
      return {
        chosenEnabled,
        chosenDefault,
        payload: {
          DEFAULT_AI_MODEL: chosenDefault,
          ENABLED_AI_MODELS: chosenEnabled.join(','),
          BIFROST_API_URL: getSecretInput(bifrostInput),
          IMAGE_API_KEY: getSecretInput(apiKeyInput),
          QWEN_BIFROST_MODEL: qwenModelInput?.value.trim() || '',
          BONSAI_IMAGE_MODEL: bonsaiModelInput?.value.trim() || '',
          IMAGE_API_URL: getSecretInput(apiInput),
          IMAGE_HEALTH_URL: getSecretInput(healthInput),
          COLAB_IMAGE_MODEL: colabModelInput?.value.trim() || '',
          GAS_WEBHOOK_URL: getSecretInput(gasInput),
          MUSIC_GDRIVE_FOLDER_ID: getSecretInput(musicFolderInput),
          SUPABASE_URL: getSecretInput(sbConfigUrlInput),
          SUPABASE_ANON_KEY: getSecretInput(sbConfigKeyInput),
          SUPABASE_AUTH_URL: getSecretInput(sbAuthUrlInput),
          SUPABASE_AUTH_ANON_KEY: getSecretInput(sbAuthKeyInput),
          NESAMATE_API_BASE: getSecretInput(nesamateUrlInput),
          ELEVENLABS_ENABLED: elEnabledCb?.checked ? 'true' : 'false',
          IMAGE_API_MODE: renderModeSelect?.value || 'grid',
          BONSAI_API_STEPS: stepsInput?.value.trim() || '4',
          IMAGE_API_GRID_WIDTH: gridWInput?.value.trim() || '1152',
          IMAGE_API_GRID_HEIGHT: gridHInput?.value.trim() || '768',
          pin: pinInput?.value.trim() || '',
        },
      };
    }

    sbCopySqlBtn?.addEventListener('click', async () => {
      const { payload } = collectAdminPayload();
      const esc = (v) => String(v || '').replace(/'/g, "''");
      const sqlQuery = `create table if not exists public.pixora_config (
  id text primary key,
  config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create or replace function public.set_pixora_config_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_pixora_config_updated_at on public.pixora_config;
create trigger trg_pixora_config_updated_at
before update on public.pixora_config
for each row execute function public.set_pixora_config_updated_at();

alter table public.pixora_config enable row level security;

drop policy if exists "pixora_config_read_write" on public.pixora_config;
create policy "pixora_config_read_write"
  on public.pixora_config
  for all
  using (true)
  with check (true);

insert into public.pixora_config (id, config)
values (
  'colab_api',
  jsonb_build_object(
    'DEFAULT_AI_MODEL',       '${esc(payload.DEFAULT_AI_MODEL || 'qwen_bifrost')}',
    'ENABLED_AI_MODELS',      '${esc(payload.ENABLED_AI_MODELS || 'qwen_bifrost,bonsai,qwen_colab')}',
    'BIFROST_API_URL',        '${esc(payload.BIFROST_API_URL || 'https://bifrost.hcm-lab.id/v1/chat/completions')}',
    'IMAGE_API_KEY',          '${esc(payload.IMAGE_API_KEY)}',
    'QWEN_BIFROST_MODEL',     '${esc(payload.QWEN_BIFROST_MODEL || 'Qwen/Qwen-Image-2.1')}',
    'BONSAI_IMAGE_MODEL',     '${esc(payload.BONSAI_IMAGE_MODEL || 'vllm-omni/prism-ml/bonsai-image-ternary-4B-unpacked')}',
    'IMAGE_API_URL',          '${esc(payload.IMAGE_API_URL)}',
    'IMAGE_HEALTH_URL',       '${esc(payload.IMAGE_HEALTH_URL)}',
    'COLAB_IMAGE_MODEL',      '${esc(payload.COLAB_IMAGE_MODEL || 'addlabsviral/Qwen-Image-2.1-Turbo-4bit')}',
    'GAS_WEBHOOK_URL',        '${esc(payload.GAS_WEBHOOK_URL)}',
    'MUSIC_GDRIVE_FOLDER_ID', '${esc(payload.MUSIC_GDRIVE_FOLDER_ID)}',
    'NESAMATE_API_BASE',      '${esc(payload.NESAMATE_API_BASE || 'https://nesamate.vercel.app/api')}',
    'BONSAI_API_STEPS',       '${esc(payload.BONSAI_API_STEPS || '4')}',
    'IMAGE_API_MODE',         '${esc(payload.IMAGE_API_MODE || 'grid')}',
    'IMAGE_API_GRID_WIDTH',   '${esc(payload.IMAGE_API_GRID_WIDTH || '1152')}',
    'IMAGE_API_GRID_HEIGHT',  '${esc(payload.IMAGE_API_GRID_HEIGHT || '768')}',
    'ELEVENLABS_ENABLED',     '${esc(payload.ELEVENLABS_ENABLED || 'true')}'
  )
)
on conflict (id) do update
set config = excluded.config,
    updated_at = now();

select id, config, updated_at from public.pixora_config where id = 'colab_api';`;

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(sqlQuery);
        } else {
          const ta = document.createElement('textarea');
          ta.value = sqlQuery;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        const origLabel = sbCopySqlBtn.textContent;
        sbCopySqlBtn.textContent = '✓ TERSALIN';
        notify('Query SQL Supabase berhasil disalin! Tempel di SQL Editor Supabase baru.');
        setTimeout(() => { sbCopySqlBtn.textContent = origLabel; }, 2200);
      } catch (err) {
        notify('Gagal menyalin query SQL: ' + err.message);
      }
    });

    sbMigrateBtn?.addEventListener('click', async () => {
      const newUrl = getSecretInput(sbConfigUrlInput);
      const newKey = getSecretInput(sbConfigKeyInput);
      if (!newUrl || !newKey) {
        notify('Isi SUPABASE_URL dan SUPABASE_ANON_KEY baru terlebih dahulu.');
        return;
      }
      if (sbMigrateStatusEl) {
        sbMigrateStatusEl.className = 'admin-health-status';
        sbMigrateStatusEl.textContent = 'Menguji & memigrasi seluruh API ke Supabase baru...';
      }
      sbMigrateBtn.disabled = true;
      try {
        const { payload } = collectAdminPayload();
        const res = await fetch('/api/admin/migrate-supabase', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-email': getAdminHeaderEmail() },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Migrasi Supabase gagal.');
        if (sbMigrateStatusEl) {
          sbMigrateStatusEl.className = 'admin-health-status is-ok';
          sbMigrateStatusEl.textContent = `MIGRASI SUKSES (${data.synced_keys || 0} API tersinkron)`;
        }
        notify('Migrasi berhasil! Seluruh API sekarang terhubung ke Supabase baru.');
        await loadAdminConfig();
      } catch (err) {
        if (sbMigrateStatusEl) {
          sbMigrateStatusEl.className = 'admin-health-status is-err';
          sbMigrateStatusEl.textContent = err.message || 'Migrasi gagal';
        }
        notify('Migrasi Supabase gagal: ' + err.message);
      } finally {
        sbMigrateBtn.disabled = false;
      }
    });

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { chosenEnabled, chosenDefault, payload } = collectAdminPayload();
      if (!chosenEnabled.length) {
        notify('Minimal 1 model AI harus ditampilkan.');
        return;
      }

      if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'MENYIMPAN...'; }
      try {
        const res = await fetch('/api/admin/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-email': getAdminHeaderEmail() },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Gagal menyimpan.');
        applyAiConfig(chosenDefault, chosenEnabled);
        voiceGuideReady = !!(elEnabledCb?.checked);
        updateVoicePillUI();
        const targets = [];
        if (data.saved_env) targets.push('.env');
        if (data.saved_supabase) targets.push('Supabase');
        if (!targets.length) targets.push('Runtime Server');
        notify(`API berhasil diperbarui (${targets.join(' + ')})!`);
        checkQwenLabHealth();
        checkBonsaiLabHealth();
        await checkHealth();
      } catch (err) {
        notify('Gagal simpan API: ' + err.message);
      } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'SIMPAN & AKTIFKAN'; }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Initialization
  // ---------------------------------------------------------------------------

  setupAdminDashboard();
  setupAiSelector();
  setupStepSelector();
  setupStyleCards();
  if (isMobile) {
    enterMobileDirectMode();
  } else {
    loadMediaPipeScripts();
    setupPhysicalInputHandlers();
    buildVirtualKeyboard();
    setupResultEmailKeyboard();
    loadSibiModel();
    playSectionVoice('welcome');
  }
  startCamera();
  initSupabaseGoogleAuth();
  verifyNesaMateTokenFromUrl();
})();
