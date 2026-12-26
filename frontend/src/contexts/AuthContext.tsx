'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, clearToken, getToken, setToken } from '@/lib/api';
import type { ArenaRankInfo } from '@/components/arena/RankBadge';

export type RoleCode = 'STUDENT' | 'PARENT' | 'MENTOR' | 'SCHOOL_ADMIN' | 'SUPER_ADMIN';

export interface AvatarConfig {
  hair?: number;
  face?: number;
  outfit?: number;
  accessory?: number;
  frame?: number;
}

export interface AvatarItem {
  id: number;
  slot: 'HAIR' | 'FACE' | 'OUTFIT' | 'ACCESSORY' | 'FRAME';
  name: string;
  svg_code: string;
  unlock_xp: number;
  is_premium: boolean | number;
  requires_plus?: boolean;
  plan_unlocked?: boolean;
  owned?: boolean;
  can_equip?: boolean;
  unlocked?: boolean;
}

export type PrivacyLevel = 'PUBLIC' | 'SCHOOL_ONLY' | 'PRIVATE';

export interface StudentPrivacySettings {
  identity: PrivacyLevel;
  arena_stats: PrivacyLevel;
  academic_scores: PrivacyLevel;
  achievements: PrivacyLevel;
}

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  school_name: string | null;
  province_id?: number | null;
  province_name?: string | null;
  district_id?: number | null;
  district_name?: string | null;
  school_id?: number | null;
  school_level?: string | null;
  enrollment_mode?: 'SCHOOL' | 'INDEPENDENT';
  school_verify_status?: 'UNVERIFIED' | 'PENDING' | 'VERIFIED';
  class_name?: string | null;
  academic_rank_label?: string | null;
  academic_rank_verified?: boolean;
  achievements_json?: string[];
  bio?: string | null;
  privacy_settings_json?: StudentPrivacySettings | null;
  focus_mode?: boolean;
  focus_mode_until?: string | null;
  email_verified?: boolean;
  avatar_url?: string | null;
  auth_provider?: string;
  is_active: boolean;
  role: RoleCode;
  role_name: string;
  invite_code: string | null;
  student_profile?: {
    user_id: number;
    grade_level: number;
    target_exam: string;
    xp_points: number;
    streak_days: number;
    last_study_date: string | null;
    avatar_json: AvatarConfig | null;
    arena_points?: number;
    arena_wins?: number;
    arena_matches?: number;
    arena_rank?: ArenaRankInfo;
    class_name?: string | null;
    academic_rank_label?: string | null;
    academic_rank_verified?: boolean;
    achievements_json?: string[];
    bio?: string | null;
    privacy_settings_json?: StudentPrivacySettings | null;
    focus_mode?: boolean;
    focus_mode_until?: string | null;
    allow_friend_requests?: boolean;
    coop_bonus_count_today?: number;
  } | null;
  mentor_profile?: {
    user_id: number;
    mentor_type: string;
    bio: string;
    hourly_rate: string | number;
    verification_step: number;
    verification_status: string;
    active_mentor_plan_code?: string;
    rating_avg: string | number;
    wallet_balance: string | number;
    bonus_points: number;
  } | null;
  subscription?: {
    plan_code: string;
    plan_name: string;
    status: string;
    daily_ai_limit: number;
    effective_tier?: 'FREE' | 'PLUS' | 'PRO';
    source?: 'PERSONAL' | 'COMBO';
    combo_group_id?: number | null;
    combo_group_name?: string | null;
  } | null;
}

export interface RegisterPayload {
  full_name: string;
  email: string;
  password: string;
  role_code: 'STUDENT' | 'PARENT' | 'MENTOR';
  grade_level?: number;
  school_name?: string;
  enrollment_mode?: 'SCHOOL' | 'INDEPENDENT';
  province_id?: number | null;
  district_id?: number | null;
  school_id?: number | null;
  school_join_code?: string | null;
  class_name?: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  avatarItems: AvatarItem[];
  silencedNotifCount: number;
  incrementSilencedNotifCount: () => void;
  resetSilencedNotifCount: () => void;
  updateFocusMode: (
    enabled: boolean,
    durationMinutes?: number | null
  ) => Promise<{ focus_mode: boolean; focus_mode_until: string | null; message: string }>;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (payload: RegisterPayload) => Promise<AuthUser>;
  setAuthSession: (token: string, user: AuthUser) => void;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function getRoleHomePath(role: RoleCode): string {
  switch (role) {
    case 'STUDENT':
      return '/student';
    case 'PARENT':
      return '/parent';
    case 'MENTOR':
      return '/mentor-portal';
    case 'SCHOOL_ADMIN':
      return '/school';
    case 'SUPER_ADMIN':
      return '/admin';
    default:
      return '/';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [avatarItems, setAvatarItems] = useState<AvatarItem[]>([]);
  const [silencedNotifCount, setSilencedNotifCount] = useState(0);

  const incrementSilencedNotifCount = useCallback(() => {
    setSilencedNotifCount((c) => c + 1);
  }, []);

  const resetSilencedNotifCount = useCallback(() => {
    setSilencedNotifCount(0);
  }, []);

  const updateFocusMode = useCallback(
    async (enabled: boolean, durationMinutes?: number | null) => {
      const res = await apiFetch<{
        focus_mode: boolean;
        focus_mode_until: string | null;
        message: string;
      }>('/api/users/focus-mode', {
        method: 'PATCH',
        body: {
          enabled,
          duration_minutes: enabled ? durationMinutes ?? null : null,
        },
      });
      setUser((prev) =>
        prev
          ? {
              ...prev,
              focus_mode: res.focus_mode,
              focus_mode_until: res.focus_mode_until,
              student_profile: prev.student_profile
                ? {
                    ...prev.student_profile,
                    focus_mode: res.focus_mode,
                    focus_mode_until: res.focus_mode_until,
                  }
                : prev.student_profile,
            }
          : prev
      );
      if (enabled) {
        setSilencedNotifCount(0);
      }
      return res;
    },
    []
  );

  // Tự động tắt Focus Mode trên UI ngay khi quá giờ focus_mode_until
  useEffect(() => {
    const active = Boolean(user?.focus_mode || user?.student_profile?.focus_mode);
    const until = user?.focus_mode_until || user?.student_profile?.focus_mode_until;
    if (!active || !until) return;
    const msLeft = new Date(until).getTime() - Date.now();
    if (msLeft <= 0) {
      setUser((prev) =>
        prev
          ? {
              ...prev,
              focus_mode: false,
              focus_mode_until: null,
              student_profile: prev.student_profile
                ? { ...prev.student_profile, focus_mode: false, focus_mode_until: null }
                : prev.student_profile,
            }
          : prev
      );
      return;
    }
    const timer = setTimeout(() => {
      setUser((prev) =>
        prev
          ? {
              ...prev,
              focus_mode: false,
              focus_mode_until: null,
              student_profile: prev.student_profile
                ? { ...prev.student_profile, focus_mode: false, focus_mode_until: null }
                : prev.student_profile,
            }
          : prev
      );
    }, Math.min(msLeft + 250, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [user?.focus_mode, user?.focus_mode_until, user?.student_profile?.focus_mode, user?.student_profile?.focus_mode_until]);

  const loadAvatarCatalog = useCallback(async () => {
    try {
      const data = await apiFetch<{ avatar_items?: AvatarItem[] }>('/api/catalog/overview', {
        skipAuth: true,
      });
      if (Array.isArray(data.avatar_items)) {
        setAvatarItems(data.avatar_items);
      }
    } catch {
      // ignore non-critical avatar catalog error
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const saved = getToken();
    if (!saved) {
      setTokenState(null);
      setUser(null);
      setLoading(false);
      return;
    }

    try {
      const data = await apiFetch<{ user: AuthUser }>('/api/auth/me', { token: saved });
      setTokenState(saved);
      setUser(data.user);
    } catch {
      clearToken();
      setTokenState(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAvatarCatalog();
    void refreshUser();
  }, [loadAvatarCatalog, refreshUser]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuth: true,
    });
    setToken(data.token);
    setTokenState(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(async (payload: RegisterPayload): Promise<AuthUser> => {
    const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
    setToken(data.token);
    setTokenState(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const setAuthSession = useCallback((nextToken: string, nextUser: AuthUser) => {
    setToken(nextToken);
    setTokenState(nextToken);
    setUser(nextUser);
    setLoading(false);
  }, []);

  const logout = useCallback(() => {
    clearToken();
    setTokenState(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        avatarItems,
        silencedNotifCount,
        incrementSilencedNotifCount,
        resetSilencedNotifCount,
        updateFocusMode,
        login,
        register,
        setAuthSession,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth phải được sử dụng bên trong AuthProvider');
  }
  return ctx;
}
