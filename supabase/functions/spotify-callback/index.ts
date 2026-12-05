import { withSupabase } from "npm:@supabase/server@1";
import { redirectToSite } from "../_shared/http.ts";

export default {
  fetch: withSupabase({ auth: "none" }, async (request, context) => {
    const requestUrl = new URL(request.url);
    const code = requestUrl.searchParams.get("code");
    const state = requestUrl.searchParams.get("state");
    const admin = context.supabaseAdmin;
    const clientId = Deno.env.get("SPOTIFY_CLIENT_ID")?.trim();
    const clientSecret = Deno.env.get("SPOTIFY_CLIENT_SECRET")?.trim();
    const redirectUri = Deno.env.get("SPOTIFY_REDIRECT_URI")?.trim();

    if (!clientId || !clientSecret || !redirectUri) {
      console.error("Spotify Edge Function OAuth secrets are not configured.");
      return redirectToSite("error");
    }

    if (requestUrl.searchParams.has("error") || !code || !state) {
      return redirectToSite("cancelled");
    }

    const { data: oauthState, error: stateError } = await admin
      .from("spotify_oauth_states")
      .delete()
      .eq("state", state)
      .gt("expires_at", new Date().toISOString())
      .select("user_id")
      .maybeSingle();

    if (stateError || !oauthState) {
      return redirectToSite("expired");
    }

    try {
      const credentials = btoa(`${clientId}:${clientSecret}`);
      const tokenResponse = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${credentials}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
        }),
      });

      if (!tokenResponse.ok) {
        throw new Error("Spotify no aceptó el código de autorización.");
      }

      const tokenData = await tokenResponse.json();
      if (!tokenData.refresh_token) {
        throw new Error("Spotify no devolvió un refresh token.");
      }

      const userId = oauthState.user_id;
      const { error: tokenError } = await admin.from("spotify_tokens").upsert({
        user_id: userId,
        refresh_token: tokenData.refresh_token,
        updated_at: new Date().toISOString(),
      });
      if (tokenError) throw tokenError;

      const { error: profileError } = await admin.from("spotify_profiles").upsert({
        user_id: userId,
        connected: true,
        now_playing: null,
        updated_at: new Date().toISOString(),
      });
      if (profileError) throw profileError;

      return redirectToSite("connected");
    } catch (error) {
      console.error(
        "Spotify callback failed:",
        error instanceof Error ? error.message : String(error),
      );
      return redirectToSite("error");
    }
  }),
};
