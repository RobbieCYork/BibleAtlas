// Runs before `npm run cap:sync`. A web bundle built without the Supabase settings builds cleanly and
// then opens to a blank screen on the phone, so refuse to package one. Prints names only, never values.
import { loadEnv } from "vite";

const env = loadEnv("production", process.cwd(), "VITE_");
const missing = ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"].filter((k) => !env[k]);
if (missing.length) {
  console.error(`cap:sync stopped: ${missing.join(" and ")} not set. Put them in .env.local before packaging the app.`);
  process.exit(1);
}
