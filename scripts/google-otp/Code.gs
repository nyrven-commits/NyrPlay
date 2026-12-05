/**
 * NyrPlay OTP verification web app.
 * Deploy as a web app (Execute as: me, Who has access: Anyone),
 * then put the /macros/s/<id>/exec URL in VITE_NYRPLAY_OTP_URL.
 */

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 45 * 1000;

function doGet(e) {
  return jsonResponse({ ok: true, service: 'NyrPlay OTP', version: 1 });
}

function doOptions(e) {
  return jsonResponse({ ok: true });
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '');
    const email = String(body.email || '').trim().toLowerCase();
    const purpose = body.purpose === 'register' ? 'register' : 'login';

    if (!isValidEmail(email)) return jsonResponse({ ok: false, message: 'Invalid email address.' });

    if (action === 'send') return sendCode(email, purpose);
    if (action === 'verify') return verifyCode(email, purpose, String(body.code || '').trim());
    return jsonResponse({ ok: false, message: 'Unknown action.' });
  } catch (error) {
    return jsonResponse({ ok: false, message: 'OTP service error: ' + error.message });
  }
}

function sendCode(email, purpose) {
  const props = PropertiesService.getScriptProperties();
  const key = 'otp_' + digest(email + '|' + purpose);
  const previous = props.getProperty(key);
  if (previous) {
    try {
      const old = JSON.parse(previous);
      if (Date.now() - old.sentAt < OTP_COOLDOWN_MS) {
        return jsonResponse({ ok: false, message: 'Please wait before requesting another code.' });
      }
    } catch (ignored) {
      props.deleteProperty(key);
    }
  }

  const code = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
  props.setProperty(key, JSON.stringify({
    hash: digest(secret() + '|' + email + '|' + purpose + '|' + code),
    sentAt: Date.now(),
    expiresAt: Date.now() + OTP_TTL_MS,
  }));

  MailApp.sendEmail({
    to: email,
    subject: 'Kode verifikasi NyrPlay',
    body: 'Kode verifikasi NyrPlay kamu adalah ' + code + '. Kode berlaku selama 5 menit dan hanya bisa dipakai sekali. Jika kamu tidak meminta kode ini, abaikan email ini.',
    htmlBody: otpEmailHtml(code, email, purpose),
  });

  return jsonResponse({ ok: true, message: 'Six-digit code sent.' });
}

function verifyCode(email, purpose, code) {
  if (!/^\d{6}$/.test(code)) {
    return jsonResponse({ ok: false, message: 'Enter the 6-digit code.' });
  }

  const props = PropertiesService.getScriptProperties();
  const key = 'otp_' + digest(email + '|' + purpose);
  const raw = props.getProperty(key);
  if (!raw) return jsonResponse({ ok: false, message: 'No code was requested for this email.' });

  let record;
  try {
    record = JSON.parse(raw);
  } catch (error) {
    props.deleteProperty(key);
    return jsonResponse({ ok: false, message: 'Invalid code request. Please try again.' });
  }

  if (Date.now() > record.expiresAt) {
    props.deleteProperty(key);
    return jsonResponse({ ok: false, message: 'Code expired. Request a new one.' });
  }

  const expected = digest(secret() + '|' + email + '|' + purpose + '|' + code);
  if (expected !== record.hash) {
    return jsonResponse({ ok: false, message: 'Incorrect code. Try again.' });
  }

  props.deleteProperty(key);
  return jsonResponse({ ok: true, message: 'Code verified.' });
}

function otpEmailHtml(code, email, purpose) {
  const isRegister = purpose === 'register';
  const digits = String(code || '').padStart(6, '0').slice(0, 6).split('');
  const intro = isRegister
    ? 'Masukkan kode OTP 6 digit di bawah ini pada halaman registrasi untuk mengaktifkan akun dan mulai mendengarkan musik di NyrPlay.'
    : 'Masukkan kode OTP 6 digit di bawah ini pada halaman masuk untuk melanjutkan sesi NyrPlay kamu.';
  const securityNote = isRegister
    ? 'Jika kamu tidak merasa melakukan pendaftaran, abaikan email ini.'
    : 'Jika kamu tidak merasa melakukan proses masuk, abaikan email ini.';
  const safeEmail = escapeHtml(email);
  const greeting = escapeHtml(recipientName(email));
  const year = String(new Date().getFullYear());
  const digitCells = digits
    .map(function (digit) {
      return (
        '<td style="padding:0 4px;">' +
        '<div style="width:44px; height:54px; line-height:54px; text-align:center; background-color:#100D16; border:1.5px solid #7C3AED; border-radius:10px; font-family:\'SFMono-Regular\', Consolas, monospace; font-size:24px; font-weight:700; color:#FEF7FF;">' +
        escapeHtml(digit) +
        '</div>' +
        '</td>'
      );
    })
    .join('');

  return [
    '<!DOCTYPE html>',
    '<html lang="id">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<title>Kode Verifikasi OTP NyrPlay</title>',
    '</head>',
    '<body style="margin:0; padding:0; background-color:#0B0812; font-family:-apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Helvetica, Arial, sans-serif; color:#E8DFEE;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0B0812; padding:24px 12px;">',
    '<tr><td align="center">',
    '<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="max-width:560px; width:100%; background-color:#15121B; border:1px solid #37333E; border-radius:20px; overflow:hidden; box-shadow:0 24px 48px rgba(0,0,0,0.65);">',
    '<tr><td style="height:4px; background:linear-gradient(90deg, #7C3AED 0%, #A476FF 50%, #D2BBFF 100%); font-size:0; line-height:0;">&nbsp;</td></tr>',
    '<tr><td style="padding:28px 32px 20px 32px; border-bottom:1px solid #2C2833;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>',
    '<td align="left" valign="middle">',
    '<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>',
    '<td style="width:40px; height:40px; background-color:#261742; border:1px solid #7C3AED; border-radius:10px; text-align:center; vertical-align:middle; font-weight:800; font-size:18px; color:#D2BBFF; letter-spacing:-0.5px;">N</td>',
    '<td style="padding-left:12px;">',
    '<div style="font-size:18px; font-weight:700; color:#E8DFEE; letter-spacing:-0.3px; line-height:1.1;">NyrPlay</div>',
    '<div style="font-size:11px; font-family:\'SFMono-Regular\', Consolas, monospace; color:#A476FF; letter-spacing:0.8px; text-transform:uppercase; margin-top:2px;">Nyrven Desktop Audio</div>',
    '</td>',
    '</tr></table>',
    '</td>',
    '<td align="right" valign="middle">',
    '<span style="display:inline-block; padding:5px 10px; background-color:#261742; border:1px solid #523787; border-radius:999px; font-family:\'SFMono-Regular\', Consolas, monospace; font-size:10px; font-weight:600; color:#D2BBFF; letter-spacing:0.8px; text-transform:uppercase;">Security OTP</span>',
    '</td>',
    '</tr></table>',
    '</td></tr>',
    '<tr><td style="padding:28px 32px 12px 32px;">',
    '<p style="margin:0 0 8px 0; font-size:14px; font-weight:600; color:#D2BBFF;">Halo, ' + greeting + '</p>',
    '<h1 style="margin:0 0 12px 0; font-size:22px; font-weight:700; color:#FEF7FF; letter-spacing:-0.4px; line-height:1.3;">Verifikasi Akun NyrPlay Kamu</h1>',
    '<p style="margin:0; font-size:14px; color:#CCC3D8; line-height:1.6;">' + intro + '</p>',
    '<p style="margin:10px 0 0 0; font-size:12px; color:#958DA1; line-height:1.5;">Kode ini dikirim untuk <strong style="color:#E8DFEE;">' + safeEmail + '</strong>.</p>',
    '</td></tr>',
    '<tr><td style="padding:16px 32px 20px 32px;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#1D1A24; border:1px solid #37333E; border-radius:16px; padding:22px 16px;">',
    '<tr><td align="center" style="padding-bottom:14px;">',
    '<span style="font-family:\'SFMono-Regular\', Consolas, monospace; font-size:11px; color:#958DA1; letter-spacing:1.4px; text-transform:uppercase;">Kode Verifikasi 6 Digit</span>',
    '</td></tr>',
    '<tr><td align="center">',
    '<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>' + digitCells + '</tr></table>',
    '</td></tr>',
    '<tr><td align="center" style="padding-top:14px;">',
    '<span style="font-size:12px; color:#958DA1;">Berlaku selama <strong style="color:#F59E0B;">5 menit</strong> &bull; Sekali pakai</span>',
    '</td></tr>',
    '</table>',
    '</td></tr>',
    '<tr><td style="padding:0 32px 24px 32px;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#221E28; border-left:3px solid #7C3AED; border-radius:8px; padding:12px 14px;">',
    '<tr><td style="font-size:12px; color:#CCC3D8; line-height:1.5;">',
    '<strong style="color:#E8DFEE;">Catatan Keamanan:</strong> Jangan bagikan kode OTP ini kepada siapa pun, termasuk pihak NyrPlay. ' + securityNote,
    '</td></tr>',
    '</table>',
    '</td></tr>',
    '<tr><td style="padding:18px 32px; background-color:#100D16; border-top:1px solid #2C2833;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>',
    '<td align="left" style="font-family:\'SFMono-Regular\', Consolas, monospace; font-size:11px; color:#958DA1;">&copy; ' + year + ' NyrPlay &bull; v0.1.0 Desktop</td>',
    '<td align="right" style="font-family:\'SFMono-Regular\', Consolas, monospace; font-size:11px; color:#958DA1;">Automated Security Mailer</td>',
    '</tr></table>',
    '</td></tr>',
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('');
}

function recipientName(email) {
  const local = String(email || '')
    .split('@')[0]
    .replace(/[._\-+\d]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!local) return 'Nyrven';
  return local
    .slice(0, 32)
    .replace(/\b[a-z]/g, function (letter) {
      return letter.toUpperCase();
    });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}

function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function secret() {
  return PropertiesService.getScriptProperties().getProperty('OTP_SECRET') || 'nyrplay-local-secret';
}

function digest(value) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value)));
}
