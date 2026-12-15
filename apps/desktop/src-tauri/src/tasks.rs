//! Unified Background Task & Batch Export Queue Manager for Pie AICut.
//!
//! Coordinates:
//! 1. **Batch Export Queue** (`maxConcurrentExports` = 1..=3): snapshots any project
//!    (active Studio project OR external `projectPath`) and dispatches it to dedicated
//!    background Render Worker WebView windows (`render-worker-1..3`), enabling true
//!    "edit while exporting" and unattended multi-video batch rendering.
//! 2. **Async Local AI & Media Job Queue** (`maxConcurrentAi` = 1..=4): runs long-running
//!    `transcribe`, `visual-index`, `talking-head`, `video-proxy`, and `synthesize-voice`
//!    tasks in background threads with live progress, cooperative cancellation, retry,
//!    and pollable results (`tasks_status(jobId)`).
//! 3. **Real-time Event Broadcast** (`pie-aicut://tasks-updated`) to keep TitleBar pills,
//!    Task Center popovers, and Agent APIs strictly synchronized.

mod export_qc;
use crate::assets::pie_home_dir;
use crate::local_ai::{
    media_analyze_talking_head_impl_in, media_index_visual_impl_in, media_synthesize_voice_impl_in,
    TalkingHeadAnalysisOptions, TtsSynthesizeOptions, VisualIndexOptions,
    MEDIA_INDEX_PROGRESS_EVENT,
};
use crate::media_proxy::ensure_video_proxy_sync;
use crate::render_worker::{
    ensure_render_worker_ready, export_worker_id_for_slot, RENDER_WORKER_CANCEL_EVENT,
    RENDER_WORKER_EXPORT_EVENT,
};
use crate::transcribe::{transcribe_media_impl, TranscribeOptions};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashSet, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const TASKS_UPDATED_EVENT: &str = "pie-aicut://tasks-updated";
const EVENT_THROTTLE_MS: u64 = 120;
const MAX_HISTORY_TASKS: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TaskKind {
    Export,
    Transcribe,
    VisualIndex,
    TalkingHead,
    VideoProxy,
    SynthesizeVoice,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TaskStatus {
    Queued,
    Running,
    Muxing,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CancelledBy {
    User,
    Agent,
    System,
}

impl CancelledBy {
    fn reason(self) -> &'static str {
        match self {
            Self::User => "用户在 Studio 中取消任务",
            Self::Agent => "Agent 通过接口取消任务",
            Self::System => "系统中止任务",
        }
    }
}

impl TaskStatus {
    pub fn is_active(self) -> bool {
        matches!(self, Self::Queued | Self::Running | Self::Muxing)
    }

    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Done | Self::Failed | Self::Cancelled)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TasksConfig {
    pub max_concurrent_exports: usize,
    pub max_concurrent_ai: usize,
}

impl Default for TasksConfig {
    fn default() -> Self {
        Self {
            max_concurrent_exports: 1,
            max_concurrent_ai: 2,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTaskSnapshot {
    pub job_id: String,
    #[serde(default)]
    pub attempt: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cancelled_by: Option<CancelledBy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cancel_reason: Option<String>,
    pub kind: TaskKind,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    pub status: TaskStatus,
    pub stage: String,
    pub percent: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_position: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worker_id: Option<String>,
    // Project metadata (primarily for export tasks)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
    // Export metrics (kept field-compatible with legacy ExportJobRecord!)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub out_no_bgm_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fps: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aspect: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_sec: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_sec: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_sec: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_frames: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rendered_frames: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub encoder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub integrated_lufs: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub true_peak_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub perf: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qc: Option<export_qc::ExportQc>,
    // AI / media structured output
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    pub error: Option<String>,
    // Timestamps & timing
    pub created_at_ms: u64,
    pub started_at_ms: u64,
    pub updated_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed_at_ms: Option<u64>,
    pub elapsed_sec: f64,
    pub eta_sec: Option<f64>,
    pub priority: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksQueueSummary {
    pub active_export_count: usize,
    pub queued_export_count: usize,
    pub active_ai_count: usize,
    pub queued_ai_count: usize,
    pub total_active_count: usize,
    pub completed_count: usize,
    pub failed_count: usize,
    pub config: TasksConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksEventPayload {
    pub tasks: Vec<BackgroundTaskSnapshot>,
    pub summary: TasksQueueSummary,
    pub changed_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportJobEnqueueRequest {
    pub project_snapshot: Value,
    #[serde(default)]
    pub territories_geojson: Option<Value>,
    #[serde(default)]
    pub project_file_path: Option<String>,
    #[serde(default)]
    pub media_base_url: Option<String>,
    pub project_id: String,
    pub project_title: String,
    pub output_path: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub aspect: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub duration_sec: f64,
    pub total_frames: u32,
    #[serde(default = "default_true")]
    pub with_audio: bool,
    #[serde(default)]
    pub also_export_no_bgm: bool,
    #[serde(default)]
    pub encoder: Option<String>,
    #[serde(default)]
    pub quality: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportWorkerDispatchPayload {
    pub job_id: String,
    pub attempt: u32,
    pub worker_id: String,
    pub request: ExportJobEnqueueRequest,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgressReport {
    pub job_id: String,
    #[serde(default)]
    pub attempt: u32,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub status: Option<TaskStatus>,
    #[serde(default)]
    pub stage: Option<String>,
    #[serde(default)]
    pub rendered_frames: Option<u32>,
    #[serde(default)]
    pub total_frames: Option<u32>,
    #[serde(default)]
    pub percent: Option<f64>,
    #[serde(default)]
    pub eta_sec: Option<f64>,
    #[serde(default)]
    pub encoder: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCompletionReport {
    pub job_id: String,
    #[serde(default)]
    pub attempt: u32,
    pub output_path: String,
    #[serde(default)]
    pub out_no_bgm_path: Option<String>,
    #[serde(default)]
    pub bytes: Option<u64>,
    #[serde(default)]
    pub integrated_lufs: Option<f64>,
    #[serde(default)]
    pub true_peak_db: Option<f64>,
    #[serde(default)]
    pub rendered_frames: Option<u32>,
    #[serde(default)]
    pub encoder: Option<String>,
    #[serde(default)]
    pub perf: Option<Value>,
}

#[derive(Debug, Clone)]
pub enum AiJobSpec {
    Transcribe(TranscribeOptions),
    VisualIndex(VisualIndexOptions),
    TalkingHead(TalkingHeadAnalysisOptions),
    VideoProxy { path: String },
    SynthesizeVoice(TtsSynthesizeOptions),
}

impl AiJobSpec {
    pub fn kind(&self) -> TaskKind {
        match self {
            Self::Transcribe(_) => TaskKind::Transcribe,
            Self::VisualIndex(_) => TaskKind::VisualIndex,
            Self::TalkingHead(_) => TaskKind::TalkingHead,
            Self::VideoProxy { .. } => TaskKind::VideoProxy,
            Self::SynthesizeVoice(_) => TaskKind::SynthesizeVoice,
        }
    }

    pub fn default_title(&self) -> String {
        let short_name = |p: &str| {
            Path::new(p)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(p)
                .to_string()
        };
        match self {
            Self::Transcribe(o) => format!("语音转写 · {}", short_name(&o.path)),
            Self::VisualIndex(o) => format!("视觉索引 · {}", short_name(&o.path)),
            Self::TalkingHead(o) => format!("口播分析 · {}", short_name(&o.path)),
            Self::VideoProxy { path } => format!("代理转码 · {}", short_name(path)),
            Self::SynthesizeVoice(o) => {
                let preview = if !o.text.trim().is_empty() {
                    o.text.as_str()
                } else {
                    o.segments
                        .as_ref()
                        .and_then(|v| v.first().map(|s| s.as_str()))
                        .unwrap_or("TTS")
                };
                let clipped: String = preview.trim().chars().take(18).collect();
                format!("配音合成 · {clipped}")
            }
        }
    }
}

#[derive(Debug, Clone)]
enum TaskSpec {
    Export(Box<ExportJobEnqueueRequest>),
    Ai(AiJobSpec),
}

struct TaskEntry {
    snapshot: BackgroundTaskSnapshot,
    encoder_session: Option<String>,
    spec: TaskSpec,
    cancel_flag: Arc<AtomicBool>,
    worker_slot: Option<usize>,
    waiters: Vec<mpsc::Sender<BackgroundTaskSnapshot>>,
}

struct TaskManagerState {
    tasks: Vec<TaskEntry>,
    export_queue: VecDeque<String>,
    ai_queue: VecDeque<String>,
    busy_export_slots: HashSet<usize>,
    active_ai_count: usize,
    latest_export_id: Option<String>,
    config: TasksConfig,
    last_emit_at: Option<Instant>,
}

type EventSink = Arc<dyn Fn(TasksEventPayload) + Send + Sync>;
type ExportDispatcher = Arc<dyn Fn(ExportWorkerDispatchPayload) -> Result<(), String> + Send + Sync>;
type ExportCanceller = Arc<dyn Fn(String, String) + Send + Sync>;
type AiProgressHook = Arc<dyn Fn(&str, &str, usize, usize, &str) + Send + Sync>;

pub struct TaskManager {
    state: Mutex<TaskManagerState>,
    sink: EventSink,
    export_dispatcher: ExportDispatcher,
    export_canceller: ExportCanceller,
    ai_progress_hook: Option<AiProgressHook>,
    seq: AtomicU64,
}

static GLOBAL_TASK_MANAGER: OnceLock<Arc<TaskManager>> = OnceLock::new();

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

impl TaskManager {
    pub fn new(
        sink: EventSink,
        export_dispatcher: ExportDispatcher,
        export_canceller: ExportCanceller,
        ai_progress_hook: Option<AiProgressHook>,
    ) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(TaskManagerState {
                tasks: Vec::new(),
                export_queue: VecDeque::new(),
                ai_queue: VecDeque::new(),
                busy_export_slots: HashSet::new(),
                active_ai_count: 0,
                latest_export_id: None,
                config: TasksConfig::default(),
                last_emit_at: None,
            }),
            sink,
            export_dispatcher,
            export_canceller,
            ai_progress_hook,
            seq: AtomicU64::new(1),
        })
    }

    fn build_event_payload_locked(
        state: &TaskManagerState,
        changed_id: Option<String>,
    ) -> TasksEventPayload {
        let mut active_export_count = 0usize;
        let mut queued_export_count = 0usize;
        let mut active_ai_count = 0usize;
        let mut queued_ai_count = 0usize;
        let mut completed_count = 0usize;
        let mut failed_count = 0usize;

        let mut snapshots = Vec::with_capacity(state.tasks.len());
        for entry in &state.tasks {
            let mut snap = entry.snapshot.clone();
            snap.queue_position = if snap.status == TaskStatus::Queued {
                if snap.kind == TaskKind::Export {
                    state
                        .export_queue
                        .iter()
                        .position(|id| id == &snap.job_id)
                        .map(|i| i + 1)
                } else {
                    state
                        .ai_queue
                        .iter()
                        .position(|id| id == &snap.job_id)
                        .map(|i| i + 1)
                }
            } else {
                None
            };

            match snap.status {
                TaskStatus::Queued => {
                    if snap.kind == TaskKind::Export {
                        queued_export_count += 1;
                    } else {
                        queued_ai_count += 1;
                    }
                }
                TaskStatus::Running | TaskStatus::Muxing => {
                    if snap.kind == TaskKind::Export {
                        active_export_count += 1;
                    } else {
                        active_ai_count += 1;
                    }
                }
                TaskStatus::Done => completed_count += 1,
                TaskStatus::Failed => failed_count += 1,
                TaskStatus::Cancelled => {}
            }
            snapshots.push(snap);
        }

        // Most recent first for UI display convenience
        snapshots.reverse();

        let summary = TasksQueueSummary {
            active_export_count,
            queued_export_count,
            active_ai_count,
            queued_ai_count,
            total_active_count: active_export_count
                + queued_export_count
                + active_ai_count
                + queued_ai_count,
            completed_count,
            failed_count,
            config: state.config,
        };

        TasksEventPayload {
            tasks: snapshots,
            summary,
            changed_id,
        }
    }

    fn emit_locked(&self, state: &mut TaskManagerState, changed_id: Option<String>, force: bool) {
        if !force {
            if let Some(last) = state.last_emit_at {
                if last.elapsed() < Duration::from_millis(EVENT_THROTTLE_MS) {
                    return;
                }
            }
        }
        state.last_emit_at = Some(Instant::now());
        let payload = Self::build_event_payload_locked(state, changed_id);
        (self.sink)(payload);
    }

    fn prune_history_locked(state: &mut TaskManagerState) {
        if state.tasks.len() <= MAX_HISTORY_TASKS {
            return;
        }
        let mut to_remove = state.tasks.len() - MAX_HISTORY_TASKS;
        state.tasks.retain(|entry| {
            if to_remove > 0 && entry.snapshot.status.is_terminal() {
                to_remove -= 1;
                false
            } else {
                true
            }
        });
    }

    pub fn list_payload(&self) -> TasksEventPayload {
        let guard = self.state.lock().unwrap();
        Self::build_event_payload_locked(&guard, None)
    }

    pub fn get_config(&self) -> TasksConfig {
        self.state.lock().unwrap().config
    }

    pub fn set_config(
        self: &Arc<Self>,
        max_concurrent_exports: Option<usize>,
        max_concurrent_ai: Option<usize>,
    ) -> TasksConfig {
        let cfg = {
            let mut guard = self.state.lock().unwrap();
            if let Some(v) = max_concurrent_exports {
                guard.config.max_concurrent_exports = v.clamp(1, 3);
            }
            if let Some(v) = max_concurrent_ai {
                guard.config.max_concurrent_ai = v.clamp(1, 4);
            }
            let cfg = guard.config;
            self.emit_locked(&mut guard, None, true);
            cfg
        };
        self.pump_queues();
        cfg
    }

    pub fn get_task(&self, job_id: Option<&str>, export_only: bool) -> Option<BackgroundTaskSnapshot> {
        let guard = self.state.lock().unwrap();
        let target_id = job_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                if export_only {
                    guard.latest_export_id.clone()
                } else {
                    guard.tasks.last().map(|t| t.snapshot.job_id.clone())
                }
            })?;

        let idx = guard.tasks.iter().position(|t| t.snapshot.job_id == target_id)?;
        let entry = &guard.tasks[idx];
        if export_only && entry.snapshot.kind != TaskKind::Export {
            return None;
        }
        let mut snap = entry.snapshot.clone();
        snap.queue_position = if snap.status == TaskStatus::Queued {
            if snap.kind == TaskKind::Export {
                guard
                    .export_queue
                    .iter()
                    .position(|id| id == &snap.job_id)
                    .map(|i| i + 1)
            } else {
                guard
                    .ai_queue
                    .iter()
                    .position(|id| id == &snap.job_id)
                    .map(|i| i + 1)
            }
        } else {
            None
        };
        Some(snap)
    }

    pub fn subscribe_completion(&self, job_id: &str) -> Result<mpsc::Receiver<BackgroundTaskSnapshot>, String> {
        let mut guard = self.state.lock().unwrap();
        let entry = guard
            .tasks
            .iter_mut()
            .find(|t| t.snapshot.job_id == job_id)
            .ok_or_else(|| format!("Task not found: {job_id}"))?;
        let (tx, rx) = mpsc::channel();
        if entry.snapshot.status.is_terminal() {
            let _ = tx.send(entry.snapshot.clone());
        } else {
            entry.waiters.push(tx);
        }
        Ok(rx)
    }

    pub fn enqueue_export(
        self: &Arc<Self>,
        req: ExportJobEnqueueRequest,
    ) -> BackgroundTaskSnapshot {
        let now = now_ms();
        let seq = self.seq.fetch_add(1, Ordering::Relaxed);
        let job_id = format!("exp-{now}-{seq}");
        let priority = match req.priority.as_deref() {
            Some("high") => "high".to_string(),
            _ => "normal".to_string(),
        };
        let subtitle = Some(format!(
            "{}×{} · {}fps · {:.1}s",
            req.width, req.height, req.fps, req.duration_sec
        ));

        let snap = BackgroundTaskSnapshot {
            attempt: 0,
            cancelled_by: None,
            cancel_reason: None,
            job_id: job_id.clone(),
            kind: TaskKind::Export,
            title: if req.project_title.trim().is_empty() {
                req.project_id.clone()
            } else {
                req.project_title.clone()
            },
            subtitle,
            status: TaskStatus::Queued,
            stage: "queued".to_string(),
            percent: 0.0,
            queue_position: None,
            worker_id: None,
            project_id: Some(req.project_id.clone()),
            project_title: Some(req.project_title.clone()),
            project_path: req.project_file_path.clone(),
            output_path: Some(req.output_path.clone()),
            out_no_bgm_path: None,
            width: Some(req.width),
            height: Some(req.height),
            fps: Some(req.fps),
            aspect: Some(req.aspect.clone()),
            start_sec: Some(req.start_sec),
            end_sec: Some(req.end_sec),
            duration_sec: Some(req.duration_sec),
            total_frames: Some(req.total_frames),
            rendered_frames: Some(0),
            encoder: req.encoder.clone(),
            bytes: None,
            integrated_lufs: None,
            true_peak_db: None,
            perf: None,
            qc: None,
            message: None,
            result: None,
            error: None,
            created_at_ms: now,
            started_at_ms: now,
            updated_at_ms: now,
            completed_at_ms: None,
            elapsed_sec: 0.0,
            eta_sec: None,
            priority: priority.clone(),
        };

        {
            let mut guard = self.state.lock().unwrap();
            guard.tasks.push(TaskEntry {
                snapshot: snap,
                encoder_session: None,
                spec: TaskSpec::Export(Box::new(req)),
                cancel_flag: Arc::new(AtomicBool::new(false)),
                worker_slot: None,
                waiters: Vec::new(),
            });
            if priority == "high" {
                guard.export_queue.push_front(job_id.clone());
            } else {
                guard.export_queue.push_back(job_id.clone());
            }
            guard.latest_export_id = Some(job_id.clone());
            Self::prune_history_locked(&mut guard);
            self.emit_locked(&mut guard, Some(job_id.clone()), true);
        }

        self.pump_queues();
        self.get_task(Some(&job_id), false).unwrap()
    }

    pub fn enqueue_ai_job(
        self: &Arc<Self>,
        spec: AiJobSpec,
        title: Option<String>,
        subtitle: Option<String>,
        priority: Option<String>,
    ) -> BackgroundTaskSnapshot {
        let now = now_ms();
        let seq = self.seq.fetch_add(1, Ordering::Relaxed);
        let job_id = format!("ai-{now}-{seq}");
        let prio = match priority.as_deref() {
            Some("high") => "high".to_string(),
            _ => "normal".to_string(),
        };

        let snap = BackgroundTaskSnapshot {
            attempt: 0,
            cancelled_by: None,
            cancel_reason: None,
            job_id: job_id.clone(),
            kind: spec.kind(),
            title: title
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| spec.default_title()),
            subtitle,
            status: TaskStatus::Queued,
            stage: "queued".to_string(),
            percent: 0.0,
            queue_position: None,
            worker_id: None,
            project_id: None,
            project_title: None,
            project_path: None,
            output_path: None,
            out_no_bgm_path: None,
            width: None,
            height: None,
            fps: None,
            aspect: None,
            start_sec: None,
            end_sec: None,
            duration_sec: None,
            total_frames: None,
            rendered_frames: None,
            encoder: None,
            bytes: None,
            integrated_lufs: None,
            true_peak_db: None,
            perf: None,
            qc: None,
            message: Some("等待执行".to_string()),
            result: None,
            error: None,
            created_at_ms: now,
            started_at_ms: now,
            updated_at_ms: now,
            completed_at_ms: None,
            elapsed_sec: 0.0,
            eta_sec: None,
            priority: prio.clone(),
        };

        {
            let mut guard = self.state.lock().unwrap();
            guard.tasks.push(TaskEntry {
                snapshot: snap,
                encoder_session: None,
                spec: TaskSpec::Ai(spec),
                cancel_flag: Arc::new(AtomicBool::new(false)),
                worker_slot: None,
                waiters: Vec::new(),
            });
            if prio == "high" {
                guard.ai_queue.push_front(job_id.clone());
            } else {
                guard.ai_queue.push_back(job_id.clone());
            }
            Self::prune_history_locked(&mut guard);
            self.emit_locked(&mut guard, Some(job_id.clone()), true);
        }

        self.pump_queues();
        self.get_task(Some(&job_id), false).unwrap()
    }

    fn allocate_free_export_slot_locked(state: &mut TaskManagerState) -> Option<usize> {
        let cap = state.config.max_concurrent_exports.clamp(1, 3);
        if state.busy_export_slots.len() >= cap {
            return None;
        }
        for slot in 1..=3 {
            if !state.busy_export_slots.contains(&slot) {
                state.busy_export_slots.insert(slot);
                return Some(slot);
            }
        }
        None
    }

    pub fn pump_queues(self: &Arc<Self>) {
        // 1. Pump export queue
        loop {
            let dispatch_item: Option<(String, usize, u32, ExportJobEnqueueRequest)> = {
                let mut guard = self.state.lock().unwrap();
                if guard.export_queue.is_empty() {
                    None
                } else if let Some(slot) = Self::allocate_free_export_slot_locked(&mut guard) {
                    let mut chosen = None;
                    while let Some(next_id) = guard.export_queue.pop_front() {
                        if let Some(entry) =
                            guard.tasks.iter_mut().find(|t| t.snapshot.job_id == next_id)
                        {
                            if entry.snapshot.status != TaskStatus::Queued {
                                continue;
                            }
                            if let TaskSpec::Export(ref req) = entry.spec {
                                let worker_id = export_worker_id_for_slot(slot);
                                let now = now_ms();
                                entry.worker_slot = Some(slot);
                                entry.snapshot.status = TaskStatus::Running;
                                entry.snapshot.stage = "preparing".to_string();
                                entry.snapshot.worker_id = Some(worker_id.clone());
                                entry.snapshot.started_at_ms = now;
                                entry.snapshot.updated_at_ms = now;
                                entry.snapshot.percent = 0.0;
                                entry.snapshot.rendered_frames = Some(0);
                                entry.snapshot.error = None;
                                entry.snapshot.message = Some("正在唤醒后台渲染器…".to_string());
                                let req_clone = (**req).clone();
                                let attempt = entry.snapshot.attempt;
                                self.emit_locked(&mut guard, Some(next_id.clone()), true);
                                chosen = Some((next_id, slot, attempt, req_clone));
                                break;
                            }
                        }
                    }
                    if chosen.is_none() {
                        guard.busy_export_slots.remove(&slot);
                    }
                    chosen
                } else {
                    None
                }
            };

            let Some((job_id, slot, attempt, req)) = dispatch_item else {
                break;
            };
            let worker_id = export_worker_id_for_slot(slot);
            let mgr = Arc::clone(self);
            let dispatcher = Arc::clone(&self.export_dispatcher);
            thread::spawn(move || {
                let payload = ExportWorkerDispatchPayload {
                    job_id: job_id.clone(),
                    attempt,
                    worker_id,
                    request: req,
                };
                if let Err(err) = dispatcher(payload) {
                    mgr.fail_export(&job_id, attempt, err, false);
                }
            });
        }

        // 2. Pump AI / media queue
        loop {
            let ai_item: Option<(String, AiJobSpec, Arc<AtomicBool>)> = {
                let mut guard = self.state.lock().unwrap();
                let cap = guard.config.max_concurrent_ai.clamp(1, 4);
                if guard.active_ai_count >= cap || guard.ai_queue.is_empty() {
                    None
                } else {
                    let mut chosen = None;
                    while let Some(next_id) = guard.ai_queue.pop_front() {
                        if let Some(idx) =
                            guard.tasks.iter().position(|t| t.snapshot.job_id == next_id)
                        {
                            if guard.tasks[idx].snapshot.status != TaskStatus::Queued {
                                continue;
                            }
                            let spec_clone = match guard.tasks[idx].spec {
                                TaskSpec::Ai(ref spec) => spec.clone(),
                                _ => continue,
                            };
                            let now = now_ms();
                            guard.active_ai_count += 1;
                            let entry = &mut guard.tasks[idx];
                            entry.snapshot.status = TaskStatus::Running;
                            entry.snapshot.stage = match spec_clone {
                                AiJobSpec::Transcribe(_) => "transcribing",
                                AiJobSpec::VisualIndex(_) => "indexing",
                                AiJobSpec::TalkingHead(_) => "analyzing",
                                AiJobSpec::VideoProxy { .. } => "transcoding",
                                AiJobSpec::SynthesizeVoice(_) => "synthesizing",
                            }
                            .to_string();
                            entry.snapshot.started_at_ms = now;
                            entry.snapshot.updated_at_ms = now;
                            entry.snapshot.error = None;
                            entry.snapshot.message = Some("正在后台执行…".to_string());
                            let cancel = Arc::clone(&entry.cancel_flag);
                            self.emit_locked(&mut guard, Some(next_id.clone()), true);
                            chosen = Some((next_id, spec_clone, cancel));
                            break;
                        }
                    }
                    chosen
                }
            };

            let Some((job_id, spec, cancel_flag)) = ai_item else {
                break;
            };
            let mgr = Arc::clone(self);
            thread::spawn(move || {
                mgr.run_ai_job(job_id, spec, cancel_flag);
            });
        }
    }

    fn run_ai_job(self: &Arc<Self>, job_id: String, spec: AiJobSpec, cancel_flag: Arc<AtomicBool>) {
        if cancel_flag.load(Ordering::Relaxed) {
            self.finish_ai_job(&job_id, Err("已取消".to_string()), true);
            return;
        }

        let base = pie_home_dir();
        let mgr_prog = Arc::clone(self);
        let jid_prog = job_id.clone();
        let hook = self.ai_progress_hook.clone();

        let res: Result<Value, String> = match spec {
            AiJobSpec::Transcribe(opts) => {
                transcribe_media_impl(opts).and_then(|r| serde_json::to_value(r).map_err(|e| e.to_string()))
            }
            AiJobSpec::VisualIndex(opts) => {
                media_index_visual_impl_in(
                    &base,
                    opts,
                    None,
                    Some(&|ev| {
                        let pct = if ev.total_windows > 0 {
                            (ev.completed_windows as f64 / ev.total_windows as f64) * 100.0
                        } else {
                            0.0
                        };
                        mgr_prog.report_ai_progress(&jid_prog, &ev.stage, pct, &ev.message);
                        if let Some(ref h) = hook {
                            h(&ev.path, &ev.stage, ev.completed_windows, ev.total_windows, &ev.message);
                        }
                    }),
                )
                .and_then(|r| serde_json::to_value(r).map_err(|e| e.to_string()))
            }
            AiJobSpec::TalkingHead(opts) => {
                media_analyze_talking_head_impl_in(
                    &base,
                    opts,
                    Some(&|ev| {
                        let pct = if ev.total_windows > 0 {
                            (ev.completed_windows as f64 / ev.total_windows as f64) * 100.0
                        } else {
                            0.0
                        };
                        mgr_prog.report_ai_progress(&jid_prog, &ev.stage, pct, &ev.message);
                        if let Some(ref h) = hook {
                            h(&ev.path, &ev.stage, ev.completed_windows, ev.total_windows, &ev.message);
                        }
                    }),
                )
                .and_then(|r| serde_json::to_value(r).map_err(|e| e.to_string()))
            }
            AiJobSpec::VideoProxy { path } => {
                ensure_video_proxy_sync(path).and_then(|r| serde_json::to_value(r).map_err(|e| e.to_string()))
            }
            AiJobSpec::SynthesizeVoice(opts) => {
                media_synthesize_voice_impl_in(&base, opts)
                    .and_then(|r| serde_json::to_value(r).map_err(|e| e.to_string()))
            }
        };

        let was_cancelled = cancel_flag.load(Ordering::Relaxed);
        self.finish_ai_job(&job_id, res, was_cancelled);
    }

    fn report_ai_progress(&self, job_id: &str, stage: &str, percent: f64, message: &str) {
        let mut guard = self.state.lock().unwrap();
        if let Some(entry) = guard.tasks.iter_mut().find(|t| t.snapshot.job_id == job_id) {
            if entry.snapshot.status.is_terminal() {
                return;
            }
            let now = now_ms();
            entry.snapshot.stage = stage.to_string();
            entry.snapshot.percent = round1(percent.clamp(0.0, 99.0));
            entry.snapshot.message = Some(message.to_string());
            entry.snapshot.updated_at_ms = now;
            entry.snapshot.elapsed_sec =
                round1(now.saturating_sub(entry.snapshot.started_at_ms) as f64 / 1000.0);
            self.emit_locked(&mut guard, Some(job_id.to_string()), false);
        }
    }

    fn finish_ai_job(
        self: &Arc<Self>,
        job_id: &str,
        result: Result<Value, String>,
        cancelled: bool,
    ) {
        let waiters: Vec<mpsc::Sender<BackgroundTaskSnapshot>>;
        let final_snap: Option<BackgroundTaskSnapshot>;
        {
            let mut guard = self.state.lock().unwrap();
            guard.active_ai_count = guard.active_ai_count.saturating_sub(1);
            if let Some(entry) = guard.tasks.iter_mut().find(|t| t.snapshot.job_id == job_id) {
                let now = now_ms();
                entry.snapshot.updated_at_ms = now;
                entry.snapshot.completed_at_ms = Some(now);
                entry.snapshot.elapsed_sec =
                    round1(now.saturating_sub(entry.snapshot.started_at_ms) as f64 / 1000.0);
                entry.snapshot.eta_sec = Some(0.0);
                if cancelled || entry.snapshot.cancelled_by.is_some() {
                    entry.snapshot.status = TaskStatus::Cancelled;
                    entry.snapshot.stage = "cancelled".to_string();
                    entry.snapshot.error = None;
                    entry.snapshot.message = Some("已取消".to_string());
                } else {
                    match result {
                        Ok(val) => {
                            entry.snapshot.status = TaskStatus::Done;
                            entry.snapshot.stage = "done".to_string();
                            entry.snapshot.percent = 100.0;
                            entry.snapshot.result = Some(val);
                            entry.snapshot.error = None;
                            entry.snapshot.message = Some("已完成".to_string());
                        }
                        Err(err) => {
                            entry.snapshot.status = TaskStatus::Failed;
                            entry.snapshot.stage = "failed".to_string();
                            entry.snapshot.error = Some(err);
                            entry.snapshot.message = None;
                        }
                    }
                }
                final_snap = Some(entry.snapshot.clone());
                waiters = std::mem::take(&mut entry.waiters);
                self.emit_locked(&mut guard, Some(job_id.to_string()), true);
            } else {
                final_snap = None;
                waiters = Vec::new();
            }
        }
        if let Some(snap) = final_snap {
            for tx in waiters {
                let _ = tx.send(snap.clone());
            }
        }
        self.pump_queues();
    }

    pub fn report_export_progress(&self, report: ExportProgressReport) {
        let mut guard = self.state.lock().unwrap();
        let Some(entry) = guard
            .tasks
            .iter_mut()
            .find(|t| t.snapshot.job_id == report.job_id)
        else {
            return;
        };
        if entry.worker_slot.is_none() || report.attempt != entry.snapshot.attempt {
            return;
        }
        if let Some(id) = report.session_id.filter(|s| !s.is_empty()) {
            entry.encoder_session = Some(id);
        }
        if entry.snapshot.cancelled_by.is_some() {
            return;
        }
        let now = now_ms();
        let status_changed = report
            .status
            .map(|s| s != entry.snapshot.status)
            .unwrap_or(false);
        if let Some(st @ (TaskStatus::Running | TaskStatus::Muxing)) = report.status {
            entry.snapshot.status = st;
        }
        if let Some(stage) = report.stage {
            entry.snapshot.stage = stage;
        }
        if let Some(rf) = report.rendered_frames {
            entry.snapshot.rendered_frames = Some(rf);
        }
        if let Some(tf) = report.total_frames {
            entry.snapshot.total_frames = Some(tf);
        }
        if let Some(pct) = report.percent {
            entry.snapshot.percent = round1(pct.clamp(0.0, 100.0));
        }
        if let Some(eta) = report.eta_sec {
            entry.snapshot.eta_sec = Some(eta);
        }
        if let Some(enc) = report.encoder {
            entry.snapshot.encoder = Some(enc);
        }
        if let Some(msg) = report.message {
            entry.snapshot.message = Some(msg);
        }
        entry.snapshot.updated_at_ms = now;
        entry.snapshot.elapsed_sec =
            round1(now.saturating_sub(entry.snapshot.started_at_ms) as f64 / 1000.0);

        self.emit_locked(&mut guard, Some(report.job_id), status_changed);
    }

    pub fn complete_export(self: &Arc<Self>, report: ExportCompletionReport) {
        // Keep the queue lock available while decoding. A QC failure never loses the export.
        let qc = Path::new(&report.output_path).is_file()
            .then(|| export_qc::inspect_edges(&report.output_path));
        let waiters: Vec<mpsc::Sender<BackgroundTaskSnapshot>>;
        let final_snap: Option<BackgroundTaskSnapshot>;
        {
            let mut guard = self.state.lock().unwrap();
            let mut released_slot = None;
            if let Some(entry) = guard
                .tasks
                .iter_mut()
                .find(|t| t.snapshot.job_id == report.job_id)
            {
                // Retries reuse jobId. A late callback must not release another attempt's slot.
                if entry.worker_slot.is_none() || report.attempt != entry.snapshot.attempt {
                    return;
                }
                if entry.snapshot.cancelled_by.is_some() {
                    drop(guard);
                    return self.fail_export(&report.job_id, report.attempt, "cancelled".into(), true);
                }
                entry.encoder_session = None;
                released_slot = entry.worker_slot.take();
                let now = now_ms();
                entry.snapshot.status = TaskStatus::Done;
                entry.snapshot.stage = "done".to_string();
                entry.snapshot.percent = 100.0;
                entry.snapshot.output_path = Some(report.output_path);
                entry.snapshot.out_no_bgm_path = report.out_no_bgm_path;
                entry.snapshot.bytes = report.bytes;
                entry.snapshot.integrated_lufs = report.integrated_lufs;
                entry.snapshot.true_peak_db = report.true_peak_db;
                if let Some(rf) = report.rendered_frames {
                    entry.snapshot.rendered_frames = Some(rf);
                }
                if let Some(enc) = report.encoder {
                    entry.snapshot.encoder = Some(enc);
                }
                entry.snapshot.perf = report.perf;
                entry.snapshot.qc = qc;
                entry.snapshot.error = None;
                entry.snapshot.message = Some("成片导出完成".to_string());
                entry.snapshot.updated_at_ms = now;
                entry.snapshot.completed_at_ms = Some(now);
                entry.snapshot.elapsed_sec =
                    round1(now.saturating_sub(entry.snapshot.started_at_ms) as f64 / 1000.0);
                entry.snapshot.eta_sec = Some(0.0);
                final_snap = Some(entry.snapshot.clone());
                waiters = std::mem::take(&mut entry.waiters);
            } else {
                final_snap = None;
                waiters = Vec::new();
            }
            if let Some(slot) = released_slot {
                guard.busy_export_slots.remove(&slot);
            }
            if final_snap.is_some() {
                self.emit_locked(&mut guard, Some(report.job_id), true);
            }
        }
        if let Some(snap) = final_snap {
            for tx in waiters {
                let _ = tx.send(snap.clone());
            }
        }
        self.pump_queues();
    }

    pub fn fail_export(self: &Arc<Self>, job_id: &str, attempt: u32, error: String, cancelled: bool) {
        let waiters: Vec<mpsc::Sender<BackgroundTaskSnapshot>>;
        let final_snap: Option<BackgroundTaskSnapshot>;
        {
            let mut guard = self.state.lock().unwrap();
            let mut released_slot = None;
            if let Some(entry) = guard.tasks.iter_mut().find(|t| t.snapshot.job_id == job_id) {
                if entry.worker_slot.is_none() || attempt != entry.snapshot.attempt {
                    return;
                }
                entry.encoder_session = None;
                if cancelled {
                    entry.snapshot.cancelled_by.get_or_insert(CancelledBy::System);
                    entry.snapshot.cancel_reason.get_or_insert_with(|| {
                        if error.trim().is_empty() || error == "cancelled" {
                            CancelledBy::System.reason().to_owned()
                        } else {
                            error.clone()
                        }
                    });
                } else {
                    entry.snapshot.cancelled_by = None;
                    entry.snapshot.cancel_reason = None;
                }
                released_slot = entry.worker_slot.take();
                let now = now_ms();
                entry.snapshot.status = if cancelled {
                    TaskStatus::Cancelled
                } else {
                    TaskStatus::Failed
                };
                entry.snapshot.stage = if cancelled {
                    "cancelled".to_string()
                } else {
                    "failed".to_string()
                };
                entry.snapshot.error = if cancelled { None } else { Some(error) };
                entry.snapshot.message = if cancelled {
                    Some("已取消导出".to_string())
                } else {
                    None
                };
                entry.snapshot.updated_at_ms = now;
                entry.snapshot.completed_at_ms = Some(now);
                entry.snapshot.elapsed_sec =
                    round1(now.saturating_sub(entry.snapshot.started_at_ms) as f64 / 1000.0);
                entry.snapshot.eta_sec = Some(0.0);
                final_snap = Some(entry.snapshot.clone());
                waiters = std::mem::take(&mut entry.waiters);
            } else {
                final_snap = None;
                waiters = Vec::new();
            }
            if let Some(slot) = released_slot {
                guard.busy_export_slots.remove(&slot);
            }
            if final_snap.is_some() {
                self.emit_locked(&mut guard, Some(job_id.to_string()), true);
            }
        }
        if let Some(snap) = final_snap {
            for tx in waiters {
                let _ = tx.send(snap.clone());
            }
        }
        self.pump_queues();
    }

    pub fn worker_destroyed(self: &Arc<Self>, worker_id: &str) {
        let lost = {
            let guard = self.state.lock().unwrap();
            guard.tasks.iter().find(|t| t.worker_slot.is_some()
                && t.snapshot.worker_id.as_deref() == Some(worker_id))
                .map(|t| (t.snapshot.job_id.clone(), t.snapshot.attempt, t.encoder_session.clone()))
        };
        if let Some((id, attempt, session)) = lost {
            if let Some(sid) = session {
                tauri::async_runtime::spawn(async move {
                    let _ = crate::export::export_cancel(Some(sid)).await;
                });
            }
            self.fail_export(&id, attempt, format!("后台渲染窗口 {worker_id} 意外关闭"), false);
        }
    }

    pub fn shutdown_exports(self: &Arc<Self>) {
        let tasks = self.list_payload().tasks;
        // Remove queued jobs first so releasing the active slots cannot launch more workers.
        for task in tasks.iter().filter(|t| t.kind == TaskKind::Export && t.status == TaskStatus::Queued) {
            let _ = self.cancel_task(&task.job_id, CancelledBy::System);
        }
        for task in tasks.iter().filter(|t| t.kind == TaskKind::Export && t.status.is_active()) {
            self.fail_export(&task.job_id, task.attempt, "Studio 正在退出".into(), true);
        }
    }

    pub fn cancel_task(self: &Arc<Self>, job_id: &str, by: CancelledBy) -> Result<BackgroundTaskSnapshot, String> {
        let mut notify_worker: Option<(String, String)> = None;
        let mut waiters_to_notify: Vec<mpsc::Sender<BackgroundTaskSnapshot>> = Vec::new();
        let snap = {
            let mut guard = self.state.lock().unwrap();
            let idx = guard
                .tasks
                .iter()
                .position(|t| t.snapshot.job_id == job_id)
                .ok_or_else(|| format!("未找到后台任务: {job_id}"))?;

            let entry = &mut guard.tasks[idx];
            if entry.snapshot.status.is_terminal() || entry.snapshot.cancelled_by.is_some() {
                return Ok(entry.snapshot.clone());
            }
            entry.snapshot.cancelled_by = Some(by);
            entry.snapshot.cancel_reason = Some(by.reason().into());
            entry.snapshot.updated_at_ms = now_ms();
            entry.cancel_flag.store(true, Ordering::Relaxed);

            if entry.snapshot.status == TaskStatus::Queued {
                let now = now_ms();
                entry.snapshot.status = TaskStatus::Cancelled;
                entry.snapshot.stage = "cancelled".to_string();
                entry.snapshot.error = None;
                entry.snapshot.message = Some("已取消排队".to_string());
                entry.snapshot.updated_at_ms = now;
                entry.snapshot.completed_at_ms = Some(now);
                entry.snapshot.eta_sec = Some(0.0);
                waiters_to_notify = std::mem::take(&mut entry.waiters);
                let out = entry.snapshot.clone();
                guard.export_queue.retain(|id| id != job_id);
                guard.ai_queue.retain(|id| id != job_id);
                self.emit_locked(&mut guard, Some(job_id.to_string()), true);
                out
            } else if entry.snapshot.status.is_active() {
                entry.snapshot.message = Some("正在取消…".to_string());
                if entry.snapshot.kind == TaskKind::Export {
                    if let Some(ref wid) = entry.snapshot.worker_id {
                        notify_worker = Some((wid.clone(), job_id.to_string()));
                    }
                }
                let out = entry.snapshot.clone();
                self.emit_locked(&mut guard, Some(job_id.to_string()), true);
                out
            } else {
                entry.snapshot.clone()
            }
        };

        for tx in waiters_to_notify {
            let _ = tx.send(snap.clone());
        }
        if let Some((wid, jid)) = notify_worker {
            (self.export_canceller)(wid, jid);
        }
        Ok(snap)
    }

    pub fn retry_task(self: &Arc<Self>, job_id: &str) -> Result<BackgroundTaskSnapshot, String> {
        let updated = {
            let mut guard = self.state.lock().unwrap();
            let idx = guard
                .tasks
                .iter()
                .position(|t| t.snapshot.job_id == job_id)
                .ok_or_else(|| format!("未找到后台任务: {job_id}"))?;
            let entry = &mut guard.tasks[idx];
            if entry.snapshot.status.is_active() {
                return Ok(entry.snapshot.clone());
            }
            let now = now_ms();
            entry.cancel_flag.store(false, Ordering::Relaxed);
            entry.snapshot.attempt += 1;
            entry.snapshot.cancelled_by = None;
            entry.snapshot.cancel_reason = None;
            entry.worker_slot = None;
            entry.snapshot.status = TaskStatus::Queued;
            entry.snapshot.stage = "queued".to_string();
            entry.snapshot.percent = 0.0;
            entry.snapshot.rendered_frames = if entry.snapshot.kind == TaskKind::Export {
                Some(0)
            } else {
                None
            };
            entry.snapshot.error = None;
            entry.snapshot.result = None;
            entry.snapshot.qc = None;
            entry.snapshot.bytes = None;
            entry.snapshot.worker_id = None;
            entry.snapshot.started_at_ms = now;
            entry.snapshot.updated_at_ms = now;
            entry.snapshot.completed_at_ms = None;
            entry.snapshot.elapsed_sec = 0.0;
            entry.snapshot.eta_sec = None;
            entry.snapshot.message = Some("已重新加入队列".to_string());

            let kind = entry.snapshot.kind;
            let prio = entry.snapshot.priority.clone();
            let out = entry.snapshot.clone();

            if kind == TaskKind::Export {
                if !guard.export_queue.iter().any(|id| id == job_id) {
                    if prio == "high" {
                        guard.export_queue.push_front(job_id.to_string());
                    } else {
                        guard.export_queue.push_back(job_id.to_string());
                    }
                }
                guard.latest_export_id = Some(job_id.to_string());
            } else if !guard.ai_queue.iter().any(|id| id == job_id) {
                if prio == "high" {
                    guard.ai_queue.push_front(job_id.to_string());
                } else {
                    guard.ai_queue.push_back(job_id.to_string());
                }
            }
            self.emit_locked(&mut guard, Some(job_id.to_string()), true);
            out
        };

        self.pump_queues();
        Ok(self.get_task(Some(&updated.job_id), false).unwrap_or(updated))
    }

    pub fn remove_task(&self, job_id: &str) -> Result<(), String> {
        let mut guard = self.state.lock().unwrap();
        let Some(idx) = guard.tasks.iter().position(|t| t.snapshot.job_id == job_id) else {
            return Ok(());
        };
        if guard.tasks[idx].snapshot.status.is_active() {
            return Err("无法移除正在进行或排队中的任务，请先取消".to_string());
        }
        guard.tasks.remove(idx);
        self.emit_locked(&mut guard, Some(job_id.to_string()), true);
        Ok(())
    }

    pub fn clear_finished(&self) -> usize {
        let mut guard = self.state.lock().unwrap();
        let before = guard.tasks.len();
        guard.tasks.retain(|t| t.snapshot.status.is_active());
        let removed = before.saturating_sub(guard.tasks.len());
        if removed > 0 {
            self.emit_locked(&mut guard, None, true);
        }
        removed
    }
}

pub fn init_task_manager<R: tauri::Runtime>(app: AppHandle<R>) {
    let app_sink = app.clone();
    let app_disp = app.clone();
    let app_cancel = app.clone();
    let app_ai = app.clone();

    let mgr = TaskManager::new(
        Arc::new(move |payload| {
            let _ = app_sink.emit(TASKS_UPDATED_EVENT, payload);
        }),
        Arc::new(move |dispatch| {
            ensure_render_worker_ready(&app_disp, &dispatch.worker_id, Duration::from_secs(25))?;
            app_disp
                .emit_to(&dispatch.worker_id, RENDER_WORKER_EXPORT_EVENT, &dispatch)
                .map_err(|e| format!("Failed to emit export task to {}: {e}", dispatch.worker_id))
        }),
        Arc::new(move |worker_id, job_id| {
            let _ = app_cancel.emit_to(
                &worker_id,
                RENDER_WORKER_CANCEL_EVENT,
                json!({ "jobId": job_id, "workerId": worker_id }),
            );
        }),
        Some(Arc::new(move |path, stage, completed, total, message| {
            let _ = app_ai.emit(
                MEDIA_INDEX_PROGRESS_EVENT,
                json!({
                    "path": path,
                    "stage": stage,
                    "completedWindows": completed,
                    "totalWindows": total,
                    "message": message,
                }),
            );
        })),
    );
    let _ = GLOBAL_TASK_MANAGER.set(mgr);
}

pub fn global_task_manager() -> Arc<TaskManager> {
    GLOBAL_TASK_MANAGER
        .get_or_init(|| {
            TaskManager::new(
                Arc::new(|_| {}),
                Arc::new(|_| Err("Task manager not initialized with Tauri runtime".to_string())),
                Arc::new(|_, _| {}),
                None,
            )
        })
        .clone()
}

// ---------------- Tauri Commands ----------------

#[tauri::command]
pub fn tasks_list() -> TasksEventPayload {
    global_task_manager().list_payload()
}

#[tauri::command]
pub fn tasks_get(job_id: Option<String>, export_only: Option<bool>) -> Option<BackgroundTaskSnapshot> {
    global_task_manager().get_task(job_id.as_deref(), export_only.unwrap_or(false))
}

#[tauri::command]
pub fn tasks_get_config() -> TasksConfig {
    global_task_manager().get_config()
}

#[tauri::command]
pub fn tasks_set_config(
    max_concurrent_exports: Option<usize>,
    max_concurrent_ai: Option<usize>,
) -> TasksConfig {
    global_task_manager().set_config(max_concurrent_exports, max_concurrent_ai)
}

#[tauri::command]
pub fn tasks_enqueue_export(request: ExportJobEnqueueRequest) -> BackgroundTaskSnapshot {
    global_task_manager().enqueue_export(request)
}

#[tauri::command]
pub async fn tasks_wait_for(job_id: String, timeout_secs: Option<u64>) -> Result<BackgroundTaskSnapshot, String> {
    let rx = global_task_manager().subscribe_completion(&job_id)?;
    let timeout = Duration::from_secs(timeout_secs.unwrap_or(3600).clamp(1, 7200));
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(timeout)
            .map_err(|_| format!("Timed out waiting for background task {job_id}"))
    })
    .await
    .map_err(|e| format!("tasks_wait_for failed: {e}"))?
}

#[tauri::command]
pub fn tasks_report_export_progress(report: ExportProgressReport) {
    global_task_manager().report_export_progress(report);
}

#[tauri::command]
pub async fn tasks_complete_export(report: ExportCompletionReport) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || global_task_manager().complete_export(report))
        .await
        .map_err(|e| format!("导出完成状态更新失败: {e}"))
}

#[tauri::command]
pub fn tasks_fail_export(job_id: String, attempt: Option<u32>, error: String, cancelled: Option<bool>) {
    global_task_manager().fail_export(&job_id, attempt.unwrap_or_default(), error, cancelled.unwrap_or(false));
}

#[tauri::command]
pub fn tasks_cancel(job_id: String, cancelled_by: Option<CancelledBy>) -> Result<BackgroundTaskSnapshot, String> {
    global_task_manager().cancel_task(&job_id, cancelled_by.unwrap_or(CancelledBy::User))
}

#[tauri::command]
pub fn tasks_retry(job_id: String) -> Result<BackgroundTaskSnapshot, String> {
    global_task_manager().retry_task(&job_id)
}

#[tauri::command]
pub fn tasks_remove(job_id: String) -> Result<(), String> {
    global_task_manager().remove_task(&job_id)
}

#[tauri::command]
pub fn tasks_clear_finished() -> usize {
    global_task_manager().clear_finished()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueAiTaskRequest {
    pub kind: String,
    pub params: Value,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
}

pub fn enqueue_ai_task_from_json(req: EnqueueAiTaskRequest) -> Result<BackgroundTaskSnapshot, String> {
    let spec = match req.kind.trim().to_ascii_lowercase().as_str() {
        "transcribe" | "media_transcribe" => {
            let opts: TranscribeOptions = serde_json::from_value(req.params)
                .map_err(|e| format!("Invalid media_transcribe options: {e}"))?;
            AiJobSpec::Transcribe(opts)
        }
        "visual-index" | "visual_index" | "media_index_visual" => {
            let opts: VisualIndexOptions = serde_json::from_value(req.params)
                .map_err(|e| format!("Invalid media_index_visual options: {e}"))?;
            AiJobSpec::VisualIndex(opts)
        }
        "talking-head" | "talking_head" | "media_analyze_talking_head" => {
            let opts: TalkingHeadAnalysisOptions = serde_json::from_value(req.params)
                .map_err(|e| format!("Invalid media_analyze_talking_head options: {e}"))?;
            AiJobSpec::TalkingHead(opts)
        }
        "video-proxy" | "video_proxy" | "media_ensure_proxy" => {
            let path = req
                .params
                .get("path")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("media_ensure_proxy requires path")?
                .to_string();
            AiJobSpec::VideoProxy { path }
        }
        "synthesize-voice" | "synthesize_voice" | "media_synthesize_voice" => {
            let opts: TtsSynthesizeOptions = serde_json::from_value(req.params)
                .map_err(|e| format!("Invalid media_synthesize_voice options: {e}"))?;
            AiJobSpec::SynthesizeVoice(opts)
        }
        other => return Err(format!("Unsupported async AI job kind: {other}")),
    };
    Ok(global_task_manager().enqueue_ai_job(spec, req.title, req.subtitle, req.priority))
}

#[tauri::command]
pub fn tasks_enqueue_ai(request: EnqueueAiTaskRequest) -> Result<BackgroundTaskSnapshot, String> {
    enqueue_ai_task_from_json(request)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_export_req(id: &str, priority: Option<&str>) -> ExportJobEnqueueRequest {
        ExportJobEnqueueRequest {
            project_snapshot: json!({ "meta": { "id": id, "title": id } }),
            territories_geojson: None,
            project_file_path: Some(format!("/tmp/{id}/project.mappie.json")),
            media_base_url: None,
            project_id: id.to_string(),
            project_title: format!("Project {id}"),
            output_path: format!("/tmp/{id}.mp4"),
            width: 1920,
            height: 1080,
            fps: 30,
            aspect: "16:9".to_string(),
            start_sec: 0.0,
            end_sec: 10.0,
            duration_sec: 10.0,
            total_frames: 300,
            with_audio: true,
            also_export_no_bgm: false,
            encoder: Some("libx264".to_string()),
            quality: Some("balanced".to_string()),
            priority: priority.map(|s| s.to_string()),
        }
    }

    #[test]
    fn export_queue_respects_concurrency_priority_and_completion_pump() {
        let dispatched = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
        let cancelled = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
        let disp_clone = Arc::clone(&dispatched);
        let canc_clone = Arc::clone(&cancelled);

        let mgr = TaskManager::new(
            Arc::new(|_| {}),
            Arc::new(move |payload| {
                disp_clone
                    .lock()
                    .unwrap()
                    .push((payload.worker_id, payload.job_id));
                Ok(())
            }),
            Arc::new(move |wid, jid| {
                canc_clone.lock().unwrap().push((wid, jid));
            }),
            None,
        );

        // Default max_concurrent_exports = 1
        let j1 = mgr.enqueue_export(sample_export_req("ep1", None));
        let j2 = mgr.enqueue_export(sample_export_req("ep2", None));
        let j3 = mgr.enqueue_export(sample_export_req("ep3", Some("high")));

        assert_eq!(j1.status, TaskStatus::Running);
        assert_eq!(j2.status, TaskStatus::Queued);
        assert_eq!(j3.status, TaskStatus::Queued);
        // Priority high puts ep3 ahead of ep2
        assert_eq!(mgr.get_task(Some(&j3.job_id), true).unwrap().queue_position, Some(1));
        assert_eq!(mgr.get_task(Some(&j2.job_id), true).unwrap().queue_position, Some(2));

        let wait_rx = mgr.subscribe_completion(&j1.job_id).unwrap();

        // Complete j1 -> j3 (high priority) should immediately start!
        mgr.complete_export(ExportCompletionReport {
            job_id: j1.job_id.clone(),
            attempt: j1.attempt,
            output_path: "/tmp/ep1.mp4".to_string(),
            out_no_bgm_path: None,
            bytes: Some(123456),
            integrated_lufs: Some(-14.0),
            true_peak_db: Some(-1.6),
            rendered_frames: Some(300),
            encoder: Some("libx264".to_string()),
            perf: None,
        });

        let done_j1 = wait_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(done_j1.status, TaskStatus::Done);
        assert_eq!(done_j1.bytes, Some(123456));

        let cur_j3 = mgr.get_task(Some(&j3.job_id), true).unwrap();
        assert_eq!(cur_j3.status, TaskStatus::Running);
        assert_eq!(cur_j3.worker_id.as_deref(), Some("render-worker-1"));

        // Increase concurrency to 2 -> j2 should immediately start on render-worker-2!
        let cfg = mgr.set_config(Some(2), None);
        assert_eq!(cfg.max_concurrent_exports, 2);

        let cur_j2 = mgr.get_task(Some(&j2.job_id), true).unwrap();
        assert_eq!(cur_j2.status, TaskStatus::Running);
        assert_eq!(cur_j2.worker_id.as_deref(), Some("render-worker-2"));

        // Cancel running j3 notifies worker
        let _ = mgr.cancel_task(&j3.job_id, CancelledBy::User).unwrap();
        let twice = mgr.cancel_task(&j3.job_id, CancelledBy::Agent).unwrap();
        assert_eq!(twice.cancelled_by, Some(CancelledBy::User));
        assert_eq!(cancelled.lock().unwrap().len(), 1);
        mgr.fail_export(&j3.job_id, j3.attempt, "cancelled".into(), true);
        assert_eq!(
            mgr.get_task(Some(&j3.job_id), true).unwrap().status,
            TaskStatus::Cancelled
        );

        // Retry cancelled j3 re-enqueues and runs immediately (slot 1 is free!)
        let retried = mgr.retry_task(&j3.job_id).unwrap();
        assert_eq!(retried.status, TaskStatus::Running);
        assert_eq!(retried.cancelled_by, None);
        assert_eq!(retried.cancel_reason, None);
        mgr.fail_export(&j3.job_id, j3.attempt, "late callback".into(), true);
        assert_eq!(mgr.get_task(Some(&j3.job_id), true).unwrap().status, TaskStatus::Running);
    }

    #[test]
    fn destroyed_worker_fails_only_its_current_job_and_releases_slot() {
        let mgr = TaskManager::new(Arc::new(|_| {}), Arc::new(|_| Ok(())), Arc::new(|_, _| {}), None);
        let first = mgr.enqueue_export(sample_export_req("lost", None));
        let next = mgr.enqueue_export(sample_export_req("next", None));
        let rx = mgr.subscribe_completion(&first.job_id).unwrap();
        mgr.worker_destroyed("render-worker-2");
        assert_eq!(mgr.get_task(Some(&first.job_id), true).unwrap().status, TaskStatus::Running);
        mgr.worker_destroyed("render-worker-1");
        let failed = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(failed.status, TaskStatus::Failed);
        assert_eq!(failed.cancelled_by, None);
        assert!(failed.error.unwrap().contains("render-worker-1"));
        assert_eq!(mgr.get_task(Some(&next.job_id), true).unwrap().status, TaskStatus::Running);
    }

    #[test]
    fn shutdown_marks_both_running_and_queued_as_system_cancellations() {
        let mgr = TaskManager::new(Arc::new(|_| {}), Arc::new(|_| Ok(())), Arc::new(|_, _| {}), None);
        let first = mgr.enqueue_export(sample_export_req("running", None));
        let next = mgr.enqueue_export(sample_export_req("queued", None));
        mgr.shutdown_exports();
        for id in [first.job_id, next.job_id] {
            let task = mgr.get_task(Some(&id), true).unwrap();
            assert_eq!(task.status, TaskStatus::Cancelled);
            assert_eq!(serde_json::to_value(&task).unwrap()["cancelledBy"], "system");
            assert!(task.cancel_reason.is_some());
            assert_eq!(task.error, None);
        }
    }

    #[test]
    fn cancellation_during_mux_survives_late_completion() {
        let mgr = TaskManager::new(Arc::new(|_| {}), Arc::new(|_| Ok(())), Arc::new(|_, _| {}), None);
        let job = mgr.enqueue_export(sample_export_req("mux", None));
        mgr.report_export_progress(serde_json::from_value(json!({
            "jobId": job.job_id, "status": "muxing", "percent": 94
        })).unwrap());
        mgr.cancel_task(&job.job_id, CancelledBy::Agent).unwrap();
        mgr.complete_export(serde_json::from_value(json!({
            "jobId": job.job_id, "outputPath": ""
        })).unwrap());
        let task = mgr.get_task(Some(&job.job_id), true).unwrap();
        assert_eq!(task.status, TaskStatus::Cancelled);
        assert_eq!(task.cancelled_by, Some(CancelledBy::Agent));
        assert_eq!(task.percent, 94.0);
    }

    #[test]
    fn cancels_queued_task_immediately_and_notifies_waiters() {
        let mgr = TaskManager::new(
            Arc::new(|_| {}),
            Arc::new(|_| Ok(())),
            Arc::new(|_, _| {}),
            None,
        );
        let _j1 = mgr.enqueue_export(sample_export_req("ep1", None));
        let j2 = mgr.enqueue_export(sample_export_req("ep2", None));
        assert_eq!(j2.status, TaskStatus::Queued);

        let rx = mgr.subscribe_completion(&j2.job_id).unwrap();
        let after = mgr.cancel_task(&j2.job_id, CancelledBy::Agent).unwrap();
        assert_eq!(after.cancelled_by, Some(CancelledBy::Agent));
        assert!(after.cancel_reason.is_some());
        assert_eq!(after.status, TaskStatus::Cancelled);

        let notified = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(notified.status, TaskStatus::Cancelled);
    }
}
