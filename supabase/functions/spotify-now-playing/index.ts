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

    const admin = context.supabaseAdmin;
    const { data: storedToken, error: storedTokenError } = await admin
      .from("spotify_tokens")
      .select("refresh_token")
      .eq("user_id", userId)
      .maybeSingle();

    if (storedTokenError) {
      return jsonResponse({ error: "No se pudo leer la conexión con Spotify." }, 500);
    }
    if (!storedToken) {
      return jsonResponse({ connected: false, track: null });
    }

    const clientId = Deno.env.get("SPOTIFY_CLIENT_ID")?.trim();
    const clientSecret = Deno.env.get("SPOTIFY_CLIENT_SECRET")?.trim();
    if (!clientId || !clientSecret) {
      console.error("Spotify Edge Function client credentials are not configured.");
      return jsonResponse({ error: "Spotify no está configurado en el servidor." }, 500);
    }

    const credentials = btoa(`${clientId}:${clientSecret}`);
    const refreshResponse = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: storedToken.refresh_token,
      }),
    });

    if (!refreshResponse.ok) {
      return jsonResponse({ error: "Vuelve a conectar tu cuenta de Spotify." }, 412);
    }

    const refreshedTokens = await refreshResponse.json();
    if (refreshedTokens.refresh_token) {
      const { error } = await admin.from("spotify_tokens").update({
        refresh_token: refreshedTokens.refresh_token,
        updated_at: new Date().toISOString(),
      }).eq("user_id", userId);
      if (error) return jsonResponse({ error: "No se pudo actualizar el token de Spotify." }, 500);
    }

    const playbackResponse = await fetch(
      "https://api.spotify.com/v1/me/player/currently-playing",
      { headers: { Authorization: `Bearer ${refreshedTokens.access_token}` } },
    );

    let track = null;
    if (playbackResponse.status !== 204) {
      if (!playbackResponse.ok) {
        return jsonResponse({ error: "No se pudo consultar Spotify." }, 502);
      }

      const playback = await playbackResponse.json();
      if (playback.item) {
        track = {
          name: playback.item.name,
          artists: playback.item.artists.map((artist: { name: string }) => artist.name).join(", "),
          url: playback.item.external_urls?.spotify || "",
          isPlaying: Boolean(playback.is_playing),
          updatedAt: new Date().toISOString(),
        };
      }
    }

    const { error: profileError } = await admin.from("spotify_profiles").upsert({
      user_id: userId,
      connected: true,
      now_playing: track,
      updated_at: new Date().toISOString(),
    });
    if (profileError) {
      return jsonResponse({ error: "No se pudo actualizar la música del perfil." }, 500);
    }

    return jsonResponse({ connected: true, track });
  }),
};
