export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function redirectToSite(status: string): Response {
  const destination = new URL(Deno.env.get("SITE_URL")!);
  destination.searchParams.set("spotify", status);
  return Response.redirect(destination.toString(), 302);
}
