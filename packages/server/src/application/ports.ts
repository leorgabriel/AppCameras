// What the use cases need from the outside world.
import type { Camera } from '../domain/camera.ts';
import type { Picture } from '../domain/h264.ts';
import type { Group, User } from '../domain/access.ts';
import type { Segment } from '../domain/recording.ts';

export type Repository<T extends { id: string }> = {
  list(): T[];
  save(item: T): void;
  remove(id: string): void;
};

export type Repositories = { cameras: Repository<Camera>; users: Repository<User>; groups: Repository<Group> };
export type PasswordHasher = { hash(password: string): string; verify(password: string, hash: string): boolean };
export type Ids = { id(): string; token(): string };
export type Clock = () => number;

export type SegmentWriter = { write(chunk: Uint8Array): void; close(): void };
export type RecordingStore = {
  create(cameraId: string, start: number): SegmentWriter;
  list(): Segment[];
  /** The segment's bytes, or null when there is no such segment. */
  read(cameraId: string, start: number): AsyncIterable<Uint8Array> | null;
  remove(segment: Segment): void;
  purge(cameraId: string): void;
};
/** One picture. `time` is the camera's RTP clock (90 kHz, wraps at 2^32), when known. */
export type SourceFrame = { data: Uint8Array; key: boolean; damaged: boolean; time?: number; arrived?: number };
/** G.711 A-law samples. `time` is on the RTP clock, which counts `rate` per second. */
export type SourceSound = { data: Uint8Array; time: number; rate: number; arrived?: number };
/** A camera's video, and its sound if it has any, from opening until `stop`. A failure shows as silence. */
export type VideoSource = {
  open(camera: Camera, onFrame: (frame: SourceFrame) => void, onSound?: (sound: SourceSound) => void): { stop(): Promise<void> };
};
/** One-off questions to a camera. */
export type CameraProbe = {
  reachable(camera: Camera): Promise<boolean>;
  /** One clean keyframe, or null if none came in time. */
  keyframe(camera: Camera): Promise<Uint8Array | null>;
};
/** A running H.265 to H.264 conversion: Annex B in, one call per picture out. */
export type Converter = {
  push(data: Uint8Array): void;
  /** True when input piles up faster than it is converted. */
  behind(): boolean;
  /** No more input: the rest comes out, then `done`. */
  end(): void;
  stop(): void;
  /** Rejects when the converter could not run at all. */
  done: Promise<void>;
};
export type Transcoder = { start(onPicture: (picture: Picture) => void): Converter };
