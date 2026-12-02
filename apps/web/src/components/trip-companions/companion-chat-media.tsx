"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { AlertTriangle, ChevronLeft, ChevronRight, ExternalLink, MapPin, Pause, Play, Square, Trash2, X } from "lucide-react";
import { buildGoogleMapsDirectionsUrl } from "@/modules/safety-alerts/safety-alert-geo";
import {
  MAX_CHAT_VOICE_SECONDS,
  type CompanionAttachmentDto,
  type CompanionMessage,
} from "@/modules/trip-companions/companion-chat-contract";
import "./companion-chat-media.css";

function formatClockSeconds(total: number): string {
  const safe = Math.max(0, Math.floor(total));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

let activeAudioElement: HTMLAudioElement | null = null;

const VOICE_WAVEFORM_BAR_COUNT = 22;

function voiceWaveformBars(seed: string): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < VOICE_WAVEFORM_BAR_COUNT; i += 1) {
    hash ^= (i + 1) * 37;
    hash = Math.imul(hash, 16777619);
    const envelope = Math.sin(((i + 0.5) / VOICE_WAVEFORM_BAR_COUNT) * Math.PI);
    const jitter = ((hash >>> 0) % 58) / 100;
    const heightPct = Math.round(28 + (0.42 * envelope + jitter) * 72);
    bars.push(Math.max(26, Math.min(100, heightPct)));
  }
  return bars;
}

function VoiceNotePlayer({ attachment }: { attachment: CompanionAttachmentDto }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(attachment.durationSeconds ?? 1);
  const bars = voiceWaveformBars(attachment.id ?? attachment.url);

  useEffect(() => {
    return () => {
      if (audioRef.current && activeAudioElement === audioRef.current) {
        activeAudioElement.pause();
        activeAudioElement = null;
      }
    };
  }, []);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
      return;
    }
    if (activeAudioElement && activeAudioElement !== el) {
      activeAudioElement.pause();
    }
    activeAudioElement = el;
    void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }

  function handleSeek(e: React.MouseEvent<HTMLDivElement>) {
    const el = audioRef.current;
    if (!el) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationSec;
    if (total > 0) {
      const nextTime = ratio * total;
      el.currentTime = nextTime;
      setCurrentSec(nextTime);
    }
  }

  const progressRatio = durationSec > 0 ? Math.min(1, Math.max(0, currentSec / durationSec)) : 0;
  const activeHeadIndex = playing
    ? Math.min(bars.length - 1, Math.floor(progressRatio * bars.length))
    : -1;

  return (
    <div className={`cchat-voice-player${playing ? " is-playing" : ""}`}>
      <audio
        ref={audioRef}
        src={attachment.url}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDurationSec(Math.round(d));
        }}
        onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentSec(0);
        }}
      />
      <button
        type="button"
        className="cchat-voice-play-btn"
        aria-label={playing ? "Tạm dừng tin nhắn thoại" : "Phát tin nhắn thoại"}
        onClick={togglePlay}
      >
        {playing ? (
          <Pause size={14} fill="currentColor" aria-hidden="true" />
        ) : (
          <Play size={14} fill="currentColor" className="cchat-voice-play-icon" aria-hidden="true" />
        )}
      </button>
      <div
        className="cchat-voice-waveform"
        role="slider"
        tabIndex={0}
        aria-label="Tiến độ tin nhắn thoại"
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.round(durationSec))}
        aria-valuenow={Math.round(currentSec)}
        onClick={handleSeek}
        onKeyDown={(e) => {
          const el = audioRef.current;
          if (!el) return;
          const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationSec;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            const next = Math.min(total, currentSec + 3);
            el.currentTime = next;
            setCurrentSec(next);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            const next = Math.max(0, currentSec - 3);
            el.currentTime = next;
            setCurrentSec(next);
          }
        }}
      >
        {bars.map((heightPct, idx) => {
          const barRatio = (idx + 0.5) / bars.length;
          const isPlayed = progressRatio > 0 && barRatio <= progressRatio;
          const isHead = idx === activeHeadIndex;
          return (
            <span
              key={idx}
              className={`cchat-voice-bar${isPlayed ? " is-played" : ""}${isHead ? " is-head" : ""}`}
              style={{ height: `${heightPct}%` }}
            />
          );
        })}
      </div>
      <span className="cchat-voice-time">
        {playing ? formatClockSeconds(currentSec) : formatClockSeconds(durationSec)}
      </span>
    </div>
  );
}

export function CompanionMessageAttachments({
  attachments,
  authorName,
}: {
  attachments?: readonly CompanionAttachmentDto[];
  authorName: string;
}) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIndex(null);
      if (e.key === "ArrowRight") setLightboxIndex((i) => (i === null ? null : Math.min((images.length - 1), i + 1)));
      if (e.key === "ArrowLeft") setLightboxIndex((i) => (i === null ? null : Math.max(0, i - 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!attachments || attachments.length === 0) return null;
  const images = attachments.filter((a) => a.kind === "IMAGE");
  const voices = attachments.filter((a) => a.kind === "VOICE");

  return (
    <div>
      {images.length > 0 && (
        <div className={`cchat-photo-grid count-${Math.min(4, images.length)}`}>
          {images.map((img, idx) => (
            <button
              key={img.id ?? img.url}
              type="button"
              className="cchat-photo-item"
              aria-label={`Xem phóng to ảnh ${idx + 1} của ${authorName}`}
              onClick={() => setLightboxIndex(idx)}
            >
              <img src={img.url} alt={`Ảnh chia sẻ bởi ${authorName}`} loading="lazy" />
            </button>
          ))}
        </div>
      )}

      {voices.map((voice) => (
        <VoiceNotePlayer key={voice.id ?? voice.url} attachment={voice} />
      ))}

      {lightboxIndex !== null && images[lightboxIndex] && (
        <div
          className="cchat-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Xem phóng to ảnh trong nhóm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxIndex(null);
          }}
        >
          <div className="cchat-lightbox-ctrl">
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  className="sa-btn sa-btn-sm sa-btn-secondary"
                  disabled={lightboxIndex === 0}
                  aria-label="Ảnh trước"
                  onClick={() => setLightboxIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  className="sa-btn sa-btn-sm sa-btn-secondary"
                  disabled={lightboxIndex === images.length - 1}
                  aria-label="Ảnh tiếp"
                  onClick={() => setLightboxIndex((i) => (i !== null && i < images.length - 1 ? i + 1 : i))}
                >
                  <ChevronRight size={15} />
                </button>
              </>
            )}
            <button
              type="button"
              className="sa-btn sa-btn-sm sa-btn-secondary"
              aria-label="Đóng xem ảnh"
              onClick={() => setLightboxIndex(null)}
            >
              <X size={15} />
            </button>
          </div>
          <img src={images[lightboxIndex]!.url} alt={`Ảnh phóng to của ${authorName}`} />
        </div>
      )}
    </div>
  );
}

export function CompanionSystemRichNotice({
  msg,
  timeLabel,
  onOpenLiveTab,
}: {
  msg: Extract<CompanionMessage, { kind: "SYSTEM" }>;
  timeLabel: string;
  onOpenLiveTab: () => void;
}) {
  if (msg.notice.type === "SOS_RAISED") {
    return (
      <div className="cchat-sys-sos">
        <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--tv-danger)", display: "flex", alignItems: "center", gap: 6 }}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{msg.text}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" onClick={onOpenLiveTab}>
            <MapPin size={12} aria-hidden="true" /> Xem trên bản đồ
          </button>
          <a
            href={buildGoogleMapsDirectionsUrl(msg.notice.latitude, msg.notice.longitude)}
            target="_blank"
            rel="noopener noreferrer"
            className="sa-btn sa-btn-sm sa-btn-link"
          >
            Chỉ đường Google Maps <ExternalLink size={12} aria-hidden="true" />
          </a>
          <span style={{ fontSize: 11.5, color: "var(--tv-ink-3)", marginLeft: "auto" }}>{timeLabel}</span>
        </div>
      </div>
    );
  }

  if (msg.notice.type === "RALLY_POINT_CREATED") {
    return (
      <div className="cchat-sys-rally">
        <div style={{ fontSize: 13, fontWeight: 500, color: "var(--tv-ink)" }}>
          <MapPin size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5, color: "var(--tv-accent)" }} aria-hidden="true" />
          {msg.text}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="sa-btn sa-btn-sm sa-btn-tint" onClick={onOpenLiveTab}>
            Xem điểm hẹn
          </button>
          <a
            href={buildGoogleMapsDirectionsUrl(msg.notice.latitude, msg.notice.longitude)}
            target="_blank"
            rel="noopener noreferrer"
            className="sa-btn sa-btn-sm sa-btn-link"
          >
            Google Maps <ExternalLink size={12} aria-hidden="true" />
          </a>
          <span style={{ fontSize: 11.5, color: "var(--tv-ink-3)", marginLeft: "auto" }}>{timeLabel}</span>
        </div>
      </div>
    );
  }

  if (msg.notice.type === "ROAD_ALERT_REPORTED") {
    return (
      <div className="cchat-sys-road">
        <div style={{ fontSize: 13, color: "var(--tv-warn-ink)", fontWeight: 500 }}>
          <AlertTriangle size={13} style={{ display: "inline", verticalAlign: "-2px", marginRight: 5 }} aria-hidden="true" />
          {msg.text}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Link href={"/safety-alerts" as Route} className="sa-btn sa-btn-sm sa-btn-secondary">
            Xem cảnh báo đường đèo
          </Link>
          <span style={{ fontSize: 11.5, color: "var(--tv-ink-2)", marginLeft: "auto" }}>{timeLabel}</span>
        </div>
      </div>
    );
  }

  return null;
}

export interface RecordedVoiceDraft {
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
  previewUrl: string;
}

export function CompanionVoiceRecorderBar({
  recording,
  elapsedSeconds,
  draft,
  sending,
  onStop,
  onCancel,
  onSendDraft,
}: {
  recording: boolean;
  elapsedSeconds: number;
  draft: RecordedVoiceDraft | null;
  sending: boolean;
  onStop: () => void;
  onCancel: () => void;
  onSendDraft: () => void;
}) {
  if (recording) {
    return (
      <div className="cchat-rec-bar" role="status" aria-live="polite">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--tv-danger)", fontWeight: 600 }}>
          <span className="cchat-rec-dot" aria-hidden="true" />
          <span style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatClockSeconds(elapsedSeconds)} / {formatClockSeconds(MAX_CHAT_VOICE_SECONDS)}
          </span>
          <span style={{ fontWeight: 400, color: "var(--tv-ink-2)" }}>Đang ghi âm…</span>
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" onClick={onCancel}>Hủy</button>
          <button type="button" className="sa-btn sa-btn-sm sa-btn-danger-outline" style={{ background: "var(--tv-danger)", color: "var(--tv-on-accent)" }} onClick={onStop}>
            <Square size={12} aria-hidden="true" /> Dừng
          </button>
        </div>
      </div>
    );
  }

  if (draft) {
    return (
      <div className="cchat-rec-preview">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 180 }}>
          <audio controls src={draft.previewUrl} style={{ height: 32, maxWidth: 220 }} />
          <span style={{ fontSize: 12, color: "var(--tv-ink-2)", fontVariantNumeric: "tabular-nums" }}>
            {formatClockSeconds(draft.durationSeconds)}
          </span>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" disabled={sending} onClick={onCancel}>
            <Trash2 size={13} aria-hidden="true" /> Xóa
          </button>
          <button type="button" className="sa-btn sa-btn-sm sa-btn-primary" disabled={sending} onClick={onSendDraft}>
            {sending ? "Đang gửi…" : "Gửi tin thoại"}
          </button>
        </div>
      </div>
    );
  }

  return null;
}

export function pickSupportedAudioMime(): string {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return "audio/webm";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "audio/webm";
}
