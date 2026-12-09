# Publishing Envisioner Live Online

Follow these steps in order to publish **Envisioner** to a public HTTPS URL with Google Sign-In, Cloud Save, Client Share Links (`?share=...`), and optional hosted AI Floor-Plan Conversion.

---

## Step 1 — Update Supabase Database & Auth Redirects

1. Open your **Supabase Dashboard -> SQL Editor**.
2. Paste and run the full script in [`supabase/schema.sql`](../supabase/schema.sql).
   - This safely adds `is_public`, `share_slug`, and the public read-only share policy without disturbing existing saved projects.
3. Open **Supabase Dashboard -> Authentication -> URL Configuration**:
   - **Site URL**: set to your live site URL (once deployed in Step 2), e.g. `https://envisioner-studio.vercel.app`.
   - **Redirect URLs**: add both:
     - `http://localhost:5173/**`
     - `https://your-live-domain.vercel.app/**`

---

## Step 2 — Deploy the Frontend (Vercel or Netlify)

### Option A: Vercel (Recommended)
1. Push this repository to GitHub (`.env.local` and `ml_env/` are already excluded in `.gitignore`).
2. Go to [vercel.com](https://vercel.com) -> **Add New -> Project** and import your repo.
   - [`vercel.json`](../vercel.json) configures Vite (`npm run build` -> `dist`) and SPA routing automatically.
3. Under **Environment Variables**, add:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase `anon` public key
   - *(Optional, after Step 4)* `VITE_ML_API_URL` = your deployed ML server URL
4. Click **Deploy**.

### Option B: Netlify
1. Import the repo in Netlify (reads [`netlify.toml`](../netlify.toml) automatically).
2. Add the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` environment variables in **Site Configuration -> Environment Variables** and deploy.

---

## Step 3 — Allow Live Domain in Google OAuth (If Using Google Sign-In)

1. Go to **Google Cloud Console -> APIs & Services -> Credentials -> Your OAuth 2.0 Client ID**.
2. Under **Authorized JavaScript origins**, add your live frontend URL (e.g. `https://envisioner-studio.vercel.app`).
3. Confirm **Authorized redirect URIs** contains your Supabase callback (`https://<your-project-ref>.supabase.co/auth/v1/callback`).

---

## Step 4 (Optional) — Host the Python AI Converter (`ml/server.py`) Online

Even without a remote server, **Browser Basic** mode inside **AI Import** works directly in visitors' browsers. To enable **Cloud ML** (`hg_furukawa_original` PyTorch model) for online visitors:

1. Deploy the [`ml/`](../ml) folder as a Docker container using [`ml/Dockerfile`](../ml/Dockerfile) (works on **Railway**, **Render**, **Fly.io**, or **Google Cloud Run** — allocate >= 2 GB RAM for CPU inference).
2. Set container environment variables:
   - `ENVISIONER_ALLOWED_ORIGINS=https://your-live-domain.vercel.app,http://localhost:5173`
   - `HOST=0.0.0.0`
3. Copy your deployed ML service HTTPS URL (for example `https://envisioner-ml.up.railway.app`) and add it to Vercel / Netlify as `VITE_ML_API_URL`, then trigger one redeploy of the frontend.
