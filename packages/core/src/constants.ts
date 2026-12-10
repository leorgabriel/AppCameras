/** Fixed values of the protocols and of the camera behaviour that was measured. */

export const RTSP_PORT = 554;
export const TELNET_PORT = 23;
/** Where ONVIF has been seen to listen, in the order tried. */
export const ONVIF_PORTS = [5000, 80, 8000, 8899];
export const DEFAULT_USER = 'admin';

/** Stream paths of the camera family tested. */
export const MAIN_STREAM = '/onvif1';
export const SUB_STREAM = '/onvif2';
/** The audio track exists only on the main stream. */
export const AUDIO_STREAM = MAIN_STREAM;
export const AUDIO_SAMPLE_RATE = 16000;
export const TALK_RATES = [8000, 16000];

export const RTSP_TIMEOUT_MS = 20000;
export const RTSP_KEEPALIVE_MS = 25000;
export const TEARDOWN_WAIT_MS = 800;
export const VIDEO_REORDER_MS = 200;
export const AUDIO_REORDER_MS = 150;

export const ONVIF_TIMEOUT_MS = 6000;
export const ONVIF_PROFILE_TIMEOUT_MS = 20000;

/** Network search: how long one address may take to connect, then to answer. */
export const DISCOVERY_CONNECT_MS = 1500;
export const DISCOVERY_REPLY_MS = 3000;
/** Addresses tried at once. */
export const DISCOVERY_PARALLEL = 32;

/** Bytes of 16-bit PCM in one talk packet. */
export const INTERCOM_FRAME = 320;
export const INTERCOM_TIMEOUT_MS = 15000;
/** The talk channel closes after this much silence. */
export const INTERCOM_IDLE_MS = 1500;
/** Microphone audio waiting to be sent, at most. */
export const TALK_BUFFER_SECONDS = 4;

/** Travel in motor steps; differs per model. These are from the first one measured. */
export const PAN_STEPS = 62;
export const TILT_STEPS = 27;
/** A reset overshoots a lot: the motor ignores some accepted commands. */
export const RESET_INTO_BOTTOM = 40;
export const RESET_INTO_LEFT = 90;
export const RESET_PERIOD_MS = 900;
export const MAX_STEPS_PER_TOUCH = 20;
/** ONVIF ContinuousMove speed (0..1). Lower is gentler; cheap cameras move fast at 1. */
export const PTZ_SPEED = 0.15;
export const MOVE_RETRY_MS = 500;
