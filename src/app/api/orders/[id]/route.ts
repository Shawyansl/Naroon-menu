import { getReceipt, type ApiRequest, type RouteContext } from "@/server/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: ApiRequest, context: RouteContext) {
  const { id } = await context.params;
  return getReceipt(id)(request);
}
