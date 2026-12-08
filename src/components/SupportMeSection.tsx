import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import qrisQrImg from '../assets/images/donate/qris-qr.png';
import paypalQrImg from '../assets/images/donate/paypal-qr.png';
import sociabuzzQrImg from '../assets/images/donate/sociabuzz-qr.png';
import { useNyrPlay } from '../context/NyrPlayContext';
import { openExternal } from '../lib/desktop';
import { buildPayPalDonationUrl, formatDisplayUrl, SUPPORT_CONFIG } from '../lib/supportConfig';

type DonationPlatform = 'qris' | 'sociabuzz' | 'paypal';
type SociaBuzzTierId = 'coffee' | 'hires' | 'patron';
type PayPalPreset = 3 | 5 | 10 | 25 | 'custom';

const QRIS_METHODS = [
  'DANA',
  'GoPay',
  'OVO',
  'ShopeePay',
  'LinkAja',
  'BCA Mobile',
  "Livin'",
  'BRImo',
  'SeaBank',
  'Semua Bank QRIS',
];

const SOCIABUZZ_TIERS: {
  id: SociaBuzzTierId;
  label: string;
  amountLabel: string;
  icon: string;
  popular?: boolean;
}[] = [
  { id: 'coffee', label: 'Kopi Begadang', amountLabel: 'Rp 15.000', icon: 'local_cafe' },
  { id: 'hires', label: 'Hi-Res Booster', amountLabel: 'Rp 50.000', icon: 'graphic_eq', popular: true },
  { id: 'patron', label: 'Studio Patron', amountLabel: 'Rp 150.000', icon: 'workspace_premium' },
];

const SOCIABUZZ_METHODS = [
  'QRIS',
  'GoPay',
  'OVO',
  'DANA',
  'ShopeePay',
  'LinkAja',
  'Virtual Account',
  'Kartu Kredit',
];

const PAYPAL_PRESETS: { id: PayPalPreset; label: string }[] = [
  { id: 3, label: '$3' },
  { id: 5, label: '$5' },
  { id: 10, label: '$10' },
  { id: 25, label: '$25' },
  { id: 'custom', label: 'Custom' },
];

const PAYPAL_METHODS = ['PayPal Balance', 'Visa', 'Mastercard', 'Debit / Credit Card'];

const FUND_ALLOCATIONS = [
  {
    icon: 'graphic_eq',
    title: 'Audio & Karaoke AI',
    desc: 'Pengembangan DSP, Mix Engine, & dukungan pemrosesan Karaoke ONNX.',
  },
  {
    icon: 'lyrics',
    title: 'Lyrics & Cloud Sync',
    desc: 'Biaya operasional infrastruktur lirik, AI Worker, & sinkronisasi akun.',
  },
  {
    icon: 'verified_user',
    title: 'Desktop Release & Signing',
    desc: 'Build installer Windows/macOS yang bersih, cepat, dan bebas iklan.',
  },
];

const SociaBuzzIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M13.2 2.5L5.5 13.1h5.6l-1.1 8.4 8.5-11.2h-5.6l.3-7.8Z"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
  </svg>
);

const PayPalIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M7.6 19.5H4.9a.7.7 0 0 1-.69-.82L6.4 5.4A1 1 0 0 1 7.38 4.5h5.2c2.9 0 4.65 1.37 4.2 4.18-.44 2.7-2.45 4.15-5.32 4.15H9.3l-.92 5.95a.8.8 0 0 1-.78.72Z"
      fill="currentColor"
      opacity="0.92"
    />
    <path
      d="M11.1 20.5H8.8a.6.6 0 0 1-.59-.7l.55-3.5h2.2c2.85 0 4.78-1.28 5.26-3.95.28 1.97-.97 4.65-4.32 4.65h-1.6l-.52 2.9a.65.65 0 0 1-.64.6Z"
      fill="currentColor"
      opacity="0.55"
    />
  </svg>
);

export const SupportMeSection: React.FC = () => {
  const { navigate, pushToast } = useNyrPlay();

  const [activePlatform, setActivePlatform] = useState<DonationPlatform>('qris');
  const [qrZoomOpen, setQrZoomOpen] = useState(false);
  const [selectedSociaBuzzTier, setSelectedSociaBuzzTier] = useState<SociaBuzzTierId>('hires');
  const [paypalPreset, setPaypalPreset] = useState<PayPalPreset>(5);
  const [customUsdInput, setCustomUsdInput] = useState('15');

  useEffect(() => {
    if (!qrZoomOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setQrZoomOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qrZoomOpen]);

  const activeSociaBuzzTier =
    SOCIABUZZ_TIERS.find((t) => t.id === selectedSociaBuzzTier) ?? SOCIABUZZ_TIERS[1];

  const selectedUsdAmount = useMemo(() => {
    if (paypalPreset !== 'custom') return paypalPreset;
    const parsed = Number(customUsdInput.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 1) return undefined;
    return Math.round(parsed * 100) / 100;
  }, [paypalPreset, customUsdInput]);

  const paypalCheckoutUrl = useMemo(
    () => buildPayPalDonationUrl(SUPPORT_CONFIG.paypal.url, selectedUsdAmount),
    [selectedUsdAmount]
  );

  const formattedUsdLabel = selectedUsdAmount
    ? `$${Number.isInteger(selectedUsdAmount) ? selectedUsdAmount : selectedUsdAmount.toFixed(2)}`
    : '';

  const copyText = async (value: string, title: string, detail?: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      pushToast(title, detail ?? value, 'info');
    } catch {
      pushToast('Salin Teks Gagal', value, 'warning');
    }
  };

  const handleOpenSociaBuzz = () => {
    pushToast(
      'Membuka SociaBuzz',
      `Referensi ${activeSociaBuzzTier.amountLabel} — lanjutkan pembayaran di browser.`,
      'success'
    );
    void openExternal(SUPPORT_CONFIG.sociabuzz.url);
  };

  const handleOpenPayPal = () => {
    pushToast(
      'Membuka PayPal',
      formattedUsdLabel
        ? `Checkout ${formattedUsdLabel} USD dibuka di browser.`
        : 'Halaman donasi PayPal dibuka di browser.',
      'success'
    );
    void openExternal(paypalCheckoutUrl);
  };

  const qrStageMeta = {
    qris: {
      title: 'Scan QRIS',
      img: qrisQrImg,
      alt: `QRIS ${SUPPORT_CONFIG.qris.accountName}`,
      darkSurface: false,
      captionTitle: SUPPORT_CONFIG.qris.accountName,
      captionSub: `NMID: ${SUPPORT_CONFIG.qris.nmid}`,
      copyValue: SUPPORT_CONFIG.qris.nmid,
      copyLabel: 'Salin NMID',
      copyToast: 'NMID QRIS Disalin',
    },
    sociabuzz: {
      title: 'Scan QR SociaBuzz',
      img: sociabuzzQrImg,
      alt: 'QR Code tautan SociaBuzz NyrPlay',
      darkSurface: true,
      captionTitle: formatDisplayUrl(SUPPORT_CONFIG.sociabuzz.url),
      captionSub: 'Scan dengan kamera HP untuk langsung membuka halaman SociaBuzz',
      copyValue: SUPPORT_CONFIG.sociabuzz.url,
      copyLabel: 'Salin Link SociaBuzz',
      copyToast: 'Link SociaBuzz Disalin',
    },
    paypal: {
      title: 'Scan QR PayPal',
      img: paypalQrImg,
      alt: `PayPal QR ${SUPPORT_CONFIG.paypal.accountName}`,
      darkSurface: false,
      captionTitle: SUPPORT_CONFIG.paypal.accountName,
      captionSub: 'Scan melalui aplikasi PayPal',
      copyValue: paypalCheckoutUrl,
      copyLabel: 'Salin Link PayPal',
      copyToast: 'Link PayPal Disalin',
    },
  }[activePlatform];

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Hero Banner */}
      <div className="p-6 lg:p-7 rounded-2xl liquid-glass border border-white/15 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl opacity-80"
          style={{
            background:
              'radial-gradient(circle, color-mix(in srgb, var(--nyr-accent, #7C3AED) 26%, transparent) 0%, transparent 72%)',
          }}
        />
        <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-6">
          <div className="flex items-start gap-4 max-w-2xl">
            <div
              className="w-14 h-14 rounded-2xl border flex items-center justify-center shrink-0 shadow-inner"
              style={{
                background: 'color-mix(in srgb, var(--nyr-accent, #7C3AED) 18%, transparent)',
                borderColor: 'color-mix(in srgb, var(--nyr-accent-glow, #A476FF) 38%, transparent)',
              }}
            >
              <span className="material-symbols-outlined material-symbols-filled text-headline-md text-light-primary dark:text-dark-primary">
                volunteer_activism
              </span>
            </div>
            <div className="flex flex-col gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-dark-primary-container/20 border border-dark-primary/30 font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                  100% Indie &amp; Ad-Free
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Direct Creator Support
                </span>
              </div>
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Support NyrPlay Development
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                NyrPlay dibangun secara independen tanpa iklan dan tanpa paywall kualitas audio. Pilih jalur donasi termudah bagimu melalui{' '}
                <span className="text-light-on-surface dark:text-dark-on-surface font-medium">QRIS</span>,{' '}
                <span className="text-light-on-surface dark:text-dark-on-surface font-medium">SociaBuzz</span>, atau{' '}
                <span className="text-light-on-surface dark:text-dark-on-surface font-medium">PayPal</span>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap xl:flex-col items-start xl:items-end gap-2 shrink-0">
            {[
              { icon: 'block', label: 'Zero Ads Forever' },
              { icon: 'high_quality', label: 'No Audio Paywall' },
              { icon: 'code', label: '100% Independent' },
            ].map((item) => (
              <span
                key={item.label}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 font-label text-label-sm text-light-on-surface dark:text-dark-on-surface"
              >
                <span className="material-symbols-outlined text-label-md text-light-primary dark:text-dark-primary">
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* 3-Platform Interactive Selector Strip */}
      <div
        role="tablist"
        aria-label="Platform donasi"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3"
      >
        {/* Selector 1: QRIS */}
        <button
          type="button"
          role="tab"
          aria-selected={activePlatform === 'qris'}
          onClick={() => setActivePlatform('qris')}
          className={`relative p-4 rounded-2xl border text-left transition-all flex items-center gap-3.5 overflow-hidden ${
            activePlatform === 'qris'
              ? 'liquid-glass border-dark-primary/70 shadow-lg'
              : 'liquid-glass border-white/10 hover:border-white/25 opacity-80 hover:opacity-100'
          }`}
        >
          {activePlatform === 'qris' && (
            <motion.span
              layoutId="supportPlatformGlow"
              transition={{ type: 'spring', stiffness: 360, damping: 30 }}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-dark-primary-container/15"
            />
          )}
          <div className="relative z-10 w-11 h-11 rounded-xl bg-dark-primary-container/20 border border-dark-primary/35 flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-title-lg text-light-primary dark:text-dark-primary">
              qr_code_2
            </span>
          </div>
          <div className="relative z-10 flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                QRIS
              </span>
              <span className="px-2 py-0.5 rounded-full bg-dark-primary-container/25 font-mono text-[10px] text-light-primary dark:text-dark-primary shrink-0">
                Instan • ID
              </span>
            </div>
            <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
              Semua E-Wallet &amp; M-Banking
            </p>
          </div>
        </button>

        {/* Selector 2: SociaBuzz */}
        <button
          type="button"
          role="tab"
          aria-selected={activePlatform === 'sociabuzz'}
          onClick={() => setActivePlatform('sociabuzz')}
          className={`relative p-4 rounded-2xl border text-left transition-all flex items-center gap-3.5 overflow-hidden ${
            activePlatform === 'sociabuzz'
              ? 'liquid-glass border-emerald-400/70 shadow-lg'
              : 'liquid-glass border-white/10 hover:border-white/25 opacity-80 hover:opacity-100'
          }`}
        >
          {activePlatform === 'sociabuzz' && (
            <motion.span
              layoutId="supportPlatformGlow"
              transition={{ type: 'spring', stiffness: 360, damping: 30 }}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-emerald-500/12"
            />
          )}
          <div className="relative z-10 w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center shrink-0 text-emerald-500 dark:text-emerald-300">
            <SociaBuzzIcon className="w-5 h-5" />
          </div>
          <div className="relative z-10 flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                SociaBuzz
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 font-mono text-[10px] text-emerald-600 dark:text-emerald-300 shrink-0">
                Link &amp; QR
              </span>
            </div>
            <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
              IDR &amp; Multi-Currency + Pesan
            </p>
          </div>
        </button>

        {/* Selector 3: PayPal */}
        <button
          type="button"
          role="tab"
          aria-selected={activePlatform === 'paypal'}
          onClick={() => setActivePlatform('paypal')}
          className={`relative p-4 rounded-2xl border text-left transition-all flex items-center gap-3.5 overflow-hidden ${
            activePlatform === 'paypal'
              ? 'liquid-glass border-sky-400/70 shadow-lg'
              : 'liquid-glass border-white/10 hover:border-white/25 opacity-80 hover:opacity-100'
          }`}
        >
          {activePlatform === 'paypal' && (
            <motion.span
              layoutId="supportPlatformGlow"
              transition={{ type: 'spring', stiffness: 360, damping: 30 }}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-sky-500/12"
            />
          )}
          <div className="relative z-10 w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center shrink-0 text-sky-500 dark:text-sky-300">
            <PayPalIcon className="w-5 h-5" />
          </div>
          <div className="relative z-10 flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                PayPal
              </span>
              <span className="px-2 py-0.5 rounded-full bg-sky-500/15 font-mono text-[10px] text-sky-600 dark:text-sky-300 shrink-0">
                Global • USD
              </span>
            </div>
            <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
              PayPal Balance &amp; Kartu
            </p>
          </div>
        </button>
      </div>

      {/* Interactive Split Stage */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activePlatform}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-stretch"
        >
          {/* Left Panel (7 cols): Platform Details & Actions */}
          <div className="xl:col-span-7 p-6 rounded-2xl liquid-glass border border-white/15 flex flex-col justify-between gap-5 relative overflow-hidden">
            {activePlatform === 'qris' && (
              <>
                <div className="flex flex-col gap-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-dark-primary-container/20 border border-dark-primary/35 flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-headline-sm text-light-primary dark:text-dark-primary">
                          qr_code_2
                        </span>
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface leading-tight">
                          QRIS
                        </h3>
                        <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          Scan dari semua aplikasi pembayaran Indonesia tanpa login tambahan
                        </p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-dark-primary-container/20 border border-dark-primary/35 font-mono text-mono-sm text-light-primary dark:text-dark-primary shrink-0">
                      DANA Bisnis • QRIS Nasional
                    </span>
                  </div>

                  {/* Merchant Verification Card */}
                  <div className="p-4 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Atas Nama (AN)
                      </span>
                      <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {SUPPORT_CONFIG.qris.accountName}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 sm:border-l sm:border-black/10 sm:dark:border-white/10 sm:pl-3.5">
                      <div className="flex flex-col gap-1 min-w-0">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          NMID Merchant
                        </span>
                        <span className="font-mono text-mono-md font-semibold text-light-primary dark:text-dark-primary truncate">
                          {SUPPORT_CONFIG.qris.nmid}
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label="Salin NMID QRIS"
                        onClick={() =>
                          void copyText(
                            SUPPORT_CONFIG.qris.nmid,
                            'NMID QRIS Disalin',
                            SUPPORT_CONFIG.qris.nmid
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 hover:border-dark-primary/45 font-label text-label-sm text-light-primary dark:text-dark-primary inline-flex items-center gap-1 shrink-0 transition-colors"
                      >
                        <span className="material-symbols-outlined text-label-md">content_copy</span>
                        <span>Salin</span>
                      </button>
                    </div>
                  </div>

                  {/* Supported Indonesian E-Wallet & Banks */}
                  <div className="flex flex-col gap-2">
                    <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Didukung Oleh
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {QRIS_METHODS.map((method) => (
                        <span
                          key={method}
                          className="px-2.5 py-1 rounded-md bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        >
                          {method}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* 3-step guide */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      {
                        step: '01',
                        title: 'Buka Aplikasi',
                        desc: 'Pilih menu Scan / QRIS di e-wallet atau mobile banking.',
                      },
                      {
                        step: '02',
                        title: 'Cek Penerima',
                        desc: `Pastikan tertera ${SUPPORT_CONFIG.qris.accountName}.`,
                      },
                      {
                        step: '03',
                        title: 'Isi Nominal',
                        desc: 'Nominal bebas sesuai keikhlasan & konfirmasi bayar.',
                      },
                    ].map((s) => (
                      <div
                        key={s.step}
                        className="p-3 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/55 border border-black/10 dark:border-white/10 flex flex-col gap-1"
                      >
                        <span className="font-mono text-[10px] font-semibold text-light-primary dark:text-dark-primary">
                          LANGKAH {s.step}
                        </span>
                        <span className="font-title text-label-lg text-light-on-surface dark:text-dark-on-surface">
                          {s.title}
                        </span>
                        <span className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                          {s.desc}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-black/10 dark:border-white/10">
                  <motion.button
                    whileTap={{ scale: 0.985 }}
                    type="button"
                    onClick={() => setQrZoomOpen(true)}
                    className="flex-1 min-w-[200px] py-3 px-5 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-lg font-semibold hover:brightness-110 transition-all inline-flex items-center justify-center gap-2 shadow-lg"
                  >
                    <span className="material-symbols-outlined text-title-md">zoom_in</span>
                    <span>Perbesar QRIS</span>
                  </motion.button>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        SUPPORT_CONFIG.qris.nmid,
                        'NMID QRIS Disalin',
                        `${SUPPORT_CONFIG.qris.accountName} • ${SUPPORT_CONFIG.qris.nmid}`
                      )
                    }
                    className="py-3 px-5 rounded-full bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 hover:border-dark-primary/50 font-label text-label-md text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <span className="material-symbols-outlined text-title-md">content_copy</span>
                    <span>Salin NMID</span>
                  </button>
                </div>
              </>
            )}

            {activePlatform === 'sociabuzz' && (
              <>
                <div className="flex flex-col gap-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center shrink-0 text-emerald-500 dark:text-emerald-300">
                        <SociaBuzzIcon className="w-6 h-6" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface leading-tight">
                          SociaBuzz
                        </h3>
                        <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          Dukungan lokal &amp; internasional dengan catatan pesan dukungan
                        </p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 font-mono text-mono-sm text-emerald-600 dark:text-emerald-300 shrink-0">
                      Indonesia &amp; Global
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {SOCIABUZZ_METHODS.map((method) => (
                      <span
                        key={method}
                        className="px-2.5 py-1 rounded-md bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      >
                        {method}
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Referensi Nominal Cepat (IDR)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {SOCIABUZZ_TIERS.map((tier) => {
                        const active = selectedSociaBuzzTier === tier.id;
                        return (
                          <button
                            key={tier.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSelectedSociaBuzzTier(tier.id)}
                            className={`p-3 rounded-xl border text-left transition-all flex flex-col gap-1.5 ${
                              active
                                ? 'bg-emerald-500/15 border-emerald-400/60 shadow-md'
                                : 'bg-black/5 dark:bg-dark-surface-container-low/65 border-black/10 dark:border-white/10 hover:border-emerald-400/35'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`material-symbols-outlined text-title-md ${
                                  active
                                    ? 'text-emerald-500 dark:text-emerald-300'
                                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                                }`}
                              >
                                {tier.icon}
                              </span>
                              {tier.popular && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 font-mono text-[10px] text-emerald-600 dark:text-emerald-300">
                                  Popular
                                </span>
                              )}
                            </div>
                            <p className="font-mono text-mono-md font-semibold text-light-on-surface dark:text-dark-on-surface">
                              {tier.amountLabel}
                            </p>
                            <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                              {tier.label}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                    <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Nominal &amp; pesan dukungan dikonfirmasi langsung di halaman checkout SociaBuzz, atau scan QR di kanan dari HP.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-3 pt-2 border-t border-black/10 dark:border-white/10">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10">
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {formatDisplayUrl(SUPPORT_CONFIG.sociabuzz.url)}
                    </span>
                    <button
                      type="button"
                      aria-label="Salin link SociaBuzz"
                      onClick={() =>
                        void copyText(
                          SUPPORT_CONFIG.sociabuzz.url,
                          'Link SociaBuzz Disalin',
                          formatDisplayUrl(SUPPORT_CONFIG.sociabuzz.url)
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md hover:bg-black/10 dark:hover:bg-white/10 font-label text-label-sm text-emerald-600 dark:text-emerald-300 shrink-0 transition-colors"
                    >
                      <span className="material-symbols-outlined text-label-md">content_copy</span>
                      <span>Copy</span>
                    </button>
                  </div>

                  <motion.button
                    whileTap={{ scale: 0.985 }}
                    type="button"
                    onClick={handleOpenSociaBuzz}
                    className="w-full py-3 px-5 rounded-full bg-emerald-500 text-slate-950 font-label text-label-lg font-semibold hover:brightness-110 transition-all inline-flex items-center justify-center gap-2 shadow-lg"
                  >
                    <span>Buka Link SociaBuzz ({activeSociaBuzzTier.amountLabel})</span>
                    <span className="material-symbols-outlined text-title-md">open_in_new</span>
                  </motion.button>
                </div>
              </>
            )}

            {activePlatform === 'paypal' && (
              <>
                <div className="flex flex-col gap-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center shrink-0 text-sky-500 dark:text-sky-300">
                        <PayPalIcon className="w-6 h-6" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface leading-tight">
                          PayPal
                        </h3>
                        <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          Global checkout dalam USD via saldo PayPal atau kartu debit/kredit
                        </p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-400/30 font-mono text-mono-sm text-sky-600 dark:text-sky-300 shrink-0">
                      Global • USD
                    </span>
                  </div>

                  {/* PayPal Recipient Verification */}
                  <div className="px-4 py-3 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Atas Nama (AN)
                      </span>
                      <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                        {SUPPORT_CONFIG.paypal.accountName}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/15 font-mono text-[11px] text-sky-600 dark:text-sky-300">
                      <span className="material-symbols-outlined text-label-sm">verified</span>
                      <span>Verified PayPal.Me</span>
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {PAYPAL_METHODS.map((method) => (
                      <span
                        key={method}
                        className="px-2.5 py-1 rounded-md bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      >
                        {method}
                      </span>
                    ))}
                  </div>

                  {/* USD Amount Picker */}
                  <div className="flex flex-col gap-2.5">
                    <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Pilih Nominal (USD)
                    </span>
                    <div className="grid grid-cols-5 gap-2">
                      {PAYPAL_PRESETS.map((preset) => {
                        const active = paypalPreset === preset.id;
                        return (
                          <button
                            key={String(preset.id)}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setPaypalPreset(preset.id)}
                            className={`py-2.5 px-2 rounded-xl border font-mono text-mono-sm transition-all text-center ${
                              active
                                ? 'bg-sky-500/20 border-sky-400/65 text-sky-700 dark:text-sky-200 font-semibold shadow-md'
                                : 'bg-black/5 dark:bg-dark-surface-container-low/65 border-black/10 dark:border-white/10 text-light-on-surface dark:text-dark-on-surface hover:border-sky-400/35'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    {paypalPreset === 'custom' ? (
                      <div className="flex items-center gap-2.5 pt-0.5">
                        <span className="px-3 py-2 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/10 font-mono text-mono-sm text-sky-600 dark:text-sky-300">
                          USD $
                        </span>
                        <input
                          type="number"
                          min={1}
                          step="1"
                          inputMode="decimal"
                          value={customUsdInput}
                          onChange={(e) => setCustomUsdInput(e.target.value)}
                          placeholder="15"
                          aria-label="Nominal donasi PayPal dalam USD"
                          className="flex-1 px-3.5 py-2 rounded-lg bg-black/5 dark:bg-dark-surface-container-low/80 border border-black/10 dark:border-white/15 font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface focus:border-sky-400 focus:outline-none"
                        />
                      </div>
                    ) : (
                      <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Link PayPal.me otomatis mengisi nominal pilihanmu saat halaman checkout terbuka, atau scan QR di kanan lewat aplikasi PayPal.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-3 pt-2 border-t border-black/10 dark:border-white/10">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10">
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {formatDisplayUrl(paypalCheckoutUrl)}
                    </span>
                    <button
                      type="button"
                      aria-label="Salin link PayPal"
                      onClick={() =>
                        void copyText(
                          paypalCheckoutUrl,
                          'Link PayPal Disalin',
                          formatDisplayUrl(paypalCheckoutUrl)
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md hover:bg-black/10 dark:hover:bg-white/10 font-label text-label-sm text-sky-600 dark:text-sky-300 shrink-0 transition-colors"
                    >
                      <span className="material-symbols-outlined text-label-md">content_copy</span>
                      <span>Copy</span>
                    </button>
                  </div>

                  <motion.button
                    whileTap={{ scale: 0.985 }}
                    type="button"
                    onClick={handleOpenPayPal}
                    className="w-full py-3 px-5 rounded-full bg-sky-400 text-slate-950 font-label text-label-lg font-semibold hover:brightness-110 transition-all inline-flex items-center justify-center gap-2 shadow-lg"
                  >
                    <span>
                      {formattedUsdLabel ? `Donate ${formattedUsdLabel} via PayPal` : 'Donate via PayPal'}
                    </span>
                    <span className="material-symbols-outlined text-title-md">open_in_new</span>
                  </motion.button>
                </div>
              </>
            )}
          </div>

          {/* Right Panel (5 cols): Scannable QR Stage */}
          <div className="xl:col-span-5 p-6 rounded-2xl liquid-glass border border-white/15 flex flex-col items-center justify-between text-center gap-4">
            <div className="w-full flex items-center justify-between gap-2">
              <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                {qrStageMeta.title}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Klik untuk perbesar
              </span>
            </div>

            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              onClick={() => setQrZoomOpen(true)}
              aria-label={`Perbesar ${qrStageMeta.title}`}
              className={`group relative w-full max-w-[240px] aspect-square p-3 rounded-2xl shadow-xl border transition-all flex items-center justify-center ${
                qrStageMeta.darkSurface
                  ? 'bg-[#0B1318] border-emerald-400/35 hover:border-emerald-400/70'
                  : 'bg-white border-black/10 hover:border-dark-primary/50'
              }`}
            >
              <img
                src={qrStageMeta.img}
                alt={qrStageMeta.alt}
                className="w-full h-full object-contain rounded-xl select-none"
              />
              <span className="pointer-events-none absolute bottom-2.5 right-2.5 w-8 h-8 rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-sm">
                <span className="material-symbols-outlined text-title-md">zoom_in</span>
              </span>
            </motion.button>

            <div className="flex flex-col items-center gap-1 min-w-0 w-full">
              <p className="font-title text-label-lg text-light-on-surface dark:text-dark-on-surface truncate max-w-full">
                {qrStageMeta.captionTitle}
              </p>
              <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-xs leading-relaxed">
                {qrStageMeta.captionSub}
              </p>
            </div>

            <div className="w-full grid grid-cols-2 gap-2.5 pt-2 border-t border-black/10 dark:border-white/10">
              <button
                type="button"
                onClick={() => setQrZoomOpen(true)}
                className="py-2 px-3 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 hover:border-dark-primary/45 font-label text-label-sm text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <span className="material-symbols-outlined text-label-md">zoom_in</span>
                <span>Perbesar QR</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    qrStageMeta.copyValue,
                    qrStageMeta.copyToast,
                    qrStageMeta.copyValue
                  )
                }
                className="py-2 px-3 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 hover:border-dark-primary/45 font-label text-label-sm text-light-primary dark:text-dark-primary inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <span className="material-symbols-outlined text-label-md">content_copy</span>
                <span>{qrStageMeta.copyLabel}</span>
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Bottom Transparency & Other Ways to Help */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-stretch">
        <div className="xl:col-span-7 p-6 rounded-2xl liquid-glass border border-white/15 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Ke Mana Dukunganmu Pergi
            </h3>
            <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              Transparansi Indie
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            {FUND_ALLOCATIONS.map((item) => (
              <div
                key={item.title}
                className="p-4 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/65 border border-black/10 dark:border-white/10 flex flex-col gap-2"
              >
                <div className="w-9 h-9 rounded-lg bg-dark-primary-container/20 border border-dark-primary/30 flex items-center justify-center">
                  <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary">
                    {item.icon}
                  </span>
                </div>
                <p className="font-title text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  {item.title}
                </p>
                <p className="font-body text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="xl:col-span-5 p-6 rounded-2xl liquid-glass border border-white/15 flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Cara Lain Membantu
            </h3>
            <p className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
              Belum sempat berdonasi? Membagikan NyrPlay atau mengirim masukan fitur di Community sudah sangat berarti.
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() =>
                void copyText(
                  SUPPORT_CONFIG.websiteUrl,
                  'Link NyrPlay Disalin — Terima kasih sudah berbagi!',
                  formatDisplayUrl(SUPPORT_CONFIG.websiteUrl)
                )
              }
              className="w-full px-4 py-2.5 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 hover:border-dark-primary/45 flex items-center justify-between gap-3 transition-colors text-left"
            >
              <span className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary">
                  share
                </span>
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Share NyrPlay
                </span>
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                nyrven.dev
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigate('community')}
              className="w-full px-4 py-2.5 rounded-xl bg-black/5 dark:bg-dark-surface-container-low/75 border border-black/10 dark:border-white/10 hover:border-dark-primary/45 flex items-center justify-between gap-3 transition-colors text-left"
            >
              <span className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary">
                  forum
                </span>
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Kirim Masukan di Community
                </span>
              </span>
              <span className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                arrow_forward
              </span>
            </button>

            <button
              type="button"
              onClick={() => void openExternal(SUPPORT_CONFIG.websiteUrl)}
              className="w-full px-4 py-2.5 rounded-xl bg-dark-primary-container/15 border border-dark-primary/30 hover:bg-dark-primary-container/25 flex items-center justify-between gap-3 transition-colors text-left"
            >
              <span className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary">
                  public
                </span>
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Kunjungi nyrven.dev
                </span>
              </span>
              <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary">
                open_in_new
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* QR Zoom Lightbox Modal (portaled to body so ancestor transforms never clip fixed overlay) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {qrZoomOpen && (
              <motion.div
                key="support-qr-lightbox"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setQrZoomOpen(false)}
                role="dialog"
                aria-modal="true"
                aria-label={qrStageMeta.title}
                className="fixed inset-0 z-[82] bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.94, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 8 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md p-6 rounded-2xl liquid-glass border border-white/20 shadow-2xl flex flex-col items-center text-center gap-4"
                >
                  <div className="w-full flex items-center justify-between gap-3">
                    <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                      {qrStageMeta.title}
                    </h3>
                    <button
                      type="button"
                      aria-label="Tutup tampilan QR"
                      onClick={() => setQrZoomOpen(false)}
                      className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                    >
                      <span className="material-symbols-outlined text-title-md">close</span>
                    </button>
                  </div>

                  <div
                    className={`w-72 h-72 sm:w-80 sm:h-80 p-4 rounded-2xl shadow-2xl border flex items-center justify-center ${
                      qrStageMeta.darkSurface
                        ? 'bg-[#0B1318] border-emerald-400/40'
                        : 'bg-white border-black/10'
                    }`}
                  >
                    <img
                      src={qrStageMeta.img}
                      alt={qrStageMeta.alt}
                      className="w-full h-full object-contain rounded-xl select-none"
                    />
                  </div>

                  <div className="flex flex-col items-center gap-1 min-w-0 w-full">
                    <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate max-w-full">
                      {qrStageMeta.captionTitle}
                    </p>
                    <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                      {qrStageMeta.captionSub}
                    </p>
                  </div>

                  <div className="w-full flex items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          qrStageMeta.copyValue,
                          qrStageMeta.copyToast,
                          qrStageMeta.copyValue
                        )
                      }
                      className="flex-1 py-2.5 px-4 rounded-full bg-dark-primary-container text-dark-on-primary-container font-label text-label-md font-semibold hover:brightness-110 inline-flex items-center justify-center gap-2 transition-all"
                    >
                      <span className="material-symbols-outlined text-label-lg">content_copy</span>
                      <span>{qrStageMeta.copyLabel}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQrZoomOpen(false)}
                      className="py-2.5 px-5 rounded-full bg-black/5 dark:bg-white/10 border border-black/10 dark:border-white/15 font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-black/10 dark:hover:bg-white/15 transition-colors"
                    >
                      Tutup
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
};
