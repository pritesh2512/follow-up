import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const CRM_BASE_URL = "https://maven.tagmango.network";

interface FollowUp {
  creatorName: string;
  email: string;
  phone: string;
  dealStage: string;
  crmNotes: string;
}

interface GranolaAttendee {
  email?: string;
  name?: string;
}

interface GranolaMeeting {
  id: string;
  title?: string;
  start_datetime?: string;
  end_datetime?: string;
  notes?: string;
  summary?: string;
  attendees?: GranolaAttendee[];
}

// Fetch today's follow-ups from CRM
async function fetchFollowUps(crmApiKey: string): Promise<FollowUp[]> {
  const response = await fetch(`${CRM_BASE_URL}/sales/myday`, {
    headers: {
      Authorization: `Bearer ${crmApiKey}`,
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(
      `CRM fetch failed: ${response.status} ${response.statusText}`
    );
  }

  const data = await response.json();
  const records = Array.isArray(data) ? data : data.data ?? data.records ?? [];

  return records.map((r: Record<string, unknown>) => ({
    creatorName:
      (r.creatorName as string) ??
      (r.creator_name as string) ??
      (r.name as string) ??
      "Unknown",
    email:
      (r.email as string) ??
      (r.emailAddress as string) ??
      (r.email_address as string) ??
      "",
    phone:
      (r.phone as string) ??
      (r.phoneNumber as string) ??
      (r.phone_number as string) ??
      "",
    dealStage:
      (r.dealStage as string) ??
      (r.deal_stage as string) ??
      (r.stage as string) ??
      "",
    crmNotes:
      (r.notes as string) ??
      (r.crmNotes as string) ??
      (r.crm_notes as string) ??
      "",
  }));
}

// Fetch today's Granola meetings for a given email
async function fetchGranolaNotes(
  granolaApiKey: string,
  email: string,
  todayStr: string
): Promise<string | null> {
  // List meetings for today using the Granola REST API
  const response = await fetch(
    "https://api.granola.ai/v1/meetings?" +
      new URLSearchParams({
        time_range: "custom",
        custom_start: todayStr,
        custom_end: todayStr,
      }),
    {
      headers: {
        Authorization: `Bearer ${granolaApiKey}`,
        "Content-Type": "application/json",
      },
    }
  );

  if (!response.ok) {
    console.warn(
      `Granola list failed for ${email}: ${response.status} ${response.statusText}`
    );
    return null;
  }

  const data = await response.json();
  const meetings: GranolaMeeting[] = Array.isArray(data)
    ? data
    : data.meetings ?? data.data ?? [];

  // Find a meeting where this creator's email is an attendee
  const match = meetings.find((m) =>
    (m.attendees ?? []).some(
      (a) => a.email?.toLowerCase() === email.toLowerCase()
    )
  );

  if (!match) return null;

  // Prefer summary over raw notes
  return match.summary ?? match.notes ?? null;
}

// Ask Claude to draft a WhatsApp message
async function draftWhatsApp(
  followUp: FollowUp,
  meetingContext: string
): Promise<string> {
  const anthropicApiKey = Deno.env.get("ANTHROPIC_API_KEY");

  const firstName = followUp.creatorName.split(" ")[0];

  const prompt = `You are a friendly sales assistant drafting a WhatsApp follow-up message.

Creator: ${followUp.creatorName}
Email: ${followUp.email}
Deal Stage: ${followUp.dealStage}
Context (meeting notes or CRM notes):
${meetingContext}

Draft a WhatsApp message that:
- Starts with their first name (${firstName})
- References something specific from the context above
- Is under 100 words
- Sounds warm and conversational, not corporate
- Ends with one clear next step

Return ONLY the WhatsApp message text, nothing else.`;

  if (!anthropicApiKey) {
    // Fallback: simple template when no Anthropic key available
    return `Hi ${firstName}, great connecting today! I wanted to follow up on our conversation. Based on where you are in the ${followUp.dealStage} stage, I think we're really close to making this work. Would you be free for a quick 15-min call this week to nail down the next steps?`;
  }

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": anthropicApiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 300,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!response.ok) {
    console.warn(`Claude draft failed: ${response.status}`);
    return `Hi ${firstName}, following up from our chat today! Excited about where things are heading at the ${followUp.dealStage} stage. Let's lock in a time to move things forward — does later this week work for you?`;
  }

  const result = await response.json();
  return result.content?.[0]?.text?.trim() ?? "";
}

// Post final message to Slack
async function postToSlack(
  slackToken: string,
  channelName: string,
  message: string
): Promise<void> {
  // Resolve channel name to ID
  const listResp = await fetch(
    "https://slack.com/api/conversations.list?types=public_channel,private_channel&limit=200",
    {
      headers: { Authorization: `Bearer ${slackToken}` },
    }
  );
  const listData = await listResp.json();
  const channels: Array<{ id: string; name: string }> =
    listData.channels ?? [];
  const target = channelName.replace(/^#/, "");
  const channel = channels.find((c) => c.name === target);

  if (!channel) {
    throw new Error(`Slack channel "${channelName}" not found`);
  }

  const postResp = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${slackToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      channel: channel.id,
      text: message,
      unfurl_links: false,
      unfurl_media: false,
    }),
  });

  const postData = await postResp.json();
  if (!postData.ok) {
    throw new Error(`Slack post failed: ${postData.error}`);
  }
}

function formatDate(date: Date): string {
  return date.toLocaleDateString("en-IN", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

function todayISOIndia(date: Date): string {
  // Return YYYY-MM-DD in IST
  return new Date(date.getTime() + 5.5 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

serve(async (_req) => {
  try {
    const crmApiKey = Deno.env.get("CRM_API_KEY");
    const slackToken = Deno.env.get("SLACK_BOT_TOKEN");
    const granolaApiKey = Deno.env.get("GRANOLA_API_KEY");

    if (!crmApiKey || !slackToken || !granolaApiKey) {
      throw new Error("Missing required secrets: CRM_API_KEY, SLACK_BOT_TOKEN, or GRANOLA_API_KEY");
    }

    const now = new Date();
    const todayStr = todayISOIndia(now);
    const todayFormatted = formatDate(now);

    // Step 1: Fetch follow-ups
    const followUps = await fetchFollowUps(crmApiKey);

    if (followUps.length === 0) {
      await postToSlack(
        slackToken,
        "follow-ups",
        "✅ No follow-ups for today. Have a great day!"
      );
      return new Response(
        JSON.stringify({ success: true, count: 0 }),
        { headers: { "Content-Type": "application/json" } }
      );
    }

    const divider = "━━━━━━━━━━━━━━━━━━━━━━━━";
    const lines: string[] = [
      `📅 Daily Follow-ups — ${todayFormatted}`,
      divider,
    ];

    for (let i = 0; i < followUps.length; i++) {
      const fu = followUps[i];

      // Step 2: Granola notes (fallback to CRM notes)
      let context = fu.crmNotes || "No notes available.";
      if (fu.email) {
        const granolaNotes = await fetchGranolaNotes(
          granolaApiKey,
          fu.email,
          todayStr
        );
        if (granolaNotes) {
          context = granolaNotes;
        }
      }

      // Step 3: Draft WhatsApp message
      const whatsappDraft = await draftWhatsApp(fu, context);

      lines.push(`${i + 1}. ${fu.creatorName}`);
      lines.push(`📧 ${fu.email}`);
      lines.push(`📱 ${fu.phone}`);
      lines.push(`🏷️ Stage: ${fu.dealStage}`);
      lines.push(`💬 WhatsApp Draft:`);
      lines.push(whatsappDraft);
      lines.push(divider);
    }

    const slackMessage = lines.join("\n");

    // Step 4: Send to Slack
    await postToSlack(slackToken, "follow-ups", slackMessage);

    return new Response(
      JSON.stringify({ success: true, count: followUps.length }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("daily-sales-briefing error:", err);
    return new Response(
      JSON.stringify({ success: false, error: String(err) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
