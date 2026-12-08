import React from 'react';
import { motion } from 'motion/react';
import { IMAGES } from '../data/catalog';
import { useNyrPlay } from '../context/NyrPlayContext';
import { LiquidImage } from './Shimmer';
import { TierBadge } from './TierBadge';
import type { AppView, CollectionTab } from '../types/nyrplay';
import type { TranslationKey } from '../i18n/translations';

interface NavItem {
  id: string;
  view: AppView;
  settingsTab?: 'support';
  collectionTab?: CollectionTab;
  labelKey?: TranslationKey;
  label: string;
  icon: string;
  badgeDot?: boolean;
}

const DISCOVER_ITEMS: NavItem[] = [
  { id: 'home', view: 'home', labelKey: 'nav.home', label: 'Home', icon: 'home' },
  { id: 'search', view: 'search', labelKey: 'nav.search', label: 'Search', icon: 'search' },
  { id: 'community', view: 'community', labelKey: 'nav.community', label: 'Community', icon: 'forum', badgeDot: true },
];

const LIBRARY_ITEMS: NavItem[] = [
  { id: 'collection', view: 'collection', labelKey: 'nav.collection', label: 'Collection', icon: 'folder' },
  { id: 'artists', view: 'collection', collectionTab: 'Artists', label: 'Artists', icon: 'artist' },
  { id: 'playlists', view: 'playlists', labelKey: 'nav.playlists', label: 'Playlists', icon: 'queue_music' },
];

const SYSTEM_ITEMS: NavItem[] = [
  { id: 'settings', view: 'settings', labelKey: 'nav.settings', label: 'Settings', icon: 'settings' },
  { id: 'support', view: 'settings', settingsTab: 'support', label: 'Support Me', icon: 'volunteer_activism' },
];

export const Sidebar: React.FC = () => {
  const {
    activeView,
    settingsTab,
    collectionTab,
    navigate,
    sidebarCollapsed,
    setSidebarCollapsed,
    profile,
    resolvedTier,
    audio,
    t,
  } = useNyrPlay();

  const renderGroup = (title: string, items: NavItem[]) => (
    <div className="flex flex-col gap-1">
      {!sidebarCollapsed && (
        <span className="px-gutter-sm font-mono text-mono-sm text-light-outline dark:text-dark-outline uppercase">
          {title}
        </span>
      )}
      {items.map((item) => {
        const isActive =
          item.settingsTab === 'support'
            ? activeView === 'settings' && settingsTab === 'support'
            : item.view === 'settings'
              ? activeView === 'settings' && settingsTab !== 'support'
              : item.view === 'collection'
                ? activeView === 'collection' &&
                  (item.collectionTab ? collectionTab === item.collectionTab : collectionTab !== 'Artists')
                : activeView === item.view;
        return (
          <motion.button
            key={item.id}
            type="button"
            title={item.label}
            aria-current={isActive ? 'page' : undefined}
            whileHover={{ x: sidebarCollapsed ? 0 : 2 }}
            whileTap={{ scale: 0.97 }}
            onClick={() =>
              item.settingsTab
                ? navigate(item.view, { settingsTab: item.settingsTab })
                : item.view === 'settings'
                  ? navigate('settings', { settingsTab: settingsTab === 'support' ? 'appearance' : settingsTab })
                  : item.collectionTab
                    ? navigate(item.view, { collectionTab: item.collectionTab })
                    : item.view === 'collection' && collectionTab === 'Artists'
                      ? navigate('collection', { collectionTab: 'All Songs' })
                      : navigate(item.view)
            }
            className={`relative flex items-center ${
              sidebarCollapsed ? 'justify-center px-0' : item.badgeDot ? 'justify-between px-4' : 'px-4'
            } gap-gutter-md py-2 rounded-lg font-label text-label-lg transition-colors duration-instant-feedback ${
              isActive
                ? 'text-dark-on-primary-container'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/5 dark:hover:bg-dark-surface-container-high/50'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId="sidebarActivePill"
                transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                className="absolute inset-0 rounded-lg bg-dark-primary-container/90 border border-white/15 shadow-lg -z-10"
              />
            )}
            <div className="flex items-center gap-gutter-md min-w-0">
              <span
                className={`material-symbols-outlined text-title-lg shrink-0 ${
                  isActive ? 'material-symbols-filled' : ''
                }`}
              >
                {item.icon}
              </span>
              {!sidebarCollapsed && (
                <span className="truncate">{item.labelKey ? t(item.labelKey) : item.label}</span>
              )}
            </div>
            {!sidebarCollapsed && item.badgeDot && (
              <span className="w-2 h-2 rounded-full bg-success shrink-0" />
            )}
          </motion.button>
        );
      })}
    </div>
  );

  return (
    <aside
      className={`fixed top-5 left-5 bottom-32 z-30 rounded-xl flex flex-col justify-between liquid-glass border border-white/15 py-4 overflow-y-auto overflow-x-hidden transition-all duration-page-transition ease-page-transition ${
        sidebarCollapsed ? 'w-20 px-3' : 'w-64 px-4'
      }`}
    >
      <div className="flex flex-col gap-4">
        {/* Brand Header + Collapse Toggle */}
        <div
          className={`flex items-center gap-2.5 pb-3 border-b border-black/10 dark:border-white/10 ${
            sidebarCollapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          <motion.button
            whileTap={{ scale: 0.96 }}
            type="button"
            title={sidebarCollapsed ? 'Expand sidebar' : 'NyrPlay'}
            onClick={() => {
              if (sidebarCollapsed) setSidebarCollapsed(false);
              else navigate('home');
            }}
            className={`flex items-center gap-3 min-w-0 ${
              sidebarCollapsed ? 'justify-center' : 'flex-1 text-left'
            }`}
          >
            <div className="w-10 h-10 rounded-lg bg-dark-primary-container/25 border border-dark-primary/40 flex items-center justify-center shrink-0">
              <img src={IMAGES.logo} alt="NyrPlay logo" referrerPolicy="no-referrer" className="w-6 h-6 object-contain" />
            </div>
            {!sidebarCollapsed && (
              <div className="flex flex-col min-w-0">
                <span className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface leading-none truncate">
                  NyrPlay
                </span>
              </div>
            )}
          </motion.button>
          {!sidebarCollapsed && (
            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.9 }}
              type="button"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              onClick={() => setSidebarCollapsed(true)}
              className="w-8 h-8 rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high/70 border border-black/10 dark:border-white/15 flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:border-dark-primary/50 shrink-0 transition-colors"
            >
              <span className="material-symbols-outlined text-title-md">chevron_left</span>
            </motion.button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav aria-label="Primary" className="flex flex-col gap-4">
          {renderGroup('Discover', DISCOVER_ITEMS)}
          {renderGroup('Library', LIBRARY_ITEMS)}
          {renderGroup('System', SYSTEM_ITEMS)}
        </nav>
      </div>

      {/* Bottom Audio Status + Profile Card */}
      <div className="flex flex-col gap-3 pt-4 border-t border-black/10 dark:border-white/10">
        {!sidebarCollapsed && (
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={() => navigate('settings', { settingsTab: 'audio' })}
            className="px-3.5 py-2.5 rounded-lg bg-light-surface-container-low/80 dark:bg-dark-surface-container-low/70 border border-black/10 dark:border-white/10 flex items-center justify-between gap-2.5 hover:border-dark-primary/40 transition-colors text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary shrink-0">
                graphic_eq
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                {audio.wasapiExclusive ? `${audio.sampleRate.split(' / ')[0]} • WASAPI` : `${audio.sampleRate.split(' / ')[0]} • Shared`}
              </span>
            </div>
            <span className="px-1.5 py-0.5 rounded-sm bg-dark-primary-container/30 font-mono text-mono-sm text-light-primary dark:text-dark-primary shrink-0">
              HI-RES
            </span>
          </motion.button>
        )}

        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
          type="button"
          title="Profile & Personalize"
          onClick={() => navigate('profile')}
          className={`flex items-center gap-3 p-2.5 rounded-lg border transition-colors text-left ${
            activeView === 'profile'
              ? 'bg-dark-primary-container/25 border-dark-primary/60'
              : 'bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/50 border-black/10 dark:border-white/10 hover:border-dark-primary/40'
          } ${sidebarCollapsed ? 'justify-center' : 'justify-between'}`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <LiquidImage
              src={profile.avatar}
              alt={profile.name}
              wrapperClassName="w-9 h-9 rounded-full border border-dark-primary/60 shrink-0"
              className="w-full h-full object-cover"
            />
            {!sidebarCollapsed && (
              <div className="flex flex-col min-w-0 gap-1">
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {profile.name}
                </span>
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-[10.5px] text-warning shrink-0">
                    {profile.streakDays}d
                  </span>
                  <TierBadge
                    tier={resolvedTier.tier.label}
                    isAdmin={resolvedTier.isAdmin}
                    size="xs"
                  />
                </div>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <span className="material-symbols-outlined text-title-md text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
              chevron_right
            </span>
          )}
        </motion.button>
      </div>
    </aside>
  );
};
