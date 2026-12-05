# NyrPlay Google Apps Script OTP

Verifikasi 6 digit untuk sign in / sign up NyrPlay memakai `script.google.com`, sehingga layout form bisa tetap custom di jendela portrait.

## Deploy

1. Buka <https://script.google.com/home/create>, buat project baru.
2. Isi `Code.gs` dengan file ini dan `appsscript.json` dengan file di folder yang sama.
3. Di Project Settings, tambahkan Script Property:
   - `OTP_SECRET` = string acak panjang (rahasia; jangan taruh di frontend).
4. Deploy → **New deployment** → Web app:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Salin URL `https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`.
6. Di root project, isi `.env`:

```env
VITE_NYRPLAY_OTP_URL=https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec
```

7. Build ulang: `npm run build:desktop`.

## API

POST `application/x-www-form-urlencoded` / `text/plain` dengan body JSON:

```json
{ "action": "send", "email": "user@example.com", "purpose": "login" }
{ "action": "verify", "email": "user@example.com", "purpose": "login", "code": "123456" }
```

Response: `{ "ok": true, "message": "..." }` atau `{ "ok": false, "message": "..." }`.

Kode tersimpan sebagai hash SHA-256 di Script Properties, kedaluwarsa 5 menit, dengan cooldown 45 detik per email. Verifikasi memakai hash yang sama, jadi kode tidak disimpan plaintext.
