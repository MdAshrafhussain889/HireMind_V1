"use client";

import { create } from "zustand";
import type { User, UserRole } from "@/types";
import { api } from "@/lib/api";

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  userId: string | null;
  role: UserRole | null;
  user: User | null;
  hydrated: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, role: string) => Promise<{ message: string; recruiter_status?: string }>;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<boolean>;
  hydrate: () => void;
  setUser: (user: User) => void;
}

function persist(key: string, value: string | null) {
  if (value === null) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, value);
  }
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  accessToken: null,
  refreshToken: null,
  userId: null,
  role: null,
  user: null,
  hydrated: false,
  isAuthenticated: false,

  hydrate: () => {
    const accessToken = localStorage.getItem("accessToken");
    const refreshToken = localStorage.getItem("refreshToken");
    const userId = localStorage.getItem("userId");
    const role = localStorage.getItem("role") as UserRole | null;
    const userStr = localStorage.getItem("user");
    let user: User | null = null;
    try {
      user = userStr ? JSON.parse(userStr) : null;
    } catch {
      // ignore
    }
    set({
      accessToken,
      refreshToken,
      userId,
      role,
      user,
      hydrated: true,
      isAuthenticated: !!accessToken,
    });
  },

  login: async (email: string, password: string) => {
    const data = await api.login(email, password);
    persist("accessToken", data.access_token);
    persist("refreshToken", data.refresh_token);
    persist("userId", data.user.id);
    persist("role", data.user.role);
    persist("user", JSON.stringify(data.user));
    set({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      userId: data.user.id,
      role: data.user.role,
      user: data.user,
      isAuthenticated: true,
    });
  },

  register: async (name: string, email: string, password: string, role: string) => {
    const data = await api.register(name, email, password, role);
    return { message: data.message, recruiter_status: data.recruiter_status };
  },

  logout: async () => {
    try {
      await api.logout(get().accessToken!);
    } catch {
      // ignore logout errors
    }
    persist("accessToken", null);
    persist("refreshToken", null);
    persist("userId", null);
    persist("role", null);
    persist("user", null);
    set({
      accessToken: null,
      refreshToken: null,
      userId: null,
      role: null,
      user: null,
      isAuthenticated: false,
    });
  },

  refreshAuth: async () => {
    const currentRefresh = get().refreshToken;
    if (!currentRefresh) return false;
    try {
      const data = await api.refresh(currentRefresh);
      persist("accessToken", data.access_token);
      persist("refreshToken", data.refresh_token);
      set({
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        userId: data.user_id,
        role: data.role as UserRole,
        isAuthenticated: true,
      });
      return true;
    } catch {
      get().logout();
      return false;
    }
  },

  setUser: (user: User) => {
    persist("user", JSON.stringify(user));
    set({ user });
  },
}));
