# ShatRanj web client

See [local setup](../README.md#try-it-locally) and the [development guide](../docs/development.md) for browser tests and API configuration.

Run `npm run dev` in this directory with the API running on port 4000. Use `VITE_SERVER_URL` for a different API origin. Vite exposes that value to the browser. Keep private keys in the server environment.

`npm run typecheck` runs TypeScript checks. `npm run build` writes the production app to `dist/`. Deploy the worker assets with the app and configure the host to serve `index.html` for client-side routes.
