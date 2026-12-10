# Publishing Envisioner Live Online

Follow these steps in order to publish **Envisioner** to a public HTTPS URL with Google Sign-In, Email Auth + Password Reset, Client Share Links (`?share=...`), and live Cloud ML Floor-Plan Conversion.

---

## Step 1 — Fix Email Confirmation, Forgot Password & Google Sign-In Redirects

If Supabase email links redirect back to `localhost`, your Supabase **URL Configuration** still points to `localhost`. Update it once:

1. Open your **Supabase Dashboard -> Authentication -> URL Configuration**.
2. Set **Site URL** to your live Vercel URL (e.g., `https://envisioner-xxx.vercel.app` — **not** `localhost`).
3. Under **Redirect URLs**, click **Add URL** and add BOTH:
   - `https://envisioner-xxx.vercel.app/**`
   - `http://localhost:5173/**`
4. Click **Save**.

Also ensure you ran [`supabase/schema.sql`](../supabase/schema.sql) in **Supabase -> SQL Editor** so `is_public` and `share_slug` exist, and confirm your **Google Cloud OAuth -> Authorized JavaScript origins** includes `https://envisioner-xxx.vercel.app`.

---

## Step 2 — Deploy Frontend on Vercel

1. Push to `https://github.com/JenilS168/Envisioner.git` (`main`).
2. Import the repository in **Vercel** (reads [`vercel.json`](../vercel.json) & [`package.json`](../package.json) automatically).
3. In **Project Settings -> Environment Variables**, add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - *(Added in Step 3 below)* `VITE_ML_API_URL`

---

## Step 3 — Host the Python ML Model (`ml/server.py`) Online (Free 16 GB RAM on Hugging Face Spaces)

Vercel only hosts the React frontend — PyTorch (`torch`) + the `66.58 MB` Hourglass checkpoint need ~1–1.5 GB RAM in a Python Docker container (too large for Render's 512 MB free tier, but **completely free** on **Hugging Face Spaces Docker** with **16 GB RAM**).

1. Create a free account at **[huggingface.co](https://huggingface.co)** -> click **+ New Space**.
2. Set:
   - **Space name**: `envisioner-ml`
   - **License**: `mit`
   - **Select the Space SDK**: **Docker** -> **Blank**
   - **Space hardware**: **CPU basic · 2 vCPU · 16 GB (Free)**
3. Create a file named **`README.md`** in the Space (above any text, add HF's YAML block with `app_port: 7860`), and upload/push the runtime files from your [`ml/`](../ml) folder (`Dockerfile`, `requirements-cpu.txt`, `.dockerignore`, `*.py`, `symbols/`, `models/`).
   - Once `Running`, copy your Space direct URL: `https://<your-hf-username>-envisioner-ml.hf.space`.
4. Go to **Vercel -> Project Settings -> Environment Variables**, add:
   - `VITE_ML_API_URL` = `https://<your-hf-username>-envisioner-ml.hf.space`
5. Click **Deployments -> Redeploy** in Vercel. Your **AI Import** will now use **Cloud ML** live for all users!

*(Meanwhile, **Browser Basic** inside **AI Import** already works inside the browser with zero backend required.)*
