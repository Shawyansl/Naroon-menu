import { patchOrder, type ApiRequest, type RouteContext } from "@/server/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: ApiRequest, context: RouteContext) {
  const { id } = await context.params;
  return patchOrder(id)(request);
}
