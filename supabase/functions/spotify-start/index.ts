import { withSupabase } from "npm:@supabase/server@1";
import { corsPreflightResponse, jsonResponse } from "../_shared/http.ts";

export default {
  fetch: withSupabase({ auth: "user" }, async (request, context) => {
    if (request.method === "OPTIONS") {
      return corsPreflightResponse();
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    const userId = context.userClaims?.id;
    if (!userId) return jsonResponse({ error: "Inicia sesión primero." }, 401);

    const clientId = Deno.env.get("SPOTIFY_CLIENT_ID")?.trim();
    const redirectUri = Deno.env.get("SPOTIFY_REDIRECT_URI")?.trim();
    if (!clientId || !redirectUri) {
      console.error("Spotify Edge Function client ID or redirect URI is not configured.");
      return jsonResponse({ error: "Spotify no está configurado en el servidor." }, 500);
    }
    try {
      if (new URL(redirectUri).protocol !== "https:") {
        throw new Error("The Spotify redirect URI must use HTTPS.");
      }
    } catch (error) {
      console.error(
        "Spotify redirect URI is invalid:",
        error instanceof Error ? error.message : String(error),
      );
      return jsonResponse(
        { error: "La URL de retorno de Spotify no está configurada correctamente." },
        500,
      );
    }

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
      client_id: clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "user-read-currently-playing",
      state,
    }).toString();

    return jsonResponse({ authorizationUrl: authorizeUrl.toString() });
  }),
};
