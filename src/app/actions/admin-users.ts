"use server";

import { revalidatePath } from "next/cache";
import { db, dbForImports } from "@/lib/db";
import { requireAdmin, requireSuperAdmin, userScope } from "@/lib/auth";
import { parseCsv } from "@/lib/csv";
import { importUsers, type ImportReport } from "@/lib/importers";
import { startingPassword } from "@/lib/passwords";
import { unlockAccount } from "@/lib/sign-in-guard";
import { maskPhone } from "@/lib/log";
import { securityEvent } from "@/lib/security";

// Admin actions on quiz-takers. Each one re-checks that the user belongs to the admin.

async function ownedUser(userId: string) {
  const admin = await requireAdmin();
  const user = await db.user.findFirst({ where: { id: userId, ...userScope(admin) } });
  if (!user) {
    await securityEvent({ type: "ACCESS_DENIED", success: false, portal: "admin", account: `user:${userId}`, detail: `${admin.username} tried to change a user outside their list` });
    throw new Error("User not found.");
  }
  return { user, admin };
}

// Admins never see a password the user chose. A reset gives the user a new random starting
// password, shown to the admin once; it expires after a few days, and the user must choose
// their own at their next sign-in.
export async function resetPassword(userId: string): Promise<string> {
  const { user, admin } = await ownedUser(userId);
  const start = await startingPassword();
  await db.user.update({ where: { id: user.id }, data: { ...start.data, sessionVersion: { increment: 1 } } });
  await unlockAccount("user", user.id);
  await securityEvent({ type: "PASSWORD_RESET", success: true, portal: "admin", account: `user:${user.id}`, label: `${user.name} (${maskPhone(user.phone)})`, detail: `New starting password issued by ${admin.username}` });
  revalidatePath("/admin/users");
  return start.plain;
}

/** Clears every wrong-password lock on the account, without changing the password. */
export async function unlockUser(userId: string) {
  const { user, admin } = await ownedUser(userId);
  await unlockAccount("user", user.id);
  await securityEvent({ type: "ACCOUNT_STATUS", success: true, portal: "admin", account: `user:${user.id}`, label: `${user.name} (${maskPhone(user.phone)})`, detail: `Unlocked by ${admin.username}` });
  revalidatePath("/admin/users");
}

export async function setUserActive(userId: string, active: boolean) {
  const { user, admin } = await ownedUser(userId);
  await db.user.update({ where: { id: user.id }, data: { active, sessionVersion: { increment: 1 } } });
  await securityEvent({ type: "ACCOUNT_STATUS", success: true, portal: "admin", account: `user:${user.id}`, label: `${user.name} (${maskPhone(user.phone)})`, detail: `${active ? "Activated" : "Deactivated"} by ${admin.username}` });
  revalidatePath("/admin/users");
}

export async function uploadUsers(_: ImportReport | { error: string } | undefined, form: FormData): Promise<ImportReport | { error: string }> {
  const me = await requireSuperAdmin();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file." };
  if (file.size > 5 * 1024 * 1024) return { error: "The file is larger than 5 MB. Split it into smaller files." };
  const rows = parseCsv(await file.text());
  if (!rows.length) return { error: "The file has no rows." };
  const missing = ["district", "block", "role_type", "phone", "name"].filter((c) => !(c in rows[0]));
  if (missing.length) return { error: `Missing column(s): ${missing.join(", ")}.` };
  const report = await importUsers(dbForImports, rows);
  await securityEvent({ type: "USERS_UPLOADED", success: true, portal: "admin", account: `admin:${me.id}`, label: me.username, detail: `${file.name}: ${report.created} created, ${report.updated} updated, ${report.errors.length} errors` });
  revalidatePath("/admin/users");
  return report;
}
