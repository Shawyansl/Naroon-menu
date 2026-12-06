import { getAdminOrders } from "@/server/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = getAdminOrders;
