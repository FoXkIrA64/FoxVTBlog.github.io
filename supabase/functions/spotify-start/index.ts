import { withSupabase } from "npm:@supabase/server@1";
import { jsonResponse } from "../_shared/http.ts";

export default {
  fetch: withSupabase({ auth: "user" }, async (request, context) => {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    const userId = context.userClaims?.id;
    if (!userId) return jsonResponse({ error: "Inicia sesión primero." }, 401);

    const stateBytes = crypto.getRandomValues(new Uint8Array(32));
    const state = Array.from(stateBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const admin = context.supabaseAdmin;
    const { error: cleanupError } = await admin
      .from("spotify_oauth_states")
      .delete()
      .lt("expires_at", new Date().toISOString());
    if (cleanupError) {
      return jsonResponse({ error: "No se pudo preparar la conexión con Spotify." }, 500);
    }

    const { error: stateError } = await admin.from("spotify_oauth_states").insert({
      state,
      user_id: userId,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    if (stateError) {
      return jsonResponse({ error: "No se pudo preparar la conexión con Spotify." }, 500);
    }

    const authorizeUrl = new URL("https://accounts.spotify.com/authorize");
    authorizeUrl.search = new URLSearchParams({
      client_id: Deno.env.get("20daf34ee6fa4d779de8aaec34293e97")!,
      response_type: "code",
      redirect_uri: Deno.env.get("SPOTIFY_REDIRECT_URI")!,
      scope: "user-read-currently-playing",
      state,
    }).toString();

    return jsonResponse({ authorizationUrl: authorizeUrl.toString() });
  }),
};
