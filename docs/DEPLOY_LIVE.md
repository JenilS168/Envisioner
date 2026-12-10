# Publishing Envisioner Live Online

Follow these steps in order to publish **Envisioner** to a public HTTPS URL with Google Sign-In, Email Auth + Password Reset, Client Share Links (`?share=...`), and live Cloud ML Floor-Plan Conversion on **Azure for Students** ($100 free credit, no credit card).

---

## Step 1 — Fix Email Confirmation, Forgot Password & Google Sign-In Redirects

If Supabase email links redirect back to `localhost`, your Supabase **URL Configuration** still points to `localhost`. Update it once:

1. Open your **Supabase Dashboard -> Authentication -> URL Configuration**.
2. Set **Site URL** to your live Vercel URL (e.g., `https://envisioner-xxx.vercel.app`).
3. Under **Redirect URLs**, click **Add URL** and add BOTH:
   - `https://envisioner-xxx.vercel.app/**`
   - `http://localhost:5173/**`
4. Click **Save**.

Also ensure you ran [`supabase/schema.sql`](../supabase/schema.sql) in **Supabase -> SQL Editor**, and confirm **Google Cloud Console -> OAuth 2.0 Client ID -> Authorized JavaScript origins** includes your live Vercel URL.

---

## Step 2 — Host the Python ML Model (`ml/server.py`) Free on Azure for Students

Using **GitHub Container Registry (`ghcr.io`) + Azure Container Apps (`Consumption plan`)** keeps **$0 Azure registry charges** and **scales to zero (`$0/hr` when idle)** while fitting PyTorch (`948 MB` peak) safely in **2.0 GiB RAM**.

### A. Publish the Docker Image Once (Free via GitHub Actions)
1. Push your repo (includes [`.github/workflows/build-ml-image.yml`](../.github/workflows/build-ml-image.yml)).
2. Open **`https://github.com/JenilS168/Envisioner/actions`** -> select **Build & Publish Envisioner ML Image** -> wait for it to finish (or click **Run workflow**).
3. On your GitHub profile (`github.com/JenilS168?tab=packages`), open **`envisioner-ml`** -> **Package settings** -> set **Package visibility** to **Public** so Azure Container Apps can pull `ghcr.io/jenils168/envisioner-ml:latest` without a paid Azure Container Registry.

### B. Deploy to Azure Container Apps (No Credit Card Needed)
1. Activate **[Azure for Students](https://azure.microsoft.com/en-us/free/students)** with your college email.
2. In the **[Azure Portal](https://portal.azure.com)**, click **Create a resource** -> search **Container App** -> click **Create**.
3. On **Basics**:
   - **Subscription**: `Azure for Students`
   - **Resource group**: Create new -> `envisioner-rg`
   - **Container app name**: `envisioner-ml`
   - **Region**: Pick an allowed student region near you (e.g., `Central India`, `Southeast Asia`, or `East US`).
   - **Container Apps Environment**: Keep default new Consumption environment.
4. On **Container**:
   - Uncheck **Use quickstart image**.
   - **Image source**: `Docker Hub or other registries`
   - **Image type**: `Public`
   - **Registry login server**: `ghcr.io`
   - **Image and tag**: `jenils168/envisioner-ml:latest`
   - **CPU and Memory**: `1.0 CPU cores, 2 Gi memory`
   - **Environment variables**:
     - `ENVISIONER_ALLOWED_ORIGINS` = `https://your-app.vercel.app,http://localhost:5173`
     - `PORT` = `7860`
5. On **Ingress**:
   - **Ingress**: **Enabled**
   - **Ingress traffic**: **Accepting traffic from anywhere**
   - **Ingress type**: `HTTP`
   - **Target port**: `7860`
6. After creation, go to **Application -> Scale -> Edit and deploy**:
   - Set **Min replicas** = `0`, **Max replicas** = `1` (ensures **$0.00 cost when idle**!).
7. Copy the **Application Url** (`https://envisioner-ml....azurecontainerapps.io`) from the **Overview** page and test `https://<your-url>/health` in Chrome!

---

## Step 3 — Connect the Live ML URL to Vercel

1. Go to **Vercel -> Project Settings -> Environment Variables**, add:
   - `VITE_ML_API_URL` = `https://envisioner-ml....azurecontainerapps.io` *(no trailing `/`)*
2. Go to **Vercel -> Deployments -> Redeploy**.

Your **AI Import** will now use **Cloud ML** (`hg_furukawa_original`) directly from Vercel!
