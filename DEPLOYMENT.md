# ASTrade Deployment Guide

Complete guide to deploy ASTrade platform to production.

## Prerequisites

- [x] MongoDB Atlas account (free tier works)
- [x] Railway account (https://railway.app)
- [x] Vercel account (https://vercel.com)
- [x] GitHub repository
- [x] All environment variables ready

---

## Part 1: MongoDB Atlas Setup (15 minutes)

### 1.1 Create MongoDB Atlas Cluster

1. Go to https://www.mongodb.com/cloud/atlas/register
2. Sign up or log in
3. Click "Build a Database"
4. Select **FREE** (M0 Sandbox) tier
5. Choose **AWS** / **us-east-1** region (closest to Railway)
6. Name: `astrade-cluster`
7. Click "Create"

### 1.2 Configure Database Access

1. In sidebar, go to **Database Access**
2. Click "Add New Database User"
   - Authentication Method: Password
   - Username: `astrade_user`
   - Password: Click "Autogenerate Secure Password" and **SAVE IT**
   - Database User Privileges: "Read and write to any database"
   - Click "Add User"

### 1.3 Configure Network Access

1. In sidebar, go to **Network Access**
2. Click "Add IP Address"
3. Click "**Allow Access from Anywhere**" (0.0.0.0/0)
   - This is required for Railway to connect
4. Click "Confirm"

### 1.4 Get Connection String

1. Go to **Database** → Click "Connect" on your cluster
2. Choose "Connect your application"
3. Driver: **Python** / Version: **3.11 or later**
4. Copy the connection string:
   ```
   mongodb+srv://astrade_user:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
   ```
5. Replace `<password>` with your actual password
6. Add database name at the end:
   ```
   mongodb+srv://astrade_user:YOUR_PASSWORD@cluster0.xxxxx.mongodb.net/astrade?retryWrites=true&w=majority
   ```
7. **Save this connection string** - you'll need it for Railway!

---

## Part 2: Railway Backend Deployment (20 minutes)

### 2.1 Create Railway Project

1. Go to https://railway.app
2. Sign up with GitHub
3. Click "New Project"
4. Select "Deploy from GitHub repo"
5. Connect your GitHub account
6. Select your `astrade-src-cl` repository
7. Railway will detect the monorepo

### 2.2 Configure Root Directory

Since you have a monorepo, you need to tell Railway to use the backend directory:

1. In Railway dashboard, go to **Settings**
2. Under "Build & Deploy"
3. Set **Root Directory**: `astrader-backend`
4. Set **Watch Paths**: `astrader-backend/**`
5. Click "Save"

### 2.3 Configure Environment Variables

Click **Variables** tab and add these:

```bash
# Supabase (copy from your .env)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your_anon_key_here
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key_here
SUPABASE_JWT_SECRET=your_jwt_secret_here

# MongoDB Atlas (from Part 1.4)
MONGO_URL=mongodb+srv://astrade_user:PASSWORD@cluster0.xxxxx.mongodb.net/astrade?retryWrites=true&w=majority
DB_NAME=astrade

# Zerodha (copy from your .env)
ZERODHA_API_KEY=your_zerodha_api_key
ZERODHA_ACCESS_TOKEN=your_zerodha_access_token
MARKET_DATA_PROVIDER=zerodha

# Application Settings
ENVIRONMENT=production
CORS_ORIGINS=${{RAILWAY_PUBLIC_DOMAIN}},https://your-vercel-app.vercel.app

# Trading Configuration
DEFAULT_INTRADAY_MARGIN=0.20
DEFAULT_CARRYFORWARD_MARGIN=0.50
INTRADAY_CUTOFF_MINUTES=5

# Legacy Admin (optional)
ADMIN_USERNAME=<set-a-unique-admin-username>
ADMIN_PASSWORD=<set-a-unique-strong-password>
JWT_SECRET_KEY=<generate-a-unique-random-secret>
```

**IMPORTANT**: For `CORS_ORIGINS`, you'll update this after deploying to Vercel in Part 3.

### 2.4 Deploy

1. Click "Deploy"
2. Railway will:
   - Install Python dependencies from requirements.txt
   - Start the FastAPI server
   - This takes 3-5 minutes
3. Watch the **Logs** tab for any errors

### 2.5 Get Your Backend URL

1. Go to **Settings** → "Networking"
2. Click "Generate Domain"
3. You'll get a URL like: `astrade-backend-production.up.railway.app`
4. **Save this URL** - you'll need it for frontend!

### 2.6 Test Your Backend

Open in browser:
```
https://your-railway-url.up.railway.app/api/health
```

Should return:
```json
{
  "status": "healthy",
  "market_data_provider": "zerodha"
}
```

---

## Part 3: Vercel Frontend Deployment (15 minutes)

### 3.1 Install Vercel CLI (optional but recommended)

```bash
npm i -g vercel
```

### 3.2 Deploy via Vercel Dashboard

1. Go to https://vercel.com
2. Sign up with GitHub
3. Click "Add New..." → "Project"
4. Import your `astrade-src-cl` repository
5. Vercel will detect Next.js

### 3.3 Configure Project Settings

**Root Directory:**
- Set to: `astrader-frontend`

**Framework Preset:**
- Automatically detected as Next.js

**Build Command:**
- `npm run build` (default)

**Install Command:**
- `npm install` (default)

### 3.4 Configure Environment Variables

Click **Environment Variables** and add:

```bash
# Application
NODE_ENV=production
NEXT_PUBLIC_BASE_URL=https://your-vercel-app.vercel.app

# Backend API (from Part 2.5)
NEXT_PUBLIC_API_URL=https://your-railway-url.up.railway.app/api
NEXT_PUBLIC_WS_URL=wss://your-railway-url.up.railway.app/api/ws

# Supabase (copy from your .env)
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key_here

# Finnhub (copy from your .env)
NEXT_PUBLIC_FINNHUB_API_KEY=your_finnhub_api_key
FINNHUB_API_KEY=your_finnhub_api_key

# Email (Nodemailer)
NODEMAILER_EMAIL=your_email@gmail.com
NODEMAILER_PASSWORD=your_app_password

# Inngest (optional for production)
INNGEST_EVENT_KEY=your_inngest_event_key
INNGEST_SIGNING_KEY=your_inngest_signing_key
```

### 3.5 Deploy

1. Click "Deploy"
2. Vercel will:
   - Install dependencies
   - Build Next.js app
   - Deploy to CDN
   - Takes 2-4 minutes
3. You'll get a URL like: `astrade.vercel.app`

### 3.6 Update Backend CORS

Go back to Railway:
1. Click **Variables**
2. Update `CORS_ORIGINS` to include all your domains:
   ```
   https://astrade.vercel.app,https://astrade-git-main.vercel.app,https://app.astrader.co.in,http://localhost:3000
   ```
   (Add your custom domain if you have one, and localhost for local dev)
3. Railway will automatically redeploy

### 3.7 Test Your Frontend

1. Open `https://your-vercel-app.vercel.app`
2. Try signing up/logging in
3. Check if market data loads
4. Place a test trade

---

## Part 4: Set Up Inngest (Optional - for email workflows)

If you want welcome emails and daily news summaries:

### 4.1 Create Inngest Account

1. Go to https://www.inngest.com
2. Sign up
3. Create a new app: "ASTrade"

### 4.2 Get API Keys

1. Go to **Settings** → "API Keys"
2. Copy:
   - Event Key: `inngest-event-key-xxx`
   - Signing Key: `signkey-prod-xxx`

### 4.3 Add to Vercel

1. In Vercel dashboard → **Settings** → "Environment Variables"
2. Add:
   ```
   INNGEST_EVENT_KEY=inngest-event-key-xxx
   INNGEST_SIGNING_KEY=signkey-prod-xxx
   ```
3. Redeploy

### 4.4 Register Webhook

1. In Inngest dashboard → **Apps** → "ASTrade"
2. Click "Sync"
3. Enter your Vercel URL: `https://your-vercel-app.vercel.app/api/inngest`
4. Click "Sync"

---

## Part 5: Post-Deployment Checklist

### ✓ Backend Health Checks

- [ ] `/api/health` returns 200
- [ ] WebSocket connects: `wss://your-railway-url/api/ws`
- [ ] Zerodha connection shows in logs
- [ ] Trading engine is running

### ✓ Frontend Checks

- [ ] Home page loads
- [ ] Sign up works
- [ ] Login works
- [ ] Market data streams via WebSocket
- [ ] Can place trades
- [ ] Charts load
- [ ] Profile page shows balance

### ✓ Integration Checks

- [ ] Frontend can call backend APIs
- [ ] No CORS errors in browser console
- [ ] Supabase auth works
- [ ] MongoDB stores data
- [ ] Email workflows trigger (if Inngest enabled)

---

## Part 6: Ongoing Development Workflow

### For Backend Changes:

```bash
# Make changes locally
cd astrader-backend
# Test locally
uvicorn app.main:app --reload

# Commit and push
git add .
git commit -m "feat: your changes"
git push origin main

# Railway auto-deploys from main branch
```

### For Frontend Changes:

```bash
# Make changes locally
cd astrader-frontend
npm run dev

# Test locally
# Visit http://localhost:3000

# Commit and push
git add .
git commit -m "feat: your changes"
git push origin main

# Vercel auto-deploys from main branch
```

### For Development Branches:

```bash
# Create feature branch
git checkout -b feature/new-feature

# Make changes and push
git push origin feature/new-feature

# Both Vercel and Railway create preview deployments!
# Vercel: https://astrade-git-feature-new-feature.vercel.app
# Railway: Available in Railway dashboard
```

---

## Part 7: Monitoring & Logs

### Railway Logs:

1. Railway Dashboard → Your Project
2. Click "Logs" tab
3. Real-time logs from FastAPI

### Vercel Logs:

1. Vercel Dashboard → Your Project
2. Click "Logs" tab
3. See build logs and runtime logs

### Database Monitoring:

1. MongoDB Atlas Dashboard
2. Click "Metrics" for your cluster
3. See connections, operations, storage

---

## Common Issues & Solutions

### Issue: "Failed to connect to MongoDB"

**Solution**: Check that MongoDB Atlas Network Access allows 0.0.0.0/0

### Issue: "CORS policy blocked"

**Solution**: Update Railway `CORS_ORIGINS` to include your Vercel domain and custom domain

### Issue: "WebSocket shows Disconnected / Charts not loading"

**Solution**:
1. Make sure `NEXT_PUBLIC_WS_URL` is set in Vercel env vars
2. Value should be `wss://your-railway-url.up.railway.app/api/ws` (note: wss not ws)
3. Check browser console for WebSocket connection errors

### Issue: "Zerodha WebSocket won't connect"

**Solution**: Check that `ZERODHA_ACCESS_TOKEN` is valid (they expire daily)

### Issue: "Build fails on Vercel"

**Solution**: Check that all `NEXT_PUBLIC_*` env vars are set

### Issue: "Railway runs out of memory"

**Solution**: Upgrade Railway plan or optimize trading engine

### Issue: "Dashboard shows ₹0.00 balance but header shows correct balance"

**Solution**: This is usually due to MongoDB connection issues or API endpoints returning errors. Check Railway logs for MongoDB connection errors.

---

## Environment Variables Cheat Sheet

### Backend (Railway)

| Variable | Example | Required |
|----------|---------|----------|
| SUPABASE_URL | https://xxx.supabase.co | Yes |
| SUPABASE_ANON_KEY | eyJxxx... | Yes |
| SUPABASE_SERVICE_ROLE_KEY | eyJxxx... | Yes |
| SUPABASE_JWT_SECRET | xxx | Yes |
| MONGO_URL | mongodb+srv://... | Yes |
| DB_NAME | astrade | Yes |
| ZERODHA_API_KEY | xxx | Yes |
| ZERODHA_ACCESS_TOKEN | xxx | Yes |
| MARKET_DATA_PROVIDER | zerodha | Yes |
| CORS_ORIGINS | https://app.vercel.app | Yes |
| ENVIRONMENT | production | Yes |

### Frontend (Vercel)

| Variable | Example | Required |
|----------|---------|----------|
| NODE_ENV | production | Yes |
| NEXT_PUBLIC_BASE_URL | https://app.vercel.app | Yes |
| NEXT_PUBLIC_API_URL | https://api.railway.app/api | Yes |
| NEXT_PUBLIC_WS_URL | wss://api.railway.app/api/ws | Yes |
| NEXT_PUBLIC_SUPABASE_URL | https://xxx.supabase.co | Yes |
| NEXT_PUBLIC_SUPABASE_ANON_KEY | eyJxxx... | Yes |
| NEXT_PUBLIC_FINNHUB_API_KEY | xxx | Yes |
| FINNHUB_API_KEY | xxx | Yes |
| NODEMAILER_EMAIL | email@gmail.com | Yes |
| NODEMAILER_PASSWORD | app_password | Yes |
| INNGEST_EVENT_KEY | inngest-event-key-xxx | Optional |
| INNGEST_SIGNING_KEY | signkey-prod-xxx | Optional |

---

## Cost Estimate (Monthly)

- **MongoDB Atlas (M0)**: FREE (512MB storage)
- **Railway**: $5-20/month (depending on usage)
- **Vercel**: FREE (Hobby tier, 100GB bandwidth)
- **Inngest**: FREE (up to 10k events/month)

**Total: $5-20/month** for production deployment

---

## Need Help?

- Railway Docs: https://docs.railway.app
- Vercel Docs: https://vercel.com/docs
- MongoDB Atlas: https://docs.atlas.mongodb.com
- Inngest: https://www.inngest.com/docs

---

**Last Updated**: 2026-01-17
**Platform**: ASTrade v1.0
