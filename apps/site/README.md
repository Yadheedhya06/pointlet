# Pointlet site

This folder contains the static Pointlet landing page. It uses HTML, CSS and JavaScript modules with a locally vendored Three.js scene. There is no build step.

From the repository root, run:

```sh
python3 -m http.server -d apps/site 4173
```

Open http://localhost:4173. The page makes no external requests at runtime. Its GitHub links navigate externally only when followed.

The fonts are Funnel Display, Funnel Sans and Fragment Mono. Three.js is pinned to 0.188.0 and uses the RoomEnvironment addon. All assets are self-hosted; sources and licences are recorded in [NOTICES.md](NOTICES.md).

Orbit and its interface, people, metrics and code examples are synthetic demonstration content. The page does not capture the screen, call a coding agent or deploy code.

`.private/` contains local reports, verification scripts and screenshots. Exclude it from deployment.
