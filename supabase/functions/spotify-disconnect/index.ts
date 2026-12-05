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
    const { error: tokenError } = await admin.from("spotify_tokens").delete().eq("user_id", userId);
    if (tokenError) {
      return jsonResponse({ error: "No se pudo desconectar Spotify." }, 500);
    }

    const { error: profileError } = await admin.from("spotify_profiles").upsert({
      user_id: userId,
      connected: false,
      now_playing: null,
      updated_at: new Date().toISOString(),
    });
    if (profileError) {
      return jsonResponse({ error: "No se pudo actualizar el perfil de Spotify." }, 500);
    }

    return jsonResponse({ connected: false });
  }),
};
