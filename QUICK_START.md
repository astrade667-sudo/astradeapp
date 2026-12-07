# Quick Start Guide - Deploy in 30 Minutes

This guide will get ASTrade deployed to production ASAP.

## TL;DR - The 5 Steps

1. **MongoDB Atlas** - Create free cluster (5 min)
2. **Railway** - Deploy backend (10 min)
3. **Vercel** - Deploy frontend (10 min)
4. **Connect them** - Update CORS & API URLs (2 min)
5. **Test** - Make sure everything works (3 min)

---

## Step 1: MongoDB Atlas (5 minutes)

```bash
# 1. Go to: https://www.mongodb.com/cloud/atlas/register
# 2. Create FREE cluster (M0)
# 3. Add database user: astrade_user (auto-generate password)
# 4. Network access: Allow from anywhere (0.0.0.0/0)
# 5. Get connection string:
```

Your connection string will look like:
```
mongodb+srv://astrade_user:YOUR_PASSWORD@cluster0.xxxxx.mongodb.net/astrade?retryWrites=true&w=majority
```

**Save this!** You'll need it in Step 2.

---

## Step 2: Railway Backend (10 minutes)

### 2.1 Create Project

```bash
# 1. Go to: https://railway.app
# 2. New Project → Deploy from GitHub repo
# 3. Select your astrade-src-cl repo
```

### 2.2 Configure

In Railway dashboard:

**Settings → Build & Deploy:**
- Root Directory: `astrader-backend`
- Watch Paths: `astrader-backend/**`

**Variables:**
```bash
# Copy-paste this entire block into Railway Variables
SUPABASE_URL=your_supabase_url
SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
SUPABASE_JWT_SECRET=your_jwt_secret
MONGO_URL=mongodb+srv://astrade_user:PASSWORD@cluster.mongodb.net/astrade?retryWrites=true&w=majority
DB_NAME=astrade
ZERODHA_API_KEY=your_zerodha_key
ZERODHA_ACCESS_TOKEN=your_zerodha_token
MARKET_DATA_PROVIDER=zerodha
ENVIRONMENT=production
CORS_ORIGINS=http://localhost:3000
DEFAULT_INTRADAY_MARGIN=0.20
DEFAULT_CARRYFORWARD_MARGIN=0.50
ADMIN_USERNAME=<set-a-unique-admin-username>
ADMIN_PASSWORD=<set-a-unique-strong-password>
JWT_SECRET_KEY=<generate-a-unique-random-secret>
```

### 2.3 Deploy & Get URL

```bash
# 1. Click Deploy (wait 3-5 min)
# 2. Settings → Networking → Generate Domain
# 3. Your URL: https://astrade-backend-production.up.railway.app
```

**Save this URL!** You'll need it in Step 3.

### 2.4 Quick Test

```bash
curl https://your-railway-url.up.railway.app/api/health
# Should return: {"status":"healthy"}
```

---

## Step 3: Vercel Frontend (10 minutes)

### 3.1 Create Project

```bash
# 1. Go to: https://vercel.com
# 2. Add New → Project
# 3. Import astrade-src-cl repo
```

### 3.2 Configure

**Root Directory:**
- Set to: `astrader-frontend`

**Environment Variables:**
```bash
# Copy-paste this entire block into Vercel Environment Variables
NODE_ENV=production
NEXT_PUBLIC_BASE_URL=https://your-app.vercel.app
# API origin; /api is added automatically (an existing /api suffix is also accepted)
NEXT_PUBLIC_API_URL=https://your-railway-url.up.railway.app
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
NEXT_PUBLIC_FINNHUB_API_KEY=your_finnhub_key
FINNHUB_API_KEY=your_finnhub_key
NODEMAILER_EMAIL=your_email@gmail.com
NODEMAILER_PASSWORD=your_app_password
```

**Note:** For `NEXT_PUBLIC_BASE_URL`, use the actual Vercel URL you'll get after deployment (usually `your-app.vercel.app`)

### 3.3 Deploy

```bash
# Click Deploy (wait 2-4 min)
# Your URL: https://astrade.vercel.app
```

---

## Step 4: Connect Them (2 minutes)

Now update the backend CORS to allow your frontend:

### 4.1 Update Railway CORS

Go back to Railway → Variables → Edit `CORS_ORIGINS`:

```bash
CORS_ORIGINS=https://your-vercel-app.vercel.app,https://your-vercel-app-git-main.vercel.app
```

Railway will auto-redeploy (takes 1-2 min).

### 4.2 Verify Connection

Open browser console on your Vercel app:
```javascript
// No CORS errors should appear
// WebSocket should connect successfully
```

---

## Step 5: Test (3 minutes)

### ✓ Backend Tests

```bash
# Health check
curl https://your-railway-url.up.railway.app/api/health

# Check Zerodha connection (in Railway logs)
# Should see: "Zerodha authentication successful"
```

### ✓ Frontend Tests

1. Open `https://your-vercel-app.vercel.app`
2. Sign up for new account
3. Check if market data loads on home page
4. Go to `/trade/GOLD` and place test trade
5. Check `/positions` to see your trade

---

## Done! 🎉

Your ASTrade platform is now live!

- **Frontend**: https://your-vercel-app.vercel.app
- **Backend**: https://your-railway-url.up.railway.app
- **Database**: MongoDB Atlas

---

## What's Next?

### Optional: Set Up Inngest (for emails)

If you want welcome emails and daily news:

1. Go to https://www.inngest.com → Sign up
2. Create app: "ASTrade"
3. Get Event Key & Signing Key
4. Add to Vercel environment variables:
   ```
   INNGEST_EVENT_KEY=inngest-event-key-xxx
   INNGEST_SIGNING_KEY=signkey-prod-xxx
   ```
5. In Inngest dashboard → Sync → `https://your-vercel-app.vercel.app/api/inngest`

### Custom Domain (optional)

**Vercel:**
```bash
# Settings → Domains → Add your-domain.com
```

**Railway:**
```bash
# Settings → Networking → Custom Domain → api.your-domain.com
```

---

## Development Workflow

### Making Changes

```bash
# Make changes locally
git add .
git commit -m "feat: new feature"
git push origin main

# Both Railway and Vercel auto-deploy!
```

### Feature Branches

```bash
git checkout -b feature/new-feature
# Make changes
git push origin feature/new-feature

# Vercel creates preview URL automatically:
# https://astrade-git-feature-new-feature.vercel.app
```

---

## Troubleshooting

### Frontend can't reach backend
→ Check Railway `CORS_ORIGINS` includes your Vercel URL

### MongoDB connection fails
→ Check MongoDB Atlas Network Access allows 0.0.0.0/0

### Zerodha not connecting
→ Access tokens expire daily, update in Railway variables

### Build fails on Vercel
→ Make sure all `NEXT_PUBLIC_*` env vars are set

---

## Get Detailed Info

For comprehensive deployment guide: See `DEPLOYMENT.md`

For API documentation: See `astrader-backend/API_DOCS.md`

For development setup: See `README.md`

---

**Deploy Time**: ~30 minutes
**Monthly Cost**: $5-20 (Railway only, others free)
**Difficulty**: Easy

Good luck! 🚀
