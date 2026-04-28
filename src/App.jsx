import { useEffect, useRef } from "react";
import lamejs from "lamejs";

export default function App() {
  const containerRef = useRef(null);

  useEffect(() => {

    // Inject your existing script logic here (temporary step)
    // We'll clean this later
    (() => {
      const $ = (s) => document.querySelector(s);
      const $$ = (s) => document.querySelectorAll(s);
      const uploadZone = $("#uploadZone"),
        fileInput = $("#fileInput");
      const waveOuter = $("#waveOuter"),
        waveScroll = $("#waveScroll"),
        waveInner = $("#waveInner");
      const canvas = $("#waveform"),
        ctx2d = canvas.getContext("2d");
      const markerA = $("#markerA"),
        markerB = $("#markerB");
      const selOverlay = $("#selOverlay"),
        playheadEl = $("#playhead");
      const tooltip = $("#tooltip");
      const seekbarWrap = $("#seekbarWrap"),
        seekFill = $("#seekFill"),
        seekThumb = $("#seekThumb");
      const controls = $("#controls"),
        controlsRow2 = $("#controlsRow2");
      const clipList = $("#clipList"),
        exportBar = $("#exportBar");
      const statusEl = $("#status");

      let audioCtx, audioBuffer, sourceNode, gainNode;
      let isPlaying = false,
        startedAt = 0,
        playOffset = 0,
        stopAtTime = Infinity;
      let seekPos = 0,
        aPos = 0.25,
        bPos = 0.75;
      let animFrame,
        clipCount = 0;
      let peaks = [];
      let playbackRate = 1;
      let autoAdvance = true;
      let zoomLevel = 1;
      const DPR = window.devicePixelRatio || 1;

      function fmt(s) {
        s = Math.max(0, s);
        const h = Math.floor(s / 3600),
          m = Math.floor((s % 3600) / 60),
          sec = Math.floor(s % 60),
          t = Math.floor((s % 1) * 10);
        let str =
          h > 0
            ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
            : `${m}:${String(sec).padStart(2, "0")}`;
        return str + "." + t;
      }
      function fmtShort(s) {
        s = Math.max(0, s);
        const h = Math.floor(s / 3600),
          m = Math.floor((s % 3600) / 60),
          sec = Math.floor(s % 60);
        if (h > 0)
          return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
        return `${m}:${String(sec).padStart(2, "0")}`;
      }
      function posToTime(p) {
        return audioBuffer ? p * audioBuffer.duration : 0;
      }
      function timeToPos(t) {
        return audioBuffer ? t / audioBuffer.duration : 0;
      }
      function showStatus(msg, type) {
        statusEl.textContent = msg;
        statusEl.className = "status vis " + type;
      }
      function hideStatus() {
        statusEl.className = "status";
      }

      // Upload
      uploadZone.addEventListener("click", () => fileInput.click());
      uploadZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        uploadZone.classList.add("dragover");
      });
      uploadZone.addEventListener("dragleave", () =>
        uploadZone.classList.remove("dragover"),
      );
      uploadZone.addEventListener("drop", (e) => {
        e.preventDefault();
        uploadZone.classList.remove("dragover");
        if (e.dataTransfer.files.length) loadFile(e.dataTransfer.files[0]);
      });
      fileInput.addEventListener("change", () => {
        if (fileInput.files.length) loadFile(fileInput.files[0]);
      });
      $("#removeBtn").addEventListener("click", resetAll);

      function resetAll() {
        stopPlayback();
        audioBuffer = null;
        peaks = [];
        clipCount = 0;
        seekPos = 0;
        zoomLevel = 1;
        clipList.innerHTML = "";
        uploadZone.style.display = "";
        for (const el of [$$(".vis")]) {
        } // clear vis
        [
          "fileBar",
          "waveOuter",
          "zoomBar",
          "seekbarWrap",
          "controls",
          "controlsRow2",
          "clipsSection",
          "exportBar",
        ].forEach((id) => {
          $("#" + id).classList.remove("vis");
        });
        statusEl.className = "status";
        fileInput.value = "";
        $("#zoomSlider").value = 1;
        $("#zoomVal").textContent = "1x";
      }

      async function loadFile(file) {
        showStatus("Decoding audio...", "processing");
        try {
          audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          gainNode = audioCtx.createGain();
          gainNode.connect(audioCtx.destination);
          gainNode.gain.value = parseFloat($("#volSlider").value);
          const buf = await file.arrayBuffer();
          audioBuffer = await audioCtx.decodeAudioData(buf);
          $("#fName").textContent = file.name;
          $("#fDur").textContent = fmtShort(audioBuffer.duration);
          uploadZone.style.display = "none";
          [
            "fileBar",
            "waveOuter",
            "zoomBar",
            "seekbarWrap",
            "controls",
            "controlsRow2",
          ].forEach((id) => {
            $("#" + id).classList.add("vis");
          });
          aPos = 0.25;
          bPos = 0.75;
          seekPos = 0;
          computePeaks();
          applyZoom();
          drawWaveform();
          updateMarkers();
          updateSeekUI();
          hideStatus();
        } catch (e) {
          showStatus("Failed to decode audio.", "error");
          console.error(e);
        }
      }

      // Waveform
      function computePeaks() {
        const raw = audioBuffer.getChannelData(0);
        const numPeaks = 800;
        peaks = new Float32Array(numPeaks);
        const step = Math.floor(raw.length / numPeaks);
        for (let i = 0; i < numPeaks; i++) {
          let max = 0;
          const s = i * step;
          for (let j = s; j < s + step && j < raw.length; j++) {
            const v = Math.abs(raw[j]);
            if (v > max) max = v;
          }
          peaks[i] = max;
        }
      }

      function applyZoom() {
        waveInner.style.width = zoomLevel * 100 + "%";
        canvas.style.width = "100%";
      }

      function drawWaveform() {
        const rect = canvas.getBoundingClientRect();
        const w = rect.width,
          h = rect.height;
        canvas.width = w * DPR;
        canvas.height = h * DPR;
        ctx2d.scale(DPR, DPR);
        const barW = w / peaks.length;
        const midY = h / 2,
          maxH = h * 0.42;
        const lo = Math.min(aPos, bPos),
          hi = Math.max(aPos, bPos);
        ctx2d.clearRect(0, 0, w, h);
        for (let i = 0; i < peaks.length; i++) {
          const x = i * barW;
          const barH = Math.max(1, peaks[i] * maxH);
          const frac = i / peaks.length;
          ctx2d.fillStyle = frac >= lo && frac <= hi ? "#7c6aef" : "#3d3e50";
          ctx2d.fillRect(x, midY - barH, Math.max(1, barW - 1), barH * 2);
        }
      }

      function updateMarkers() {
        const lo = Math.min(aPos, bPos),
          hi = Math.max(aPos, bPos);
        markerA.style.left = aPos * 100 + "%";
        markerB.style.left = bPos * 100 + "%";
        selOverlay.style.left = lo * 100 + "%";
        selOverlay.style.width = (hi - lo) * 100 + "%";
        $("#aTime").textContent = fmt(posToTime(aPos));
        $("#bTime").textContent = fmt(posToTime(bPos));
        drawWaveform();
      }

      function updateSeekUI() {
        const pct = seekPos * 100;
        playheadEl.style.left = pct + "%";
        seekThumb.style.left = pct + "%";
        seekFill.style.width = pct + "%";
        const t = fmt(posToTime(seekPos));
        $("#phLabel").textContent = t;
        $("#phTime").textContent = t;
      }

      // Zoom
      $("#zoomSlider").addEventListener("input", (e) => {
        zoomLevel = parseFloat(e.target.value);
        $("#zoomVal").textContent = zoomLevel + "x";
        applyZoom();
        drawWaveform();
        updateMarkers();
      });

      // Marker dragging
      let dragging = null;
      function onMarkerDown(which, e) {
        e.preventDefault();
        e.stopPropagation();
        dragging = which;
        (which === "a" ? markerA : markerB).classList.add("dragging");
        document.addEventListener("mousemove", onDrag);
        document.addEventListener("mouseup", onDragEnd);
        document.addEventListener("touchmove", onDrag, { passive: false });
        document.addEventListener("touchend", onDragEnd);
      }
      function onDrag(e) {
        if (!dragging) return;
        e.preventDefault();
        const rect = waveInner.getBoundingClientRect();
        const cx = e.touches ? e.touches[0].clientX : e.clientX;
        let p = Math.max(0, Math.min(1, (cx - rect.left) / rect.width));
        if (dragging === "a") aPos = p;
        else bPos = p;
        updateMarkers();
      }
      function onDragEnd() {
        if (dragging)
          (dragging === "a" ? markerA : markerB).classList.remove("dragging");
        dragging = null;
        document.removeEventListener("mousemove", onDrag);
        document.removeEventListener("mouseup", onDragEnd);
        document.removeEventListener("touchmove", onDrag);
        document.removeEventListener("touchend", onDragEnd);
      }
      markerA.addEventListener("mousedown", (e) => onMarkerDown("a", e));
      markerA.addEventListener("touchstart", (e) => onMarkerDown("a", e), {
        passive: false,
      });
      markerB.addEventListener("mousedown", (e) => onMarkerDown("b", e));
      markerB.addEventListener("touchstart", (e) => onMarkerDown("b", e), {
        passive: false,
      });

      // Click waveform = seek
      canvas.addEventListener("click", (e) => {
        if (dragging) return;
        const rect = waveInner.getBoundingClientRect();
        seekPos = Math.max(
          0,
          Math.min(1, (e.clientX - rect.left) / rect.width),
        );
        updateSeekUI();
        if (isPlaying) startPlayback(posToTime(seekPos));
      });

      // Set A / Set B at playhead
      $("#setABtn").addEventListener("click", () => {
        aPos = seekPos;
        updateMarkers();
      });
      $("#setBBtn").addEventListener("click", () => {
        bPos = seekPos;
        updateMarkers();
      });

      // Seekbar
      let seekDragging = false;
      function onSeekDown(e) {
        e.preventDefault();
        seekDragging = true;
        seekThumb.classList.add("active");
        onSeekMove(e);
        document.addEventListener("mousemove", onSeekMove);
        document.addEventListener("mouseup", onSeekUp);
        document.addEventListener("touchmove", onSeekMove, {
          passive: false,
        });
        document.addEventListener("touchend", onSeekUp);
      }
      function onSeekMove(e) {
        if (!seekDragging) return;
        e.preventDefault();
        const rect = seekbarWrap.getBoundingClientRect();
        const cx = e.touches ? e.touches[0].clientX : e.clientX;
        seekPos = Math.max(0, Math.min(1, (cx - rect.left) / rect.width));
        updateSeekUI();
      }
      function onSeekUp() {
        seekDragging = false;
        seekThumb.classList.remove("active");
        document.removeEventListener("mousemove", onSeekMove);
        document.removeEventListener("mouseup", onSeekUp);
        document.removeEventListener("touchmove", onSeekMove);
        document.removeEventListener("touchend", onSeekUp);
        if (isPlaying) startPlayback(posToTime(seekPos));
      }
      seekThumb.addEventListener("mousedown", onSeekDown);
      seekThumb.addEventListener("touchstart", onSeekDown, {
        passive: false,
      });
      seekbarWrap.addEventListener("click", (e) => {
        if (e.target === seekThumb) return;
        const rect = seekbarWrap.getBoundingClientRect();
        seekPos = Math.max(
          0,
          Math.min(1, (e.clientX - rect.left) / rect.width),
        );
        updateSeekUI();
        if (isPlaying) startPlayback(posToTime(seekPos));
      });

      // Tooltip
      waveInner.addEventListener("mousemove", (e) => {
        if (dragging) {
          tooltip.style.display = "none";
          return;
        }
        const rect = waveInner.getBoundingClientRect();
        const p = Math.max(
          0,
          Math.min(1, (e.clientX - rect.left) / rect.width),
        );
        tooltip.textContent = fmt(posToTime(p));
        tooltip.style.left = e.clientX - rect.left + "px";
        tooltip.style.display = "block";
      });
      waveInner.addEventListener("mouseleave", () => {
        tooltip.style.display = "none";
      });

      // Playback
      function startPlayback(from, to) {
        stopPlayback(true);
        if (!audioBuffer) return;
        if (audioCtx.state === "suspended") audioCtx.resume();
        sourceNode = audioCtx.createBufferSource();
        sourceNode.buffer = audioBuffer;
        sourceNode.playbackRate.value = playbackRate;
        sourceNode.connect(gainNode);
        stopAtTime = to !== undefined ? to : audioBuffer.duration;
        const dur = stopAtTime - from;
        sourceNode.start(0, from, dur > 0 ? dur : undefined);
        startedAt = audioCtx.currentTime;
        playOffset = from;
        isPlaying = true;
        sourceNode.onended = () => {
          if (isPlaying) stopPlayback();
        };
        tickPlayhead();
      }

      function stopPlayback(internal) {
        if (isPlaying && audioBuffer) {
          const elapsed = (audioCtx.currentTime - startedAt) * playbackRate;
          const cur = playOffset + elapsed;
          seekPos = timeToPos(Math.min(cur, audioBuffer.duration));
        }
        isPlaying = false;
        if (sourceNode) {
          try {
            sourceNode.stop();
          } catch (e) {}
          sourceNode = null;
        }
        cancelAnimationFrame(animFrame);
        if (!internal) updateSeekUI();
      }

      function tickPlayhead() {
        if (!isPlaying) return;
        const elapsed = (audioCtx.currentTime - startedAt) * playbackRate;
        const cur = playOffset + elapsed;
        seekPos = timeToPos(cur);
        updateSeekUI();
        if (cur >= stopAtTime) {
          stopPlayback();
          return;
        }
        animFrame = requestAnimationFrame(tickPlayhead);
      }

      $("#playBtn").addEventListener("click", () => {
        if (isPlaying) stopPlayback();
        else startPlayback(posToTime(seekPos));
      });
      $("#playSelBtn").addEventListener("click", () => {
        const lo = Math.min(posToTime(aPos), posToTime(bPos));
        const hi = Math.max(posToTime(aPos), posToTime(bPos));
        if (hi - lo < 0.05) return;
        startPlayback(lo, hi);
      });
      $("#stopBtn").addEventListener("click", () => stopPlayback());

      // Speed
      const speeds = [0.5, 1, 1.5, 2];
      function setSpeed(s) {
        playbackRate = s;
        $$(".speed-btn").forEach((b) => {
          b.classList.toggle("active", parseFloat(b.dataset.speed) === s);
        });
        if (sourceNode) sourceNode.playbackRate.value = s;
      }
      $$(".speed-btn").forEach((b) => {
        b.addEventListener("click", () =>
          setSpeed(parseFloat(b.dataset.speed)),
        );
      });

      // Volume
      $("#volSlider").addEventListener("input", (e) => {
        if (gainNode) gainNode.gain.value = parseFloat(e.target.value);
      });

      // Auto-advance toggle
      $("#autoAdvToggle").addEventListener("click", () => {
        autoAdvance = !autoAdvance;
        $("#autoAdvToggle").classList.toggle("on", autoAdvance);
      });

      // Keyboard
      document.addEventListener("keydown", (e) => {
        // Close shortcuts overlay
        if (e.code === "Escape") {
          $("#scOverlay").classList.remove("vis");
          return;
        }
        if ($("#scOverlay").classList.contains("vis")) return;
        if (!audioBuffer) return;
        if (e.target.tagName === "INPUT") return;

        if (e.code === "Space") {
          e.preventDefault();
          if (isPlaying) stopPlayback();
          else startPlayback(posToTime(seekPos));
        }
        if (e.code === "Enter") {
          e.preventDefault();
          addClip();
        }

        const nudge = e.shiftKey ? 5 : 1;
        if (e.code === "ArrowRight") {
          e.preventDefault();
          seekPos = Math.min(1, seekPos + timeToPos(nudge));
          updateSeekUI();
          if (isPlaying) startPlayback(posToTime(seekPos));
        }
        if (e.code === "ArrowLeft") {
          e.preventDefault();
          seekPos = Math.max(0, seekPos - timeToPos(nudge));
          updateSeekUI();
          if (isPlaying) startPlayback(posToTime(seekPos));
        }
        if (e.code === "KeyA") {
          aPos = seekPos;
          updateMarkers();
        }
        if (e.code === "KeyB") {
          bPos = seekPos;
          updateMarkers();
        }
        if (e.code === "KeyP") {
          const lo = Math.min(posToTime(aPos), posToTime(bPos));
          const hi = Math.max(posToTime(aPos), posToTime(bPos));
          if (hi - lo >= 0.05) startPlayback(lo, hi);
        }
        if (e.code === "KeyS") {
          const idx = speeds.indexOf(playbackRate);
          setSpeed(speeds[(idx + 1) % speeds.length]);
        }
      });

      // Shortcuts overlay
      $("#scBtn").addEventListener("click", () =>
        $("#scOverlay").classList.add("vis"),
      );
      $("#scClose").addEventListener("click", () =>
        $("#scOverlay").classList.remove("vis"),
      );
      $("#scOverlay").addEventListener("click", (e) => {
        if (e.target === $("#scOverlay"))
          $("#scOverlay").classList.remove("vis");
      });

      // Add clip
      $("#addClipBtn").addEventListener("click", addClip);

      function addClip() {
        if (!audioBuffer) return;
        clipCount++;
        const lo = Math.min(posToTime(aPos), posToTime(bPos));
        const hi = Math.max(posToTime(aPos), posToTime(bPos));
        if (hi - lo < 0.1) {
          showStatus(
            "Selection too short — drag markers further apart.",
            "error",
          );
          setTimeout(hideStatus, 2500);
          return;
        }

        const row = document.createElement("div");
        row.className = "clip-row";
        row.dataset.start = lo;
        row.dataset.end = hi;
        row.innerHTML = `
    <span class="clip-num">#${clipCount}</span>
    <span class="clip-range">${fmtShort(lo)} → ${fmtShort(hi)}</span>
    <input class="clip-name-input" value="clip_${clipCount}"/>
    <button class="clip-play" title="Preview"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21"/></svg></button>
    <button class="clip-del" title="Remove"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
  `;
        row.querySelector(".clip-play").addEventListener("click", () => {
          startPlayback(
            parseFloat(row.dataset.start),
            parseFloat(row.dataset.end),
          );
        });
        row.querySelector(".clip-del").addEventListener("click", () => {
          row.remove();
          updateClipVis();
        });
        clipList.appendChild(row);
        updateClipVis();
        showStatus(
          `Clip #${clipCount} added  (${fmtShort(lo)} → ${fmtShort(hi)})`,
          "done",
        );
        setTimeout(hideStatus, 1800);

        // Auto-advance: move A to where B was
        if (autoAdvance) {
          const oldB = Math.max(aPos, bPos);
          aPos = oldB;
          // Push B forward by same duration or to end
          const dur = hi - lo;
          bPos = Math.min(1, oldB + timeToPos(dur));
          updateMarkers();
        }
      }

      function updateClipVis() {
        const has = clipList.children.length > 0;
        $("#clipsSection").classList.toggle("vis", has);
        exportBar.classList.toggle("vis", has);
      }

      // Export
      $("#exportBtn").addEventListener("click", exportAll);
      async function exportAll() {
        const rows = clipList.querySelectorAll(".clip-row");
        if (!rows.length) return;
        $("#exportBtn").disabled = true;
        try {
          for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            const start = parseFloat(r.dataset.start),
              end = parseFloat(r.dataset.end);
            const name =
              r.querySelector(".clip-name-input").value || `clip_${i + 1}`;
            showStatus(
              `Encoding ${i + 1}/${rows.length}: ${name}...`,
              "processing",
            );
            await encodeMP3(start, end, name);
          }
          showStatus(`Done! ${rows.length} clip(s) downloaded.`, "done");
        } catch (e) {
          showStatus("Export failed: " + e.message, "error");
        }
        $("#exportBtn").disabled = false;
      }

      function encodeMP3(start, end, name) {
        return new Promise((resolve) => {
          const sr = audioBuffer.sampleRate,
            nCh = Math.min(audioBuffer.numberOfChannels, 2);
          const s0 = Math.floor(start * sr),
            s1 = Math.floor(end * sr),
            len = s1 - s0;
          const channels = [];
          for (let c = 0; c < nCh; c++)
            channels.push(audioBuffer.getChannelData(c).slice(s0, s1));
          const enc = new lamejs.Mp3Encoder(nCh, sr, 192);
          const mp3 = [],
            bs = 1152;
          for (let i = 0; i < len; i += bs) {
            const left = f32to16(channels[0], i, bs);
            let buf;
            if (nCh > 1)
              buf = enc.encodeBuffer(left, f32to16(channels[1], i, bs));
            else buf = enc.encodeBuffer(left);
            if (buf.length) mp3.push(buf);
          }
          const tail = enc.flush();
          if (tail.length) mp3.push(tail);
          const blob = new Blob(mp3, { type: "audio/mp3" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = name.endsWith(".mp3") ? name : name + ".mp3";
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(a.href);
          setTimeout(resolve, 250);
        });
      }

      function f32to16(f, off, len) {
        const end = Math.min(off + len, f.length),
          n = end - off;
        const out = new Int16Array(n);
        for (let i = 0; i < n; i++) {
          const s = Math.max(-1, Math.min(1, f[off + i]));
          out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        return out;
      }

      window.addEventListener("resize", () => {
        if (audioBuffer) drawWaveform();
      });
    })();
  }, []);

  return (
    <div ref={containerRef}>
      <div className="app">
        <h1>Audio Clip Splitter</h1>
        <p className="subtitle">
          Click waveform to seek. Drag
          <span style={{ color: "var(--marker-a)" }}>A</span>/
          <span style={{ color: "var(--marker-b)" }}>B</span>
          markers or use Set buttons. Preview, then add clips.
        </p>

        <div className="upload-zone" id="uploadZone">
          <input type="file" id="fileInput" accept="audio/*" />
          <div className="icon">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
          </div>
          <p>
            Drop audio here or <strong>browse</strong>
          </p>
          <p style={{ fontSize: "11px", marginTop: "5px", opacity: 0.45 }}>
            MP3, WAV, M4A, OGG, FLAC
          </p>
        </div>

        <div className="file-bar" id="fileBar">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--accent)"
            stroke-width="2"
          >
            <path d="M9 18V5l12-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="16" r="3" />
          </svg>
          <span className="fname" id="fName"></span>
          <span className="fdur" id="fDur"></span>
          <button className="remove" id="removeBtn">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* <!-- Waveform --> */}
        <div className="wave-outer" id="waveOuter">
          <div className="wave-scroll" id="waveScroll">
            <div className="wave-inner" id="waveInner">
              <canvas id="waveform"></canvas>
              <div className="selection-overlay" id="selOverlay"></div>
              <div
                className="marker ma"
                id="markerA"
                data-label="A"
                style={{ left: "25%" }}
              ></div>
              <div
                className="marker mb"
                id="markerB"
                data-label="B"
                style={{ left: "75%" }}
                
              ></div>
              <div className="playhead" id="playhead">
                <div className="playhead-time" id="phLabel">
                  0:00.0
                </div>
              </div>
              <div className="time-tooltip" id="tooltip"></div>
            </div>
          </div>
        </div>

        {/* <!-- Zoom --> */}
        <div className="zoom-bar" id="zoomBar">
          <label>Zoom</label>
          <input
            type="range"
            className="zoom-slider"
            id="zoomSlider"
            min="1"
            max="8"
            step="0.5"
            value="1"
          />
          <span className="zoom-val" id="zoomVal">
            1x
          </span>
          <div className="spacer"></div>
        </div>

        {/* <!-- Seekbar --> */}
        <div className="seekbar-wrap" id="seekbarWrap">
          <div className="seekbar-track">
            <div className="seekbar-fill" id="seekFill"></div>
          </div>
          <div className="seekbar-thumb" id="seekThumb"></div>
        </div>

        {/* <!-- Controls row 1: transport + markers --> */}
        <div className="controls" id="controls">
          <button
            className="ctrl-btn primary"
            id="playBtn"
            title="Play from playhead"
          >
            <svg viewBox="0 0 24 24" fill="currentColor">
              <polygon points="5,3 19,12 5,21" />
            </svg>
            Play
          </button>
          <button
            className="ctrl-btn"
            id="playSelBtn"
            title="Play A→B selection"
          >
            <svg viewBox="0 0 24 24" fill="currentColor">
              <polygon points="5,3 19,12 5,21" />
            </svg>
            A→B
          </button>
          <button className="ctrl-btn" id="stopBtn" title="Stop">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="6" width="12" height="12" rx="1" />
            </svg>
            Stop
          </button>

          <div className="sep"></div>

          <button
            className="ctrl-btn green"
            id="setABtn"
            title="Set marker A at playhead"
          >
            Set A
          </button>
          <button
            className="ctrl-btn orange"
            id="setBBtn"
            title="Set marker B at playhead"
          >
            Set B
          </button>

          <div className="sep"></div>

          <div className="marker-time">
            <span className="dot w"></span>
            <span id="phTime">0:00.0</span>
          </div>
          <div className="marker-time">
            <span className="dot a"></span>
            <span id="aTime">0:00.0</span>
          </div>
          <div className="marker-time">
            <span className="dot b"></span>
            <span id="bTime">0:00.0</span>
          </div>

          <div className="spacer"></div>

          <button
            className="ctrl-btn add-clip"
            id="addClipBtn"
            title="Save A-B as clip"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add Clip
          </button>
        </div>

        {/* <!-- Controls row 2: speed, volume, auto-advance, shortcuts --> */}
        <div className="controls-row2" id="controlsRow2">
          <div className="speed-group">
            <label>Speed</label>
            <button className="speed-btn" data-speed="0.5">
              0.5x
            </button>
            <button className="speed-btn active" data-speed="1">
              1x
            </button>
            <button className="speed-btn" data-speed="1.5">
              1.5x
            </button>
            <button className="speed-btn" data-speed="2">
              2x
            </button>
          </div>

          <div className="vol-group">
            <svg
              className="vol-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            </svg>
            <input
              type="range"
              className="vol-slider"
              id="volSlider"
              min="0"
              max="1"
              step="0.05"
              value="1"
            />
          </div>

          <div
            className="auto-adv-toggle on"
            id="autoAdvToggle"
            title="After adding a clip, move marker A to where B was"
          >
            <div className="toggle-track"></div>
            Auto-advance
          </div>

          <div className="spacer"></div>

          <button
            className="shortcut-btn"
            id="scBtn"
            title="Show keyboard shortcuts"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <rect x="2" y="6" width="20" height="12" rx="2" />
              <line x1="6" y1="10" x2="6" y2="10" />
              <line x1="10" y1="10" x2="10" y2="10" />
              <line x1="14" y1="10" x2="14" y2="10" />
              <line x1="18" y1="10" x2="18" y2="10" />
              <line x1="8" y1="14" x2="16" y2="14" />
            </svg>
            Shortcuts
          </button>
        </div>

        {/* <!-- Clips --> */}
        <div className="clips-section" id="clipsSection">
          <h2>Clips</h2>
          <div className="clip-list" id="clipList"></div>
          <div className="export-bar" id="exportBar">
            <button className="export-btn" id="exportBtn">
              Export All as MP3
            </button>
          </div>
        </div>

        <div className="status" id="status"></div>
      </div>

      {/* <!-- Shortcuts overlay --> */}
      <div className="sc-overlay" id="scOverlay">
        <div className="sc-box">
          <h3>Keyboard Shortcuts</h3>
          <div className="sc-row">
            <span className="desc">Play / Pause from playhead</span>
            <kbd>Space</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Add clip from A→B</span>
            <kbd>Enter</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Seek ±1 second</span>
            <kbd>← →</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Seek ±5 seconds</span>
            <kbd>Shift + ← →</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Set marker A at playhead</span>
            <kbd>A</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Set marker B at playhead</span>
            <kbd>B</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Play A→B selection</span>
            <kbd>P</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Toggle speed (cycle)</span>
            <kbd>S</kbd>
          </div>
          <div className="sc-row">
            <span className="desc">Close this overlay</span>
            <kbd>Esc</kbd>
          </div>
          <button className="sc-close" id="scClose">
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
