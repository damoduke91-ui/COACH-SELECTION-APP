import { APP_ENV, supabaseAdmin as db } from "../../../../lib/supabaseAdmin";

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function handle(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "Sign in as an admin." }, 401);
  if (APP_ENV !== "production" || process.env.VERCEL_ENV === "preview")
    return reply({ error: "Use the live site to issue codes." }, 403);
  try {
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) return reply({ error: "Sign in again." }, 401);
    const admin = await db.from("profiles").select("id").eq("id", data.user.id)
      .eq("environment", APP_ENV).eq("role", "admin").maybeSingle();
    if (admin.error || !admin.data) return reply({ error: "Admin access required." }, 403);
    const coaches = db.from("profiles").select("id,coach_name,team_name,coach_id")
      .eq("environment", APP_ENV).eq("role", "coach").not("coach_id", "is", null);
    if (request.method === "GET") {
      const list = await coaches.order("coach_name");
      if (list.error) throw list.error;
      return reply({ coaches: list.data });
    }
    const body = await request.json().catch(() => null);
    if (typeof body?.id !== "string" || body.id === data.user.id)
      return reply({ error: "Choose a coach." }, 400);
    const target = await coaches.eq("id", body.id).maybeSingle();
    if (target.error || !target.data) return reply({ error: "Coach unavailable." }, 404);
    // Auth accounts are shared across environments. Never issue a code for an admin.
    const roles = await db.from("profiles").select("role").eq("id", target.data.id);
    if (roles.error || !roles.data.length || roles.data.some(row => row.role !== "coach"))
      return reply({ error: "Only coach accounts can be reset." }, 403);
    const account = await db.auth.admin.getUserById(target.data.id);
    const email = account.data.user?.email;
    if (account.error || !email || !account.data.user?.email_confirmed_at)
      return reply({ error: "This coach needs a confirmed email." }, 409);
    const generated = await db.auth.admin.generateLink({ type: "recovery", email });
    if (generated.error || generated.data.user?.id !== target.data.id || !generated.data.properties?.email_otp)
      return reply({ error: "Could not issue a code. Wait a minute and try again." }, 503);
    return reply({ code: generated.data.properties.email_otp });
  } catch { return reply({ error: "Could not reach the account service. Try again." }, 503); }
}

export { handle as GET, handle as POST };
