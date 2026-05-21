(() => {
  "use strict";

  const FINGERTIPS = [4, 8, 12, 16, 20];
  const MAX_HANDS = 2;
  const FINGERS_TOTAL = MAX_HANDS * FINGERTIPS.length;
  const LERP = 0.28;
  const MAX_DPR = 2;

  const MIN_DIAM = 4;
  const MAX_DIAM = 200;
  const MIN_FOG = 0;
  /** Верхняя граница ввода (защита от зависаний); можно вбивать до этого значения. */
  const MAX_FOG_INPUT = 2500;

  const LOCAL_URL = "http://127.0.0.1:5500/index.html";

  const canvas = document.getElementById("canvas");
  const video = document.getElementById("video");
  const statusEl = document.getElementById("status");
  const panel = document.getElementById("panel");
  const btnHidePanel = document.getElementById("btnHidePanel");
  const btnShowPanel = document.getElementById("btnShowPanel");
  const sourceVideoWrap = document.getElementById("sourceVideoWrap");
  const sourceVideoFile = document.getElementById("sourceVideoFile");
  const btnClearSourceVideo = document.getElementById("btnClearSourceVideo");
  const videoPreviewScale = document.getElementById("videoPreviewScale");
  const videoPreviewScaleValue = document.getElementById("videoPreviewScaleValue");
  const fogSettingsWrap = document.getElementById("fogSettingsWrap");
  const fogBlurRange = document.getElementById("fogBlur");
  const fogBlurNumber = document.getElementById("fogBlurNumber");
  const fogBlurValue = document.getElementById("fogBlurValue");
  const fogColorCore = document.getElementById("fogColorCore");
  const fogColorEdge = document.getElementById("fogColorEdge");
  const fogCoreSize = document.getElementById("fogCoreSize");
  const fogCoreSizeValue = document.getElementById("fogCoreSizeValue");
  const fogBlendMode = document.getElementById("fogBlendMode");
  const fingerColorInput = document.getElementById("fingerColor");
  const fingerSizeRange = document.getElementById("fingerSize");
  const fingerSizeNumber = document.getElementById("fingerSizeNumber");
  const fingerSizeValue = document.getElementById("fingerSizeValue");
  const fingerOpacityRange = document.getElementById("fingerOpacity");
  const fingerOpacityNumber = document.getElementById("fingerOpacityNumber");
  const fingerOpacityValue = document.getElementById("fingerOpacityValue");
  const bgColorInput = document.getElementById("bgColor");
  const bgImageFile = document.getElementById("bgImageFile");
  const btnClearBgImage = document.getElementById("btnClearBgImage");
  const btnTransparent = document.getElementById("btnTransparent");
  const btnRestartCamera = document.getElementById("btnRestartCamera");
  const btnVideoFromStart = document.getElementById("btnVideoFromStart");
  const btnVideoStop = document.getElementById("btnVideoStop");
  const btnVideoResume = document.getElementById("btnVideoResume");
  const btnExportVideo5 = document.getElementById("btnExportVideo5");
  const btnExportVideo10 = document.getElementById("btnExportVideo10");
  const btnDownloadPng = document.getElementById("btnDownloadPng");

  const ctx = canvas.getContext("2d", { alpha: true });

  let hands = null;
  let running = false;
  let sendFailedOnce = false;

  /** @type {MediaStream | null} */
  let mediaStream = null;
  /** @type {string | null} */
  let videoSourceUrl = null;

  let lastLandmarks = [];

  const fingers = Array.from({ length: FINGERS_TOTAL }, () => ({
    active: false,
    wasActive: false,
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
  }));

  let transparentBg = false;
  let panelHidden = false;

  /** @type {HTMLImageElement | null} */
  let bgImage = null;
  /** @type {string | null} */
  let bgImageUrl = null;

  const colorProbe = document.createElement("canvas");
  colorProbe.width = 1;
  colorProbe.height = 1;
  const colorProbeCtx = colorProbe.getContext("2d", { willReadFrequently: true });

  function getInputSource() {
    const el = document.querySelector('input[name="inputSource"]:checked');
    return el && el.value === "video" ? "video" : "camera";
  }

  function getGraphicMode() {
    const el = document.querySelector('input[name="gfxMode"]:checked');
    return el && el.value === "fog" ? "fog" : "flat";
  }

  function showStatus(html, isError = true) {
    if (!statusEl) return;
    statusEl.classList.toggle("status--hidden", !html);
    statusEl.setAttribute("data-error", String(isError));
    statusEl.innerHTML = html || "";
  }

  function hideStatus() {
    showStatus("", false);
  }

  function isTypingTarget(el) {
    if (!el || !(el instanceof Element)) return false;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
  }

  function setPanelHidden(hidden) {
    panelHidden = hidden;
    if (panel) panel.classList.toggle("panel--hidden", hidden);
    document.body.classList.toggle("panel-ui-hidden", hidden);
    if (btnShowPanel) btnShowPanel.classList.toggle("panel-restore--hidden", !hidden);
    if (btnHidePanel) {
      btnHidePanel.textContent = "Скрыть";
      btnHidePanel.title = "Скрыть панель (H)";
    }
  }

  function togglePanelHidden() {
    setPanelHidden(!panelHidden);
  }

  /** Видео не должно быть видно (в т.ч. через прозрачный canvas). */
  function ensureVideoNotVisible() {
    if (!video) return;
    video.removeAttribute("width");
    video.removeAttribute("height");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.disablePictureInPicture = true;
    video.controls = false;
    video.style.width = "2px";
    video.style.height = "2px";
    video.style.opacity = "0";
    video.style.visibility = "hidden";
    video.style.pointerEvents = "none";
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  function sampleCssColor(css) {
    colorProbeCtx.fillStyle = "#000000";
    colorProbeCtx.fillRect(0, 0, 1, 1);
    colorProbeCtx.fillStyle = css;
    colorProbeCtx.fillRect(0, 0, 1, 1);
    const d = colorProbeCtx.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2] };
  }

  function updatePanelVisibility() {
    const cam = getInputSource() === "camera";
    const fog = getGraphicMode() === "fog";
    if (sourceVideoWrap) sourceVideoWrap.classList.toggle("field--hidden", cam);
    if (fogSettingsWrap) fogSettingsWrap.classList.toggle("field--hidden", !fog);
    if (btnRestartCamera) btnRestartCamera.classList.toggle("field--hidden", !cam);
    syncFileVideoScaleLabel();
  }

  const MIN_FILE_VIDEO_SCALE_PCT = 15;
  const MAX_FILE_VIDEO_SCALE_PCT = 100;

  function getFileVideoScreenScalePct() {
    if (!videoPreviewScale) return MAX_FILE_VIDEO_SCALE_PCT;
    const v = Math.round(Number(videoPreviewScale.value));
    return clamp(
      Number.isNaN(v) ? MAX_FILE_VIDEO_SCALE_PCT : v,
      MIN_FILE_VIDEO_SCALE_PCT,
      MAX_FILE_VIDEO_SCALE_PCT
    );
  }

  function syncFileVideoScaleLabel() {
    if (videoPreviewScaleValue) {
      videoPreviewScaleValue.textContent = `${getFileVideoScreenScalePct()}%`;
    }
  }

  /** Область трекинга на canvas (круги), без отрисовки самого видео. */
  function getFileVideoLayout(cw, ch, vw, vh, scalePct) {
    if (!cw || !ch || !vw || !vh) return null;
    const s = clamp(scalePct, MIN_FILE_VIDEO_SCALE_PCT, MAX_FILE_VIDEO_SCALE_PCT) / 100;
    const availW = cw * s;
    const availH = ch * s;
    const ox = (cw - availW) / 2;
    const oy = (ch - availH) / 2;
    const r = Math.min(availW / vw, availH / vh);
    const dw = vw * r;
    const dh = vh * r;
    const dx = ox + (availW - dw) / 2;
    const dy = oy + (availH - dh) / 2;
    return { dx, dy, dw, dh };
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getFingerDiameter() {
    let v = Number(fingerSizeNumber.value);
    if (Number.isNaN(v)) v = Number(fingerSizeRange.value);
    return clamp(Math.round(v), MIN_DIAM, MAX_DIAM);
  }

  function getFingerOpacityPct() {
    let v = Number(fingerOpacityNumber.value);
    if (Number.isNaN(v)) v = Number(fingerOpacityRange.value);
    return clamp(Math.round(v), 0, 100);
  }

  function getFogBlurPx() {
    let v = Number(fogBlurNumber.value);
    if (Number.isNaN(v)) v = Number(fogBlurRange.value);
    return clamp(Math.round(v), MIN_FOG, MAX_FOG_INPUT);
  }

  function syncSizeLabel() {
    fingerSizeValue.textContent = `${getFingerDiameter()} px`;
  }

  function syncOpacityLabel() {
    fingerOpacityValue.textContent = `${getFingerOpacityPct()}%`;
  }

  function syncFogBlurLabel() {
    if (fogBlurValue) fogBlurValue.textContent = `${getFogBlurPx()} px`;
  }

  function syncFingerSizeFromRange() {
    const v = clamp(Math.round(Number(fingerSizeRange.value)), MIN_DIAM, MAX_DIAM);
    fingerSizeRange.value = String(v);
    fingerSizeNumber.value = String(v);
    syncSizeLabel();
  }

  function syncFingerSizeFromNumber() {
    const v = clamp(Math.round(Number(fingerSizeNumber.value)) || MIN_DIAM, MIN_DIAM, MAX_DIAM);
    fingerSizeNumber.value = String(v);
    fingerSizeRange.value = String(v);
    syncSizeLabel();
  }

  function syncOpacityFromRange() {
    const v = clamp(Math.round(Number(fingerOpacityRange.value)), 0, 100);
    fingerOpacityRange.value = String(v);
    fingerOpacityNumber.value = String(v);
    syncOpacityLabel();
  }

  function syncOpacityFromNumber() {
    const v = clamp(Math.round(Number(fingerOpacityNumber.value)) || 0, 0, 100);
    fingerOpacityNumber.value = String(v);
    fingerOpacityRange.value = String(v);
    syncOpacityLabel();
  }

  function getFogCoreRatio() {
    if (!fogCoreSize) return 0.14;
    const v = Math.round(Number(fogCoreSize.value));
    return clamp(Number.isNaN(v) ? 14 : v, 0, 55) / 100;
  }

  function syncFogCoreSizeLabel() {
    if (fogCoreSizeValue) {
      fogCoreSizeValue.textContent = `${Math.round(getFogCoreRatio() * 100)}%`;
    }
  }

  function getFogBlendModeId() {
    if (!fogBlendMode) return "plus-lighter";
    return fogBlendMode.value || "plus-lighter";
  }

  /** @returns {GlobalCompositeOperation} */
  function resolveFogCompositeOperation(modeId) {
    if (!modeId || modeId === "normal") return "source-over";
    const candidates =
      modeId === "plus-lighter" ? ["plus-lighter", "lighter"] : [modeId];
    const probe = document.createElement("canvas").getContext("2d");
    if (!probe) return modeId === "plus-lighter" ? "lighter" : "source-over";
    for (const op of candidates) {
      try {
        probe.globalCompositeOperation = op;
        if (probe.globalCompositeOperation === op) return op;
      } catch (_) {
        /* ignore */
      }
    }
    return "lighter";
  }

  function syncFogBlurFromRange() {
    const v = clamp(Math.round(Number(fogBlurRange.value)), MIN_FOG, Math.min(120, MAX_FOG_INPUT));
    fogBlurRange.value = String(v);
    fogBlurNumber.value = String(v);
    syncFogBlurLabel();
  }

  function syncFogBlurFromNumber() {
    const v = clamp(Math.round(Number(fogBlurNumber.value)) || 0, MIN_FOG, MAX_FOG_INPUT);
    fogBlurNumber.value = String(v);
    const rMax = Number(fogBlurRange.max) || 120;
    fogBlurRange.value = String(clamp(v, MIN_FOG, rMax));
    syncFogBlurLabel();
  }

  function readUi() {
    const d = getFingerDiameter();
    const op = getFingerOpacityPct();
    return {
      fingerColor: fingerColorInput.value,
      fingerRadius: d / 2,
      fingerAlpha: op / 100,
      bgColor: bgColorInput.value,
      transparent: transparentBg,
      hasBgImage: Boolean(bgImage && bgImage.complete && bgImage.naturalWidth > 0),
      graphicMode: getGraphicMode(),
      fogBlurPx: getFogBlurPx(),
      fogCoreColor: fogColorCore ? fogColorCore.value : "#ffffff",
      fogEdgeColor: fogColorEdge ? fogColorEdge.value : fingerColorInput.value,
      fogCoreRatio: getFogCoreRatio(),
      fogBlendModeId: getFogBlendModeId(),
    };
  }

  function revokeBgImage() {
    if (bgImageUrl) {
      URL.revokeObjectURL(bgImageUrl);
    }
    bgImageUrl = null;
    bgImage = null;
  }

  /**
   * Туман: мягкое свечение (радиальный градиент центр → край). Без ctx.filter — стабильно в Safari.
   */
  function drawFogDisc(targetCtx, x, y, radius, blurPx, alpha, coreColor, edgeColor, coreRatio) {
    const b = Math.max(0, blurPx);
    const core = sampleCssColor(coreColor);
    const edge = sampleCssColor(edgeColor);
    const cr = clamp(coreRatio, 0, 0.55);

    if (b <= 0 && cr <= 0) {
      targetCtx.save();
      targetCtx.globalAlpha = alpha;
      targetCtx.fillStyle = edgeColor;
      targetCtx.beginPath();
      targetCtx.arc(x, y, radius, 0, Math.PI * 2);
      targetCtx.fill();
      targetCtx.restore();
      return;
    }

    const spread = Math.max(4, b * 3.6 + radius * 0.22);
    const outerR = Math.max(radius + spread, radius + 2);
    const coreStop = Math.max(0.02, cr);

    const grd = targetCtx.createRadialGradient(x, y, 0, x, y, outerR);
    grd.addColorStop(0, `rgba(${core.r},${core.g},${core.b},1)`);
    grd.addColorStop(coreStop, `rgba(${core.r},${core.g},${core.b},0.92)`);
    grd.addColorStop(Math.min(0.5, coreStop + 0.28), `rgba(${edge.r},${edge.g},${edge.b},0.55)`);
    grd.addColorStop(0.78, `rgba(${edge.r},${edge.g},${edge.b},0.18)`);
    grd.addColorStop(1, `rgba(${edge.r},${edge.g},${edge.b},0)`);

    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.fillStyle = grd;
    targetCtx.beginPath();
    targetCtx.arc(x, y, outerR, 0, Math.PI * 2);
    targetCtx.fill();
    targetCtx.restore();
  }

  function drawFogLayer(targetCtx, lw, lh, ui, fillColor) {
    const active = fingers.filter((f) => f.active);
    if (!active.length || ui.fingerAlpha <= 0) return;

    const composite = resolveFogCompositeOperation(ui.fogBlendModeId);
    const coreColor = ui.fogCoreColor || "#ffffff";
    const edgeColor = ui.fogEdgeColor || fillColor;

    targetCtx.save();
    if (composite !== "source-over") {
      targetCtx.globalCompositeOperation = composite;
    }

    for (const f of active) {
      drawFogDisc(
        targetCtx,
        f.x,
        f.y,
        ui.fingerRadius,
        ui.fogBlurPx,
        ui.fingerAlpha,
        coreColor,
        edgeColor,
        ui.fogCoreRatio
      );
    }

    targetCtx.restore();
  }

  function drawImageCover(ctx2, img, dx, dy, dWidth, dHeight) {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (!iw || !ih) return;
    const scale = Math.max(dWidth / iw, dHeight / ih);
    const sw = dWidth / scale;
    const sh = dHeight / scale;
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;
    ctx2.drawImage(img, sx, sy, sw, sh, dx, dy, dWidth, dHeight);
  }

  function normLandmarkToCanvas(lm, lw, lh, layout) {
    if (!layout) {
      return {
        x: (1 - lm.x) * lw,
        y: lm.y * lh,
      };
    }
    return {
      x: layout.dx + (1 - lm.x) * layout.dw,
      y: layout.dy + lm.y * layout.dh,
    };
  }

  function applyLandmarks(multi, lw, lh, layout) {
    const list = (multi || []).slice(0, MAX_HANDS);

    for (let i = 0; i < FINGERS_TOTAL; i++) {
      fingers[i].active = false;
    }

    list.forEach((landmarks, handIdx) => {
      FINGERTIPS.forEach((tipIdx, fingerIdx) => {
        const i = handIdx * FINGERTIPS.length + fingerIdx;
        const lm = landmarks[tipIdx];
        if (!lm) return;
        const p = normLandmarkToCanvas(lm, lw, lh, layout);
        fingers[i].tx = p.x;
        fingers[i].ty = p.y;
        fingers[i].active = true;
      });
    });
  }

  function draw(lw, lh) {
    const ui = readUi();

    if (ui.transparent) {
      ctx.clearRect(0, 0, lw, lh);
    } else if (ui.hasBgImage) {
      drawImageCover(ctx, bgImage, 0, 0, lw, lh);
    } else {
      ctx.fillStyle = ui.bgColor;
      ctx.fillRect(0, 0, lw, lh);
    }

    const alpha = clamp(ui.fingerAlpha, 0, 1);
    const fog = ui.graphicMode === "fog";
    const fillColor = fingerColorInput.value;

    for (const f of fingers) {
      if (f.active) {
        if (!f.wasActive) {
          f.x = f.tx;
          f.y = f.ty;
        } else {
          f.x = lerp(f.x, f.tx, LERP);
          f.y = lerp(f.y, f.ty, LERP);
        }
        f.wasActive = true;
      } else {
        f.wasActive = false;
      }
    }

    if (alpha <= 0) return;

    if (fog) {
      drawFogLayer(ctx, lw, lh, ui, fillColor);
    } else {
      for (const f of fingers) {
        if (!f.active) continue;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = fillColor;
        ctx.beginPath();
        ctx.arc(f.x, f.y, ui.fingerRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  function stopSourceVideo() {
    if (videoSourceUrl) {
      URL.revokeObjectURL(videoSourceUrl);
      videoSourceUrl = null;
    }
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch (_) {
      /* ignore */
    }
    syncFileVideoScaleLabel();
  }

  function stopCamera() {
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (_) {
          /* ignore */
        }
      });
      mediaStream = null;
    }
    try {
      video.srcObject = null;
    } catch (_) {
      /* ignore */
    }
  }

  function cameraErrorMessage(err) {
    if (!err) return "Неизвестная ошибка камеры.";
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      return "Доступ к камере запрещён. В Safari: Safari → Настройки для этого сайта → Камера → «Разрешить».";
    }
    if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
      return "Камера не найдена. Проверьте подключение или выберите другую камеру в системе.";
    }
    if (err.name === "NotReadableError" || err.name === "TrackStartError") {
      return "Камера занята другим приложением (Zoom, FaceTime и т.п.). Закройте его или нажмите «Перезапустить камеру».";
    }
    if (err.name === "OverconstrainedError" || err.name === "ConstraintNotSatisfiedError") {
      return "Камера не поддерживает выбранные настройки — пробуем упрощённый режим…";
    }
    return err.message || String(err);
  }

  async function waitForVideoFrame(maxWaitMs = 15000) {
    const t0 = performance.now();
    while (performance.now() - t0 < maxWaitMs) {
      if (video.videoWidth > 2 && video.videoHeight > 2) return;
      await new Promise((r) => requestAnimationFrame(r));
    }
    throw new Error("Нет кадра с видео (проверьте файл или камеру).");
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("getUserMedia не поддерживается в этом браузере.");
    }

    stopSourceVideo();
    stopCamera();

    const candidates = [
      {
        audio: false,
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      },
      { audio: false, video: { facingMode: "user" } },
      { audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 } } },
      { audio: false, video: true },
    ];

    let lastErr = null;
    for (const constraints of candidates) {
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
      }
    }

    if (!mediaStream) {
      throw lastErr || new Error("Не удалось открыть камеру.");
    }

    video.srcObject = mediaStream;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    ensureVideoNotVisible();

    try {
      await video.play();
    } catch (e) {
      throw new Error(`Воспроизведение видео: ${e && e.message ? e.message : String(e)}`);
    }

    await waitForVideoFrame();
    syncFileVideoScaleLabel();
  }

  async function loadSourceVideo(file) {
    if (!file || !file.type.startsWith("video/")) return;
    stopCamera();
    stopSourceVideo();

    const url = URL.createObjectURL(file);
    videoSourceUrl = url;
    video.srcObject = null;
    video.src = url;
    video.loop = true;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    ensureVideoNotVisible();

    try {
      await video.play();
    } catch (e) {
      stopSourceVideo();
      throw new Error(`Воспроизведение файла: ${e && e.message ? e.message : String(e)}`);
    }

    await waitForVideoFrame();
    syncFileVideoScaleLabel();
  }

  function hasVideoInput() {
    if (getInputSource() === "camera") {
      return Boolean(mediaStream && video.srcObject);
    }
    return Boolean(videoSourceUrl);
  }

  let canvasRecording = false;
  /** @type {MediaRecorder | null} */
  let activeMediaRecorder = null;

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function pickRecorderMimeType() {
    if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) {
      return "";
    }
    const list = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    for (const t of list) {
      if (MediaRecorder.isTypeSupported(t)) return t;
    }
    if (MediaRecorder.isTypeSupported("video/mp4")) return "video/mp4";
    return "";
  }

  function setExportButtonsDisabled(dis) {
    [btnExportVideo5, btnExportVideo10].forEach((b) => {
      if (b) b.disabled = dis;
    });
  }

  function exportCanvasRecording(durationSec) {
    if (canvasRecording) return;
    const mimeType = pickRecorderMimeType();
    if (!mimeType) {
      showStatus(
        "Запись видео с canvas не поддерживается (нужен Chrome/Firefox или WebM).",
        true
      );
      return;
    }

    let stream;
    try {
      stream = canvas.captureStream(0);
    } catch (e) {
      showStatus(`captureStream: ${e && e.message ? e.message : String(e)}`, true);
      return;
    }

    const ext = mimeType.includes("mp4") ? "mp4" : "webm";
    const chunks = [];

    let mr;
    try {
      mr = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000 });
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      showStatus(`MediaRecorder: ${e && e.message ? e.message : String(e)}`, true);
      return;
    }

    canvasRecording = true;
    activeMediaRecorder = mr;
    setExportButtonsDisabled(true);

    mr.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    mr.onstop = () => {
      canvasRecording = false;
      activeMediaRecorder = null;
      setExportButtonsDisabled(false);
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size < 64) {
        showStatus("Запись пустая — попробуйте другой браузер или коротко подождите после загрузки.", true);
        return;
      }
      downloadBlob(blob, `hands-canvas-${durationSec}s-${Date.now()}.${ext}`);
      hideStatus();
    };

    showStatus(`Запись ${durationSec} с…`, false);
    try {
      mr.start(200);
    } catch (e) {
      canvasRecording = false;
      activeMediaRecorder = null;
      setExportButtonsDisabled(false);
      stream.getTracks().forEach((t) => t.stop());
      showStatus(`Старт записи: ${e && e.message ? e.message : String(e)}`, true);
      return;
    }

    window.setTimeout(() => {
      if (mr.state === "recording") {
        try {
          mr.stop();
        } catch (_) {
          /* ignore */
        }
      }
    }, durationSec * 1000);
  }

  function downloadCanvasPng() {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          showStatus("Не удалось сформировать PNG.", true);
          return;
        }
        downloadBlob(blob, `hands-${Date.now()}.png`);
      },
      "image/png"
    );
  }

  async function frame() {
    if (!running) return;

    const canSend =
      hands &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      hasVideoInput();

    const isPausedOrSeekingFile =
      getInputSource() === "video" &&
      videoSourceUrl &&
      (video.paused || video.seeking);

    const shouldSendHands = canSend && !isPausedOrSeekingFile;

    if (shouldSendHands) {
      try {
        await hands.send({ image: video });
      } catch (e) {
        if (!sendFailedOnce) {
          sendFailedOnce = true;
          console.error(e);
          showStatus(
            `Ошибка MediaPipe: ${e && e.message ? e.message : String(e)}. Обновите страницу.`,
            true
          );
        }
      }
    }

    const lw = canvas.clientWidth;
    const lh = canvas.clientHeight;
    let fileVideoLayout = null;
    if (
      getInputSource() === "video" &&
      videoSourceUrl &&
      video.videoWidth > 2 &&
      video.videoHeight > 2
    ) {
      fileVideoLayout = getFileVideoLayout(
        lw,
        lh,
        video.videoWidth,
        video.videoHeight,
        getFileVideoScreenScalePct()
      );
    }
    applyLandmarks(lastLandmarks, lw, lh, fileVideoLayout);
    draw(lw, lh);

    requestAnimationFrame(frame);
  }

  function onResize() {
    resizeCanvas();
  }

  document.querySelectorAll('input[name="inputSource"]').forEach((el) => {
    el.addEventListener("change", async () => {
      updatePanelVisibility();
      sendFailedOnce = false;
      lastLandmarks = [];
      if (getInputSource() === "camera") {
        sourceVideoFile.value = "";
        try {
          await startCamera();
          hideStatus();
        } catch (err) {
          console.error(err);
          showStatus(`Камера: ${cameraErrorMessage(err)}`, true);
        }
      } else {
        stopCamera();
        stopSourceVideo();
        showStatus("Выберите видеофайл для трекинга.", false);
      }
    });
  });

  document.querySelectorAll('input[name="gfxMode"]').forEach((el) => {
    el.addEventListener("change", updatePanelVisibility);
  });

  fingerSizeRange.addEventListener("input", syncFingerSizeFromRange);
  fingerSizeNumber.addEventListener("change", syncFingerSizeFromNumber);

  fingerOpacityRange.addEventListener("input", syncOpacityFromRange);
  fingerOpacityNumber.addEventListener("change", syncOpacityFromNumber);

  if (fogBlurRange) fogBlurRange.addEventListener("input", syncFogBlurFromRange);
  if (fogBlurNumber) fogBlurNumber.addEventListener("change", syncFogBlurFromNumber);
  if (fogCoreSize) fogCoreSize.addEventListener("input", syncFogCoreSizeLabel);

  if (videoPreviewScale) {
    videoPreviewScale.addEventListener("input", () => {
      syncFileVideoScaleLabel();
    });
  }

  sourceVideoFile.addEventListener("change", async () => {
    const file = sourceVideoFile.files && sourceVideoFile.files[0];
    if (!file) return;
    document.querySelector('input[name="inputSource"][value="video"]').checked = true;
    updatePanelVisibility();
    sendFailedOnce = false;
    lastLandmarks = [];
    try {
      await loadSourceVideo(file);
      hideStatus();
    } catch (err) {
      console.error(err);
      showStatus(err.message || String(err), true);
    }
  });

  btnClearSourceVideo.addEventListener("click", () => {
    sourceVideoFile.value = "";
    stopSourceVideo();
    lastLandmarks = [];
    if (getInputSource() === "video") {
      showStatus("Выберите видеофайл для трекинга.", false);
    }
  });

  bgImageFile.addEventListener("change", () => {
    const file = bgImageFile.files && bgImageFile.files[0];
    if (!file || !file.type.startsWith("image/")) {
      return;
    }
    revokeBgImage();
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      bgImage = img;
      bgImageUrl = url;
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      bgImageFile.value = "";
    };
    img.src = url;
  });

  btnClearBgImage.addEventListener("click", () => {
    revokeBgImage();
    bgImageFile.value = "";
  });

  btnTransparent.addEventListener("click", () => {
    transparentBg = !transparentBg;
    btnTransparent.setAttribute("aria-pressed", String(transparentBg));
    document.documentElement.classList.toggle("bg-transparent", transparentBg);
    document.body.classList.toggle("bg-transparent", transparentBg);
  });

  if (btnRestartCamera) {
    btnRestartCamera.addEventListener("click", async () => {
      if (getInputSource() !== "camera") return;
      sendFailedOnce = false;
      lastLandmarks = [];
      try {
        await startCamera();
        hideStatus();
      } catch (err) {
        console.error(err);
        showStatus(`Камера: ${cameraErrorMessage(err)}`, true);
      }
    });
  }

  if (btnVideoFromStart) {
    btnVideoFromStart.addEventListener("click", () => {
      if (getInputSource() !== "video" || !videoSourceUrl) return;
      video.currentTime = 0;
      video.play().catch(() => {});
    });
  }

  if (btnVideoStop) {
    btnVideoStop.addEventListener("click", () => {
      if (getInputSource() !== "video" || !videoSourceUrl) return;
      video.pause();
    });
  }

  if (btnVideoResume) {
    btnVideoResume.addEventListener("click", () => {
      if (getInputSource() !== "video" || !videoSourceUrl) return;
      video.play().catch(() => {});
    });
  }

  if (btnExportVideo5) {
    btnExportVideo5.addEventListener("click", () => exportCanvasRecording(5));
  }
  if (btnExportVideo10) {
    btnExportVideo10.addEventListener("click", () => exportCanvasRecording(10));
  }
  if (btnDownloadPng) {
    btnDownloadPng.addEventListener("click", () => downloadCanvasPng());
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (video.srcObject || videoSourceUrl) {
      video.play().catch(() => {});
    }
  });

  window.addEventListener("beforeunload", () => {
    if (activeMediaRecorder && activeMediaRecorder.state === "recording") {
      try {
        activeMediaRecorder.stop();
      } catch (_) {
        /* ignore */
      }
    }
    stopCamera();
    stopSourceVideo();
  });

  window.addEventListener("resize", onResize);

  if (btnHidePanel) {
    btnHidePanel.addEventListener("click", () => setPanelHidden(true));
  }

  if (btnShowPanel) {
    btnShowPanel.addEventListener("click", () => setPanelHidden(false));
  }

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.repeat) return;
    if (isTypingTarget(e.target)) return;
    if (e.code !== "KeyH" || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    togglePanelHidden();
  });

  async function boot() {
    ensureVideoNotVisible();
    resizeCanvas();
    syncFingerSizeFromRange();
    syncOpacityFromRange();
    syncFogBlurFromRange();
    syncFogCoreSizeLabel();
    updatePanelVisibility();

    if (!ctx) {
      showStatus("Не удалось получить контекст canvas (2d).", true);
      return;
    }

    const isFile = window.location.protocol === "file:";
    if (isFile || !window.isSecureContext) {
      showStatus(
        `<strong>Откройте страницу через локальный сервер</strong> (не двойной клик по файлу).<br>` +
          `Обычный адрес: <a href="${LOCAL_URL}" target="_blank" rel="noopener noreferrer">${LOCAL_URL}</a><br>` +
          `<small>Если «не открывается» — сервер не запущен или другой порт. В Cursor: <strong>Go Live</strong> (Live Server) и смотрите порт в статусной строке.<br>` +
          `Либо в терминале из папки проекта: <code>npm run serve</code> (порт 5500), затем ссылка выше.<br>` +
          `С <code>file://</code> камера и загрузка WASM у MediaPipe обычно блокируются.</small>`,
        true
      );
      return;
    }

    if (typeof Hands === "undefined") {
      showStatus(
        "Не загрузилась библиотека MediaPipe (<code>Hands</code>). Проверьте интернет и блокировщики.",
        true
      );
      return;
    }

    hands = new Hands({
      locateFile: (file) =>
        `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
    });

    hands.setOptions({
      maxNumHands: MAX_HANDS,
      modelComplexity: 0,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

    hands.onResults((results) => {
      const ignoreFileWhileFrozen =
        getInputSource() === "video" &&
        videoSourceUrl &&
        (video.paused || video.seeking);
      if (ignoreFileWhileFrozen) return;
      lastLandmarks = results.multiHandLandmarks || [];
    });

    if (typeof hands.initialize === "function") {
      await hands.initialize();
    }

    try {
      await startCamera();
    } catch (err) {
      console.error(err);
      showStatus(`Камера: ${cameraErrorMessage(err)}`, true);
      running = true;
      requestAnimationFrame(frame);
      return;
    }

    hideStatus();
    running = true;
    requestAnimationFrame(frame);
  }

  boot().catch((e) => {
    console.error(e);
    showStatus(`Сбой запуска: ${e && e.message ? e.message : String(e)}`, true);
  });
})();
