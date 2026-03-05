# MY WISE — Personal AI Life Assistant

> Your sovereign intelligence platform. Built by you, for you.

![MY WISE Dashboard](./docs/dashboard-preview.png)

---

## ⚡ Quick Start

### Prerequisites
- Node.js 20+
- A Supabase project (free tier works)
- Git + GitHub account

### 1. Clone & Install

```bash
git clone https://github.com/YOUR_USERNAME/mywise.git
cd mywise
npm install
```

### 2. Environment Setup

```bash
cp .env.example .env
```

Edit `.env` with your Supabase credentials:
```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key-here
```

**Where to find these:** Supabase Dashboard → Project Settings → API

### 3. Database Setup

In your Supabase Dashboard → SQL Editor, run:
```
supabase/migrations/001_initial_schema.sql
```

Or use the Supabase CLI:
```bash
npm install -g supabase
supabase login
supabase db push
```

### 4. Configure Google OAuth (for Google Calendar/Gmail in later stages)

1. Go to Supabase Dashboard → Authentication → Providers → Google
2. Enable Google provider
3. Add your Google OAuth credentials
4. Add `https://your-project.supabase.co/auth/v1/callback` to Google's redirect URIs

### 5. Run

```bash
npm run dev
# Opens at http://localhost:3000
```

---

## 🚀 Deploy to Vercel

### One-click deploy
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/YOUR_USERNAME/mywise)

### Manual deploy

```bash
npm install -g vercel
vercel
```

Set these environment variables in Vercel dashboard:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

### GitHub Actions CI/CD

Add these secrets to your GitHub repo (Settings → Secrets → Actions):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VERCEL_TOKEN`
- `VERCEL_ORG_ID`
- `VERCEL_PROJECT_ID`

---

## 🗺️ Build Stages

| Stage | Status | Description |
|-------|--------|-------------|
| **Stage 1** | ✅ Complete | Foundation — App shell, auth, dashboard, design system |
| **Stage 2** | 🔄 Next | WISE Chat — Streaming AI with Claude claude-opus-4-6, memory |
| **Stage 3** | ⏳ Planned | Tasks & Goals — Full life management |
| **Stage 4** | ⏳ Planned | Calendar — Google sync, AI scheduling |
| **Stage 5** | ⏳ Planned | Agents — Build & schedule autonomous AI agents |
| **Stage 6** | ⏳ Planned | Journal, Habits & Analytics |
| **Stage 7** | ⏳ Planned | Integrations — Gmail, Slack, Notion, webhooks |

---

## 🏗️ Tech Stack

- **Frontend:** React 18 + Vite
- **UI:** Material UI v5 + Radix UI primitives
- **State:** Zustand + TanStack Query
- **Auth & DB:** Supabase (PostgreSQL + Auth + Realtime)
- **AI:** Anthropic Claude claude-opus-4-6
- **Animations:** Framer Motion
- **Charts:** Recharts

---

## 📁 Project Structure

```
mywise/
├── src/
│   ├── components/
│   │   ├── common/       # Shared components
│   │   └── layout/       # App shell, sidebar, header
│   ├── pages/            # Route-level pages
│   ├── store/            # Zustand stores
│   ├── lib/              # Supabase, API clients
│   ├── theme/            # MUI theme + design tokens
│   └── hooks/            # Custom React hooks
├── supabase/
│   ├── migrations/       # SQL schema migrations
│   └── functions/        # Edge functions (Stages 2+)
└── .github/
    └── workflows/        # CI/CD pipelines
```

---

## 🔒 Security

- Row Level Security (RLS) enforced on all tables
- Single-user: all data scoped to your authenticated user ID
- API keys stored server-side in Supabase Edge Functions
- Google OAuth tokens managed by Supabase Auth

---

*MY WISE — Intelligence, amplified.*
