import React, { useEffect, useRef, useState } from 'react';
import { audioManager } from '../audio/SoundSystem';
import {
  PRESET_PROFILE_AVATARS,
  cloudSyncManager,
  compressProfileImageFile,
  type CloudAuthSnapshot,
  type CloudSyncStats,
  type CloudUserProfile
} from '../sync/cloudSyncManager';
import { HigCloseButton } from './HigPrimitives';

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    google?: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    AppleID?: any;
  }
}

function getInitials(nameOrEmail: string): string {
  const clean = (nameOrEmail || '').trim();
  if (!clean) return 'R';
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function UserProfileAvatarButton({
  user,
  syncStatus,
  size = 34,
  onClick
}: {
  user: CloudUserProfile | null;
  syncStatus?: CloudAuthSnapshot['syncStatus'];
  size?: number;
  onClick: () => void;
}) {
  const avatarSrc = user?.avatarUrl || null;
  const initials = user ? getInitials(user.displayName || user.email) : '';

  return (
    <button
      type="button"
      onClick={onClick}
      title={user ? `Account (${user.displayName})` : 'Account & Cloud Sync'}
      aria-label={user ? `Account (${user.displayName})` : 'Account & Cloud Sync'}
      style={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: '50%',
        padding: 0,
        border: user
          ? '1.5px solid rgba(132, 169, 140, 0.65)'
          : '1px solid rgba(var(--lg-ink), 0.18)',
        background: user
          ? 'linear-gradient(145deg, rgba(132, 169, 140, 0.28), rgba(var(--lg-ink), 0.10))'
          : 'rgba(var(--lg-ink), 0.08)',
        color: 'var(--lg-label)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        flexShrink: 0,
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.14)',
        transition: 'transform 0.16s ease, border-color 0.18s ease'
      }}
    >
      <span
        style={{
          width: '100%',
          height: '100%',
          borderRadius: '50%',
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        {avatarSrc ? (
          <img
            src={avatarSrc}
            alt={user?.displayName || 'Profile'}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block'
            }}
          />
        ) : user ? (
          <span
            style={{
              fontSize: Math.round(size * 0.36),
              fontWeight: 700,
              letterSpacing: '-0.02em',
              color: 'var(--lg-label)'
            }}
          >
            {initials}
          </span>
        ) : (
          <svg
            width={Math.round(size * 0.56)}
            height={Math.round(size * 0.56)}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="8.2" r="3.6" />
            <path d="M5.2 19.4c1.6-3.1 4.1-4.6 6.8-4.6s5.2 1.5 6.8 4.6" />
          </svg>
        )}
      </span>

      {user && (
        <span
          style={{
            position: 'absolute',
            right: -1,
            bottom: -1,
            width: 10,
            height: 10,
            borderRadius: '50%',
            background:
              syncStatus === 'syncing'
                ? '#e6b455'
                : syncStatus === 'error'
                ? '#e06c60'
                : syncStatus === 'offline'
                ? '#9c958c'
                : '#48b868',
            border: '2px solid var(--lg-surface, #1c1815)',
            boxSizing: 'border-box'
          }}
        />
      )}
    </button>
  );
}

function loadExternalScriptOnce(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existing) {
      if (existing.dataset.loaded === '1') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load OAuth SDK.')), {
        once: true
      });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error('Failed to load OAuth SDK.'));
    document.head.appendChild(script);
  });
}

function formatRelativeSyncTime(ts: number | null): string {
  if (!ts) return 'Ready to sync';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 12) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function UserAccountModal({
  isOpen,
  isLight,
  uiPillBorder,
  authSnapshot,
  localCounts,
  onBackToSettings,
  onClose
}: {
  isOpen: boolean;
  isLight: boolean;
  uiPillBorder: string;
  authSnapshot: CloudAuthSnapshot;
  localCounts: { books: number; shelves: number; entries: number; sessions: number };
  onBackToSettings: () => void;
  onClose: () => void;
}) {
  if (!isOpen) return null;

  return (
    <UserAccountModalInner
      key={authSnapshot.user?.id || 'guest'}
      isLight={isLight}
      uiPillBorder={uiPillBorder}
      authSnapshot={authSnapshot}
      localCounts={localCounts}
      onBackToSettings={onBackToSettings}
      onClose={onClose}
    />
  );
}

function UserAccountModalInner({
  isLight,
  uiPillBorder,
  authSnapshot,
  localCounts,
  onBackToSettings,
  onClose
}: {
  isLight: boolean;
  uiPillBorder: string;
  authSnapshot: CloudAuthSnapshot;
  localCounts: { books: number; shelves: number; entries: number; sessions: number };
  onBackToSettings: () => void;
  onClose: () => void;
}) {
  const { user, syncStatus, lastSyncedAt, syncError, oauthConfig } = authSnapshot;

  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signup');
  const [displayName, setDisplayName] = useState<string>(() => user?.displayName || '');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [draftAvatar, setDraftAvatar] = useState<string | null>(
    () => user?.avatarUrl ?? PRESET_PROFILE_AVATARS[0].dataUrl
  );
  const [avatarExplicitlyChosen, setAvatarExplicitlyChosen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [feedbackTone, setFeedbackTone] = useState<'error' | 'ok' | 'info'>('info');
  const [cloudStats, setCloudStats] = useState<CloudSyncStats | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void cloudSyncManager.fetchCloudStats().then((stats) => {
      if (alive && stats) setCloudStats(stats);
    });
    return () => {
      alive = false;
    };
  }, [user, lastSyncedAt]);

  const handlePickPhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedbackMsg(null);
    try {
      const compressed = await compressProfileImageFile(file);
      setDraftAvatar(compressed);
      setAvatarExplicitlyChosen(true);
      if (user) {
        setIsBusy(true);
        await cloudSyncManager.updateProfile({ avatarUrl: compressed });
        setFeedbackTone('ok');
        setFeedbackMsg('Profile image updated.');
      }
    } catch (err) {
      setFeedbackTone('error');
      setFeedbackMsg(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSelectPresetAvatar = async (presetUrl: string) => {
    audioManager.playButtonHum();
    setDraftAvatar(presetUrl);
    setAvatarExplicitlyChosen(true);
    setFeedbackMsg(null);
    if (user) {
      setIsBusy(true);
      try {
        await cloudSyncManager.updateProfile({ avatarUrl: presetUrl });
        setFeedbackTone('ok');
        setFeedbackMsg('Profile image updated.');
      } catch (err) {
        setFeedbackTone('error');
        setFeedbackMsg(err instanceof Error ? err.message : 'Failed to save avatar.');
      } finally {
        setIsBusy(false);
      }
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    audioManager.playButtonHum();
    setFeedbackMsg(null);
    setIsBusy(true);
    try {
      if (authTab === 'signup') {
        await cloudSyncManager.registerWithEmail({
          email,
          password,
          displayName: displayName.trim() || email.split('@')[0] || 'Reader',
          avatarUrl: draftAvatar
        });
      } else {
        await cloudSyncManager.signInWithEmail({ email, password });
      }
    } catch (err) {
      setFeedbackTone('error');
      setFeedbackMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    audioManager.playButtonHum();
    setFeedbackMsg(null);
    const cfg = await cloudSyncManager.refreshOAuthConfig();
    if (!cfg.googleClientId) {
      setFeedbackTone('info');
      setFeedbackMsg('Google Sign-In is temporarily unavailable. Please use Email + Password.');
      return;
    }

    const chosenAvatarForOAuth =
      authTab === 'signup' && avatarExplicitlyChosen ? draftAvatar : null;

    // On iPhone / Android / iOS Home Screen Standalone PWA, use direct Authorization Code Redirect
    // so Safari popup blockers and ITP third-party cookie blocks NEVER interfere!
    const isStandalonePwa =
      typeof window !== 'undefined' &&
      (Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone) ||
        window.matchMedia?.('(display-mode: standalone)').matches);
    const isTouchMobile =
      typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

    if (isStandalonePwa || isTouchMobile) {
      setIsBusy(true);
      cloudSyncManager.startGoogleRedirectOAuth(cfg.googleClientId, chosenAvatarForOAuth);
      return;
    }

    // On Desktop browsers, open Google's OAuth 2.0 Account-Chooser Popup (with redirect fallback)
    setIsBusy(true);
    try {
      await loadExternalScriptOnce('https://accounts.google.com/gsi/client');
      if (!window.google?.accounts?.oauth2?.initCodeClient) {
        cloudSyncManager.startGoogleRedirectOAuth(cfg.googleClientId, chosenAvatarForOAuth);
        return;
      }
      const code = await new Promise<string>((resolve, reject) => {
        const client = window.google.accounts.oauth2.initCodeClient({
          client_id: cfg.googleClientId,
          scope: 'openid email profile',
          ux_mode: 'popup',
          select_account: true,
          callback: (resp: { code?: string; error?: string }) => {
            if (resp?.code) resolve(resp.code);
            else reject(new Error(resp?.error || 'Google Sign-In cancelled.'));
          },
          error_callback: (err: { message?: string; type?: string }) => {
            reject(new Error(err?.message || err?.type || 'Google Sign-In popup closed.'));
          }
        });
        client.requestCode();
      });
      await cloudSyncManager.signInWithGoogleCode(code, 'postmessage', chosenAvatarForOAuth);
    } catch (err) {
      setFeedbackTone('error');
      setFeedbackMsg(err instanceof Error ? err.message : 'Google Sign-In cancelled or failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAppleSignIn = async () => {
    audioManager.playButtonHum();
    setFeedbackMsg(null);
    const cfg = await cloudSyncManager.refreshOAuthConfig();
    if (!cfg.appleClientId) {
      setFeedbackTone('info');
      setFeedbackMsg(
        'Sign in with Apple requires an APPLE_CLIENT_ID Services ID on the Cloudflare Worker. You can create an account immediately with Email + Password above.'
      );
      return;
    }

    setIsBusy(true);
    try {
      await loadExternalScriptOnce(
        'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js'
      );
      if (!window.AppleID?.auth) {
        throw new Error('Apple Sign-In SDK unavailable.');
      }
      window.AppleID.auth.init({
        clientId: cfg.appleClientId,
        scope: 'name email',
        redirectURI: cfg.appleRedirectUri || window.location.origin + window.location.pathname,
        usePopup: true
      });
      const resp = await window.AppleID.auth.signIn();
      const idToken = resp?.authorization?.id_token;
      if (!idToken) {
        throw new Error('Apple Sign-In did not return an ID token.');
      }
      const fullName = [resp?.user?.name?.firstName, resp?.user?.name?.lastName]
        .filter(Boolean)
        .join(' ')
        .trim();
      await cloudSyncManager.signInWithAppleIdToken(
        idToken,
        fullName || displayName.trim() || undefined,
        authTab === 'signup' ? draftAvatar : undefined
      );
    } catch (err) {
      setFeedbackTone('error');
      setFeedbackMsg(err instanceof Error ? err.message : 'Apple Sign-In cancelled or failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveDisplayName = async () => {
    if (!user || !displayName.trim() || displayName.trim() === user.displayName) return;
    audioManager.playButtonHum();
    setIsBusy(true);
    setFeedbackMsg(null);
    try {
      await cloudSyncManager.updateProfile({ displayName: displayName.trim() });
      setFeedbackTone('ok');
      setFeedbackMsg('Display name saved.');
    } catch (err) {
      setFeedbackTone('error');
      setFeedbackMsg(err instanceof Error ? err.message : 'Could not update name.');
    } finally {
      setIsBusy(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    height: 42,
    padding: '0 13px',
    borderRadius: 11,
    border: '1px solid rgba(var(--lg-ink), 0.14)',
    background: isLight ? 'rgba(255, 255, 255, 0.55)' : 'rgba(var(--lg-ink), 0.06)',
    color: 'var(--lg-label)',
    fontSize: 16, // >= 16px prevents iOS Safari automatic input zoom
    fontFamily: 'inherit',
    outline: 'none'
  };

  const cardStyle: React.CSSProperties = {
    flexShrink: 0,
    background: 'rgba(var(--lg-ink), 0.045)',
    border: '1px solid rgba(var(--lg-ink), 0.09)',
    borderRadius: 16,
    padding: '13px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 10
  };

  const activeAvatarPreview = user ? user.avatarUrl : draftAvatar;

  return (
    <div
      onClick={onClose}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 135,
        background: isLight ? 'rgba(34, 28, 22, 0.24)' : 'rgba(0, 0, 0, 0.48)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(env(safe-area-inset-top, 0px) + 14px) 16px calc(env(safe-area-inset-bottom, 0px) + 14px)'
      }}
    >
      <div
        className="lg-materialize"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 364,
          maxHeight:
            'calc(var(--app-height, 100dvh) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 28px)',
          overflow: 'hidden',
          background: 'var(--lg-glass-thick)',
          backdropFilter: 'var(--lg-backdrop-strong)',
          WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
          border: uiPillBorder,
          borderRadius: 24,
          boxShadow: 'var(--lg-shadow-float)',
          color: 'var(--lg-label)',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Pinned Non-Scrolling Modal Header */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '15px 18px 11px',
            borderBottom: '1px solid rgba(var(--lg-ink), 0.07)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                audioManager.playButtonHum();
                onBackToSettings();
              }}
              title="Back to Settings"
              style={{
                background: 'rgba(var(--lg-ink), 0.07)',
                border: '1px solid rgba(var(--lg-ink), 0.12)',
                color: 'var(--lg-label)',
                borderRadius: 999,
                height: 28,
                padding: '0 10px',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4
              }}
            >
              ‹ Settings
            </button>
            <span style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-0.01em' }}>
              {user ? 'User Settings' : 'Account'}
            </span>
          </div>

          <HigCloseButton
            onClick={() => {
              audioManager.playButtonHum();
              onClose();
            }}
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handlePickPhotoFile}
          style={{ display: 'none' }}
        />

        {/* Scrollable Inner Sheet Content */}
        <div
          className="seamless-glass-scroll"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            WebkitOverflowScrolling: 'touch',
            padding: '13px 18px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}
        >
          {!user ? (
            <>
              {/* Optional Account Note */}
              <div
                style={{
                  flexShrink: 0,
                  fontSize: 12.5,
                  lineHeight: 1.42,
                  color: 'var(--lg-label-2)',
                  padding: '0 2px'
                }}
              >
                Optional — sign in to save and sync your books, notes, and reading sessions across
                all your devices. Once signed in, you stay signed in.
              </div>

              {/* Segmented Sign In / Create Account Switch */}
              <div
                role="tablist"
                style={{
                  flexShrink: 0,
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 4,
                  padding: 3,
                  borderRadius: 12,
                  background: 'rgba(var(--lg-ink), 0.07)',
                  border: '1px solid rgba(var(--lg-ink), 0.08)'
                }}
              >
                {(
                  [
                    { id: 'signup', label: 'Create Account' },
                    { id: 'signin', label: 'Sign In' }
                  ] as const
                ).map((tab) => {
                  const active = authTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        audioManager.playButtonHum();
                        setAuthTab(tab.id);
                        setFeedbackMsg(null);
                      }}
                      style={{
                        height: 34,
                        borderRadius: 9,
                        border: 'none',
                        background: active
                          ? isLight
                            ? '#ffffff'
                            : 'rgba(255, 255, 255, 0.16)'
                          : 'transparent',
                        boxShadow: active ? '0 1px 4px rgba(0, 0, 0, 0.12)' : 'none',
                        color: active ? 'var(--lg-label)' : 'var(--lg-label-2)',
                        fontSize: 13,
                        fontWeight: active ? 600 : 500,
                        cursor: 'pointer'
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Profile Image Chooser on Account Creation */}
              {authTab === 'signup' && (
                <div style={cardStyle}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 13
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Upload profile photo"
                      style={{
                        position: 'relative',
                        width: 64,
                        height: 64,
                        borderRadius: '50%',
                        padding: 0,
                        border: '1.5px solid rgba(132, 169, 140, 0.55)',
                        background: 'rgba(var(--lg-ink), 0.08)',
                        cursor: 'pointer',
                        flexShrink: 0,
                        overflow: 'hidden'
                      }}
                    >
                      {activeAvatarPreview ? (
                        <img
                          src={activeAvatarPreview}
                          alt="Selected profile"
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <span style={{ fontSize: 20, fontWeight: 700, color: 'var(--lg-label)' }}>
                          {getInitials(displayName || email || 'Reader')}
                        </span>
                      )}
                    </button>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>Profile Image</div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: 'var(--lg-label-2)',
                          marginTop: 2,
                          marginBottom: 7
                        }}
                      >
                        Upload a photo or pick a badge below
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          audioManager.playButtonHum();
                          fileInputRef.current?.click();
                        }}
                        style={{
                          height: 29,
                          padding: '0 11px',
                          borderRadius: 999,
                          border: '1px solid rgba(var(--lg-ink), 0.16)',
                          background: 'rgba(var(--lg-ink), 0.07)',
                          color: 'var(--lg-label)',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Choose Photo…
                      </button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(6, 1fr)',
                      gap: 7,
                      paddingTop: 2
                    }}
                  >
                    {PRESET_PROFILE_AVATARS.map((preset) => {
                      const selected = activeAvatarPreview === preset.dataUrl;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.label}
                          onClick={() => void handleSelectPresetAvatar(preset.dataUrl)}
                          style={{
                            width: '100%',
                            aspectRatio: '1 / 1',
                            borderRadius: '50%',
                            padding: 0,
                            overflow: 'hidden',
                            border: selected
                              ? '2px solid #84a98c'
                              : '1px solid rgba(var(--lg-ink), 0.14)',
                            transform: selected ? 'scale(1.06)' : 'scale(1)',
                            transition: 'transform 0.14s ease',
                            cursor: 'pointer',
                            background: 'transparent'
                          }}
                        >
                          <img
                            src={preset.dataUrl}
                            alt={preset.label}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Email + Password Form */}
              <form onSubmit={handleEmailSubmit} style={cardStyle}>
                {authTab === 'signup' && (
                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--lg-label-2)',
                        marginBottom: 4
                      }}
                    >
                      Name
                    </label>
                    <input
                      type="text"
                      placeholder="Your name"
                      autoComplete="name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                )}

                <div>
                  <label
                    style={{
                      display: 'block',
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--lg-label-2)',
                      marginBottom: 4
                    }}
                  >
                    Email
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="reader@example.com"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label
                    style={{
                      display: 'block',
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--lg-label-2)',
                      marginBottom: 4
                    }}
                  >
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder={authTab === 'signup' ? 'At least 6 characters' : 'Your password'}
                    autoComplete={authTab === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <button
                  type="submit"
                  disabled={isBusy}
                  style={{
                    marginTop: 2,
                    height: 44,
                    borderRadius: 12,
                    border: '1px solid rgba(132, 169, 140, 0.55)',
                    background: 'rgba(132, 169, 140, 0.26)',
                    color: 'var(--lg-accent-label)',
                    fontSize: 14.5,
                    fontWeight: 700,
                    cursor: isBusy ? 'wait' : 'pointer',
                    opacity: isBusy ? 0.65 : 1
                  }}
                >
                  {isBusy
                    ? 'Connecting…'
                    : authTab === 'signup'
                    ? 'Create Account & Sync'
                    : 'Sign In'}
                </button>
              </form>

              {/* Divider */}
              <div
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '0 4px'
                }}
              >
                <div style={{ flex: 1, height: 1, background: 'rgba(var(--lg-ink), 0.10)' }} />
                <span style={{ fontSize: 11.5, color: 'var(--lg-label-2)', fontWeight: 500 }}>
                  or continue with
                </span>
                <div style={{ flex: 1, height: 1, background: 'rgba(var(--lg-ink), 0.10)' }} />
              </div>

              {/* Apple & Google Social Sign-In Buttons */}
              <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleAppleSignIn()}
                  style={{
                    height: 44,
                    borderRadius: 12,
                    border: isLight
                      ? '1px solid rgba(20, 18, 16, 0.85)'
                      : '1px solid rgba(255, 255, 255, 0.24)',
                    background: isLight ? '#161412' : 'rgba(255, 255, 255, 0.92)',
                    color: isLight ? '#ffffff' : '#141210',
                    fontSize: 14,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 9,
                    cursor: isBusy ? 'wait' : 'pointer',
                    opacity: oauthConfig.appleClientId ? 1 : 0.88
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
                  </svg>
                  Continue with Apple
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleGoogleSignIn()}
                  style={{
                    height: 44,
                    borderRadius: 12,
                    border: '1px solid rgba(var(--lg-ink), 0.16)',
                    background: isLight ? '#ffffff' : 'rgba(var(--lg-ink), 0.08)',
                    color: 'var(--lg-label)',
                    fontSize: 14,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 9,
                    cursor: isBusy ? 'wait' : 'pointer',
                    opacity: oauthConfig.googleClientId ? 1 : 0.88
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24">
                    <path
                      fill="#EA4335"
                      d="M12 10.2v3.9h5.4c-.2 1.3-1.6 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.8 9.1-9.2 0-.6-.1-1.1-.2-1.6H12z"
                    />
                    <path
                      fill="#34A853"
                      d="M3.6 7.4l3.2 2.3C7.7 7.5 9.7 6 12 6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 8.3 2.5 5.1 4.6 3.6 7.4z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M12 21.5c2.5 0 4.7-.8 6.3-2.3l-2.9-2.4c-.8.6-1.9 1-3.4 1-3.7 0-5.1-2.5-5.4-3.7l-3.2 2.5c1.5 3 4.7 4.9 8.6 4.9z"
                    />
                    <path
                      fill="#4285F4"
                      d="M21.1 12.3c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.3-1.1 2.4-2 3.1l2.9 2.4c1.7-1.6 2.8-4 2.8-7.8z"
                    />
                  </svg>
                  Continue with Google
                </button>
              </div>
            </>
          ) : (
            <>
              {/* Signed-In Profile Card (Profile Image + Name + Email) */}
              <div style={cardStyle}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Change profile photo"
                    style={{
                      position: 'relative',
                      width: 68,
                      height: 68,
                      borderRadius: '50%',
                      padding: 0,
                      border: '2px solid rgba(132, 169, 140, 0.65)',
                      background: 'rgba(var(--lg-ink), 0.08)',
                      cursor: 'pointer',
                      flexShrink: 0,
                      overflow: 'hidden'
                    }}
                  >
                    {user.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt={user.displayName}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <span style={{ fontSize: 22, fontWeight: 700, color: 'var(--lg-label)' }}>
                        {getInitials(user.displayName || user.email)}
                      </span>
                    )}
                  </button>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 15.5,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {user.displayName}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--lg-label-2)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        marginTop: 1
                      }}
                    >
                      {user.email}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7 }}>
                      <button
                        type="button"
                        onClick={() => {
                          audioManager.playButtonHum();
                          fileInputRef.current?.click();
                        }}
                        style={{
                          height: 28,
                          padding: '0 11px',
                          borderRadius: 999,
                          border: '1px solid rgba(var(--lg-ink), 0.16)',
                          background: 'rgba(var(--lg-ink), 0.07)',
                          color: 'var(--lg-label)',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Change Photo
                      </button>
                    </div>
                  </div>
                </div>

                {/* Quick Avatar Preset Picker */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(6, 1fr)',
                    gap: 7,
                    paddingTop: 2
                  }}
                >
                  {PRESET_PROFILE_AVATARS.map((preset) => {
                    const selected = user.avatarUrl === preset.dataUrl;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.label}
                        onClick={() => void handleSelectPresetAvatar(preset.dataUrl)}
                        style={{
                          width: '100%',
                          aspectRatio: '1 / 1',
                          borderRadius: '50%',
                          padding: 0,
                          overflow: 'hidden',
                          border: selected
                            ? '2px solid #84a98c'
                            : '1px solid rgba(var(--lg-ink), 0.14)',
                          transform: selected ? 'scale(1.06)' : 'scale(1)',
                          transition: 'transform 0.14s ease',
                          cursor: 'pointer',
                          background: 'transparent'
                        }}
                      >
                        <img
                          src={preset.dataUrl}
                          alt={preset.label}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      </button>
                    );
                  })}
                </div>

                {/* Editable Display Name Row */}
                <div style={{ display: 'flex', gap: 7, alignItems: 'center', paddingTop: 2 }}>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Display name"
                    style={{ ...inputStyle, height: 38, flex: 1 }}
                  />
                  {displayName.trim() && displayName.trim() !== user.displayName && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSaveDisplayName()}
                      style={{
                        height: 38,
                        padding: '0 13px',
                        borderRadius: 10,
                        border: '1px solid rgba(132, 169, 140, 0.52)',
                        background: 'rgba(132, 169, 140, 0.25)',
                        color: 'var(--lg-accent-label)',
                        fontSize: 12.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                        flexShrink: 0
                      }}
                    >
                      Save
                    </button>
                  )}
                </div>
              </div>

              {/* Cross-Platform Cloud Sync Status Card */}
              <div style={cardStyle}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 700 }}>Cloud Library Sync</div>
                    <div style={{ fontSize: 11.5, color: 'var(--lg-label-2)', marginTop: 1 }}>
                      {syncStatus === 'syncing'
                        ? 'Syncing across devices…'
                        : syncStatus === 'offline'
                        ? 'Offline · saved locally'
                        : syncStatus === 'error'
                        ? syncError || 'Sync paused'
                        : `Synced · ${formatRelativeSyncTime(lastSyncedAt)}`}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={syncStatus === 'syncing'}
                    onClick={() => {
                      audioManager.playButtonHum();
                      void cloudSyncManager.syncNow(false).then(() =>
                        cloudSyncManager.fetchCloudStats().then((s) => {
                          if (s) setCloudStats(s);
                        })
                      );
                    }}
                    style={{
                      height: 32,
                      padding: '0 12px',
                      borderRadius: 999,
                      border: '1px solid rgba(132, 169, 140, 0.45)',
                      background: 'rgba(132, 169, 140, 0.20)',
                      color: 'var(--lg-accent-label)',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: syncStatus === 'syncing' ? 'wait' : 'pointer'
                    }}
                  >
                    {syncStatus === 'syncing' ? 'Syncing…' : 'Sync Now'}
                  </button>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: 6,
                    paddingTop: 2
                  }}
                >
                  {[
                    { label: 'Books', val: cloudStats?.book ?? localCounts.books },
                    { label: 'Shelves', val: cloudStats?.shelf ?? localCounts.shelves },
                    { label: 'Pages', val: cloudStats?.entry ?? localCounts.entries },
                    { label: 'Sessions', val: cloudStats?.session ?? localCounts.sessions }
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      style={{
                        borderRadius: 10,
                        padding: '7px 4px',
                        background: 'rgba(var(--lg-ink), 0.05)',
                        border: '1px solid rgba(var(--lg-ink), 0.07)',
                        textAlign: 'center'
                      }}
                    >
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{stat.val}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--lg-label-2)' }}>{stat.label}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sign Out & Account Deletion */}
              <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    audioManager.playButtonHum();
                    void cloudSyncManager.signOut();
                  }}
                  style={{
                    height: 42,
                    borderRadius: 12,
                    border: '1px solid rgba(var(--lg-ink), 0.14)',
                    background: 'rgba(var(--lg-ink), 0.06)',
                    color: 'var(--lg-label)',
                    fontSize: 13.5,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Sign Out
                </button>

                {!confirmDeleteOpen ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--lg-label-2)',
                      fontSize: 11.5,
                      padding: '4px 0',
                      cursor: 'pointer'
                    }}
                  >
                    Delete Cloud Account…
                  </button>
                ) : (
                  <div
                    style={{
                      ...cardStyle,
                      border: '1px solid rgba(224, 108, 96, 0.42)',
                      background: 'rgba(224, 108, 96, 0.10)'
                    }}
                  >
                    <div style={{ fontSize: 12, lineHeight: 1.4 }}>
                      Permanently delete your cloud account? Your books on this device will remain
                      untouched.
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteOpen(false)}
                        style={{
                          flex: 1,
                          height: 34,
                          borderRadius: 9,
                          border: '1px solid rgba(var(--lg-ink), 0.16)',
                          background: 'transparent',
                          color: 'var(--lg-label)',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setIsBusy(true);
                          try {
                            await cloudSyncManager.deleteCloudAccount();
                          } catch (err) {
                            setFeedbackTone('error');
                            setFeedbackMsg(
                              err instanceof Error ? err.message : 'Could not delete account.'
                            );
                          } finally {
                            setIsBusy(false);
                          }
                        }}
                        style={{
                          flex: 1,
                          height: 34,
                          borderRadius: 9,
                          border: '1px solid rgba(224, 108, 96, 0.6)',
                          background: 'rgba(224, 108, 96, 0.25)',
                          color: '#e06c60',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        Delete Account
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {feedbackMsg && (
            <div
              style={{
                flexShrink: 0,
                padding: '9px 12px',
                borderRadius: 11,
                fontSize: 12,
                lineHeight: 1.4,
                background:
                  feedbackTone === 'error'
                    ? 'rgba(224, 108, 96, 0.14)'
                    : feedbackTone === 'ok'
                    ? 'rgba(132, 169, 140, 0.18)'
                    : 'rgba(var(--lg-ink), 0.06)',
                border:
                  feedbackTone === 'error'
                    ? '1px solid rgba(224, 108, 96, 0.38)'
                    : feedbackTone === 'ok'
                    ? '1px solid rgba(132, 169, 140, 0.42)'
                    : '1px solid rgba(var(--lg-ink), 0.12)',
                color:
                  feedbackTone === 'error'
                    ? isLight
                      ? '#a83228'
                      : '#f28b82'
                    : 'var(--lg-label)'
              }}
            >
              {feedbackMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
