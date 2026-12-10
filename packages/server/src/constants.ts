/** Fixed values of the server. */
export const DEFAULT_PORT = 8080;
export const LOOPBACK = '127.0.0.1';
export const ADMIN_USERNAME = 'admin';
export const SESSION_COOKIE = 'camapp';
export const SESSION_SECONDS = 7 * 24 * 60 * 60;
export const LOGIN_ATTEMPTS = 8;
export const LOGIN_WINDOW_MS = 60_000;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_NAME_LENGTH = 60;
export const MAX_JSON_BYTES = 64 * 1024;
export const DIAGNOSIS_SECONDS = 6;
/**
 * A viewer too far behind skips to the next keyframe instead of piling frames up.
 * About 7 s of the busiest camera (2.3 Mbit/s, keyframes of 500 KB, measured).
 */
export const MAX_VIDEO_BACKLOG = 2_000_000;
/**
 * One session per camera is shared by viewers, recorder, motion clips and previews.
 * It stays open this long after the last one leaves, so coming back is instant.
 */
export const FEED_LINGER_MS = 5 * 60_000;
/** Pictures since the last keyframe, kept for newcomers (a 4 s GOP is ~1.2 MB measured). */
export const FEED_CACHE_BYTES = 6_000_000;
/** Sound kept for newcomers, so motion clips have sound from before the motion too. */
export const FEED_SOUND_MS = 6_000;
/** G.711 as both cameras send it (`a=rtpmap:8 PCMA/8000`, measured). */
export const DEFAULT_SOUND_RATE = 8_000;
/** One picture at 12 fps on the RTP 90 kHz clock (both cameras measured at 12 fps). */
export const RTP_FRAME_GUESS = 7_500;
/** Times of pictures waiting in a converter: far more than it ever holds. */
export const MAX_PENDING_TIMES = 120;
export const MAX_AUDIO_BACKLOG = 64_000;
/** A recording is cut into files this long, at the next keyframe. */
export const SEGMENT_MS = 60_000;
/** A recording session silent for this long is opened again. */
export const STALL_MS = 20_000;
export const RECORDER_TICK_MS = 5_000;
export const DEFAULT_RECORD_GB = 20;
export const DEFAULT_RECORD_DAYS = 7;
export const PREVIEW_FRESH_MS = 2 * 60_000;
/** Keyframes come every few seconds (4 s measured on the substream). */
export const PREVIEW_WAIT_MS = 15_000;
export const REACH_MS = 4_000;
/** Converting for browsers without H.265. */
export const FFMPEG = 'ffmpeg';
export const MAX_CONVERSIONS = 3;
export const CONVERSION_BACKLOG = 2_000_000;
export const CERTIFICATE_DAYS = 397;
/** Interfaces a camera search skips: Docker, bridges between containers and VPNs. */
export const VIRTUAL_INTERFACES = /^(docker|br-|veth|virbr|vmnet|vboxnet|utun|tun|tap|wg|tailscale|zt)/;
// Motion clips: how long to linger after movement, the hard cap per clip,
// and how many events / how old to keep per camera.
export const MOTION_LINGER_MS = 4_000;
export const MOTION_MAX_MS = 30_000;
export const MOTION_MAX_EVENTS = 300;
export const MOTION_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** A clip's clock jumping further than this means a new camera session, not a pause. */
export const MOTION_CLOCK_JUMP_MS = 5_000;
/** Ticks of the RTP video clock per millisecond. */
export const RTP_MS = 90;
