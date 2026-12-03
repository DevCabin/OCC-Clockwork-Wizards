import { NextRequest, NextResponse } from "next/server";
import { scheduledCandidateWeek } from "@/lib/candidateWeek";
import { isAuthorizedCronRequest } from "@/lib/publicPosts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function baseUrl(): string {
  const explicit = process.env.SELF_BASE_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "https://app-liart-five-43.vercel.app";
}

async function callJob(path: string, body: Record<string, unknown>): Promise<{
  name: string;
  status: number | string;
  ok: boolean;
  body: string;
}> {
  const secret = process.env.CRON_SECRET;
  const name = path.split("/").pop() || path;
  if (!secret) return { name, status: "no-secret", ok: false, body: "" };
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(body ?? {}),
      cache: "no-store",
    });
    const text = await res.text();
    let payload;
    try { payload = JSON.parse(text); } catch { /* A non-JSON job response is a failure. */ }
    if (name === "weekly-discovery" || name === "generate-weekly-posts") {
      console.info("OCC weekly handoff", {
        job: name, requestedWeek: body.weekStartDate, actualWeek: payload?.weekStartDate,
        candidatesInserted: payload?.candidatesInserted, candidatesProcessed: payload?.candidatesProcessed,
        postsGenerated: payload?.postsGenerated,
      });
    }
    const correctWeek = !body.weekStartDate || payload?.weekStartDate === body.weekStartDate;
    const discoveryFailed = name === "weekly-discovery" && Array.isArray(payload?.errors) && payload.errors.length > 0;
    const ok = res.ok && !!payload && payload.success !== false && correctWeek && !discoveryFailed &&
      !(typeof payload.postsFailed === "number" && payload.postsFailed > 0);
    return { name, status: res.status, ok, body: text.slice(0, 400) };
  } catch (error) {
    return { name, status: "error", ok: false, body: String(error).slice(0, 200) };
  }
}

async function runOrchestrator(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!isAuthorizedCronRequest(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const weekday = now.getUTCDay(); // 0=Sun ... 6=Sat
  const weekStartDate = scheduledCandidateWeek(now);
  const jobs: Array<{ path: string; body: Record<string, unknown> }> = [];

  // Always run first (quick): keep images ready for scheduled releases.
  jobs.push({ path: "/api/jobs/prepare-scheduled-post-images", body: {} });

  // Day-specific heavy job last (so the quick prep always completes first).
  let scheduled = "prepare-images-only";
  if (weekday === 5) {
    jobs.push({ path: "/api/jobs/dedupe-inventory", body: { dryRun: false } });
    scheduled = "dedupe";
  } else if (weekday === 6) {
    jobs.push({ path: "/api/jobs/weekly-discovery", body: { weekStartDate } });
    scheduled = "discovery";
  } else if (weekday === 1) {
    jobs.push({ path: "/api/jobs/generate-weekly-posts", body: { weekStartDate, stagger: true, liveCount: 3, spacingDays: 1 } });
    scheduled = "generation";
  }

  const results = [];
  for (const job of jobs) {
    results.push(await callJob(job.path, job.body));
  }

  const failed = results.filter(job => !job.ok);
  if (failed.length) {
    console.error("OCC scheduled jobs failed:", failed.map(({ name, status }) => ({ name, status })));
  }
  return NextResponse.json({
    success: failed.length === 0,
    utcWeekday: weekday,
    scheduled,
    results,
  }, { status: failed.length ? 502 : 200 });
}

// Vercel Cron invokes with GET (daily, once/day — Hobby-safe). POST allowed for manual runs.
export async function GET(req: NextRequest) {
  return runOrchestrator(req);
}

export async function POST(req: NextRequest) {
  return runOrchestrator(req);
}
