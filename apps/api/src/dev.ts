import { createApp } from "./app.js";

// Local development server. In production the app is served by the hosting platform.
const port = Number(process.env.PORT ?? 4000);
createApp().listen(port, () => {
  console.log(`SourceLens API listening on http://localhost:${port}`);
});
