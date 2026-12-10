# Contributing to CamApp

Thank you. The most useful contribution today is **telling us how your camera
behaves**.

## Report a camera

1. Run the diagnosis on a camera **you own or are allowed to manage**:

       CAMERA_PASSWORD=... npm run diagnose -- <camera-ip> --json > report.json

   Add `--move` if you want pan/tilt tried.
2. Open an issue with the brand, model, app used and `report.json`.

The report holds no password, address or media. Check it before posting anyway,
and never paste passwords, packet captures with credentials, or pictures of your
home.

## Change the code

1. Open an issue first for anything larger than a small fix.
2. Fork, branch from `main`, keep the change focused.
3. Follow [AGENTS.md](AGENTS.md). `npm test` must pass.
4. In the pull request, say what you tested, **and on which real camera**, if any.

Commits: short imperative subject (`fix: ...`, `feat: ...`, `refactor: ...`).

## What we do not accept

- Vendor keys, tokens, firmware, decompiled code or files from a vendor's app.
- Tools or features meant to reach cameras of other people, scan networks you do
  not control, or get around a password.
- Dependencies for things Node already does.

## Security problems

Do not open a public issue for a vulnerability in CamApp. Use GitHub's private
vulnerability reporting on this repository.

## Licence of contributions

By contributing you agree that your contribution is licensed under Apache-2.0,
and that you have the right to submit it.

## Behaviour

Be kind and assume good faith. Harassment is not tolerated; maintainers may
remove comments or contributors.
