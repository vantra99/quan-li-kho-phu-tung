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
const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254;

async function userFromRequest(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("UNAUTHORIZED");
  const client = createClient(url, anonKey, { global: { headers: { Authorization: \`Bearer \${token}\` } }, auth: { persistSession: false } });
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user) throw new Error("UNAUTHORIZED");
  return user;
}
async function managerFromRequest(req: Request) {
  const user = await userFromRequest(req);
  const { data: role } = await admin.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
  if (role?.role !== "manager") throw new Error("MANAGER_ONLY");
  return user;
}
function authEmail(userId: string) {
  const projectRef = new URL(url).hostname.split(".")[0];
  return `staff.${userId.replace(/-/g, "")}@${projectRef}.supabase.co`;
}
async function createIdentity(email: string, fullName: string, password: string) {
  const normalizedEmail = normalize(email);
  const { data, error } = await admin.auth.admin.createUser({
    email: normalizedEmail, password, email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) throw new Error(error?.message || "CREATE_AUTH_USER_FAILED");
  const { error: profileError } = await admin.from("employee_profiles").insert({
    user_id: data.user.id, username: normalizedEmail, full_name: fullName, status: "active",
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(data.user.id);
    throw new Error(profileError.message);
  }
  return { user_id: data.user.id, username: normalizedEmail, full_name: fullName, status: "active" };
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const body = await req.json();
    const action = String(body?.action || "");
    if (action === "login") {
      const email = normalize(body.email);
      const password = String(body.password || "");
      if (!email || !password) return reply({ error: "Vui lòng nhập email và mật khẩu." }, 400);
      const client = createClient(url, anonKey, { auth: { persistSession: false } });
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error || !data.user || !data.session) return reply({ error: "Email hoặc mật khẩu không đúng, hoặc tài khoản đã bị khóa." }, 401);
      const { data: profile, error: profileError } = await admin.from("employee_profiles")
        .select("status").eq("user_id", data.user.id).maybeSingle();
      if (profileError || !profile || profile.status !== "active") {
        await client.auth.signOut();
        return reply({ error: "Email hoặc mật khẩu không đúng, hoặc tài khoản đã bị khóa." }, 401);
      }
      return reply({ session: data.session });
    }
    if (action === "session-check") {
      const user = await userFromRequest(req);
      const { data: profile, error } = await admin.from("employee_profiles").select("status").eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      return reply({ active: profile?.status === "active" });
    }
    const actor = await managerFromRequest(req);
    if (action === "list") {
      const requestedStatus = String(body.status || "active");
      if (!["active", "locked", "all"].includes(requestedStatus)) return reply({ error: "Bộ lọc không hợp lệ." }, 400);
      const [activeCountResult, lockedCountResult] = await Promise.all([
        admin.from("employee_profiles").select("user_id", { count: "exact", head: true }).eq("status", "active"),
        admin.from("employee_profiles").select("user_id", { count: "exact", head: true }).in("status", ["locked", "reused"]),
      ]);
      if (activeCountResult.error) throw activeCountResult.error;
      if (lockedCountResult.error) throw lockedCountResult.error;
      let query = admin.from("employee_profiles").select("user_id,username,full_name,status,created_at").order("created_at", { ascending: false });
      if (requestedStatus === "active") query = query.eq("status", "active");
      else if (requestedStatus === "locked") query = query.in("status", ["locked", "reused"]);
      else query = query.in("status", ["active", "locked", "reused"]);
      const { data, error } = await query;
      if (error) throw error;
      const ids = (data || []).map((x: { user_id: string }) => x.user_id);
      if (!ids.length) return reply({ employees: [], active_count: activeCountResult.count || 0, locked_count: lockedCountResult.count || 0 });
      const { data: roles, error: roleError } = await admin.from("user_roles").select("user_id,role").in("user_id", ids);
      if (roleError) throw roleError;
      const employeeIds = new Set((roles || []).filter((x: { role: string }) => x.role === "employee").map((x: { user_id: string }) => x.user_id));
      return reply({
        employees: (data || []).filter((x: { user_id: string }) => employeeIds.has(x.user_id)),
        active_count: activeCountResult.count || 0,
        locked_count: lockedCountResult.count || 0,
      });
    }
    if (action === "create") {
      const email = normalize(body.email), fullName = cleanName(body.full_name), password = String(body.password || "");
      if (!emailOk(email)) return reply({ error: "Vui lòng nhập địa chỉ email hợp lệ." }, 400);
      if (fullName.length < 2 || fullName.length > 80) return reply({ error: "Tên nhân viên cần từ 2 đến 80 ký tự." }, 400);
      if (password.length < 8) return reply({ error: "Mật khẩu cần ít nhất 8 ký tự." }, 400);
      // Email đã từng gắn với bất kỳ hồ sơ nhân viên nào đều không được cấp lại,
      // kể cả hồ sơ đã khóa hoặc hồ sơ cũ được đánh dấu reused từ phiên bản trước.
      const { data: existingProfiles, error: profileLookupError } = await admin
        .from("employee_profiles").select("user_id").eq("username", email).limit(1);
      if (profileLookupError) throw profileLookupError;
      if (existingProfiles?.length) {
        return reply({ error: "Email này đã được sử dụng trước đây. Vui lòng nhập một email khác." }, 409);
      }
      return reply({ employee: await createIdentity(email, fullName, password) }, 201);
    }
    if (action === "lock") {
      const userId = String(body.user_id || "");
      if (!userId || userId === actor.id) return reply({ error: "Không thể khóa tài khoản đang đăng nhập." }, 400);
      const { data: profile, error } = await admin.from("employee_profiles").select("user_id,status").eq("user_id", userId).maybeSingle();
      if (error || !profile) return reply({ error: "Không tìm thấy nhân viên." }, 404);
      if (!["active", "locked"].includes(profile.status)) return reply({ error: "Tài khoản không thể khóa ở trạng thái hiện tại." }, 409);
      const { data: targetRole } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
      if (targetRole?.role !== "employee") return reply({ error: "Chỉ có thể khóa tài khoản nhân viên." }, 403);
      // The database trigger deletes every Auth session. The RLS session_id gate
      // immediately blocks already-issued JWTs on every device.
      const { error: updateError } = await admin.from("employee_profiles").update({ status: "locked" }).eq("user_id", userId);
      if (updateError) throw updateError;
      const { error: banError } = await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
      if (banError) throw banError;
      return reply({ success: true });
    }
    if (action === "unlock") {
      const userId = String(body.user_id || "");
      if (!userId || userId === actor.id) return reply({ error: "Không thể mở khóa tài khoản đang đăng nhập." }, 400);
      const { data: profile, error } = await admin.from("employee_profiles").select("user_id,status").eq("user_id", userId).maybeSingle();
      if (error || !profile) return reply({ error: "Không tìm thấy nhân viên." }, 404);
      if (profile.status !== "locked") return reply({ error: "Chỉ có thể mở khóa tài khoản đang ở trạng thái đã khóa." }, 409);
      const { data: targetRole } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
      if (targetRole?.role !== "employee") return reply({ error: "Chỉ có thể mở khóa tài khoản nhân viên." }, 403);
      const { error: unbanError } = await admin.auth.admin.updateUserById(userId, { ban_duration: "none" });
      if (unbanError) throw unbanError;
      const { error: updateError } = await admin.from("employee_profiles").update({ status: "active" }).eq("user_id", userId);
      if (updateError) {
        await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
        throw updateError;
      }
      return reply({ success: true });
    }
    return reply({ error: "UNKNOWN_ACTION" }, 400);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const status = message === "UNAUTHORIZED" ? 401 : message === "MANAGER_ONLY" ? 403 : 400;
    return reply({ error: message }, status);
  }
});
