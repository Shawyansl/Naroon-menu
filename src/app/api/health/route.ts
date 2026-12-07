import { NextResponse } from "next/server";
import { query } from "@/server/db";
import { assertCustomerLoginConfigured } from "@/server/otp-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    if (process.env.SMS_PROVIDER === "smsir") assertCustomerLoginConfigured();
    const result = await query("SELECT singleton FROM restaurant WHERE singleton");
    if (!result.rows.length) throw new Error("Not initialized");
    return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
