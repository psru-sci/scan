'use client';

import { useEffect, useRef, useState } from 'react';

// Simulates a scanned document: grayscale + contrast/brightness boost.
function scanify(imageData) {
  const d = imageData.data;
  const contrast = 1.35;
  const brightness = 18;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    let v = (gray - 128) * contrast + 128 + brightness;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
  }
  return imageData;
}

function makeId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function renderToScannedDataUrl(source, naturalW, naturalH) {
  const maxDim = 2200;
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
  const w = Math.round(naturalW * scale);
  const h = Math.round(naturalH * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  scanify(imageData);
  ctx.putImageData(imageData, 0, 0);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.9), width: w, height: h };
}

export default function Page() {
  const videoRef = useRef(null);
  const fileInputRef = useRef(null);
  const streamRef = useRef(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [showScanline, setShowScanline] = useState(false);
  const [pages, setPages] = useState([]);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isOcrLoading, setIsOcrLoading] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [ocrError, setOcrError] = useState('');
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStage, setOcrStage] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraReady(true);
      } catch (e) {
        setCameraError(true);
      }
    }
    start();
    return () => {
      cancelled = true;
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function triggerScanline() {
    setShowScanline(true);
    setTimeout(() => setShowScanline(false), 1100);
  }

  function addPage(dataUrl, width, height) {
    setPages((prev) => [...prev, { id: makeId(), dataUrl, width, height }]);
  }

  function removePage(id) {
    setPages((prev) => prev.filter((p) => p.id !== id));
  }

  function handleCapture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const { dataUrl, width, height } = renderToScannedDataUrl(video, video.videoWidth, video.videoHeight);
    addPage(dataUrl, width, height);
    triggerScanline();
  }

  function handleFileSelect(e) {
    const files = Array.from(e.target.files || []);
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const { dataUrl, width, height } = renderToScannedDataUrl(img, img.naturalWidth, img.naturalHeight);
          addPage(dataUrl, width, height);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  }

  async function handleDownloadPdf() {
    if (pages.length === 0) return;
    setIsGeneratingPdf(true);
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      const pageWidth = 210;
      const pageHeight = 297;
      const margin = 8;
      pages.forEach((p, idx) => {
        if (idx > 0) doc.addPage();
        const maxW = pageWidth - margin * 2;
        const maxH = pageHeight - margin * 2;
        const ratio = Math.min(maxW / p.width, maxH / p.height);
        const w = p.width * ratio;
        const h = p.height * ratio;
        const x = (pageWidth - w) / 2;
        const y = (pageHeight - h) / 2;
        doc.addImage(p.dataUrl, 'JPEG', x, y, w, h);
      });
      doc.save(`scan-${Date.now()}.pdf`);
    } finally {
      setIsGeneratingPdf(false);
    }
  }

  async function handleOcr() {
    if (pages.length === 0) return;
    setIsOcrLoading(true);
    setOcrError('');
    setOcrText('');
    setOcrProgress(0);
    setOcrStage('กำลังเตรียมเครื่องมือ OCR (ครั้งแรกอาจโหลดโมเดลภาษาสักครู่)…');
    let worker;
    try {
      const { createWorker } = await import('tesseract.js');
      // ถอดข้อความฟรีทั้งหมดในเบราว์เซอร์ ไม่ต้องใช้ API key / ไม่มีค่าใช้จ่าย
      worker = await createWorker(['tha', 'eng'], 1, {
        logger: (m) => {
          if (m.status === 'recognizing text') {
            setOcrProgress(Math.round((m.progress || 0) * 100));
          }
        },
      });

      let combined = '';
      for (let i = 0; i < pages.length; i++) {
        setOcrStage(`กำลังถอดข้อความหน้า ${i + 1} จาก ${pages.length}`);
        setOcrProgress(0);
        const { data } = await worker.recognize(pages[i].dataUrl);
        combined += `--- หน้า ${i + 1} ---\n${(data.text || '').trim()}\n\n`;
      }
      setOcrText(combined.trim());
    } catch (e) {
      setOcrError(e?.message || 'แปลงข้อความไม่สำเร็จ ลองใหม่อีกครั้ง');
    } finally {
      if (worker) {
        try {
          await worker.terminate();
        } catch (_) {
          // ignore
        }
      }
      setIsOcrLoading(false);
      setOcrStage('');
    }
  }

  function handleDownloadTxt() {
    const blob = new Blob([ocrText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scan-text-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="app">
      <header className="header">
        <div>
          <span className="eyebrow">เอกสาร → ดิจิทัล</span>
          <h1>SCAN</h1>
        </div>
        <div className="meta">ถ่ายภาพ · ฟิลเตอร์สแกนอัตโนมัติ · PDF ขนาด A4 · ถอดข้อความฟรี ไม่ต้องใช้ API key</div>
      </header>

      <div className="grid">
        <section className="panel">
          <div className="panel-title">กล้อง</div>
          <div className="glass">
            {!cameraError ? (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video ref={videoRef} playsInline muted />
            ) : (
              <div className="placeholder">
                ไม่พบกล้อง หรือยังไม่ได้อนุญาตการใช้งาน
                <br />
                เลือกรูปจากอุปกรณ์แทนได้ด้านล่าง
              </div>
            )}
            {showScanline && <div className="scanline" />}
          </div>
          <div className="camera-controls">
            <button type="button" className="icon-btn" onClick={() => fileInputRef.current?.click()}>
              เลือกรูป
            </button>
            <button
              type="button"
              className="shutter"
              onClick={handleCapture}
              disabled={cameraError || !cameraReady}
              aria-label="ถ่ายภาพ"
            />
            <div style={{ width: 74 }} />
          </div>
          <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFileSelect} />
          <p className="hint">
            ฟิลเตอร์สแกน (ขาวดำ + เพิ่มคอนทราสต์) ถูกใช้อัตโนมัติทุกครั้งที่ถ่ายหรือเลือกภาพ · การถอดข้อความ (OCR) ประมวลผลในเบราว์เซอร์
            ฟรี 100% ไม่ต้องใช้ API key
          </p>
        </section>

        <section className="panel">
          <div className="panel-title">
            หน้าเอกสาร <span className="count">{pages.length}</span>
          </div>
          {pages.length === 0 ? (
            <div className="empty-tray">ยังไม่มีหน้าเอกสาร — ถ่ายภาพเพื่อเริ่มต้น</div>
          ) : (
            <div className="tray">
              {pages.map((p, i) => (
                <div className="page-card" key={p.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.dataUrl} alt={`หน้า ${i + 1}`} />
                  <span className="idx">{i + 1}</span>
                  <button type="button" className="remove" onClick={() => removePage(p.id)} aria-label="ลบหน้านี้">
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleDownloadPdf}
              disabled={pages.length === 0 || isGeneratingPdf}
            >
              {isGeneratingPdf ? 'กำลังสร้าง PDF…' : `ดาวน์โหลด PDF (${pages.length} หน้า)`}
            </button>
            <button
              type="button"
              className="btn btn-laser"
              onClick={handleOcr}
              disabled={pages.length === 0 || isOcrLoading}
            >
              {isOcrLoading ? 'กำลังแปลงข้อความ…' : 'แปลงข้อความ (OCR ฟรี)'}
            </button>
          </div>

          {ocrError && <div className="error-msg">{ocrError}</div>}

          {(isOcrLoading || ocrText) && (
            <div style={{ marginTop: 18 }}>
              <div className="ocr-status">
                {isOcrLoading ? (
                  <>
                    <span className="dot" /> {ocrStage || 'กำลังถอดข้อความ'}
                    {ocrProgress > 0 ? ` (${ocrProgress}%)` : ''}
                  </>
                ) : (
                  'ผลลัพธ์ข้อความ'
                )}
              </div>
              <textarea
                className="ocr-output"
                value={ocrText}
                onChange={(e) => setOcrText(e.target.value)}
                placeholder={isOcrLoading ? 'กำลังประมวลผล…' : ''}
              />
              {ocrText && (
                <div className="actions">
                  <button type="button" className="btn" onClick={handleDownloadTxt}>
                    ดาวน์โหลดข้อความ (.txt)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
