# Mac Mini RTS Sync

Sync Mengantar RTS langsung dari Mac Mini ke Supabase. Pindah dari Vercel cron karena Hobby plan cap function duration di 60s — full 60d range bisa lebih lama dari itu. Mac Mini ga ada timeout, jadi cocok buat backfill range lebih luas.

Vercel cron tetap jalan sebagai backup (handle 48h fresh window di plan Hobby).

## Setup di Mac Mini

1. Clone repo:
   ```bash
   cd ~/Documents
   git clone https://github.com/akmaldyant-create/stockpilotjawani.git
   cd stockpilotjawani
   ```

2. Install dependency + generate Prisma client:
   ```bash
   npm install
   npx prisma generate
   ```

3. Setup env. Copy `.env` + `.env.local` dari dev machine ke repo root. Required vars:
   ```
   DATABASE_URL=postgres://...      # Supabase pooler URL — biasanya di .env
   MENGANTAR_API_KEY=API-...        # di .env.local
   MENGANTAR_BASE_URL=https://api-public.mengantar.com
   FONNTE_API_TOKEN=...             # untuk error notif WA, di .env.local
   ```
   Plist pakai dua `--env-file` flags untuk load dua file.

   **WA notif:** kalau sync crash, script kirim WA ke `6281388309274` via Fonnte.
   Hardcoded di `rts-sync.ts` — ganti target di sana kalau perlu.

4. Install plist:
   ```bash
   cp scripts/mac-sync/com.tama.stockpilot-rts-sync.plist ~/Library/LaunchAgents/
   launchctl load ~/Library/LaunchAgents/com.tama.stockpilot-rts-sync.plist
   ```

5. Test manual:
   ```bash
   launchctl start com.tama.stockpilot-rts-sync
   tail -f ~/Library/Logs/stockpilot-rts-sync.stdout.log
   ```

## Schedule

Jalan harian **06:00 WIB** (sebelum Vercel cron yang jadwalnya 07:00 WIB).

## Logs

- stdout: `~/Library/Logs/stockpilot-rts-sync.stdout.log`
- stderr: `~/Library/Logs/stockpilot-rts-sync.stderr.log`

## Update

Repo update manual:
```bash
cd ~/Documents/stockpilotjawani
git pull
npm install        # kalau package.json berubah
npx prisma generate # kalau schema berubah
```

## Uninstall

```bash
launchctl unload ~/Library/LaunchAgents/com.tama.stockpilot-rts-sync.plist
rm ~/Library/LaunchAgents/com.tama.stockpilot-rts-sync.plist
```
