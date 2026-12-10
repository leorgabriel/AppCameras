# Working on CamApp

Instructions for people and coding agents. Follow them for every change.

## Commands

    npm install
    npm test            # builds core, type-checks both packages, runs all tests
    npm start           # http://127.0.0.1:8080
    CAMERA_PASSWORD=... npm run diagnose -- <camera-ip>

Node 22.18 or newer. Sources run directly with Node's type stripping, so: no
enums, no constructor parameter properties, and relative imports end in `.ts`.

## Architecture

Dependencies point inwards. Never import "outwards".

| Layer | core | server | May import |
|---|---|---|---|
| domain | `src/domain` | `src/domain` | domain and constants only |
| protocols | `src/protocols` | — | domain, constants, `application/ports` |
| application | `src/application` | `src/application` | domain, constants, ports (core also: protocols) |
| adapters / infrastructure | `src/adapters` | `src/infrastructure` | application, domain |
| presentation | — | `src/presentation` | application, domain |
| bootstrap | — | `src/server.ts` | everything; wiring only |

- **Ports** are in `application/ports.ts`. A new socket, storage or hashing need
  starts there; its implementation lives outside.
- In `core`, the protocol clients are the heart of the library and depend only on
  ports, which is why `application` may use them.
- `presentation` maps HTTP to use cases. No rules there.
- `core` is also used by a mobile app through `src/index.ts`. Do not remove or
  rename an export without saying so in the change.

## Rules

- **Constants:** fixed values (ports, paths, timeouts, limits) go in the
  package's `constants.ts`, with a comment when the value was measured.
- **Authorization** is enforced in `application/home.ts`, for every use case.
  Hiding a button is not enforcement. Add a test that a member is refused.
- **Secrets:** camera and account passwords never go to logs, to API responses,
  to test fixtures with real values, or to the repository. Account passwords are
  stored only as scrypt hashes.
- **Cameras are real devices.** Protocol facts must say how they were observed.
  Do not claim a feature works because a request was accepted.
- **Measured quirks** that code depends on (do not "simplify" them away):
  PLAY without a trailing slash; wrong credentials answered with 400; one ONVIF
  connection at a time; one move in flight; overlapping RTSP handshakes stall;
  RTP heavily out of order.
- Only private network addresses may be diagnosed or added.

## Tests

`node:test`, under each package's `test/`, mirroring `src/`. Use
`packages/core/test/fake-camera.ts` instead of a real device. A change in
behaviour comes with a test; a bug fix comes with a test that fails without it.

## Style

Early returns, small functions, comments that say why. Documentation of the
project is in English; the web interface is in Brazilian Portuguese.
