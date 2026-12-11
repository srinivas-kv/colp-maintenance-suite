'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  Globe,
  Link2,
  Mail,
  MessageSquare,
  Send,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { downloadFile } from '@/lib/colp-engine';
import {
  SharePayload,
  buildEmailSubject,
  buildGitLabMarkdown,
  buildGmailComposeUrl,
  buildMailtoUrl,
  buildOutlookWebUrl,
  buildPlainEmailBody,
  buildRichHtmlEmail,
  buildSafeFileName,
  buildTeamsMessage,
  buildTeamsShareUrl,
  buildWhatsAppUrl,
  copyRichHtmlToClipboard,
  exportStyledExcelXlsx,
  getBatchStats,
} from '@/lib/share-utils';
import { extractTicketBadge } from '@/components/BatchMetadataModal';

interface ShareBatchModalProps {
  payload: SharePayload;
  sourceLabel: 'Dashboard' | 'History';
  onClose: () => void;
}

type ShareTab = 'email' | 'channels' | 'files';

const RECIPIENTS_STORAGE_KEY = 'colp_share_recipients_v1';
const STATUS_OPTIONS = ['Released to QA', 'Ready for Review', 'In Progress', 'Completed'];

export function ShareBatchModal({ payload, sourceLabel, onClose }: ShareBatchModalProps) {
  const [activeTab, setActiveTab] = useState<ShareTab>('email');
  const [title, setTitle] = useState(payload.title || 'COLP Data Update');
  const [statusTag, setStatusTag] = useState(payload.statusTag || 'Released to QA');
  const [ticketInput, setTicketInput] = useState((payload.ticketLinks || []).join('\n'));
  const [toEmail, setToEmail] = useState('');
  const [ccEmail, setCcEmail] = useState('');
  const [customSubject, setCustomSubject] = useState('');
  const [customBody, setCustomBody] = useState('');
  const [subjectEdited, setSubjectEdited] = useState(false);
  const [bodyEdited, setBodyEdited] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [exportingXlsx, setExportingXlsx] = useState(false);

  // Restore saved default To/CC emails
  useEffect(() => {
    try {
      const saved = localStorage.getItem(RECIPIENTS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed?.to === 'string') setToEmail(parsed.to);
        if (typeof parsed?.cc === 'string') setCcEmail(parsed.cc);
      }
    } catch {
      // Ignore storage error
    }
  }, []);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  const saveRecipients = (to: string, cc: string) => {
    try {
      localStorage.setItem(RECIPIENTS_STORAGE_KEY, JSON.stringify({ to, cc }));
    } catch {
      // Ignore storage error
    }
  };

  const ticketLinks = useMemo(
    () =>
      ticketInput
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [ticketInput]
  );

  const livePayload = useMemo<SharePayload>(
    () => ({
      ...payload,
      title,
      ticketLinks,
      statusTag,
    }),
    [payload, title, ticketLinks, statusTag]
  );

  const stats = useMemo(
    () => getBatchStats(livePayload.rows, livePayload.sql),
    [livePayload.rows, livePayload.sql]
  );

  const autoSubject = useMemo(() => buildEmailSubject(livePayload), [livePayload]);
  const autoBody = useMemo(() => buildPlainEmailBody(livePayload, true), [livePayload]);
  const teamsMessage = useMemo(() => buildTeamsMessage(livePayload), [livePayload]);
  const gitlabMarkdown = useMemo(() => buildGitLabMarkdown(livePayload), [livePayload]);

  const finalSubject = subjectEdited ? customSubject : autoSubject;
  const finalBody = bodyEdited ? customBody : autoBody;

  const flash = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((curr) => (curr === msg ? null : curr)), 2800);
  };

  const handleExportExcel = async () => {
    setExportingXlsx(true);
    try {
      const fileName = await exportStyledExcelXlsx(livePayload);
      flash(`Downloaded styled Excel: ${fileName}`);
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleDownloadSql = () => {
    const fileName = buildSafeFileName(title, 'sql');
    downloadFile(stats.sqlText || '-- No SQL generated', fileName, 'text/sql');
    flash(`Downloaded ${fileName}`);
  };

  const handleDownloadHtmlReport = () => {
    const html = buildRichHtmlEmail(livePayload);
    const fullDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${title}</title></head><body style="background:#f1f5f9;padding:24px;margin:0;">${html}</body></html>`;
    const fileName = buildSafeFileName(title, 'html');
    downloadFile(fullDoc, fileName, 'text/html');
    flash(`Downloaded HTML report: ${fileName}`);
  };

  const handleCopyRichEmail = async () => {
    const html = buildRichHtmlEmail(livePayload);
    await copyRichHtmlToClipboard(html, finalBody);
    flash('Copied styled UI Email — paste (Ctrl+V) directly into Gmail or Outlook!');
  };

  const handleCopyPlain = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    flash(`Copied ${label} to clipboard!`);
  };

  const handleOpenMail = (provider: 'default' | 'gmail' | 'outlook', downloadExcelFirst = false) => {
    saveRecipients(toEmail, ccEmail);
    const open = () => {
      if (provider === 'gmail') {
        window.open(
          buildGmailComposeUrl(toEmail, ccEmail, finalSubject, finalBody),
          '_blank',
          'noopener,noreferrer'
        );
      } else if (provider === 'outlook') {
        window.open(
          buildOutlookWebUrl(toEmail, ccEmail, finalSubject, finalBody),
          '_blank',
          'noopener,noreferrer'
        );
      } else {
        window.location.href = buildMailtoUrl(toEmail, ccEmail, finalSubject, finalBody);
      }
    };

    if (downloadExcelFirst) {
      exportStyledExcelXlsx(livePayload).then((fileName) => {
        flash(`Downloaded ${fileName} — attach it to the opened email!`);
        open();
      });
    } else {
      open();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="border-b border-slate-800 bg-slate-950 px-5 py-4 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-blue-600 to-cyan-400 shadow-md shadow-cyan-500/20">
                <Share2 className="h-4 w-4 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold tracking-tight">Share &amp; Export Report</h2>
                  <span className="rounded-md border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                    {sourceLabel}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  {stats.totalRows} Rows ({stats.inserts} INS · {stats.updates} UPD · {stats.deletes}{' '}
                  DEL) · {stats.imageCount} Vehicle Images
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Mode Tabs */}
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('email')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'email'
                  ? 'bg-gradient-to-r from-indigo-500 to-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              Direct Email &amp; Rich Template
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('channels')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'channels'
                  ? 'bg-gradient-to-r from-indigo-500 to-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Teams · GitLab · WhatsApp
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('files')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'files'
                  ? 'bg-gradient-to-r from-indigo-500 to-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Styled Excel (.xlsx) &amp; Files
            </button>
          </div>
        </div>

        {/* Live Feedback Banner */}
        {feedback && (
          <div className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-5 py-2.5 text-xs font-bold text-emerald-800">
            <Check className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Shared Metadata Row */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Report Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. 2027 Ram ProMaster City Data Update"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Status Tag
              </label>
              <select
                value={statusTag}
                onChange={(e) => setStatusTag(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <Link2 className="h-3 w-3 text-indigo-600" />
                Ticket Links (one per line or comma-separated)
              </label>
              <textarea
                rows={2}
                value={ticketInput}
                onChange={(e) => setTicketInput(e.target.value)}
                placeholder="https://gitlab.carzato.com/carzato/project-maintenance-board/-/work_items/2097"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-800 outline-none focus:border-indigo-500"
              />
              {ticketLinks.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ticketLinks.map((l, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-800"
                    >
                      {extractTicketBadge(l)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* TAB 1: DIRECT EMAIL */}
          {activeTab === 'email' && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    To (Email Recipients)
                  </label>
                  <input
                    type="text"
                    value={toEmail}
                    onChange={(e) => {
                      setToEmail(e.target.value);
                      saveRecipients(e.target.value, ccEmail);
                    }}
                    placeholder="julian@company.com, qa-team@company.com"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    CC (Optional)
                  </label>
                  <input
                    type="text"
                    value={ccEmail}
                    onChange={(e) => {
                      setCcEmail(e.target.value);
                      saveRecipients(toEmail, e.target.value);
                    }}
                    placeholder="manager@company.com"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">Prefilled Subject</label>
                  {subjectEdited && (
                    <button
                      type="button"
                      onClick={() => setSubjectEdited(false)}
                      className="text-[11px] font-semibold text-indigo-600 hover:underline"
                    >
                      Reset to auto-subject
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={finalSubject}
                  onChange={(e) => {
                    setSubjectEdited(true);
                    setCustomSubject(e.target.value);
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">
                    Complete Email Message Template
                  </label>
                  {bodyEdited && (
                    <button
                      type="button"
                      onClick={() => setBodyEdited(false)}
                      className="text-[11px] font-semibold text-indigo-600 hover:underline"
                    >
                      Reset to auto-template
                    </button>
                  )}
                </div>
                <textarea
                  rows={8}
                  value={finalBody}
                  onChange={(e) => {
                    setBodyEdited(true);
                    setCustomBody(e.target.value);
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800 outline-none focus:border-indigo-500 focus:bg-white"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleOpenMail('gmail', true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-md shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Download Excel &amp; Open Gmail
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenMail('outlook', true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-sky-700"
                >
                  <Send className="h-3.5 w-3.5" />
                  Download Excel &amp; Outlook Web
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenMail('default', false)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
                >
                  <Mail className="h-3.5 w-3.5 text-slate-600" />
                  Default Mail App
                </button>

                <button
                  type="button"
                  onClick={handleCopyRichEmail}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-800 transition hover:bg-violet-100"
                  title="Copies a styled HTML UI dashboard email you can paste directly into Gmail or Outlook"
                >
                  <Sparkles className="h-3.5 w-3.5 text-violet-600" />
                  Copy Styled UI Email
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: TEAMS, GITLAB, WHATSAPP */}
          {activeTab === 'channels' && (
            <div className="space-y-4">
              {/* Microsoft Teams Card */}
              <div className="rounded-xl border-2 border-indigo-200 bg-indigo-50/40 p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">Microsoft Teams Update</h3>
                    <p className="text-[11px] text-slate-600">
                      Clean status summary with ticket links and SQL preview ready for Teams chat.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopyPlain(teamsMessage, 'Teams update')}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      <Copy className="h-3.5 w-3.5" /> Copy for Teams
                    </button>
                    <a
                      href={buildTeamsShareUrl(teamsMessage)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                    >
                      Open Teams <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
                <pre className="max-h-40 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap">
                  {teamsMessage}
                </pre>
              </div>

              {/* GitLab / Jira Markdown Card */}
              <div className="rounded-xl border-2 border-slate-200 bg-slate-50/70 p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      GitLab / Jira Ticket Comment (Markdown Table + Collapsible SQL)
                    </h3>
                    <p className="text-[11px] text-slate-600">
                      Paste directly into any GitLab work item or Jira comment for clean formatting.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyPlain(gitlabMarkdown, 'GitLab Markdown')}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy Markdown
                  </button>
                </div>
                <pre className="max-h-40 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap">
                  {gitlabMarkdown}
                </pre>
              </div>

              {/* WhatsApp Quick Share */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                <div>
                  <h3 className="text-xs font-bold text-emerald-950">WhatsApp Quick Share</h3>
                  <p className="text-[11px] text-emerald-800">
                    Share the compact summary directly via WhatsApp Web / Desktop.
                  </p>
                </div>
                <a
                  href={buildWhatsAppUrl(teamsMessage)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Share on WhatsApp <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          )}

          {/* TAB 3: STYLED EXCEL & FILES */}
          {activeTab === 'files' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {/* Styled Excel (.xlsx) */}
              <div className="flex flex-col justify-between rounded-2xl border-2 border-emerald-300 bg-emerald-50/50 p-4">
                <div>
                  <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
                    <FileSpreadsheet className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">Styled Excel (.xlsx)</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Two sheets (<strong>Data Summary</strong> + <strong>SQL Queries</strong>) with
                    dark navy headers, borders, zebra rows, auto-fit widths, and color-coded
                    INSERT/UPDATE/DELETE cells.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={exportingXlsx}
                  onClick={handleExportExcel}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {exportingXlsx ? 'Building .xlsx...' : 'Download Excel (.xlsx)'}
                </button>
              </div>

              {/* Standalone HTML Report */}
              <div className="flex flex-col justify-between rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 p-4">
                <div>
                  <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
                    <Globe className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">UI HTML Report</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Clean standalone webpage with KPI cards, ticket links, formatted table, and SQL
                    block—great for archiving or attaching.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadHtmlReport}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .html Report
                </button>
              </div>

              {/* Raw SQL File */}
              <div className="flex flex-col justify-between rounded-2xl border-2 border-slate-300 bg-slate-50 p-4">
                <div>
                  <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
                    <FileCode2 className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">SQL Script (.sql)</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Ordered production SQL file (DELETE → UPDATE → INSERT) ready to run or attach to
                    tickets.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadSql}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .sql File
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}