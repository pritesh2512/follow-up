# Daily Sales Briefing — Supabase Edge Function

Runs every day at **9:00 AM IST**, fetches CRM follow-ups, enriches them with
Granola meeting notes, drafts WhatsApp messages via Claude, and posts a
formatted summary to `#follow-ups` on Slack.

---

## Setup

### 1. Install Supabase CLI

```bash
brew install supabase/tap/supabase   # macOS
# or
npm install -g supabase
```

### 2. Login & link your project

```bash
supabase login
supabase link --project-ref <YOUR_PROJECT_REF>
```

### 3. Set secrets

```bash
supabase secrets set CRM_API_KEY="fu_3bfa490d2e96c8f595531a916209baef0aad9c7fc7df95649a6d9a38df4f6ca1"
supabase secrets set SLACK_BOT_TOKEN="xoxb-your-slack-bot-token"
supabase secrets set GRANOLA_API_KEY="your-granola-api-key"

# Optional — enables AI-drafted WhatsApp messages (falls back to template if omitted)
supabase secrets set ANTHROPIC_API_KEY="sk-ant-your-key"
```

Verify secrets were saved:
```bash
supabase secrets list
```

### 4. Deploy the function

```bash
supabase functions deploy daily-sales-briefing --no-verify-jwt
```

### 5. Apply the database schema (pg_cron scheduler)

Open the **Supabase SQL Editor** and run `supabase/schema.sql`, replacing:
- `<YOUR_PROJECT_REF>` with your project ref (e.g. `abcdefghijkl`)
- `<YOUR_SUPABASE_ANON_KEY>` with your project anon key (found in Settings → API)

Or run via CLI:
```bash
supabase db push
```

---

## Manual test

```bash
curl -X POST \
  https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/daily-sales-briefing \
  -H "Content-Type: application/json" \
  -d '{}'
```

---

## Schedule (pg_cron)

The SQL in `schema.sql` registers a cron job:

| Cron expression | UTC time | IST time |
|----------------|----------|----------|
| `30 3 * * *`   | 03:30 UTC | 09:00 AM IST |

---

## Architecture

```
pg_cron (03:30 UTC)
  └─▶ net.http_post → Edge Function
          ├─▶ GET /sales/myday  (CRM)
          ├─▶ Granola API       (meeting notes per creator email)
          ├─▶ Claude Haiku      (WhatsApp draft per creator)
          └─▶ Slack API         (post to #follow-ups)
```
