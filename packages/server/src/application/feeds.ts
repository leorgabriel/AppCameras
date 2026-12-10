// One video session per camera, shared by everyone who wants its pictures:
// viewers, the recorder, motion clips and previews. Cheap cameras on Wi-Fi
// struggle with two streams at once, and each new session must wait for the
// next keyframe (4 s apart on some cameras). A feed keeps the pictures since
// the last keyframe, so a newcomer gets a picture at once. Sound comes in the
// same session, for whoever listens.
import { FEED_CACHE_BYTES, FEED_LINGER_MS, FEED_SOUND_MS, PREVIEW_WAIT_MS, STALL_MS } from '../constants.ts';
import type { Camera } from '../domain/camera.ts';
import type { Clock, SourceFrame, SourceSound, VideoSource } from './ports.ts';

/** `replay` is true for the stored pictures a newcomer gets first. */
export type FeedListener = (frame: SourceFrame, replay: boolean) => void;
/** `replay` is true for the stored sound a newcomer gets first. */
export type SoundListener = (sound: SourceSound, replay: boolean) => void;

export type FeedOptions = {
  /** Cameras to keep a session open for even with nobody watching. */
  warm?: () => Camera[];
  lingerMs?: number;
  now?: Clock;
  log?: (line: string) => void;
};

type Feed = {
  camera: Camera;
  stream: { stop(): Promise<void> } | null;
  listeners: Set<FeedListener>;
  hearers: Set<SoundListener>;
  /** The last keyframe and what followed it; empty after a loss. */
  gop: SourceFrame[];
  gopBytes: number;
  /** The last few seconds of sound. */
  sounds: SourceSound[];
  /** Samples per second of the sound, 0 until some arrives. */
  rate: number;
  /** Last time a picture arrived, or the session was opened. */
  heard: number;
  /** When the last listener left. */
  idleSince: number;
};

/** A different address, path or password needs a new session. */
const sameSession = (a: Camera, b: Camera) =>
  a.host === b.host && a.user === b.user && a.password === b.password && a.capabilities.videoPath === b.capabilities.videoPath;

export function createFeeds(source: VideoSource, options: FeedOptions = {}) {
  const { warm = () => [], lingerMs = FEED_LINGER_MS, now = Date.now, log = () => {} } = options;
  const feeds = new Map<string, Feed>();

  const listening = (feed: Feed) => feed.listeners.size + feed.hearers.size > 0;

  const receive = (feed: Feed, frame: SourceFrame) => {
    feed.heard = now();
    if (frame.key && !frame.damaged) {
      feed.gop = [frame];
      feed.gopBytes = frame.data.length;
    } else if (frame.damaged || feed.gopBytes + frame.data.length > FEED_CACHE_BYTES) {
      // A newcomer would get a broken picture: better to wait for the next keyframe.
      feed.gop = [];
      feed.gopBytes = 0;
    } else if (feed.gop.length) {
      feed.gop.push(frame);
      feed.gopBytes += frame.data.length;
    }
    for (const listener of feed.listeners) listener(frame, false);
  };

  const receiveSound = (feed: Feed, sound: SourceSound) => {
    feed.rate = sound.rate;
    feed.sounds.push(sound);
    while (sound.arrived! - feed.sounds[0].arrived! > FEED_SOUND_MS) feed.sounds.shift();
    for (const hearer of feed.hearers) hearer(sound, false);
  };

  const open = (feed: Feed) => {
    feed.heard = now();
    feed.gop = [];
    feed.gopBytes = 0;
    feed.sounds = [];
    const current = () => feed.stream === stream && feeds.get(feed.camera.id) === feed;
    const stream = source.open(
      feed.camera,
      frame => current() && receive(feed, { ...frame, arrived: now() }),
      sound => current() && receiveSound(feed, { ...sound, arrived: now() }),
    );
    feed.stream = stream;
  };

  const close = (id: string) => {
    const feed = feeds.get(id);
    feeds.delete(id);
    const stream = feed?.stream;
    if (feed) feed.stream = null;
    return stream?.stop() ?? Promise.resolve();
  };

  const blank = (camera: Camera, listeners = new Set<FeedListener>(), hearers = new Set<SoundListener>()): Feed => ({
    camera,
    stream: null,
    listeners,
    hearers,
    gop: [],
    gopBytes: 0,
    sounds: [],
    rate: 0,
    heard: now(),
    idleSince: now(),
  });

  const feedFor = (camera: Camera): Feed => {
    let feed = feeds.get(camera.id);
    if (feed && !sameSession(feed.camera, camera)) {
      // Listeners move to the new session; they will see a jump to its first keyframe.
      const { listeners, hearers } = feed;
      void close(camera.id);
      feeds.set(camera.id, (feed = blank(camera, listeners, hearers)));
      open(feed);
    }
    if (!feed) {
      feeds.set(camera.id, (feed = blank(camera)));
      open(feed);
    }
    return feed;
  };

  const leave = (feed: Feed) => {
    if (!listening(feed)) feed.idleSince = now();
  };

  /** Pictures of `camera` until `stop`; with `replay`, starting from the last keyframe. */
  const watch = (camera: Camera, listener: FeedListener, replay = true): { stop(): Promise<void> } => {
    const feed = feedFor(camera);
    if (replay) for (const frame of feed.gop) listener(frame, true);
    feed.listeners.add(listener);
    return { stop: async () => void (feed.listeners.delete(listener) && leave(feed)) };
  };

  /** Sound of `camera` until `stop`; with `replay`, starting a few seconds back. */
  const hear = (camera: Camera, hearer: SoundListener, replay = false): { stop(): Promise<void> } => {
    const feed = feedFor(camera);
    if (replay) for (const sound of feed.sounds) hearer(sound, true);
    feed.hearers.add(hearer);
    return { stop: async () => void (feed.hearers.delete(hearer) && leave(feed)) };
  };

  return {
    watch,
    hear,

    /** Samples per second of the camera's sound, 0 if none has come. */
    soundRate: (cameraId: string): number => feeds.get(cameraId)?.rate ?? 0,

    /** The same feeds, seen as a plain video source. */
    source: (replay: boolean): VideoSource => ({
      open(camera, onFrame, onSound) {
        const pictures = watch(camera, frame => onFrame(frame), replay);
        const sound = onSound && hear(camera, s => onSound(s), replay);
        return { stop: () => Promise.all([pictures.stop(), sound?.stop()]).then(() => undefined) };
      },
    }),

    /** The newest keyframe: the stored one, or the next to come. */
    keyframe(camera: Camera, waitMs = PREVIEW_WAIT_MS): Promise<Uint8Array | null> {
      const feed = feedFor(camera);
      if (feed.gop.length) return Promise.resolve(feed.gop[0].data);
      return new Promise(resolve => {
        const timer = setTimeout(() => finish(null), waitMs);
        const finish = (data: Uint8Array | null) => {
          clearTimeout(timer);
          void handle.stop();
          resolve(data);
        };
        const handle = watch(camera, frame => frame.key && !frame.damaged && finish(frame.data), false);
      });
    },

    /** Called every few seconds: opens warm feeds, reopens silent ones, closes idle ones. */
    tick(): void {
      const wanted = new Map(warm().map(camera => [camera.id, camera] as const));
      for (const camera of wanted.values()) feedFor(camera);
      for (const [id, feed] of [...feeds]) {
        const needed = listening(feed) || wanted.has(id);
        if (!needed && now() - feed.idleSince >= lingerMs) {
          void close(id);
          continue;
        }
        if (!needed || now() - feed.heard < STALL_MS) continue;
        log(`video of camera ${id}: no pictures, opening again`);
        void feed.stream?.stop();
        open(feed);
      }
    },

    forget: (cameraId: string) => close(cameraId),
    close: () => Promise.all([...feeds.keys()].map(close)),
  };
}
export type Feeds = ReturnType<typeof createFeeds>;
