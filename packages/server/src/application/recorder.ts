// Keeps a session open for every camera set to record and writes what arrives.
import { SEGMENT_MS, STALL_MS } from '../constants.ts';
import type { Camera } from '../domain/camera.ts';
import { expired, frameRecord, type Segment } from '../domain/recording.ts';
import type { Clock, RecordingStore, SegmentWriter, VideoSource } from './ports.ts';

export type RecorderOptions = {
  cameras: () => Camera[];
  source: VideoSource;
  store: RecordingStore;
  maxAgeMs: number;
  maxBytes: number;
  now?: Clock;
  log?: (line: string) => void;
};

type Job = {
  stream: { stop(): Promise<void> } | null;
  writer: SegmentWriter | null;
  start: number;
  /** Last time something arrived, or the session was opened. */
  heard: number;
  waitingKey: boolean;
};

export function createRecorder(options: RecorderOptions) {
  const { store, source, now = Date.now, log = () => {} } = options;
  const jobs = new Map<string, Job>();

  const closeSegment = (job: Job) => {
    job.writer?.close();
    job.writer = null;
    job.waitingKey = true;
  };

  const prune = () => {
    const writing = new Set([...jobs].filter(([, job]) => job.writer).map(([id, job]) => `${id}/${job.start}`));
    const closed = store.list().filter(s => !writing.has(`${s.cameraId}/${s.start}`));
    for (const segment of expired(closed, now(), options.maxAgeMs, options.maxBytes)) store.remove(segment);
  };

  const open = (camera: Camera, job: Job) => {
    job.heard = now();
    job.stream = source.open(camera, frame => {
      if (jobs.get(camera.id) !== job) return;
      job.heard = now();
      // After a loss, wait for a clean keyframe: a broken picture is not worth keeping.
      if (frame.damaged) return void (job.waitingKey = true);
      if (job.waitingKey && !frame.key) return;
      job.waitingKey = false;
      try {
        if (frame.key && job.writer && job.heard - job.start >= SEGMENT_MS) {
          job.writer.close();
          job.writer = null;
          prune();
        }
        if (!job.writer) {
          if (!frame.key) return;
          job.start = job.heard;
          job.writer = store.create(camera.id, job.start);
        }
        job.writer.write(frameRecord(frame.data, frame.key, job.heard - job.start));
      } catch (error) {
        log(`recording of camera ${camera.id}: ${(error as Error).message}`);
        closeSegment(job);
      }
    });
  };

  const end = (id: string, job: Job) => {
    jobs.delete(id);
    closeSegment(job);
    return job.stream?.stop() ?? Promise.resolve();
  };

  return {
    /** Starts and stops sessions to match what the cameras are set to do. */
    sync(): void {
      const wanted = options.cameras().filter(camera => camera.record);
      for (const [id, job] of jobs) if (!wanted.some(c => c.id === id)) void end(id, job);
      for (const camera of wanted) {
        if (jobs.has(camera.id)) continue;
        const job: Job = { stream: null, writer: null, start: 0, heard: 0, waitingKey: true };
        jobs.set(camera.id, job);
        open(camera, job);
      }
    },

    /** Called every few seconds: reopens silent sessions and applies retention. */
    tick(): void {
      for (const camera of options.cameras()) {
        const job = jobs.get(camera.id);
        if (!job || now() - job.heard < STALL_MS) continue;
        log(`recording of camera ${camera.id}: no video, opening again`);
        closeSegment(job);
        void job.stream?.stop();
        open(camera, job);
      }
      prune();
    },

    list(cameraId: string): Segment[] {
      return store
        .list()
        .filter(segment => segment.cameraId === cameraId)
        .sort((a, b) => a.start - b.start);
    },

    forget(cameraId: string): void {
      const job = jobs.get(cameraId);
      if (job) void end(cameraId, job);
      store.purge(cameraId);
    },

    close: () => Promise.all([...jobs].map(([id, job]) => end(id, job))),
  };
}
export type Recorder = ReturnType<typeof createRecorder>;
