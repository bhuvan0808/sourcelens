import express from "express";
import { mountApp } from "./create-app.js";

// The only Vercel entry (DECISIONS 2.3): Vercel's Express preset needs this file to import express
// and default-export the app. No other app.*, index.* or server.* file may exist in apps/api or src/.
const app = express();
mountApp(app);

export default app;
