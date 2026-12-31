// Supabase Edge Function: employee-admin
// Deploy with: supabase functions deploy employee-admin
// Required secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const normalize = (v: unknown) => String(v ?? "").trim().toLowerCase();
const cleanName = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
const usernameOk = (v: string) => /^[a-z0-9][a-z0-9._-]{2,39}$/.test(v);

async function managerFromRequest(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("UNAUTHORIZED");
  const client = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user) throw new Error("UNAUTHORIZED");
  const { data: role } = await admin.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
  if (role?.role !== "manager") throw new Error("MANAGER_ONLY");
  return user;
}
function authEmail(userId: string) {
  const projectRef = new URL(url).hostname.split(".")[0];
  return `staff.${userId.replace(/-/g, "")}@${projectRef}.supabase.co`;
}
async function createIdentity(username: string, fullName: string, password: string) {
  const userId = crypto.randomUUID();
  const email = authEmail(userId);
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name: fullName, employee_username: username },
  });
  if (error || !data.user) throw new Error(error?.message || "CREATE_AUTH_USER_FAILED");
  const { error: profileError } = await admin.from("employee_profiles").insert({
    user_id: data.user.id, username, full_name: fullName, status: "active",
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(data.user.id);
    throw new Error(profileError.message);
  }
  return { user_id: data.user.id, username, full_name: fullName, status: "active" };
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const body = await req.json();
    const action = String(body?.action || "");
    if (action === "login") {
      const username = normalize(body.username);
      const password = String(body.password || "");
      if (!username || !password) return reply({ error: "Vui lòng nhập tên đăng nhập và mật khẩu." }, 400);
      // A username may have historical profiles with status "reused".
      // Only the current active identity is eligible to sign in.
      const { data: profile, error: profileError } = await admin.from("employee_profiles")
        .select("user_id,status").eq("username", username).eq("status", "active").maybeSingle();
      if (profileError || !profile) return reply({ error: "Tên đăng nhập hoặc mật khẩu không đúng, hoặc tài khoản đã bị khóa." }, 401);
      const { data: authUser, error: getError } = await admin.auth.admin.getUserById(profile.user_id);
      if (getError || !authUser.user?.email) return reply({ error: "Tài khoản không thể đăng nhập." }, 401);
      const client = createClient(url, anonKey, { auth: { persistSession: false } });
      const { data, error } = await client.auth.signInWithPassword({ email: authUser.user.email, password });
      if (error || !data.session) return reply({ error: "Tên đăng nhập hoặc mật khẩu không đúng." }, 401);
      return reply({ session: data.session });
    }
    const actor = await managerFromRequest(req);
    if (action === "list") {
      const { data, error } = await admin.from("employee_profiles")
        .select("user_id,username,full_name,status,created_at").order("created_at", { ascending: false });
      if (error) throw error;
      const ids = (data || []).map((x: { user_id: string }) => x.user_id);
      if (!ids.length) return reply({ employees: [] });
      const { data: roles, error: roleError } = await admin.from("user_roles").select("user_id,role").in("user_id", ids);
      if (roleError) throw roleError;
      const employeeIds = new Set((roles || []).filter((x: { role: string }) => x.role === "employee").map((x: { user_id: string }) => x.user_id));
      return reply({ employees: (data || []).filter((x: { user_id: string }) => employeeIds.has(x.user_id)) });
    }
    if (action === "create") {
      const username = normalize(body.username), fullName = cleanName(body.full_name), password = String(body.password || "");
      if (!usernameOk(username)) return reply({ error: "Tên đăng nhập cần 3–40 ký tự: chữ thường, số, dấu chấm, gạch ngang hoặc gạch dưới." }, 400);
      if (fullName.length < 2 || fullName.length > 80) return reply({ error: "Tên nhân viên cần từ 2 đến 80 ký tự." }, 400);
      if (password.length < 8) return reply({ error: "Mật khẩu cần ít nhất 8 ký tự." }, 400);
      const { data: exists } = await admin.from("employee_profiles").select("user_id").eq("username", username).in("status", ["active","locked"]).maybeSingle();
      if (exists) return reply({ error: "Tên đăng nhập đang được sử dụng. Hãy khóa tài khoản cũ trước khi tái sử dụng." }, 409);
      return reply({ employee: await createIdentity(username, fullName, password) }, 201);
    }
    if (action === "lock") {
      const userId = String(body.user_id || "");
      if (!userId || userId === actor.id) return reply({ error: "Không thể khóa tài khoản đang đăng nhập." }, 400);
      const { data: profile, error } = await admin.from("employee_profiles").select("user_id,status").eq("user_id", userId).maybeSingle();
      if (error || !profile) return reply({ error: "Không tìm thấy nhân viên." }, 404);
      if (!["active", "locked"].includes(profile.status)) return reply({ error: "Tài khoản không thể khóa ở trạng thái hiện tại." }, 409);
      const { data: targetRole } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
      if (targetRole?.role !== "employee") return reply({ error: "Chỉ có thể khóa tài khoản nhân viên." }, 403);
      // Lock the profile first so login and existing sessions are denied by the app's RLS gate.
      // The action is idempotent: if Auth banning fails, it can be retried for a locked profile.
      const { error: updateError } = await admin.from("employee_profiles").update({ status: "locked" }).eq("user_id", userId);
      if (updateError) throw updateError;
      const { error: banError } = await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
      if (banError) throw banError;
      return reply({ success: true });
    }
    if (action === "reuse") {
      const userId = String(body.user_id || "");
      const username = normalize(body.username), fullName = cleanName(body.full_name), password = String(body.password || "");
      const { data: old, error } = await admin.from("employee_profiles").select("user_id,username,status").eq("user_id", userId).maybeSingle();
      if (error || !old || old.status !== "locked") return reply({ error: "Chỉ có thể tái sử dụng tên đăng nhập của nhân viên đã khóa." }, 409);
      const { data: oldRole } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
      if (oldRole?.role !== "employee") return reply({ error: "Chỉ có thể tái sử dụng tài khoản nhân viên." }, 403);
      if (username !== normalize(old.username)) return reply({ error: "Tên đăng nhập không khớp tài khoản cũ." }, 400);
      if (!usernameOk(username) || fullName.length < 2 || fullName.length > 80 || password.length < 8)
        return reply({ error: "Kiểm tra lại tên nhân viên và mật khẩu (ít nhất 8 ký tự)." }, 400);
      const { error: retireError } = await admin.from("employee_profiles").update({ status: "reused" }).eq("user_id", userId);
      if (retireError) throw retireError;
      try {
        const employee = await createIdentity(username, fullName, password);
        return reply({ employee }, 201);
      } catch (e) {
        await admin.from("employee_profiles").update({ status: "locked" }).eq("user_id", userId);
        throw e;
      }
    }
    return reply({ error: "UNKNOWN_ACTION" }, 400);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const status = message === "UNAUTHORIZED" ? 401 : message === "MANAGER_ONLY" ? 403 : 400;
    return reply({ error: message }, status);
  }
});
