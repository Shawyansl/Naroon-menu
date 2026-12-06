import { randomUUID } from "node:crypto";
import type { CreateStaffUserRequest, StaffUser, UpdateStaffUserRequest } from "../lib/contracts";
import { hashPassword, staffDto } from "./auth";
import { query, transaction } from "./db";
import { conflict, missing } from "./errors";

export async function listStaff(): Promise<StaffUser[]> {
  return (
    await query(
      "SELECT id,username,display_name,role,is_active FROM staff_users ORDER BY created_at,id",
    )
  ).rows.map(staffDto);
}
export async function createStaff(input: CreateStaffUserRequest): Promise<StaffUser> {
  const encoded = await hashPassword(input.password);
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(92841001)");
    const count = (await client.query("SELECT count(*)::integer AS n FROM staff_users")).rows[0].n;
    if (count >= 50) throw conflict("تعداد کارکنان به سقف مجاز رسیده است.");
    const result = await client.query(
      `INSERT INTO staff_users(id,username,display_name,password_hash,role)
      VALUES($1,$2,$3,$4,$5) RETURNING id,username,display_name,role,is_active`,
      [randomUUID(), input.username, input.displayName, encoded, input.role],
    );
    return staffDto(result.rows[0]);
  });
}
export async function updateStaff(id: string, input: UpdateStaffUserRequest): Promise<StaffUser> {
  const encoded = input.password ? await hashPassword(input.password) : undefined;
  return transaction(async (client) => {
    // Serializes all owner-count decisions, preventing concurrent demotions of the final owners.
    await client.query("SELECT pg_advisory_xact_lock(92841001)");
    const current = (await client.query("SELECT * FROM staff_users WHERE id=$1 FOR UPDATE", [id]))
      .rows[0];
    if (!current) throw missing();
    const nextRole = input.role ?? current.role;
    const nextActive = input.isActive ?? current.is_active;
    if (current.role === "owner" && current.is_active && (nextRole !== "owner" || !nextActive)) {
      const remaining = (
        await client.query(
          "SELECT count(*)::integer AS n FROM staff_users WHERE role='owner' AND is_active AND id<>$1",
          [id],
        )
      ).rows[0].n;
      if (remaining === 0) throw conflict("حداقل یک مدیر فعال باید باقی بماند.");
    }
    const result = await client.query(
      `UPDATE staff_users SET display_name=COALESCE($2,display_name),
      role=$3,is_active=$4,password_hash=COALESCE($5,password_hash) WHERE id=$1
      RETURNING id,username,display_name,role,is_active`,
      [id, input.displayName, nextRole, nextActive, encoded],
    );
    if (encoded || !nextActive || nextRole !== current.role)
      await client.query("DELETE FROM staff_sessions WHERE user_id=$1", [id]);
    return staffDto(result.rows[0]);
  });
}
