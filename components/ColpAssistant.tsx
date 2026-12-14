'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  ImagePlus,
  KeyRound,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { AssistantAttachment, AssistantChatMessage, ColpRow } from '@/types/colp';
import { buildOrderedSql, downloadFile, getNextRowId } from '@/lib/colp-engine';

type ApplyMode = 'append' | 'replace';
type NullableApplyMode = ApplyMode | null;
type NullableString = string | null;
type NullableAttachment = AssistantAttachment | null;
type NullableInput = HTMLInputElement | null;
type NullableDiv = HTMLDivElement | null;

interface ColpAssistantProps {
  currentRows: ColpRow[];
  messages: AssistantChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<AssistantChatMessage[]>>;
  onApplyRows: (rows: ColpRow[], mode: ApplyMode) => void;
  onOpenGrid: () => void;
}

const API_KEY_STORAGE = 'colp_assistant_gemini_key_v1';

const QUICK_PROMPTS = [
  'Write INSERT queries for this T1 screenshot',
  'Write UPDATE queries based on this image',
  'Write DELETE queries for the shown rows',
  'Fill Data Grid for color/drivetype lookup',
];

let attachmentSeq = 1;
let msgSeq = 1;

async function fileToAttachment(file: File): Promise<AssistantAttachment> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  if (file.size < 220 * 1024 && /^image\/(png|jpeg|webp)$/i.test(file.type)) {
    const [, base64 = ''] = dataUrl.split(',');
    return {
      id: `att-${attachmentSeq++}`,
      name: file.name || `screenshot-${attachmentSeq}.png`,
      mimeType: file.type || 'image/png',
      base64,
      previewUrl: dataUrl,
    };
  }

  const compressedUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });

  const [meta = 'data:image/jpeg;base64', base64 = ''] = compressedUrl.split(',');
  const mimeMatch = meta.match(/^data:([^;]+);/i);
  return {
    id: `att-${attachmentSeq++}`,
    name: file.name || `screenshot-${attachmentSeq}.jpg`,
    mimeType: mimeMatch?.[1] || 'image/jpeg',
    base64,
    previewUrl: compressedUrl,
  };
}

function buildCompactGridContext(rows: ColpRow[]): string {
  const nonEmpty = rows.filter(
    (r) =>
      r.action ||
      r.table ||
      r.make.trim() ||
      r.model.trim() ||
      r.color_code.trim() ||
      r.trim_desc.trim()
  );
  if (nonEmpty.length === 0) return '';
  return nonEmpty
    .slice(0, 20)
    .map(
      (r, i) =>
        `Row ${i + 1}: action=${r.action}, table=${r.table}, make=${r.make}, model=${r.model}, year=${r.year}, trim=${r.trim_desc}, drive=${r.drive_type}, cab=${r.cab_style}, price=${r.base_price}, color=${r.color_code} (${r.color_description}), color_type=${r.color_type}, is_default=${r.is_default}, updateSet=${JSON.stringify(r.updateSet || {})}`
    )
    .join('\n');
}

async function openAttachmentInNewTab(att: AssistantAttachment) {
  try {
    const res = await fetch(att.previewUrl);
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch {
    const win = window.open('', '_blank');
    if (win) {
      win.document.write(
        `<body style="margin:0;background:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;"><img src="${att.previewUrl}" style="max-width:100%;height:auto;" /></body>`
      );
      win.document.close();
    }
  }
}

export function ColpAssistant({
  currentRows,
  messages,
  setMessages,
  onApplyRows,
  onOpenGrid,
}: ColpAssistantProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [statusLabel, setStatusLabel] = useState('Thinking...');
  const [autoFillGrid, setAutoFillGrid] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [customApiKey, setCustomApiKey] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<NullableString>(null);
  const [previewAttachment, setPreviewAttachment] = useState<NullableAttachment>(null);

  const fileInputRef = useRef<NullableInput>(null);
  const scrollEndRef = useRef<NullableDiv>(null);

  useEffect(() => {
    try {
      const savedKey = localStorage.getItem(API_KEY_STORAGE);
      if (savedKey) setCustomApiKey(savedKey);
    } catch {
      // Ignore storage error
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isSending, isOpen]);

  useEffect(() => {
    if (!previewAttachment) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewAttachment(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewAttachment]);

  const handleSaveApiKey = (val: string) => {
    setCustomApiKey(val);
    try {
      if (val.trim()) {
        localStorage.setItem(API_KEY_STORAGE, val.trim());
      } else {
        localStorage.removeItem(API_KEY_STORAGE);
      }
    } catch {
      // Ignore storage error
    }
  };

  const addImageFiles = async (files: FileList | File[]) => {
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return;

    const processed = await Promise.all(imageFiles.slice(0, 4).map(fileToAttachment));
    setAttachments((prev) => [...prev, ...processed].slice(0, 6));
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgFiles: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imgFiles.push(file);
      }
    }
    if (imgFiles.length > 0) {
      e.preventDefault();
      await addImageFiles(imgFiles);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) {
      await addImageFiles(e.dataTransfer.files);
    }
  };

  const handleApplyMessageRows = (msgId: string, rows: ColpRow[], mode: ApplyMode) => {
    onApplyRows(rows, mode);
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, appliedMode: mode } : m))
    );
  };

  const getCombinedSql = (msg: AssistantChatMessage): string => {
    const parts: string[] = [];
    if (msg.rows && msg.rows.length > 0) {
      const gridSql = buildOrderedSql(msg.rows).trim();
      if (gridSql) parts.push(gridSql);
    }
    if (msg.sql && msg.sql.trim()) {
      parts.push(msg.sql.trim());
    }
    return parts.join('\n\n');
  };

  const handleCopySql = async (msgId: string, sqlText: string) => {
    if (!sqlText) return;
    await navigator.clipboard.writeText(sqlText).catch(() => {});
    setCopiedMsgId(msgId);
    setTimeout(() => setCopiedMsgId((curr) => (curr === msgId ? null : curr)), 1800);
  };

  const handleDownloadSql = (sqlText: string) => {
    if (!sqlText) return;
    downloadFile(sqlText, `colp_assistant_queries_${Date.now()}.sql`, 'text/sql');
  };

  const executeAssistantRequest = async (historyToSend: AssistantChatMessage[]) => {
    const latestTurn = historyToSend[historyToSend.length - 1];
    const hasImages = Boolean(latestTurn?.images && latestTurn.images.length > 0);

    setIsSending(true);
    setStatusLabel(hasImages ? 'Analyzing screenshot & generating SQL...' : 'Thinking...');

    try {
      const payloadMessages = historyToSend
        .filter((m) => !m.error)
        .slice(-6)
        .map((m, idx, arr) => {
          let fullText = m.text;

          if (m.role === 'assistant') {
            const stateBlocks: string[] = [];
            if (m.rows && m.rows.length > 0) {
              const cleanRows = m.rows.map(({ id: _id, ...rest }) => rest);
              stateBlocks.push(
                `[Previously Generated Grid Rows JSON]:\n${JSON.stringify(cleanRows)}`
              );
            }
            if (m.sql && m.sql.trim()) {
              stateBlocks.push(`[Previously Generated SQL]:\n${m.sql.trim()}`);
            }
            if (stateBlocks.length > 0) {
              fullText = `${fullText}\n\n${stateBlocks.join('\n\n')}`;
            }
          }

          return {
            role: m.role,
            text: fullText,
            images:
              idx === arr.length - 1
                ? m.images?.map((img) => ({
                    mimeType: img.mimeType,
                    base64: img.base64,
                  }))
                : undefined,
          };
        });

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customApiKey.trim()) {
        headers['x-gemini-api-key'] = customApiKey.trim();
      }

      const requestBody = JSON.stringify({
        messages: payloadMessages,
        currentGridContext: buildCompactGridContext(currentRows),
      });

      let res: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt === 1) {
          setStatusLabel('Taking a bit longer — retrying automatically...');
        }
        res = await fetch('/api/colp-assistant', {
          method: 'POST',
          headers,
          body: requestBody,
        });
        if (![502, 503, 504].includes(res.status)) {
          break;
        }
      }

      if (!res) {
        throw new Error('No response from server.');
      }

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        if (data?.code === 'MISSING_API_KEY') {
          setShowKeyPanel(true);
        }
        throw new Error(
          data?.error ||
            (res.status === 504
              ? 'Server timed out (HTTP 504). Click Retry Now below.'
              : `Request failed (HTTP ${res.status})`)
        );
      }

      const extractedRows: ColpRow[] = Array.isArray(data?.rows)
        ? data.rows.map((r: Omit<ColpRow, 'id'>) => ({
            ...r,
            id: getNextRowId(),
            updateSet: r.updateSet || {},
          }))
        : [];

      const customSql = typeof data?.sql === 'string' ? data.sql.trim() : '';
      const mode: ApplyMode = data?.suggestedMode === 'replace' ? 'replace' : 'append';
      let appliedMode: NullableApplyMode = null;

      if (autoFillGrid && extractedRows.length > 0) {
        onApplyRows(extractedRows, mode);
        appliedMode = mode;
      }

      const replyTime = new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      const assistantMsg: AssistantChatMessage = {
        id: `msg-a-${msgSeq++}`,
        role: 'assistant',
        text: data?.reply || 'Done.',
        timestamp: replyTime,
        rows: extractedRows,
        sql: customSql,
        notes: Array.isArray(data?.notes) ? data.notes : [],
        modelUsed: data?.modelUsed,
        appliedMode,
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Something went wrong.';
      const errTime = new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-e-${msgSeq++}`,
          role: 'assistant',
          text: errMsg,
          timestamp: errTime,
          error: true,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleSend = async (overridePrompt?: string) => {
    const textToSend = (overridePrompt ?? input).trim();
    if ((!textToSend && attachments.length === 0) || isSending) return;

    const nowStr = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    const userMsg: AssistantChatMessage = {
      id: `msg-u-${msgSeq++}`,
      role: 'user',
      text:
        textToSend ||
        'Analyze the attached screenshot(s) and generate the matching SQL queries.',
      timestamp: nowStr,
      images: attachments.length > 0 ? [...attachments] : undefined,
    };

    const updatedHistory = [...messages, userMsg];
    setMessages(updatedHistory);
    setInput('');
    setAttachments([]);
    await executeAssistantRequest(updatedHistory);
  };

  const handleRetryLast = async (errorMsgId: string) => {
    if (isSending) return;
    const withoutError = messages.filter((m) => m.id !== errorMsgId);
    setMessages(withoutError);
    await executeAssistantRequest(withoutError);
  };

  if (!isOpen) {
    return (
      <div className="fixed bottom-5 right-5 z-[45] flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          title="Open COLP Assistant (AI SQL for all T1 tables)"
          className="group relative flex items-center gap-2.5 rounded-full border border-cyan-400/40 bg-slate-950/95 py-2 pl-2 pr-4 text-white shadow-[0_12px_35px_-6px_rgba(79,70,229,0.65)] backdrop-blur-md transition-all duration-300 hover:-translate-y-0.5 hover:border-cyan-300 hover:shadow-[0_16px_40px_-6px_rgba(34,211,238,0.6)]"
        >
          <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 via-indigo-600 to-cyan-400 shadow-inner ring-2 ring-white/25">
            <span className="absolute -right-0.5 -top-0.5 flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-300 opacity-75" />
              <span className="relative inline-flex h-3 w-3 rounded-full border-2 border-slate-950 bg-emerald-400" />
            </span>
            <Bot className="icon-live-float h-6 w-6 text-white transition-transform duration-300 group-hover:scale-110" />
          </span>

          <div className="text-left leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-extrabold tracking-tight text-white">
                COLP Assistant
              </span>
              <span className="rounded bg-violet-500/30 px-1.5 py-0.5 font-mono text-[9px] font-bold text-cyan-200">
                AI
              </span>
            </div>
            <p className="text-[10px] font-medium text-slate-300">
              Screenshot → T1 SQL
            </p>
          </div>
        </button>
      </div>
    );
  }

  return (
    <>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`fixed bottom-5 right-5 z-[45] flex flex-col overflow-hidden rounded-2xl border-2 bg-white shadow-[0_24px_70px_-12px_rgba(15,23,42,0.55)] transition-all duration-200 ${
          isExpanded
            ? 'h-[84vh] w-[min(94vw,860px)]'
            : 'h-[min(78vh,620px)] w-[min(94vw,450px)]'
        } ${isDragging ? 'border-cyan-500 ring-4 ring-cyan-500/25' : 'border-slate-300'}`}
      >
        {isDragging && (
          <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/80 text-white backdrop-blur-xs">
            <ImagePlus className="mb-2 h-11 w-11 animate-bounce text-cyan-400" />
            <p className="text-sm font-bold">Drop T1 screenshot(s) here</p>
            <p className="text-[11px] text-slate-300">Auto-writes INSERT, UPDATE or DELETE SQL</p>
          </div>
        )}

        <div className="border-b border-slate-800 bg-slate-950 text-white">
          <div className="animate-gradient-flow h-[2.5px] w-full bg-gradient-to-r from-violet-500 via-cyan-400 to-indigo-500" />
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 via-indigo-600 to-cyan-400 shadow-md ring-1 ring-white/20">
                <Bot className="icon-live-float h-5 w-5 text-white" />
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-xs font-extrabold tracking-tight text-white">
                    COLP Assistant
                  </h2>
                  <span className="inline-flex items-center gap-1 rounded border border-violet-400/40 bg-violet-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-cyan-200">
                    <Sparkles className="h-2.5 w-2.5" />
                    ALL T1 SQL
                  </span>
                </div>
                <p className="text-[10px] text-slate-400">
                  Paste screenshot (Ctrl+V) · Auto-fills Data Grid
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowKeyPanel((v) => !v)}
                title="Optional Gemini API Key override"
                className={`rounded-lg p-1.5 transition ${
                  showKeyPanel || customApiKey
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
              </button>

              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  title="Clear chat"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsExpanded((v) => !v)}
                title={isExpanded ? 'Compact size' : 'Expand chat window'}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                {isExpanded ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Minimize assistant"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-800/80 bg-slate-900/80 px-4 py-1.5 text-[11px]">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-300">
              <input
                type="checkbox"
                checked={autoFillGrid}
                onChange={(e) => setAutoFillGrid(e.target.checked)}
                className="rounded accent-emerald-500"
              />
              <span>Auto-Fill Data Grid (Color &amp; DriveType)</span>
            </label>
            <span className="font-mono text-[10px] text-cyan-300/90">All T1 tables supported</span>
          </div>
        </div>

        {showKeyPanel && (
          <div className="space-y-1.5 border-b border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[11px] text-indigo-950">
            <p>
              If <code className="font-mono">GEMINI_API_KEY</code> is not set on Vercel, paste your
              free{' '}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-indigo-700 underline"
              >
                Google AI Studio Key
              </a>{' '}
              here:
            </p>
            <div className="flex items-center gap-1.5">
              <input
                type="password"
                value={customApiKey}
                onChange={(e) => handleSaveApiKey(e.target.value)}
                placeholder="AQ.Ab8... or AIzaSy..."
                className="flex-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 outline-none focus:border-indigo-600"
              />
              <button
                type="button"
                onClick={() => setShowKeyPanel(false)}
                className="rounded-lg bg-indigo-600 px-2.5 py-1 font-bold text-white hover:bg-indigo-700"
              >
                Save
              </button>
            </div>
          </div>
        )}

        <div className="studio-dot-grid flex-1 space-y-3 overflow-y-auto p-3.5">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-6 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 via-indigo-600 to-cyan-500 text-white shadow-lg shadow-indigo-500/25">
                <Bot className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Hi! I&apos;m your COLP SQL Assistant
              </h3>
              <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-slate-600">
                Paste any T1 screenshot (
                <kbd className="rounded border border-slate-300 bg-white px-1 font-mono text-[10px]">
                  Ctrl+V
                </kbd>
                ) or ask me to write, modify, or verify <strong>SELECT</strong>,{' '}
                <strong>INSERT</strong>, <strong>UPDATE</strong>, or <strong>DELETE</strong>{' '}
                queries for any T1 table.
              </p>

              <div className="mt-4 grid w-full grid-cols-1 gap-1.5">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setInput(prompt)}
                    className="rounded-xl border border-slate-300 bg-white/95 px-3 py-2 text-left text-[11px] font-semibold text-slate-700 shadow-2xs transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-800"
                  >
                    <Sparkles className="mr-1.5 inline h-3 w-3 text-indigo-500" />
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const extractedRows = msg.rows || [];
              const combinedSql = getCombinedSql(msg);

              return (
                <div
                  key={msg.id}
                  className={`flex gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-xs">
                      <Bot className="h-4 w-4" />
                    </div>
                  )}

                  <div
                    className={`max-w-[90%] space-y-2 rounded-2xl px-3.5 py-2.5 shadow-sm ${
                      isUser
                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white'
                        : msg.error
                        ? 'border-2 border-rose-300 bg-rose-50 text-rose-900'
                        : 'border border-slate-300 bg-white text-slate-900'
                    }`}
                  >
                    {msg.images && msg.images.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.images.map((img) => (
                          <button
                            key={img.id}
                            type="button"
                            onClick={() => setPreviewAttachment(img)}
                            title="Click to preview full screenshot"
                            className="group relative overflow-hidden rounded-lg border border-white/35 bg-slate-900/20 text-left transition hover:ring-2 hover:ring-cyan-300"
                          >
                            <img
                              src={img.previewUrl}
                              alt={img.name}
                              className="max-h-32 max-w-[200px] object-contain"
                            />
                            <span className="absolute bottom-1 right-1 inline-flex items-center gap-1 rounded bg-slate-950/75 px-1.5 py-0.5 text-[9px] font-bold text-white opacity-0 transition group-hover:opacity-100">
                              <Eye className="h-2.5 w-2.5" />
                              Preview
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-start gap-1.5 text-xs leading-relaxed whitespace-pre-wrap">
                      {msg.error && (
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      )}
                      <span>{msg.text}</span>
                    </div>

                    {msg.error && (
                      <button
                        type="button"
                        disabled={isSending}
                        onClick={() => handleRetryLast(msg.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 text-[11px] font-bold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Retry Now
                      </button>
                    )}

                    {!isUser && msg.notes && msg.notes.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
                        <p className="font-bold">Notes to check:</p>
                        <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                          {msg.notes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {!isUser && extractedRows.length > 0 && (
                      <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {msg.appliedMode === 'replace'
                              ? `Replaced Grid (${extractedRows.length} rows)`
                              : msg.appliedMode === 'append'
                              ? `Auto-Filled Grid (${extractedRows.length} rows)`
                              : `${extractedRows.length} Grid row(s) extracted`}
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              onOpenGrid();
                              setIsOpen(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-indigo-700"
                          >
                            <Table2 className="h-3 w-3" />
                            Edit in Grid
                            <ArrowRight className="h-2.5 w-2.5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleApplyMessageRows(msg.id, extractedRows, 'append')}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100"
                          >
                            <PlusCircle className="h-3 w-3" />
                            Append to Grid
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApplyMessageRows(msg.id, extractedRows, 'replace')}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Replace Grid
                          </button>
                        </div>
                      </div>
                    )}

                    {!isUser && combinedSql && (
                      <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
                        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-2.5 py-1.5">
                          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                            Generated SQL
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopySql(msg.id, combinedSql)}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-400" />
                                  <span className="text-emerald-300">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  Copy
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadSql(combinedSql)}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                            >
                              <Download className="h-3 w-3" />
                              .sql
                            </button>
                          </div>
                        </div>
                        <pre className="max-h-56 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed text-emerald-300">
                          {combinedSql}
                        </pre>
                      </div>
                    )}

                    <div
                      className={`flex items-center justify-between gap-2 text-[9px] ${
                        isUser ? 'text-indigo-100' : 'text-slate-400'
                      }`}
                    >
                      <span>{msg.timestamp}</span>
                      {msg.modelUsed && <span className="font-mono">{msg.modelUsed}</span>}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {isSending && (
            <div className="flex items-start gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-xs">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              </div>
              <div className="rounded-2xl border border-indigo-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs">
                {statusLabel}
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        <div className="border-t border-slate-300 bg-white p-3">
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="group relative overflow-hidden rounded-lg border-2 border-indigo-300 bg-slate-50 p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewAttachment(att)}
                    title="Click to preview screenshot"
                    className="block"
                  >
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="h-12 w-20 rounded object-cover transition group-hover:opacity-85"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                    title="Remove screenshot"
                    className="absolute right-0.5 top-0.5 rounded-full bg-slate-950/80 p-0.5 text-white hover:bg-rose-600"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  addImageFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />

            <button
              type="button"
              disabled={isSending}
              onClick={() => fileInputRef.current?.click()}
              title="Attach screenshot(s)"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-slate-300 bg-slate-50 text-slate-700 transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <textarea
              rows={2}
              value={input}
              disabled={isSending}
              onPaste={handlePaste}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Paste screenshot (Ctrl+V) or ask to create / modify SQL..."
              className="max-h-28 min-h-[40px] flex-1 resize-none rounded-xl border-2 border-slate-300 bg-slate-50/70 px-3 py-2 text-xs font-medium text-slate-900 outline-none transition focus:border-indigo-600 focus:bg-white"
            />

            <button
              type="button"
              disabled={isSending || (!input.trim() && attachments.length === 0)}
              onClick={() => handleSend()}
              title="Send message"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-500/25 transition hover:from-violet-700 hover:via-indigo-700 hover:to-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Full-Screen Screenshot Lightbox Preview Modal */}
      {previewAttachment && (
        <div
          onClick={() => setPreviewAttachment(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] max-w-[94vw] flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-2.5 text-white">
              <span className="truncate font-mono text-xs font-semibold text-slate-200">
                {previewAttachment.name}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openAttachmentInNewTab(previewAttachment)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-cyan-300 transition hover:bg-slate-700"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in New Tab
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAttachment(null)}
                  title="Close preview (Esc)"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="overflow-auto bg-slate-950 p-3">
              <img
                src={previewAttachment.previewUrl}
                alt={previewAttachment.name}
                className="mx-auto max-h-[80vh] max-w-full rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}