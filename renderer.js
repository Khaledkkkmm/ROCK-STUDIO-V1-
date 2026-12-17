const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const savedSettings = (() => {
  try { return JSON.parse(localStorage.getItem('rock-studio-settings') || '{}'); }
  catch { return {}; }
})();

const state = {
  deviceInfo: null,
  recorder: null,
  stream: null,
  microphoneStream: null,
  audioContext: null,
  recordingParts: [],
  recordingStartedAt: 0,
  startedAt: 0,
  timer: null,
  toastTimer: null,
  recordingState: 'idle',
  gallery: []
};

function showToast(message, isError = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('show'), 3400);
}

function saveSettings() {
  localStorage.setItem('rock-studio-settings', JSON.stringify({
    systemAudio: $('#system-audio').checked,
    microphoneAudio: $('#microphone-audio').checked,
    resolution: $('#resolution').value,
    frameRate: $('#frame-rate').value,
    lightTheme: document.body.classList.contains('light-theme')
  }));
}

function updateSelectedSummary() {
  const resolution = $('#resolution').value;
  $('#summary-quality').innerHTML = `${resolution}p <small>${resolution === '2160' ? '4K' : resolution === '1440' ? 'QHD' : 'Full HD'}</small>`;
  $('#summary-fps').innerHTML = `${$('#frame-rate').value} <small>FPS</small>`;
}

function updateNavigation(pageName) {
  $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.page === pageName));
  $$('.page').forEach(page => page.classList.toggle('active-page', page.id === `page-${pageName}`));
  const labels = { home: 'الرئيسية', settings: 'الإعدادات', gallery: 'المعرض', about: 'معلومات التطبيق' };
  $('#page-breadcrumb').textContent = labels[pageName];
  if (pageName === 'gallery') refreshGallery();
}

function setRecordingState(recordingState) {
  state.recordingState = recordingState;
  const button = $('#record-button');
  const label = $('#record-button-text');
  button.classList.toggle('is-recording', recordingState === 'recording');
  button.classList.toggle('is-paused', recordingState === 'paused');
  label.textContent = recordingState === 'recording' ? 'إيقاف مؤقت'
    : recordingState === 'paused' ? 'استئناف التسجيل' : 'ابدأ التسجيل';
  $('#top-status').textContent = recordingState === 'recording' ? 'تسجيل جارٍ'
    : recordingState === 'paused' ? 'التسجيل متوقف مؤقتًا' : 'جاهز للتسجيل';
  window.rockStudio.setRecordingState(recordingState === 'idle' ? 'idle' : 'recording');
}

function formatDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return [hours, minutes, remainder].map(part => String(part).padStart(2, '0')).join(':');
}

async function startRecording() {
  if (state.recordingState === 'recording') {
    state.recorder.pause();
    setRecordingState('paused');
    clearInterval(state.timer);
    showToast('تم إيقاف التسجيل مؤقتًا. اضغط F9 للاستئناف.');
    return;
  }
  if (state.recordingState === 'paused') {
    state.recorder.resume();
    setRecordingState('recording');
    state.startedAt = Date.now() - state.recordingStartedAt;
    state.timer = setInterval(updateElapsed, 500);
    showToast('تم استئناف التسجيل.');
    return;
  }

  const resolution = Number($('#resolution').value);
  const frameRate = Number($('#frame-rate').value);
  let screenStream;
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: Math.round(resolution * 16 / 9) },
        height: { ideal: resolution },
        frameRate: { ideal: frameRate }
      },
      audio: $('#system-audio').checked && state.deviceInfo?.systemAudioSupported
    });

    const videoTrack = screenStream.getVideoTracks()[0];
    if (!videoTrack) throw new Error('لم يتم العثور على مسار فيديو للشاشة.');

    const inputStreams = [screenStream];
    if ($('#microphone-audio').checked) {
      state.microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      inputStreams.push(state.microphoneStream);
    }

    const mixedStream = new MediaStream([videoTrack]);
    const audioTracks = inputStreams.flatMap(stream => stream.getAudioTracks());
    if (audioTracks.length) {
      state.audioContext = new AudioContext();
      await state.audioContext.resume();
      const destination = state.audioContext.createMediaStreamDestination();
      for (const stream of inputStreams) {
        if (stream.getAudioTracks().length) {
          state.audioContext.createMediaStreamSource(stream).connect(destination);
        }
      }
      destination.stream.getAudioTracks().forEach(track => mixedStream.addTrack(track));
    }

    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find(candidate => MediaRecorder.isTypeSupported(candidate));
    state.recordingParts = [];
    state.stream = screenStream;
    const recorderOptions = mimeType ? { mimeType } : undefined;
    state.recorder = new MediaRecorder(mixedStream, recorderOptions);
    state.recorder.ondataavailable = event => {
      if (event.data.size) state.recordingParts.push(event.data);
    };
    state.recorder.onerror = event => {
      showToast(`تعذّر إكمال التسجيل: ${event.error?.message || 'خطأ غير معروف'}`, true);
      stopRecording();
    };
    state.recorder.onstop = saveFinishedRecording;
    videoTrack.addEventListener('ended', stopRecording, { once: true });
    state.recordingStartedAt = 0;
    state.startedAt = Date.now();
    state.recorder.start(1000);
    setRecordingState('recording');
    state.timer = setInterval(updateElapsed, 500);
    const actual = videoTrack.getSettings();
    const audioMessage = $('#system-audio').checked && !state.deviceInfo?.systemAudioSupported
      ? 'التقاط صوت النظام غير مدعوم على هذا النظام، تم بدء الفيديو فقط.'
      : `بدأ التسجيل${actual.width ? ` بدقة ${actual.width}×${actual.height}` : ''}${actual.frameRate ? ` · ${Math.round(actual.frameRate)} FPS` : ''}. اضغط F8 للحفظ.`;
    showToast(audioMessage, $('#system-audio').checked && !state.deviceInfo?.systemAudioSupported);
  } catch (error) {
    screenStream?.getTracks().forEach(track => track.stop());
    state.microphoneStream?.getTracks().forEach(track => track.stop());
    state.microphoneStream = null;
    await closeAudioContext();
    if (error.name === 'NotAllowedError') showToast('تم إلغاء إذن التقاط الشاشة أو الميكروفون.', true);
    else showToast(`تعذّر بدء التسجيل: ${error.message}`, true);
  }
}

function updateElapsed() {
  if (state.recordingState !== 'recording') return;
  state.recordingStartedAt = Date.now() - state.startedAt;
  $('#top-status').textContent = `تسجيل جارٍ · ${formatDuration(Math.floor(state.recordingStartedAt / 1000))}`;
}

function stopRecording() {
  if (!state.recorder || state.recordingState === 'idle' || state.recorder.state === 'inactive') return;
  if (state.recorder.state === 'paused') state.recorder.resume();
  state.recorder.stop();
  clearInterval(state.timer);
  setRecordingState('idle');
}

async function saveFinishedRecording() {
  const blob = new Blob(state.recordingParts, { type: state.recorder?.mimeType || 'video/webm' });
  state.stream?.getTracks().forEach(track => track.stop());
  state.microphoneStream?.getTracks().forEach(track => track.stop());
  state.stream = null;
  state.microphoneStream = null;
  state.recorder = null;
  state.recordingParts = [];
  await closeAudioContext();
  if (!blob.size) {
    showToast('لم ينتج عن التسجيل ملف يمكن حفظه.', true);
    return;
  }

  try {
    await window.rockStudio.saveRecording(new Uint8Array(await blob.arrayBuffer()));
    showToast('تم حفظ التسجيل في مجلد الفيديوهات.');
    await refreshGallery();
  } catch (error) {
    showToast(`تعذّر حفظ التسجيل: ${error.message}`, true);
  }
}

async function closeAudioContext() {
  if (!state.audioContext) return;
  const context = state.audioContext;
  state.audioContext = null;
  if (context.state !== 'closed') await context.close();
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function formatFileSize(bytes) {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

async function refreshGallery() {
  try {
    state.gallery = await window.rockStudio.listRecordings();
    $('#gallery-count').textContent = state.gallery.length;
    $('#summary-recordings').innerHTML = `${state.gallery.length} <small>فيديو</small>`;
    renderRecentRecording();
    const gallery = $('#gallery-list');
    if (!state.gallery.length) {
      gallery.innerHTML = '<div class="gallery-empty"><div class="gallery-empty-icon">◉</div><strong>لسه مفيش تسجيلات</strong><span>ابدأ أول تسجيل لك، وهتلاقيه محفوظ هنا.</span></div>';
      return;
    }
    gallery.innerHTML = state.gallery.map((recording, index) => {
      const date = new Date(recording.createdAt).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
      return `<article class="recording-card"><div class="recording-art">◉</div><div class="recording-info"><div class="recording-name" title="${escapeHtml(recording.name)}">${escapeHtml(recording.name)}</div><div class="recording-meta"><span>${escapeHtml(date)}</span><span>${formatFileSize(recording.size)}</span></div><div class="recording-actions"><button data-open="${index}">▶ تشغيل</button><button class="delete" data-delete="${index}">حذف</button></div></div></article>`;
    }).join('');
  } catch (error) {
    showToast(`تعذّر تحميل المعرض: ${error.message}`, true);
  }
}

function renderRecentRecording() {
  const recent = state.gallery[0];
  const container = $('.recent-empty');
  if (!container) return;
  if (!recent) {
    container.innerHTML = '<span class="empty-icon">◉</span><strong>مساحة إبداعك تبدأ هنا</strong><span>تسجيلاتك المحفوظة بتظهر لك في المعرض.</span>';
    container.style.cursor = '';
    container.onclick = null;
    return;
  }
  container.innerHTML = `<span class="empty-icon">◉</span><strong>${escapeHtml(recent.name)}</strong><span>${formatFileSize(recent.size)} · اضغط لعرض التسجيل</span>`;
  container.style.cursor = 'pointer';
  container.onclick = () => window.rockStudio.openRecording(recent.path).catch(error => showToast(error.message, true));
}

function renderDeviceInfo(info) {
  $('#device-summary').innerHTML = `
    <div class="device-info-lines">
      <span class="device-pill"><b>المعالج</b>${escapeHtml(info.cpu)}</span>
      <span class="device-pill"><b>الأنوية</b>${info.cores}</span>
      <span class="device-pill"><b>الذاكرة</b>${info.memory} GB</span>
      <span class="device-pill"><b>كرت الشاشة</b>${escapeHtml(info.gpu)}</span>
      <span class="device-pill"><b>الشاشة</b>${info.displays[0]?.width || '—'} × ${info.displays[0]?.height || '—'}</span>
    </div>`;
  $('#audio-note').textContent = info.systemAudioSupported
    ? 'فعّل مصدرًا واحدًا أو الاثنين معًا لمزج الصوت تلقائيًا.'
    : 'صوت النظام متاح على Windows وmacOS الحديثين؛ الميكروفون متاح بشكل مستقل.';
}

async function runDeviceScan(fromButton = false) {
  const overlay = $('#scan-overlay');
  const fill = $('#scan-progress');
  const percent = $('#scan-percent');
  const title = $('#scan-title');
  const description = $('#scan-description');
  overlay.hidden = false;
  title.textContent = fromButton ? 'بنفحص إمكانيات جهازك...' : 'بنجهّز مساحة التسجيل...';
  description.textContent = 'بنراجع المعالج والذاكرة وكرت الشاشة والشاشة.';
  fill.style.width = '0%';
  percent.textContent = '0%';
  let progress = 0;
  const timer = setInterval(() => {
    progress = Math.min(progress + Math.ceil(Math.random() * 8), 94);
    fill.style.width = `${progress}%`;
    percent.textContent = `${progress}%`;
  }, 100);
  try {
    const infoPromise = window.rockStudio.getDeviceInfo();
    const [info] = await Promise.all([
      infoPromise,
      new Promise(resolve => setTimeout(resolve, fromButton ? 1350 : 1150))
    ]);
    state.deviceInfo = info;
    renderDeviceInfo(info);
    clearInterval(timer);
    fill.style.width = '100%';
    percent.textContent = '100%';
    title.textContent = fromButton ? 'تم الفحص بنجاح' : 'أهلًا بك في ROCK STUDIO';
    description.textContent = `التطبيق جاهز · ${info.displays.length} شاشة · ${info.cores} نواة معالجة`;
    if (fromButton) {
      $('#scan-result').textContent = `✓ تم الفحص — ${info.cpu.split(' ').slice(0, 4).join(' ')} · ${info.memory} GB RAM`;
      $('#scan-result').hidden = false;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
    overlay.hidden = true;
  } catch (error) {
    clearInterval(timer);
    overlay.hidden = true;
    showToast(`تعذّر فحص الجهاز: ${error.message}`, true);
  }
}

function initSplash() {
  const splash = $('#splash-screen');
  const fill = $('#splash-fill');
  const percent = $('#splash-percent');
  let current = 0;
  const timer = setInterval(() => {
    current = Math.min(current + Math.ceil(Math.random() * 8), 100);
    fill.style.width = `${current}%`;
    percent.textContent = `${current}%`;
    if (current === 100) {
      clearInterval(timer);
      setTimeout(() => splash.classList.add('done'), 250);
    }
  }, 45);
}

function initialize() {
  $('#resolution').value = ['1080', '1440', '2160'].includes(String(savedSettings.resolution)) ? String(savedSettings.resolution) : '1080';
  $('#frame-rate').value = ['60', '120'].includes(String(savedSettings.frameRate)) ? String(savedSettings.frameRate) : '60';
  $('#system-audio').checked = savedSettings.systemAudio === true;
  $('#microphone-audio').checked = savedSettings.microphoneAudio === true;
  if (savedSettings.lightTheme) document.body.classList.add('light-theme');
  $('.theme-label').textContent = savedSettings.lightTheme ? 'فاتح' : 'داكن';
  updateSelectedSummary();

  $$('.nav-item').forEach(button => button.addEventListener('click', () => updateNavigation(button.dataset.page)));
  $$('[data-open-page]').forEach(button => button.addEventListener('click', () => updateNavigation(button.dataset.openPage)));
  $('#record-button').addEventListener('click', startRecording);
  $('#scan-button').addEventListener('click', () => runDeviceScan(true));
  $('#quick-scan').addEventListener('click', () => runDeviceScan(true));
  $('#resolution').addEventListener('change', () => { saveSettings(); updateSelectedSummary(); });
  $('#frame-rate').addEventListener('change', () => { saveSettings(); updateSelectedSummary(); });
  $('#system-audio').addEventListener('change', () => {
    saveSettings();
    if (state.deviceInfo && !state.deviceInfo.systemAudioSupported) {
      $('#audio-note').textContent = 'صوت النظام غير مدعوم على هذا النظام؛ الميكروفون متاح بشكل مستقل.';
    }
  });
  $('#microphone-audio').addEventListener('change', saveSettings);
  $('#theme-toggle').addEventListener('click', () => {
    document.body.classList.toggle('light-theme');
    $('.theme-label').textContent = document.body.classList.contains('light-theme') ? 'فاتح' : 'داكن';
    saveSettings();
  });
  $('#refresh-gallery').addEventListener('click', refreshGallery);
  $('#gallery-list').addEventListener('click', async event => {
    const openButton = event.target.closest('[data-open]');
    const deleteButton = event.target.closest('[data-delete]');
    if (openButton) {
      const recording = state.gallery[Number(openButton.dataset.open)];
      if (recording) {
        try { await window.rockStudio.openRecording(recording.path); }
        catch (error) { showToast(`تعذّر فتح التسجيل: ${error.message}`, true); }
      }
    }
    if (deleteButton) {
      const recording = state.gallery[Number(deleteButton.dataset.delete)];
      if (recording && confirm(`هل تريد حذف التسجيل «${recording.name}» نهائيًا؟`)) {
        try {
          await window.rockStudio.deleteRecording(recording.path);
          showToast('تم حذف التسجيل.');
          await refreshGallery();
        } catch (error) { showToast(`تعذّر حذف التسجيل: ${error.message}`, true); }
      }
    }
  });

  window.rockStudio.onShortcut(action => {
    if (action === 'toggle-recording') startRecording();
    if (action === 'stop-recording') {
      if (state.recordingState === 'idle') showToast('مافيش تسجيل شغال لإيقافه.', true);
      else stopRecording();
    }
  });

  initSplash();
  refreshGallery();
  runDeviceScan(false);
}

initialize();