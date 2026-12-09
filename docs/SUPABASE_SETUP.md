# Envisioner Supabase Auth & Cloud Projects Setup

Follow these steps once to enable **Google Sign-In**, **Email/Password login**, and **automatic cloud save/resume** across devices:

## 1. Create a Supabase Project & Table
1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New Query**, paste the contents of `supabase/schema.sql`, and run it.
   - This creates `public.projects` with Row-Level Security (`auth.uid() = user_id`), ensuring every user only reads, saves, updates, and deletes their own projects.

## 2. Enable Authentication Providers
1. Go to **Authentication → URL Configuration**:
   - **Site URL**: `http://localhost:5173` (or your production domain)
   - **Redirect URLs**: add `http://localhost:5173/**`
2. Go to **Authentication → Sign In / Providers**:
   - **Email**: enabled by default.
   - **Google**: toggle **Enabled**, paste your Google Cloud OAuth **Client ID** and **Client Secret**, and add Supabase's callback URL (`https://<YOUR-PROJECT-ID>.supabase.co/auth/v1/callback`) inside Google Cloud Console under Authorized Redirect URIs.

## 3. Configure Local Environment Variables
1. Copy `.env.example` to `.env.local` in `D:\Envisioner`:
   ```env
   VITE_SUPABASE_URL=https://YOUR-PROJECT-ID.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR-ANON-PUBLIC-KEY
   ```
2. Restart `npm run dev`.
   - Envisioner will automatically switch from Guest Local Mode to **Cloud Auth + Auto-Sync**.
