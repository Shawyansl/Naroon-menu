import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { uploadedImage } from "@/server/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const image = await uploadedImage((await context.params).id);
    if (image) {
      return new NextResponse(new Uint8Array(image), {
        headers: {
          "Content-Type": "image/webp",
          "Content-Length": String(image.length),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "عکس پیدا نشد.", requestId: randomUUID() } },
      { status: 404 },
    );
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "دریافت عکس انجام نشد.",
          requestId: randomUUID(),
        },
      },
      { status: 500 },
    );
  }
}
