import { getUsers, postUser } from "@/server/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = getUsers;
export const POST = postUser;
