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
      const email = normalize(body.email), fullName = cleanName(body.full_name), password = String(body.password || "");
      if (!emailOk(email)) return reply({ error: "Vui lòng nhập địa chỉ email hợp lệ." }, 400);
      if (fullName.length < 2 || fullName.length > 80) return reply({ error: "Tên nhân viên cần từ 2 đến 80 ký tự." }, 400);
      if (password.length < 8) return reply({ error: "Mật khẩu cần ít nhất 8 ký tự." }, 400);
      const { data: exists } = await admin.from("employee_profiles").select("user_id").eq("username", email).in("status", ["active","locked"]).maybeSingle();
      if (exists) return reply({ error: "Email này đang được sử dụng." }, 409);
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
      const email = normalize(body.email), fullName = cleanName(body.full_name), password = String(body.password || "");
      const { data: old, error } = await admin.from("employee_profiles").select("user_id,username,status").eq("user_id", userId).maybeSingle();
      if (error || !old || !["locked", "reused"].includes(old.status)) return reply({ error: "Chỉ có thể dùng lại email của hồ sơ nhân viên đã khóa hoặc đã tái sử dụng." }, 409);
      const { data: oldRole } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
      if (oldRole?.role !== "employee") return reply({ error: "Chỉ có thể tái sử dụng tài khoản nhân viên." }, 403);
      if (!emailOk(email) || fullName.length < 2 || fullName.length > 80 || password.length < 8)
        return reply({ error: "Kiểm tra email, tên nhân viên và mật khẩu (ít nhất 8 ký tự)." }, 400);

      // If the requested email belongs to a retired employee, move that old Auth
      // identity to a private archival address. Its user_id and all history remain intact.
      const { data: emailOwner, error: ownerError } = await admin.from("employee_profiles")
        .select("user_id,status").eq("username", email).maybeSingle();
      if (ownerError) throw ownerError;
      let archivedUserId: string | null = null;
      let archivedEmail: string | null = null;
      let archiveAddress: string | null = null;
      if (emailOwner) {
        if (!["locked", "reused"].includes(emailOwner.status)) {
          return reply({ error: "Email này đang thuộc tài khoản còn hoạt động. Hãy dùng email khác." }, 409);
        }
        const { data: oldAuth, error: authReadError } = await admin.auth.admin.getUserById(emailOwner.user_id);
        if (authReadError || !oldAuth.user?.email || !oldAuth.user.banned_until || new Date(oldAuth.user.banned_until).getTime() <= Date.now()) {
          return reply({ error: "Email này thuộc tài khoản chưa được khóa hoàn toàn. Không thể dùng lại." }, 409);
        }
        archivedUserId = emailOwner.user_id;
        archivedEmail = oldAuth.user.email;
        const projectRef = new URL(url).hostname.split(".")[0];
        archiveAddress = `archived.${emailOwner.user_id.replace(/-/g, "")}@${projectRef}.supabase.co`;
        const { error: moveError } = await admin.auth.admin.updateUserById(emailOwner.user_id, {
          email: archiveAddress, email_confirm: true,
        });
        if (moveError) throw moveError;
      } else {
        // Auth may contain an identity without an employee profile. Never take over that email.
        const { data: users, error: usersError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        if (usersError) throw usersError;
        if ((users.users || []).some((u: { email?: string }) => normalize(u.email) === email)) {
          return reply({ error: "Email này đã được đăng ký trong hệ thống. Vui lòng dùng email khác." }, 409);
        }
      }

      const wasLocked = old.status === "locked";
      if (wasLocked) {
        const { error: retireError } = await admin.from("employee_profiles").update({ status: "reused" }).eq("user_id", userId);
        if (retireError) {
          if (archivedUserId && archivedEmail) await admin.auth.admin.updateUserById(archivedUserId, { email: archivedEmail, email_confirm: true });
          throw retireError;
        }
      }
      try {
        const employee = await createIdentity(email, fullName, password);
        return reply({ employee }, 201);
      } catch (e) {
        if (wasLocked) await admin.from("employee_profiles").update({ status: "locked" }).eq("user_id", userId);
        if (archivedUserId && archivedEmail) {
          await admin.auth.admin.updateUserById(archivedUserId, { email: archivedEmail, email_confirm: true });
        }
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
