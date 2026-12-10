# bands — server version

The full version, with sign-ups, uploads and view counts. GitHub Pages can't run it; it needs a Node 22.13+ host such as Render, Railway or Fly.io.

```bash
cd server
npm start   # http://localhost:3000
npm test
```

To deploy on Render, move `render.yaml` to the repo root (it already points at `server/`), then use New + → Blueprint.
