export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function corsPreflightResponse(): Response {
  return new Response("ok", { headers: corsHeaders });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function redirectToSite(status: string): Response {
  const siteUrl = Deno.env.get("SITE_URL")?.trim();
  if (!siteUrl) {
    console.error("Missing required Edge Function secret: SITE_URL.");
    return new Response("Server configuration error.", { status: 500 });
  }

  let destination: URL;
  try {
    destination = new URL(siteUrl);
  } catch {
    console.error("The SITE_URL Edge Function secret must be an absolute URL.");
    return new Response("Server configuration error.", { status: 500 });
  }
  if (destination.protocol !== "https:" && destination.hostname !== "localhost") {
    console.error("The SITE_URL Edge Function secret must use HTTPS.");
    return new Response("Server configuration error.", { status: 500 });
  }

  destination.searchParams.set("spotify", status);
  return Response.redirect(destination.toString(), 302);
}
